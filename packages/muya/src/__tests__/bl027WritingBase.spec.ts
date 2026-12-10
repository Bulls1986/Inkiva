// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string, options: Record<string, unknown> = {}): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, ...options } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function pressAltArrow(content: Content, key: 'ArrowUp' | 'ArrowDown', isComposing = false): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
        key,
        altKey: true,
        bubbles: true,
        cancelable: true,
    });
    if (isComposing) {
        Object.defineProperty(event, 'isComposing', { value: true });
    }
    content.keydownHandler(event);
    return event;
}

describe('bl-027b Alt+Up/Down single-step ot-json1 move', () => {
    it('does not trigger while IME is composing', () => {
        const muya = bootMuya('first\n\nsecond\n');
        const content = muya.editor.scrollPage!.firstContentInDescendant()!;
        muya.editor.activeContentBlock = content;
        content.setCursor(0, 2);
        content.composeHandler(new Event('compositionstart'));

        pressAltArrow(content, 'ArrowDown', true);

        expect(muya.getMarkdown()).toBe('first\n\nsecond\n');
    });

    it('moves a paragraph down and restores in a single undo step', () => {
        const muya = bootMuya('first\n\nsecond\n');
        const content = muya.editor.scrollPage!.firstContentInDescendant()!;
        muya.editor.activeContentBlock = content;
        content.setCursor(0, 2);

        pressAltArrow(content, 'ArrowDown');

        expect(muya.getMarkdown()).toBe('second\n\nfirst\n');

        muya.editor.history.undo();
        expect(muya.getMarkdown()).toBe('first\n\nsecond\n');
    });

    it('moves a list item with its nested sublist as a single unit', () => {
        const md = '- item A\n  - child A1\n- item B\n';
        const muya = bootMuya(md);
        const content = muya.editor.scrollPage!.firstContentInDescendant()!;
        muya.editor.activeContentBlock = content;
        content.setCursor(0, 1);

        pressAltArrow(content, 'ArrowDown');

        expect(muya.getMarkdown()).toBe('- item B\n- item A\n  - child A1\n');

        muya.editor.history.undo();
        expect(muya.getMarkdown()).toBe(md);
    });

    it('moves lines inside a fenced code block without escaping boundaries', () => {
        const md = '```js\nline1\nline2\n```\n';
        const muya = bootMuya(md);
        const codeContent = (muya.editor.scrollPage!.children.head as Parent).lastContentInDescendant()!;
        muya.editor.activeContentBlock = codeContent;

        // At top line, Alt+Up is a no-op and creates no undo entry
        codeContent.setCursor(0, 1);
        pressAltArrow(codeContent, 'ArrowUp');
        expect(muya.getMarkdown()).toBe(md);
        expect(muya.editor.history.canUndo()).toBe(false);

        // Move line1 down -> swaps with line2
        pressAltArrow(codeContent, 'ArrowDown');
        expect(muya.getMarkdown()).toBe('```js\nline2\nline1\n```\n');

        // Now at bottom line, Alt+Down is a no-op
        pressAltArrow(codeContent, 'ArrowDown');
        expect(muya.getMarkdown()).toBe('```js\nline2\nline1\n```\n');

        muya.editor.history.undo();
        expect(muya.getMarkdown()).toBe(md);
    });

    it('moves table data rows without crossing the header row', () => {
        const md = '| H1  | H2  |\n| --- | --- |\n| r1a | r1b |\n| r2a | r2b |\n';
        const muya = bootMuya(md);
        const initialMd = muya.getMarkdown();
        const table = muya.editor.scrollPage!.children.head as unknown as {
            firstChild: { children: { map: (fn: (r: unknown) => unknown) => unknown[] } };
        };
        const rows: unknown[] = [];
        table.firstChild.children.map(r => rows.push(r));
        const row1Cell = (rows[1] as { firstContentInDescendant: () => Content }).firstContentInDescendant();
        muya.editor.activeContentBlock = row1Cell;
        row1Cell.setCursor(0, 1);

        // Row 1 cannot cross header row (row 0)
        pressAltArrow(row1Cell, 'ArrowUp');
        expect(muya.getMarkdown()).toBe(initialMd);

        // Row 1 moves down past Row 2
        pressAltArrow(row1Cell, 'ArrowDown');
        expect(muya.getMarkdown()).toBe('| H1  | H2  |\n| --- | --- |\n| r2a | r2b |\n| r1a | r1b |\n');

        muya.editor.history.undo();
        expect(muya.getMarkdown()).toBe(initialMd);
    });
});

describe('bl-027c AST/TOC data-heading-number without CSS counter', () => {
    it('computes data-heading-number skipping H1 and preserving continuous numbering without mutating markdown', () => {
        const md = '# Title\n\n## Intro\n\n### Details\n\n## Next\n';
        const muya = bootMuya(md, { autoNumberingHeadings: true });

        const headings = Array.from(muya.domNode.querySelectorAll('.mu-atx-heading')) as HTMLElement[];
        expect(headings).toHaveLength(4);
        expect(headings[0].getAttribute('data-heading-number')).toBeNull();
        expect(headings[1].getAttribute('data-heading-number')).toBe('1. ');
        expect(headings[2].getAttribute('data-heading-number')).toBe('1.1. ');
        expect(headings[3].getAttribute('data-heading-number')).toBe('2. ');
        expect(muya.getMarkdown()).toBe(md);
    });

    it('keeps continuous heading numbering in long virtualized documents without resetting to 1.', () => {
        const sections = [
            '# Doc Title',
            ...Array.from({ length: 24 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1}`),
        ];
        const md = `${sections.join('\n\n')}\n`;
        const muya = bootMuya(md, {
            autoNumberingHeadings: true,
            virtualizeLargeDocuments: true,
        });

        // Reveal the last heading block through ScrollPage so virtualization mounts it.
        const scrollPage = muya.editor.scrollPage!;
        const lastIndex = scrollPage.children.length - 2;
        scrollPage.revealBlock(lastIndex);

        const allHeadings: HTMLElement[] = [];
        scrollPage.children.forEach((child) => {
            if (child.blockName === 'atx-heading' && child.domNode)
                allHeadings.push(child.domNode);
        });
        expect(allHeadings).toHaveLength(25);
        expect(allHeadings[0].getAttribute('data-heading-number')).toBeNull();
        expect(allHeadings[24].getAttribute('data-heading-number')).toBe('24. ');
    });
});
