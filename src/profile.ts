// SPDX-License-Identifier: MPL-2.0
/** The name and the icon a person shows in chats, kept in this browser. */
import {cleanName, limits, readIcon, type Icon} from './protocol.js';

export interface ProfileSettings {
    name: string;
    /** `account`: the GitHub icon while signed in, and otherwise the first letter of the name. */
    use: 'account' | 'letter' | 'image';
    /** A small picture as a data URL. */
    image?: string;
}
const storageKey = 'tw-plus-profile-v1';

export class Profile {
    private readonly listeners = new Set<() => void>();
    private settings: ProfileSettings = {name: '', use: 'account'};
    private account: number | undefined;

    constructor(private readonly storage?: Pick<Storage, 'getItem' | 'setItem'>) {
        try {
            const {name, use, image} = JSON.parse(storage?.getItem(storageKey) ?? '{}') as Partial<ProfileSettings>;
            const picture = readIcon({image});
            const clean = typeof name === 'string' ? cleanName(name) : '';
            this.settings = {name: [...clean].slice(0, limits.name).join(''),
                use: use === 'letter' || (use === 'image' && picture) ? use : 'account', ...picture && {image}};
        } catch { /* storage blocked, or not written by this package */ }
    }

    get(): Readonly<ProfileSettings> {return this.settings;}
    /** Returns whether the browser kept it; it applies until the page closes in any case. */
    set(settings: ProfileSettings) {
        this.settings = {...settings, name: cleanName(settings.name)};
        let kept = false;
        try {
            this.storage?.setItem(storageKey, JSON.stringify(this.settings));
            kept = Boolean(this.storage);
        } catch { /* storage blocked or full */ }
        this.emit();
        return kept;
    }
    /** The GitHub user who is signed in to the editor, by the numeric id. */
    setAccount(id?: number) {
        if (this.account === id) return;
        this.account = id;
        this.emit();
    }
    /** What stands for this person; `null` is the first letter of the name. */
    icon(): Icon | null {
        const {use, image} = this.settings;
        if (use === 'image' && image) return {image};
        return use === 'account' ? this.accountIcon() : null;
    }
    /** The icon of the GitHub user who is signed in. */
    accountIcon(): Icon | null {return readIcon({github: this.account}) ?? null;}
    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => {this.listeners.delete(listener);};
    }
    private emit() {for (const listener of [...this.listeners]) listener();}
}
