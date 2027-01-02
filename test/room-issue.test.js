// SPDX-License-Identifier: MPL-2.0
// What the relay does for a room with an Issue.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ChatRoom, lease, retention} from '../dist/relay/room.js';
import {limits} from '../dist/protocol.js';

function setup({allowed = true} = {}) {
    const data = new Map(), peers = new Set(), clock = {now: 1_000_000};
    const store = {data, get: async key => structuredClone(data.get(key)), put: async (key, value) => {data.set(key, structuredClone(value));},
        delete: async key => data.delete(key), deleteAll: async () => data.clear(), setAlarm: async at => {store.alarm = at;},
        list: async ({prefix}) => new Map([...data].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a < b ? -1 : 1))};
    const make = () => new ChatRoom(store, () => peers, () => clock.now, 'optional', allowed);
    const world = {store, clock, room: make(), sleep() {world.room = make();},
        connect() {
            const peer = {state: null, got: [], send: text => peer.got.push(JSON.parse(text)), close() {peers.delete(peer);},
                say: message => world.room.receive(peer, JSON.stringify(message)), last: type => peer.got.findLast(item => item.type === type),
                async drop() {peers.delete(peer); await world.room.closed(peer);}};
            peers.add(peer);
            return peer;
        },
        async create(issue = {}) {
            const peer = world.connect();
            await peer.say({type: 'hello', name: 'さくら', create: true, issue: {repository: 7, name: 'sakura/cat', number: 3, private: false, ...issue}});
            return peer;
        },
        async enter(host, name = 'そら', told = 'public') {
            const peer = world.connect();
            await peer.say({type: 'hello', name, told});
            await host.say({type: 'admit', id: host.last('knocks').knocks.at(-1).id});
            return peer;
        },
        // Members write slowly enough not to be held up.
        async tell(peer, text) {clock.now += 1000; await peer.say({type: 'say', id: `id-${clock.now}`, text});}};
    return world;
}
const ready = {type: 'scribe', ready: true};

test('whoever asks to come in is told who can read, and not the name of a private repository', async () => {
    for (const isPrivate of [false, true]) {
        const world = setup(), host = await world.create({private: isPrivate});
        assert.deepEqual(await world.room.info(), {open: true, issue: isPrivate ? {private: true} : {private: false, name: 'sakura/cat', number: 3}});
        for (const [told, code] of [[undefined, 'bad-message'], ['unknown', 'wrong-readers'], [isPrivate ? 'public' : 'private', 'wrong-readers']]) {
            const guest = world.connect();
            await guest.say({type: 'hello', name: 'そら', told});
            assert.equal(guest.last('refused').code, code);
        }
        assert.equal(host.last('knocks'), undefined);
        const guest = world.connect();
        await guest.say({type: 'hello', name: 'そら', told: isPrivate ? 'private' : 'public'});
        assert.deepEqual(guest.got, [{type: 'waiting'}]);
    }
    assert.deepEqual(await setup().room.info(), {open: false});
});

test('such a room is never encrypted, and the operator can forbid it', async () => {
    const issue = {repository: 7, name: 'sakura/cat', number: 3, private: false};
    const world = setup(), peer = world.connect();
    await peer.say({type: 'hello', name: 'a', create: true, encrypted: true, issue});
    assert.equal(peer.last('refused').code, 'bad-message');
    for (const wrong of [{name: 'x'}, {name: 'a/b/c'}, {number: 0}, {private: 'no'}, {repository: '7'}]) assert.equal((await setup().create(wrong)).last('refused').code, 'bad-message');
    assert.equal((await setup({allowed: false}).create()).last('refused').code, 'mode-not-allowed');
});

test('one willing editor is on duty, and the next one follows when it leaves, stops or falls silent', async () => {
    const world = setup(), a = await world.create(), b = await world.enter(a);
    assert.equal(a.last('issue'), undefined);
    await a.say(ready);
    world.clock.now++;
    await b.say(ready);
    const duties = () => [a, b].map(peer => peer.last('issue').duty);
    const name = () => b.last('welcome').members.find(item => item.id === b.last('issue').issue.scribe)?.name;
    assert.deepEqual([...duties(), name()], [true, false, 'さくら']);
    // Silence: only the alarm notices.
    assert.equal(world.store.alarm, 1_000_000 + lease);
    world.sleep();
    world.clock.now = world.store.alarm;
    await world.room.expire();
    assert.deepEqual([...duties(), name()], [false, true, 'そら']);
    // Its word keeps it on duty.
    world.clock.now += lease - 1;
    await b.say({type: 'logged', through: 0});
    world.clock.now += 1;
    await world.room.expire();
    assert.deepEqual(duties(), [false, true]);
    await b.say({type: 'scribe', ready: false});
    assert.deepEqual(duties(), [true, false]);
    await b.say(ready);
    await a.drop();
    assert.equal(b.last('issue').duty, true);
    await b.say({type: 'scribe', ready: false});
    assert.equal(b.last('issue').issue.scribe, undefined);
});

test('only the one on duty speaks for the Issue', async () => {
    const world = setup(), a = await world.create(), b = await world.enter(a);
    await a.say(ready);
    await world.tell(a, '1');
    for (const message of [{type: 'logged', through: 1}, {type: 'comments', comments: [{comment: 5, login: 'x', at: 2e6, text: 'x'}]},
        {type: 'withdraw', seqs: [1], how: 'deleted'}, {type: 'visibility', private: true}]) await b.say(message);
    assert.equal(b.last('changed'), undefined);
    assert.deepEqual([b.last('issue').issue.savedThrough, b.last('issue').issue.private, b.last('issue').duty], [0, false, false]);
    // A number that was never given cannot be saved.
    await a.say({type: 'logged', through: 99});
    assert.equal(b.last('issue').issue.savedThrough, 1);
    // A room without an Issue knows none of this.
    const plain = setup(), host = plain.connect();
    await host.say({type: 'hello', name: 'a', create: true});
    await host.say(ready);
    assert.equal(host.last('refused').code, 'bad-message');
});

test('no message is erased before it is in the Issue', async () => {
    const world = setup(), a = await world.create();
    await a.say(ready);
    for (let i = 0; i < limits.messages; i++) await world.tell(a, String(i));
    await world.tell(a, 'too much');
    assert.equal(a.last('rejected').reason, 'not-logged');
    assert.equal(a.last('said').message.seq, limits.messages);
    await a.say({type: 'logged', through: 2});
    await world.tell(a, 'again');
    await world.tell(a, 'and again');
    await world.tell(a, 'too much');
    const stored = [...world.store.data.keys()].filter(key => key.startsWith('message:'));
    assert.equal(stored.length, limits.messages);
    assert.equal(a.last('said').message.text, 'and again');
});

test('comments of GitHub come in once, and change and go with GitHub', async () => {
    const world = setup(), a = await world.create(), b = await world.enter(a);
    await a.say(ready);
    const send = text => a.say({type: 'comments', comments: [{comment: 5, login: 'umi', at: 2_000_000, text}, {comment: 4, login: 'umi', at: 999_999, text: 'before the room'}]});
    await send('やあ');
    const [message] = b.last('changed').messages;
    assert.deepEqual([b.last('changed').messages.length, message.seq, message.from.name, message.github], [1, 1, 'umi', {login: 'umi', comment: 5}]);
    const count = b.got.length;
    await send('やあ');
    assert.equal(b.got.length, count);
    await send('やあ！');
    assert.deepEqual(b.last('changed').messages.map(({seq, text}) => [seq, text]), [[1, 'やあ！']]);
    await a.say({type: 'withdraw', seqs: [1], how: 'deleted'});
    assert.deepEqual(b.last('changed').messages.map(({text, withdrawn}) => [text, withdrawn]), [['', 'deleted']]);
    assert.doesNotMatch(JSON.stringify([...world.store.data]), /やあ/);
    // Whoever was away learns of it too.
    const back = world.connect(), {self, token} = b.got.find(item => item.token);
    await back.say({type: 'hello', name: 'そら', member: {id: self, token}, after: 1});
    assert.equal(back.last('welcome').messages[0].withdrawn, 'deleted');
});

test('writing stops when the repository becomes public, until someone willing says to go on', async () => {
    const world = setup(), a = await world.create({private: true}), b = await world.enter(a, 'そら', 'private');
    await a.say(ready);
    await a.say({type: 'visibility', private: false});
    assert.deepEqual([b.last('issue').issue.private, b.last('issue').issue.paused], [false, true]);
    await b.say({type: 'go-on'});
    assert.equal(b.last('issue').issue.paused, true);
    await a.say({type: 'go-on'});
    assert.equal(b.last('issue').issue.paused, undefined);
    await a.say({type: 'visibility', private: true});
    assert.deepEqual([b.last('issue').issue.private, b.last('issue').issue.paused], [true, undefined]);
});

test('a room made again goes on with the numbers of the Issue, and only its maker tells the past', async () => {
    const world = setup(), a = await world.create({from: 8, since: 500_000}), b = await world.enter(a);
    const past = seq => ({seq, id: `p${seq}`, from: {id: 'old', name: 'うみ', color: 1}, at: 400_000, text: `${seq}`});
    await b.say({type: 'past', messages: [past(1)]});
    assert.equal(a.last('changed'), undefined);
    await a.say({type: 'past', messages: [past(8), past(7), past(9)]});
    assert.deepEqual(b.last('changed').messages.map(item => item.seq).toSorted(), [7, 8]);
    await world.tell(b, 'new');
    assert.equal(a.last('said').message.seq, 9);
    const c = await world.enter(a, 'りく');
    assert.deepEqual(c.last('welcome').messages.map(item => item.seq), [7, 8, 9]);
    assert.deepEqual([c.last('welcome').issue.savedThrough, c.last('welcome').issue.since], [8, 500_000]);
});

test('an editor that only keeps watch does not keep an unused room', async () => {
    const world = setup(), a = await world.create();
    await a.say(ready);
    const end = world.clock.now + retention;
    while (world.clock.now < end) {
        world.clock.now = Math.min(end, world.clock.now + retention / 8);
        await a.say({type: 'logged', through: 0});
    }
    await world.room.expire();
    assert.equal(a.last('refused').code, 'expired');
});

test('a screen recording does not end the duty', async () => {
    const world = setup(), a = await world.create();
    await a.say(ready);
    await a.say({type: 'recording', active: true});
    await world.tell(a, '1');
    await a.say({type: 'recording', active: false});
    await a.say({type: 'logged', through: 1});
    assert.equal(a.last('issue').issue.savedThrough, 1);
});
