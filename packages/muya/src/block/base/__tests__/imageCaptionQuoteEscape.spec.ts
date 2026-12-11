// @vitest-environment happy-dom

import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSrcAndTitle } from '../../../inlineRenderer/utils';
import { Muya } from '../../../muya';
import { getImageInfo } from '../../../utils/image';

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

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function firstBlock(muya: Muya): Format {
    return muya.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
}

describe('image caption double-quote escaping and round-trip idempotency', () => {
    it('parseSrcAndTitle unescapes escaped quotes inside double- and single-quoted titles', () => {
        expect(parseSrcAndTitle('./arch.png "Photo \\"A\\" & \\"B\\""')).toEqual({
            src: './arch.png',
            title: 'Photo "A" & "B"',
        });
        expect(parseSrcAndTitle('./arch.png \'Photo \\\'A\\\' & \\\'B\\\'\'')).toEqual({
            src: './arch.png',
            title: 'Photo \'A\' & \'B\'',
        });
    });

    it('format.replaceImage escapes double quotes in Markdown image title and round-trips idempotently', async () => {
        const muya = bootMuya('![old](/old.png)\n');
        const block = firstBlock(muya);
        const imageEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(imageEl).not.toBeNull();

        const imageInfo = getImageInfo(imageEl!);
        block.replaceImage(imageInfo, {
            alt: 'alt',
            src: './arch.png',
            title: 'Photo "A" & "B"',
        });

        expect(block.text).toBe('![alt](./arch.png "Photo \\"A\\" & \\"B\\"")');
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('![alt](./arch.png "Photo \\"A\\" & \\"B\\"")\n');
        });

        const reloadedEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(reloadedEl).not.toBeNull();
        const reloadedInfo = getImageInfo(reloadedEl!);
        expect(reloadedInfo.token.attrs.title).toBe('Photo "A" & "B"');

        // Re-applying the parsed title must be idempotent without double-escaping.
        block.replaceImage(reloadedInfo, {
            alt: 'alt',
            src: './arch.png',
            title: reloadedInfo.token.attrs.title ?? '',
        });
        expect(block.text).toBe('![alt](./arch.png "Photo \\"A\\" & \\"B\\"")');
    });

    it('format.replaceImage and updateImage escape double quotes as &quot; in html_tag <img> and round-trip', () => {
        const muya = bootMuya('<img src="https://example.com/a.png" alt="a" data-align="left">\n');
        const block = firstBlock(muya);
        const imageEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(imageEl).not.toBeNull();

        const imageInfo = getImageInfo(imageEl!);
        block.replaceImage(imageInfo, {
            alt: 'b',
            src: 'https://example.com/b.png',
            title: 'Photo "A" & "B"',
        });

        expect(block.text).toContain('title="Photo &quot;A&quot; & &quot;B&quot;"');
        expect(block.text).toMatch(/<img\b[^>]*\/>/);

        const reloadedEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(reloadedEl).not.toBeNull();
        const reloadedInfo = getImageInfo(reloadedEl!);
        expect(reloadedInfo.token.attrs.title).toBe('Photo "A" & "B"');

        block.updateImage(reloadedInfo, 'data-align', 'center');
        expect(block.text).toContain('title="Photo &quot;A&quot; & &quot;B&quot;"');

        const afterAlignEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(afterAlignEl).not.toBeNull();
        const afterAlignInfo = getImageInfo(afterAlignEl!);
        expect(afterAlignInfo.token.attrs.title).toBe('Photo "A" & "B"');
    });
});
