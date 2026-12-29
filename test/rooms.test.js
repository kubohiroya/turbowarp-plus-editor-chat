// SPDX-License-Identifier: MPL-2.0
// Several rooms of one browser, through the real relay.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {Rooms} from '../dist/index.js';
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

function open(t, data = new Map(), storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)}) {
    const rooms = new Rooms({relay: url, retryDelays: [20], storage, connect: address => new WebSocket(address, {headers: {Origin: origin}})});
    t.after(() => rooms.dispose());
    return {rooms, data, until: check => new Promise((resolve, reject) => {
        const look = () => {if (check(rooms)) {clearTimeout(timer); stop(); resolve();}};
        const timer = setTimeout(() => reject(Error(`${check}: ${JSON.stringify(rooms.list().map(chat => chat.snapshot()))}`)), 5000);
        const stop = rooms.subscribe(look);
        look();
    })};
}
const all = (phase, count) => rooms => rooms.list().length === count && rooms.list().every(chat => chat.snapshot().phase === phase);
const titles = rooms => rooms.list().map(chat => chat.snapshot().title);

test('rooms are entered, kept, resumed and left one by one', async t => {
    const a = open(t);
    a.rooms.create('さくら', {title: '一つ目'});
    const second = a.rooms.create('さくら', {title: '二つ目', encrypted: false});
    await a.until(all('in', 2));
    assert.equal(a.rooms.selected, second);
    assert.deepEqual(a.rooms.saved(), []);
    a.rooms.dispose();
    const again = open(t, a.data);
    assert.deepEqual(again.rooms.saved().map(item => item.title).toSorted(), ['一つ目', '二つ目']);
    assert.equal(again.rooms.list().length, 0, 'nothing connects by itself');
    again.rooms.resume();
    await again.until(all('in', 2));
    assert.deepEqual(again.rooms.saved(), []);
    const [first] = again.rooms.list(), left = first.snapshot().title;
    assert.equal(again.rooms.selected, first);
    first.leave();
    assert.equal(titles(again.rooms).includes(left), false);
    assert.equal(again.rooms.selected, again.rooms.list()[0]);
    assert.equal(JSON.parse([...again.data.values()][0]).length, 1);
    again.rooms.list()[0].leave();
    assert.equal(again.data.size, 0);
});

test('the title reaches whoever joins, and the relay cannot read that of an encrypted room', async t => {
    for (const encrypted of [true, false]) {
        const a = open(t), b = open(t);
        const chat = a.rooms.create('さくら', {title: 'ひみつの部屋', encrypted});
        await a.until(all('in', 1));
        const frames = [];
        const other = b.rooms.join(chat.invitation(), 'そら');
        const socket = other.socket, {onmessage} = socket;
        socket.onmessage = event => {frames.push(event.data); onmessage(event);};
        await a.until(() => chat.snapshot().knocks.length === 1);
        assert.equal(other.snapshot().title, undefined, 'not before someone lets them in');
        chat.admit(chat.snapshot().knocks[0].id);
        await b.until(all('in', 1));
        assert.equal(other.snapshot().title, 'ひみつの部屋');
        assert.equal(frames.join().includes('ひみつ'), !encrypted);
        // The same invitation again shows the room instead of asking once more.
        b.rooms.select(undefined);
        assert.equal(b.rooms.join(chat.invitation(), 'そら'), other);
        assert.equal(b.rooms.selected, other);
        // A second tab goes on as the same member, and leaving there ends it here.
        const tab = open(t, b.data);
        tab.rooms.join(chat.invitation(), 'べつの名前');
        await tab.until(all('in', 1));
        assert.equal(tab.rooms.list()[0].snapshot().self, other.snapshot().self);
        tab.rooms.list()[0].leave();
        await b.until(rooms => rooms.list().length === 0);
        assert.equal(b.data.size, 0);
    }
});

test('a room that ended stays with its reason until it is dropped, and the others go on', async t => {
    const a = open(t);
    a.rooms.create('さくら');
    await a.until(all('in', 1));
    const gone = a.rooms.join('A'.repeat(22), 'さくら');
    await a.until(() => gone.snapshot().phase === 'out');
    assert.equal(gone.snapshot().refusal, 'room-not-found');
    assert.equal(a.rooms.list().length, 2);
    a.rooms.drop(gone);
    assert.equal(a.rooms.selected, undefined);
    assert.ok(all('in', 1)(a.rooms));
    a.rooms.drop(a.rooms.list()[0]);
    assert.equal(a.rooms.list().length, 1, 'a room in use is not dropped');
});

test('the number of rooms is limited, and blocked or damaged storage is no obstacle', async t => {
    const a = open(t, undefined, {getItem() {throw Error('blocked');}, setItem() {throw Error('blocked');}, removeItem() {throw Error('blocked');}});
    for (let i = 0; i < limits.rooms; i++) a.rooms.create('さくら');
    assert.equal(a.rooms.full, true);
    assert.throws(() => a.rooms.create('さくら'));
    await a.until(all('in', limits.rooms));
    for (const value of ['{', '{}', '[null,{"room":"x"}]']) assert.deepEqual(open(t, undefined, {getItem: () => value, setItem() {}, removeItem() {}}).rooms.saved(), []);
});
