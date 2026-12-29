// SPDX-License-Identifier: MPL-2.0
import {roomPattern} from './protocol.js';

const parameter = 'twPlusChat';

/**
 * A link that opens the editor and asks to come into `room`. The room is in the fragment, which browsers do not
 * send to the web server or in the referrer. The relay is not in the link: the editor always uses its own.
 */
export function invitationLink(page: string, room: string) {
    const url = new URL(page);
    url.hash = `${parameter}=${room}`;
    return url.href;
}

export function invitedRoom(page: string) {
    const room = new URLSearchParams(new URL(page).hash.slice(1)).get(parameter);
    return room && roomPattern.test(room) ? room : undefined;
}
