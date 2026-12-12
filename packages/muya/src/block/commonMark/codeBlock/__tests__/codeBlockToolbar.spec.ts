// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyType } from '../../../../clipboard/types';
import { Muya } from '../../../../muya';

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    vi.useRealTimers();
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    vi.restoreAllMocks();
});

function bootMuya(markdown: string, options: Record<string, unknown> = {}): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, ...options } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

const SAMPLE_CODE_BLOCK = '```ts\nconst x = 1;\nconst y = 2;\nreturn x + y;\n```\n';

describe('code-block copy and fold toolbar', () => {
    it('shows 1.5s copied feedback on copy button click and resets', () => {
        vi.useFakeTimers();
        const muya = bootMuya(SAMPLE_CODE_BLOCK);
        const copySpy = vi.spyOn(muya.editor.clipboard, 'copy').mockImplementation(() => {});

        const copyBtn = muya.domNode.querySelector<HTMLElement>('button.mu-code-copy')!;
        expect(copyBtn.classList.contains('is-copied')).toBe(false);

        copyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(copySpy).toHaveBeenCalledWith(
            CopyType.COPY_CODE_CONTENT,
            'const x = 1;\nconst y = 2;\nreturn x + y;',
        );
        expect(copyBtn.classList.contains('is-copied')).toBe(true);
        expect(copyBtn.getAttribute('data-copied')).toBe('true');

        vi.advanceTimersByTime(1500);
        expect(copyBtn.classList.contains('is-copied')).toBe(false);
        expect(copyBtn.getAttribute('data-copied')).toBeNull();
    });

    it('collapses to a temporary summary bar without modifying markdown or emitting json-change', () => {
        const muya = bootMuya(SAMPLE_CODE_BLOCK);
        const jsonChangeSpy = vi.fn();
        muya.on('json-change', jsonChangeSpy);

        const pre = muya.domNode.querySelector<HTMLElement>('pre.mu-code-block')!;
        const foldBtn = muya.domNode.querySelector<HTMLElement>('button.mu-code-fold')!;
        expect(pre.classList.contains('mu-code-collapsed')).toBe(false);

        foldBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(pre.classList.contains('mu-code-collapsed')).toBe(true);
        expect(foldBtn.getAttribute('aria-expanded')).toBe('false');
        const summaryText = pre.querySelector<HTMLElement>('.mu-code-summary-text')!.textContent;
        expect(summaryText).toContain('ts');
        expect(summaryText).toContain('3');
        expect(jsonChangeSpy).not.toHaveBeenCalled();
        expect(muya.getMarkdown()).toBe(SAMPLE_CODE_BLOCK);
    });

    it('copies from summary bar without expanding, and expands on summary click or expand button', () => {
        const muya = bootMuya(SAMPLE_CODE_BLOCK);
        const copySpy = vi.spyOn(muya.editor.clipboard, 'copy').mockImplementation(() => {});
        const pre = muya.domNode.querySelector<HTMLElement>('pre.mu-code-block')!;
        const foldBtn = muya.domNode.querySelector<HTMLElement>('button.mu-code-fold')!;

        foldBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(pre.classList.contains('mu-code-collapsed')).toBe(true);

        const summaryCopyBtn = pre.querySelector<HTMLElement>('button.mu-code-summary-copy')!;
        summaryCopyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(copySpy).toHaveBeenCalledTimes(1);
        expect(pre.classList.contains('mu-code-collapsed')).toBe(true);

        const summaryMeta = pre.querySelector<HTMLElement>('.mu-code-summary-meta')!;
        summaryMeta.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(pre.classList.contains('mu-code-collapsed')).toBe(false);
        expect(foldBtn.getAttribute('aria-expanded')).toBe('true');

        // Collapse again and expand via button
        foldBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(pre.classList.contains('mu-code-collapsed')).toBe(true);
        pre.querySelector<HTMLElement>('button.mu-code-summary-expand')!.dispatchEvent(
            new MouseEvent('click', { bubbles: true }),
        );
        expect(pre.classList.contains('mu-code-collapsed')).toBe(false);
    });

    it('allows copy and fold/unfold in readOnly mode', () => {
        const muya = bootMuya(SAMPLE_CODE_BLOCK, { readOnly: true });
        const copySpy = vi.spyOn(muya.editor.clipboard, 'copy').mockImplementation(() => {});

        const pre = muya.domNode.querySelector<HTMLElement>('pre.mu-code-block')!;
        const foldBtn = muya.domNode.querySelector<HTMLElement>('button.mu-code-fold')!;
        const copyBtn = muya.domNode.querySelector<HTMLElement>('button.mu-code-copy')!;

        copyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(copySpy).toHaveBeenCalledTimes(1);

        foldBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(pre.classList.contains('mu-code-collapsed')).toBe(true);

        pre.querySelector<HTMLElement>('button.mu-code-summary-expand')!.dispatchEvent(
            new MouseEvent('click', { bubbles: true }),
        );
        expect(pre.classList.contains('mu-code-collapsed')).toBe(false);
    });
});
