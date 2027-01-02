// SPDX-License-Identifier: MPL-2.0
/** What the editor and the relay say to each other: JSON text frames over one WebSocket per tab. */

export const limits = {name: 20, title: 30, rooms: 10, sealedTitle: 800, text: 2000, label: 120, id: 200, members: 20, waiting: 10, messages: 500, icon: 8000, sealed: 15000, frame: 16384} as const;

/**
 * What the operator of a relay lets the maker of a room choose. The first two and the last two name one way, as a
 * suggestion or as the only one.
 */
export const policies = ['required', 'recommended', 'optional', 'plain-recommended', 'plain-required'] as const;
export type EncryptionPolicy = typeof policies[number];
export const permits = (policy: EncryptionPolicy, encrypted: boolean) => policy !== (encrypted ? 'plain-required' : 'required');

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
}
export interface Knock {id: string; name: string}

export type ToRelay =
    | {type: 'hello'; name: string; create?: boolean; encrypted?: boolean; title?: string; member?: {id: string; token: string}; after?: number}
    | {type: 'say'; id: string; text: string; place?: Place; sealed?: string}
    | {type: 'admit' | 'deny'; id: string}
    /** What stands for this member from now on; `null` is the first letter of the name. */
    | {type: 'icon'; icon: Icon | null}
    /** A live indication from this connection only. */
    | {type: 'recording'; active: boolean}
    | {type: 'leave'};

export type RefusalCode = 'room-not-found' | 'room-exists' | 'not-member' | 'room-full' | 'denied' | 'expired' | 'bad-message' |
    /** The operator does not permit such rooms. */ 'mode-not-allowed' |
    /** The invitation is for the other kind of room, as when its key was cut off. */ 'wrong-mode';
export type FromRelay =
    | {type: 'waiting'}
    | {type: 'welcome'; self: string; token?: string; encrypted?: boolean;
        /** What the maker of the room called it; sealed in an encrypted room. */
        title?: string; members: Presence[]; knocks: Knock[]; messages: Message[];
        /** By member id. A relay from before 0.1.2 has none, and does not accept them. */
        icons?: Record<string, Icon>; recordingSupported?: true}
    | {type: 'members'; members: Presence[]}
    | {type: 'knocks'; knocks: Knock[]}
    | {type: 'said'; message: Message}
    | {type: 'icon'; id: string; icon: Icon | null}
    /** One message was not accepted; the connection goes on. */
    | {type: 'rejected'; id: string}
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
        return {type: 'hello', name, create, encrypted, title, member: member && {id: member.id, token: member.token}, after};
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
    case 'leave':
        return {type: 'leave'};
    }
    return undefined;
}
