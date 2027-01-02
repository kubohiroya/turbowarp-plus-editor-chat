// SPDX-License-Identifier: MPL-2.0
// The panel of a room with an Issue, through the real relay and a stand-in for GitHub.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {after, before, test} from 'node:test';
import {chromium} from '@playwright/test';
import {start} from '../demo/server.js';
import {readChatComment} from '../dist/issue-comment.js';

const executablePath = ['/opt/pw-browsers/chromium'].find(path => existsSync(path) && !process.env.CI);
const shots = process.env.CHAT_SCREENSHOTS;
let browser;
before(async () => {browser = await chromium.launch({headless: true, executablePath});});
after(() => browser.close());

async function world(t, {isPrivate = false, issueLog} = {}) {
    const server = await start(0, undefined, issueLog);
    t.after(() => server.stop());
    server.github.isPrivate = isPrivate;
    return {github: server.github, async person(address) {
        const context = await browser.newContext({viewport: {width: 900, height: 700}, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', deviceScaleFactor: shots ? 2 : 1});
        t.after(() => context.close());
        context.setDefaultTimeout(8000);
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        t.after(() => assert.deepEqual(errors, []));
        await page.goto(server.origin + address);
        return page;
    }};
}
const shot = async (page, name) => {if (shots) await page.screenshot({path: `${shots}/${name}.png`});};
const press = (page, name) => page.getByRole('button', {name, exact: true}).click();
const field = page => page.getByLabel('メッセージ', {exact: true});
async function make(a) {
    await a.getByLabel('表示する名前').fill('さくら');
    await a.getByRole('radio', {name: /新しいIssueに残す/}).check();
    await a.getByLabel('部屋の名前').fill('ネコの部屋');
}
async function enter(a, b) {
    await b.getByLabel('表示する名前').fill('そら');
    await press(b, '参加を申し込む');
    await press(a, '入れる');
    await field(b).waitFor();
}
const room = page => page.evaluate(() => window.chat.invitation());

test('a room in a new Issue: who can read it, what is saved, and a comment from GitHub', async t => {
    const {github, person} = await world(t), a = await person('/?github=sakura&every=300');
    await make(a);
    await a.getByText('この会話はだれでも読めます。', {exact: false}).waitFor();
    assert.equal(await a.getByText('会話の守り方').isVisible(), false, 'such a room is never encrypted');
    await shot(a, 'issue-create');
    await press(a, '新しい部屋を作る');
    await field(a).waitFor();
    assert.equal(github.issues[0].title, 'ネコの部屋');
    const b = await person(`/#twPlusChat=${await room(a)}`);
    await b.getByText('この会話はだれでも読めます。', {exact: false}).waitFor();
    assert.equal(await b.getByText('7日間使わなかったときに消えます。', {exact: false}).isVisible(), false);
    await shot(b, 'issue-join');
    await enter(a, b);
    await field(b).fill('重力を足してみよう');
    assert.equal(await a.getByText('GitHubに記録済み').count(), 0, 'nothing was said yet');
    await field(b).press('Enter');
    await b.getByText('GitHubに記録済み').waitFor();
    github.comment(1, 'umi', 'Issueから見ています');
    await b.getByText('Issueから見ています').waitFor();
    await b.getByText('umi（GitHub）').waitFor();
    assert.equal(await a.getByRole('checkbox', {name: '自分のアカウントで記録する'}).isChecked(), true);
    assert.equal(await b.getByRole('checkbox').count(), 0, 'without an account there is nothing to choose');
    assert.equal(await b.locator('.tw-chat-keeping a').getAttribute('href'), 'https://github.com/sakura/cat/issues/1');
    await shot(a, 'issue-room');
    // Deleted words are drawn again in their place.
    github.edit(github.of()[0].id, github.of()[0].body.replace('重力', '（消しました）'));
    await b.getByText('GitHubで書き換えられました。', {exact: false}).waitFor();
    assert.equal(await b.getByText('重力を足してみよう').count(), 0);
    await shot(b, 'issue-edited');
});

test('nobody saves, and the last one is told what would be lost', async t => {
    const {github, person} = await world(t, {isPrivate: true}), a = await person('/?github=sakura&every=600000');
    await make(a);
    await a.getByText('この会話は非公開のリポジトリに残ります。', {exact: false}).waitFor();
    await press(a, '新しい部屋を作る');
    await field(a).waitFor();
    const box = a.getByRole('checkbox', {name: '自分のアカウントで記録する'});
    await box.uncheck();
    await field(a).fill('ひとりごと');
    await field(a).press('Enter');
    await a.getByText('まだ記録していない発言 1件').waitFor();
    await a.getByText('記録する人がいません。').waitFor();
    await shot(a, 'issue-nobody');
    await press(a, '退出');
    await a.getByText('まだ記録していない発言1件が消えます。', {exact: false}).waitFor();
    assert.equal(await a.getByRole('button', {name: '記録してから退出'}).count(), 0);
    await press(a, '続ける');
    // The visit on taking up the duty writes it; what is said after waits for the next one.
    await box.check();
    await a.getByText('GitHubに記録済み').waitFor();
    await field(a).fill('もう一つ');
    await field(a).press('Enter');
    await a.getByText('まだ記録していない発言 1件').waitFor();
    await press(a, '退出');
    await shot(a, 'issue-leave');
    await press(a, '記録してから退出');
    await a.getByText('離れた場所にいる仲間と', {exact: false}).waitFor();
    assert.deepEqual(github.of().flatMap(item => readChatComment(item.body).messages.map(message => message.text)), ['ひとりごと', 'もう一つ']);
});

test('an Issue is chosen from the list, and its room is the same for the next one', async t => {
    const {github, person} = await world(t);
    for (const title of ['一つ目', '二つ目', '三つ目']) github.issues.push({number: github.issues.length + 1, title, body: '', login: 'sakura'});
    const a = await person('/?github=sakura&every=300');
    const choose = async (page, name) => {
        await page.getByLabel('表示する名前').fill(name);
        await page.getByRole('radio', {name: /今あるIssueに残す/}).check();
        await press(page, 'さらに読み込む');
        await page.getByLabel('Issueを選ぶ').selectOption('1');
        await shot(page, 'issue-choose');
        await press(page, '部屋を開く');
    };
    await choose(a, 'さくら');
    await field(a).waitFor();
    await a.getByRole('heading', {name: '一つ目'}).waitFor();
    const b = await person('/?github=sora&every=300');
    await choose(b, 'そら');
    await press(a, '入れる');
    await field(b).waitFor();
    assert.equal(await room(a), await room(b));
});

test('without GitHub, or where the operator forbids it, nothing of this is offered', async t => {
    for (const [options, address] of [[{}, '/'], [{issueLog: 'forbidden'}, '/?github=sakura']]) {
        const {person} = await world(t, options), a = await person(address);
        await a.getByText('会話の守り方').waitFor();
        await a.evaluate(() => window.rooms.issueLog());
        assert.equal(await a.getByText('会話の残し方').isVisible(), false);
        await a.getByLabel('表示する名前').fill('さくら');
        await press(a, '新しい部屋を作る');
        await field(a).waitFor();
        assert.equal(await a.locator('.tw-chat-keeping').isVisible(), false);
    }
});
