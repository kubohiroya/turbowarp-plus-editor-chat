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
    const room = await a.evaluate(() => window.chat.invitation());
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

test('someone whose editor an invitation cannot open joins by pasting it', async t => {
    const a = await person(t);
    await a.getByLabel('表示する名前').fill('さくら');
    await press(a, '新しい部屋を作る');
    await field(a).waitFor();
    const room = await a.evaluate(() => window.chat.invitation());
    const b = await person(t);
    await b.getByLabel('表示する名前').fill('そら');
    const link = b.getByLabel('招待リンク（もらったときだけ）');
    // A link without its end is not taken for a wish to make a new room.
    await link.fill(`https://example.com/editor.html#twPlusChat=${room.slice(0, -1)}`);
    await press(b, '参加を申し込む');
    assert.equal(await link.evaluate(node => node.validationMessage), '招待リンクをそのまま貼り付けてください。');
    assert.equal(await b.evaluate(() => window.rooms.list().length), 0);
    if (shots) await b.screenshot({path: `${shots}/paste.png`});
    await link.fill('');
    await b.getByRole('button', {name: '新しい部屋を作る', exact: true}).waitFor();
    await link.fill(`一緒に作ろう https://example.com/editor.html?project_url=x#twPlusChat=${room} まってるね`);
    await press(b, '参加を申し込む');
    await press(a, '入れる');
    await field(b).waitFor();
    assert.equal(await b.evaluate(() => window.chat.invitation()), room);
});

for (const [policy, options, note] of [
    ['required', null, '会話は暗号化されます。'], ['recommended', ['暗号化する（管理者のおすすめ）', '暗号化しない'], ''],
    ['optional', ['暗号化する', '暗号化しない'], ''], ['plain-recommended', ['暗号化しない（管理者のおすすめ）', '暗号化する'], ''],
    ['plain-required', null, '会話は暗号化されません。']]) {
    test(`the maker of a room chooses among what the operator permits: ${policy}`, async t => {
        const own = await start(0, policy);
        t.after(() => own.stop());
        const a = await person(t, own.origin), way = a.locator('.tw-chat-way:not(.tw-chat-kept)');
        await way.waitFor();
        await a.getByLabel('表示する名前').fill('さくら');
        const radios = way.getByRole('radio');
        if (options) {
            assert.deepEqual(await way.locator('label > span').evaluateAll(nodes => nodes.map(node => node.firstChild.data)), options);
            assert.deepEqual(await radios.evaluateAll(nodes => nodes.map(node => node.checked)), [true, false]);
            if (shots && policy === 'recommended') await a.screenshot({path: `${shots}/way.png`});
            await radios.last().check();
        } else {
            assert.equal(await radios.count(), 0);
            assert.match(await way.textContent(), new RegExp(note));
        }
        await press(a, '新しい部屋を作る');
        await field(a).waitFor();
        const encrypted = options ? options.at(-1) === '暗号化する' : policy === 'required';
        assert.equal(await a.locator('.tw-chat-mode').textContent(), encrypted ? '🔒 暗号化' : '暗号化なし');
        const invitation = await a.evaluate(() => window.chat.invitation());
        assert.equal(invitation.includes('.'), encrypted);
        // Whoever is invited is told before asking to join.
        const b = await person(t, `${own.origin}/#twPlusChat=${invitation}`);
        assert.match(await b.locator('.tw-chat-way:not(.tw-chat-kept)').textContent(), encrypted ? /会話は暗号化されます/ : /会話は暗号化されません/);
        await b.getByLabel('表示する名前').fill('そら');
        await press(b, '参加を申し込む');
        await press(a, '入れる');
        await field(b).fill('やあ');
        await field(b).press('Enter');
        await a.getByText('やあ', {exact: true}).waitFor();
    });
}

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
    // Not by the text: the time of a message can hold the same digit.
    await a.waitForFunction(() => window.chat.snapshot().messages.length === 9 && window.chat.snapshot().unread === 0);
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
    await press(a, '「さくらの部屋」に戻る');
    await a.getByText('残るメッセージ').waitFor();
    await press(b, '退出');
    assert.equal(await b.getByRole('button', {name: '続ける', exact: true}).evaluate(node => node === document.activeElement), true);
    await b.locator('.tw-chat-question').getByRole('button', {name: '退出', exact: true}).click();
    await b.getByLabel('表示する名前').waitFor();
    await a.waitForFunction(() => window.chat.snapshot().members.length === 1);
    await press(a, '退出');
    await a.getByText('会話はすべて消えます', {exact: false}).waitFor();
});

test('several rooms at once: each keeps its messages, its draft and its news', async t => {
    const {a, b} = await pair(t);
    const tab = (page, name) => page.getByRole('navigation', {name: '部屋'}).getByRole('button', {name, exact: true});
    await field(a).fill('一つ目の書きかけ');
    await press(a, '＋ 部屋を追加');
    await a.getByLabel('部屋の名前').fill('ゲームの相談');
    if (shots) await a.screenshot({path: `${shots}/add.png`});
    await press(a, '新しい部屋を作る');
    await field(a).waitFor();
    assert.equal(await field(a).inputValue(), '');
    assert.equal(await field(a).getAttribute('placeholder'), '「ゲームの相談」へのメッセージ');
    const second = await a.evaluate(() => window.chat.invitation());
    // The other person joins the second room too, without leaving the first.
    await press(b, '＋ 部屋を追加');
    await b.getByLabel('招待リンク（もらったときだけ）').fill(`https://example.com/#twPlusChat=${second}`);
    assert.equal(await b.getByLabel('部屋の名前').isVisible(), false);
    await b.getByLabel('表示する名前').fill('そら');
    await press(b, '参加を申し込む');
    await tab(b, '申し込み中の部屋').waitFor();
    // While waiting, the first room still works.
    await tab(b, 'さくらの部屋').click();
    await field(b).fill('こっちは一つ目');
    await field(b).press('Enter');
    await tab(a, 'さくらの部屋（未読1件）').waitFor();
    assert.equal(await a.getByText('こっちは一つ目').count(), 0);
    await press(a, '入れる');
    await tab(b, 'ゲームの相談').waitFor();
    if (shots) await a.screenshot({path: `${shots}/rooms.png`});
    await tab(a, 'さくらの部屋（未読1件）').click();
    await a.getByText('こっちは一つ目').waitFor();
    await tab(a, 'さくらの部屋').waitFor();
    assert.equal(await field(a).inputValue(), '一つ目の書きかけ');
    // After a reload both rooms come back with one press.
    await a.reload();
    assert.equal(await a.evaluate(() => window.rooms.list().length), 0);
    if (shots) await a.screenshot({path: `${shots}/return.png`});
    await press(a, '前にいた2つの部屋に戻る');
    await tab(a, 'ゲームの相談').click();
    await field(a).fill('二つ目から');
    await field(a).press('Enter');
    await tab(b, 'ゲームの相談（未読1件）').waitFor();
    // Leaving one room shows the other.
    await press(a, '退出');
    await a.locator('.tw-chat-question').getByRole('button', {name: '退出', exact: true}).click();
    await a.getByRole('heading', {name: 'さくらの部屋'}).waitFor();
    assert.equal(await tab(a, 'ゲームの相談').count(), 0);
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

test('a chosen picture is made small and seen by the others; a GitHub icon is announced before it is shown', async t => {
    const a = await person(t);
    await a.context().route('https://avatars.githubusercontent.com/**', route => route.fulfill({contentType: 'image/svg+xml',
        headers: {'access-control-allow-origin': '*'}, body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="green"/></svg>'}));
    await a.evaluate(() => window.profile.setAccount(7));
    await a.getByText('あなたのGitHubアカウントがわかることがあります。', {exact: false}).waitFor();
    await press(a, '名前とアイコンを設定');
    const dialog = a.getByRole('dialog', {name: 'チャットの名前とアイコン'});
    // The advice is what is seen first, also in a low window.
    assert.equal(await dialog.evaluate(node => node.scrollTop), 0);
    await dialog.getByText('本当の名前、学校の名前、住所、電話番号は書かないでください。').waitFor();
    if (shots) await a.screenshot({path: `${shots}/care.png`});
    await dialog.getByLabel('名前（ニックネーム）').fill('さくら');
    await dialog.getByLabel('自分で選んだ画像').check();
    await dialog.getByRole('button', {name: '保存'}).click();
    await dialog.getByText('画像ファイルを選んでください。').waitFor();
    // A large noisy photograph is the hardest to make small.
    const photo = await a.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 900; canvas.height = 600;
        const context = canvas.getContext('2d'), data = context.createImageData(900, 600);
        for (let i = 0; i < data.data.length; i++) data.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
        context.putImageData(data, 0, 0);
        return canvas.toDataURL('image/png').split(',')[1];
    });
    await dialog.getByLabel('画像ファイル').setInputFiles({name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64')});
    await dialog.locator('.tw-chat-avatar img').waitFor();
    if (shots) await a.screenshot({path: `${shots}/profile.png`});
    await dialog.getByRole('button', {name: '保存'}).click();
    await dialog.waitFor({state: 'detached'});
    assert.equal(await a.getByLabel('表示する名前').inputValue(), 'さくら');
    await press(a, '新しい部屋を作る');
    await field(a).fill('やあ');
    await field(a).press('Enter');
    const b = await person(t, `${server.origin}/#twPlusChat=${await a.evaluate(() => window.chat.invitation())}`);
    await b.context().route('https://avatars.githubusercontent.com/**', route => route.abort());
    await b.getByLabel('表示する名前').fill('そら');
    await press(b, '参加を申し込む');
    await press(a, '入れる');
    const icon = b.locator('.tw-chat-message .tw-chat-avatar');
    await icon.locator('img[src^="data:image/"]').waitFor();
    assert.ok((await icon.locator('img').getAttribute('src')).length <= 8000);
    // A change reaches the messages already shown. The letter stays when GitHub cannot be reached.
    await a.evaluate(() => window.profile.set({name: 'さくら', use: 'account'}));
    await b.waitForFunction(() => Object.values(window.chat.snapshot().icons).some(item => item.github === 7));
    await b.waitForFunction(() => !document.querySelector('.tw-chat-message img'));
    assert.equal(await icon.textContent(), 'さ');
    await a.locator('.tw-chat-message img[src="https://avatars.githubusercontent.com/u/7?s=96"]').waitFor();
});
