// @vitest-environment happy-dom

import type Format from '../../../block/base/format';
import type { ImageToken, ISyntaxRenderOptions } from '../../types';
import type Renderer from '../index';
import { describe, expect, it, vi } from 'vitest';
import { h } from '../../../utils/snabbdom';
import image from '../image';
import loadImageAsync from '../loadImageAsync';

function makeRenderer(shouldBlockRemoteImage?: (src: string) => boolean) {
    const emit = vi.fn();
    const renderer = {
        loadImageAsync: vi.fn(() => ({
            id: 'img-1',
            isSuccess: true,
            url: 'https://example.com/pic.png',
            width: 100,
            height: 80,
        })),
        urlMap: new Map<string, string>(),
        loadImageMap: new Map(),
        muya: {
            options: {
                showImageCaption: true,
                fallbackImageCaptionToAlt: false,
                shouldBlockRemoteImage,
            },
            i18n: {
                t: (k: string) => k,
            },
            eventCenter: { emit },
            editor: {
                selection: { image: null },
            },
        },
    } as unknown as Renderer;

    return { renderer, emit };
}

function makeToken(src: string, alt = 'diagram'): ImageToken {
    return {
        type: 'image',
        raw: `![${alt}](${src})`,
        range: { start: 0, end: 10 },
        attrs: { src, alt, title: '' },
    } as unknown as ImageToken;
}

describe('bL-057: Muya remote image blocking', () => {
    it('blocks remote http(s) images without calling loadImageAsync or rendering <img>, and renders placeholder with alt/domain', () => {
        const { renderer, emit } = makeRenderer(src => /^https?:\/\//i.test(src));
        const block = { text: '![architecture](https://cdn.example.com/arch.png)' } as unknown as Format;
        const token = makeToken('https://cdn.example.com/arch.png', 'architecture');

        const vnode = image.call(renderer, {
            h,
            block,
            token,
        } as unknown as ISyntaxRenderOptions & { token: ImageToken });

        expect(renderer.loadImageAsync).not.toHaveBeenCalled();
        const serialized = JSON.stringify(vnode);
        expect(serialized).not.toContain('"sel":"img"');
        expect(serialized).toContain('mu-image-blocked-placeholder');
        expect(serialized).toContain('https://cdn.example.com/arch.png');
        expect(serialized).toContain('architecture');
        expect(serialized).toContain('cdn.example.com');
        expect(emit).toHaveBeenCalledWith('remote-image-blocked', expect.objectContaining({
            src: 'https://cdn.example.com/arch.png',
            alt: 'architecture',
        }));
    });

    it('renders local file:// images normally even when remote images are blocked', () => {
        const { renderer } = makeRenderer(src => /^https?:\/\//i.test(src));
        (renderer.loadImageAsync as ReturnType<typeof vi.fn>).mockReturnValueOnce({
            id: 'img-local',
            isSuccess: true,
            url: 'file:///tmp/local.png?mucache=img-local',
            width: 120,
            height: 90,
        });
        const block = { text: '![local](/tmp/local.png)' } as unknown as Format;
        const token = makeToken('file:///tmp/local.png', 'local');

        const vnode = image.call(renderer, {
            h,
            block,
            token,
        } as unknown as ISyntaxRenderOptions & { token: ImageToken });

        expect(renderer.loadImageAsync).toHaveBeenCalledTimes(1);
        const serialized = JSON.stringify(vnode);
        expect(serialized).toContain('"sel":"img"');
        expect(serialized).not.toContain('mu-image-blocked-placeholder');
    });

    it('guards loadImageAsync directly when shouldBlockRemoteImage returns true', () => {
        const { renderer } = makeRenderer(src => /^https?:\/\//i.test(src));
        const result = loadImageAsync.call(
            renderer,
            { isUnknownType: false, src: 'https://tracker.example.org/pixel.png' },
            { src: 'https://tracker.example.org/pixel.png', alt: '' },
        );

        expect(result.isBlocked).toBe(true);
        expect(result.isSuccess).toBe(false);
        expect(renderer.loadImageMap.size).toBe(0);
    });
});
