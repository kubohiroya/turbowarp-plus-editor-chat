# TurboWarp Plus Editor Chat

English | [日本語](README.ja.md)

Chat for people in different places who build projects together in TurboWarp Plus Editor. An independent MPL-2.0 package whose screen matches the conversation in the Pura and Moko lessons.

The project itself is not shared or synchronized: everyone edits their own copy, received through Git for example. Editing together is the subject of [#1073](https://github.com/kubohiroya/turbowarp-plus-editor/issues/1073).

## What it does

1. Enter a name, create a room and send the invitation link. No account is needed.
2. Whoever opens the link enters a name and asks to join. They read nothing until someone in the room lets them in.
3. The button under the message field attaches the selected block, sprite or stage to a message. It names what is selected, such as "Show them the selected block". Pressing it opens the same place in the reader's own copy, or says that the copy does not have it.
4. You can keep writing while the connection is lost. The messages arrive once, in order, after it returns.

You can be in up to 10 rooms at once. The list at the top switches between them and counts unread messages and requests to join in the others. What you were writing stays with its room. After a reload, one press takes you back to all of them. Whoever makes a room names it, and those let in see the name. The relay's operator cannot read the name of an encrypted room.

Members are equals; the person who created the room has no special rights. Names are what people typed, and are not verified.

### Name and icon

"Set name and icon" chooses the name to use next and the icon others see. Because schoolchildren use it, it first explains what not to show to others.

- **GitHub icon** (default): used only while signed in to GitHub in the editor; otherwise it is the first letter of the name. Others receive only the numeric GitHub user id, which can still lead them to the account.
- **First letter of the name**
- **A picture you choose**: reduced to 96×96 first, which also drops data such as where a photo was taken.

A new icon reaches the others at once. A new name applies the next time you enter a room.

### Keeping a conversation in a GitHub Issue

When the host gives `issues` and the maker of the room can write to the project's repository, the conversation can be kept in a new or an existing Issue. Such a room is not encrypted. In a public repository anyone can read the conversation, and whoever asks to join is told so first.

What everyone says is written about every 30 seconds with the GitHub account of one person among those who chose "Save with my account". When that person leaves, another one who chose it takes over. Comments written in the Issue appear in the chat. One person can save 4 rooms at once. The number of messages not saved yet is shown above the conversation. After the relay has erased the room, choosing the same Issue goes on where it stopped. See the [design](docs/issue-log.ja.md) (Japanese).

## What is stored

- **Relay**: members' names and icons (an icon is erased when its member leaves), the latest 500 messages, and hashes of the membership tokens. All are erased when the last member leaves, or after 7 days without use. In an encrypted room it cannot read the words or the places in the project. In a room without encryption the relay's operator can read them. The operator sees names, icons and times in both.
- **Browser**: the membership token for returning to the room, and the key of an encrypted room, in `localStorage` until you leave. The name and icon you set stay after that. On a shared computer, press "Leave" when you finish.

The room id and the key are in the part of the link after `#`, which is not sent to the server that hosts the editor. The key is not sent to the relay either. Whoever has the link has the key, so send it only to your collaborators.

### Encryption

The operator of the relay sets what is permitted with `ENCRYPTION`, and the maker of a room chooses among it. Whoever is invited sees which kind the room is before asking to join. A room keeps the way it was made.

| `ENCRYPTION` | The maker's choice |
| --- | --- |
| `required` | Always encrypted |
| `recommended` (default) | Free; encryption is suggested |
| `optional` | Free; nothing is suggested, and encryption is preselected |
| `plain-recommended` | Free; no encryption is suggested |
| `plain-required` | Never encrypted, for example where a teacher looks after the conversations |

Messages use AES-256-GCM with a key per room. The relay cannot change a message or move it to another member's id. It can withhold messages. It also tells members each other's display names, so encryption does not prevent a false name.

## Embedding

```js
import {createPlaces, invitedRoom, mountChatPanel, Profile, Rooms} from '@kubohiroya/turbowarp-plus-editor-chat';
import '@kubohiroya/turbowarp-plus-editor-chat/styles.css';

const profile = new Profile(localStorage);
profile.setAccount(githubUserId); // undefined while signed out
const rooms = new Rooms({relay: 'wss://…workers.dev', storage: localStorage, profile});
const places = createPlaces({project: vm.runtime, editingTargetId, openTarget, workspace, selectedBlock});
const panel = mountChatPanel(element, {rooms, locale, page, invited: invitedRoom(location.href), places, profile});
```

Create one `Chat` per page. It stays connected while the panel is closed, and `chat.snapshot().unread` counts what was missed.

### Recording status for project hosts

When `snapshot().recordingSupported` is true, project hosts call `chat.setRecording(active)` on joining, reconnecting and changing recording status. If any connection of a member reports recording, that member has `Presence.recording` set to true. The relay sees this status. It is held on the connection only and cleared on disconnect. It is never added to stored room records or messages. Status is self-reported and cannot detect external recorders. Upgrade the relay first and remove host integration before rolling back.

## The relay

`@kubohiroya/turbowarp-plus-editor-chat/relay` runs on Cloudflare Workers with one Durable Object per room. List the editor's origins in `ALLOWED_ORIGINS` in [wrangler.toml](wrangler.toml), then deploy. `tw-editor://.` is TurboWarp Plus Desktop:

```sh
npm ci && npm run build
npx wrangler deploy
```

A connection may send 10 messages at once and then one per second. A room holds 20 members, and a message 2000 characters.

`CONNECTIONS` in `wrangler.toml` limits the connections from one place on the network to 300 per minute. This leaves room for a class, which often shares one address and connects to each of its rooms again after a reload. Above the limit a connection fails; it works again after a while. Cloudflare counts approximately and separately in each of its locations, so this does not stop rooms being made from many places. The total number of rooms is not limited.

The IP address is only used for counting. The relay does not store it.

`ISSUE_LOG = "forbidden"` in `wrangler.toml` stops new rooms from being kept in an Issue; the default is `allowed`. Publish a relay that supports this before editors that use it.

## Trying and testing

- `npm run demo` starts a stand-in project with a local relay. Open the page in two browser profiles. With `?github=sakura`, a stand-in for GitHub lets you try rooms kept in an Issue.
- `npm test` checks the rules of a room, and the client against the Worker on a local workerd.
- `npm run test:browser` checks the screen with two headless browsers.

## Rolling back

Remove the wiring and the dependency from Plus Editor. Nothing is written to projects.
