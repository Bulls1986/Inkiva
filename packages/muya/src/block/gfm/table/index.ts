import type { Muya } from '../../../muya';
import type { ITableRowState, ITableState } from '../../../state/types';
import type { Nullable } from '../../../types';
import type Content from '../../base/content';
import type TableCellContent from '../../content/tableCell';
import type { TBlockPath } from '../../types';
import type TableBodyCell from './cell';
import type TableRow from './row';
import type TableInner from './table';
import diff from 'fast-diff';
import { diffToTextOp } from '../../../utils';
import logger from '../../../utils/logger';
import { LinkedList } from '../../base/linkedList/linkedList';
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';

const debug = logger('table:');

const NUMERIC_CELL_RE = /^[+-]?(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)$/;

export function compareTableCellValues(
    aText: string,
    bText: string,
    direction: 'asc' | 'desc' = 'asc',
): number {
    const aTrim = aText.trim();
    const bTrim = bText.trim();
    const aEmpty = aTrim.length === 0;
    const bEmpty = bTrim.length === 0;

    if (aEmpty && bEmpty)
        return 0;
    if (aEmpty)
        return 1;
    if (bEmpty)
        return -1;

    let cmp: number;
    if (NUMERIC_CELL_RE.test(aTrim) && NUMERIC_CELL_RE.test(bTrim)) {
        const numA = Number(aTrim.replace(/,/g, ''));
        const numB = Number(bTrim.replace(/,/g, ''));
        cmp = numA - numB;
    }
    else {
        cmp = aTrim.localeCompare(bTrim, undefined, { numeric: true, sensitivity: 'base' });
    }

    return direction === 'desc'
        ? -cmp
        : cmp;
}

class Table extends Parent {
    override children: LinkedList<TableInner> = new LinkedList();

    static override blockName = 'table';

    static create(muya: Muya, state: ITableState) {
        const table = new Table(muya);

        table.append(ScrollPage.loadBlock('table.inner').create(muya, state));

        return table;
    }

    // static createWithRowAndColumn(muya, row, column) {
    //   // TODO
    // }

    static createWithHeader(muya: Muya, header: string[]) {
        const state: ITableState = {
            name: 'table',
            children: [
                {
                    name: 'table.row',
                    children: header.map(c => ({
                        name: 'table.cell',
                        meta: { align: 'none' },
                        text: c,
                    })),
                },
                {
                    name: 'table.row',
                    children: header.map(() => ({
                        name: 'table.cell',
                        meta: { align: 'none' },
                        text: '',
                    })),
                },
            ],
        };

        return this.create(muya, state);
    }

    private _sortDirections = new Map<number, 'asc' | 'desc'>();
    private _hoveredSortColumn: number | null = null;

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    get rowCount() {
        return (this.firstChild as TableInner).length();
    }

    get columnCount() {
        return ((this.firstChild as TableInner).firstChild as TableRow).length();
    }

    constructor(muya: Muya) {
        super(muya);
        this.tagName = 'figure';

        this.classList = ['mu-table'];
        this.createDomNode();
        this._listenDomEvent();
    }

    isEmpty() {
        const state = this.getState();

        return state.children.every(row =>
            row.children.every(cell => cell.text === ''),
        );
    }

    private _listenDomEvent() {
        const { domNode } = this;

        // Fix: prevent cursor present at the end of table.
        const mousedownHandler = (event: Event) => {
            if (event.target === domNode) {
                event.preventDefault();
                const cursorBlock = this.lastContentInDescendant()!;
                const offset = cursorBlock.text.length;
                cursorBlock.setCursor(offset, offset, true);
            }
        };

        const controller = new AbortController();
        const { signal } = controller;
        this.registerDisposable(() => controller.abort());

        domNode!.addEventListener('mousedown', mousedownHandler, { signal });

        const sortBtn = document.createElement('button');
        sortBtn.type = 'button';
        sortBtn.className = 'mu-table-sort-btn';
        sortBtn.setAttribute('contenteditable', 'false');
        sortBtn.setAttribute('aria-label', 'Sort column');
        sortBtn.setAttribute('data-testid', 'table-column-sort');
        sortBtn.textContent = '⇅';
        sortBtn.style.display = 'none';
        domNode!.appendChild(sortBtn);

        sortBtn.addEventListener(
            'mousedown',
            (event: Event) => {
                event.preventDefault();
                event.stopPropagation();
                if (this._hoveredSortColumn !== null) {
                    const cursor = this.toggleColumnSort(this._hoveredSortColumn, 0);
                    cursor?.setCursor(0, 0, true);
                }
            },
            { signal },
        );

        domNode!.addEventListener(
            'mousemove',
            (event: Event) => {
                if (this.muya.options?.readOnly || this.rowCount <= 2) {
                    sortBtn.style.display = 'none';
                    return;
                }
                const target = event.target as HTMLElement | null;
                const cellEl = target?.closest?.('tr:first-child td, tr:first-child th') as HTMLElement | null;
                if (!cellEl || !domNode) {
                    if (target !== sortBtn) {
                        sortBtn.style.display = 'none';
                    }
                    return;
                }
                const rowEl = cellEl.parentElement;
                if (!rowEl)
                    return;
                const colIndex = Array.prototype.indexOf.call(rowEl.children, cellEl);
                if (colIndex < 0)
                    return;
                this._hoveredSortColumn = colIndex;
                const nextDir = this._sortDirections.get(colIndex) === 'asc'
                    ? 'desc'
                    : 'asc';
                sortBtn.textContent = nextDir === 'asc'
                    ? '↑'
                    : '↓';
                sortBtn.title = nextDir === 'asc'
                    ? 'Sort Ascending'
                    : 'Sort Descending';
                sortBtn.style.display = 'inline-flex';
                const domRect = domNode.getBoundingClientRect();
                const cellRect = cellEl.getBoundingClientRect();
                const cellLeft = cellRect.left - domRect.left + domNode.scrollLeft;
                const cellTop = cellRect.top - domRect.top + domNode.scrollTop;
                sortBtn.style.left = `${cellLeft + cellRect.width - 22}px`;
                sortBtn.style.top = `${cellTop + (cellRect.height - 18) / 2}px`;
            },
            { signal },
        );

        domNode!.addEventListener(
            'mouseleave',
            () => {
                sortBtn.style.display = 'none';
            },
            { signal },
        );
    }

    queryBlock(path: TBlockPath) {
        // Table's only child at runtime is `TableInner` (the body wrapper),
        // which extends the queryBlock mixin and is always present.
        return (this.firstChild as Parent & { queryBlock: (p: TBlockPath) => Parent | Content | undefined }).queryBlock(path);
    }

    protected override empty() {
        if (this.isEmpty())
            return;

        const table = this.children.head;
        if (table == null)
            return;

        table.forEach((row) => {
            (row as TableRow).forEach((cell) => {
                ((cell as TableBodyCell).firstChild as TableCellContent).text = '';
            });
        });
    }

    /**
     * Structural table edits must not share an undo group with adjacent typing.
     * Flush pending text first, isolate this mutation, then flush its composed
     * JSON operation immediately so one user action becomes one history item.
     */
    private _runAtomicMutation<T>(mutation: () => T): T {
        return this.muya.editor.history.runUserOperation(mutation);
    }

    insertRow(offset: number) {
        return this._runAtomicMutation(() => {
            const { columnCount } = this;
            const firstRowState = this.getState().children[0];
            const currentRow
                = offset > 0
                    ? (this.firstChild as TableInner).find(offset - 1)
                    : (this.firstChild as TableInner).find(offset);
            const state = {
                name: 'table.row',

                children: Array.from({ length: columnCount }, (_, i) => {
                    return {
                        name: 'table.cell',
                        meta: {
                            align: firstRowState.children[i].meta.align,
                        },
                        text: '',
                    };
                }),
            };

            const rowBlock = ScrollPage.loadBlock('table.row').create(this.muya, state);

            if (offset > 0)
                (this.firstChild as TableInner).insertAfter(rowBlock, currentRow as TableRow);
            else
                (this.firstChild as TableInner).insertBefore(rowBlock, currentRow as TableRow);

            return rowBlock.firstContentInDescendant();
        });
    }

    insertColumn(offset: number, align = 'none') {
        return this._runAtomicMutation(() => {
            const tableInner = this.firstChild as TableInner;
            let firstCellInNewColumn: Nullable<TableBodyCell> = null;

            tableInner.forEach((row) => {
                const state = {
                    name: 'table.cell',
                    meta: { align },
                    text: '',
                };
                const cell = ScrollPage.loadBlock('table.cell').create(this.muya, state);
                const ref = (row as TableRow).find(offset);

                (row as TableRow).insertBefore(cell, ref as TableBodyCell);
                if (!firstCellInNewColumn)
                    firstCellInNewColumn = cell;
            });

            return firstCellInNewColumn!.firstChild as TableCellContent;
        });
    }

    removeRow(offset: number): Nullable<Content> {
        const inner = this.firstChild as TableInner;
        const row = inner.find(offset);
        if (row == null)
            return;

        // Capture a surviving neighbour BEFORE detach so the caller can
        // place the caret on content that remains attached. Removing the only
        // row is not a special raw-detach path: route through removeTable()
        // so an only-block table becomes an empty paragraph and keeps a
        // meaningful focus target.
        const survivor = (row.next as TableRow | null) ?? (row.prev as TableRow | null);
        if (survivor == null)
            return this.removeTable();

        return this._runAtomicMutation(() => {
            row.remove();
            return (survivor.firstChild as TableBodyCell).firstChild as TableCellContent;
        });
    }

    removeTable(): Nullable<Content> {
        const outsideContent
            = this.nextContentInContext() ?? this.previousContentInContext();

        return this._runAtomicMutation(() => {
            if (outsideContent) {
                this.remove();
                return outsideContent;
            }

            const paragraph = ScrollPage.loadBlock('paragraph').create(this.muya, {
                name: 'paragraph',
                text: '',
            });
            this.replaceWith(paragraph);
            return paragraph.firstContentInDescendant();
        });
    }

    removeColumn(offset: number): Nullable<Content> {
        const { columnCount } = this;
        if (offset < 0 || offset >= columnCount) {
            debug.warn(`column at ${offset} is not existed.`);
            return;
        }

        const table = this.firstChild as TableInner;
        if (this.columnCount === 1)
            return this.removeTable();

        // Capture the first row's surviving neighbour cell before mutation so
        // the caller can setCursor on a still-attached cell after the column
        // detach. Applied per column since the new architecture removes one
        // cell per row in a loop.
        const firstRow = table.firstChild as TableRow;
        const targetCellInFirstRow = firstRow.find(offset) as TableBodyCell | null;
        const neighbourCell
            = (targetCellInFirstRow?.next as TableBodyCell | null)
                ?? (targetCellInFirstRow?.prev as TableBodyCell | null);

        return this._runAtomicMutation(() => {
            table.forEach((row) => {
                const cell = (row as TableRow).find(offset);
                if (cell)
                    cell.remove();
            });

            return (neighbourCell?.firstChild as TableCellContent | undefined) ?? null;
        });
    }

    alignColumn(offset: number, value: string) {
        const { columnCount } = this;
        if (offset < 0 || offset >= columnCount) {
            debug.warn(`Column at ${offset} is not existed.`);
            return;
        }

        this._runAtomicMutation(() => {
            const table = this.firstChild as TableInner;
            table.forEach((row) => {
                const cell = (row as TableRow).find(offset) as TableBodyCell;
                if (cell) {
                    const { align: oldValue } = cell;
                    cell.align = oldValue === value
                        ? 'none'
                        : value;
                    // dispatch change to modify json state
                    const diffs = diff(oldValue, cell.align);
                    const { path } = cell;
                    path.push('meta', 'align');

                    this.jsonState.editOperation(path, diffToTextOp(diffs));
                }
            });
        });
    }

    setColumnAlignment(offset: number, value: 'none' | 'left' | 'center' | 'right') {
        const { columnCount } = this;
        if (offset < 0 || offset >= columnCount) {
            debug.warn(`Column at ${offset} is not existed.`);
            return;
        }

        this._runAtomicMutation(() => {
            const table = this.firstChild as TableInner;
            table.forEach((row) => {
                const cell = (row as TableRow).find(offset) as TableBodyCell;
                if (!cell || cell.align === value)
                    return;

                const oldValue = cell.align;
                cell.align = value;
                const diffs = diff(oldValue, cell.align);
                const { path } = cell;
                path.push('meta', 'align');
                this.jsonState.editOperation(path, diffToTextOp(diffs));
            });
        });
    }

    getResizeImpact(rowCount: number, columnCount: number) {
        const targetRows = Math.max(1, rowCount);
        const targetColumns = Math.max(1, columnCount);
        const state = this.getState();
        let nonEmptyCount = 0;

        state.children.forEach((row, rowOffset) => {
            row.children.forEach((cell, columnOffset) => {
                if (
                    (rowOffset >= targetRows || columnOffset >= targetColumns)
                    && cell.text.length > 0
                ) {
                    nonEmptyCount++;
                }
            });
        });

        return {
            rowsRemoved: Math.max(0, this.rowCount - targetRows),
            columnsRemoved: Math.max(0, this.columnCount - targetColumns),
            nonEmptyCount,
        };
    }

    resize(
        rowCount: number,
        columnCount: number,
        focusRow = 0,
        focusColumn = 0,
    ): TableCellContent {
        const targetRows = Math.max(1, rowCount);
        const targetColumns = Math.max(1, columnCount);
        if (targetRows === this.rowCount && targetColumns === this.columnCount) {
            return this.cellAt(
                Math.max(0, Math.min(focusRow, this.rowCount - 1)),
                Math.max(0, Math.min(focusColumn, this.columnCount - 1)),
            )!.firstChild as TableCellContent;
        }

        const state = this.getState();
        const existingAlignments = state.children[0].children.map(cell => cell.meta.align);
        const alignments = Array.from({ length: targetColumns }, (_, column) =>
            existingAlignments[column] ?? 'none');

        state.children = state.children.slice(0, targetRows);
        for (const row of state.children) {
            row.children = row.children.slice(0, targetColumns);
            while (row.children.length < targetColumns) {
                row.children.push({
                    name: 'table.cell',
                    meta: { align: alignments[row.children.length] },
                    text: '',
                });
            }
        }

        while (state.children.length < targetRows) {
            state.children.push({
                name: 'table.row',
                children: alignments.map(align => ({
                    name: 'table.cell',
                    meta: { align },
                    text: '',
                })),
            });
        }

        const newTable = this._replaceState(state);
        return newTable.cellAt(
            Math.max(0, Math.min(focusRow, newTable.rowCount - 1)),
            Math.max(0, Math.min(focusColumn, newTable.columnCount - 1)),
        )!.firstChild as TableCellContent;
    }

    private _replaceState(state: ITableState): Table {
        return this._runAtomicMutation(() => {
            const newTable = Table.create(this.muya, state);
            this.replaceWith(newTable);
            return newTable;
        });
    }

    moveRow(from: number, to: number, focusColumn = 0): TableCellContent {
        const maxRow = this.rowCount - 1;
        const source = Math.max(0, Math.min(from, maxRow));
        const target = Math.max(0, Math.min(to, maxRow));
        if (source === target) {
            const current = this.cellAt(source, Math.max(0, Math.min(focusColumn, this.columnCount - 1)));
            return current!.firstChild as TableCellContent;
        }

        const state = this.getState();
        const [row] = state.children.splice(source, 1);
        state.children.splice(target, 0, row);
        const newTable = this._replaceState(state);
        return newTable.cellAt(target, Math.max(0, Math.min(focusColumn, newTable.columnCount - 1)))!
            .firstChild as TableCellContent;
    }

    moveColumn(from: number, to: number, focusRow = 0): TableCellContent {
        const maxColumn = this.columnCount - 1;
        const source = Math.max(0, Math.min(from, maxColumn));
        const target = Math.max(0, Math.min(to, maxColumn));
        if (source === target) {
            const current = this.cellAt(Math.max(0, Math.min(focusRow, this.rowCount - 1)), source);
            return current!.firstChild as TableCellContent;
        }

        const state = this.getState();
        for (const row of state.children) {
            const [cell] = row.children.splice(source, 1);
            row.children.splice(target, 0, cell);
        }
        const newTable = this._replaceState(state);
        return newTable.cellAt(Math.max(0, Math.min(focusRow, newTable.rowCount - 1)), target)!
            .firstChild as TableCellContent;
    }

    private _applySortByColumn(
        columnIndex: number,
        direction: 'asc' | 'desc',
        focusRow = 0,
    ): { cursor: Nullable<TableCellContent>; changed: boolean } {
        if (this.muya.options?.readOnly)
            return { cursor: null, changed: false };

        const maxColumn = this.columnCount - 1;
        if (maxColumn < 0)
            return { cursor: null, changed: false };

        const targetColumn = Math.max(0, Math.min(columnIndex, maxColumn));
        const state = this.getState();

        // Row 0 is the GFM header row; sorting requires at least 2 body rows.
        if (state.children.length <= 2) {
            const safeRow = Math.max(0, Math.min(focusRow, this.rowCount - 1));
            return {
                cursor: (this.cellAt(safeRow, targetColumn)?.firstChild as TableCellContent | undefined) ?? null,
                changed: false,
            };
        }

        const headerRow = state.children[0];
        const bodyRows = state.children.slice(1);
        const indexed = bodyRows.map((row, idx) => ({ row, idx }));

        indexed.sort((a, b) => {
            const aText = a.row.children[targetColumn]?.text ?? '';
            const bText = b.row.children[targetColumn]?.text ?? '';
            const cmp = compareTableCellValues(aText, bText, direction);
            return cmp !== 0
                ? cmp
                : a.idx - b.idx;
        });

        const orderChanged = indexed.some((entry, idx) => entry.idx !== idx);
        if (!orderChanged) {
            const safeRow = Math.max(0, Math.min(focusRow, this.rowCount - 1));
            return {
                cursor: (this.cellAt(safeRow, targetColumn)?.firstChild as TableCellContent | undefined) ?? null,
                changed: false,
            };
        }

        const nextState: ITableState = {
            name: 'table',
            children: [
                headerRow,
                ...indexed.map(entry => entry.row),
            ],
        };
        const newTable = this._replaceState(nextState);
        newTable._sortDirections = new Map(this._sortDirections);
        newTable._sortDirections.set(targetColumn, direction);
        const safeRow = Math.max(0, Math.min(focusRow, newTable.rowCount - 1));
        return {
            cursor: (newTable.cellAt(safeRow, targetColumn)?.firstChild as TableCellContent | undefined) ?? null,
            changed: true,
        };
    }

    sortByColumn(
        columnIndex: number,
        direction: 'asc' | 'desc',
        focusRow = 0,
    ): Nullable<TableCellContent> {
        return this._applySortByColumn(columnIndex, direction, focusRow).cursor;
    }

    toggleColumnSort(columnIndex: number, focusRow = 0): Nullable<TableCellContent> {
        const preferredDir = this._sortDirections.get(columnIndex) === 'asc'
            ? 'desc'
            : 'asc';
        const firstAttempt = this._applySortByColumn(columnIndex, preferredDir, focusRow);
        if (firstAttempt.changed)
            return firstAttempt.cursor;

        const fallbackDir = preferredDir === 'asc'
            ? 'desc'
            : 'asc';
        return this._applySortByColumn(columnIndex, fallbackDir, focusRow).cursor;
    }

    applyCellMatrix(
        startRow: number,
        startColumn: number,
        matrix: string[][],
    ): TableCellContent {
        const state = this.getState();
        const requiredRows = startRow + matrix.length;
        const requiredColumns = startColumn + (matrix[0]?.length ?? 0);

        for (const row of state.children) {
            while (row.children.length < requiredColumns) {
                row.children.push({
                    name: 'table.cell',
                    meta: { align: 'none' },
                    text: '',
                });
            }
        }

        const alignments = state.children[0].children.map(cell => cell.meta.align);
        while (state.children.length < requiredRows) {
            state.children.push({
                name: 'table.row',
                children: alignments.map(align => ({
                    name: 'table.cell',
                    meta: { align },
                    text: '',
                })),
            });
        }

        matrix.forEach((row, rowOffset) => {
            row.forEach((text, columnOffset) => {
                state.children[startRow + rowOffset].children[startColumn + columnOffset].text = text;
            });
        });

        const newTable = this._replaceState(state);
        const focusRow = startRow + matrix.length - 1;
        const focusColumn = startColumn + matrix[0].length - 1;
        return newTable.cellAt(focusRow, focusColumn)!.firstChild as TableCellContent;
    }

    /**
     * Resolve a body cell by its (row, column) offsets, both zero-based. Returns
     * `null` when either index is out of range. Used by the cross-cell selection
     * controller to walk the rectangle between an anchor and focus cell.
     */
    cellAt(row: number, column: number): Nullable<TableBodyCell> {
        const rowBlock = (this.firstChild as TableInner).find(row) as TableRow | undefined;
        if (rowBlock == null)
            return null;

        return (rowBlock.find(column) as TableBodyCell | undefined) ?? null;
    }

    /**
     * Build an `ITableState` for the rectangular block of cells bounded by
     * (`startRow`, `startColumn`) and (`endRow`, `endColumn`) inclusive. The
     * bounds may be passed in any order — they are normalised — and are clamped
     * to the table's dimensions, so a copied cell rectangle round-trips to GFM
     * table markdown via `StateToMarkdown`. The first selected row becomes the
     * header
     * row of the resulting sub-table, preserving each cell's alignment.
     */
    getSubTableState(
        startRow: number,
        startColumn: number,
        endRow: number,
        endColumn: number,
    ): ITableState {
        const { rowCount, columnCount } = this;
        const minRow = Math.max(0, Math.min(startRow, endRow));
        const maxRow = Math.min(rowCount - 1, Math.max(startRow, endRow));
        const minColumn = Math.max(0, Math.min(startColumn, endColumn));
        const maxColumn = Math.min(columnCount - 1, Math.max(startColumn, endColumn));

        const children: ITableState['children'] = [];
        for (let r = minRow; r <= maxRow; r++) {
            const cells: ITableRowState['children'] = [];
            for (let c = minColumn; c <= maxColumn; c++) {
                const cell = this.cellAt(r, c);
                if (cell)
                    cells.push(cell.getState());
            }
            children.push({ name: 'table.row', children: cells });
        }

        return { name: 'table', children };
    }

    override getState(): ITableState {
        return (this.firstChild as TableInner).getState();
    }
}

export default Table;
