// SPDX-License-Identifier: MPL-2.0
// The client against the real Worker on a local workerd.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {Chat} from '../dist/index.js';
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
    const chat = new Chat({relay: url, retryDelays: [20], storage: {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
        removeItem: key => data.delete(key)}, connect: address => {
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
async function pair(t) {
    const a = open(t), b = open(t);
    a.chat.create('さくら');
    const {room} = await a.until(state => state.phase === 'in');
    b.chat.join(room, 'そら');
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
    assert.deepEqual(again.chat.snapshot().saved, {room, name: 'そら'});
    again.chat.resume();
    const state = await again.until(item => item.phase === 'in');
    assert.deepEqual([state.messages[0].text, state.unread], ['のこる', 0]);
    await a.until(item => item.members.every(member => member.online));
});

test('leaving forgets the membership, and an empty room is gone', async t => {
    const {a, b, room} = await pair(t);
    b.chat.leave();
    assert.equal(b.data.size, 0);
    await a.until(state => state.members.length === 1);
    a.chat.leave();
    assert.equal(a.chat.snapshot().phase, 'out');
    const late = open(t);
    // The relay erases the room as the last member's message arrives.
    await new Promise(resolve => setTimeout(resolve, 100));
    late.chat.join(room, 'あとから');
    assert.equal((await late.until(state => state.phase === 'out' && state.refusal)).refusal, 'room-not-found');
});

test('a silent connection is noticed and replaced', async t => {
    const a = open(t, {chat: {heartbeat: 60}});
    a.chat.create('さくら');
    await a.until(state => state.phase === 'in');
    // With answers coming, it stays.
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(a.sockets.length, 1);
    a.sockets[0].onmessage = () => {};
    const {onmessage} = a.sockets[0];
    assert.ok(onmessage);
    await a.until(state => state.phase === 'reconnecting');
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
