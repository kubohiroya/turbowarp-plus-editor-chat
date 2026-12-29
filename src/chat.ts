// SPDX-License-Identifier: MPL-2.0
/**
 * The connection to one room and what is known of it. It belongs to the page, not to a panel, so the conversation
 * goes on while the panel is closed or moves to another window.
 */
import type {Profile} from './profile.js';
import {cleanName, limits, randomId, readIcon, roomPattern, type FromRelay, type Icon, type Knock, type Message, type Place, type Presence,
    type RefusalCode, type ToRelay} from './protocol.js';

export type Phase = 'out' | 'connecting' | 'waiting' | 'in' | 'reconnecting';
export interface Pending {id: string; text: string; place?: Place; rejected: boolean}
export interface ChatSnapshot {
    phase: Phase;
    room?: string;
    self?: string;
    members: readonly Presence[];
    knocks: readonly Knock[];
    /** By member id; members without one show the first letter of the name. */
    icons: Readonly<Record<string, Icon>>;
    messages: readonly Message[];
    /** Said here, and not yet confirmed by the relay. */
    pending: readonly Pending[];
    /** Messages of others since the conversation was last on show. */
    unread: number;
    /** Why the last attempt ended. */
    refusal?: RefusalCode | 'unreachable';
    /** A room this browser is still a member of, to go back to. */
    saved?: {room: string; name: string};
}
export interface ChatOptions {
    /** The relay, such as `wss://chat.example.workers.dev`. */
    relay: string;
    /** Where the membership is kept, so that a reload can go back to the room. */
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    /** Whose icon the members see. */
    profile?: Pick<Profile, 'icon' | 'subscribe'>;
    connect?(url: string): WebSocket;
    /** Milliseconds before each new attempt after the connection is lost; the last one repeats. */
    retryDelays?: readonly number[];
    /** How often to check a silent connection, in milliseconds. */
    heartbeat?: number;
}
type Membership = {room: string; name: string; id: string; token: string};

const storageKey = 'tw-plus-chat-membership-v1';

export class Chat {
    private readonly listeners = new Set<() => void>();
    private state: ChatSnapshot = {phase: 'out', members: [], knocks: [], icons: {}, messages: [], pending: [], unread: 0};
    private takesIcons = false;
    private readonly stopProfile: (() => void) | undefined;
    private membership: Membership | undefined;
    private name = '';
    private socket: WebSocket | undefined;
    private attempts = 0;
    private retry: ReturnType<typeof setTimeout> | undefined;
    private beat: ReturnType<typeof setInterval> | undefined;
    private heard = false;

    constructor(private readonly options: ChatOptions) {
        this.membership = this.load();
        this.state = {...this.state, saved: this.saved()};
        this.stopProfile = options.profile?.subscribe(() => this.showIcon());
    }

    snapshot(): ChatSnapshot {return this.state;}
    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => {this.listeners.delete(listener);};
    }

    /** Opens a new room with this person as its first member. */
    create(name: string) {this.enter(randomId(), name, true);}
    /** Asks the members of a room to let this person in. */
    join(room: string, name: string) {
        if (!roomPattern.test(room)) throw new Error('Not a chat room id');
        this.enter(room, name, false);
    }
    /** Goes back to the room this browser is still a member of. */
    resume() {
        if (!this.membership || this.state.phase !== 'out') return;
        this.name = this.membership.name;
        this.start(this.membership.room, false);
    }

    /** Leaves for good. The relay erases the room when its last member leaves. */
    leave() {
        const {phase} = this.state;
        if (phase === 'out') return;
        if (this.socket?.readyState === 1 && (phase === 'in' || phase === 'waiting')) this.send({type: 'leave'});
        this.forget();
        this.end();
    }

    /** Returns whether there was something to send. */
    say(text: string, place?: Place) {
        text = text.trim();
        if ((!text && !place) || [...text].length > limits.text || !['in', 'reconnecting'].includes(this.state.phase)) return false;
        const pending = {id: randomId(), text, place, rejected: false};
        this.update({pending: [...this.state.pending, pending]});
        this.sendPending(pending);
        return true;
    }
    /** Sends a message again that the relay did not accept. */
    sayAgain(id: string) {
        const pending = this.state.pending.map(item => item.id === id ? {...item, rejected: false} : item);
        this.update({pending});
        const again = pending.find(item => item.id === id);
        if (again) this.sendPending(again);
    }

    admit(id: string) {if (this.state.phase === 'in') this.send({type: 'admit', id});}
    deny(id: string) {if (this.state.phase === 'in') this.send({type: 'deny', id});}

    /** The conversation is on show up to its end. */
    read() {if (this.state.unread) this.update({unread: 0});}

    /** Closes the connection and keeps the membership. */
    dispose() {
        this.stopProfile?.();
        this.end();
        this.listeners.clear();
    }

    private enter(room: string, name: string, create: boolean) {
        name = cleanName(name);
        if (!name || [...name].length > limits.name) throw new Error('Not a chat name');
        if (this.state.phase !== 'out') throw new Error('Already in a chat room');
        this.forget();
        this.name = name;
        this.start(room, create);
    }

    private start(room: string, create: boolean) {
        this.attempts = 0;
        this.state = {phase: 'connecting', room, members: [], knocks: [], icons: {}, messages: [], pending: [], unread: 0};
        this.open(room, create);
        this.emit();
    }

    private open(room: string, create: boolean) {
        const url = `${this.options.relay.replace(/\/$/, '')}/v1/rooms/${room}`;
        const socket = this.options.connect?.(url) ?? new WebSocket(url);
        this.socket = socket;
        socket.onopen = () => {
            const {membership} = this;
            this.send({type: 'hello', name: this.name, ...create && {create},
                ...membership && {member: {id: membership.id, token: membership.token}, after: this.state.messages.at(-1)?.seq ?? 0}});
            this.heard = true;
            this.beat = setInterval(() => {
                // Nothing since the last check: the network is gone, though the socket has not noticed.
                if (!this.heard) return this.lost(socket);
                this.heard = false;
                socket.send('ping');
            }, this.options.heartbeat ?? 25000);
        };
        socket.onmessage = event => {
            if (socket !== this.socket) return;
            this.heard = true;
            if (event.data !== 'pong') this.receive(JSON.parse(event.data) as FromRelay);
        };
        socket.onclose = () => this.lost(socket);
    }

    private lost(socket: WebSocket) {
        if (socket !== this.socket) return;
        this.disconnect();
        // Before the first welcome there is nothing to go back to, so let the person decide.
        if (!this.membership || this.state.phase === 'connecting') return this.end('unreachable');
        const delays = this.options.retryDelays ?? [1000, 2000, 5000, 10000, 30000];
        this.update({phase: 'reconnecting', knocks: []});
        this.retry = setTimeout(() => this.open(this.state.room!, false), delays[Math.min(this.attempts++, delays.length - 1)]);
    }

    private disconnect() {
        clearTimeout(this.retry);
        clearInterval(this.beat);
        const socket = this.socket;
        this.socket = undefined;
        socket?.close();
    }

    private end(refusal?: ChatSnapshot['refusal']) {
        this.disconnect();
        this.state = {phase: 'out', members: [], knocks: [], icons: {}, messages: [], pending: [], unread: 0, refusal, saved: this.saved()};
        this.emit();
    }

    private receive(message: FromRelay) {
        const {state} = this;
        switch (message.type) {
        case 'waiting':
            return this.update({phase: 'waiting'});
        case 'welcome': {
            this.attempts = 0;
            if (message.token) this.keep({room: state.room!, name: this.name, id: message.self, token: message.token});
            // What was said before coming in, or before a reload, is history and not news.
            const news = state.phase === 'reconnecting' ? message.messages.filter(item => item.from.id !== message.self).length : 0;
            const confirmed = new Set(message.messages.map(item => item.id));
            const pending = state.pending.filter(item => !confirmed.has(item.id));
            this.takesIcons = Boolean(message.icons);
            this.update({phase: 'in', self: message.self, icons: message.icons ?? {}, members: message.members, knocks: message.knocks,
                messages: [...state.messages, ...message.messages], pending, unread: state.unread + news});
            for (const item of pending) if (!item.rejected) this.sendPending(item);
            this.showIcon();
            return;
        }
        case 'members':
            return this.update({members: message.members, icons: Object.fromEntries(
                Object.entries(state.icons).filter(([id]) => message.members.some(member => member.id === id)))});
        case 'icon': {
            const {[message.id]: _, ...icons} = state.icons;
            return this.update({icons: message.icon ? {...icons, [message.id]: message.icon} : icons});
        }
        case 'knocks':
            return this.update({knocks: message.knocks});
        case 'said': {
            const said = message.message, own = said.from.id === state.self;
            if (state.messages.some(item => item.seq === said.seq)) return;
            return this.update({messages: [...state.messages, said],
                pending: own ? state.pending.filter(item => item.id !== said.id) : state.pending,
                unread: state.unread + (own ? 0 : 1)});
        }
        case 'rejected':
            return this.update({pending: state.pending.map(item => item.id === message.id ? {...item, rejected: true} : item)});
        case 'refused':
            this.forget();
            return this.end(message.code);
        case 'left':
            // Left from another tab of this browser.
            this.forget();
            return this.end();
        }
    }

    /** Tells the room this person's icon when it shows another one. */
    private showIcon() {
        const {phase, self, icons} = this.state, {profile} = this.options;
        if (!profile || !this.takesIcons || phase !== 'in') return;
        const icon = profile.icon();
        if (JSON.stringify(icon) !== JSON.stringify(readIcon(icons[self!]) ?? null)) this.send({type: 'icon', icon});
    }

    private send(message: ToRelay) {this.socket?.send(JSON.stringify(message));}
    private sendPending({id, text, place}: Pending) {
        if (this.state.phase === 'in') this.send({type: 'say', id, text, place});
    }
    private update(change: Partial<ChatSnapshot>) {
        this.state = {...this.state, ...change};
        this.emit();
    }
    private emit() {for (const listener of [...this.listeners]) listener();}

    private saved() {return this.membership && {room: this.membership.room, name: this.membership.name};}
    // Storage can be blocked or full; the chat then works until the page is closed.
    private load(): Membership | undefined {
        try {
            const value = JSON.parse(this.options.storage?.getItem(storageKey) ?? 'null') as Membership | null;
            if (value && roomPattern.test(value.room) && [value.name, value.id, value.token].every(item => typeof item === 'string')) return value;
        } catch {}
        return undefined;
    }
    private keep(membership: Membership) {
        this.membership = membership;
        try {this.options.storage?.setItem(storageKey, JSON.stringify(membership));} catch {}
    }
    private forget() {
        const room = this.membership?.room;
        this.membership = undefined;
        try {if (room) this.options.storage?.removeItem(storageKey);} catch {}
    }
}
