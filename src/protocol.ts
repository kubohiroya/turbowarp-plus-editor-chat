// SPDX-License-Identifier: MPL-2.0
/** What the editor and the relay say to each other: JSON text frames over one WebSocket per tab. */

export const limits = {name: 20, title: 30, rooms: 10, sealedTitle: 800, text: 2000, label: 120, id: 200, members: 20, waiting: 10, messages: 500, logs: 4, icon: 8000, sealed: 15000, frame: 16384} as const;

/**
 * What the operator of a relay lets the maker of a room choose. The first two and the last two name one way, as a
 * suggestion or as the only one.
 */
export const policies = ['required', 'recommended', 'optional', 'plain-recommended', 'plain-required'] as const;
export type EncryptionPolicy = typeof policies[number];
export const permits = (policy: EncryptionPolicy, encrypted: boolean) => policy !== (encrypted ? 'plain-required' : 'required');

/** The Issue that keeps the conversation of a room. The relay is told of it and never asks GitHub. */
export interface IssueLink {
    /** GitHub's number of the repository, which stays when it is renamed. */
    repository: number;
    /** `owner/name`. */
    name: string;
    number: number;
    private: boolean;
}
export interface IssueState extends IssueLink {
    /** Every message up to this one is in the Issue. */
    savedThrough: number;
    /** Comments from before this time, in milliseconds, are not brought into the conversation. */
    since: number;
    /** The member whose editor is writing at the moment. */
    scribe?: string;
    /** The repository became public. Nothing is written until someone who can write there says so. */
    paused?: true;
}
/** Who can read a room, as far as this person knows before asking to come in. */
export type Told = 'public' | 'private' | 'unknown';
/** What the relay tells someone who has only the invitation. The name of a private repository is not told. */
export interface RoomInfo {open: boolean; issue?: {private: true} | {private: false; name: string; number: number}}
/** A comment someone wrote on GitHub. */
export interface Comment {comment: number; login: string; at: number; text: string}

/** A sprite, or a block in it. `target` is the sprite's name, or `_stage_`, as in `focus_target`. */
export interface Place {
    target: string;
    block?: string;
    /** What the sender saw there, such as the text of the block. */
    label: string;
}
/** A GitHub user by the numeric id, or a small picture as a data URL. No other address, which could track who sees it. */
export type Icon = {github: number} | {image: string};
export interface Member {id: string; name: string; color: number}
export interface Presence extends Member {online: boolean; recording?: true}
export interface Message {
    seq: number;
    /** Chosen by the sender, so that sending again after a lost connection does not repeat the message. */
    id: string;
    from: Member;
    /** The relay's time, in milliseconds. */
    at: number;
    /** Empty in an encrypted room, where `sealed` holds it and the place. */
    text: string;
    place?: Place;
    sealed?: string;
    /** Set by the reader: this message could not be opened. */
    unreadable?: true;
    /** Written on GitHub, by the account `login`. */
    github?: {login: string; comment: number};
    /** The comment that kept this message was deleted or rewritten on GitHub, so its words are no longer shown. */
    withdrawn?: 'deleted' | 'edited';
}
export interface Knock {id: string; name: string}

export type ToRelay =
    | {type: 'hello'; name: string; create?: boolean; encrypted?: boolean; title?: string; member?: {id: string; token: string}; after?: number;
        /** For a new room. `from` is the last number used in the Issue when the room is made again. */
        issue?: IssueLink & {from: number; since?: number}; told?: Told}
    | {type: 'say'; id: string; text: string; place?: Place; sealed?: string}
    | {type: 'admit' | 'deny'; id: string}
    /** What stands for this member from now on; `null` is the first letter of the name. */
    | {type: 'icon'; icon: Icon | null}
    /** A live indication from this connection only. */
    | {type: 'recording'; active: boolean}
    /** From the maker of a room that is made again: what the Issue has of it. */
    | {type: 'past'; messages: Message[]}
    /** Whether this editor may write to the Issue with the account of this person. */
    | {type: 'scribe'; ready: boolean}
    /** The rest is from the editor that is writing. It also says that it is still there. */
    | {type: 'logged'; through: number}
    | {type: 'comments'; comments: Comment[]}
    | {type: 'withdraw'; seqs: number[]; how: 'deleted' | 'edited'}
    | {type: 'visibility'; private: boolean}
    /** Write on although the repository became public. */
    | {type: 'go-on'}
    | {type: 'leave'};

export type RefusalCode = 'room-not-found' | 'room-exists' | 'not-member' | 'room-full' | 'denied' | 'expired' | 'bad-message' |
    /** The operator does not permit such rooms. */ 'mode-not-allowed' |
    /** The invitation is for the other kind of room, as when its key was cut off. */ 'wrong-mode' |
    /** Others can read the room than this person was told. */ 'wrong-readers';
export type FromRelay =
    | {type: 'waiting'}
    | {type: 'welcome'; self: string; token?: string; encrypted?: boolean;
        /** What the maker of the room called it; sealed in an encrypted room. */
        title?: string; members: Presence[]; knocks: Knock[]; messages: Message[];
        /** By member id. A relay from before 0.1.2 has none, and does not accept them. */
        icons?: Record<string, Icon>; recordingSupported?: true;
        issue?: IssueState; duty?: boolean}
    /** `duty` is whether this connection is the one to write. */
    | {type: 'issue'; issue: IssueState; duty: boolean}
    /** These replace the messages with the same numbers, or are added in their place. */
    | {type: 'changed'; messages: Message[]}
    | {type: 'members'; members: Presence[]}
    | {type: 'knocks'; knocks: Knock[]}
    | {type: 'said'; message: Message}
    | {type: 'icon'; id: string; icon: Icon | null}
    /** One message was not accepted; the connection goes on. */
    | {type: 'rejected'; id: string; /** Too much waits for being written to the Issue. */ reason?: 'not-logged'}
    /** The relay closes the connection after this, and connecting again would not help. */
    | {type: 'refused'; code: RefusalCode}
    | {type: 'left'};

/** 128 random bits: knowing the id is what lets someone ask to come in. */
export const roomPattern = /^[A-Za-z0-9_-]{22}$/;

export function randomId(bytes = 16) {
    const values = crypto.getRandomValues(new Uint8Array(bytes));
    return toBase64(values);
}
export const toBase64 = (values: Uint8Array) =>
    btoa(Array.from(values, value => String.fromCharCode(value)).join('')).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const fromBase64 = (value: string) =>
    Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));

const length = (value: string) => [...value].length;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim() !== '' && length(value) <= max;

/** One line, without control or direction-changing characters, so a name cannot pose as something else. */
export const cleanName = (name: string) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/gu, ' ').trim();

function readPlace(value: unknown): Place | undefined | null {
    if (value === undefined) return undefined;
    const place = value as Place;
    if (!place || !text(place.target, limits.id) || !text(place.label, limits.label) ||
        (place.block !== undefined && !text(place.block, limits.id))) return null;
    return {target: place.target, label: place.label, ...place.block !== undefined && {block: place.block}};
}

/** The words and the place of one message, or `undefined` when they are not valid. */
export function readSaid(value: any): {text: string; place?: Place} | undefined {
    const place = readPlace(value?.place);
    // A place can be sent on its own.
    const said = typeof value?.text === 'string' && length(value.text) <= limits.text ? value.text.trim() : undefined;
    return place === null || said === undefined || (!said && !place) ? undefined : {text: said, ...place && {place}};
}

/** Keeps only an icon that is safe to show; pictures that can carry scripts or links, such as SVG, are not. */
export function readIcon(value: unknown): Icon | undefined {
    const {github, image} = (value ?? {}) as {github?: unknown; image?: unknown};
    if (Number.isSafeInteger(github) && (github as number) > 0) return {github: github as number};
    if (typeof image === 'string' && image.length <= limits.icon &&
        /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) return {image};
    return undefined;
}

const whole = (value: unknown, min: number, max = 1e11): value is number => Number.isSafeInteger(value) && value as number >= min && value as number <= max;
const time = (value: unknown): value is number => whole(value, 0, 8.64e15);
const namePattern = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;

function readIssueLink(value: any): (IssueLink & {from: number; since?: number}) | undefined {
    const {repository, name, number, from = 0, since} = value ?? {};
    if (!whole(repository, 1) || typeof name !== 'string' || !namePattern.test(name) || !whole(number, 1) ||
        typeof value.private !== 'boolean' || !whole(from, 0) || (since !== undefined && !time(since))) return;
    return {repository, name, number, private: value.private, from, ...since !== undefined && {since}};
}
/** A message that was kept outside the relay, or `undefined` when it is not valid. */
export function readMessage(value: any): Message | undefined {
    const {seq, id, from, at, withdrawn} = value ?? {};
    if (!whole(seq, 1) || !text(id, limits.id) || !time(at) || !text(from?.id, limits.id) || typeof from.name !== 'string' || !whole(from.color, 0, 7)) return;
    const name = cleanName(from.name), said = withdrawn === 'edited' ? {text: ''} : readSaid(value);
    if (!said || !text(name, limits.name)) return;
    return {seq, id, from: {id: from.id, name, color: from.color}, at, ...said, ...withdrawn === 'edited' && {withdrawn}};
}
function readComment(value: any): Comment | undefined {
    const {comment, login, at} = value ?? {}, said = readSaid({text: value?.text});
    if (!whole(comment, 1, Number.MAX_SAFE_INTEGER) || typeof login !== 'string' || !/^[A-Za-z0-9_[\]-]{1,60}$/.test(login) || !time(at) || !said) return;
    return {comment, login, at, text: said.text};
}
/** All of a list, or nothing. */
function readAll<T>(value: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
    if (!Array.isArray(value) || !value.length || value.length > limits.messages) return;
    const items = value.map(read);
    return items.includes(undefined) ? undefined : items as T[];
}

/** Reads a frame from an editor, keeping only known fields; `undefined` when it is not valid. */
export function readToRelay(raw: unknown): ToRelay | undefined {
    if (typeof raw !== 'string' || raw.length > limits.frame) return;
    let value: any;
    try {value = JSON.parse(raw);} catch {return;}
    switch (value?.type) {
    case 'hello': {
        const {member, after} = value, encrypted = value.encrypted === true, create = value.create === true;
        const name = typeof value.name === 'string' ? cleanName(value.name) : '';
        if (!text(name, limits.name)) return;
        if (member !== undefined && !(text(member?.id, limits.id) && text(member?.token, limits.id))) return;
        if (after !== undefined && !Number.isSafeInteger(after)) return;
        let title: string | undefined;
        if (create && value.title !== undefined) {
            // The shortest sealed text is 28 bytes; a title that anyone can read is none.
            title = typeof value.title !== 'string' ? '' : !encrypted ? cleanName(value.title) :
                value.title.length <= limits.sealedTitle && /^[A-Za-z0-9_-]{38,}$/.test(value.title) ? value.title : '';
            if (!title || (!encrypted && !text(title, limits.title))) return;
        }
        const issue = create && value.issue !== undefined ? readIssueLink(value.issue) : undefined;
        if (create && value.issue !== undefined && (!issue || encrypted)) return;
        const told = (['public', 'private', 'unknown'] as const).find(item => item === value.told);
        return {type: 'hello', name, create, encrypted, title, member: member && {id: member.id, token: member.token}, after, ...issue && {issue}, ...told && {told}};
    }
    case 'say': {
        if (!text(value.id, limits.id)) return;
        if (value.sealed !== undefined) {
            return typeof value.sealed === 'string' && /^[A-Za-z0-9_-]+$/.test(value.sealed) && value.sealed.length <= limits.sealed ?
                {type: 'say', id: value.id, text: '', sealed: value.sealed} : undefined;
        }
        const said = readSaid(value);
        return said && {type: 'say', id: value.id, ...said};
    }
    case 'admit':
    case 'deny':
        return text(value.id, limits.id) ? {type: value.type, id: value.id} : undefined;
    case 'icon': {
        const icon = value.icon === null ? null : readIcon(value.icon);
        return icon === undefined ? undefined : {type: 'icon', icon};
    }
    case 'recording':
        return typeof value.active === 'boolean' ? {type: 'recording', active: value.active} : undefined;
    case 'past': {
        const messages = readAll(value.messages, readMessage);
        return messages && {type: 'past', messages};
    }
    case 'scribe':
        return typeof value.ready === 'boolean' ? {type: 'scribe', ready: value.ready} : undefined;
    case 'logged':
        return whole(value.through, 0) ? {type: 'logged', through: value.through} : undefined;
    case 'comments': {
        const comments = readAll(value.comments, readComment);
        return comments && {type: 'comments', comments};
    }
    case 'withdraw': {
        const seqs = readAll(value.seqs, item => whole(item, 1) ? item : undefined);
        return seqs && (value.how === 'deleted' || value.how === 'edited') ? {type: 'withdraw', seqs, how: value.how} : undefined;
    }
    case 'visibility':
        return typeof value.private === 'boolean' ? {type: 'visibility', private: value.private} : undefined;
    case 'go-on':
        return {type: 'go-on'};
    case 'leave':
        return {type: 'leave'};
    }
    return undefined;
}
