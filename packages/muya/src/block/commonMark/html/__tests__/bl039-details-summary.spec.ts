// @vitest-environment jsdom
import type HTMLPreview from '../htmlPreview';
import type HTMLBlock from '../index';
import { describe, expect, it, vi } from 'vitest';
import { MUYA_DEFAULT_OPTIONS } from '../../../../config';
import { Muya } from '../../../../muya';

function mountMuya(markdown: string, options: { readOnly?: boolean } = {}) {
    window.MUYA_VERSION = 'test';
    if (typeof globalThis.ResizeObserver === 'undefined') {
        globalThis.ResizeObserver = class {
            observe() {}
            unobserve() {}
            disconnect() {}
        } as unknown as typeof ResizeObserver;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const muya = new Muya(container, {
        ...MUYA_DEFAULT_OPTIONS,
        markdown,
        readOnly: options.readOnly ?? false,
    });
    muya.init();
    return {
        muya,
        container: muya.domNode,
        destroy() {
            muya.destroy();
            muya.domNode.remove();
        },
    };
}

describe('bl-039 native <details>/<summary> WYSIWYG toggle & search auto-expand', () => {
    it('renders <details>/<summary> in preview and toggles open state on click without dirtying markdown', () => {
        const md = [
            '<details>',
            '<summary>Release Notes</summary>',
            '',
            '<p>Hidden details paragraph</p>',
            '</details>',
        ].join('\n');

        const { muya, container, destroy } = mountMuya(md);
        try {
            const onJsonChange = vi.fn();
            muya.eventCenter.on('json-change', onJsonChange);
            const beforeMd = muya.getMarkdown();

            const htmlFigure = container.querySelector('figure.mu-html-block');
            const details = container.querySelector('.mu-html-preview details') as HTMLDetailsElement | null;
            const summary = container.querySelector('.mu-html-preview summary') as HTMLElement | null;
            const editBtn = container.querySelector('.mu-html-preview .mu-html-details-edit-btn') as HTMLButtonElement | null;
            expect(details).not.toBeNull();
            expect(summary).not.toBeNull();
            expect(editBtn).not.toBeNull();
            expect(details!.open).toBe(false);

            // Click summary to expand (stays in preview, no dirty)
            summary!.click();
            expect(details!.open).toBe(true);
            expect(htmlFigure?.classList.contains('mu-active')).toBe(false);
            expect(onJsonChange).not.toHaveBeenCalled();
            expect(muya.getMarkdown()).toBe(beforeMd);

            // Click summary again to collapse
            summary!.click();
            expect(details!.open).toBe(false);
            expect(htmlFigure?.classList.contains('mu-active')).toBe(false);
            expect(onJsonChange).not.toHaveBeenCalled();
            expect(muya.getMarkdown()).toBe(beforeMd);

            // Explicit edit button enters HTML source mode
            editBtn!.click();
            expect(htmlFigure?.classList.contains('mu-active')).toBe(true);
        }
        finally {
            destroy();
        }
    });

    it('allows <summary> toggling in readOnly mode while hiding/disabling source edit entry', () => {
        const md = '<details>\n<summary>ReadOnly Summary</summary>\n<p>Body</p>\n</details>';
        const { container, destroy } = mountMuya(md, { readOnly: true });
        try {
            const details = container.querySelector('.mu-html-preview details') as HTMLDetailsElement | null;
            const summary = container.querySelector('.mu-html-preview summary') as HTMLElement | null;
            const editBtn = container.querySelector('.mu-html-preview .mu-html-details-edit-btn');
            const htmlFigure = container.querySelector('figure.mu-html-block');

            expect(details).not.toBeNull();
            expect(editBtn).toBeNull();

            summary!.click();
            expect(details!.open).toBe(true);

            // Double-click body must not enter source mode in readOnly
            const bodyP = details!.querySelector('p')!;
            bodyP.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            expect(htmlFigure?.classList.contains('mu-active')).toBe(false);
        }
        finally {
            destroy();
        }
    });

    it('sanitizes XSS payloads inside <details>/<summary> through DOMPurify', () => {
        const md = [
            '<details open>',
            '<summary onclick="alert(1)">Safe <img src="x" onerror="alert(2)"> Summary</summary>',
            '<script>window.__xss = true;</script>',
            '<a href="javascript:alert(3)">Bad Link</a>',
            '</details>',
        ].join('\n');

        const { container, destroy } = mountMuya(md);
        try {
            const preview = container.querySelector('.mu-html-preview');
            expect(preview).not.toBeNull();
            expect(preview!.querySelector('script')).toBeNull();
            const img = preview!.querySelector('img');
            expect(img?.getAttribute('onerror')).toBeNull();
            const summary = preview!.querySelector('summary');
            expect(summary?.getAttribute('onclick')).toBeNull();
            const link = preview!.querySelector('a');
            expect(link?.getAttribute('href') ?? '').not.toContain('javascript:');
            const details = preview!.querySelector('details') as HTMLDetailsElement | null;
            expect(details?.open).toBe(true);
        }
        finally {
            destroy();
        }
    });

    it('auto-expands collapsed <details> when Find-in-Page matches text inside without dirtying', () => {
        const md = [
            '<details>',
            '<summary>FAQ</summary>',
            '<p>Needle inside collapsed section</p>',
            '</details>',
        ].join('\n');

        const { muya, container, destroy } = mountMuya(md, { readOnly: true });
        try {
            const onJsonChange = vi.fn();
            muya.eventCenter.on('json-change', onJsonChange);

            const details = container.querySelector('.mu-html-preview details') as HTMLDetailsElement | null;
            expect(details).not.toBeNull();
            expect(details!.open).toBe(false);

            muya.editor.searchModule.search('Needle');
            expect(details!.open).toBe(true);
            expect(onJsonChange).not.toHaveBeenCalled();

            // Also verify HTMLPreview helper directly for non-readOnly html-block
            const htmlBlock = muya.editor.scrollPage?.firstChild as HTMLBlock;
            const preview = htmlBlock.attachments.head as HTMLPreview;
            expect(preview.domNode?.querySelector('details')?.open).toBe(true);
        }
        finally {
            destroy();
        }
    });

    it('detaches event listeners on dispose and preserves toggle without duplicate bindings across virtualization remount', () => {
        const md = '<details>\n<summary>Virtual</summary>\n<p>Content</p>\n</details>';
        const { muya, destroy } = mountMuya(md);
        try {
            const htmlBlock = muya.editor.scrollPage?.firstChild as HTMLBlock;
            const preview = htmlBlock.attachments.head as HTMLPreview;
            const summaryBefore = preview.domNode!.querySelector('summary') as HTMLElement;
            summaryBefore.click();
            expect(preview.domNode!.querySelector('details')!.open).toBe(true);

            // Dematerialize removes preview listeners from eventCenter
            htmlBlock.dematerializeDomTree();
            const remainingWhileDematerialized = muya.eventCenter.events.filter(
                e => e.target === preview.domNode,
            );
            expect(remainingWhileDematerialized).toHaveLength(0);

            // Rematerialize restores listeners (exact count, no duplicates) and preserves view state
            htmlBlock.materializeDomTree();
            const previewNode = preview.domNode!;
            const listenersAfterRemount = muya.eventCenter.events.filter(
                e => e.target === previewNode,
            );
            expect(listenersAfterRemount).toHaveLength(2);
            const detailsAfter = previewNode.querySelector('details') as HTMLDetailsElement;
            const summaryAfter = previewNode.querySelector('summary') as HTMLElement;
            expect(detailsAfter.open).toBe(true);

            summaryAfter.click();
            expect(detailsAfter.open).toBe(false);

            // Dispose cleans up all preview listeners
            preview.dispose();
            const remainingAfterDispose = muya.eventCenter.events.filter(
                e => e.target === previewNode,
            );
            expect(remainingAfterDispose).toHaveLength(0);
        }
        finally {
            destroy();
        }
    });
});
