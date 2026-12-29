// SPDX-License-Identifier: MPL-2.0
/** Where a person chooses the name and the icon. Schoolchildren use it, so it first says what not to show to others. */
import {drawIcon, shrinkPicture} from './icon.js';
import type {Profile, ProfileSettings} from './profile.js';
import {cleanName, limits} from './protocol.js';

const words = {
    title: ['チャットの名前とアイコン', 'Name and icon for chats'],
    careTitle: ['決める前に読んでね', 'Read this first'],
    name: ['名前（ニックネーム）', 'Name (a nickname)'],
    nameHelp: ['次に部屋へ入るときから使います。', 'Used the next time you enter a room.'],
    icon: ['アイコン', 'Icon'],
    account: ['GitHubのアイコン', 'GitHub icon'],
    accountHelp: ['GitHubにログインしていないときは、名前の1文字目になります。', 'While you are not signed in to GitHub, it is the first letter of your name.'],
    letter: ['名前の1文字目', 'First letter of the name'],
    image: ['自分で選んだ画像', 'A picture you choose'],
    choose: ['画像ファイル', 'Picture file'],
    kept: ['小さくした画像と名前を、このブラウザーに保存します。みんなで使うパソコンでは、ほかの人にも見えます。', 'The name and a small copy of the picture are kept in this browser. Others who use this computer can see them.'],
    preview: ['見え方', 'Preview'],
    save: ['保存', 'Save'],
    cancel: ['やめる', 'Cancel'],
    unreadable: ['この画像は使えません。別の画像を選んでください。', 'This picture cannot be used. Choose another one.'],
    missing: ['画像ファイルを選んでください。', 'Choose a picture file.'],
    long: ['名前は20文字以内にしてください。', 'Use at most 20 characters for the name.'],
    notKept: ['このブラウザーには保存できませんでした。ページを閉じるまでは使えます。', 'This browser could not keep it. It applies until you close the page.']
} as const;
const care = [
    ['名前とアイコンは、同じ部屋にいる人みんなに見えます。写真にとられて、あとに残ることもあります。', 'Everyone in the room sees your name and icon. Someone may keep a copy of them.'],
    ['本当の名前、学校の名前、住所、電話番号は書かないでください。', 'Do not write your real name, school, address or phone number.'],
    ['自分や家族、友だちの顔がわかる写真は使わないでください。家や学校がわかる写真も使いません。', 'Do not use photos that show your face, your family or your friends, or that show where you live or go to school.'],
    ['ほかの人がかいた絵やとった写真を、勝手に使わないでください。', 'Do not use drawings or photos by others without asking them.'],
    ['GitHubのアイコンを使うと、あなたのGitHubアカウントが相手にわかることがあります。', 'With your GitHub icon, others may find out which GitHub account is yours.'],
    ['まよったら、「名前の1文字目」を選んで、おうちの人や先生に相談してください。', 'If you are not sure, choose “First letter of the name” and ask your parents or teacher.']
] as const;

export function openProfileDialog(document: Document, {profile, locale}: {profile: Profile; locale: string}) {
    const language = locale.startsWith('ja') ? 0 : 1;
    const say = (key: keyof typeof words) => words[key][language];
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.append(...children);
        return node;
    };
    const settings = profile.get();
    let image = settings.image;
    const name = make('input');
    name.value = settings.name;
    name.autocomplete = 'off';
    const preview = make('span', 'tw-chat-avatar');
    preview.setAttribute('aria-hidden', 'true');
    const notice = make('p', 'tw-chat-notice');
    notice.setAttribute('role', 'alert');
    const tell = (text = '') => {notice.textContent = text; notice.hidden = !text;};
    const file = make('input');
    file.type = 'file';
    file.accept = 'image/png,image/jpeg,image/webp,image/gif';
    file.setAttribute('aria-label', say('choose'));

    const radios = (['account', 'letter', 'image'] as const).map(use => {
        const input = make('input');
        input.type = 'radio';
        input.name = 'icon';
        input.value = use;
        input.checked = settings.use === use;
        input.addEventListener('change', () => {tell(); draw();});
        return input;
    });
    const chosen = () => radios.find(input => input.checked)!.value as ProfileSettings['use'];
    const draw = () => {
        const use = chosen();
        file.hidden = use !== 'image';
        drawIcon(preview, cleanName(name.value), use === 'image' ? image && {image} || null : use === 'account' ? profile.accountIcon() : null);
    };
    let reading = 0;
    file.addEventListener('change', async () => {
        const picked = file.files?.[0], turn = ++reading;
        if (!picked) return;
        const small = await shrinkPicture(document, picked);
        if (turn !== reading) return;
        tell(small ? '' : say('unreadable'));
        if (small) image = small;
        else file.value = '';
        draw();
    });
    name.addEventListener('input', draw);

    const save = make('button', 'tw-chat-main', say('save'));
    const cancel = make('button', '', say('cancel'));
    cancel.type = 'button';
    const heading = make('h2', '', say('title'));
    heading.id = 'tw-chat-profile-title';
    // Focusing the name first would scroll the advice out of a low window.
    heading.tabIndex = -1;
    const form = make('form', '',
        make('section', 'tw-chat-care', make('h3', '', `⚠️ ${say('careTitle')}`), make('ul', '', ...care.map(item => make('li', '', item[language])))),
        make('label', '', say('name'), name), make('small', '', say('nameHelp')),
        make('fieldset', '', make('legend', '', say('icon')),
            make('label', '', radios[0]!, say('account')), make('small', '', say('accountHelp')),
            make('label', '', radios[1]!, say('letter')),
            make('label', '', radios[2]!, say('image')), file),
        make('div', 'tw-chat-preview', say('preview'), preview),
        make('small', '', say('kept')), notice, make('div', 'tw-chat-actions', cancel, save));
    const dialog = make('dialog', 'tw-chat tw-chat-profile', heading, form);
    dialog.setAttribute('aria-labelledby', heading.id);
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', event => {
        event.preventDefault();
        const use = chosen();
        if ([...cleanName(name.value)].length > limits.name) return tell(say('long'));
        if (use === 'image' && !image) return tell(say('missing'));
        // A picture that is no longer used is not left in the browser.
        if (profile.set({name: name.value, use, ...use === 'image' && {image}})) return dialog.close();
        tell(say('notKept'));
    });
    // The editor's shortcuts are not for what is typed here.
    for (const type of ['keydown', 'keyup', 'keypress'] as const) dialog.addEventListener(type, event => event.stopPropagation());
    const stop = profile.subscribe(draw);
    dialog.addEventListener('close', () => {stop(); dialog.remove();});
    tell();
    draw();
    document.body.append(dialog);
    dialog.showModal();
    heading.focus();
    return dialog;
}
