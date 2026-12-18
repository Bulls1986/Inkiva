import type { Muya } from '../../../muya';
import type { IRenderCursor } from '../../../selection/types';
import type Table from '../../gfm/table';
import type Cell from '../../gfm/table/cell';
import type Row from '../../gfm/table/row';
import type TableInner from '../../gfm/table/table';
import { EVENT_KEYS, isOsx } from '../../../config';
import { isKeyboardEvent, isMouseEvent } from '../../../utils';
import Format from '../../base/format';
import { ScrollPage } from '../../scrollPage';

class TableCellContent extends Format {
    private _hasZeroWidthSpaceAtBeginning: boolean = false;

    static override blockName = 'table.cell.content';

    static create(muya: Muya, text: string) {
        const content = new TableCellContent(muya, text);

        return content;
    }

    get table() {
        return this.closestBlock('table') as Table;
    }

    private get _tableInner() {
        return this.closestBlock('table.inner') as TableInner;
    }

    private get _row() {
        return this.closestBlock('table.row') as Row;
    }

    private get _cell() {
        return this.closestBlock('table.cell') as Cell;
    }

    constructor(muya: Muya, text: string) {
        super(muya, text);
        this.classList = [...this.classList, 'mu-table-cell-content'];
        this.createDomNode();
    }

    override getAnchor() {
        return this.table;
    }

    override update(cursor?: IRenderCursor, highlights = []) {
        return this.inlineRenderer.patch(this, cursor, highlights);
    }

    private _findNextRow() {
        const { _row: row } = this;

        return row.next || null;
    }

    private _findPreviousRow() {
        const { _row: row } = this;

        return row.prev || null;
    }

    private _shiftEnter(event: Event) {
        event.preventDefault();

        const { start, end } = this.getCursor()!;
        const { text } = this;

        const br = '<br>';

        this.text
            = text.substring(0, start.offset) + br + text.substring(end.offset);
        const offset = start.offset + br.length;
        this.setCursor(offset, offset, true);
    }

    private _commandEnter(event: Event) {
        event.preventDefault();

        const offset = this._tableInner.offset(this._row);
        const cursorBlock = this.table.insertRow(
            offset + 1, /* Because insert after the current row */
        );
        cursorBlock.setCursor(0, 0);
    }

    private _normalEnter(event: Event) {
        event.preventDefault();

        const nextRow = this._findNextRow();
        if (!nextRow)
            return;

        const offset = this._row.offset(this._cell);
        const cursorBlock = (
            nextRow.find(offset) as Cell
        ).firstContentInDescendant();

        cursorBlock?.setCursor(0, 0, true);
    }

    override contextMenuHandler(event: Event): void {
        if (!isMouseEvent(event))
            return;

        const referenceNode = this.domNode;
        if (!referenceNode)
            return;

        event.preventDefault();
        event.stopPropagation();
        // This menu is intentionally deferred off the editor activation path.
        // Ensure the first user right-click cannot race background UI-plugin init.
        this.muya.initUiPlugin('tableBarTools');
        this.muya.eventCenter.emit('muya-table-bar', {
            reference: {
                getBoundingClientRect: () => referenceNode.getBoundingClientRect(),
            },
            tableInfo: { barType: 'cell' },
            block: this._cell,
            trigger: 'pointer',
        });
    }

    override enterHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        if (event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            event.stopPropagation();
            this.muya.eventCenter.emit('muya-table-properties', {
                block: this._cell,
                focus: true,
            });
        }
        else if (event.shiftKey) {
            return this._shiftEnter(event);
        }
        else if ((isOsx && event.metaKey) || (!isOsx && event.ctrlKey)) {
            return this._commandEnter(event);
        }
        else {
            return this._normalEnter(event);
        }
    }

    override arrowHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        const previousRow = this._findPreviousRow();
        const nextRow = this._findNextRow();
        const { table, _cell: cell, _row: row } = this;
        const offset = row.offset(cell);
        const rowOffset = this._tableInner.offset(row);
        const tablePrevContent = table.prev
            ? table.prev.lastContentInDescendant()
            : null;
        const tableNextContent = table.next
            ? table.next.firstContentInDescendant()
            : null;

        if (event.altKey && (event.key === EVENT_KEYS.ArrowUp || event.key === EVENT_KEYS.ArrowDown)) {
            if (this.isComposed || event.isComposing)
                return;
            event.preventDefault();
            event.stopPropagation();
            const targetRow = rowOffset + (event.key === EVENT_KEYS.ArrowUp
                ? -1
                : 1);
            // Never move the header row (rowOffset === 0) or move a data row across it.
            if (rowOffset === 0 || targetRow <= 0 || targetRow >= table.rowCount)
                return;

            const cursorBlock = table.moveRow(rowOffset, targetRow, offset);
            cursorBlock.setCursor(0, 0, true);
            return;
        }

        if (event.key === EVENT_KEYS.ArrowUp) {
            event.preventDefault();
            if (previousRow) {
                const cursorBlock = (
                    previousRow.find(offset) as Cell
                ).firstContentInDescendant();

                if (cursorBlock) {
                    const cursorOffset = cursorBlock.text.length;
                    cursorBlock.setCursor(cursorOffset, cursorOffset, true);
                }
            }
            else if (tablePrevContent) {
                const cursorOffset = tablePrevContent.text.length;
                tablePrevContent.setCursor(cursorOffset, cursorOffset, true);
            }
        }
        else if (event.key === EVENT_KEYS.ArrowDown) {
            event.preventDefault();

            if (nextRow) {
                const cursorBlock = (
                    nextRow.find(offset) as Cell
                ).firstContentInDescendant();

                cursorBlock?.setCursor(0, 0, true);
            }
            else if (tableNextContent) {
                tableNextContent.setCursor(0, 0, true);
            }
        }
        else {
            super.arrowHandler(event);
        }
    }

    override backspaceHandler(event: Event) {
        const { start, end } = this.getCursor()!;
        const previousContentBlock = this.previousContentInContext();

        if (start.offset !== 0 || start.offset !== end.offset)
            return super.backspaceHandler(event);

        event.preventDefault();
        event.stopPropagation();

        if (
            !previousContentBlock
            || (previousContentBlock.blockName !== 'table.cell.content'
                && this.table.isEmpty())
        ) {
            const state = {
                name: 'paragraph',
                text: '',
            };
            const newParagraphBlock = ScrollPage.loadBlock('paragraph').create(
                this.muya,
                state,
            );
            this.table.replaceWith(newParagraphBlock);
            newParagraphBlock.firstChild.setCursor(0, 0);
        }
        else {
            const offset = previousContentBlock.text.length;
            previousContentBlock.setCursor(offset, offset, true);
        }
    }

    override tabHandler(event: Event) {
        event.preventDefault();
        event.stopPropagation();

        // Shift+Tab back-navigates inside the table (header row's first cell
        // stays put when there is no previous content).
        // Read shiftKey directly — pointer Tab is not a thing, so callers
        // always pass a KeyboardEvent in practice. The structural check just
        // keeps unit tests that pass a partial event object passing.
        const isShiftTab = 'shiftKey' in event && event.shiftKey === true;
        if (!isShiftTab && typeof this.closestBlock === 'function') {
            const table = this.closestBlock('table') as Table;
            const row = this.closestBlock('table.row') as Row;
            const cell = this.closestBlock('table.cell') as Cell;
            // Keep this check local to the current cell so ordinary
            // navigation does not scan or rebuild the table.
            if (row.next == null && row.offset(cell) === table.columnCount - 1) {
                const cursorBlock = table.insertRow(table.rowCount);
                cursorBlock.setCursor(0, 0, true);
                return;
            }
        }

        const cursorBlock = isShiftTab
            ? this.previousContentInContext()
            : this.nextContentInContext();

        if (cursorBlock)
            cursorBlock.setCursor(0, 0, true);
    }

    // The following code is used to fix a bug in Safari,
    // entering Chinese in an empty table cell will cause
    // the table to be messed up, so we insert a zero-width
    // character before entering the Chinese, and remove the
    // zero-width character after entering the Chinese.
    override composeHandler(event: Event) {
        super.composeHandler(event);
        if (event.type === 'compositionstart' && this.text === '') {
            this._hasZeroWidthSpaceAtBeginning = true;
            this.domNode!.textContent = '\u200B';
        }
        else if (event.type === 'compositionend' && this._hasZeroWidthSpaceAtBeginning) {
            this._hasZeroWidthSpaceAtBeginning = false;
            const { text } = this;
            const offset = text.length - 1;
            this.text = text.substring(0, offset);
            this.setCursor(offset, offset, true);
        }
    }
}

export default TableCellContent;
