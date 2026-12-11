// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../muya';
import { ImageResizeBar } from '../index';

vi.mock('../../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
});

describe('imageResizeBar null _reference safety', () => {
    it('does not throw when muya-transformer clears reference before pending render timer fires', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        bootedHosts.push(host);
        const muya = new Muya(host, { markdown: '![alt](https://example.com/a.png)\n' });
        muya.init();

        const bar = new ImageResizeBar(muya);
        const ref = document.createElement('span');
        host.appendChild(ref);

        muya.eventCenter.emit('muya-transformer', {
            block: null,
            reference: ref,
            imageInfo: null,
        });
        muya.eventCenter.emit('muya-transformer', {
            block: null,
            reference: null,
            imageInfo: null,
        });

        await expect(new Promise<void>((resolve) => {
            setTimeout(resolve, 30);
        })).resolves.toBeUndefined();

        bar.destroy();
    });
});
