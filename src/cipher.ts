// SPDX-License-Identifier: MPL-2.0
/**
 * What the members say in an encrypted room: AES-256-GCM with a key that only the invitation link carries, so the relay
 * keeps messages it cannot read. Each is bound to its room, its author and its id; the relay can withhold a message,
 * but not change it or move it to another member's id. The names that belong to the ids come from the relay.
 */
import {fromBase64, randomId, readSaid, toBase64, type Place} from './protocol.js';

export const newKey = () => randomId(32);

export class Cipher {
    private readonly secret: Promise<CryptoKey>;

    constructor(readonly key: string, private readonly room: string) {
        this.secret = crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
        // The first use reports a failure.
        this.secret.catch(() => {});
    }

    async seal(author: string, id: string, said: {text: string; place?: Place}) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sealed = await crypto.subtle.encrypt(this.how(iv, author, id), await this.secret,
            new TextEncoder().encode(JSON.stringify({text: said.text, place: said.place})));
        return toBase64(new Uint8Array([...iv, ...new Uint8Array(sealed)]));
    }

    /** `undefined` when the message was not sealed by a member for this author and id. */
    async open(author: string, id: string, sealed: string) {
        try {
            const bytes = fromBase64(sealed), iv = bytes.slice(0, 12);
            const said = await crypto.subtle.decrypt(this.how(iv, author, id), await this.secret, bytes.slice(12));
            return readSaid(JSON.parse(new TextDecoder().decode(said)));
        } catch {return undefined;}
    }

    private how(iv: Uint8Array<ArrayBuffer>, author: string, id: string) {
        return {name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(JSON.stringify([this.room, author, id]))};
    }
}
