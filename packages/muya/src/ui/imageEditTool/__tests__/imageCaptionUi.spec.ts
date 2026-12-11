// @vitest-environment happy-dom
import type { Muya as MuyaType } from '../../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageEditTool } from '..';
import { MUYA_DEFAULT_OPTIONS } from '../../../config';
import EventCenter from '../../../event';
import imageRenderer from '../../../inlineRenderer/renderer/image';
import { Muya } from '../../../muya';
import { h } from '../../../utils/snabbdom';

function createMockMuya(options: Record<string, unknown> = {}) {
    const eventCenter = new EventCenter();
    const editorDom = document.createElement('div');
    document.body.appendChild(editorDom);
    return {
        domNode: editorDom,
        eventCenter,
        options: {
            ...MUYA_DEFAULT_OPTIONS,
            ...options,
        },
        i18n: {
            t: (value: string) => value,
        },
        ui: {
            shownFloat: new Set(),
        },
        editor: {
            selection: {
                image: null,
            },
            inlineRenderer: {
                renderer: {
                    urlMap: new Map(),
                },
            },
        },
    } as unknown as MuyaType;
}

function openImageTool(
    muya: MuyaType,
    attrs: { src: string; alt: string; title: string },
) {
    const block = {
        text: `![${attrs.alt}](${attrs.src}${attrs.title
            ? ` "${attrs.title}"`
            : ''})`,
        replaceImage: vi.fn(),
    };
    const reference = document.createElement('span');
    reference.getBoundingClientRect = () => ({
        top: 0,
        left: 0,
        right: 20,
        bottom: 20,
        width: 20,
        height: 20,
        x: 0,
        y: 0,
        toJSON: () => '',
    }) as DOMRect;
    muya.domNode.appendChild(reference);
    const tool = new ImageEditTool(muya);
    muya.eventCenter.emit('muya-image-selector', {
        block,
        reference,
        imageInfo: {
            imageId: 'img-1',
            token: {
                type: 'image',
                raw: block.text,
                range: { start: 0, end: block.text.length },
                attrs,
            },
        },
    });
    return { tool, block };
}

describe('m5 (BL-028b) ImageEditTool & standalone caption UI', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('defaults showImageCaption to true and fallbackImageCaptionToAlt to false', () => {
        expect(MUYA_DEFAULT_OPTIONS.showImageCaption).toBe(true);
        expect(MUYA_DEFAULT_OPTIONS.fallbackImageCaptionToAlt).toBe(false);
    });

    it('renders 3-field vertical form and live escaped Markdown preview', () => {
        const muya = createMockMuya();
        const { tool } = openImageTool(muya, {
            src: './assets/arch.png',
            alt: 'Architecture (v0.10.0)',
            title: 'Figure 1: "Local" Pipeline',
        });

        const srcInput = tool.container!.querySelector<HTMLInputElement>('input.src');
        const altInput = tool.container!.querySelector<HTMLInputElement>('input.alt');
        const titleInput = tool.container!.querySelector<HTMLInputElement>('input.title');
        const preview = tool.container!.querySelector<HTMLElement>('.image-markdown-preview-code');

        expect(srcInput?.value).toBe('./assets/arch.png');
        expect(altInput?.value).toBe('Architecture (v0.10.0)');
        expect(titleInput?.value).toBe('Figure 1: "Local" Pipeline');
        expect(preview?.textContent).toBe(
            '![Architecture (v0.10.0)](./assets/arch.png "Figure 1: \\"Local\\" Pipeline")',
        );
    });

    it('shows default empty-title hint when fallbackImageCaptionToAlt is false and fallback banner when true', () => {
        const muyaDefault = createMockMuya({ fallbackImageCaptionToAlt: false });
        const { tool: toolDefault } = openImageTool(muyaDefault, {
            src: './a.png',
            alt: 'image-20261210 (1).png',
            title: '',
        });
        const hintDefault = toolDefault.container!.querySelector('.image-caption-hint');
        expect(hintDefault).not.toBeNull();
        expect(hintDefault?.classList.contains('is-fallback')).toBe(false);

        const muyaFallback = createMockMuya({ fallbackImageCaptionToAlt: true });
        const { tool: toolFallback } = openImageTool(muyaFallback, {
            src: './a.png',
            alt: 'image-20261210 (1).png',
            title: '',
        });
        const hintFallback = toolFallback.container!.querySelector('.image-caption-hint');
        expect(hintFallback).not.toBeNull();
        expect(hintFallback?.classList.contains('is-fallback')).toBe(true);
    });

    it('applies updated caption on Apply and discards without replaceImage on Cancel', () => {
        const muya = createMockMuya();
        const { tool, block } = openImageTool(muya, {
            src: './arch.png',
            alt: 'Arch',
            title: '',
        });

        const titleInput = tool.container!.querySelector<HTMLInputElement>('input.title')!;
        titleInput.value = 'Updated Caption';
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));

        tool.container!.querySelector<HTMLButtonElement>('button.cancel')!.click();
        expect(block.replaceImage).not.toHaveBeenCalled();

        // Re-open and apply
        const { tool: tool2, block: block2 } = openImageTool(muya, {
            src: './arch.png',
            alt: 'Arch',
            title: '',
        });
        const titleInput2 = tool2.container!.querySelector<HTMLInputElement>('input.title')!;
        titleInput2.value = 'Applied Caption';
        titleInput2.dispatchEvent(new Event('input', { bubbles: true }));
        tool2.container!.querySelector<HTMLButtonElement>('button.link')!.click();

        expect(block2.replaceImage).toHaveBeenCalledTimes(1);
        expect(block2.replaceImage).toHaveBeenCalledWith(
            expect.anything(),
            { alt: 'Arch', src: './arch.png', title: 'Applied Caption' },
        );
    });

    it('renders .mu-image-caption only for standalone block images and preserves raw alt punctuation on fallback', () => {
        const renderCtx = {
            muya: createMockMuya({ showImageCaption: true, fallbackImageCaptionToAlt: true }),
            loadImageAsync: () => ({ id: 'id1', isSuccess: true, url: './arch.png' }),
            urlMap: new Map(),
        };

        const raw = '![v0.10.0-arch (draft)!](./arch.png)';
        const standaloneVNodes = imageRenderer.call(renderCtx as never, {
            h,
            block: { text: raw } as never,
            token: {
                type: 'image',
                raw,
                range: { start: 0, end: raw.length },
                attrs: { src: './arch.png', alt: 'v0.10.0-arch (draft)!', title: '' },
            } as never,
            cursor: {
                start: { offset: 0 },
                end: { offset: 0 },
            } as never,
            selectedBlock: null as never,
            outerClass: '',
        });
        const standaloneText = JSON.stringify(standaloneVNodes);
        expect(standaloneText).toContain('mu-image-caption');
        expect(standaloneText).toContain('v0.10.0-arch (draft)!');

        // Inline image inside text must NOT render caption
        const inlineVNodes = imageRenderer.call(renderCtx as never, {
            h,
            block: { text: `See ${raw} inline` } as never,
            token: {
                type: 'image',
                raw,
                range: { start: 4, end: 4 + raw.length },
                attrs: { src: './arch.png', alt: 'v0.10.0-arch (draft)!', title: 'Should not show' },
            } as never,
            cursor: {
                start: { offset: 0 },
                end: { offset: 0 },
            } as never,
            selectedBlock: null as never,
            outerClass: '',
        });
        expect(JSON.stringify(inlineVNodes)).not.toContain('mu-image-caption');
    });

    it('renders .mu-image-caption on standalone images even when loadImageAsync returns isSuccess undefined or false', () => {
        const raw = '![Arch](./arch.png "Figure 1")';
        for (const isSuccess of [undefined, false] as const) {
            const renderCtx = {
                muya: createMockMuya({ showImageCaption: true }),
                loadImageAsync: () => ({ id: 'id1', isSuccess, url: './arch.png' }),
                urlMap: new Map(),
            };

            const standaloneVNodes = imageRenderer.call(renderCtx as never, {
                h,
                block: { text: raw } as never,
                token: {
                    type: 'image',
                    raw,
                    range: { start: 0, end: raw.length },
                    attrs: { src: './arch.png', alt: 'Arch', title: 'Figure 1' },
                } as never,
                cursor: {
                    start: { offset: 0 },
                    end: { offset: 0 },
                } as never,
                selectedBlock: null as never,
                outerClass: '',
            });
            const serialized = JSON.stringify(standaloneVNodes);
            expect(serialized).toContain('mu-image-caption');
            expect(serialized).toContain('Figure 1');

            const inlineVNodes = imageRenderer.call(renderCtx as never, {
                h,
                block: { text: `Text ${raw}` } as never,
                token: {
                    type: 'image',
                    raw,
                    range: { start: 5, end: 5 + raw.length },
                    attrs: { src: './arch.png', alt: 'Arch', title: 'Figure 1' },
                } as never,
                cursor: {
                    start: { offset: 0 },
                    end: { offset: 0 },
                } as never,
                selectedBlock: null as never,
                outerClass: '',
            });
            expect(JSON.stringify(inlineVNodes)).not.toContain('mu-image-caption');
        }
    });

    it('renders .mu-image-caption in live Muya editor and emits muya-image-selector when clicking caption', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const muya = new Muya(host, {
            markdown: '![Arch](https://example.com/a.png "Live Caption")\n',
        } as ConstructorParameters<typeof Muya>[1]);
        muya.init();

        try {
            const captionEl = muya.domNode.querySelector<HTMLElement>('.mu-standalone-image .mu-image-caption');
            expect(captionEl).not.toBeNull();
            expect(captionEl?.textContent).toBe('Live Caption');

            const selectorPayloads: Array<{ block: unknown; reference: unknown; imageInfo: { token: { attrs: { title?: string } } } }> = [];
            muya.eventCenter.on('muya-image-selector', (payload: { block: unknown; reference: unknown; imageInfo: { token: { attrs: { title?: string } } } }) => {
                selectorPayloads.push(payload);
            });

            captionEl!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

            expect(selectorPayloads).toHaveLength(1);
            expect(selectorPayloads[0].imageInfo.token.attrs.title).toBe('Live Caption');
        }
        finally {
            muya.destroy();
            host.remove();
        }
    });
});
