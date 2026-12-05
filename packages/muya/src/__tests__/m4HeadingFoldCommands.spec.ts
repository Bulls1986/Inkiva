// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';

interface IM4FoldApi {
    collapseAllHeadings: () => boolean;
    expandAllHeadings: () => boolean;
    toggleCurrentHeadingCollapse: () => boolean;
}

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
        bootedHosts.pop()!.remove();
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

function foldApi(muya: Muya): IM4FoldApi {
    return muya as unknown as IM4FoldApi;
}

const sampleMarkdown = [
    '# Alpha',
    '',
    'Alpha body',
    '',
    '## Nested',
    '',
    'Nested body',
    '',
    '# Beta',
    '',
    'Beta body',
].join('\n');

describe('m4 BL-003a heading fold/unfold commands', () => {
    it('collapses all collapsible sections and expands all collapsed sections without mutating Markdown', () => {
        const muya = bootMuya(sampleMarkdown);
        const beforeMarkdown = muya.getMarkdown();

        expect(foldApi(muya).collapseAllHeadings()).toBe(true);
        const collapsedState = muya.getHeadingCollapseState();
        expect(collapsedState.filter(entry => entry.collapsible).every(entry => entry.collapsed)).toBe(true);
        expect(muya.getMarkdown()).toBe(beforeMarkdown);

        expect(foldApi(muya).expandAllHeadings()).toBe(true);
        const expandedState = muya.getHeadingCollapseState();
        expect(expandedState.every(entry => !entry.collapsed)).toBe(true);
        expect(muya.getMarkdown()).toBe(beforeMarkdown);
    });

    it('returns false on fold commands when a document has no foldable heading sections', () => {
        const muya = bootMuya('Plain paragraph only');
        expect(foldApi(muya).collapseAllHeadings()).toBe(false);
        expect(foldApi(muya).expandAllHeadings()).toBe(false);
    });

    it('toggles the enclosing or current heading section based on caret position', () => {
        const muya = bootMuya(sampleMarkdown);
        const bodyBlock = muya.editor.scrollPage!.find(3) as Parent;
        const bodyContent = bodyBlock.firstContentInDescendant() as Content;
        bodyContent.setCursor(0, 0, true);
        muya.editor.activeContentBlock = bodyContent;

        expect(foldApi(muya).toggleCurrentHeadingCollapse()).toBe(true);
        const stateAfterFold = muya.getHeadingCollapseState();
        expect(stateAfterFold.find(entry => entry.key === 'nested')?.collapsed).toBe(true);
        expect(stateAfterFold.find(entry => entry.key === 'alpha')?.collapsed).toBe(false);

        // Moving caret out of hidden body into '## Nested' lets second toggle unfold it.
        expect(foldApi(muya).toggleCurrentHeadingCollapse()).toBe(true);
        const stateAfterUnfold = muya.getHeadingCollapseState();
        expect(stateAfterUnfold.find(entry => entry.key === 'nested')?.collapsed).toBe(false);
    });
});
