// SPDX-License-Identifier: MPL-2.0
/** The relay on Cloudflare Workers: one Durable Object per room, asleep while nobody says anything. */
import {policies, roomPattern, type EncryptionPolicy} from '../protocol.js';
import {placeOf} from './place.js';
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
    /** One of `policies`; without it, encryption is recommended. */
    ENCRYPTION?: string;
    /** `allowed` or `forbidden`: whether new rooms may be kept in an Issue on GitHub. Without it, they may. */
    ISSUE_LOG?: string;
    /** Limits the connections from one place, when the operator set it up. */
    CONNECTIONS?: {limit(options: {key: string}): Promise<{success: boolean}>};
    CHAT_ROOMS: {idFromName(name: string): unknown; get(id: unknown): {fetch(request: Request): Promise<Response>}};
}

/** A setting that is misspelled must not quietly permit what the operator meant to forbid. */
function policyOf({ENCRYPTION = 'recommended'}: Pick<ChatRelayEnv, 'ENCRYPTION'>): EncryptionPolicy {
    const policy = policies.find(item => item === ENCRYPTION.trim());
    if (!policy) throw new Error(`ENCRYPTION must be one of ${policies.join(', ')}`);
    return policy;
}

function issueLogOf({ISSUE_LOG = 'allowed'}: Pick<ChatRelayEnv, 'ISSUE_LOG'>) {
    const value = ISSUE_LOG.trim();
    if (value !== 'allowed' && value !== 'forbidden') throw new Error('ISSUE_LOG must be allowed or forbidden');
    return value === 'allowed';
}

export class ChatRoomObject {
    private readonly peers = new WeakMap<RelaySocket, Peer>();
    private readonly room: ChatRoom;

    constructor(private readonly state: ObjectState, env: ChatRelayEnv) {
        this.room = new ChatRoom(state.storage, () => state.getWebSockets().map(socket => this.peer(socket)), undefined, policyOf(env), issueLogOf(env));
        // Answered without waking the room.
        state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    async fetch(request: Request) {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return Response.json(await this.room.info());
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
        const path = new URL(request.url).pathname;
        const [, room, asked] = /^\/v1\/rooms\/([^/]+)(\/info)?$/.exec(path) ?? [];
        if (path !== '/v1/policy' && !(room && roomPattern.test(room))) return new Response('Not found', {status: 404});
        const origins = env.ALLOWED_ORIGINS.split(',').map(origin => origin.trim());
        const origin = request.headers.get('Origin') ?? '';
        if (!origins.includes(origin)) return new Response('Forbidden', {status: 403});
        const headers = {'access-control-allow-origin': origin, 'vary': 'Origin', 'cache-control': 'no-store'};
        const encryption = policyOf(env), issueLog = issueLogOf(env);
        if (!room) return Response.json({encryption, issueLog}, {headers});
        if (!asked && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Upgrade required', {status: 426});
        // Without an address, as in a local relay, all share one allowance.
        if (env.CONNECTIONS && !(await env.CONNECTIONS.limit({key: placeOf(request.headers.get('CF-Connecting-IP') ?? '')})).success) {
            return new Response('Too many connections', {status: 429});
        }
        const object = env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(room));
        if (!asked) return object.fetch(request);
        return Response.json(await (await object.fetch(new Request(request.url))).json(), {headers});
    }
};
