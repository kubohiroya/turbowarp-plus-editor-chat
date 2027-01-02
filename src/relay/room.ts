// SPDX-License-Identifier: MPL-2.0
/**
 * One room: who belongs to it, who is asking to come in, and what was said. It knows nothing of Cloudflare; the
 * Durable Object in worker.ts gives it storage and connections. Members are equals: any of them can let others in,
 * and the room and its messages are erased when the last one leaves or after a week without activity.
 */
import {limits, permits, randomId, readToRelay, type EncryptionPolicy, type FromRelay, type Icon, type Member, type Message, type RefusalCode, type ToRelay} from '../protocol.js';

export const retention = 7 * 24 * 60 * 60 * 1000;
const burst = 10;
const refill = 1000;
const colors = 8;

/** Kept with the connection, so that it outlives a sleeping relay. */
export type PeerState = {member: string; recording?: true} | {knock: string; name: string} | null;
export interface Peer {
    state: PeerState;
    send(text: string): void;
    close(code: number, reason: string): void;
}
export interface RoomStore {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<unknown>;
    deleteAll(): Promise<void>;
    list<T>(options: {prefix: string}): Promise<Map<string, T>>;
    setAlarm(at: number): Promise<void>;
}
type StoredMember = Member & {tokenHash: string};
type RoomRecord = {encrypted?: boolean; title?: string; members: StoredMember[]; seq: number; joined: number; touched: number};

const messageKey = (seq: number) => `message:${String(seq).padStart(12, '0')}`;

const iconKey = (member: string) => `icon:${member}`;

async function hash(token: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export class ChatRoom {
    private record: RoomRecord | undefined;
    private messages: Message[] = [];
    /** By member id. They are kept apart from the room, which is written with every message. */
    private icons = new Map<string, Icon>();
    private loaded = false;
    private queue: Promise<unknown> = Promise.resolve();
    private readonly allowance = new WeakMap<Peer, {left: number; at: number}>();

    constructor(private readonly store: RoomStore, private readonly peers: () => Iterable<Peer>, private readonly now = Date.now,
        /** What new rooms may be. A room keeps what it was made as, also when the operator changes this. */
        private readonly policy: EncryptionPolicy = 'optional') {}

    receive(peer: Peer, raw: unknown) {
        return this.inOrder(async () => {
            const message = readToRelay(raw);
            if (!message) return this.refuse(peer, 'bad-message');
            await this.handle(peer, message);
        });
    }

    /** The connection of `peer` is gone. */
    closed(peer: Peer) {
        return this.inOrder(async () => {
            const state = peer.state;
            peer.state = null;
            if (!state || !this.record) return;
            if ('knock' in state) this.tellKnocks();
            else this.tellMembers();
        });
    }

    /** The alarm rang: erase a room nobody has used for the retention period. */
    expire() {
        return this.inOrder(async () => {
            if (!this.record) return;
            const due = this.record.touched + retention;
            if (due > this.now()) return this.store.setAlarm(due);
            for (const peer of [...this.peers()]) this.refuse(peer, 'expired');
            await this.erase();
        });
    }

    // One event at a time, so that what a client is told never mixes two of them.
    private inOrder<T>(work: () => Promise<T>) {
        const result = this.queue.then(async () => {
            if (!this.loaded) {
                this.record = await this.store.get<RoomRecord>('room');
                this.messages = [...(await this.store.list<Message>({prefix: 'message:'})).values()];
                this.icons = new Map([...await this.store.list<Icon>({prefix: iconKey('')})].map(([key, icon]) => [key.slice(iconKey('').length), icon]));
                this.loaded = true;
            }
            return work();
        });
        this.queue = result.catch(() => {});
        return result;
    }

    private async handle(peer: Peer, message: ToRelay): Promise<void> {
        const state = peer.state;
        if (!state) return message.type === 'hello' ? this.hello(peer, message) : this.refuse(peer, 'bad-message');
        if (message.type === 'leave') return this.leave(peer);
        if ('knock' in state || message.type === 'hello') return this.refuse(peer, 'bad-message');
        if (message.type === 'recording') {
            if (Boolean(state.recording) === message.active) return;
            // Never drop a stop or silently skip a start when a participant is sending too quickly.
            if (message.active && !this.allow(peer)) return this.refuse(peer, 'bad-message');
            peer.state = {member: state.member, ...message.active && {recording: true}};
            return this.tellMembers();
        }
        if (message.type === 'say') return this.say(peer, state.member, message);
        if (message.type === 'icon') return this.setIcon(peer, state.member, message.icon);
        await this.answer(message.id, message.type === 'admit');
    }

    private async hello(peer: Peer, {name, create, encrypted = false, title, member, after}: Extract<ToRelay, {type: 'hello'}>) {
        if (create) {
            if (this.record) return this.refuse(peer, 'room-exists');
            if (!permits(this.policy, encrypted)) return this.refuse(peer, 'mode-not-allowed');
            this.record = {encrypted, title, members: [], seq: 0, joined: 0, touched: this.now()};
            return this.join(peer, name);
        }
        if (!this.record) return this.refuse(peer, 'room-not-found');
        if (encrypted !== Boolean(this.record.encrypted)) return this.refuse(peer, 'wrong-mode');
        if (member) {
            const known = this.record.members.find(item => item.id === member.id);
            if (!known || known.tokenHash !== await hash(member.token)) return this.refuse(peer, 'not-member');
            peer.state = {member: known.id};
            await this.touch();
            this.welcome(peer, after);
            return this.tellMembers(peer);
        }
        if (this.record.members.length >= limits.members || this.knocks().length >= limits.waiting) {
            return this.refuse(peer, 'room-full');
        }
        peer.state = {knock: randomId(), name};
        this.send(peer, {type: 'waiting'});
        this.tellKnocks();
    }

    private async join(peer: Peer, name: string) {
        const room = this.record!, token = randomId(32);
        const member = {id: randomId(), name, color: room.joined++ % colors, tokenHash: await hash(token)};
        room.members.push(member);
        await this.touch();
        peer.state = {member: member.id};
        this.welcome(peer, undefined, token);
        this.tellMembers(peer);
    }

    private async answer(id: string, admitted: boolean) {
        // Two members may answer at once; the second finds nobody waiting.
        const peer = [...this.peers()].find(item => item.state && 'knock' in item.state && item.state.knock === id);
        if (!peer) return;
        if (!admitted) this.refuse(peer, 'denied');
        else if (this.record!.members.length >= limits.members) this.refuse(peer, 'room-full');
        else await this.join(peer, (peer.state as {name: string}).name);
        this.tellKnocks();
    }

    private async say(peer: Peer, id: string, {id: messageId, text, place, sealed}: Extract<ToRelay, {type: 'say'}>) {
        const room = this.record!, sender = room.members.find(item => item.id === id)!;
        // Nothing readable is kept of an encrypted room, not even by the mistake of an editor.
        if (Boolean(sealed) !== Boolean(room.encrypted)) return this.refuse(peer, 'bad-message');
        const repeated = this.messages.find(item => item.id === messageId && item.from.id === id);
        // The answer to the first sending was lost.
        if (repeated) return this.send(peer, {type: 'said', message: repeated});
        if (!this.allow(peer)) return this.send(peer, {type: 'rejected', id: messageId});
        const message: Message = {seq: ++room.seq, id: messageId, from: {id, name: sender.name, color: sender.color},
            at: this.now(), text, ...place && {place}, ...sealed && {sealed}};
        this.messages.push(message);
        await this.store.put(messageKey(message.seq), message);
        while (this.messages.length > limits.messages) await this.store.delete(messageKey(this.messages.shift()!.seq));
        await this.touch();
        this.tell({type: 'said', message});
    }

    private async setIcon(peer: Peer, id: string, icon: Icon | null) {
        if (!this.allow(peer)) return;
        if (icon) {
            this.icons.set(id, icon);
            await this.store.put(iconKey(id), icon);
        } else {
            this.icons.delete(id);
            await this.store.delete(iconKey(id));
        }
        this.tell({type: 'icon', id, icon});
    }

    private async leave(peer: Peer) {
        const state = peer.state!;
        if ('knock' in state) {
            peer.state = null;
            this.depart(peer);
            return this.tellKnocks();
        }
        const room = this.record!;
        room.members = room.members.filter(item => item.id !== state.member);
        for (const other of [...this.peers()]) {
            if (other.state && 'member' in other.state && other.state.member === state.member) this.depart(other);
        }
        if (room.members.length) {
            this.icons.delete(state.member);
            await this.store.delete(iconKey(state.member));
            await this.touch();
            return this.tellMembers();
        }
        for (const other of [...this.peers()]) if (other.state) this.refuse(other, 'room-not-found');
        await this.erase();
    }

    private depart(peer: Peer) {
        peer.state = null;
        this.send(peer, {type: 'left'});
        this.close(peer);
    }

    private async erase() {
        this.record = undefined;
        this.messages = [];
        this.icons.clear();
        await this.store.deleteAll();
    }

    private async touch() {
        this.record!.touched = this.now();
        await this.store.put('room', this.record);
        await this.store.setAlarm(this.record!.touched + retention);
    }

    private allow(peer: Peer) {
        const now = this.now(), before = this.allowance.get(peer) ?? {left: burst, at: now};
        const left = Math.min(burst, before.left + (now - before.at) / refill);
        this.allowance.set(peer, {left: left >= 1 ? left - 1 : left, at: now});
        return left >= 1;
    }

    private knocks() {
        return [...this.peers()].flatMap(({state}) => state && 'knock' in state ? [{id: state.knock, name: state.name}] : []);
    }

    private presence() {
        const online = new Set<string>(), recording = new Set<string>();
        for (const {state} of this.peers()) {
            if (!state || !('member' in state)) continue;
            online.add(state.member);
            if (state.recording) recording.add(state.member);
        }
        return this.record!.members.map(({id, name, color}) => ({
            id, name, color, online: online.has(id), ...recording.has(id) && {recording: true as const}
        }));
    }

    private welcome(peer: Peer, after = 0, token?: string) {
        this.send(peer, {type: 'welcome', self: (peer.state as {member: string}).member, ...token && {token}, encrypted: Boolean(this.record!.encrypted), title: this.record!.title,
            members: this.presence(), knocks: this.knocks(), messages: this.messages.filter(item => item.seq > after),
            icons: Object.fromEntries(this.icons), recordingSupported: true});
    }

    private tellMembers(except?: Peer) {this.tell({type: 'members', members: this.presence()}, except);}
    private tellKnocks() {this.tell({type: 'knocks', knocks: this.knocks()});}
    private tell(message: FromRelay, except?: Peer) {
        for (const peer of this.peers()) if (peer !== except && peer.state && 'member' in peer.state) this.send(peer, message);
    }

    private refuse(peer: Peer, code: RefusalCode) {
        const state = peer.state;
        peer.state = null;
        this.send(peer, {type: 'refused', code});
        this.close(peer);
        // A member's tab that broke the protocol is gone for the others too.
        if (code === 'bad-message' && state && this.record) {
            if ('member' in state) this.tellMembers();
            else this.tellKnocks();
        }
    }

    // A connection can break between the event and the answer; its own close event follows.
    private send(peer: Peer, message: FromRelay) {try {peer.send(JSON.stringify(message));} catch {}}
    private close(peer: Peer) {try {peer.close(1000, '');} catch {}}
}
