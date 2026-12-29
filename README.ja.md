# TurboWarp Plus Editor Chat

[English](README.md) | 日本語

離れた場所にいる仲間と、TurboWarp Plus Editor で話しながら作品を作るためのチャットです。MPL-2.0 の独立パッケージで、画面はプラとモコの講座の会話に揃えています。

作品そのものは共有・同期しません。各自が Git などで受け取った自分の複製を編集します。同時編集は [#1073](https://github.com/kubohiroya/turbowarp-plus-editor/issues/1073) の範囲です。

## できること

1. 名前を入れて部屋を作り、招待リンクを送ります。アカウントは要りません。
2. リンクを開いた人は、名前を入れて参加を申し込みます。部屋にいる誰かが「入れる」を押すまで、会話は読めません。
3. 入力欄の下のボタンで、選んでいるブロック・スプライト・ステージをメッセージに付けます。ボタンの文字は、選んでいるものに合わせて「選んだブロックを見てもらう」「選んだスプライトを見てもらう」「選んだステージを見てもらう」に変わります。受け取った人が押すと、自分の作品の同じ場所が開きます。作品にない場所なら、そのことを表示します。
4. 接続が切れても書き続けられます。つながり直すと、書いた順に1回だけ届きます。

参加者は対等で、部屋を作った人に特別な権限はありません。名前は本人が書いたもので、本人確認はしていません。

### 名前とアイコン

「名前とアイコンを設定」で、次に使う名前と、相手に見えるアイコンを決めます。小学生が使うことを考え、名前や写真を公開するときの注意を設定欄の上に示します。

- **GitHubのアイコン**（標準）　エディターで GitHub にログインしている間だけ使います。していなければ名前の1文字目です。相手に送るのは GitHub の利用者番号だけですが、アカウントを調べる手がかりになります。
- **名前の1文字目**
- **自分で選んだ画像**　96×96 に縮めてから使います。撮影場所などの付加情報は残りません。

アイコンの変更はすぐに相手へ届きます。名前は、次に部屋へ入るときから変わります。

## 保存されるもの

- **中継サーバー**　参加者の名前とアイコン（退出すると消します）、直近500件のメッセージ、参加の証のハッシュ値。最後の1人が退出したとき、または7日間使わなかったときに消します。端から端までの暗号化はしていないため、中継サーバーの管理者は会話を読めます。
- **ブラウザー**　部屋に戻るための参加の証を `localStorage` に保存し、退出すると消します。設定した名前とアイコンは、退出しても残ります。共用のパソコンでは、使い終わったら「退出」を押してください。

部屋の番号は招待リンクの `#` より後ろに入り、エディターを配信するサーバーには送られません。

## 組み込み

```js
import {Chat, createPlaces, invitedRoom, mountChatPanel, Profile} from '@kubohiroya/turbowarp-plus-editor-chat';
import '@kubohiroya/turbowarp-plus-editor-chat/styles.css';

const profile = new Profile(localStorage);
profile.setAccount(githubUserId); // ログインしていなければ undefined
const chat = new Chat({relay: 'wss://…workers.dev', storage: localStorage, profile});
const places = createPlaces({project: vm.runtime, editingTargetId, openTarget, workspace, selectedBlock});
const panel = mountChatPanel(element, {chat, locale, page, invited: invitedRoom(location.href), places, profile});
```

`Chat` はページに1つ作ります。パネルを閉じても接続は続き、`chat.snapshot().unread` で未読の数がわかります。文言・画面・状態はこのパッケージが持ち、Plus Editor は版の固定と結線だけを担当します。

## 中継サーバー

`@kubohiroya/turbowarp-plus-editor-chat/relay` は Cloudflare Workers で動きます。部屋ごとに Durable Object を1つ使います。[wrangler.toml](wrangler.toml) の `ALLOWED_ORIGINS` に、接続を許すエディターのオリジンを書いてから公開します。

```sh
npm ci && npm run build
npx wrangler deploy
```

送信は1接続につき10件まで続けてでき、その後は1秒に1件です。部屋は20人まで、メッセージは2000文字までです。部屋の作成数には制限がないので、公開するときは Cloudflare の Rate Limiting を設定してください。

## 試す・検証する

- `npm run demo` で、模擬の作品とローカルの中継サーバーを起動します。表示されたページを、別々のブラウザーのプロファイルで開いてください。
- `npm test` は、部屋の規則と、ローカルの workerd で動かした Worker との通信を確かめます。
- `npm run test:browser` は、2人分のヘッドレスのブラウザーで画面を確かめます。

## 切り戻し

Plus Editor の結線と依存を外します。作品のデータには何も書き込みません。
