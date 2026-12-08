// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Table from '../../block/gfm/table';
import type { Muya } from '../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenizer } from '../../inlineRenderer/lexer';
import { Muya as MuyaClass } from '../../muya';
import { SelectionCaretType, SelectionDirection } from '../../selection/types';
import { MarkdownToState } from '../../state/markdownToState';
import StateToMarkdown from '../../state/stateToMarkdown';
import { getClipBoardHtml, getHighlightHtml } from '../../utils/marked';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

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

function bootMuya(markdown: string, overrides: Record<string, unknown> = {}): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, {
        markdown,
        confirmTableOverwrite: async () => true,
        ...overrides,
    } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function firstContent(muya: Muya): Content {
    return muya.editor.scrollPage!.firstContentInDescendant()!;
}

function firstTable(muya: Muya): Table {
    return firstContent(muya).closestBlock('table') as Table;
}

function stubCaret(muya: Muya, block: Content, offset = 0): void {
    const path = block.path;
    muya.editor.selection.getSelection = () => ({
        anchor: { offset, block, path },
        focus: { offset, block, path },
        isCollapsed: true,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,
        type: SelectionCaretType.CARET,
    });
}

function pasteEvent(text: string, html = ''): ClipboardEvent {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: {
            getData: (type: string) => {
                if (type === 'text/plain')
                    return text;
                if (type === 'text/html')
                    return html;
                return '';
            },
            files: [],
            items: [],
        },
    } as unknown as ClipboardEvent;
}

function settle(): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, 40));
}

function undoDepth(muya: Muya): number {
    // @ts-expect-error — observe established undo stack depth in tests
    return muya.editor.history._stack.undo.length;
}

function fnv1aHash(value: string): string {
    let hash = 0x811C9DC5;
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16);
}

describe('bl-023: table paste (Excel/TSV/CSV/HTML) & $| fidelity', () => {
    it('auto-creates a canonical GFM table on empty paragraph paste of TSV (including Excel quoted multi-line cells) and supports 1-step undo', async () => {
        const muya = bootMuya('');
        const initialMarkdown = muya.getMarkdown();
        const depthBefore = undoDepth(muya);

        const para = firstContent(muya);
        stubCaret(muya, para, 0);

        const tsv = '"Line1\nLine2"\t"Said ""Hi"""\r\nAlpha\tBeta\r\n';
        await muya.editor.clipboard.pasteHandler(pasteEvent(tsv), tsv, '');
        await settle();

        const table = firstTable(muya);
        expect(table).toBeTruthy();
        expect(table.rowCount).toBe(2);
        expect(table.columnCount).toBe(2);
        expect(table.getState().children.map(r => r.children.map(c => c.text))).toEqual([
            ['Line1<br>Line2', 'Said "Hi"'],
            ['Alpha', 'Beta'],
        ]);
        expect(undoDepth(muya)).toBe(depthBefore + 1);

        muya.undo();
        await settle();
        expect(muya.getMarkdown()).toBe(initialMarkdown);
    });

    it('fills and expands existing table from Excel quoted multi-line TSV and restores in 1-step undo', async () => {
        const muya = bootMuya('| H1 | H2 |\n| --- | --- |\n| r1c1 | r1c2 |\n');
        const before = muya.getMarkdown();
        const depthBefore = undoDepth(muya);

        const table = firstTable(muya);
        const anchorCell = table.cellAt(1, 0)!.firstContentInDescendant()!;
        stubCaret(muya, anchorCell, 0);

        const excelTsv = '"Multi\nLine"\tExpandedCol\tThirdCol\r\nRow2A\tRow2B\tRow2C\r\n';
        const excelHtml = '<table><tr><td>Multi<br>Line</td><td>ExpandedCol</td><td>ThirdCol</td></tr><tr><td>Row2A</td><td>Row2B</td><td>Row2C</td></tr></table>';
        await muya.editor.clipboard.pasteHandler(
            pasteEvent(excelTsv, excelHtml),
            excelTsv,
            excelHtml,
        );
        await settle();

        const updated = firstTable(muya);
        expect(updated.rowCount).toBe(3);
        expect(updated.columnCount).toBe(3);
        expect(updated.getState().children[1].children.map(c => c.text)).toEqual([
            'Multi<br>Line',
            'ExpandedCol',
            'ThirdCol',
        ]);
        expect(updated.getState().children[2].children.map(c => c.text)).toEqual([
            'Row2A',
            'Row2B',
            'Row2C',
        ]);
        expect(undoDepth(muya)).toBe(depthBefore + 1);

        muya.undo();
        await settle();
        expect(muya.getMarkdown()).toBe(before);
    });

    it('fills and expands existing table when clipboard only supplies standalone HTML <table>', async () => {
        const muya = bootMuya('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
        const table = firstTable(muya);
        const anchorCell = table.cellAt(1, 1)!.firstContentInDescendant()!;
        stubCaret(muya, anchorCell, 0);

        const html = '<table><tr><td><p>P1</p><p>P2</p></td><td>$x|y$</td></tr><tr><td>c|d</td><td>Z</td></tr></table>';
        await muya.editor.clipboard.pasteHandler(pasteEvent('', html), '', html);
        await settle();

        const updated = firstTable(muya);
        expect(updated.rowCount).toBe(3);
        expect(updated.columnCount).toBe(3);
        expect(updated.getState().children[1].children.map(c => c.text)).toEqual(['1', 'P1<br>P2', '$x|y$']);
        expect(updated.getState().children[2].children.map(c => c.text)).toEqual(['', 'c|d', 'Z']);
    });

    it('auto-creates a GFM table for strict CSV on empty paragraph (>=2 rows, equal >=2 cols, no block prefix) with 1-step undo', async () => {
        const muya = bootMuya('');
        const initial = muya.getMarkdown();
        const depthBefore = undoDepth(muya);
        const para = firstContent(muya);
        stubCaret(muya, para, 0);

        const csv = 'Name,Expr,Notes\nAlice,"$x|y$","Hello, world"\nBob,a|b,ok';
        await muya.editor.clipboard.pasteHandler(pasteEvent(csv), csv, '');
        await settle();

        const table = firstTable(muya);
        expect(table).toBeTruthy();
        expect(table.rowCount).toBe(3);
        expect(table.columnCount).toBe(3);
        expect(table.getState().children.map(r => r.children.map(c => c.text))).toEqual([
            ['Name', 'Expr', 'Notes'],
            ['Alice', '$x|y$', 'Hello, world'],
            ['Bob', 'a|b', 'ok'],
        ]);
        expect(undoDepth(muya)).toBe(depthBefore + 1);

        muya.undo();
        await settle();
        expect(muya.getMarkdown()).toBe(initial);
    });

    it('does NOT auto-convert prose, headings, quotes, lists, unequal-column text, or non-empty paragraphs with commas to tables', async () => {
        const counterexamples = [
            { doc: '', clip: 'Hello, world.' },
            { doc: '', clip: 'Hello, world.\nThis line has no comma.' },
            { doc: '', clip: '1,2,3\n4,5' },
            { doc: '', clip: '- item one, alpha\n- item two, beta' },
            { doc: '', clip: '> quote one, a\n> quote two, b' },
            { doc: '', clip: '# heading, part\nsubtitle, part' },
            { doc: 'prefix ', clip: 'A,B\n1,2' },
        ];

        for (const { doc, clip } of counterexamples) {
            const muya = bootMuya(doc);
            const block = firstContent(muya);
            stubCaret(muya, block, block.text.length);
            await muya.editor.clipboard.pasteHandler(pasteEvent(clip), clip, '');
            await settle();

            expect(muya.getState().some(s => s.name === 'table')).toBe(false);
        }
    });

    it('masks $...$ before splitting on | across lexer, clipboard HTML, static export HTML, and 3x4 round-trip serialization', async () => {
        // 1. Raw GFM with unescaped pipe inside $x|y$ must not split or truncate column
        const rawGfmWithUnescapedMathPipe = [
            '| Metric | Formula | Condition | Note |',
            '| --- | --- | --- | --- |',
            '| R1 | $x|y$ | a\\|b | ok |',
            '| R2 | $P(A|B) = \\frac{P(A \\cap B)}{P(B)}$ | plain \\| pipe | line |',
            '',
        ].join('\n');

        const parsed = new MarkdownToState().generate(rawGfmWithUnescapedMathPipe);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].name).toBe('table');
        if (parsed[0].name !== 'table')
            throw new Error('Expected table');

        expect(parsed[0].children.map(r => r.children.map(c => c.text))).toEqual([
            [
                'Metric',
                'Formula',
                'Condition',
                'Note',
            ],
            ['R1', '$x|y$', 'a|b', 'ok'],
            [
                'R2',
                '$P(A|B) = \\frac{P(A \\cap B)}{P(B)}$',
                'plain | pipe',
                'line',
            ],
        ]);

        // 2. Inline math token & KaTeX export HTML preserve unescaped `x|y`
        const inlineTokens = tokenizer('$x|y$');
        expect(inlineTokens.find(t => t.type === 'inline_math')).toMatchObject({
            type: 'inline_math',
            content: 'x|y',
        });

        const clipHtml = getClipBoardHtml(rawGfmWithUnescapedMathPipe, { math: true });
        expect(clipHtml).toContain('<td>$x|y$</td>');
        expect(clipHtml).toContain('<td>a|b</td>');

        const exportHtml = getHighlightHtml(rawGfmWithUnescapedMathPipe, { math: true });
        expect(exportHtml).toContain('class="katex"');
        expect(exportHtml).toContain('<td>');
        expect(exportHtml).not.toContain('<td>$x</td>');

        // 3. 3x4 matrix round-trip + bidirectional copy/paste hash parity
        const muya = bootMuya('');
        const para = firstContent(muya);
        stubCaret(muya, para, 0);

        const tsv3x4 = [
            'Col1\tCol2\tCol3\tCol4',
            '$x|y$\ta|b\tc1\td1',
            '$||v|| = |a|b|$\tleft|right\t"multi\nline"\t**bold**',
        ].join('\n');

        await muya.editor.clipboard.pasteHandler(pasteEvent(tsv3x4), tsv3x4, '');
        await settle();

        const serialized1 = new StateToMarkdown().generate(muya.getState());
        const roundTrippedState = new MarkdownToState().generate(serialized1);
        const serialized2 = new StateToMarkdown().generate(roundTrippedState);
        expect(fnv1aHash(serialized2)).toBe(fnv1aHash(serialized1));

        // Bidirectional Copy -> Paste into second editor preserves cells
        const sourceTable = firstTable(muya);
        const topLeftDom = sourceTable.cellAt(0, 0)!.firstContentInDescendant()!.domNode!;
        const bottomRightDom = sourceTable
            .cellAt(sourceTable.rowCount - 1, sourceTable.columnCount - 1)!
            .firstContentInDescendant()!
            .domNode!;
        for (const [dom, type] of [
            [topLeftDom, 'mousedown'],
            [bottomRightDom, 'mousemove'],
            [bottomRightDom, 'mouseup'],
        ] as const) {
            const mouseEvent = new MouseEvent(type, { bubbles: true, button: 0 });
            if (!('x' in mouseEvent))
                Object.defineProperty(mouseEvent, 'x', { value: 0, configurable: true });
            dom.dispatchEvent(mouseEvent);
        }

        const copied = muya.editor.clipboard.getClipboardData();
        expect(serialized1).toContain('$x\\|y$');

        const targetMuya = bootMuya('');
        const targetPara = firstContent(targetMuya);
        stubCaret(targetMuya, targetPara, 0);
        await targetMuya.editor.clipboard.pasteHandler(
            pasteEvent(copied.text, copied.html),
            copied.text,
            copied.html,
        );
        await settle();

        const sourceCells = firstTable(muya).getState().children.map(r => r.children.map(c => c.text));
        const pastedCells = firstTable(targetMuya).getState().children.map(r => r.children.map(c => c.text));
        expect(pastedCells).toEqual(sourceCells);
    });
});
