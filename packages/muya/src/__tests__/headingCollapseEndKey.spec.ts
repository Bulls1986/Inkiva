// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';

// Ctrl/Cmd+End must reach the document's last *visible* content. When the
// trailing section is collapsed its body is hidden, so the tree-wide last
// content cannot hold a cursor; the caret used to fall back to the document
// start. D13.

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

const topLevelBlock = (muya: Muya, index: number): Parent => muya.editor.scrollPage!.find(index) as Parent;

const headingContent = (muya: Muya, index: number): Content => topLevelBlock(muya, index).firstContentInDescendant()!;

function headingByText(muya: Muya, text: string): HTMLElement {
    const heading = Array.from(muya.domNode.querySelectorAll('h1, h2, h3, h4, h5, h6'))
        .find(node => node.textContent?.includes(text));
    if (!heading)
        throw new Error(`heading not found: ${text}`);
    return heading as HTMLElement;
}

function toggleFor(muya: Muya, text: string): HTMLElement | null {
    return headingByText(muya, text).querySelector<HTMLElement>('.mu-heading-collapse-toggle:not([hidden])');
}

function clickToggle(muya: Muya, text: string): void {
    const toggle = toggleFor(muya, text);
    if (!toggle)
        throw new Error(`toggle not found: ${text}`);
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function pressEnd(content: Content, ctrlKey = true): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
        key: 'End',
        ctrlKey,
        bubbles: true,
        cancelable: true,
    });
    content.keydownHandler(event);
    return event;
}

function pressHome(content: Content, ctrlKey = true): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
        key: 'Home',
        ctrlKey,
        bubbles: true,
        cancelable: true,
    });
    content.keydownHandler(event);
    return event;
}

// Blocks: 0 "# Doc", 1 "## Alpha", 2 "Alpha body.", 3 "## Beta", 4 "Beta body.", 5 "## Gamma", 6 "Gamma body."
const document_ = [
    '# Doc',
    '',
    '## Alpha',
    '',
    'Alpha body.',
    '',
    '## Beta',
    '',
    'Beta body.',
    '',
    '## Gamma',
    '',
    'Gamma body.',
].join('\n');

describe('ctrl/Cmd+End with a collapsed trailing section', () => {
    it('lands on the collapsed trailing heading instead of the document start', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Gamma');

        const start = headingContent(muya, 2);
        start.setCursor(0, 0, true);
        const event = pressEnd(start);

        const trailingHeading = headingContent(muya, 5);
        expect(event.defaultPrevented).toBe(true);
        expect(muya.editor.activeContentBlock).toBe(trailingHeading);
        expect(trailingHeading.getCursor()?.start.offset).toBe(trailingHeading.text.length);
        expect(toggleFor(muya, 'Gamma')?.getAttribute('aria-expanded')).toBe('false');
    });

    it('keeps the trailing section collapsed (no implicit expand)', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Gamma');
        const stateBefore = muya.getHeadingCollapseState();

        pressEnd(headingContent(muya, 2));

        expect(muya.getHeadingCollapseState()).toEqual(stateBefore);
        expect(muya.getMarkdown().trimEnd()).toBe(document_.trimEnd());
    });

    it('resolves two consecutive collapsed trailing sections to the last heading', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Beta');
        clickToggle(muya, 'Gamma');

        pressEnd(headingContent(muya, 2));

        expect(muya.editor.activeContentBlock).toBe(headingContent(muya, 5));
        expect(toggleFor(muya, 'Beta')?.getAttribute('aria-expanded')).toBe('false');
        expect(toggleFor(muya, 'Gamma')?.getAttribute('aria-expanded')).toBe('false');
    });

    it('still reaches the last heading when the whole tail is collapsed', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Alpha');
        clickToggle(muya, 'Beta');
        clickToggle(muya, 'Gamma');

        pressEnd(headingContent(muya, 0));

        expect(muya.editor.activeContentBlock).toBe(headingContent(muya, 5));
    });

    it('keeps the real document end when nothing is collapsed', () => {
        const muya = bootMuya(document_);

        pressEnd(headingContent(muya, 2));

        expect(muya.editor.activeContentBlock).toBe(headingContent(muya, 6));
    });

    it('keeps the real document end when a middle section is collapsed', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Alpha');

        pressEnd(headingContent(muya, 2));

        expect(muya.editor.activeContentBlock).toBe(headingContent(muya, 6));
    });

    it('skips a trailing heading that an ancestor collapse covers', () => {
        const nested = [
            '# Doc',
            '',
            '## Alpha',
            '',
            'Alpha body.',
            '',
            '### Beta',
            '',
            'Beta body.',
        ].join('\n');
        const muya = bootMuya(nested);
        clickToggle(muya, 'Alpha');

        pressEnd(headingContent(muya, 0));

        const alphaHeading = headingContent(muya, 1);
        expect(muya.editor.activeContentBlock).toBe(alphaHeading);
        expect(toggleFor(muya, 'Alpha')?.getAttribute('aria-expanded')).toBe('false');
    });

    it('uses the single visible heading for both ends when one root covers the document', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Doc');
        const docHeading = headingContent(muya, 0);

        pressEnd(docHeading);
        expect(muya.editor.activeContentBlock).toBe(docHeading);
        expect(docHeading.getCursor()?.start.offset).toBe(docHeading.text.length);

        pressHome(docHeading);
        expect(muya.editor.activeContentBlock).toBe(docHeading);
        expect(docHeading.getCursor()?.start.offset).toBe(0);
        expect(toggleFor(muya, 'Doc')?.getAttribute('aria-expanded')).toBe('false');
    });

    it('keeps Ctrl/Cmd+Home at the first content and leaves collapse state untouched', () => {
        const muya = bootMuya(document_);
        clickToggle(muya, 'Gamma');
        const stateBefore = muya.getHeadingCollapseState();
        pressEnd(headingContent(muya, 2));

        const event = pressHome(muya.editor.activeContentBlock as Content);

        expect(event.defaultPrevented).toBe(true);
        expect(muya.editor.activeContentBlock).toBe(headingContent(muya, 0));
        expect(muya.getHeadingCollapseState()).toEqual(stateBefore);
    });
});
