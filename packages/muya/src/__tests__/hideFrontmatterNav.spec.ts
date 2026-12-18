// @vitest-environment happy-dom
import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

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

function createMuyaWithFrontmatter(markdown: string, hideFrontmatter = true): Muya {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const muya = new Muya(container, {
        markdown,
        hideFrontmatter,
    } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function topBlock(muya: Muya, index: number): Parent {
    return muya.editor.scrollPage!.find(index) as Parent;
}

describe('hideFrontmatter navigation & focus guard', () => {
    it('places initial focus() on first visible body block instead of hidden frontmatter', () => {
        const muya = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\n# Body Heading\n\nSecond para\n', true);
        try {
            muya.focus();
            const selection = muya.getSelection();
            expect(selection).toBeTruthy();
            expect(selection!.anchor.block.outMostBlock?.blockName).toBe('atx-heading');
            expect(selection!.anchor.block.text).toBe('# Body Heading');
            expect(selection!.anchor.offset).toBe(0);
        }
        finally {
            muya.destroy();
        }
    });

    it('keeps ArrowUp and ArrowLeft on first visible body block without entering hidden frontmatter', () => {
        const muya = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\n# Body Heading\n\nSecond para\n', true);
        try {
            const heading = topBlock(muya, 1).firstContentInDescendant()!;
            heading.setCursor(5, 5, true);

            heading.keydownHandler(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
            let selection = muya.getSelection()!;
            expect(selection.anchor.block.outMostBlock?.blockName).toBe('atx-heading');
            expect(selection.anchor.block).toBe(heading);
            expect(selection.anchor.offset).toBe(0);

            heading.keydownHandler(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
            selection = muya.getSelection()!;
            expect(selection.anchor.block).toBe(heading);
            expect(selection.anchor.offset).toBe(0);

            heading.keydownHandler(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
            selection = muya.getSelection()!;
            expect(selection.anchor.block).toBe(heading);
            expect(selection.anchor.block.outMostBlock?.blockName).not.toBe('frontmatter');
        }
        finally {
            muya.destroy();
        }
    });

    it('directs Cmd+Home / Ctrl+Home to first visible body block instead of hidden frontmatter', () => {
        const muya = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\n# Body Heading\n\nSecond para\n', true);
        try {
            const secondPara = topBlock(muya, 2).firstContentInDescendant()!;
            secondPara.setCursor(3, 3, true);

            secondPara.keydownHandler(new KeyboardEvent('keydown', {
                key: 'Home',
                metaKey: true,
                bubbles: true,
                cancelable: true,
            }));

            const selection = muya.getSelection()!;
            expect(selection.anchor.block.outMostBlock?.blockName).toBe('atx-heading');
            expect(selection.anchor.block.text).toBe('# Body Heading');
            expect(selection.anchor.offset).toBe(0);
        }
        finally {
            muya.destroy();
        }
    });

    it('prevents Backspace at start of first body block from merging into hidden frontmatter', () => {
        const muya = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\nFirst body para\n', true);
        try {
            const para = topBlock(muya, 1).firstContentInDescendant()!;
            para.setCursor(0, 0, true);

            para.keydownHandler(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));

            const selection = muya.getSelection()!;
            expect(selection.anchor.block.outMostBlock?.blockName).toBe('paragraph');
            expect(muya.getMarkdown()).toContain('title: Hello');
            expect(muya.getMarkdown()).toContain('First body para');
        }
        finally {
            muya.destroy();
        }
    });

    it('prevents Alt+ArrowUp from swapping first body block above hidden frontmatter', () => {
        const muya = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\nFirst body para\n', true);
        try {
            const para = topBlock(muya, 1).firstContentInDescendant()!;
            para.setCursor(0, 0, true);

            para.keydownHandler(new KeyboardEvent('keydown', {
                key: 'ArrowUp',
                altKey: true,
                bubbles: true,
                cancelable: true,
            }));

            expect(muya.editor.scrollPage!.find(0)?.blockName).toBe('frontmatter');
            expect(muya.editor.scrollPage!.find(1)?.blockName).toBe('paragraph');
        }
        finally {
            muya.destroy();
        }
    });

    it('moves caret out of frontmatter when setOptions({ hideFrontmatter: true }) is enabled or setCursor targets frontmatter', () => {
        const muya = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\nFirst body para\n', false);
        try {
            const fmContent = topBlock(muya, 0).lastContentInDescendant()!;
            fmContent.setCursor(2, 2, true);
            expect(muya.getSelection()!.anchor.block.outMostBlock?.blockName).toBe('frontmatter');

            muya.setOptions({ hideFrontmatter: true });
            expect(muya.getSelection()!.anchor.block.outMostBlock?.blockName).toBe('paragraph');

            muya.setCursor({
                anchor: { offset: 1 },
                focus: { offset: 1 },
                anchorPath: fmContent.path,
                focusPath: fmContent.path,
            });
            expect(muya.getSelection()!.anchor.block.outMostBlock?.blockName).toBe('paragraph');
        }
        finally {
            muya.destroy();
        }
    });

    it('leaves standalone hideFrontmatter: false and documents without frontmatter unchanged', () => {
        const standalone = createMuyaWithFrontmatter('---\ntitle: Hello\n---\n\n# Body Heading\n', false);
        const plain = createMuyaWithFrontmatter('# Just Heading\n\nBody\n', true);
        try {
            standalone.focus();
            expect(standalone.getSelection()!.anchor.block.outMostBlock?.blockName).toBe('frontmatter');

            plain.focus();
            expect(plain.getSelection()!.anchor.block.outMostBlock?.blockName).toBe('atx-heading');
            expect(plain.getSelection()!.anchor.offset).toBe(0);
        }
        finally {
            standalone.destroy();
            plain.destroy();
        }
    });
});
