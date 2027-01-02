// SPDX-License-Identifier: MPL-2.0
// Editors, the real relay on a local workerd, and a stand-in for GitHub.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {Rooms, unsaved} from '../dist/index.js';
import {readChatComment, readRoomNote, writeComment} from '../dist/issue-comment.js';
import {limits} from '../dist/protocol.js';
import {startRelay} from '../demo/server.js';
import {FakeGitHub} from './github.js';

const origin = 'https://editor.example', page = 'https://editor.example/editor.html';
let relay, url;
before(async () => {
    const started = await startRelay(origin);
    relay = started.relay;
    url = `ws://127.0.0.1:${started.port}`;
});
after(() => relay.dispose());

// The time between two visits is longer than any test: `log` makes one.
function open(t, github, login, {data = new Map(), now} = {}) {
    const rooms = new Rooms({relay: url, retryDelays: [20], issues: login && github.host(login), scribe: {interval: 1e8, zone: 540, ja: true, now},
        storage: {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)},
        connect: address => new WebSocket(address, {headers: {Origin: origin}}), request: address => fetch(address, {headers: {Origin: origin}})});
    t.after(() => rooms.dispose());
    return {rooms, data, until: check => new Promise((resolve, reject) => {
        const look = () => {const chat = rooms.list().at(-1); if (chat && check(chat.snapshot())) {clearTimeout(timer); stop(); resolve(chat);}};
        const timer = setTimeout(() => reject(Error(`${check}: ${JSON.stringify(rooms.list().map(chat => chat.snapshot()))}`)), 5000);
        const stop = rooms.subscribe(look);
        look();
    })};
}
const silent = t => t.mock.method(console, 'error', () => {});
const how = {page, ja: true};
async function make(t, github, choice = {title: 'ネコの部屋'}, options) {
    const a = open(t, github, 'sakura', options);
    await a.rooms.openIssue('さくら', await github.host('sakura').current(), choice, how);
    const chat = await a.until(state => state.phase === 'in' && state.issue?.scribe);
    await chat.log();
    return {a, chat};
}
async function enter(t, github, chat, a, name, login, options) {
    const b = open(t, github, login, options), room = chat.snapshot().room;
    const {issue} = await b.rooms.info(room);
    b.rooms.join(chat.invitation(), name, issue.private ? 'private' : 'public');
    chat.admit((await a.until(state => state.knocks.length)).snapshot().knocks[0].id);
    return {b, other: await b.until(state => state.phase === 'in')};
}
const saved = state => state.messages.length && !state.pending.length && !unsaved(state).length;
async function say(who, chat, ...texts) {
    for (const text of texts) chat.say(text);
    await who.until(state => !state.pending.length && texts.every(text => state.messages.some(item => item.text === text)));
}
const kept = github => github.of().flatMap(item => readChatComment(item.body)?.messages.map(message => message.text) ?? []);

test('a new Issue keeps what everyone says, in one comment that grows', async t => {
    const github = new FakeGitHub(), {a, chat} = await make(t, github);
    assert.equal(github.issues[0].title, 'ネコの部屋');
    assert.equal(readRoomNote(github.issues[0].body), chat.snapshot().room);
    // Someone without an account of GitHub.
    const {b, other} = await enter(t, github, chat, a, 'そら');
    await say(a, chat, 'ネコが高く跳びすぎる');
    await say(b, other, '重力を足してみよう');
    await a.until(state => state.messages.length === 2);
    assert.equal(unsaved(other.snapshot()).length, 2);
    await chat.log();
    await b.until(saved);
    await say(b, other, '@sakura いいね');
    await a.until(state => state.messages.length === 3);
    await chat.log();
    await b.until(saved);
    assert.deepEqual(kept(github), ['ネコが高く跳びすぎる', '重力を足してみよう', '@sakura いいね']);
    assert.deepEqual(github.writes().map(([name]) => name), ['add', 'edit']);
    assert.doesNotMatch(github.of()[0].body, /@sakura いいね\n/);
    await chat.log();
    assert.equal(github.writes().length, 2, 'nothing new, nothing written');
});

test('a lost answer makes no second comment, whether or not the first one arrived', async t => {
    silent(t);
    for (const arrived of [true, false]) {
        const github = new FakeGitHub(), {a, chat} = await make(t, github);
        await say(a, chat, '1');
        if (arrived) github.lose = 1; else github.down = true;
        assert.equal(await chat.log(), false);
        assert.equal(chat.snapshot().logProblem, 'failed');
        github.down = false;
        await say(a, chat, '2');
        assert.equal(await chat.log(), true);
        await a.until(saved);
        assert.equal(chat.snapshot().logProblem, undefined);
        assert.deepEqual(kept(github), ['1', '2']);
        // The same for adding to a comment.
        await say(a, chat, '3');
        github.lose = 1;
        await chat.log();
        await chat.log();
        await a.until(saved);
        assert.deepEqual(kept(github), ['1', '2', '3']);
        assert.equal(github.of().length, 1);
    }
});

test('another editor takes over with its own comment, and repeats nothing', async t => {
    const github = new FakeGitHub(), {a, chat} = await make(t, github);
    const {b, other} = await enter(t, github, chat, a, 'そら', 'sora');
    assert.equal(other.snapshot().writes, false, 'nobody writes with an account unasked');
    other.setWrites(true);
    await say(a, chat, '1');
    // The first one wrote, and is gone before the relay heard of it.
    const {send} = chat.socket;
    chat.socket.send = text => {if (!text.includes('"logged"')) send.call(chat.socket, text);};
    await chat.log();
    assert.equal(other.snapshot().issue.savedThrough, 0);
    a.rooms.dispose();
    await b.until(state => state.issue.scribe === state.self);
    await other.log();
    await b.until(saved);
    await say(b, other, '2');
    await other.log();
    assert.deepEqual(github.of().map(item => [item.login, readChatComment(item.body).messages.map(message => message.text)]), [['sakura', ['1']], ['sora', ['2']]]);
    // Going on after a reload is the same account, so the same comment.
    b.rooms.dispose();
    const again = open(t, github, 'sora', {data: b.data});
    again.rooms.resume();
    const back = await again.until(state => state.issue?.scribe);
    await say(again, back, '3');
    await back.log();
    assert.deepEqual(kept(github), ['1', '2', '3']);
    assert.equal(github.of().length, 2);
});

test('comments on GitHub reach everyone under the name of the account, and no imitation is believed', async t => {
    const github = new FakeGitHub(), {a, chat} = await make(t, github);
    const {b} = await enter(t, github, chat, a, 'そら');
    await say(a, chat, '本物');
    await chat.log();
    const {messages} = chat.snapshot();
    const fake = writeComment({room: chat.snapshot().room, zone: 540, ja: true, messages: [{...messages[0], seq: 2, id: 'x', text: 'にせもの'}]});
    github.now = Date.now();
    github.comment(1, 'umi', 'Issueから <!-- 見えない --> こんにちは');
    const imitation = github.comment(1, 'mallory', fake);
    await say(a, chat, '二つ目');
    await chat.log();
    const state = (await b.until(({messages}) => messages.length === 4)).snapshot();
    const [first, second] = state.messages.filter(item => item.github);
    assert.deepEqual([first.text, first.from.name], ['Issueから  こんにちは', 'umi']);
    assert.deepEqual([second.from.name, second.github.comment], ['mallory', imitation.id]);
    await chat.log();
    await b.until(saved);
    // What came from GitHub is not written there again, and the imitation kept no message out.
    assert.deepEqual(github.of().filter(item => item.login === 'sakura').flatMap(item => readChatComment(item.body).messages.map(message => message.text)), ['本物', '二つ目']);
    assert.equal(chat.snapshot().messages.length, 4);
});

test('what is rewritten or deleted on GitHub is withdrawn from the chat', async t => {
    const clock = {now: Date.now()}, github = new FakeGitHub({now: clock.now});
    const {a, chat} = await make(t, github, undefined, {now: () => clock.now});
    await say(a, chat, 'ほんとうの名前', '住所');
    await chat.log();
    await a.until(saved);
    const [own] = github.of(), visitor = github.comment(1, 'umi', '最初');
    github.edit(own.id, own.body.replace('ほんとうの名前', '（消しました）'));
    github.edit(visitor.id, '直した');
    await chat.log();
    await a.until(state => state.messages.filter(item => item.withdrawn === 'edited').length === 2 && state.messages.at(-1).text === '直した');
    // A comment someone rewrote is left as it is.
    await say(a, chat, '次');
    await chat.log();
    await a.until(saved);
    assert.equal(github.of().length, 3);
    assert.match(github.of()[0].body, /（消しました）/);
    for (const {id} of github.of()) github.remove(id);
    await chat.log();
    assert.ok(!chat.snapshot().messages.some(item => item.withdrawn === 'deleted'), 'GitHub does not tell of it');
    clock.now += 11 * 60 * 1000;
    await chat.log();
    await a.until(state => state.messages.every(item => item.withdrawn));
    await say(a, chat, '続き');
    await chat.log();
    assert.deepEqual(kept(github), ['続き']);
});

test('the Issue opens its room, and makes it again with the conversation when it is gone', async t => {
    const github = new FakeGitHub(), {a, chat} = await make(t, github);
    await say(a, chat, '1', '2');
    await chat.log();
    await a.until(saved);
    const b = open(t, github, 'sora'), choice = {number: 1, title: 'ネコの部屋'}, repository = await github.host('sora').current();
    const asking = await b.rooms.openIssue('そら', repository, choice, how);
    await b.until(state => state.phase === 'waiting');
    assert.equal(asking.snapshot().room, chat.snapshot().room);
    asking.leave();
    chat.leave();
    github.now = Date.now();
    github.comment(1, 'umi', '留守の間に');
    while ((await b.rooms.info(asking.snapshot().room)).open) await new Promise(resolve => setTimeout(resolve, 5));
    const again = await b.rooms.openIssue('そら', repository, choice, how);
    await b.until(state => state.messages.length === 3);
    assert.deepEqual(again.snapshot().messages.map(item => [item.text, item.from.name]), [['1', 'さくら'], ['2', 'さくら'], ['留守の間に', 'umi']]);
    await say(b, again, '3');
    await again.log();
    await b.until(saved);
    assert.deepEqual(kept(github), ['1', '2', '3']);
    assert.equal(again.snapshot().room, chat.snapshot().room);
});

test('an Issue that exists gets one note, and its older comments stay there', async t => {
    const github = new FakeGitHub();
    github.issues.push({number: 1, title: '跳びすぎる', body: '直したい', login: 'umi'});
    github.comment(1, 'umi', '前からのコメント');
    // A note of someone who cannot write here would lead to another room.
    github.comment(1, 'mallory', `<!-- tw-plus-chat-room:1 {"room":"${'M'.repeat(22)}"} -->`);
    const {chat} = await make(t, github, {number: 1, title: '跳びすぎる'});
    assert.notEqual(chat.snapshot().room, 'M'.repeat(22));
    assert.equal(github.of().filter(item => readRoomNote(item.body) === chat.snapshot().room).length, 1);
    assert.deepEqual([chat.snapshot().title, chat.snapshot().messages], ['跳びすぎる', []]);
});

test('nothing is written after the repository became public or belongs to another project', async t => {
    const github = new FakeGitHub({isPrivate: true}), {a, chat} = await make(t, github);
    await say(a, chat, 'ひみつ');
    github.isPrivate = false;
    await chat.log();
    await a.until(state => state.issue.paused && !state.issue.private);
    await chat.log();
    assert.deepEqual(kept(github), []);
    chat.goOn();
    await a.until(state => !state.issue.paused);
    github.id = 8;
    await chat.log();
    assert.equal(chat.snapshot().logProblem, 'no-access');
    github.id = 7;
    github.writers.delete('sakura');
    await chat.log();
    assert.deepEqual(kept(github), []);
    github.writers.add('sakura');
    await chat.log();
    assert.deepEqual(kept(github), ['ひみつ']);
});

test('long conversations and another day go on in further comments', async t => {
    const github = new FakeGitHub(), {a, chat} = await make(t, github);
    const long = ['あ', 'い', 'う', 'え', 'お', 'か', 'き', 'く'].map(sign => sign.repeat(limits.text));
    await say(a, chat, ...long);
    await chat.log();
    await a.until(saved);
    assert.deepEqual(kept(github), long);
    assert.ok(github.of().length > 1);
    assert.ok(github.of().every(item => item.body.length <= 30000));
});

test('one account writes to a limited number of rooms', async t => {
    const github = new FakeGitHub(), {a} = await make(t, github);
    for (let i = 1; i <= limits.logs; i++) await a.rooms.openIssue('さくら', await github.host('sakura').current(), {title: `${i}`}, how);
    assert.deepEqual(a.rooms.list().map(chat => chat.snapshot().writes), [true, true, true, true, false]);
    assert.equal(a.rooms.mayWrite, false);
});
