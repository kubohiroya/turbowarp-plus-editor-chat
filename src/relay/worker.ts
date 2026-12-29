// SPDX-License-Identifier: MPL-2.0
/** The relay on Cloudflare Workers: one Durable Object per room, asleep while nobody says anything. */
import {roomPattern} from '../protocol.js';
import {ChatRoom, type Peer, type PeerState, type RoomStore} from './room.js';

// The few runtime types used here; the package's own code is typed against the DOM.
interface RelaySocket extends WebSocket {
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
}
interface ObjectState {
    storage: RoomStore;
    acceptWebSocket(socket: RelaySocket): void;
    getWebSockets(): RelaySocket[];
    setWebSocketAutoResponse(pair: object): void;
}
declare const WebSocketPair: new () => {0: RelaySocket; 1: RelaySocket};
declare const WebSocketRequestResponsePair: new (request: string, response: string) => object;

export interface ChatRelayEnv {
    ALLOWED_ORIGINS: string;
    CHAT_ROOMS: {idFromName(name: string): unknown; get(id: unknown): {fetch(request: Request): Promise<Response>}};
}

export class ChatRoomObject {
    private readonly peers = new WeakMap<RelaySocket, Peer>();
    private readonly room: ChatRoom;

    constructor(private readonly state: ObjectState) {
        this.room = new ChatRoom(state.storage, () => state.getWebSockets().map(socket => this.peer(socket)));
        // Answered without waking the room.
        state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    async fetch() {
        const pair = new WebSocketPair();
        this.state.acceptWebSocket(pair[1]);
        return new Response(null, {status: 101, webSocket: pair[0]} as ResponseInit);
    }

    webSocketMessage(socket: RelaySocket, data: unknown) {return this.room.receive(this.peer(socket), data);}
    webSocketClose(socket: RelaySocket) {
        // Completes the closing handshake; without it the other end waits for its close event.
        try {socket.close(1000, '');} catch {}
        return this.room.closed(this.peer(socket));
    }
    webSocketError(socket: RelaySocket) {return this.room.closed(this.peer(socket));}
    alarm() {return this.room.expire();}

    private peer(socket: RelaySocket) {
        let peer = this.peers.get(socket);
        if (!peer) {
            let state = (socket.deserializeAttachment() ?? null) as PeerState;
            peer = {
                get state() {return state;},
                set state(value) {state = value; socket.serializeAttachment(value);},
                send: text => socket.send(text),
                close: (code, reason) => socket.close(code, reason)
            };
            this.peers.set(socket, peer);
        }
        return peer;
    }
}

export default {
    async fetch(request: Request, env: ChatRelayEnv): Promise<Response> {
        const room = /^\/v1\/rooms\/([^/]+)$/.exec(new URL(request.url).pathname)?.[1];
        if (!room || !roomPattern.test(room)) return new Response('Not found', {status: 404});
        const origins = env.ALLOWED_ORIGINS.split(',').map(origin => origin.trim());
        if (!origins.includes(request.headers.get('Origin') ?? '')) return new Response('Forbidden', {status: 403});
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Upgrade required', {status: 426});
        return env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(room)).fetch(request);
    }
};
