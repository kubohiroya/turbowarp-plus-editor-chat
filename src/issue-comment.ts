// SPDX-License-Identifier: MPL-2.0
/**
 * The conversation as comments on an Issue: words for people, and after them the same messages for this program, in
 * an HTML comment that GitHub does not show. The first is always made from the second, which tells when someone
 * rewrote the comment on GitHub.
 */
import {readMessage, roomPattern, type Message} from './protocol.js';

/** What one comment holds. `zone` is minutes east of UTC and `ja` the language of the notes, for the writer's readers. */
export interface ChatComment {room: string; zone: number; ja: boolean; messages: Message[]}
/** GitHub takes 65,536 characters. A comment is closed well before; one message alone always fits. */
export const commentLength = 30000;

const blank = '&#8203;';
/**
 * Shows words as they are. Characters that mean something in Markdown or HTML become references; a mention or the
 * number of an Issue is found after those are read, as is a formula, so an invisible space parts the sign from what follows.
 */
export function inert(text: string) {
    return text.replace(/\r\n?/g, '\n').split('\n').map(line => line
        .replace(/[!-/:-@[-`{-~]/g, sign => /["',/?%]/.test(sign) ? sign : `&#${sign.charCodeAt(0)};`)
        .replace(/&#(?:64|35|36);/g, sign => blank + sign + blank)
        // `owner/name/issues/1`, also within an address.
        .replace(/\/(?=(?:issues|pull|pulls|discussions|commit|commits|compare)\/)/gi, sign => sign + blank)
        .replace(/\bGH&#45;(?=\d)/gi, sign => sign + blank)
        .replace(/^[ \t]+/, space => '&nbsp;'.repeat(space.length))).join('\n');
}

const pad = (value: number) => String(value).padStart(2, '0');
const local = (at: number, zone: number) => new Date(at + zone * 60000);
export const dayOf = (at: number, zone: number) => local(at, zone).toISOString().slice(0, 10);

/** No sign in it can end the HTML comment around it. */
const hidden = (value: unknown) => JSON.stringify(value).replace(/[<>-]/g, sign => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function writeComment({room, zone, ja, messages}: ChatComment) {
    const said = messages.map(({from, at, text, place}) => {
        const time = local(at, zone);
        const head = `**${inert(from.name)}** ${pad(time.getUTCHours())}:${pad(time.getUTCMinutes())}${place ? ` · 📍 ${inert(place.label)}` : ''}`;
        return text ? `${head}\n${inert(text).split('\n').map(line => `> ${line}`).join('\n')}` : head;
    });
    const data = messages.map(({seq, id, from, at, text, place}) => ({seq, id, from, at, text, ...place && {place}}));
    const note = ja ? 'チャットの記録です。名前は参加者が自分で書いたもので、本人確認はしていません。' :
        'From the chat. Members wrote their names themselves; nobody checked them.';
    return `${dayOf(messages[0]!.at, zone)} ${note}\n\n${said.join('\n\n')}\n\n<!-- tw-plus-chat:1 ${hidden({room, zone, ja, messages: data})} -->`;
}

/** What a comment says of a conversation; `undefined` for any other comment. */
export function readChatComment(body: string): ChatComment | undefined {
    const text = /<!-- tw-plus-chat:1 (\{[^<>-]*\}) -->\s*$/.exec(body)?.[1];
    if (!text) return;
    try {
        const {room, zone, ja, messages} = JSON.parse(text);
        if (!roomPattern.test(room) || !Number.isInteger(zone) || Math.abs(zone) > 900 || typeof ja !== 'boolean' || !Array.isArray(messages) || !messages.length) return;
        const read = messages.map(readMessage);
        return read.includes(undefined) ? undefined : {room, zone, ja, messages: read as Message[]};
    } catch {return undefined;}
}
/** Whether nobody changed the words of a comment. GitHub may give the line ends back in another form. */
export const intact = (body: string, comment: ChatComment) => body.replace(/\r\n?/g, '\n').trim() === writeComment(comment).trim();

/** Tells in an Issue which room it belongs to, for people and for this program. */
export function writeRoomNote(room: string, link: string, ja: boolean) {
    link = link.replace(/[()]/g, sign => sign === '(' ? '%28' : '%29');
    const text = ja ? `この Issue は、TurboWarp Plus Editor のチャットとつながっています。チャットの会話は、ここに記録されます。

[チャットに参加を申し込む](${link})

参加には、部屋にいる人の承認が必要です。` : `This Issue belongs to a chat in TurboWarp Plus Editor. The conversation is kept here.

[Ask to join the chat](${link})

Someone in the room has to let you in.`;
    return `${text}\n\n<!-- tw-plus-chat-room:1 ${hidden({room})} -->`;
}
export function readRoomNote(body: string): string | undefined {
    const text = /<!-- tw-plus-chat-room:1 (\{[^<>-]*\}) -->/.exec(body)?.[1];
    try {
        const room = text && JSON.parse(text).room;
        return typeof room === 'string' && roomPattern.test(room) ? room : undefined;
    } catch {return undefined;}
}

/** The words of a comment someone wrote on GitHub, without what GitHub does not show either. */
export function wordsOf(body: string, length: number) {
    const words = [...body.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/\r\n?/g, '\n').trim()];
    return words.length > length ? `${words.slice(0, length - 1).join('')}…` : words.join('');
}
