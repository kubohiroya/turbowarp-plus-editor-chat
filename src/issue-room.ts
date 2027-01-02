// SPDX-License-Identifier: MPL-2.0
/** Which room belongs to an Issue: a new one, the one that is open, or the one that is made again from the Issue. */
import {intact, readChatComment, readRoomNote, writeRoomNote} from './issue-comment.js';
import {allComments, trusted, type IssueRepository} from './issue-host.js';
import {limits, randomId, type IssueLink, type Message, type RoomInfo} from './protocol.js';

export type IssueChoice = {title: string} | {number: number; title: string};
export interface IssueRoom {
    room: string;
    issue: IssueLink;
    /** The members of the room decide who comes in. */
    open: boolean;
    /** What is made again: the messages the relay can keep, the last number used and when that was. */
    past: Message[];
    from: number;
    since?: number;
}

export async function findIssueRoom(repository: IssueRepository, choice: IssueChoice,
    {link, ja, info}: {link(room: string): string; ja: boolean; info(room: string): Promise<RoomInfo>}): Promise<IssueRoom> {
    const issue = (number: number) => ({repository: repository.id, name: repository.name, number, private: repository.private});
    const room = randomId(), fresh = {room, open: false, past: [], from: 0};
    if (!('number' in choice)) {
        const {number} = await repository.createIssue({title: choice.title, body: writeRoomNote(room, link(room), ja)}, randomId());
        return {...fresh, issue: issue(number)};
    }
    const [text, comments] = await Promise.all([repository.readIssue(choice.number), allComments(repository, choice.number)]);
    // The first one counts, so that everyone who opens the Issue comes to the same room.
    const known = [text, ...comments].filter(trusted).map(({body}) => readRoomNote(body)).find(Boolean);
    if (!known) {
        await repository.addComment(choice.number, writeRoomNote(room, link(room), ja), randomId());
        return {...fresh, issue: issue(choice.number)};
    }
    if ((await info(known)).open) return {...fresh, room: known, issue: issue(choice.number), open: true};
    const past = new Map<number, Message>();
    for (const {body} of comments.filter(trusted)) {
        const chat = readChatComment(body);
        if (chat?.room !== known) continue;
        const whole = intact(body, chat);
        for (const {place, ...message} of chat.messages) {
            past.set(message.seq, whole ? {...message, ...place && {place}} : {...message, text: '', withdrawn: 'edited'});
        }
    }
    const messages = [...past.values()].sort((a, b) => a.seq - b.seq), last = messages.at(-1);
    return {room: known, issue: issue(choice.number), open: false, past: messages.slice(-limits.messages), from: last?.seq ?? 0, ...last && {since: last.at}};
}
