// @vitest-environment happy-dom

import type { Muya as MuyaType } from '../../muya';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

// The emoji dataset is a lazy JSON chunk with no eager preload. The inline
// emoji renderer must trigger the load when it meets a shortcode it cannot
// validate yet, then re-render the block once the data lands — mirroring the
// inline-math/KaTeX contract. Boot a real Muya WITHOUT any explicit
// loadEmojiData() and assert the glyph-bearing render appears.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): MuyaType {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

async function waitForSelector(root: HTMLElement, selector: string, timeoutMs = 8000): Promise<Element | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const found = root.querySelector(selector);
        if (found)
            return found;
        if (Date.now() > deadline)
            return null;
        await new Promise(resolve => setTimeout(resolve, 25));
    }
}

describe('lazy emoji data — inline emoji triggers the chunk itself', () => {
    it('renders :smile: with its glyph once the dataset lands', async () => {
        const muya = bootMuya('lunch :smile: today\n');
        const emojiEl = await waitForSelector(muya.domNode, '.mu-emoji-marked-text[data-emoji]');
        expect(emojiEl).not.toBeNull();
        expect((emojiEl as HTMLElement).dataset.emoji).toBe('😄');
    }, 15_000);
});
