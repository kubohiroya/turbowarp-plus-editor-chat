// SPDX-License-Identifier: MPL-2.0
/**
 * The connection to one room and what is known of it. It belongs to the page, not to a panel, so the conversation
 * goes on while the panel is closed or moves to another window.
 */
import {Cipher} from './cipher.js';
import {newInvitation, readInvitation, type Invitation} from './invitation.js';
import type {Profile} from './profile.js';
import {cleanName, limits, randomId, readIcon, type FromRelay, type Icon, type Knock, type Message, type Place, type Presence,
    type RefusalCode, type ToRelay} from './protocol.js';

export type Phase = 'out' | 'connecting' | 'waiting' | 'in' | 'reconnecting';
export interface Pending {id: string; text: string; place?: Place; rejected: boolean}
export interface ChatSnapshot {
    phase: Phase;
    room?: string;
    /** What its maker called the room; known from the first time in it. */
    title?: string;
    /** Whether the relay cannot read what is said in this room. */
    encrypted?: boolean;
    self?: string;
    recordingSupported?: true;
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
}
export interface ChatOptions {
    /** The relay, such as `wss://chat.example.workers.dev`. */
    relay: string;
    /** A room to go back to with `resume`, without asking its members again. */
    membership?: Membership;
    /** Told what to keep for `membership`; `undefined` once this person is no longer a member. */
    onMembership?(membership: Membership | undefined, room: string): void;
    /** Whose icon the members see. */
    profile?: Pick<Profile, 'icon' | 'subscribe'>;
    connect?(url: string): WebSocket;
    /** Milliseconds before each new attempt after the connection is lost; the last one repeats. */
    retryDelays?: readonly number[];
    /** How often to check a silent connection, in milliseconds. */
    heartbeat?: number;
}
export type Membership = {room: string; key?: string; title?: string; name: string; id: string; token: string};

export class Chat {
    private readonly listeners = new Set<() => void>();
    private state: ChatSnapshot = {phase: 'out', members: [], knocks: [], icons: {}, messages: [], pending: [], unread: 0};
    private takesIcons = false;
    private readonly stopProfile: (() => void) | undefined;
    private membership: Membership | undefined;
    private name = '';
    private cipher: Cipher | undefined;
    // Sealing and opening take a moment; these keep the order.
    private inbox: Promise<unknown> = Promise.resolve();
    private outbox: Promise<unknown> = Promise.resolve();
    private titled: Promise<string | undefined> | undefined;
    private socket: WebSocket | undefined;
    private attempts = 0;
    private retry: ReturnType<typeof setTimeout> | undefined;
    private beat: ReturnType<typeof setInterval> | undefined;
    private heard = false;

    constructor(private readonly options: ChatOptions) {
        this.membership = options.membership;
        this.stopProfile = options.profile?.subscribe(() => this.showIcon());
    }

    snapshot(): ChatSnapshot {return this.state;}
    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => {this.listeners.delete(listener);};
    }

    /** What the link for others carries: the room, and the key if it is encrypted. */
    invitation(): Invitation | undefined {
        const {room} = this.state;
        return room && (this.cipher ? `${room}.${this.cipher.key}` : room);
    }

    /** Opens a new room with this person as its first member. */
    create(name: string, {encrypted = true, title}: {encrypted?: boolean; title?: string} = {}) {
        title = title && cleanName(title);
        if (title && [...title].length > limits.title) throw new Error('Not a chat room title');
        this.enter(newInvitation(encrypted), name, true, title);
    }
    /** Asks the members of a room to let this person in. */
    join(invitation: Invitation, name: string) {this.enter(invitation, name, false);}
    /** Goes back to the room this browser is still a member of. */
    resume() {
        if (!this.membership || this.state.phase !== 'out') return;
        this.name = this.membership.name;
        this.start(this.membership, false);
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

    /** Notify the room about this connection. The host repeats the current state on each welcome. */
    setRecording(active: boolean) {
        if (!this.state.recordingSupported || this.state.phase !== 'in' || this.socket?.readyState !== 1) return false;
        this.send({type: 'recording', active});
        return true;
    }

    /** The conversation is on show up to its end. */
    read() {if (this.state.unread) this.update({unread: 0});}

    /** Closes the connection and keeps the membership. */
    dispose() {
        this.stopProfile?.();
        this.end();
        this.listeners.clear();
    }

    private enter(invitation: Invitation, name: string, create: boolean, title?: string) {
        name = cleanName(name);
        if (!name || [...name].length > limits.name) throw new Error('Not a chat name');
        if (this.state.phase !== 'out') throw new Error('Already in a chat room');
        const to = readInvitation(invitation);
        this.forget();
        this.name = name;
        this.start({...to, title}, create);
    }

    private start({room, key, title}: {room: string; key?: string; title?: string}, create: boolean) {
        this.attempts = 0;
        this.cipher = key ? new Cipher(key, room) : undefined;
        if (create && title) {
            this.titled = this.cipher ? this.cipher.seal('', titleId, {text: title}) : Promise.resolve(title);
            this.titled.catch(() => {});
        }
        this.state = {phase: 'connecting', room, title, encrypted: Boolean(key), members: [], knocks: [], icons: {}, messages: [], pending: [], unread: 0};
        this.open(room, create);
        this.emit();
    }

    private open(room: string, create: boolean) {
        const url = `${this.options.relay.replace(/\/$/, '')}/v1/rooms/${room}`;
        const socket = this.options.connect?.(url) ?? new WebSocket(url);
        this.socket = socket;
        socket.onopen = async () => {
            const title = create ? await this.titled : undefined;
            if (socket !== this.socket) return;
            const {membership} = this;
            this.send({type: 'hello', name: this.name, encrypted: Boolean(this.cipher), ...create && {create, title},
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
            if (event.data === 'pong') return;
            const message = JSON.parse(event.data) as FromRelay;
            const {cipher} = this;
            if (!cipher) return this.receive(readable(message));
            this.inbox = this.inbox.then(async () => {
                const opened = await open(cipher, message);
                if (socket === this.socket) this.receive(opened);
            }).catch(error => {console.error(error);});
        };
        // After what arrived before it, such as why the relay closed the connection.
        socket.onclose = () => {
            if (this.cipher) this.inbox = this.inbox.then(() => this.lost(socket));
            else this.lost(socket);
        };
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
        this.state = {phase: 'out', members: [], knocks: [], icons: {}, messages: [], pending: [], unread: 0, refusal, room: this.state.room, title: this.state.title};
        this.emit();
    }

    private receive(message: FromRelay) {
        const {state} = this;
        switch (message.type) {
        case 'waiting':
            return this.update({phase: 'waiting'});
        case 'welcome': {
            // Never go on in a room that is not what this person was told it is.
            if (Boolean(message.encrypted) !== Boolean(this.cipher)) {
                this.send({type: 'leave'});
                this.forget();
                return this.end('wrong-mode');
            }
            this.attempts = 0;
            const title = message.title ?? state.title;
            if (message.token) this.keep({room: state.room!, ...this.cipher && {key: this.cipher.key}, ...title && {title}, name: this.name, id: message.self, token: message.token});
            // What was said before coming in, or before a reload, is history and not news.
            const news = state.phase === 'reconnecting' ? message.messages.filter(item => item.from.id !== message.self).length : 0;
            const confirmed = new Set(message.messages.map(item => item.id));
            const pending = state.pending.filter(item => !confirmed.has(item.id));
            this.takesIcons = Boolean(message.icons);
            this.update({phase: 'in', title, self: message.self, recordingSupported: message.recordingSupported, icons: message.icons ?? {}, members: message.members, knocks: message.knocks,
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
        if (this.state.phase !== 'in') return;
        const {cipher, socket} = this, {self} = this.state;
        if (!cipher) return this.send({type: 'say', id, text, place});
        this.outbox = this.outbox.then(async () => {
            const sealed = await cipher.seal(self!, id, {text, place});
            if (socket !== this.socket) return;
            if (sealed.length > limits.sealed) this.receive({type: 'rejected', id});
            else this.send({type: 'say', id, text: '', sealed});
        }).catch(error => {
            console.error(error);
            this.receive({type: 'rejected', id});
        });
    }
    private update(change: Partial<ChatSnapshot>) {
        this.state = {...this.state, ...change};
        this.emit();
    }
    private emit() {for (const listener of [...this.listeners]) listener();}

    private keep(membership: Membership) {
        this.membership = membership;
        this.options.onMembership?.(membership, membership.room);
    }
    private forget() {
        const room = this.membership?.room;
        this.membership = undefined;
        if (room) this.options.onMembership?.(undefined, room);
    }
}

const titleId = 'title';

/** What a relay says in a room without encryption. Anything sealed there has no key. */
const readable = (message: FromRelay) => mapMessages(message, item => item.sealed ? {...item, unreadable: true} : item);

/** Opens what was sealed. What was not is shown as unreadable: in an encrypted room no member writes such a message. */
async function open(cipher: Cipher, message: FromRelay): Promise<FromRelay> {
    const all = message.type === 'welcome' ? message.messages : message.type === 'said' ? [message.message] : [];
    const opened = new Map(await Promise.all(all.map(async ({sealed, text, place, ...item}): Promise<[number, Message]> => {
        const said = sealed && await cipher.open(item.from.id, item.id, sealed);
        return [item.seq, said ? {...item, ...said} : {...item, text: '', unreadable: true}];
    })));
    // A title that cannot be opened is left out; whoever joined knows the room by its place in the list.
    if (message.type === 'welcome' && message.title) message = {...message, title: cleanName((await cipher.open('', titleId, message.title))?.text ?? '') || undefined};
    return mapMessages(message, item => opened.get(item.seq)!);
}
function mapMessages(message: FromRelay, change: (item: Message) => Message): FromRelay {
    if (message.type === 'welcome') return {...message, messages: message.messages.map(change)};
    return message.type === 'said' ? {...message, message: change(message.message)} : message;
}
