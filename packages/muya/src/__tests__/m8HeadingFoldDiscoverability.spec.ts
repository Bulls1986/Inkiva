// @vitest-environment happy-dom

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        bootedHosts.pop()!.remove();
    }
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(
    markdown: string,
    options: Record<string, unknown> = {},
): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, ...options } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function headingByText(muya: Muya, text: string): HTMLElement {
    const heading = Array.from(muya.domNode.querySelectorAll('h1, h2, h3, h4, h5, h6'))
        .find(node => node.textContent?.includes(text));
    if (!heading)
        throw new Error(`heading not found: ${text}`);
    return heading as HTMLElement;
}

describe('m8 (BL-003c) heading fold discoverability UI', () => {
    it('annotates heading fold toggle title and aria-label with Option A shortcut', () => {
        const muya = bootMuya('# Alpha\n\nAlpha body.\n');
        const toggle = headingByText(muya, 'Alpha').querySelector<HTMLElement>('.mu-heading-collapse-toggle')!;
        const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
        const expectedShortcut = isMac ? '⌘⌥[' : 'Ctrl+[';

        expect(toggle.getAttribute('title')).toContain(expectedShortcut);
        expect(toggle.getAttribute('aria-label')).toContain(expectedShortcut);
    });

    it('renders clickable trailing ellipsis pill only while collapsed and expands on click without mutating markdown', () => {
        const md = '# Alpha\n\nAlpha body.\n\n## Beta\n\nBeta body.\n\n### Empty\n';
        const muya = bootMuya(md);
        const initialMarkdown = muya.getMarkdown();

        const alphaHeading = headingByText(muya, 'Alpha');
        const emptyHeading = headingByText(muya, 'Empty');
        const alphaToggle = alphaHeading.querySelector<HTMLElement>('.mu-heading-collapse-toggle:not([hidden])');
        const emptyToggle = emptyHeading.querySelector<HTMLElement>('.mu-heading-collapse-toggle');

        expect(alphaToggle).not.toBeNull();
        expect(emptyToggle?.hidden).toBe(true);
        expect(alphaHeading.querySelector('.mu-heading-collapse-ellipsis:not([hidden])')).toBeNull();

        // Collapse Alpha
        alphaToggle!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        const ellipsis = alphaHeading.querySelector<HTMLButtonElement>('.mu-heading-collapse-ellipsis:not([hidden])');
        expect(ellipsis).not.toBeNull();
        expect(ellipsis?.getAttribute('contenteditable')).toBe('false');
        expect(ellipsis?.getAttribute('type')).toBe('button');
        expect(ellipsis?.textContent?.trim()).toBe('…');
        expect(muya.getMarkdown()).toBe(initialMarkdown);

        // Click ellipsis pill to expand Alpha
        ellipsis!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        expect(alphaHeading.querySelector('.mu-heading-collapse-ellipsis:not([hidden])')).toBeNull();
        expect(alphaHeading.classList.contains('mu-heading-collapsed')).toBe(false);
        expect(muya.getMarkdown()).toBe(initialMarkdown);
    });

    it('keeps auto-numbering continuous across collapsed sections without skipping or resetting', () => {
        const md = [
            '# Title',
            '',
            '## First',
            '',
            '### Child A',
            '',
            'Child A body.',
            '',
            '## Second',
            '',
            'Second body.',
        ].join('\n');
        const muya = bootMuya(md, { autoNumberingHeadings: true });

        expect(headingByText(muya, 'First').getAttribute('data-heading-number')).toBe('1. ');
        expect(headingByText(muya, 'Second').getAttribute('data-heading-number')).toBe('2. ');

        const firstToggle = headingByText(muya, 'First').querySelector<HTMLElement>('.mu-heading-collapse-toggle')!;
        firstToggle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(headingByText(muya, 'First').classList.contains('mu-heading-collapsed')).toBe(true);
        expect(headingByText(muya, 'Second').getAttribute('data-heading-number')).toBe('2. ');
    });

    it('defines 3-tier resting/hover/collapsed CSS, touch >=24x24 target, and ellipsis pill tokens in blockSyntax.css', () => {
        const cssPath = path.resolve(__dirname, '../assets/styles/blockSyntax.css');
        const css = fs.readFileSync(cssPath, 'utf8');

        expect(css).toContain('--heading-fold-resting-opacity');
        expect(css).toContain('--heading-fold-hover-opacity');
        expect(css).toContain('--heading-fold-coarse-opacity');
        expect(css).toContain('--heading-fold-collapsed-color');
        expect(css).toContain('--heading-fold-ellipsis-bg');
        expect(css).toContain('--heading-fold-ellipsis-text');
        expect(css).toMatch(/@media\s*\(hover:\s*none\)\s*,\s*\(pointer:\s*coarse\)/);
        expect(css).toMatch(/min-width:\s*24px/);
        expect(css).toMatch(/min-height:\s*24px/);
        expect(css).toContain('.mu-heading-collapse-ellipsis');
    });
});
