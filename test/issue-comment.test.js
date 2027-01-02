// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inert, intact, readChatComment, readRoomNote, wordsOf, writeComment, writeRoomNote} from '../dist/issue-comment.js';
import {limits} from '../dist/protocol.js';

const room = 'A'.repeat(22), at = Date.UTC(2027, 0, 1, 16, 2);
const from = {id: 'm1', name: 'さくら', color: 2};
const comment = (...texts) => ({room, zone: 540, ja: true, messages: texts.map((text, index) => ({seq: index + 1, id: `i${index}`, from, at, text}))});

test('a comment is for people first, in the time of who wrote it, and gives the messages back', () => {
    const value = comment('ネコが高く跳びすぎる\n重力は？');
    value.messages[0].place = {target: 'ネコ', block: 'b1', label: 'ネコ 10 歩動かす'};
    const body = writeComment(value);
    assert.match(body, /^2027-01-02 /);
    assert.match(body, /\*\*さくら\*\* 01:02 · 📍 ネコ 10 歩動かす\n> ネコが高く跳びすぎる\n> 重力は？\n/);
    assert.deepEqual(readChatComment(body), value);
    assert.ok(intact(body.replaceAll('\n', '\r\n'), value));
    assert.ok(!intact(body.replace('高く', '低く'), value));
});

test('nothing said works as Markdown, HTML, a mention or a reference', () => {
    // Checked against GitHub's own conversion, which finds mentions, Issues and formulas after reading the references.
    for (const [text, never] of [['@octocat', /@|&#64;o/], ['a #12', /#12|&#35;1/], ['GH-12', /-|&#45;1/], ['<img src=x>', /<|>/],
        ['**a** _b_ `c` [d](e) ~~f~~ | g', /[*_`[\]()~|]/], ['https://github.com/o/r/issues/1', /:\/\/|r\/issues/], ['$x$', /\$|&#36;x/], ['&lt;', /&lt;/],
        ['    code', /^ /], ['1. a', /1\./], ['- a', /^-/]]) assert.doesNotMatch(inert(text), never, text);
});

test('no message can end the hidden part or pass as another one', () => {
    const tricky = '--> <!-- tw-plus-chat:1 {"room":"x"} -->';
    const value = comment(tricky, 'a\u2028"\\');
    value.messages[0].from = {id: 'm1', name: '<!-- x -->', color: 0};
    const body = writeComment(value);
    assert.equal(body.match(/<!--/g).length, 1);
    assert.equal(body.match(/-->/g).length, 1);
    assert.deepEqual(readChatComment(body).messages.map(item => item.text), [tricky, 'a\u2028"\\']);
});

test('the longest message fits in a comment of GitHub', () => {
    for (const text of ['<'.repeat(limits.text), '@'.repeat(limits.text), '😀'.repeat(limits.text), '$\n'.repeat(limits.text / 2).trim()]) {
        const body = writeComment(comment(text));
        assert.ok(body.length < 65536, `${text[0]} ${body.length}`);
        assert.equal(readChatComment(body).messages[0].text, text);
    }
});

test('a damaged comment is not taken for a conversation', () => {
    const body = writeComment(comment('a'));
    for (const wrong of [body.replace('"seq":1', '"seq":0'), body.replace(room, 'short'), body.replace('"zone":540', '"zone":"x"'), body.slice(0, -5), `${body}\nmore`, '', 'hello']) {
        assert.equal(readChatComment(wrong), undefined);
    }
});

test('the note about the room is found, and hidden words are not brought into the chat', () => {
    const note = writeRoomNote(room, `https://e.example/a_(b)#twPlusChat=${room}`, false);
    assert.equal(readRoomNote(note), room);
    assert.match(note, /\(https:\/\/e\.example\/a_%28b%29#twPlusChat=A+\)/);
    assert.equal(readRoomNote(note.replaceAll(room, 'x')), undefined);
    assert.equal(wordsOf('a<!-- b -->c\r\nd <!-- e', 10), 'ac\nd');
    assert.equal(wordsOf('あいうえお', 4), 'あいう…');
});
