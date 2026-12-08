import type { ITableState } from '../state/types';
import HtmlToMarkdown from '../state/htmlToMarkdown';
import { isStandaloneTableHtml, normalizePastedHTML } from '../utils/paste';

export type TsvParseResult
    = | { kind: 'not-tsv' }
        | { kind: 'malformed' }
        | { kind: 'rectangular'; rows: string[][] };

interface IDelimitedParseOutput {
    rows: string[][];
    hasUnclosedQuote: boolean;
    hasDelimiterOutsideQuotes: boolean;
}

const MARKDOWN_BLOCK_PREFIX_REG
    = /^\s{0,3}(?:#{1,6}(?:\s|$)|>|(?:[*+-]|\d{1,9}[.)])\s|```|~~~|\$\$|\||(?:---|\*\*\*|___)[ \t]*$|={3,}[ \t]*$|\[[^\]]+\]:)/;

/**
 * Shared RFC-4180 style tabular parser parameterized by field delimiter (`\t` or `,`).
 * Supports quoted multi-line cells (`"a\nb"`) and doubled-quote unescaping (`""` -> `"`).
 */
function parseDelimitedRows(text: string, delimiter: '\t' | ','): IDelimitedParseOutput {
    const normalized = text.replace(/\r\n?/g, '\n');
    const trimmedTrailingNewline = normalized.endsWith('\n')
        ? normalized.slice(0, -1)
        : normalized;

    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentCell = '';
    let inQuotes = false;
    let atFieldStart = true;
    let hasDelimiterOutsideQuotes = false;

    for (let i = 0; i < trimmedTrailingNewline.length; i++) {
        const ch = trimmedTrailingNewline[i];

        if (inQuotes) {
            if (ch === '"') {
                if (trimmedTrailingNewline[i + 1] === '"') {
                    currentCell += '"';
                    i++;
                }
                else {
                    inQuotes = false;
                }
            }
            else {
                currentCell += ch;
            }
            continue;
        }

        if (atFieldStart && ch === '"') {
            inQuotes = true;
            atFieldStart = false;
            continue;
        }

        if (ch === delimiter) {
            hasDelimiterOutsideQuotes = true;
            currentRow.push(currentCell);
            currentCell = '';
            atFieldStart = true;
            continue;
        }

        if (ch === '\n') {
            currentRow.push(currentCell);
            rows.push(currentRow);
            currentRow = [];
            currentCell = '';
            atFieldStart = true;
            continue;
        }

        currentCell += ch;
        atFieldStart = false;
    }

    currentRow.push(currentCell);
    rows.push(currentRow);

    return {
        rows,
        hasUnclosedQuote: inQuotes,
        hasDelimiterOutsideQuotes,
    };
}

export function normalizeTableCellText(cell: string): string {
    return cell.replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
}

export function parseRectangularTsv(text: string): TsvParseResult {
    if (!text.includes('\t'))
        return { kind: 'not-tsv' };

    const parsed = parseDelimitedRows(text, '\t');
    if (parsed.hasUnclosedQuote)
        return { kind: 'malformed' };

    const width = parsed.rows[0]?.length ?? 0;
    if (width < 2 || parsed.rows.some(row => row.length !== width))
        return { kind: 'malformed' };

    return {
        kind: 'rectangular',
        rows: parsed.rows.map(row => row.map(normalizeTableCellText)),
    };
}

export function parseStrictCsvTable(text: string): string[][] | null {
    if (!text || text.includes('\t') || !text.includes(','))
        return null;

    const normalized = text.replace(/\r\n?/g, '\n');
    const withoutTrailingNewline = normalized.endsWith('\n')
        ? normalized.slice(0, -1)
        : normalized;
    const rawLines = withoutTrailingNewline.split('\n');
    if (rawLines.some(line => MARKDOWN_BLOCK_PREFIX_REG.test(line)))
        return null;

    const parsed = parseDelimitedRows(text, ',');
    if (parsed.hasUnclosedQuote || !parsed.hasDelimiterOutsideQuotes)
        return null;

    const { rows } = parsed;
    if (rows.length < 2)
        return null;

    const width = rows[0]?.length ?? 0;
    if (width < 2 || rows.some(row => row.length !== width))
        return null;

    return rows.map(row => row.map(cell => normalizeTableCellText(cell)));
}

export function buildTableStateFromMatrix(rows: string[][]): ITableState {
    return {
        name: 'table',
        children: rows.map(row => ({
            name: 'table.row',
            children: row.map(cellText => ({
                name: 'table.cell',
                meta: { align: 'none' },
                text: normalizeTableCellText(cellText),
            })),
        })),
    };
}

export async function extractHtmlTableRows(
    rawHtml: string,
    plainText: string,
    bulletListMarker?: string,
): Promise<string[][] | null> {
    const candidateHtml = rawHtml.trim().length > 0
        ? rawHtml
        : (isStandaloneTableHtml(plainText)
                ? plainText
                : '');
    if (!candidateHtml || typeof document === 'undefined')
        return null;

    const normalizedHtml = await normalizePastedHTML(candidateHtml);
    const container = document.createElement('div');
    container.innerHTML = normalizedHtml;
    const tables = Array.from(container.querySelectorAll('table'));
    if (tables.length !== 1 || container.children.length !== 1 || container.children[0] !== tables[0])
        return null;

    const htmlToMarkdown = new HtmlToMarkdown(
        bulletListMarker
            ? { bulletListMarker }
            : undefined,
    );
    const rows: string[][] = [];
    for (const tr of Array.from(tables[0].rows)) {
        const rowCells: string[] = [];
        for (const cell of Array.from(tr.cells)) {
            const cellMarkdown = htmlToMarkdown.generate(cell.innerHTML).trim();
            // HtmlToMarkdown inside a standalone cell keeps backslash-escaped
            // pipes (`\|`) only when turndown's GFM table rule runs on <td>;
            // unescape any stray `\|` only if introduced inside a cell, while
            // normalizeTableCellText folds remaining newlines into `<br>`.
            rowCells.push(normalizeTableCellText(cellMarkdown));
        }
        if (rowCells.length > 0)
            rows.push(rowCells);
    }

    if (rows.length === 0)
        return null;

    const width = Math.max(...rows.map(row => row.length));
    if (width === 0)
        return null;

    return rows.map((row) => {
        if (row.length === width)
            return row;
        return [
            ...row,
            ...Array.from<string>({ length: width - row.length }).fill(''),
        ];
    });
}
