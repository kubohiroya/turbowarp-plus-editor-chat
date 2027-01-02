// SPDX-License-Identifier: MPL-2.0
/**
 * The editor on duty: it writes what was said into the Issue and brings in what was written on GitHub. It always reads
 * before it writes, so that taking over from another editor, or trying again, never writes a message twice.
 */
import {commentLength, dayOf, intact, readChatComment, readRoomNote, wordsOf, writeComment, type ChatComment} from './issue-comment.js';
import {trusted, type IssueComment, type IssueLogHost, type IssueRepository} from './issue-host.js';
import {limits, randomId, type Comment, type IssueState, type Message, type ToRelay} from './protocol.js';

/** Why the conversation is not being written at the moment. */
export type LogProblem = 'failed' | 'no-access';
export interface ScribeOptions {
    /** Milliseconds between two visits to the Issue. GitHub takes 500 writes of one account in an hour. */
    interval?: number;
    /** Minutes east of UTC. */
    zone?: number;
    ja?: boolean;
    now?: () => number;
}
export interface Desk {
    room: string;
    state(): {issue?: IssueState; messages: readonly Message[]};
    send(message: ToRelay): void;
    problem(problem: LogProblem | undefined): void;
}
/** GitHub does not tell of deleted comments, so now and then all of them are read. */
const fullEvery = 10 * 60 * 1000;
/** What was written just now may be missing from a list for a moment. */
const settled = 2 * 60 * 1000;

/** What still has to get into the Issue. */
export const unsaved = ({issue, messages}: {issue?: IssueState; messages: readonly Message[]}) =>
    issue ? messages.filter(item => item.seq > issue.savedThrough && !item.github && !item.withdrawn) : [];

export class Scribe {
    private comments = new Map<number, IssueComment>();
    private readAt: number | undefined;
    private etag: string | undefined;
    private readonly wrote = new Map<number, number>();
    /** A new comment whose fate is not known. It is sent again as it is, or found when reading. */
    private draft: {comment: ChatComment; body: string; requestId: string} | undefined;
    private running: Promise<void> | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private stopped = false;

    constructor(private readonly host: IssueLogHost, private readonly desk: Desk, private readonly options: ScribeOptions = {}) {}

    start() {
        void this.visit().then(() => {
            if (!this.stopped) this.timer = setTimeout(() => this.start(), this.options.interval ?? 30000);
        });
    }
    stop() {
        this.stopped = true;
        clearTimeout(this.timer);
    }

    /** Reads and writes once. Tells whether that went well. */
    async visit(): Promise<boolean> {
        // What was said during a visit may have missed it.
        while (this.running) await this.running;
        if (this.stopped) return false;
        let well = false;
        this.running = this.work().then(problem => {
            well = !problem;
            if (!this.stopped) this.desk.problem(problem);
        }, error => {
            console.error(error);
            // Whether the last thing was done is not known.
            this.readAt = undefined;
            if (!this.stopped) this.desk.problem('failed');
        });
        await this.running;
        this.running = undefined;
        return well;
    }

    private now() {return this.options.now?.() ?? Date.now();}
    private send(message: ToRelay) {if (!this.stopped) this.desk.send(message);}

    private async work(): Promise<LogProblem | undefined> {
        const {issue} = this.desk.state();
        if (!issue) return;
        // Each time: the repository may have become public, or this person may have lost the right to write.
        const repository = await this.host.open(issue.name);
        if (!repository || repository.id !== issue.repository || !repository.canWrite) return 'no-access';
        const beat = () => {
            this.send({type: 'logged', through: this.desk.state().issue?.savedThrough ?? 0});
            return undefined;
        };
        if (repository.private !== issue.private) {
            this.send({type: 'visibility', private: repository.private});
            return beat();
        }
        if (issue.paused) return beat();
        const full = this.readAt === undefined || this.now() - this.readAt >= fullEvery;
        await this.read(repository, issue.number, full);
        if (this.stopped) return;
        this.bring(issue, full);
        await this.write(repository, issue.number);
        return beat();
    }

    private async read(repository: IssueRepository, number: number, full: boolean) {
        const since = full ? undefined : [...this.comments.values()].map(item => item.updatedAt).sort().at(-1);
        const found: IssueComment[] = [];
        for (let page = 1; ; page++) {
            const answer = await repository.listComments(number, {page, ...since && {since}, ...page === 1 && since && this.etag && {etag: this.etag}});
            if (answer === 'unchanged') return;
            if (page === 1) this.etag = since ? answer.etag : undefined;
            found.push(...answer.comments);
            if (!answer.more) break;
        }
        if (full) {
            const now = this.now(), before = this.comments;
            this.comments = new Map([...this.wrote].flatMap(([id, at]) => now - at < settled && before.has(id) ? [[id, before.get(id)!]] : []));
            this.readAt = now;
        }
        for (const comment of found) this.comments.set(comment.id, comment);
    }

    /** The comments about this room, of anyone. */
    private own() {
        return [...this.comments.values()].flatMap(comment => {
            const chat = readChatComment(comment.body);
            return chat?.room === this.desk.room ? [{comment, chat}] : [];
        });
    }

    /** Tells the room what is new, changed or gone in the Issue. */
    private bring(issue: IssueState, full: boolean) {
        const {messages} = this.desk.state();
        const kept = new Set<number>(), edited = new Set<number>(), comments: Comment[] = [];
        for (const {comment, chat} of this.own()) for (const {seq, withdrawn} of chat.messages) {
            kept.add(seq);
            if (trusted(comment) && (withdrawn || !intact(comment.body, chat))) edited.add(seq);
        }
        const known = new Map(messages.flatMap(item => item.github ? [[item.github.comment, item]] : []));
        for (const comment of [...this.comments.values()].sort((a, b) => a.createdAt < b.createdAt ? -1 : 1)) {
            if (trusted(comment) && (readChatComment(comment.body) || readRoomNote(comment.body))) continue;
            const text = wordsOf(comment.body, limits.text), at = Date.parse(comment.createdAt), before = known.get(comment.id);
            if (!text || (before ? before.text === text : at <= issue.since)) continue;
            comments.push({comment: comment.id, login: comment.login, at, text});
        }
        for (const part of inFrames(comments)) this.send({type: 'comments', comments: part});
        const withdraw = (how: 'deleted' | 'edited', check: (message: Message) => boolean) => {
            const seqs = messages.filter(item => !item.withdrawn && check(item)).map(item => item.seq);
            if (seqs.length) this.send({type: 'withdraw', seqs, how});
        };
        withdraw('edited', item => !item.github && edited.has(item.seq));
        if (full) withdraw('deleted', item => item.github ? !this.comments.has(item.github.comment) : item.seq <= issue.savedThrough && !kept.has(item.seq));
    }

    private async write(repository: IssueRepository, number: number) {
        const {room} = this.desk, zone = this.options.zone ?? -new Date(this.now()).getTimezoneOffset(), ja = this.options.ja ?? true;
        // Believed only from those who can write here; anyone else could keep messages out of the Issue with a comment.
        const written = new Set(this.own().filter(({comment}) => trusted(comment)).flatMap(({chat}) => chat.messages.map(item => item.seq)));
        const add = async (comment: ChatComment) => {
            const body = writeComment(comment);
            const draft = this.draft ??= {comment, body, requestId: randomId()};
            const {id, updatedAt} = await repository.addComment(number, draft.body, draft.requestId);
            this.draft = undefined;
            this.note({id, body: draft.body, login: '', association: 'OWNER', mine: true, createdAt: updatedAt, updatedAt}, draft.comment, written);
        };
        if (this.draft) {
            // The answer was lost: it may be there already.
            if (this.draft.comment.messages.every(item => written.has(item.seq))) this.draft = undefined;
            else await add(this.draft.comment);
        }
        for (;;) {
            if (this.stopped) return;
            const waiting = unsaved(this.desk.state()), {messages} = this.desk.state();
            const left = waiting.filter(item => !written.has(item.seq));
            if (!left.length) {
                const through = messages.at(-1)?.seq ?? 0;
                if (through > (this.desk.state().issue?.savedThrough ?? 0)) this.send({type: 'logged', through});
                return;
            }
            this.send({type: 'logged', through: left[0]!.seq - 1});
            const day = dayOf(left[0]!.at, zone), same = left.slice(0, left.findIndex(item => dayOf(item.at, zone) !== day) >>> 0);
            const last = this.own().filter(({comment}) => trusted(comment)).sort((a, b) => a.chat.messages.at(-1)!.seq - b.chat.messages.at(-1)!.seq).at(-1);
            const on = last && last.comment.mine && last.chat.zone === zone && last.chat.ja === ja && intact(last.comment.body, last.chat) &&
                last.chat.messages.at(-1)!.seq < left[0]!.seq && dayOf(last.chat.messages[0]!.at, zone) === day ? last : undefined;
            const fitting = (before: readonly Message[]) => {
                const next = [...before];
                for (const message of same) {
                    if (next.length && writeComment({room, zone, ja, messages: [...next, message]}).length > commentLength) break;
                    next.push(message);
                }
                return next;
            };
            const longer = on && fitting(on.chat.messages);
            if (on && longer!.length > on.chat.messages.length) {
                const comment = {room, zone, ja, messages: longer!}, body = writeComment(comment);
                const {updatedAt} = await repository.editComment(on.comment.id, body);
                this.note({...on.comment, body, updatedAt}, comment, written);
            } else await add({room, zone, ja, messages: fitting([])});
        }
    }
    private note(comment: IssueComment, {messages}: ChatComment, written: Set<number>) {
        this.comments.set(comment.id, comment);
        this.wrote.set(comment.id, this.now());
        for (const {seq} of messages) written.add(seq);
    }
}

/** Parts that fit in one frame each. */
export function inFrames<T>(items: readonly T[]): T[][] {
    const parts: T[][] = [];
    let length = Infinity;
    for (const item of items) {
        const more = JSON.stringify(item).length + 1;
        if (length + more > limits.frame - 200) {
            parts.push([]);
            length = 0;
        }
        parts.at(-1)!.push(item);
        length += more;
    }
    return parts;
}
