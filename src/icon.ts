// SPDX-License-Identifier: MPL-2.0
/** Icons of people: a picture over the first letter of the name, which stays when the picture cannot be loaded. */
import {readIcon, type Icon} from './protocol.js';

export function drawIcon(node: HTMLElement, name: string, icon: Icon | null | undefined) {
    node.replaceChildren([...name][0] ?? '?');
    if (!icon) return;
    const image = node.ownerDocument.createElement('img');
    image.alt = '';
    // A public GitHub icon needs neither cookies nor the address of this page.
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => image.remove());
    image.src = 'image' in icon ? icon.image : `https://avatars.githubusercontent.com/u/${icon.github}?s=96`;
    node.append(image);
}

const size = 96;
/** A small square of a picture file. Drawing it again also drops what cameras add, such as the place it was taken. */
export async function shrinkPicture(document: Document, file: Blob): Promise<string | undefined> {
    let picture: ImageBitmap;
    try {picture = await createImageBitmap(file);} catch {return;}
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d')!;
    const side = Math.min(picture.width, picture.height);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size, size);
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, size, size);
    picture.close();
    // Browsers that cannot write WebP answer with PNG, which may be too large.
    for (const [type, quality] of [['image/webp', 0.85], ['image/jpeg', 0.8], ['image/jpeg', 0.5], ['image/jpeg', 0.2]] as const) {
        const image = canvas.toDataURL(type, quality);
        if (readIcon({image})) return image;
    }
    return undefined;
}
