// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../muya';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function undoDepth(muya: Muya): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return muya.editor.history._stack.undo.length;
}

function redoDepth(muya: Muya): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return muya.editor.history._stack.redo.length;
}

function isSectionHidden(block: Parent): boolean {
    return Boolean(block.domNode?.classList.contains('mu-heading-section-hidden'));
}

describe('muya.moveHeadingSection (BL-003b)', () => {
    it('moves a section with subheadings, code block, table, and math intact and preserves # levels', () => {
        const initial = [
            '---',
            'title: Spec',
            '---',
            '',
            '## First',
            '',
            'First paragraph.',
            '',
            '## Second',
            '',
            '### Child',
            '',
            '- item 1',
            '- item 2',
            '',
            '```ts',
            'const a = 1;',
            '```',
            '',
            '| col | val |',
            '| --- | --- |',
            '| a   | 1   |',
            '',
            '$$',
            'E = mc^2',
            '$$',
            '',
            '## Third',
            '',
            'Third paragraph.',
            '',
        ].join('\n');

        const muya = bootMuya(initial);
        const tocBefore = muya.getTOC();
        const firstIdx = tocBefore.find(i => i.content === 'First')!.blockIndex;
        const secondIdx = tocBefore.find(i => i.content === 'Second')!.blockIndex;

        const changeSpy = vi.fn();
        muya.on('json-change', changeSpy);

        const res = muya.moveHeadingSection(secondIdx, firstIdx, 'before');
        expect(res.moved).toBe(true);
        expect(res.nextHeadingIndex).toBe(firstIdx);
        expect(changeSpy).toHaveBeenCalledTimes(1);

        const expectedAfter = [
            '---',
            'title: Spec',
            '---',
            '',
            '## Second',
            '',
            '### Child',
            '',
            '- item 1',
            '- item 2',
            '',
            '```ts',
            'const a = 1;',
            '```',
            '',
            '| col | val |',
            '| --- | --- |',
            '| a   | 1   |',
            '',
            '$$',
            'E = mc^2',
            '$$',
            '',
            '## First',
            '',
            'First paragraph.',
            '',
            '## Third',
            '',
            'Third paragraph.',
            '',
        ].join('\n');
        expect(muya.getMarkdown()).toBe(expectedAfter);

        // Caret should land at the moved heading's start.
        const sel = muya.editor.selection.getSelection();
        expect(sel?.anchor.path[0]).toBe(res.nextHeadingIndex);
        expect(sel?.anchor.offset).toBe(0);
    });

    it('supports single-step atomic Undo/Redo without merging with adjacent typing', () => {
        const initial = [
            '## Alpha',
            '',
            'Alpha body.',
            '',
            '## Beta',
            '',
            'Beta body.',
            '',
        ].join('\n');

        const muya = bootMuya(initial);
        const alphaContent = (muya.editor.scrollPage!.find(0) as Parent).firstChild as Content;
        muya.editor.activeContentBlock = alphaContent;
        alphaContent.text = `${alphaContent.text}!`;
        muya.flush();
        alphaContent.setCursor(alphaContent.text.length, alphaContent.text.length, true);

        const afterTyping = muya.getMarkdown();
        const toc = muya.getTOC();
        const alphaIdx = toc.find(i => i.content === 'Alpha!')!.blockIndex;
        const betaIdx = toc.find(i => i.content === 'Beta')!.blockIndex;

        const depthBeforeMove = undoDepth(muya);
        const res = muya.moveHeadingSection(betaIdx, alphaIdx, 'before');
        expect(res.moved).toBe(true);
        expect(undoDepth(muya)).toBe(depthBeforeMove + 1);
        expect(muya.getMarkdown()).toContain('## Beta\n\nBeta body.\n\n## Alpha!');

        // Single undo restores the entire section move without undoing the prior typing.
        muya.undo();
        expect(muya.getMarkdown()).toBe(afterTyping);
        expect(redoDepth(muya)).toBe(1);

        // Single redo re-applies the entire section move.
        muya.redo();
        expect(muya.getMarkdown()).toContain('## Beta\n\nBeta body.\n\n## Alpha!');
    });

    it('rejects self/subtree drops and no-op moves without polluting undo stack or firing change', () => {
        const initial = [
            '## Parent',
            '',
            '### Child',
            '',
            'Child body.',
            '',
            '## Sibling',
            '',
            'Sibling body.',
            '',
        ].join('\n');

        const muya = bootMuya(initial);
        const toc = muya.getTOC();
        const parentIdx = toc[0].blockIndex;
        const childIdx = toc[1].blockIndex;
        const siblingIdx = toc[2].blockIndex;

        const changeSpy = vi.fn();
        muya.on('json-change', changeSpy);

        expect(muya.moveHeadingSection(parentIdx, childIdx, 'before')).toEqual({
            moved: false,
            nextHeadingIndex: parentIdx,
        });
        expect(muya.moveHeadingSection(parentIdx, siblingIdx, 'before')).toEqual({
            moved: false,
            nextHeadingIndex: parentIdx,
        });
        expect(undoDepth(muya)).toBe(0);
        expect(changeSpy).not.toHaveBeenCalled();
        expect(muya.getMarkdown()).toBe(initial);
    });

    it('keeps BL-003c collapse state attached to the moved heading even when duplicate titles exist', () => {
        const initial = [
            '## Notes',
            '',
            'First notes body.',
            '',
            '## Notes',
            '',
            'Second notes body.',
            '',
        ].join('\n');

        const muya = bootMuya(initial);
        const tocBefore = muya.getTOC();
        expect(tocBefore).toHaveLength(2);
        const firstSlug = tocBefore[0].slug;
        const firstIdx = tocBefore[0].blockIndex;
        const secondIdx = tocBefore[1].blockIndex;

        // Collapse ONLY the first `## Notes`
        expect(muya.setHeadingCollapsed(firstSlug, true)).toBe(true);
        expect(isSectionHidden(muya.editor.scrollPage!.find(1) as Parent)).toBe(true);
        expect(isSectionHidden(muya.editor.scrollPage!.find(3) as Parent)).toBe(false);

        // Move the first (collapsed) `## Notes` AFTER the second (expanded) `## Notes`
        const res = muya.moveHeadingSection(firstIdx, secondIdx, 'after');
        expect(res.moved).toBe(true);

        const collapseState = muya.getHeadingCollapseState();
        expect(collapseState).toHaveLength(2);
        // Now the first `## Notes` in document order (originally second) must be EXPANDED,
        // and the second `## Notes` in document order (originally first) must be COLLAPSED.
        expect(collapseState[0].collapsed).toBe(false);
        expect(collapseState[1].collapsed).toBe(true);

        // Verify DOM hidden classes match the moved section's body (block 3), not block 1.
        expect(isSectionHidden(muya.editor.scrollPage!.find(1) as Parent)).toBe(false);
        expect(isSectionHidden(muya.editor.scrollPage!.find(3) as Parent)).toBe(true);

        // Undo must restore collapse state to the original first `## Notes` (block 1), not swap onto block 3.
        muya.undo();
        const collapseAfterUndo = muya.getHeadingCollapseState();
        expect(collapseAfterUndo[0].collapsed).toBe(true);
        expect(collapseAfterUndo[1].collapsed).toBe(false);
        expect(isSectionHidden(muya.editor.scrollPage!.find(1) as Parent)).toBe(true);
        expect(isSectionHidden(muya.editor.scrollPage!.find(3) as Parent)).toBe(false);

        // Redo must restore collapse state back to the moved `## Notes` (block 3).
        muya.redo();
        const collapseAfterRedo = muya.getHeadingCollapseState();
        expect(collapseAfterRedo[0].collapsed).toBe(false);
        expect(collapseAfterRedo[1].collapsed).toBe(true);
        expect(isSectionHidden(muya.editor.scrollPage!.find(1) as Parent)).toBe(false);
        expect(isSectionHidden(muya.editor.scrollPage!.find(3) as Parent)).toBe(true);
    });
});
