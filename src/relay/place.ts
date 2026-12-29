// SPDX-License-Identifier: MPL-2.0
/** One place on the network. A home or a school has a whole /64 of IPv6 addresses, so the rest is left out. */
export function placeOf(address: string) {
    if (!address.includes(':')) return address;
    const [head = '', tail] = address.split('::'), groups = head ? head.split(':') : [];
    if (tail !== undefined) {
        const rest = tail ? tail.split(':') : [];
        while (groups.length + rest.length < 8) groups.push('0');
        groups.push(...rest);
    }
    return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '').toLowerCase()).join(':');
}
