// @vitest-environment happy-dom

import type Content from '../block/base/content';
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

function selectRange(muya: Muya, start: number, end: number): Content {
    const first = muya.editor.scrollPage!.firstContentInDescendant()!;
    muya.editor.activeContentBlock = first;
    first.setCursor(start, end, true);
    return first;
}

describe('bL-080 muya.transformSelectedText() & insertSnippetText()', () => {
    it('transforms selected text in-place and restores on a single undo()', async () => {
        const muya = bootMuya('hello world from inkiva\n');
        selectRange(muya, 6, 11);

        expect(muya.transformSelectedText(text => text.toUpperCase())).toBe(true);
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('hello WORLD from inkiva\n');
        });

        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('hello world from inkiva\n');
        });
    });

    it('inserts single-line and multi-line snippets with $0 cursor placement and single-step undo', async () => {
        const muya = bootMuya('prefix ;meet suffix\n');
        selectRange(muya, 'prefix ;meet'.length, 'prefix ;meet'.length);

        const inserted = muya.insertSnippetText(
            'prefix '.length,
            'prefix ;meet'.length,
            '## Notes\n- Topic: ',
            '## Notes\n- Topic: '.length,
        );
        expect(inserted).toBe(true);

        const sel = muya.getSelection();
        expect(sel?.anchor.offset).toBe('- Topic: '.length);

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toContain('prefix ## Notes');
            expect(muya.getMarkdown()).toContain('- Topic:  suffix');
        });

        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('prefix ;meet suffix\n');
        });
    });
});
