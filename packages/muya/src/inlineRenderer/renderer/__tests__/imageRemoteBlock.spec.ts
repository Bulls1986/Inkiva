// @vitest-environment happy-dom

import type Format from '../../../block/base/format';
import type { ImageToken, ISyntaxRenderOptions } from '../../types';
import type Renderer from '../index';
import { describe, expect, it, vi } from 'vitest';
import HTMLPreview from '../../../block/commonMark/html/htmlPreview';
import { en, zhCN, zhTW } from '../../../locales';
import { h } from '../../../utils/snabbdom';
import image from '../image';
import loadImageAsync from '../loadImageAsync';
import referenceImage from '../referenceImage';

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

    it('blocks reference images (![alt][id]) with placeholder and emits remote-image-blocked', () => {
        const { renderer, emit } = makeRenderer(src => /^https?:\/\//i.test(src));
        (renderer as unknown as { parent: { labels: Map<string, { href: string; title: string }> } }).parent = {
            labels: new Map([
                [
                    'ref1',
                    { href: 'https://ref.example.com/pic.png', title: '' },
                ],
            ]),
        };
        (renderer as unknown as { getClassName: () => string }).getClassName = () => 'mu-image';
        (renderer as unknown as { highlight: () => unknown[] }).highlight = () => ['![ref][ref1]'];

        const block = { text: '![ref][ref1]' } as unknown as Format;
        const token = {
            type: 'reference_image',
            raw: '![ref][ref1]',
            range: { start: 0, end: 12 },
            label: 'ref1',
            backlash: { first: '', second: '' },
            alt: 'ref',
        } as unknown as Parameters<typeof referenceImage>[0]['token'];

        const vnodes = referenceImage.call(renderer, {
            h,
            block,
            token,
        } as unknown as Parameters<typeof referenceImage>[0]);

        expect(renderer.loadImageAsync).not.toHaveBeenCalled();
        const serialized = JSON.stringify(vnodes);
        expect(serialized).not.toContain('"sel":"img"');
        expect(serialized).toContain('mu-image-blocked-placeholder');
        expect(serialized).toContain('ref.example.com');
        expect(emit).toHaveBeenCalledWith('remote-image-blocked', expect.objectContaining({
            src: 'https://ref.example.com/pic.png',
            alt: 'ref',
            host: 'ref.example.com',
        }));
    });

    it('blocks <img> inside HTMLPreview blocks with placeholder and emits remote-image-blocked', () => {
        const emit = vi.fn();
        const domNode = document.createElement('div');
        const fakeMuya = {
            options: {
                disableHtml: false,
                readOnly: false,
                shouldBlockRemoteImage: (src: string) => /^https?:\/\//i.test(src),
            },
            i18n: {
                t: (k: string) => k,
            },
            eventCenter: { emit },
        };
        const preview = Object.create(HTMLPreview.prototype) as unknown as {
            muya: typeof fakeMuya;
            domNode: HTMLElement;
            _html: string;
            _detailsOpenState: Map<number, boolean>;
            update: (html?: string) => void;
        };
        preview.muya = fakeMuya;
        preview.domNode = domNode;
        preview._html = '';
        preview._detailsOpenState = new Map();

        preview.update('<p align="center"><img src="https://badges.example.com/ci.svg" alt="CI Badge"></p>');

        expect(domNode.querySelector('img')).toBeNull();
        const placeholder = domNode.querySelector('[data-testid="remote-image-placeholder"]');
        expect(placeholder).not.toBeNull();
        expect(placeholder?.getAttribute('data-blocked-remote-src')).toBe('https://badges.example.com/ci.svg');
        expect(emit).toHaveBeenCalledWith('remote-image-blocked', {
            src: 'https://badges.example.com/ci.svg',
            alt: 'CI Badge',
            host: 'badges.example.com',
        });
    });

    it('registers Remote image blocked translation in en, zh-CN, and zh-TW locales', () => {
        expect(en.resource['Remote image blocked']).toBe('Remote image blocked');
        expect(zhCN.resource['Remote image blocked']).toBe('已拦截远端图片');
        expect(zhTW.resource['Remote image blocked']).toBe('已攔截遠端圖片');
    });
});
