# TurboWarp Plus Editor Chat

English | [日本語](README.ja.md)

Chat for people in different places who build projects together in TurboWarp Plus Editor. An independent MPL-2.0 package whose screen matches the conversation in the Pura and Moko lessons.

The project itself is not shared or synchronized: everyone edits their own copy, received through Git for example. Editing together is the subject of [#1073](https://github.com/kubohiroya/turbowarp-plus-editor/issues/1073).

## What it does

1. Enter a name, create a room and send the invitation link. No account is needed.
2. Whoever opens the link enters a name and asks to join. They read nothing until someone in the room lets them in.
3. The button under the message field attaches the selected block, sprite or stage to a message. It names what is selected, such as "Show them the selected block". Pressing it opens the same place in the reader's own copy, or says that the copy does not have it.
4. You can keep writing while the connection is lost. The messages arrive once, in order, after it returns.

Members are equals; the person who created the room has no special rights. Names are what people typed, and are not verified.

### Name and icon

"Set name and icon" chooses the name to use next and the icon others see. Because schoolchildren use it, it first explains what not to show to others.

- **GitHub icon** (default): used only while signed in to GitHub in the editor; otherwise it is the first letter of the name. Others receive only the numeric GitHub user id, which can still lead them to the account.
- **First letter of the name**
- **A picture you choose**: reduced to 96×96 first, which also drops data such as where a photo was taken.

A new icon reaches the others at once. A new name applies the next time you enter a room.

## What is stored

- **Relay**: members' names and icons (an icon is erased when its member leaves), the latest 500 messages, and hashes of the membership tokens. All are erased when the last member leaves, or after 7 days without use. Messages are not end-to-end encrypted, so the relay's operator can read them.
- **Browser**: the membership token for returning to the room, in `localStorage` until you leave. The name and icon you set stay after that. On a shared computer, press "Leave" when you finish.

The room id is in the part of the link after `#`, which is not sent to the server that hosts the editor.

## Embedding

```js
import {Chat, createPlaces, invitedRoom, mountChatPanel, Profile} from '@kubohiroya/turbowarp-plus-editor-chat';
import '@kubohiroya/turbowarp-plus-editor-chat/styles.css';

const profile = new Profile(localStorage);
profile.setAccount(githubUserId); // undefined while signed out
const chat = new Chat({relay: 'wss://…workers.dev', storage: localStorage, profile});
const places = createPlaces({project: vm.runtime, editingTargetId, openTarget, workspace, selectedBlock});
const panel = mountChatPanel(element, {chat, locale, page, invited: invitedRoom(location.href), places, profile});
```

Create one `Chat` per page. It stays connected while the panel is closed, and `chat.snapshot().unread` counts what was missed.

## The relay

`@kubohiroya/turbowarp-plus-editor-chat/relay` runs on Cloudflare Workers with one Durable Object per room. List the editor's origins in `ALLOWED_ORIGINS` in [wrangler.toml](wrangler.toml), then deploy:

```sh
npm ci && npm run build
npx wrangler deploy
```

A connection may send 10 messages at once and then one per second. A room holds 20 members, and a message 2000 characters. The number of rooms is not limited, so set up Cloudflare Rate Limiting for a public relay.

## Trying and testing

- `npm run demo` starts a stand-in project with a local relay. Open the page in two browser profiles.
- `npm test` checks the rules of a room, and the client against the Worker on a local workerd.
- `npm run test:browser` checks the screen with two headless browsers.

## Rolling back

Remove the wiring and the dependency from Plus Editor. Nothing is written to projects.
