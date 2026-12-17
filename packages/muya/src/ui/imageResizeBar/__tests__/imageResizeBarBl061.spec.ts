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

function setupImageFixture() {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const muya = new Muya(host, { markdown: '![alt](https://example.com/a.png)\n' });
    bootedHosts.push(muya.domNode);
    muya.init();

    const bar = new ImageResizeBar(muya);

    const container = document.createElement('span');
    container.className = 'mu-image-container';
    const img = document.createElement('img');
    img.setAttribute('src', 'https://example.com/a.png');
    img.setAttribute('width', '400');
    container.appendChild(img);
    muya.domNode.appendChild(container);

    const currentLeft = 100;
    let currentWidth = 400;
    container.getBoundingClientRect = () => ({
        left: currentLeft,
        top: 80,
        right: currentLeft + currentWidth,
        bottom: 300,
        width: currentWidth,
        height: 220,
        x: currentLeft,
        y: 80,
        toJSON: () => ({}),
    });

    const originalSetAttr = img.setAttribute.bind(img);
    img.setAttribute = (name: string, value: string) => {
        originalSetAttr(name, value);
        if (name === 'width') {
            const parsed = Number.parseInt(value, 10);
            if (!Number.isNaN(parsed))
                currentWidth = parsed;
        }
    };

    const updateImage = vi.fn();
    const block = { updateImage } as unknown as Parameters<typeof muya.eventCenter.emit>[1];
    const imageInfo = {
        token: {
            type: 'image',
            raw: '![alt](https://example.com/a.png)',
            attrs: { src: 'https://example.com/a.png', alt: 'alt', title: '' },
            range: { start: 0, end: 35 },
        },
        imageId: 'img-1',
    };

    return {
        muya,
        bar,
        container,
        img,
        updateImage,
        emitShow: () => {
            muya.eventCenter.emit('muya-transformer', {
                block,
                reference: container,
                imageInfo,
            });
        },
        setContainerWidth: (w: number) => {
            currentWidth = w;
        },
    };
}

describe('bL-061 ImageResizeBar enhancements', () => {
    it('renders right pill, left bar, bottom-right corner handle, and width readout capsule, committing once on mouseup', async () => {
        const { bar, updateImage, img, emitShow } = setupImageFixture();
        try {
            emitShow();
            await new Promise(resolve => setTimeout(resolve, 25));

            const transformer = document.querySelector('.mu-transformer')!;
            expect(transformer.querySelectorAll('.bar')).toHaveLength(2);
            const rightHandle = transformer.querySelector<HTMLElement>('.bar.right')!;
            const cornerHandle = transformer.querySelector<HTMLElement>('.corner')!;
            const capsule = transformer.querySelector<HTMLElement>('.mu-image-width-capsule')!;
            expect(rightHandle).toBeTruthy();
            expect(cornerHandle).toBeTruthy();
            expect(capsule).toBeTruthy();

            // Click without drag must NOT mutate markdown (BL-018)
            rightHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500 }));
            document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 500 }));
            expect(updateImage).not.toHaveBeenCalled();

            // Drag corner handle to 480px
            cornerHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500 }));
            document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 580 }));
            expect(img.getAttribute('width')).toBe('480');
            expect(capsule.textContent).toContain('480 px');
            // Not written back to markdown while still dragging
            expect(updateImage).not.toHaveBeenCalled();

            document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 580 }));
            expect(updateImage).toHaveBeenCalledTimes(1);
            expect(updateImage).toHaveBeenCalledWith(expect.anything(), 'width', '480');
        }
        finally {
            bar.destroy();
        }
    });

    it('cancels drag on Escape and restores initial img width without calling updateImage', async () => {
        const { bar, updateImage, img, emitShow } = setupImageFixture();
        try {
            emitShow();
            await new Promise(resolve => setTimeout(resolve, 25));

            const cornerHandle = document.querySelector<HTMLElement>('.mu-transformer .corner')!;
            cornerHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500 }));
            document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 620 }));
            expect(img.getAttribute('width')).toBe('520');

            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            expect(img.getAttribute('width')).toBe('400');
            expect(updateImage).not.toHaveBeenCalled();

            // Subsequent mouseup after Esc cancel must also not commit
            document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 620 }));
            expect(updateImage).not.toHaveBeenCalled();
        }
        finally {
            bar.destroy();
        }
    });
});
