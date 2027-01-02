// SPDX-License-Identifier: MPL-2.0
/** The conversation as the lessons show it: a dark heading, a light blue log and a speech bubble for each message. */
import type {Chat, ChatSnapshot, Pending} from './chat.js';
import {projectFocusStage} from '@kubohiroya/turbowarp-plus-editor-project-model/project-focus';
import {drawIcon} from './icon.js';
import {invitationLink, pastedInvitation, readInvitation} from './invitation.js';
import type {Places} from './places.js';
import type {Profile} from './profile.js';
import type {Rooms} from './rooms.js';
import {openProfileDialog} from './profile-dialog.js';
import {cleanName, limits, permits, type EncryptionPolicy, type Member, type Message, type Place, type RoomInfo, type Told} from './protocol.js';
import type {IssueRepository} from './issue-host.js';
import {unsaved} from './scribe.js';

export interface ChatPanelOptions {
    rooms: Rooms;
    locale: string;
    /** The page an invitation opens, without a fragment. */
    page: string;
    /** The room of the invitation this page was opened with. */
    invited?: string;
    /** Without it, messages cannot point at the project. */
    places?: Places;
    /** The name and the icon this person has chosen. */
    profile?: Profile;
}

const words = {
    title: ['チャット', 'Chat'],
    rooms: ['部屋', 'Rooms'],
    addRoom: ['＋ 部屋を追加', '+ Add a room'],
    full: ['同時に入れる部屋は10までです。どれかを退出してください。', 'You can be in 10 rooms at once. Leave one of them first.'],
    roomTitle: ['部屋の名前', 'Name of the room'],
    unnamed: ['名前のない部屋', 'Unnamed room'],
    asking: ['申し込み中の部屋', 'Room you asked to join'],
    intro: ['離れた場所にいる仲間と、話しながら作品を作れます。作品そのものは共有しません。', 'Talk with collaborators elsewhere while you work. The project itself is not shared.'],
    invited: ['チャットに招待されています。名前を入れて、参加を申し込んでください。', 'You are invited to a chat. Enter a name and ask to join.'],
    name: ['表示する名前', 'Name to show'],
    nickname: ['本名ではなく、ニックネームにしてください。', 'Use a nickname, not your real name.'],
    profile: ['名前とアイコンを設定', 'Set name and icon'],
    account: ['GitHubのアイコンが相手に見えます。あなたのGitHubアカウントがわかることがあります。', 'Others see your GitHub icon and may find out which account is yours.'],
    picture: ['このアイコンが相手に見えます。', 'Others see this icon.'],
    link: ['招待リンク（もらったときだけ）', 'Invitation link (if you were sent one)'],
    badLink: ['招待リンクをそのまま貼り付けてください。', 'Paste the invitation link as you received it.'],
    create: ['新しい部屋を作る', 'Create a room'],
    join: ['参加を申し込む', 'Ask to join'],
    way: ['会話の守り方', 'How the conversation is protected'],
    encrypt: ['暗号化する', 'Encrypt'],
    encryptAbout: ['部屋の参加者だけが読めます。中継サーバーの管理者も読めません。', 'Only the members of the room can read it, not even the operator of the relay server.'],
    plain: ['暗号化しない', 'Do not encrypt'],
    plainAbout: ['中継サーバーの管理者も読めます。', 'The operator of the relay server can read it too.'],
    log: ['会話の残し方', 'How the conversation is kept'],
    noIssue: ['GitHubに残さない', 'Do not keep it on GitHub'],
    newIssue: ['新しいIssueに残す', 'Keep it in a new Issue'],
    oldIssue: ['今あるIssueに残す', 'Keep it in an Issue you have'],
    whichIssue: ['Issueを選ぶ', 'Choose an Issue'],
    moreIssues: ['さらに読み込む', 'Load more'],
    noIssues: ['開いているIssueがありません。', 'There are no open Issues.'],
    plainIssue: ['会話は暗号化されません。参加者全員の発言を、あなたのGitHubアカウントで書き込みます。', 'The conversation is not encrypted. What everyone says is written with your GitHub account.'],
    publicIssue: ['この会話はだれでも読めます。GitHubに残り、退出しても消えません。', 'Anyone can read this conversation. It stays on GitHub after you leave.'],
    privateIssue: ['この会話は非公開のリポジトリに残ります。リポジトリを読める人と、中継サーバーの管理者も読めます。退出しても消えません。', 'This conversation stays in a private repository. Whoever can read the repository can read it, and so can the operator of the relay server. It stays after you leave.'],
    asksWho: ['だれが読める部屋かを確かめています…', 'Checking who can read this room…'],
    issueFailed: ['Issueとつなげませんでした。もう一度試してください。', 'The Issue could not be connected. Try again.'],
    opening: ['つないでいます…', 'Connecting…'],
    isPublic: ['🌐 公開', '🌐 Public'],
    isPrivate: ['👥 非公開', '👥 Private'],
    openRoom: ['部屋を開く', 'Open the room'],
    allSaved: ['GitHubに記録済み', 'Saved on GitHub'],
    writes: ['自分のアカウントで記録する', 'Save with my account'],
    writesAbout: ['参加者全員の発言を、あなたのGitHubアカウントでIssueに書き込みます。', 'Writes what everyone says to the Issue with your GitHub account.'],
    writesFull: ['同時に記録できるのは4部屋までです。', 'You can save 4 rooms at once.'],
    nobody: ['記録する人がいません。', 'Nobody is saving it.'],
    logFailed: ['GitHubに書き込めません。少し待ってから自動でもう一度試します。', 'GitHub cannot be reached. It is tried again in a moment.'],
    logNoAccess: ['このアカウントでは、Issueに書き込めません。', 'This account cannot write to the Issue.'],
    paused: ['リポジトリが公開に変わったため、記録を止めました。続けると、これからの会話もだれでも読めます。', 'The repository became public, so saving has stopped. If you go on, anyone can read what you say from now on.'],
    goOn: ['記録を続ける', 'Go on saving'],
    saveFirst: ['記録してから退出', 'Save, then leave'],
    saving: ['記録しています…', 'Saving…'],
    leaveIssue: ['退出しますか？ 会話はGitHubのIssueに残ります。', 'Leave? The conversation stays in the Issue on GitHub.'],
    deleted: ['GitHubで削除されました。', 'This was deleted on GitHub.'],
    edited: ['GitHubで書き換えられました。Issueで確かめてください。', 'This was rewritten on GitHub. See the Issue.'],
    notLogged: ['記録を待つ発言が多すぎるため、送れませんでした', 'Not sent: too much waits for being saved'],
    suggested: ['（管理者のおすすめ）', ' (suggested by the operator)'],
    mustEncrypt: ['会話は暗号化されます。中継サーバーの管理者も読めません。', 'The conversation is encrypted. Not even the operator of the relay server can read it.'],
    mustPlain: ['会話は暗号化されません。中継サーバーの管理者も読めます。', 'The conversation is not encrypted. The operator of the relay server can read it too.'],
    visible: ['名前・アイコン・送った時刻は、暗号化しても管理者に見えます。', 'The operator still sees names, icons and when messages were sent.'],
    isEncrypted: ['🔒 暗号化', '🔒 Encrypted'],
    isPlain: ['暗号化なし', 'Not encrypted'],
    unreadable: ['このメッセージは読めません。', 'This message cannot be read.'],
    retention: ['会話は中継サーバーに保存され、全員が退出したとき、または7日間使わなかったときに消えます。', 'The relay server keeps the conversation until everyone leaves, or for 7 days without use.'],
    connecting: ['接続しています…', 'Connecting…'],
    waiting: ['参加を申し込みました。部屋にいる人の承認を待っています。', 'You asked to join. Waiting for someone in the room to let you in.'],
    cancel: ['やめる', 'Cancel'],
    reconnecting: ['接続が切れました。つなぎ直しています。書いた文は、つながると送られます。', 'The connection was lost. Reconnecting; what you write is sent afterwards.'],
    invite: ['招待リンクをコピー', 'Copy invitation link'],
    copied: ['コピーしました', 'Copied'],
    copyLink: ['次のリンクをコピーして送ってください。', 'Copy and send this link.'],
    leave: ['退出', 'Leave'],
    leaveAsk: ['退出しますか？ 戻るには、もう一度承認が必要です。', 'Leave? Someone must let you in again to return.'],
    leaveLast: ['退出しますか？ 最後の1人なので、会話はすべて消えます。', 'Leave? You are the last one, so the whole conversation is erased.'],
    stay: ['続ける', 'Stay'],
    you: ['自分', 'you'],
    offline: ['不在', 'away'],
    admit: ['入れる', 'Let in'],
    deny: ['断る', 'Decline'],
    conversation: ['会話の記録。スクロールして読み返せます。', 'Conversation. Scroll to read earlier messages.'],
    empty: ['招待リンクを送って、仲間を呼びましょう。', 'Send the invitation link to bring in your collaborators.'],
    latest: ['会話の末尾へ ↓', 'Latest messages ↓'],
    write: ['メッセージ', 'Message'],
    send: ['送信', 'Send'],
    showBlock: ['選んだブロックを見てもらう', 'Show them the selected block'],
    showSprite: ['選んだスプライトを見てもらう', 'Show them the selected sprite'],
    showStage: ['選んだステージを見てもらう', 'Show them the selected stage'],
    attachedHint: ['送信すると、相手に見てもらえます。', 'They can see it once you send.'],
    removePlace: ['見てもらうのをやめる', 'Do not show it'],
    noPlace: ['スプライトを選んでから押してください。', 'Select a sprite first.'],
    sending: ['送信中', 'Sending'],
    rejected: ['送れませんでした', 'Not sent'],
    again: ['もう一度送る', 'Send again'],
    tooLong: ['長すぎます。2000文字以内にしてください。', 'Too long. Use at most 2000 characters.']
} as const;
const refusals: Record<NonNullable<ChatSnapshot['refusal']>, readonly [string, string]> = {
    'room-not-found': ['部屋が見つかりません。全員が退出したか、期限が切れています。', 'The room is gone: everyone left, or it expired.'],
    'room-exists': ['部屋を作れませんでした。もう一度試してください。', 'The room could not be created. Try again.'],
    'not-member': ['この部屋の参加者ではなくなっています。もう一度申し込んでください。', 'You are no longer a member of this room. Ask to join again.'],
    'room-full': ['部屋がいっぱいです。', 'The room is full.'],
    denied: ['参加は承認されませんでした。', 'Your request to join was declined.'],
    expired: ['7日間使わなかったため、部屋を閉じました。', 'The room was closed after 7 days without use.'],
    'bad-message': ['通信に問題がありました。ページを読み込み直してください。', 'Something went wrong. Reload the page.'],
    'mode-not-allowed': ['この中継サーバーでは、選んだ守り方の部屋を作れません。もう一度選んでください。', 'This relay server does not permit such a room. Choose again.'],
    'wrong-mode': ['招待リンクが途中で切れているようです。もう一度、全体をコピーして貼り付けてください。', 'The invitation link seems to be cut off. Copy all of it and paste it again.'],
    'wrong-readers': ['部屋を読める人が変わりました。確かめてから、もう一度申し込んでください。', 'Who can read the room has changed. Check it and ask again.'],
    unreachable: ['チャットのサーバーにつながりません。', 'The chat server cannot be reached.']
};
const webLink = /https:\/\/[^\s<>"'「」（）、。]+/gu;

export function mountChatPanel(element: HTMLElement, {rooms, locale, page, invited, places, profile}: ChatPanelOptions) {
    const ja = locale.startsWith('ja');
    const say = (key: keyof typeof words) => words[key][ja ? 0 : 1];
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]) => {
        const node = element.ownerDocument.createElement(tag);
        if (className) node.className = className;
        node.append(...children);
        return node;
    };
    const button = (text: string, press: () => void, className = '') => {
        const node = make('button', className, text);
        node.type = 'button';
        node.addEventListener('click', press);
        return node;
    };
    const root = make('section', 'tw-chat');
    root.setAttribute('aria-label', say('title'));
    const bar = make('nav', 'tw-chat-rooms'), view = make('div', 'tw-chat-view');
    bar.setAttribute('aria-label', say('rooms'));
    root.append(bar, view);
    element.append(root);
    const titleOf = ({title, phase}: ChatSnapshot) => title || say(phase === 'waiting' || phase === 'connecting' ? 'asking' : 'unnamed');

    /** Why the room that was on show ended. */
    let ended: ChatSnapshot | undefined;
    let screen: {name: string; chat?: Chat; update(state: ChatSnapshot): void; dispose?(): void} | undefined;

    const issueLink = ({name, number}: {name: string; number: number}, comment?: number) => {
        const node = make('a', '', `${name}#${number}`);
        node.href = `https://github.com/${name}/issues/${number}${comment ? `#issuecomment-${comment}` : ''}`;
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
        return node;
    };
    const heading = (title: string, ...extra: Node[]) => make('header', 'tw-chat-header', make('h2', '', title), ...extra);

    function entrance() {
        const body = make('div', 'tw-chat-entrance');
        const saved = rooms.saved(), refusal = ended?.refusal;
        if (refusal) {
            const notice = make('p', 'tw-chat-notice', (ended!.title ? (ja ? `「${ended!.title}」: ` : `“${ended!.title}”: `) : '') + refusals[refusal][ja ? 0 : 1]);
            notice.setAttribute('role', 'alert');
            body.append(notice);
        }
        // An invitation to another room comes before going back to the old one.
        const back = invited ? saved.filter(item => item.room === readInvitation(invited!).room) : saved;
        if (rooms.full) {
            body.append(make('p', '', say('full')));
            view.replaceChildren(heading(say('title')), body);
            return {name: 'out', update() {}};
        }
        if (back.length) {
            const quoted = back.map(item => ja ? `「${item.title || say('unnamed')}」` : `“${item.title || say('unnamed')}”`);
            body.append(button(back.length > 1 ? (ja ? `前にいた${back.length}つの部屋に戻る` : `Return to your ${back.length} rooms`) :
                (ja ? `${quoted[0]}に戻る` : `Return to ${quoted[0]}`), () => {
                if (invited) rooms.join(invited, back[0]!.name);
                else rooms.resume();
            }, 'tw-chat-main'));
            if (back.length > 1) body.append(make('small', '', quoted.join(ja ? '' : ', ')));
        }
        body.append(make('p', '', say(invited ? 'invited' : 'intro')));
        const input = make('input');
        input.required = true;
        input.autocomplete = 'off';
        input.value = profile?.get().name || rooms.name;
        const form = make('form', '', make('label', '', say('name'), input), make('small', '', say('nickname')));
        let stop: (() => void) | undefined;
        if (profile) {
            const portrait = make('span', 'tw-chat-avatar'), seen = make('small');
            portrait.setAttribute('aria-hidden', 'true');
            const draw = () => {
                const icon = profile.icon();
                drawIcon(portrait, cleanName(input.value), icon);
                seen.textContent = say(icon && 'github' in icon ? 'account' : 'picture');
            };
            let known = profile.get().name;
            stop = profile.subscribe(() => {
                // A name typed here is kept, unless the settings now have another one.
                if (profile.get().name !== known) input.value = known = profile.get().name;
                draw();
            });
            input.addEventListener('input', draw);
            draw();
            form.append(make('div', 'tw-chat-preview', portrait, seen),
                button(say('profile'), () => {openProfileDialog(root.ownerDocument, {profile, locale});}));
        }
        const submit = make('button', back.length ? '' : 'tw-chat-main', say(invited ? 'join' : 'create'));
        // The desktop application is not opened by an invitation, so the link can be given to it here.
        const link = invited ? undefined : make('input');
        if (link) {
            link.autocomplete = 'off';
            link.spellcheck = false;
            link.addEventListener('input', () => {
                const text = link.value.trim();
                link.setCustomValidity(text && !pastedInvitation(text) ? say('badLink') : '');
                showIssue();
                lookUp();
            });
            form.append(make('label', '', say('link'), link));
        }
        const title = make('input');
        title.autocomplete = 'off';
        const titled = make('label', '', say('roomTitle'), title);
        titled.hidden = Boolean(invited);
        // Without a name of its own, the room is called after its maker.
        const usual = () => {
            const name = cleanName(input.value);
            return name && [...(ja ? `${name}の部屋` : `${name}'s room`)].slice(0, limits.title).join('');
        };
        const suggest = () => {title.placeholder = usual();};
        input.addEventListener('input', suggest);
        suggest();
        title.addEventListener('input', () => {
            const long = [...cleanName(title.value)].length > limits.title;
            title.setCustomValidity(long ? (ja ? `${limits.title}文字以内にしてください。` : `Use at most ${limits.title} characters.`) : '');
        });
        form.append(titled);
        // With GitHub at hand, the maker can keep the conversation in an Issue.
        const retention = make('small', '', say('retention'));
        const issueBox = make('div', 'tw-chat-way tw-chat-kept');
        issueBox.hidden = true;
        let repository: IssueRepository | undefined;
        let keeps: 'none' | 'new' | 'old' = 'none';
        const which = make('select');
        const picked = make('div', 'tw-chat-pick', make('label', '', say('whichIssue'), which));
        let issuePage = 0;
        const moreIssues = button(say('moreIssues'), () => {void loadIssues();});
        const loadIssues = async () => {
            moreIssues.disabled = true;
            try {
                const {issues, more} = await repository!.listIssues(++issuePage);
                for (const {number, title} of issues) {
                    const option = make('option', '', `#${number} ${title}`);
                    option.value = String(number);
                    option.dataset.title = title;
                    which.append(option);
                }
                moreIssues.hidden = !more;
                if (!which.options.length && !more) picked.replaceChildren(make('p', '', say('noIssues')));
            } catch {
                issuePage--;
                problem.textContent = say('issueFailed');
                problem.hidden = false;
            }
            moreIssues.disabled = false;
        };
        const problem = make('p', 'tw-chat-notice');
        problem.setAttribute('role', 'alert');
        problem.hidden = true;
        const linkedNote = make('small');
        const showIssue = () => {
            issueBox.hidden = !repository || Boolean(link?.value.trim());
            picked.hidden = keeps !== 'old';
            titled.hidden = Boolean(invited || link?.value.trim()) || (!issueBox.hidden && keeps === 'old');
            linkedNote.hidden = keeps === 'none';
            linkedNote.textContent = repository ? `${say(repository.private ? 'privateIssue' : 'publicIssue')} ${say('plainIssue')}` : '';
        };
        const offerIssue = async () => {
            if (invited || !rooms.issues) return;
            const [allowed, permitted, current] = await Promise.all([rooms.issueLog(), rooms.policy(), rooms.issues.current()]);
            if (!allowed || !permitted || !permits(permitted, false) || !current?.canWrite) return;
            repository = current;
            picked.append(moreIssues);
            const choice = make('fieldset', '', make('legend', '', say('log')));
            for (const [value, key] of [['none', 'noIssue'], ['new', 'newIssue'], ['old', 'oldIssue']] as const) {
                const radio = make('input');
                radio.type = 'radio';
                radio.name = 'tw-chat-log';
                radio.checked = value === keeps;
                radio.addEventListener('change', () => {
                    keeps = value;
                    if (value === 'old' && !issuePage) void loadIssues();
                    showIssue();
                    showWay();
                });
                choice.append(make('label', '', radio, make('span', '', say(key), ...value === 'none' ? [] : [make('small', '', current.name)])));
            }
            issueBox.replaceChildren(choice, picked, linkedNote);
            showIssue();
        };
        offerIssue().catch(error => {console.error(error);});
        // Whoever comes in learns first who can read the room.
        let to: {room: string; info?: RoomInfo} | undefined;
        let looking: Promise<void> | undefined;
        const lookUp = () => {looking = look();};
        const look = async () => {
            const target = invited ?? pastedInvitation(link!.value), {room, key} = target ? readInvitation(target) : {room: '', key: ''};
            if (!room || key) to = undefined;
            else if (to?.room !== room) {
                const asking: NonNullable<typeof to> = to = {room};
                showWay();
                // A relay from before there were Issues does not answer. One that has them lets nobody in who was not told.
                asking.info = await rooms.info(room) ?? {open: true};
            }
            showWay();
        };
        // Whoever makes the room chooses among what the operator permits; an invitation says what the room is.
        const way = make('div', 'tw-chat-way');
        let policy: EncryptionPolicy | undefined;
        let encrypted = true;
        const showWay = () => {
            const target = invited ?? pastedInvitation(link!.value);
            const only = target ? Boolean(readInvitation(target).key) : policy && (!permits(policy, false) || (!permits(policy, true) ? false : undefined));
            const linked = target ? Boolean(to?.info?.issue) : !issueBox.hidden && keeps !== 'none';
            retention.hidden = linked;
            submit.textContent = say(target || invited || link?.value.trim() ? 'join' : linked && keeps === 'old' ? 'openRoom' : 'create');
            way.hidden = target ? false : !policy || linked;
            if (way.hidden) return;
            if (to && (!to.info || to.info.issue)) {
                const {issue} = to.info ?? {};
                way.replaceChildren(make('p', '', say(issue ? issue.private ? 'privateIssue' : 'publicIssue' : 'asksWho')),
                    ...issue && !issue.private ? [issueLink(issue)] : []);
                return;
            }
            if (only !== undefined) {
                way.replaceChildren(make('p', '', say(only ? 'mustEncrypt' : 'mustPlain')), ...only ? [make('small', '', say('visible'))] : []);
                return;
            }
            const choice = make('fieldset', '', make('legend', '', say('way')));
            for (const value of policy === 'plain-recommended' ? [false, true] : [true, false]) {
                const radio = make('input');
                radio.type = 'radio';
                radio.name = 'tw-chat-way';
                radio.checked = value === encrypted;
                radio.addEventListener('change', () => {encrypted = value;});
                const suggested = policy === (value ? 'recommended' : 'plain-recommended');
                choice.append(make('label', '', radio, make('span', '', say(value ? 'encrypt' : 'plain') + (suggested ? say('suggested') : ''),
                    make('small', '', say(value ? 'encryptAbout' : 'plainAbout')))));
            }
            way.replaceChildren(choice, make('small', '', say('visible')));
        };
        const asked = invited ? undefined : rooms.policy().then(answer => {
            policy = answer;
            encrypted = !answer?.startsWith('plain');
            showWay();
        });
        showWay();
        if (invited) lookUp();
        form.append(issueBox, way, problem, submit);
        input.addEventListener('input', () => {
            const long = [...cleanName(input.value)].length > limits.name;
            input.setCustomValidity(long ? (ja ? `${limits.name}文字以内にしてください。` : `Use at most ${limits.name} characters.`) : '');
        });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const name = cleanName(input.value);
            if (!name) return;
            const target = invited ?? pastedInvitation(link!.value);
            problem.hidden = true;
            if (target) {
                // Not before this person could see who reads along.
                if (to && !to.info) {
                    await looking;
                    if (to.info!.issue) return;
                }
                const told: Told = !to?.info?.issue ? 'unknown' : to.info.issue.private ? 'private' : 'public';
                return void rooms.join(target, name, told);
            }
            submit.disabled = true;
            if (repository && !issueBox.hidden && keeps !== 'none') {
                const option = which.selectedOptions[0];
                const choice = keeps === 'new' ? {title: cleanName(title.value) || usual()} :
                    option && {number: Number(option.value), title: option.dataset.title!};
                submit.textContent = say('opening');
                try {
                    if (choice) return void await rooms.openIssue(name, repository, choice, {page, ja});
                } catch (error) {
                    console.error(error);
                    problem.textContent = say('issueFailed');
                    problem.hidden = false;
                }
                submit.disabled = false;
                showWay();
                return;
            }
            await asked;
            rooms.create(name, {encrypted, title: cleanName(title.value) || usual()});
        });
        body.append(form, retention);
        view.replaceChildren(heading(say('title')), body);
        return {name: 'out', update() {}, dispose: stop};
    }

    function pause(chat: Chat, name: 'connecting' | 'waiting') {
        const notice = make('p', '', say(name));
        notice.setAttribute('role', 'status');
        view.replaceChildren(heading(titleOf(chat.snapshot())), make('div', 'tw-chat-entrance', notice, button(say('cancel'), () => chat.leave())));
        return {name, chat, update() {}};
    }

    function conversation(chat: Chat) {
        const people = make('ul', 'tw-chat-people');
        const knocks = make('div', 'tw-chat-knocks');
        knocks.setAttribute('role', 'status');
        const question = make('div', 'tw-chat-question');
        question.hidden = true;
        const connection = make('p', 'tw-chat-notice', say('reconnecting'));
        connection.setAttribute('role', 'status');
        const list = make('ol', 'tw-chat-list');
        const waiting = make('ol', 'tw-chat-list');
        const empty = make('p', 'tw-chat-empty', say('empty'));
        const log = make('div', 'tw-chat-log', empty, list, waiting);
        log.tabIndex = 0;
        log.setAttribute('role', 'log');
        log.setAttribute('aria-label', say('conversation'));
        const latest = button(say('latest'), () => {toEnd(); follow();}, 'tw-chat-latest');
        const notice = make('p', 'tw-chat-notice');
        notice.setAttribute('role', 'alert');
        const field = make('textarea');
        field.rows = 1;
        field.setAttribute('aria-label', say('write'));
        const called = titleOf(chat.snapshot());
        field.placeholder = ja ? `「${called}」へのメッセージ` : `Message to “${called}”`;
        const attached = make('div', 'tw-chat-attached');
        const send = make('button', 'tw-chat-main', say('send'));
        const form = make('form', 'tw-chat-form', attached, field);
        let place: Place | undefined;
        let atEnd = true;
        let drawn: readonly Message[] = [];
        let lastDay = '';

        const tell = (text = '') => {notice.textContent = text; notice.hidden = !text;};
        // What is being written stays with its room, also while another room is on show or the panel is closed.
        const keep = () => {drafts.set(chat, {text: field.value, place});};
        field.addEventListener('input', keep);
        const attach = (next?: Place) => {
            place = next;
            keep();
            attached.hidden = !place;
            attached.replaceChildren();
            if (place) {
                const remove = button('×', () => {attach(); field.focus();});
                remove.setAttribute('aria-label', say('removePlace'));
                attached.append(make('span', '', `📍 ${place.label}`), remove, make('small', '', say('attachedHint')));
            }
        };
        const submit = () => {
            if ([...field.value.trim()].length > limits.text) return tell(say('tooLong'));
            if (!chat.say(field.value, place)) return;
            field.value = '';
            attach();
            tell();
            toEnd();
            follow();
        };
        // The button names what it would point at. The editor has no event for every way the selection changes.
        let following: ReturnType<typeof setInterval> | undefined;
        if (places) {
            const point = button('', () => {
                const current = places.current(locale);
                tell(current ? '' : say('noPlace'));
                if (current) attach(current);
                field.focus();
            });
            const name = () => {
                const current = places.current(locale);
                const text = say(current?.block ? 'showBlock' : current?.target === projectFocusStage ? 'showStage' : 'showSprite');
                if (point.textContent !== text) point.textContent = text;
            };
            name();
            following = setInterval(name, 200);
            point.addEventListener('pointerenter', name);
            point.addEventListener('focus', name);
            form.append(point);
        }
        form.append(send);
        form.addEventListener('submit', event => {event.preventDefault(); submit();});
        field.addEventListener('keydown', event => {
            // The Enter that settles a kana conversion is not the one that sends; Safari reports it as key 229.
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submit();
        });
        const invite = button(say('invite'), async () => {
            const link = invitationLink(page, chat.invitation()!);
            try {
                await root.ownerDocument.defaultView!.navigator.clipboard.writeText(link);
                invite.textContent = say('copied');
                setTimeout(() => {invite.textContent = say('invite');}, 2000);
            } catch {
                // Without permission to write the clipboard, the link is shown for copying by hand.
                const text = make('input');
                text.readOnly = true;
                text.value = link;
                ask(say('copyLink'), text, button(say('cancel'), () => {question.hidden = true;}));
                text.select();
            }
        });
        const ask = (text: string, ...answers: Node[]) => {
            question.replaceChildren(make('p', '', text), ...answers);
            question.hidden = false;
        };
        const leave = button(say('leave'), () => {
            const state = chat.snapshot(), last = state.members.length === 1, left = unsaved(state).length + state.pending.length;
            const stay = button(say('stay'), () => {question.hidden = true; leave.focus();});
            const lost = ja ? `退出しますか？ 最後の1人なので、まだ記録していない発言${left}件が消えます。` :
                `Leave? You are the last one, and ${left} message${left === 1 ? ' that is' : 's that are'} not saved yet will be erased.`;
            const save = button(say('saveFirst'), async () => {
                save.disabled = true;
                save.textContent = say('saving');
                await chat.log();
                // The relay confirms what was saved a moment later.
                for (let i = 0; i < 20 && unsaved(chat.snapshot()).length; i++) await new Promise(resolve => setTimeout(resolve, 100));
                if (unsaved(chat.snapshot()).length) leave.click();
                else chat.leave();
            }, 'tw-chat-main');
            const text = state.issue ? last && left ? lost : say('leaveIssue') : say(last ? 'leaveLast' : 'leaveAsk');
            ask(text, ...state.issue && last && left && state.issue.scribe === state.self && !state.issue.paused ? [save] : [], button(say('leave'), () => chat.leave()), stay);
            stay.focus();
        });

        const toEnd = () => {log.scrollTop = log.scrollHeight;};
        const follow = () => {
            // A closed drawer has no size: nothing in it has been read.
            if (!log.clientHeight) return;
            atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
            latest.hidden = atEnd;
            if (atEnd && root.ownerDocument.visibilityState === 'visible') chat.read();
        };
        log.addEventListener('scroll', follow);
        const resize = new ResizeObserver(() => {if (atEnd) toEnd(); follow();});
        resize.observe(log);
        const visible = () => follow();
        element.ownerDocument.addEventListener('visibilitychange', visible);

        const linked = (text: string) => {
            const line = make('p');
            let from = 0;
            for (const match of text.matchAll(webLink)) {
                const link = make('a', '', match[0]);
                link.href = match[0];
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                line.append(text.slice(from, match.index), link);
                from = match.index + match[0].length;
            }
            line.append(text.slice(from));
            return line;
        };
        const bubble = (text: string, to?: Place) => {
            const node = make('div', 'tw-chat-bubble');
            if (text) node.append(linked(text));
            if (to) {
                const go = button(`📍 ${to.label}`, async () => tell(await places!.open(to, locale)), 'tw-chat-place');
                go.disabled = !places;
                node.append(go);
            }
            return node;
        };
        let icons = chat.snapshot().icons;
        const avatar = ({id, name, color}: Member) => {
            const node = make('span', 'tw-chat-avatar');
            drawIcon(node, name, icons[id]);
            Object.assign(node.dataset, {color, member: id, name});
            node.setAttribute('aria-hidden', 'true');
            return node;
        };
        const words = (message: Message) => message.unreadable ? say('unreadable') : message.withdrawn ? say(message.withdrawn) : message.text;
        const row = (message: Message, own: boolean) => {
            const at = new Date(message.at);
            const time = make('time', '', at.toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit'}));
            time.dateTime = at.toISOString();
            const node = make('li', 'tw-chat-message', avatar(message.from), make('div', 'tw-chat-copy',
                make('div', 'tw-chat-name', make('span', '', message.from.name + (message.github ? (ja ? '（GitHub）' : ' (GitHub)') : '')), ...message.github && chat.snapshot().issue ? [Object.assign(issueLink(chat.snapshot().issue!, message.github.comment), {textContent: time.textContent})] : [time]), bubble(words(message), message.place)));
            node.dataset.side = own ? 'right' : 'left';
            return node;
        };
        const unsent = (item: Pending, self: Member) => {
            const node = make('li', 'tw-chat-message', avatar(self), make('div', 'tw-chat-copy',
                make('div', 'tw-chat-name', make('span', '', say(item.reason === 'not-logged' ? 'notLogged' : item.rejected ? 'rejected' : 'sending'))), bubble(item.text, item.place)));
            if (item.rejected) node.lastElementChild!.append(button(say('again'), () => chat.sayAgain(item.id)));
            node.dataset.side = 'right';
            node.dataset.unsent = '';
            return node;
        };
        // Redrawing takes the focus from a button, so each part is redrawn only when its content changes.
        const parts = new Map<HTMLElement, string>();
        const redraw = (node: HTMLElement, content: unknown, draw: () => Node[]) => {
            const key = JSON.stringify(content);
            if (parts.get(node) === key) return;
            parts.set(node, key);
            node.replaceChildren(...draw());
        };

        const {encrypted} = chat.snapshot();
        const mode = make('span', 'tw-chat-mode', say(encrypted ? 'isEncrypted' : 'isPlain'));
        mode.title = say(encrypted ? 'mustEncrypt' : 'mustPlain');
        const keeping = make('div', 'tw-chat-keeping');
        // Whether this person can write there is asked once; the writing itself asks each time.
        let canWrite = false;
        const {issue: kept} = chat.snapshot();
        if (kept) {
            rooms.issues?.open(kept.name).then(repository => {
                canWrite = Boolean(repository?.canWrite && repository.id === kept.repository);
                if (screen?.chat === chat) drawKeeping(chat.snapshot());
            }).catch(() => {});
        }
        const drawKeeping = (state: ChatSnapshot) => {
            const {issue, writes, logProblem} = state;
            keeping.hidden = !issue;
            if (!issue) return;
            mode.textContent = say(issue.private ? 'isPrivate' : 'isPublic');
            mode.title = say(issue.private ? 'privateIssue' : 'publicIssue');
            const left = unsaved(state).length + state.pending.length, scribe = state.members.find(({id}) => id === issue.scribe);
            redraw(keeping, [issue, writes, logProblem, left, state.messages.length > 0, scribe?.name, canWrite, rooms.mayWrite], () => {
                const status = make('span', '', left ? (ja ? `まだ記録していない発言 ${left}件` : `${left} not saved yet`) : state.messages.length ? say('allSaved') : '');
                if (scribe) status.title = ja ? `記録: ${scribe.name}` : `Saved by ${scribe.name}`;
                const parts: Node[] = [issueLink(issue), status];
                if (canWrite || writes) {
                    const box = make('input');
                    box.type = 'checkbox';
                    box.checked = Boolean(writes);
                    box.disabled = !writes && !rooms.mayWrite;
                    box.addEventListener('change', () => chat.setWrites(box.checked));
                    const label = make('label', '', box, say('writes'));
                    label.title = say(box.disabled ? 'writesFull' : 'writesAbout');
                    parts.push(label);
                }
                const warning = issue.paused ? 'paused' : writes && logProblem ? logProblem === 'failed' ? 'logFailed' : 'logNoAccess' : !issue.scribe ? 'nobody' : undefined;
                if (warning) parts.push(make('p', '', say(warning)));
                if (issue.paused && writes) parts.push(button(say('goOn'), () => chat.goOn()));
                return parts;
            });
        };
        const draft = drafts.get(chat);
        field.value = draft?.text ?? '';
        attach(draft?.place);
        tell();
        latest.hidden = true;
        view.replaceChildren(heading(called, make('div', 'tw-chat-tools', invite, leave), mode, people), keeping, question, knocks, connection,
            make('div', 'tw-chat-conversation', log, latest), notice, form);
        return {
            name: 'in', chat,
            update(state: ChatSnapshot) {
                const {phase, members, knocks: asking, messages, pending, self, icons: next} = state;
                drawKeeping(state);
                if (next !== icons) {
                    const before = icons;
                    icons = next;
                    for (const node of log.querySelectorAll<HTMLElement>('.tw-chat-avatar')) {
                        const id = node.dataset.member!;
                        if (JSON.stringify(before[id]) !== JSON.stringify(icons[id])) drawIcon(node, node.dataset.name!, icons[id]);
                    }
                }
                connection.hidden = phase === 'in';
                redraw(people, members, () => members.map(member => {
                    const note = [member.id === self && say('you'), !member.online && say('offline')].filter(Boolean).join(ja ? '・' : ', ');
                    const node = make('li', '', member.name + (note && (ja ? `（${note}）` : ` (${note})`)));
                    node.dataset.online = String(member.online);
                    return node;
                }));
                redraw(knocks, asking, () => asking.map(({id, name}) => make('div', '',
                    make('span', '', ja ? `「${name}」さんが参加を申し込んでいます。` : `“${name}” asks to join.`),
                    button(say('admit'), () => chat.admit(id)), button(say('deny'), () => chat.deny(id)))));
                // Something before the end was added or changed, so all of it is drawn again.
                if (drawn.some((message, index) => messages[index] !== message)) {
                    list.replaceChildren();
                    drawn = [];
                    lastDay = '';
                }
                for (const message of messages.slice(drawn.length)) {
                    const day = new Date(message.at).toLocaleDateString(locale, {month: 'long', day: 'numeric', weekday: 'short'});
                    if (day !== lastDay) list.append(make('li', 'tw-chat-day', make('span', '', day)));
                    lastDay = day;
                    list.append(row(message, message.from.id === self));
                }
                drawn = messages;
                const me = members.find(member => member.id === self);
                redraw(waiting, pending, () => me ? pending.map(item => unsent(item, me)) : []);
                empty.hidden = messages.length > 0 || pending.length > 0;
                if (atEnd) toEnd();
                follow();
            },
            dispose() {
                clearInterval(following);
                resize.disconnect();
                element.ownerDocument.removeEventListener('visibilitychange', visible);
            }
        };
    }

    // The editor's shortcuts, such as deleting the selected block, are not for what is typed here.
    for (const type of keyEvents) root.addEventListener(type, stop);

    // Redrawn only when it says something else, so that a button keeps the focus.
    let told = '';
    const drawBar = () => {
        const list = rooms.list().map(chat => ({chat, state: chat.snapshot()}));
        bar.hidden = !list.length;
        const content = JSON.stringify(list.map(({chat, state}) => [titleOf(state), state.unread, state.knocks.length, state.phase === 'out', chat === rooms.selected]));
        if (content === told) return;
        const focused = [...bar.children].indexOf(root.ownerDocument.activeElement!);
        told = content;
        bar.replaceChildren(...list.map(({chat, state: {unread, knocks, phase, ...state}}) => {
            const news = [unread && (ja ? `未読${unread}件` : `${unread} unread`),
                knocks.length && (ja ? `参加の申し込み${knocks.length}件` : `${knocks.length} asking to join`)].filter(Boolean).join(ja ? '、' : ', ');
            const node = button(titleOf({...state, unread, knocks, phase}), () => rooms.select(chat));
            if (chat === rooms.selected) node.setAttribute('aria-current', 'true');
            const count = unread + knocks.length;
            if (count || phase === 'out') {
                const mark = make('span', 'tw-chat-count', count ? String(count) : '!');
                node.append(mark);
                if (news) node.setAttribute('aria-label', `${node.firstChild!.textContent}${ja ? `（${news}）` : ` (${news})`}`);
            }
            return node;
        }), button(say('addRoom'), () => rooms.select(undefined)));
        if (!rooms.selected) bar.lastElementChild!.setAttribute('aria-current', 'true');
        if (focused >= 0) (bar.children[Math.min(focused, bar.children.length - 1)] as HTMLElement).focus();
    };
    const render = () => {
        const chat = rooms.selected, state = chat?.snapshot();
        if (chat && state?.phase === 'out') {
            ended = state;
            // Reports the change, which draws the entrance with the reason.
            return rooms.drop(chat);
        }
        const name = !state ? 'out' : state.phase === 'reconnecting' ? 'in' : state.phase;
        if (name === 'in' && invited && state!.room === readInvitation(invited).room) invited = undefined;
        if (screen?.name !== name || screen.chat !== chat) {
            screen?.dispose?.();
            screen = !chat || name === 'out' ? entrance() : name === 'in' ? conversation(chat) : pause(chat, name);
            if (chat) ended = undefined;
        }
        // Showing the messages marks them as read, which reports a change while this one is drawn.
        if (chat) screen!.update(chat.snapshot());
        drawBar();
    };
    if (invited && rooms.list().some(chat => chat.snapshot().room === readInvitation(invited!).room)) invited = undefined;
    const unsubscribe = rooms.subscribe(render);
    render();
    return {
        dispose() {
            unsubscribe();
            screen?.dispose?.();
            root.remove();
        }
    };
}

const drafts = new WeakMap<Chat, {text: string; place?: Place}>();
const keyEvents = ['keydown', 'keyup', 'keypress'] as const;
/** Keeps plain keys from the editor. Combinations such as Ctrl+S still save the project. */
function stop(event: KeyboardEvent) {if (!event.ctrlKey && !event.metaKey) event.stopPropagation();}
