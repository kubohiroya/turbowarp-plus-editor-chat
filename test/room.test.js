// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ChatRoom, retention} from '../dist/relay/room.js';
import {limits, readIcon} from '../dist/protocol.js';

function memory() {
    const data = new Map(), store = {
        data, alarm: undefined,
        get: async key => structuredClone(data.get(key)), put: async (key, value) => {data.set(key, structuredClone(value));},
        delete: async key => data.delete(key), deleteAll: async () => data.clear(),
        list: async ({prefix}) => new Map([...data].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a < b ? -1 : 1)),
        setAlarm: async at => {store.alarm = at;}
    };
    return store;
}
function setup() {
    const store = memory(), peers = new Set(), clock = {now: 1_000_000};
    const world = {store, clock, room: new ChatRoom(store, () => peers, () => clock.now),
        // The Durable Object slept and woke: only storage and connections are left.
        sleep() {world.room = new ChatRoom(store, () => peers, () => clock.now);},
        connect() {
            const peer = {state: null, got: [], open: true, send: text => peer.got.push(JSON.parse(text)),
                close() {peer.open = false; peers.delete(peer);},
                say: message => world.room.receive(peer, typeof message === 'string' ? message : JSON.stringify(message)),
                last: type => peer.got.findLast(item => item.type === type),
                async drop() {peers.delete(peer); await world.room.closed(peer);}};
            peers.add(peer);
            return peer;
        },
        async create(name = 'さくら') {const peer = world.connect(); await peer.say({type: 'hello', name, create: true}); return peer;},
        async enter(host, name) {
            const peer = world.connect();
            await peer.say({type: 'hello', name});
            await host.say({type: 'admit', id: host.last('knocks').knocks.at(-1).id});
            return peer;
        }};
    return world;
}
const text = (id, words = id) => ({type: 'say', id, text: words});

test('someone with the link hears and says nothing until a member lets them in', async () => {
    const world = setup(), host = await world.create();
    await host.say(text('1', '秘密'));
    const guest = world.connect();
    await guest.say({type: 'hello', name: 'そら'});
    await host.say(text('2', 'まだ秘密'));
    assert.deepEqual(guest.got, [{type: 'waiting'}]);
    const [knock] = host.last('knocks').knocks;
    assert.equal(knock.name, 'そら');
    await host.say({type: 'admit', id: knock.id});
    const welcome = guest.last('welcome');
    assert.deepEqual(welcome.messages.map(item => item.text), ['秘密', 'まだ秘密']);
    assert.ok(welcome.token);
    assert.deepEqual(host.last('knocks').knocks, []);
    assert.deepEqual(host.last('members').members.map(item => [item.name, item.online]), [['さくら', true], ['そら', true]]);
    // The secret of a member is never told to others, nor kept as it is.
    assert.doesNotMatch(JSON.stringify(host.got), new RegExp(welcome.token));
    assert.doesNotMatch(JSON.stringify([...world.store.data]), new RegExp(welcome.token));
});

test('a person waiting cannot speak or let themselves in', async () => {
    const world = setup(), host = await world.create();
    for (const attempt of [text('x'), {type: 'admit', id: 'x'}, {type: 'hello', name: 'b', create: true}]) {
        const guest = world.connect();
        await guest.say({type: 'hello', name: 'a'});
        await guest.say(attempt);
        assert.equal(guest.last('refused').code, 'bad-message');
        assert.equal(guest.open, false);
        assert.deepEqual(host.last('knocks').knocks, []);
    }
    assert.equal(host.last('said'), undefined);
});

test('a declined request ends, and the room goes on', async () => {
    const world = setup(), host = await world.create(), guest = world.connect();
    await guest.say({type: 'hello', name: 'だれか'});
    await host.say({type: 'deny', id: host.last('knocks').knocks[0].id});
    assert.equal(guest.last('refused').code, 'denied');
    assert.equal(host.last('members')?.members.length ?? 1, 1);
});

test('a room is made on purpose only, and once', async () => {
    const world = setup(), early = world.connect();
    await early.say({type: 'hello', name: 'a'});
    assert.equal(early.last('refused').code, 'room-not-found');
    await world.create();
    assert.equal((await world.create('b')).last('refused').code, 'room-exists');
});

test('a member returns after the relay slept, without approval, and gets what was missed', async () => {
    const world = setup(), host = await world.create(), guest = await world.enter(host, 'そら');
    const {self, token} = guest.last('welcome');
    await host.say(text('1'));
    await guest.drop();
    assert.deepEqual(host.last('members').members.map(item => item.online), [true, false]);
    world.sleep();
    await host.say(text('2'));
    const back = world.connect();
    await back.say({type: 'hello', name: 'そら', member: {id: self, token}, after: 1});
    assert.deepEqual(back.last('welcome').messages.map(item => [item.seq, item.text]), [[2, '2']]);
    assert.deepEqual(host.last('members').members.map(item => item.online), [true, true]);
    const thief = world.connect();
    await thief.say({type: 'hello', name: 'そら', member: {id: self, token: 'guess'}});
    assert.equal(thief.last('refused').code, 'not-member');
});

test('a message sent again after a lost answer appears once', async () => {
    const world = setup(), host = await world.create(), guest = await world.enter(host, 'そら');
    await host.say(text('same'));
    world.sleep();
    await host.say(text('same'));
    assert.equal(guest.got.filter(item => item.type === 'said').length, 1);
    assert.equal(host.got.filter(item => item.type === 'said').length, 2);
    // Another member's message may happen to have the same id.
    await guest.say(text('same'));
    assert.equal(host.last('said').message.seq, 2);
});

test('the author, order and time come from the relay, whatever the message claims', async () => {
    const world = setup(), host = await world.create();
    await host.say({...text('1'), from: {id: 'x', name: '先生'}, seq: 99, at: 1, place: {target: 'ネコ', block: 'b', label: 'ネコ', extra: 1}});
    const {message} = host.last('said');
    assert.deepEqual([message.from.name, message.seq, message.at], ['さくら', 1, world.clock.now]);
    assert.deepEqual(message.place, {target: 'ネコ', label: 'ネコ', block: 'b'});
});

test('too many messages at once are turned back one by one, and later ones pass', async () => {
    const world = setup(), host = await world.create();
    for (let i = 0; i < 12; i++) await host.say(text(String(i)));
    assert.deepEqual(host.got.filter(item => item.type === 'rejected').map(item => item.id), ['10', '11']);
    world.clock.now += 1000;
    await host.say(text('10'));
    assert.equal(host.last('said').message.text, '10');
});

test('only the newest messages are kept', async () => {
    const world = setup(), host = await world.create();
    for (let i = 0; i < limits.messages + 3; i++) {world.clock.now += 1000; await host.say(text(String(i)));}
    assert.equal([...world.store.data.keys()].filter(key => key.startsWith('message:')).length, limits.messages);
    world.sleep();
    const {self, token} = host.last('welcome'), back = world.connect();
    await back.say({type: 'hello', name: 'a', member: {id: self, token}});
    assert.equal(back.last('welcome').messages[0].text, '3');
    assert.equal(back.last('welcome').messages.at(-1).seq, limits.messages + 3);
});

test('leaving closes the member\'s other tabs, and the last one to leave erases everything', async () => {
    const world = setup(), host = await world.create(), guest = await world.enter(host, 'そら');
    const {self, token} = guest.last('welcome'), tab = world.connect();
    await tab.say({type: 'hello', name: 'そら', member: {id: self, token}});
    await guest.say({type: 'leave'});
    assert.deepEqual([guest.open, tab.open, host.open], [false, false, true]);
    assert.deepEqual(host.last('members').members.map(item => item.name), ['さくら']);
    const waiting = world.connect();
    await waiting.say({type: 'hello', name: 'あとから'});
    await host.say({type: 'leave'});
    assert.equal(waiting.last('refused').code, 'room-not-found');
    assert.equal(world.store.data.size, 0);
});

test('a room is erased a week after it was last used, not a week after it began', async () => {
    const world = setup(), host = await world.create();
    world.clock.now += retention - 1000;
    await host.say(text('1'));
    world.clock.now += 1000;
    await world.room.expire();
    assert.equal(host.open, true);
    world.clock.now = world.store.alarm;
    await world.room.expire();
    assert.equal(host.last('refused').code, 'expired');
    assert.equal(world.store.data.size, 0);
});

test('frames that are not valid end the connection', async () => {
    const long = 'あ'.repeat(limits.text + 1);
    for (const frame of ['{', 'null', '[]', '{"type":"other"}', text('1', long), text('1', '  '), {...text('1'), place: {target: 1, label: 'x'}}]) {
        const world = setup(), host = await world.create();
        await host.say(frame);
        assert.equal(host.last('refused')?.code, 'bad-message', JSON.stringify(frame).slice(0, 40));
    }
    for (const name of ['', ' \u202e ', 'x'.repeat(limits.name + 1), 7]) {
        const peer = setup().connect();
        await peer.say({type: 'hello', name, create: true});
        assert.equal(peer.last('refused').code, 'bad-message');
    }
});

test('icons reach the members, survive a sleeping relay and go with their owner', async () => {
    const world = setup(), host = await world.create(), guest = await world.enter(host, 'そら');
    const id = guest.last('welcome').self, image = 'data:image/png;base64,iVBORw0KGgo=';
    assert.deepEqual(guest.last('welcome').icons, {});
    await guest.say({type: 'icon', icon: {github: 7, login: 'secret'}});
    assert.deepEqual(host.last('icon'), {type: 'icon', id, icon: {github: 7}});
    await guest.say({type: 'icon', icon: {image}});
    world.sleep();
    const late = await world.enter(host, 'うみ');
    assert.deepEqual(late.last('welcome').icons, {[id]: {image}});
    await guest.say(text('1'));
    assert.doesNotMatch(JSON.stringify(host.last('said')), /base64/);
    await guest.say({type: 'leave'});
    assert.doesNotMatch(JSON.stringify([...world.store.data]), /base64/);
});

test('an icon is a GitHub id or a small picture, never another address', () => {
    for (const icon of [{github: '7'}, {github: -1}, {github: 1.5}, {image: 'https://example.com/a.png'}, {image: 'data:image/svg+xml;base64,PHN2Zz4='},
        {image: `data:image/png;base64,${'A'.repeat(limits.icon)}`}, {}, undefined]) assert.equal(readIcon(icon), undefined);
});

test('the operator decides what rooms may be made, and a room stays what it was made as', async () => {
    const allowed = {required: [true], recommended: [true, false], optional: [true, false], 'plain-recommended': [true, false], 'plain-required': [false]};
    for (const [policy, ways] of Object.entries(allowed)) for (const encrypted of [true, false]) {
        const peers = new Set(), got = [], peer = {state: null, send: text => got.push(JSON.parse(text)), close() {}};
        peers.add(peer);
        const store = memory();
        const say = (room, message) => room.receive(peer, JSON.stringify(message));
        await say(new ChatRoom(store, () => peers, Date.now, policy), {type: 'hello', name: 'a', create: true, encrypted});
        if (!ways.includes(encrypted)) {
            assert.deepEqual(got, [{type: 'refused', code: 'mode-not-allowed'}]);
            assert.equal(store.data.size, 0);
            continue;
        }
        const {self, token} = got[0];
        assert.equal(got[0].encrypted, encrypted);
        // The operator now permits only the other way.
        peer.state = null;
        await say(new ChatRoom(store, () => peers, Date.now, encrypted ? 'plain-required' : 'required'), {type: 'hello', name: 'a', encrypted, member: {id: self, token}});
        assert.equal(got.at(-1).type, 'welcome');
    }
});

test('an encrypted room takes nothing readable, and the wrong kind of invitation is turned away', async () => {
    const world = setup(), host = world.connect();
    await host.say({type: 'hello', name: 'a', create: true, encrypted: true});
    const guest = world.connect();
    await guest.say({type: 'hello', name: 'b'});
    assert.equal(guest.last('refused').code, 'wrong-mode');
    await host.say({type: 'say', id: '1', text: '', sealed: 'abc'});
    assert.equal(host.last('said').message.sealed, 'abc');
    await host.say(text('2', 'ひみつ'));
    assert.equal(host.last('refused').code, 'bad-message');
    assert.doesNotMatch(JSON.stringify([...world.store.data]), /ひみつ/);
});

test('recording is live presence of the authenticated connection, never stored or added to posts', async () => {
    const world = setup(), host = await world.create(), guest = await world.enter(host, 'Sam');
    const {self, token, recordingSupported} = guest.last('welcome');
    assert.equal(recordingSupported, true);
    const knock = world.connect();
    await knock.say({type: 'hello', name: 'waiting'});
    await guest.say({type: 'recording', active: true, id: host.last('welcome').self});
    assert.deepEqual(host.last('members').members.filter(m => m.recording).map(m => m.id), [self]);
    assert.deepEqual(knock.got, [{type: 'waiting'}]);
    await knock.say({type: 'recording', active: true});
    assert.equal(knock.last('refused').code, 'bad-message');
    const count = host.got.length;
    await guest.say({type: 'recording', active: true});
    assert.equal(host.got.length, count);
    world.sleep();
    const second = world.connect();
    await second.say({type: 'hello', name: 'Sam', member: {id: self, token}});
    assert.equal(second.last('welcome').members.some(m => m.recording), true);
    await second.say({type: 'recording', active: true});
    await guest.say({type: 'recording', active: false});
    assert.equal(host.last('members').members.some(m => m.recording), true);
    await guest.say(text('x'));
    assert.doesNotMatch(JSON.stringify([...world.store.data]), /recording/);
    assert.doesNotMatch(JSON.stringify(host.last('said')), /recording/);
    await second.drop();
    assert.equal(host.last('members').members.some(m => m.recording), false);
    await guest.say({type: 'recording', active: 'false'});
    assert.equal(guest.last('refused').code, 'bad-message');
});
