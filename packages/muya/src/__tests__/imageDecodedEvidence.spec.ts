// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as muyaCore from '../index';
import loadImageAsync from '../inlineRenderer/renderer/loadImageAsync';
import { Muya } from '../muya';
import * as imageUtils from '../utils/image';

const bootedHosts: HTMLElement[] = [];
const bootedMuya: Muya[] = [];

afterEach(() => {
    while (bootedMuya.length)
        bootedMuya.pop()!.destroy();
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('arch-06 muya named decoded image evidence (C-08, S-05)', () => {
    it('exports stripMuyaCacheParam from @muyajs/core and strips ?mucache= while keeping other params', () => {
        expect(typeof muyaCore.stripMuyaCacheParam).toBe('function');
        expect(muyaCore.stripMuyaCacheParam('file:///E:/docs/pic.png?mucache=mu-12')).toBe('file:///E:/docs/pic.png');
        expect(muyaCore.stripMuyaCacheParam('file:///E:/docs/pic.png?v=2&mucache=mu-12#frag')).toBe('file:///E:/docs/pic.png?v=2#frag');
        expect(muyaCore.stripMuyaCacheParam('https://example.com/a.png?token=xyz')).toBe('https://example.com/a.png?token=xyz');
    });

    it('emits IImageDecodedEvidence via eventCenter and onImageDecoded only when natural dimensions > 0, never clearing on subsequent failure', async () => {
        vi.stubGlobal('IntersectionObserver', undefined as unknown as typeof IntersectionObserver);
        const origImage = globalThis.Image;
        const mockLoadBehavior: { width: number; height: number; naturalWidth: number; naturalHeight: number; fail: boolean } = {
            width: 320,
            height: 240,
            naturalWidth: 640,
            naturalHeight: 480,
            fail: false,
        };

        class FakeImage {
            onload: (() => void) | null = null;
            onerror: ((e: unknown) => void) | null = null;
            width = 0;
            height = 0;
            naturalWidth = 0;
            naturalHeight = 0;
            private _src = '';
            set src(v: string) {
                this._src = v;
                queueMicrotask(() => {
                    if (mockLoadBehavior.fail) {
                        this.onerror?.(new Error('404'));
                        return;
                    }
                    this.width = mockLoadBehavior.width;
                    this.height = mockLoadBehavior.height;
                    this.naturalWidth = mockLoadBehavior.naturalWidth;
                    this.naturalHeight = mockLoadBehavior.naturalHeight;
                    this.onload?.();
                });
            }

            get src() {
                return this._src;
            }
        }
        vi.stubGlobal('Image', FakeImage as unknown as typeof Image);

        const host = document.createElement('div');
        document.body.appendChild(host);
        const cb = vi.fn<(ev: muyaCore.IImageDecodedEvidence) => void>();
        const muya = new Muya(host, {
            markdown: '# Test\n',
            onImageDecoded: cb,
        });
        muya.init();
        bootedHosts.push(muya.domNode);
        bootedMuya.push(muya);

        const events: unknown[] = [];
        muya.eventCenter.on('image-decoded', (ev: unknown) => events.push(ev));

        const renderer = {
            muya,
            loadImageMap: new Map(),
            urlMap: new Map(),
        };
        loadImageAsync.call(
            renderer as never,
            { isUnknownType: false, src: 'file:///E:/docs/chart.png' },
            { alt: 'chart', src: './chart.png', width: '320' },
        );

        await new Promise(resolve => setTimeout(resolve, 20));
        expect(cb).toHaveBeenCalledTimes(1);
        expect(events).toHaveLength(1);
        expect(cb.mock.calls[0][0]).toMatchObject({
            sourceUrl: 'file:///E:/docs/chart.png',
            rawSrc: './chart.png',
            naturalWidth: 640,
            naturalHeight: 480,
        });

        // Subsequent failure or 0-dimension image must not overwrite/emit invalid evidence
        mockLoadBehavior.naturalWidth = 0;
        mockLoadBehavior.naturalHeight = 0;
        mockLoadBehavior.width = 0;
        mockLoadBehavior.height = 0;
        renderer.loadImageMap.clear();
        loadImageAsync.call(
            renderer as never,
            { isUnknownType: false, src: 'file:///E:/docs/zero.svg' },
            { alt: 'zero', src: './zero.svg' },
        );
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(cb).toHaveBeenCalledTimes(1);
        void origImage;
        void imageUtils;
    });
});
