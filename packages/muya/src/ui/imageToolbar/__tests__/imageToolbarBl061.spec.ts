// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../muya';
import { ImageToolBar } from '../index';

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

function createHarness(markdown = '![alt](https://example.com/a.png)\n') {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown });
    bootedHosts.push(muya.domNode);
    muya.init();
    const toolbar = new ImageToolBar(muya);
    return { muya, toolbar };
}

describe('bL-061 ImageToolBar contextual actions and BL-018 width reset', () => {
    it('shows Download to Local for remote images, Convert to Base64 for local images, Extract for data URLs, and Reset Width when resized', () => {
        const { muya, toolbar } = createHarness();
        try {
            const internal = toolbar as unknown as {
                _imageInfo: { token: { attrs: Record<string, string> }; imageId: string };
                _block: unknown;
                _render: () => void;
            };

            const actions: unknown[] = [];
            muya.eventCenter.on('image-asset-action', payload => actions.push(payload));

            // 1) Remote image with width
            internal._imageInfo = {
                token: {
                    attrs: { src: 'https://cdn.example.com/pic.png', width: '440' },
                },
                imageId: 'img-remote',
            };
            internal._render();
            expect(toolbar.floatBox!.querySelector('li.item.localize')).toBeTruthy();
            expect(toolbar.floatBox!.querySelector('li.item.reset-width')).toBeTruthy();
            expect(toolbar.floatBox!.querySelector('li.item.to-base64')).toBeNull();
            expect(toolbar.floatBox!.querySelector('li.item.extract-local')).toBeNull();

            toolbar.floatBox!.querySelector<HTMLElement>('li.item.localize')!.click();
            expect(actions).toHaveLength(1);
            expect((actions[0] as { action: string }).action).toBe('localize');

            // 2) Local image without width
            internal._imageInfo = {
                token: {
                    attrs: { src: 'assets/local.png' },
                },
                imageId: 'img-local',
            };
            internal._render();
            expect(toolbar.floatBox!.querySelector('li.item.to-base64')).toBeTruthy();
            expect(toolbar.floatBox!.querySelector('li.item.localize')).toBeNull();
            expect(toolbar.floatBox!.querySelector('li.item.reset-width')).toBeNull();

            // 3) Base64 image
            internal._imageInfo = {
                token: {
                    attrs: { src: 'data:image/png;base64,AAAA' },
                },
                imageId: 'img-b64',
            };
            internal._render();
            expect(toolbar.floatBox!.querySelector('li.item.extract-local')).toBeTruthy();
            expect(toolbar.floatBox!.querySelector('li.item.to-base64')).toBeNull();
        }
        finally {
            toolbar.destroy();
            muya.destroy();
        }
    });

    it('resetImageWidth reverts a width-only <img> back to standard Markdown ![alt](src) preserving BL-018', () => {
        const md = '<img src="assets/shot.png" alt="demo" width="440">\n';
        const { muya } = createHarness(md);
        try {
            const para = muya.editor.scrollPage!.firstContentInDescendant()!;
            const block = para as unknown as {
                text: string;
                resetImageWidth: (info: unknown) => void;
            };
            expect(block.text).toBe('<img src="assets/shot.png" alt="demo" width="440">');
            block.resetImageWidth({
                imageId: 'img-1',
                token: {
                    type: 'html_tag',
                    raw: '<img src="assets/shot.png" alt="demo" width="440">',
                    attrs: { src: 'assets/shot.png', alt: 'demo', width: '440' },
                    range: { start: 0, end: 50 },
                },
            });
            expect(block.text).toBe('![demo](assets/shot.png)');
        }
        finally {
            muya.destroy();
        }
    });
});
