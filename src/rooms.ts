// SPDX-License-Identifier: MPL-2.0
/**
 * The rooms this page is in, each with its own connection, and the ones this browser can go back to. One of them is
 * selected: the one on show. It belongs to the page like the connections, so the panel can close meanwhile.
 */
import {Chat, type ChatOptions, type Membership} from './chat.js';
import {readInvitation, type Invitation} from './invitation.js';
import {limits, policies, type EncryptionPolicy} from './protocol.js';

export interface RoomsOptions extends Omit<ChatOptions, 'membership' | 'onMembership'> {
    /** Where the memberships are kept, so that a reload can go back to the rooms. */
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}
const storageKey = 'tw-plus-chat-rooms-v1';

export class Rooms {
    private readonly listeners = new Set<() => void>();
    private readonly entered = new Map<Chat, () => void>();
    // For when storage is blocked or full: the rooms then last until the page is closed.
    private memory: Membership[] = [];
    private chosen: Chat | undefined;
    private lastName: string | undefined;
    private known: Promise<EncryptionPolicy | undefined> | undefined;

    constructor(private readonly options: RoomsOptions) {}

    /** In the order they were entered. A room whose relay ended it stays until `drop`, so that the reason can be told. */
    list(): readonly Chat[] {return [...this.entered.keys()];}
    /** The room on show; `undefined` while another one is being made or joined. */
    get selected() {return this.chosen;}
    get full() {return this.entered.size >= limits.rooms;}
    /** The name this person last used, to suggest for the next room. */
    get name() {return this.lastName ?? this.load().at(-1)?.name ?? '';}
    /** Rooms to go back to: this browser is a member, but not connected. */
    saved(): readonly Readonly<Pick<Membership, 'room' | 'name' | 'title'>>[] {
        const here = this.list().filter(chat => chat.snapshot().phase !== 'out').map(chat => chat.snapshot().room);
        return this.load().filter(item => !here.includes(item.room));
    }
    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => {this.listeners.delete(listener);};
    }

    select(chat: Chat | undefined) {
        if (chat && !this.entered.has(chat) || chat === this.chosen) return;
        this.chosen = chat;
        this.emit();
    }
    create(name: string, how?: {encrypted?: boolean; title?: string}) {
        this.lastName = name;
        return this.enter(chat => chat.create(name, how));
    }
    /** Asks to come in. A room this person already is in, or a member of, is shown without asking again. */
    join(invitation: Invitation, name: string) {
        const {room} = readInvitation(invitation);
        const here = this.list().find(chat => chat.snapshot().room === room && chat.snapshot().phase !== 'out');
        if (here) {
            this.select(here);
            return here;
        }
        const membership = this.load().find(item => item.room === room);
        return membership ? this.enter(chat => chat.resume(), membership) : this.enter(chat => {
            chat.join(invitation, name);
            this.lastName = name;
        });
    }
    /** Goes back to every saved room there is space for, and shows the first of them. */
    resume() {
        const chats = this.saved().map(({room}) => this.load().find(item => item.room === room)!)
            .slice(0, limits.rooms - this.entered.size).map(membership => this.enter(chat => chat.resume(), membership));
        if (chats.length) this.select(chats[0]);
    }
    /** Takes a room that has ended off the list. */
    drop(chat: Chat) {
        const stop = this.entered.get(chat);
        if (!stop || chat.snapshot().phase !== 'out') return;
        stop();
        this.entered.delete(chat);
        chat.dispose();
        if (this.chosen === chat) this.chosen = undefined;
        this.emit();
    }

    /** What the relay lets the maker of a room choose; `undefined` when it cannot be asked. */
    policy(): Promise<EncryptionPolicy | undefined> {
        return this.known ??= fetch(`${this.options.relay.replace(/^ws/, 'http').replace(/\/$/, '')}/v1/policy`)
            .then(response => response.json()).then(({encryption}) => {
                const policy = policies.find(item => item === encryption);
                if (!policy) throw new Error('Unknown policy');
                return policy;
            }).catch(() => {
                this.known = undefined;
                return undefined;
            });
    }

    /** Closes the connections and keeps the memberships. */
    dispose() {
        for (const [chat, stop] of this.entered) {
            stop();
            chat.dispose();
        }
        this.entered.clear();
        this.chosen = undefined;
        this.listeners.clear();
    }

    private enter(begin: (chat: Chat) => void, membership?: Membership) {
        if (this.full) throw new Error('Too many chat rooms');
        const {storage: _, ...options} = this.options;
        const chat = new Chat({...options, membership, onMembership: (kept, room) => this.keep(kept, room)});
        // Throws when the name or the invitation is not valid, before the room is on the list.
        begin(chat);
        // One that ended is replaced by going back to it.
        for (const old of this.list()) if (old.snapshot().room === chat.snapshot().room) this.drop(old);
        this.entered.set(chat, chat.subscribe(() => {
            const {phase, refusal} = chat.snapshot();
            if (phase !== 'out' || refusal) return this.emit();
            // Left, here or in another tab: go on with another room.
            const shown = this.chosen === chat;
            this.drop(chat);
            if (shown) this.select(this.list().at(-1));
        }));
        this.chosen = chat;
        this.emit();
        return chat;
    }
    private emit() {for (const listener of [...this.listeners]) listener();}

    // Read again each time: other tabs enter and leave rooms too.
    private load(): Membership[] {
        try {
            const value: unknown = JSON.parse(this.options.storage?.getItem(storageKey) ?? 'null') ?? this.memory;
            return Array.isArray(value) ? value.filter(isMembership) : [];
        } catch {return this.memory;}
    }
    private keep(membership: Membership | undefined, room: string) {
        const others = this.load().filter(item => item.room !== room);
        this.memory = membership ? [...others, membership] : others;
        try {
            if (this.memory.length) this.options.storage?.setItem(storageKey, JSON.stringify(this.memory));
            else this.options.storage?.removeItem(storageKey);
        } catch {}
    }
}

function isMembership(value: any): value is Membership {
    try {readInvitation(value.key ? `${value.room}.${value.key}` : value.room);} catch {return false;}
    return [value.name, value.id, value.token].every(item => typeof item === 'string') && ['string', 'undefined'].includes(typeof value.title);
}
