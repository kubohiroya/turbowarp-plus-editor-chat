// SPDX-License-Identifier: MPL-2.0
import {newKey} from './cipher.js';
import {randomId} from './protocol.js';

const parameter = 'twPlusChat';

/** A room, and the key to what is said there when it is encrypted: `<room>` or `<room>.<key>`. */
export type Invitation = string;
const pattern = '[A-Za-z0-9_-]{22}(?:\\.[A-Za-z0-9_-]{43})?';

export const newInvitation = (encrypted: boolean): Invitation => encrypted ? `${randomId()}.${newKey()}` : randomId();
export function readInvitation(invitation: Invitation) {
    if (!new RegExp(`^${pattern}$`).test(invitation)) throw new Error('Not a chat invitation');
    const [room, key] = invitation.split('.') as [string, string?];
    return {room, key};
}

/**
 * A link that opens the editor and asks to come into the room. The invitation is in the fragment, which browsers do not
 * send to the web server or in the referrer. The relay is not in the link: the editor always uses its own.
 */
export function invitationLink(page: string, invitation: Invitation) {
    const url = new URL(page);
    url.hash = `${parameter}=${invitation}`;
    return url.href;
}

/** The invitation someone pasted, also when the message around the link was copied with it. */
export function pastedInvitation(text: string): Invitation | undefined {
    return new RegExp(`[#&]${parameter}=(${pattern})(?![A-Za-z0-9_.-])`).exec(text)?.[1];
}

export function invitedRoom(page: string): Invitation | undefined {
    const invitation = new URLSearchParams(new URL(page).hash.slice(1)).get(parameter);
    return invitation && new RegExp(`^${pattern}$`).test(invitation) ? invitation : undefined;
}
