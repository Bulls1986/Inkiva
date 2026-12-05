// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import '../../block';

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

function bootMuya(markdown: string, extraOptions: Record<string, unknown> = {}) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, {
        markdown,
        ...extraOptions,
    } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

describe('page-break P1 atomic interactions and P2 height estimation (BL-001)', () => {
    it('removes preceding PageBreak atomically when Backspace is pressed at offset 0 of next paragraph (P1-1)', () => {
        const muya = bootMuya('First line\n\n<!-- pagebreak -->\n\nSecond line\n');
        const p2 = muya.editor.scrollPage!.lastContentInDescendant()!;
        p2.setCursor(0, 0, true);
        p2.backspaceHandler({
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        muya.flush();

        expect(muya.getMarkdown()).toBe('First line\n\nSecond line\n');
        const cursor = muya.editor.selection.getSelection();
        expect(cursor?.anchor.block?.text).toBe('Second line');
        expect(cursor?.anchor.offset).toBe(0);
    });

    it('splits mid-paragraph paste of <!-- pagebreak --> cleanly and inserts pastes on active PageBreak below (P1-1)', async () => {
        const muya = bootMuya('Hello world\n');
        const p = muya.editor.scrollPage!.firstContentInDescendant()!;
        p.setCursor(6, 6, true);
        await muya.editor.clipboard.pasteHandler({
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            clipboardData: {
                getData: (t: string) => (t === 'text/plain'
                    ? '<!-- pagebreak -->'
                    : ''),
                files: [],
                items: [],
            },
        } as unknown as ClipboardEvent);
        expect(muya.getMarkdown()).toBe('Hello \n\n<!-- pagebreak -->\n\nworld\n');

        // Cursor on PageBreakContent + paste inserts below PageBreak without corrupting PageBreak text.
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const pbContent = first.nextContentInContext()!;
        expect(pbContent.blockName).toBe('pagebreak.content');
        pbContent.setCursor(0, 0, true);
        await muya.editor.clipboard.pasteHandler({
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            clipboardData: {
                getData: (t: string) => (t === 'text/plain'
                    ? 'Between'
                    : ''),
                files: [],
                items: [],
            },
        } as unknown as ClipboardEvent);
        expect(muya.getMarkdown()).toBe('Hello \n\n<!-- pagebreak -->\n\nBetween\n\nworld\n');
    });

    it('removes PageBreak atomically without leaking <!-- pagebreak --> substring on same-block and cross-block cut (P1-1)', () => {
        const muya = bootMuya('Alpha tail\n\n<!-- pagebreak -->\n\nBeta head\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const pb = first.nextContentInContext()!;
        muya.editor.selection.setSelection(
            { offset: 6, block: first, path: first.path },
            { offset: 5, block: pb, path: pb.path },
        );
        muya.editor.clipboard.cutHandler();
        muya.flush();
        expect(muya.getMarkdown()).toBe('Alpha \n\nBeta head\n');

        // Start inside PageBreakContent -> middle of Beta head keeps unselected tail only
        const muya2 = bootMuya('Alpha\n\n<!-- pagebreak -->\n\nBeta tail\n');
        const pb2 = muya2.editor.scrollPage!.firstContentInDescendant()!.nextContentInContext()!;
        const beta = pb2.nextContentInContext()!;
        muya2.editor.selection.setSelection(
            { offset: 3, block: pb2, path: pb2.path },
            { offset: 5, block: beta, path: beta.path },
        );
        muya2.editor.clipboard.cutHandler();
        muya2.flush();
        expect(muya2.getMarkdown()).toBe('Alpha\n\ntail\n');

        // Same-block cut on PageBreakContent removes PageBreak atomically
        const muya3 = bootMuya('Only break\n\n<!-- pagebreak -->\n');
        const pb3 = muya3.editor.scrollPage!.lastContentInDescendant()!;
        pb3.setCursor(0, 5, true);
        muya3.editor.clipboard.cutHandler();
        muya3.flush();
        expect(muya3.getMarkdown()).toBe('Only break\n');
    });

    it('activates PageBreakContent when clicking .mu-page-break (P1-2)', () => {
        const muya = bootMuya('Above\n\n<!-- pagebreak -->\n\nBelow\n');
        const pbDom = muya.domNode.querySelector('.mu-page-break') as HTMLElement;
        expect(pbDom).toBeTruthy();

        pbDom.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        const cursor = muya.editor.selection.getSelection();
        expect(cursor?.anchor.block?.blockName).toBe('pagebreak.content');
        expect(cursor?.anchor.offset).toBe(0);
    });

    it('steps across PageBreak in one arrow press in both LTR and RTL and appends paragraph at doc end (P1-3)', () => {
        const muya = bootMuya('Above\n\n<!-- pagebreak -->\n\nBelow\n');
        const above = muya.editor.scrollPage!.firstContentInDescendant()!;
        const pb = above.nextContentInContext()!;

        pb.setCursor(10, 10, true);
        pb.arrowHandler({
            key: 'ArrowUp',
            shiftKey: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        expect(muya.editor.selection.getSelection()?.anchor.block?.text).toBe('Above');
        expect(muya.editor.selection.getSelection()?.anchor.offset).toBe(above.text.length);

        pb.setCursor(0, 0, true);
        pb.arrowHandler({
            key: 'ArrowDown',
            shiftKey: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        expect(muya.editor.selection.getSelection()?.anchor.block?.text).toBe('Below');
        expect(muya.editor.selection.getSelection()?.anchor.offset).toBe(0);

        // RTL flips ArrowLeft/ArrowRight
        muya.domNode.setAttribute('dir', 'rtl');
        pb.setCursor(0, 0, true);
        pb.arrowHandler({
            key: 'ArrowRight',
            shiftKey: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        expect(muya.editor.selection.getSelection()?.anchor.block?.text).toBe('Above');

        pb.setCursor(0, 0, true);
        pb.arrowHandler({
            key: 'ArrowLeft',
            shiftKey: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        expect(muya.editor.selection.getSelection()?.anchor.block?.text).toBe('Below');

        // Doc-end ArrowDown appends empty paragraph
        const muyaEnd = bootMuya('Head\n\n<!-- pagebreak -->\n');
        const pbEnd = muyaEnd.editor.scrollPage!.lastContentInDescendant()!;
        pbEnd.setCursor(0, 0, true);
        pbEnd.arrowHandler({
            key: 'ArrowDown',
            shiftKey: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as KeyboardEvent);
        muyaEnd.flush();
        const tailState = muyaEnd.getState();
        expect(tailState.map(s => s.name)).toEqual(['paragraph', 'page-break', 'paragraph']);
    });
});
