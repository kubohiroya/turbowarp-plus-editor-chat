// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Profile} from '../dist/profile.js';

const image = 'data:image/webp;base64,UklGRg==';
function storage(value) {
    let kept = value;
    return {getItem: () => kept ?? null, setItem: (_, next) => {kept = next;}, get kept() {return kept;}};
}

test('the GitHub icon is used while signed in, unless another one was chosen', () => {
    const profile = new Profile(storage());
    assert.equal(profile.icon(), null);
    profile.setAccount(7);
    assert.deepEqual(profile.icon(), {github: 7});
    profile.set({name: 'さくら', use: 'image', image});
    assert.deepEqual(profile.icon(), {image});
    profile.set({name: 'さくら', use: 'letter'});
    assert.equal(profile.icon(), null);
    profile.set({name: 'さくら', use: 'account'});
    profile.setAccount(undefined);
    assert.equal(profile.icon(), null);
});

test('the choice is kept in the browser, and damaged or blocked storage is no obstacle', () => {
    const store = storage();
    assert.equal(new Profile(store).set({name: '  さくら ', use: 'image', image}), true);
    assert.deepEqual(new Profile(store).get(), {name: 'さくら', use: 'image', image});
    assert.deepEqual(new Profile(storage('{"use":"image","image":"https://example.com/a.png"}')).get(), {name: '', use: 'account'});
    assert.deepEqual(new Profile(storage('oops')).get(), {name: '', use: 'account'});
    const blocked = new Profile({getItem() {throw Error();}, setItem() {throw Error();}});
    assert.equal(blocked.set({name: 'そら', use: 'letter'}), false);
    assert.equal(blocked.get().name, 'そら');
});
