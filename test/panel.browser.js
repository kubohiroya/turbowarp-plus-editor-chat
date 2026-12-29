// SPDX-License-Identifier: MPL-2.0
// Two people in separate browser profiles, through the real relay.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {after, before, test} from 'node:test';
import {chromium} from '@playwright/test';
import {start} from '../demo/server.js';

// Cloud sessions bring their own browser.
const executablePath = ['/opt/pw-browsers/chromium'].find(path => existsSync(path) && !process.env.CI);
const shots = process.env.CHAT_SCREENSHOTS;
let server, browser;
before(async () => {[server, browser] = await Promise.all([start(), chromium.launch({headless: true, executablePath})]);});
after(async () => {await browser.close(); await server.stop();});

async function person(t, address = server.origin, options = {}) {
    const context = await browser.newContext({viewport: {width: 900, height: 640}, locale: 'ja-JP', deviceScaleFactor: shots ? 2 : 1, ...options});
    t.after(() => context.close());
    context.setDefaultTimeout(8000);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await page.goto(address);
    return page;
}
const press = (page, name) => page.getByRole('button', {name, exact: true}).click();
const field = page => page.getByLabel('メッセージ', {exact: true});
async function pair(t) {
    const a = await person(t);
    await a.getByLabel('表示する名前').fill('さくら');
    await press(a, '新しい部屋を作る');
    await field(a).waitFor();
    const room = await a.evaluate(() => window.chat.snapshot().room);
    const b = await person(t, `${server.origin}/#twPlusChat=${room}`);
    await b.getByLabel('表示する名前').fill('そら');
    await press(b, '参加を申し込む');
    await b.getByText('承認を待っています', {exact: false}).waitFor();
    await a.getByText('「そら」さんが参加を申し込んでいます。').waitFor();
    if (shots) await a.screenshot({path: `${shots}/knock.png`});
    await press(a, '入れる');
    await field(b).waitFor();
    return {a, b, room};
}

test('a conversation about a block, from the invitation to the block in the other project', async t => {
    const {a, b} = await pair(t);
    await field(a).fill('ネコの動きが速すぎるかも');
    await field(a).press('Enter');
    await b.getByText('ネコの動きが速すぎるかも').waitFor();
    assert.equal(await field(a).inputValue(), '');
    await b.getByRole('button', {name: 'ボール', exact: true}).click();
    // The button names what is selected at the moment.
    await a.getByRole('button', {name: 'ステージ', exact: true}).click();
    await a.getByRole('button', {name: '選んだステージを見てもらう', exact: true}).waitFor();
    await a.getByRole('button', {name: 'ネコ', exact: true}).click();
    await a.getByRole('button', {name: '選んだスプライトを見てもらう', exact: true}).waitFor();
    await a.getByRole('button', {name: '15 度回す'}).click();
    if (shots) await a.screenshot({path: `${shots}/label.png`});
    await press(a, '選んだブロックを見てもらう');
    await a.getByText('送信すると、相手に見てもらえます。').waitFor();
    assert.equal(await b.locator('.tw-chat-place').count(), 0);
    if (shots) await a.screenshot({path: `${shots}/attached.png`});
    await field(a).fill('ここを 5 度にしてみない？');
    await press(a, '送信');
    const place = b.getByRole('button', {name: '📍 ネコ: 15 度回す'});
    await place.click();
    // The other person's editor now shows the same sprite and block.
    assert.equal(await b.locator('#blocks [aria-pressed=true]').textContent(), '15 度回す');
    await field(b).fill('いいね！ 変えたら https://github.com/example/cat/pull/1 に出すね');
    await field(b).press('Enter');
    const link = a.getByRole('link', {name: 'https://github.com/example/cat/pull/1'});
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    // Own messages are on the right and the others' on the left, for both.
    const sides = page => page.locator('.tw-chat-message').evaluateAll(items => items.map(item => item.dataset.side));
    assert.deepEqual(await sides(a), ['right', 'right', 'left']);
    assert.deepEqual(await sides(b), ['left', 'left', 'right']);
    if (shots) {await a.screenshot({path: `${shots}/a.png`}); await b.screenshot({path: `${shots}/b.png`});}
    // A place their copy lacks is explained.
    await a.evaluate(() => window.chat.say('', {target: 'イヌ', label: 'イヌ'}));
    await press(b, '📍 イヌ');
    await b.getByText('リンクが指すスプライトが作品にありません（イヌ）').waitFor();
});

test('Enter that settles a conversion does not send, Shift+Enter breaks the line, and keys stay out of the editor', async t => {
    const {a} = await pair(t);
    await a.evaluate(() => {window.keys = []; document.addEventListener('keydown', event => window.keys.push(event.key));});
    await field(a).fill('へんかん');
    await field(a).dispatchEvent('keydown', {key: 'Enter', isComposing: true, bubbles: true});
    await field(a).dispatchEvent('keydown', {key: 'Enter', keyCode: 229, bubbles: true});
    assert.equal(await a.locator('.tw-chat-message').count(), 0);
    await field(a).press('End');
    await field(a).press('Shift+Enter');
    await field(a).press('Backspace');
    await field(a).press('Shift+Enter');
    await field(a).pressSequentially('b');
    await field(a).press('Enter');
    await a.locator('.tw-chat-message').waitFor();
    assert.equal(await a.locator('.tw-chat-bubble p').textContent(), 'へんかん\nb');
    assert.deepEqual(await a.evaluate(() => window.keys), []);
    await field(a).press('Control+k');
    assert.ok((await a.evaluate(() => window.keys)).includes('k'));
});

test('new messages do not move someone reading back, nor touch a reply being written', async t => {
    const {a, b} = await pair(t);
    for (let i = 0; i < 9; i++) await b.evaluate(i => window.chat.say(`${i}\n\n\n\n`+ 'x'), i);
    await a.getByText('8').first().waitFor();
    const log = a.locator('.tw-chat-log');
    const position = () => log.evaluate(node => node.scrollTop);
    assert.ok(await log.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight < 24));
    await log.evaluate(node => {node.scrollTop = 40;});
    await a.getByRole('button', {name: '会話の末尾へ ↓'}).waitFor();
    await field(a).fill('書きかけ');
    await b.evaluate(() => window.chat.say('あたらしい'));
    await a.waitForFunction(() => window.chat.snapshot().unread === 1);
    assert.equal(await position(), 40);
    assert.equal(await field(a).inputValue(), '書きかけ');
    await press(a, '会話の末尾へ ↓');
    await a.waitForFunction(() => window.chat.snapshot().unread === 0);
});

test('a hidden panel counts what it missed, and text of others is never markup', async t => {
    const {a, b} = await pair(t);
    await a.evaluate(() => {document.querySelector('main').style.display = 'none';});
    const hostile = '<img src=x onerror="window.hacked=1"> javascript:alert(1)';
    await b.evaluate(text => window.chat.say(text), hostile);
    await a.waitForFunction(() => window.chat.snapshot().unread === 1);
    await a.evaluate(() => {document.querySelector('main').style.display = '';});
    await a.waitForFunction(() => window.chat.snapshot().unread === 0);
    assert.equal(await a.locator('.tw-chat-bubble p').textContent(), hostile);
    assert.equal(await a.locator('.tw-chat-bubble :is(img, a)').count(), 0);
});

test('reload, return, and leave as the last one', async t => {
    const {a, b} = await pair(t);
    await field(b).fill('残るメッセージ');
    await field(b).press('Enter');
    await a.getByText('残るメッセージ').waitFor();
    await a.reload();
    if (shots) await a.screenshot({path: `${shots}/return.png`});
    await press(a, '「さくら」として部屋に戻る');
    await a.getByText('残るメッセージ').waitFor();
    await press(b, '退出');
    assert.equal(await b.getByRole('button', {name: '続ける', exact: true}).evaluate(node => node === document.activeElement), true);
    await b.locator('.tw-chat-question').getByRole('button', {name: '退出', exact: true}).click();
    await b.getByLabel('表示する名前').waitFor();
    await a.waitForFunction(() => window.chat.snapshot().members.length === 1);
    await press(a, '退出');
    await a.getByText('会話はすべて消えます', {exact: false}).waitFor();
});

test('it fits a narrow phone, in English', async t => {
    const page = await person(t, `${server.origin}/?lang=en`, {viewport: {width: 320, height: 560}});
    await page.evaluate(() => {document.body.style.gridTemplateColumns = '1fr'; document.getElementById('code').remove();});
    await page.getByLabel('Name to show').fill('Sky');
    await press(page, 'Create a room');
    await page.getByLabel('Message', {exact: true}).fill('w'.repeat(300));
    await press(page, 'Send');
    await page.locator('.tw-chat-message').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await page.locator('.tw-chat-log').evaluate(node => node.scrollWidth <= node.clientWidth));
    if (shots) await page.screenshot({path: `${shots}/phone.png`});
});
