// @vitest-environment happy-dom

import type { Muya as MuyaType } from '../../../../muya';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../../../muya';

// KaTeX is a lazy chunk and no eager preload starts it anymore. The math
// consumers (block math preview and inline math renders) must trigger the
// load themselves — otherwise math stays a raw-source placeholder forever.
// Boot a real Muya WITHOUT any explicit loadKatex() and assert the rendered
// KaTeX output appears within a bounded wait.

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

describe('lazy KaTeX — math consumers trigger the chunk themselves', () => {
    it('block math renders KaTeX output without any explicit preload', async () => {
        const muya = bootMuya('$$\nx^2\n$$\n');
        const katexEl = await waitForSelector(muya.domNode, '.mu-math-preview .katex');
        expect(katexEl).not.toBeNull();
    }, 15_000);

    it('inline math renders KaTeX output without any explicit preload', async () => {
        const muya = bootMuya('hello $x^2$ world\n');
        const katexEl = await waitForSelector(muya.domNode, '.mu-math .mu-math-render .katex');
        expect(katexEl).not.toBeNull();
    }, 15_000);
});
