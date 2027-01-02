// SPDX-License-Identifier: MPL-2.0
// The client against the real Worker on a local workerd.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {Chat} from '../dist/index.js';
import {placeOf} from '../dist/relay/place.js';
import {limits} from '../dist/protocol.js';
import {startRelay} from '../demo/server.js';

const origin = 'https://editor.example';
let relay, url;
before(async () => {
    const started = await startRelay(origin);
    relay = started.relay;
    url = `ws://127.0.0.1:${started.port}`;
});
after(() => relay.dispose());

function open(t, options = {}) {
    const data = options.data ?? new Map(), sockets = [];
    const chat = new Chat({relay: url, retryDelays: [20], membership: data.get('kept'), onMembership: kept => {
        if (kept) data.set('kept', kept); else data.delete('kept');}, connect: address => {
        const socket = new WebSocket(address, {headers: {Origin: origin}});
        sockets.push(socket);
        return socket;
    }, ...options.chat});
    t.after(() => chat.dispose());
    return {chat, data, sockets, until: (check, what) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error(`${what ?? check}: ${JSON.stringify(chat.snapshot())}`)), 5000);
        const look = () => {if (check(chat.snapshot())) {clearTimeout(timer); stop(); resolve(chat.snapshot());}};
        const stop = chat.subscribe(look);
        look();
    })};
}
async function pair(t, encrypted) {
    const a = open(t), b = open(t);
    a.chat.create('さくら', {encrypted});
    const {room} = await a.until(state => state.phase === 'in');
    b.chat.join(a.chat.invitation(), 'そら');
    await b.until(state => state.phase === 'waiting');
    a.chat.admit((await a.until(state => state.knocks.length === 1)).knocks[0].id);
    await b.until(state => state.phase === 'in');
    return {a, b, room};
}

test('two people talk, and the unread count follows', async t => {
    const {a, b} = await pair(t);
    a.chat.say(' こんにちは ', {target: 'ネコ', label: 'ネコ'});
    const {messages: [message], unread} = await b.until(state => state.messages.length === 1);
    assert.deepEqual([message.text, message.from.name, message.place.target, unread], ['こんにちは', 'さくら', 'ネコ', 1]);
    b.chat.read();
    assert.equal(b.chat.snapshot().unread, 0);
    const own = await a.until(state => state.messages.length === 1 && !state.pending.length);
    assert.equal(own.unread, 0);
});

test('what is written while the connection is down arrives once, in order, on both sides', async t => {
    const {a, b} = await pair(t);
    a.chat.say('1');
    await b.until(state => state.messages.length === 1);
    a.sockets.at(-1).close();
    await a.until(state => state.phase === 'reconnecting');
    a.chat.say('2');
    b.chat.say('3');
    b.chat.say('4');
    const texts = state => state.messages.map(item => item.text);
    await a.until(state => state.messages.length === 4 && !state.pending.length);
    await b.until(state => state.messages.length === 4);
    assert.deepEqual(texts(a.chat.snapshot()), texts(b.chat.snapshot()));
    assert.deepEqual(texts(a.chat.snapshot()).toSorted(), ['1', '2', '3', '4']);
    assert.equal(a.chat.snapshot().unread, 2);
});

test('a reload goes back to the room without a new approval', async t => {
    const {a, b, room} = await pair(t);
    b.chat.say('のこる');
    await a.until(state => state.messages.length === 1);
    b.chat.dispose();
    await a.until(state => state.members.some(item => !item.online));
    const again = open(t, {data: b.data});
    assert.equal(b.data.get('kept').room, room);
    again.chat.resume();
    const state = await again.until(item => item.phase === 'in');
    assert.deepEqual([state.messages[0].text, state.unread], ['のこる', 0]);
    await a.until(item => item.members.every(member => member.online));
});

test('leaving forgets the membership, and an empty room is gone', async t => {
    const {a, b} = await pair(t), invitation = a.chat.invitation();
    b.chat.leave();
    assert.equal(b.data.size, 0);
    await a.until(state => state.members.length === 1);
    a.chat.leave();
    assert.equal(a.chat.snapshot().phase, 'out');
    const late = open(t);
    // The relay erases the room as the last member's message arrives.
    await new Promise(resolve => setTimeout(resolve, 100));
    late.chat.join(invitation, 'あとから');
    assert.equal((await late.until(state => state.phase === 'out' && state.refusal)).refusal, 'room-not-found');
});

test('a silent connection is noticed and replaced', async t => {
    // The test moves the clock, so that a slow machine does not look like a silent relay.
    t.mock.timers.enable({apis: ['setInterval']});
    const a = open(t), check = () => t.mock.timers.tick(25000);
    a.chat.create('さくら');
    await a.until(state => state.phase === 'in');
    const [socket] = a.sockets;
    // With answers coming, it stays.
    for (let time = 0; time < 3; time++) {
        const answer = new Promise(resolve => socket.addEventListener('message', ({data}) => {if (data === 'pong') resolve();}));
        check();
        await answer;
    }
    assert.equal(a.chat.snapshot().phase, 'in');
    assert.equal(a.sockets.length, 1);
    socket.onmessage = () => {};
    check();
    assert.equal(a.chat.snapshot().phase, 'in');
    check();
    assert.equal(a.chat.snapshot().phase, 'reconnecting');
    await a.until(state => state.phase === 'in');
    assert.equal(a.sockets.length, 2);
});

test('an unreachable relay is reported instead of being tried forever', async t => {
    const a = open(t, {chat: {relay: 'ws://127.0.0.1:9'}});
    a.chat.create('さくら');
    assert.equal((await a.until(state => state.phase === 'out')).refusal, 'unreachable');
});

test('other pages and other addresses are turned away', async () => {
    const at = (path, headers) => relay.dispatchFetch(`http://relay${path}`, {headers}).then(response => response.status);
    const room = `/v1/rooms/${'A'.repeat(22)}`;
    assert.equal(await at(room, {Upgrade: 'websocket', Origin: 'https://other.example'}), 403);
    assert.equal(await at(room, {Upgrade: 'websocket'}), 403);
    assert.equal(await at(room, {Origin: origin}), 426);
    assert.equal(await at('/v1/rooms/short', {Upgrade: 'websocket', Origin: origin}), 404);
    assert.equal(await at('/', {}), 404);
});

test('in an encrypted room the relay sees neither words nor places; without encryption it does', async t => {
    for (const encrypted of [true, false]) {
        const {a, b, room} = await pair(t, encrypted);
        const {sockets: [socket]} = b, frames = [], {onmessage} = socket;
        socket.onmessage = event => {frames.push(event.data); onmessage(event);};
        a.chat.say('ひみつのさくせん', {target: 'ネコ', label: 'ネコのブロック'});
        const {messages: [message]} = await b.until(state => state.messages.length === 1);
        assert.deepEqual([message.text, message.place], ['ひみつのさくせん', {target: 'ネコ', label: 'ネコのブロック'}]);
        assert.equal(/ひみつ|ネコ/.test(frames.join()), !encrypted);
        assert.equal(a.chat.invitation() === room, !encrypted);
        // The address that is asked for never holds the key.
        assert.ok(a.sockets.every(item => item.url.endsWith(`/v1/rooms/${room}`)));
        a.chat.leave(); b.chat.leave();
    }
});

test('a sealed message cannot be changed, moved to another author or repeated under another id', async () => {
    const {Cipher, newKey} = await import('../dist/cipher.js');
    const key = newKey(), cipher = new Cipher(key, 'room'), sealed = await cipher.seal('a', '1', {text: 'やあ'});
    assert.deepEqual(await cipher.open('a', '1', sealed), {text: 'やあ'});
    assert.equal(await cipher.open('b', '1', sealed), undefined);
    assert.equal(await cipher.open('a', '2', sealed), undefined);
    assert.equal(await new Cipher(key, 'other').open('a', '1', sealed), undefined);
    assert.equal(await new Cipher(newKey(), 'room').open('a', '1', sealed), undefined);
    assert.equal(await cipher.open('a', '1', (sealed[0] === 'A' ? 'B' : 'A') + sealed.slice(1)), undefined);
    assert.notEqual(await cipher.seal('a', '1', {text: 'やあ'}), sealed);
    const long = await cipher.seal('a'.repeat(22), 'b'.repeat(22), {text: '😀'.repeat(limits.text), place: {target: '語'.repeat(limits.id), block: '語'.repeat(limits.id), label: '語'.repeat(limits.label)}});
    assert.ok(long.length <= limits.sealed);
});

test('the policy is told to the editor, and a misspelled one permits nothing', async t => {
    const at = (relay, from = origin) => relay.dispatchFetch('http://relay/v1/policy', {headers: {Origin: from}});
    const answer = await at(relay);
    assert.deepEqual(await answer.json(), {encryption: 'recommended', issueLog: true});
    assert.equal(answer.headers.get('access-control-allow-origin'), origin);
    assert.equal((await at(relay, 'https://other.example')).status, 403);
    const wrong = await startRelay(origin, 0, 'require');
    t.after(() => wrong.relay.dispose());
    const status = await wrong.relay.dispatchFetch(`http://relay/v1/rooms/${'A'.repeat(22)}`, {headers: {Origin: origin, Upgrade: 'websocket'}}).then(response => response.status, () => 500);
    assert.equal(status, 500);
});

test('one place on the network cannot connect without end, and others are not held up by it', async t => {
    const {relay: limited} = await startRelay(origin, 0, undefined, 3);
    t.after(() => limited.dispose());
    const connect = (address, headers = {Upgrade: 'websocket'}) => limited.dispatchFetch(`http://relay/v1/rooms/${'A'.repeat(22)}`, {headers: {Origin: origin, 'CF-Connecting-IP': address, ...headers}})
        .then(response => {response.webSocket?.accept(); response.webSocket?.close(); return response.status;});
    const all = [];
    for (let i = 0; i < 5; i++) all.push(await connect('192.0.2.1'));
    assert.deepEqual(all, [101, 101, 101, 429, 429]);
    assert.equal(await connect('192.0.2.2'), 101);
    // Another address of the same home, then another home.
    for (let i = 1; i < 4; i++) assert.equal(await connect(`2001:db8:0:1::${i}`), 101);
    assert.equal(await connect('2001:db8:0:1:ffff::1'), 429);
    assert.equal(await connect('2001:db8:0:2::1'), 101);
    // What is not a connection does not count.
    assert.equal(await connect('192.0.2.3', {}), 426);
});

test('addresses of one IPv6 network are one place, however they are written', () => {
    assert.equal(placeOf('192.0.2.1'), '192.0.2.1');
    assert.equal(placeOf('2001:db8::1'), '2001:db8:0:0');
    assert.equal(placeOf('2001:0DB8:0000:0000:1:2:3:4'), '2001:db8:0:0');
    assert.equal(placeOf('::1'), '0:0:0:0');
    assert.equal(placeOf('2001:db8:1:2::'), '2001:db8:1:2');
});
