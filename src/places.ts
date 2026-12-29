// SPDX-License-Identifier: MPL-2.0
/**
 * Places in the project that a message can point at. Everyone has their own copy of the project, so a place is named
 * the way a link to a block names it: by the sprite's name and the block's id, which saving and Git keep.
 */
import {findFocusTarget, isProjectFocusError, projectFocusErrorText, projectFocusStage, resolveProjectFocus,
    type FocusProject} from '@kubohiroya/turbowarp-plus-editor-project-model/project-focus';
import {limits, type Place} from './protocol.js';

type CodeBlock = {id: string; toString(maxLength?: number): string; select?(): void};
export interface CodeWorkspace {
    getBlockById(id: string): CodeBlock | null;
    centerOnBlock(id: string): void;
}
export interface PlacesHost {
    /** The running project (`vm.runtime`). */
    project: FocusProject;
    editingTargetId(): string | undefined;
    /** Shows a target's code. */
    openTarget(id: string): void;
    workspace(): CodeWorkspace | undefined;
    /** The block that is selected in the code area. */
    selectedBlock(): {id: string} | null | undefined;
}
export interface Places {
    /** What the person is working on: the selected block, or else the sprite. */
    current(locale: string): Place | undefined;
    /** Shows a place, and returns a notice when this copy of the project does not have it. */
    open(place: Place, locale: string): Promise<string | undefined>;
}

const shorten = (text: string) => {
    const characters = [...text.replace(/\s+/gu, ' ').trim()];
    return characters.length > limits.label ? `${characters.slice(0, limits.label - 1).join('')}…` : characters.join('');
};

export function createPlaces(host: PlacesHost): Places {
    let latest = 0;
    return {
        current(locale) {
            const target = host.project.targets.find(item => item.id === host.editingTargetId());
            if (!target) return;
            const name = target.isStage ? projectFocusStage : target.getName();
            const title = target.isStage ? (locale.startsWith('ja') ? 'ステージ' : 'Stage') : name;
            // The selection can be a block of the palette or of another code area.
            const selected = host.selectedBlock()?.id;
            const block = selected && target.blocks.getBlock(selected) && host.workspace()?.getBlockById(selected);
            if (!block) return {target: name, label: shorten(title)};
            return {target: name, block: block.id, label: shorten(`${title}: ${block.toString(80)}`)};
        },
        async open(place, locale) {
            const turn = ++latest;
            const target = findFocusTarget(host.project, place.target);
            if (!target) return projectFocusErrorText({error: 'target-not-found', detail: place.target}, locale);
            if (host.editingTargetId() !== target.id) host.openTarget(target.id);
            if (!place.block) return;
            const found = resolveProjectFocus(host.project, {file: 'project.json', target: place.target, block: place.block});
            if (isProjectFocusError(found)) return projectFocusErrorText({error: found.error}, locale);
            // The code area loads the sprite's blocks a little later.
            for (let attempt = 0; attempt < 40; attempt++) {
                const workspace = host.workspace(), block = workspace?.getBlockById(found.blockId);
                if (host.editingTargetId() === target.id && workspace && block) {
                    workspace.centerOnBlock(block.id);
                    block.select?.();
                    return;
                }
                await new Promise(resolve => setTimeout(resolve, 50));
                // Another place was opened meanwhile.
                if (turn !== latest) return;
            }
            return projectFocusErrorText({error: 'block-not-found'}, locale);
        }
    };
}
