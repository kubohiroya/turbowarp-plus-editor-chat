// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPlaces, invitationLink, invitedRoom} from '../dist/index.js';

function editor(sprites) {
    const targets = sprites.map(([name, blocks, isStage = false], index) => ({id: `t${index}`, isStage, isOriginal: true, getName: () => name,
        blocks: {getScripts: () => Object.keys(blocks), getBlock: id => blocks[id] && {id, opcode: 'x'}}}));
    const state = {editing: 't0', loaded: 't0', selected: undefined, centered: undefined, targets};
    state.places = createPlaces({project: state, editingTargetId: () => state.editing, selectedBlock: () => state.selected && {id: state.selected},
        openTarget: id => {state.editing = id; setTimeout(() => {state.loaded = id;}, 80);},
        workspace: () => ({centerOnBlock: id => {state.centered = id;}, getBlockById: id => {
            const words = sprites[Number(state.loaded.slice(1))][1][id];
            return words ? {id, toString: () => words, select: () => {state.selected = id;}} : null;
        }})});
    return state;
}

test('a selected block is found in a collaborator\'s copy, whose sprites have other ids', async () => {
    const mine = editor([['ネコ', {walk: '10 歩\n動かす'}]]), theirs = editor([['ステージ', {}, true], ['ボール', {}], ['ネコ', {walk: '20 歩 動かす'}]]);
    mine.selected = 'walk';
    const place = mine.places.current('ja');
    assert.deepEqual(place, {target: 'ネコ', block: 'walk', label: 'ネコ: 10 歩 動かす'});
    assert.equal(await theirs.places.open(place, 'ja'), undefined);
    assert.deepEqual([theirs.editing, theirs.centered, theirs.selected], ['t2', 'walk', 'walk']);
});

test('without a selected block of this sprite, the place is the sprite or the stage', async () => {
    const state = editor([['Stage', {}, true], ['ネコ', {walk: 'x'}]]);
    state.selected = 'walk';
    assert.deepEqual(state.places.current('ja'), {target: '_stage_', label: 'ステージ'});
    assert.equal(await state.places.open({target: 'ネコ', label: 'ネコ'}, 'ja'), undefined);
    assert.equal(state.editing, 't1');
});

test('a place this copy does not have gives a notice', async () => {
    const state = editor([['ネコ', {}], ['ボール', {}]]);
    assert.match(await state.places.open({target: 'イヌ', label: ''}, 'ja'), /スプライトが作品にありません（イヌ）/);
    assert.equal(state.editing, 't0');
    assert.match(await state.places.open({target: 'ボール', block: 'gone', label: ''}, 'en'), /no block/);
    assert.equal(state.editing, 't1');
});

test('an invitation keeps the page and carries only the room', () => {
    const room = 'A'.repeat(22), link = invitationLink('https://example.test/editor.html?lang=ja', room);
    assert.equal(link, `https://example.test/editor.html?lang=ja#twPlusChat=${room}`);
    assert.equal(invitedRoom(link), room);
    for (const hash of ['', '#123', '#twPlusChat=short', `#twPlusChat=${room}/x`]) assert.equal(invitedRoom(`https://example.test/${hash}`), undefined);
});
