import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type TreeNode from '../block/base/treeNode';
import type { Nullable } from '../types';
import type Clipboard from './index';
import Format from '../block/base/format';
import { ScrollPage } from '../block/scrollPage';
import { SelectionDirection, SelectionType } from '../selection/types';

/**
 * Whole-document selection predicate: the selection spans from the very first
 * content leaf at offset 0 to the very last content leaf at its end.
 */
function isSelectAll(
    clipboard: Clipboard,
    startBlock: Content,
    startOffset: number,
    endBlock: Content,
    endOffset: number,
): boolean {
    const firstContent = clipboard.scrollPage?.firstContentInDescendant();
    const lastContent = clipboard.scrollPage?.lastContentInDescendant();

    return (
        firstContent === startBlock
        && startOffset === 0
        && lastContent === endBlock
        && endOffset === endBlock.text.length
    );
}

/**
 * Replace the whole document with a single empty paragraph and seat the
 * caret in it.
 */
function resetToEmptyParagraph(clipboard: Clipboard): void {
    const { scrollPage } = clipboard;
    if (scrollPage == null)
        return;

    scrollPage.forEach((child) => {
        (child as Parent).remove();
    });

    const newParagraphBlock = ScrollPage.loadBlock('paragraph').create(
        clipboard.muya,
        { name: 'paragraph', text: '' },
    );
    scrollPage.append(newParagraphBlock, 'user');

    const cursorBlock = newParagraphBlock.firstContentInDescendant();
    cursorBlock?.setCursor(0, 0, true);
}

// Seat the caret and re-evaluate the block's type from its new text — a cut can
// add or remove a block-leading marker (`# `, `- `, …).
function setCursorAndConvert(block: Content, offset: number): void {
    block.setCursor(offset, offset, true);
    if (block instanceof Format)
        block.checkInlineUpdate();
}

// Collapse the document to a single empty paragraph once a cut empties it.
function resetIfEmpty(clipboard: Clipboard): void {
    if (clipboard.scrollPage?.length() === 0)
        resetToEmptyParagraph(clipboard);
}

// Empty every cell content leaf from `start` up to and including `after`,
// keeping the table grid intact.
function emptyCellContentsUntil(
    start: Nullable<Content>,
    after: TreeNode,
): void {
    let cellContent = start;
    while (cellContent) {
        if (cellContent.text !== '')
            cellContent.text = '';

        if (cellContent === after)
            break;

        cellContent = cellContent.nextContentInContext();
    }
}

function removeBlocksWithinTable(before: TreeNode, after: TreeNode): void {
    emptyCellContentsUntil(before.nextContentInContext(), after);
}

/**
 * Handle a cross-block cut whose end lands inside a table. The table grid is
 * exempt from structural removal: remove
 * the outmost blocks strictly between `before` and the table, then empty —
 * not remove — every cell from the table's first cell up to and including
 * `after`'s cell.
 */
function removeBlocksIntoTable(
    before: TreeNode,
    after: TreeNode,
    table: Parent,
): void {
    const beforeOutMost = before.outMostBlock;

    // Remove every outmost block strictly between `before`'s outmost block
    // and the table.
    if (beforeOutMost != null) {
        let between: Nullable<TreeNode> = beforeOutMost.next;
        while (between && between !== table) {
            const temp = between.next;
            between.remove();
            between = temp;
        }
    }

    // Empty the cell content leaves from the table start through `after`'s
    // cell, keeping the grid intact.
    emptyCellContentsUntil(table.firstContentInDescendant(), after);
}

function removePrecedingSiblings(node: TreeNode): void {
    let prev = node.prev;
    while (prev) {
        const temp = prev.prev;
        prev.remove();
        prev = temp;
    }
}

// `after`'s branch is removed but later siblings inside `afterBranch` survive.
// Walk up from `after` to the direct child of `afterBranch`, removing each
// on-path node's preceding siblings and any ancestor it leaves empty, stopping
// below `afterBranch`. Finally remove the on-path direct child itself; later
// siblings survive.
function pruneAfterBranch(afterBranch: TreeNode, after: TreeNode): void {
    let onPath: TreeNode = after;
    while (onPath.parent && onPath.parent !== afterBranch) {
        removePrecedingSiblings(onPath);
        const parent = onPath.parent;
        onPath.remove();
        if (parent.children.length > 0)
            return;

        onPath = parent;
    }

    removePrecedingSiblings(onPath);
    onPath.remove();
}

/**
 * Remove the document-order span between the `before` content leaf and the
 * `after` content leaf — every block strictly between them, plus `after`
 * and any container `after` leaves empty — while preserving `before`'s
 * container chain and any block that follows `after`. Equivalent to legacy
 * `contentState.removeBlocks(before, after)` (`before`'s head + `after`'s
 * tail already live in `before.text`).
 *
 * Nodes are removed children-before-parents so each dispatched json removal
 * targets a still-attached path.
 */
function removeBlocks(before: TreeNode, after: TreeNode): void {
    // A table is exempt from structural removal: empty the spanned cells in
    // place and keep the grid rather than deleting cells/rows.
    const beforeTable = before.closestBlock('table');
    const afterTable = after.closestBlock('table');

    if (beforeTable != null && beforeTable === afterTable) {
        removeBlocksWithinTable(before, after);

        return;
    }

    // `after` lands inside a table that does not also contain `before`:
    // remove only the blocks between `before` and the table, then empty the
    // spanned cells.
    if (afterTable != null) {
        removeBlocksIntoTable(before, after, afterTable as Parent);

        return;
    }

    const beforeAncestors = new Set<TreeNode>();
    for (let node: Nullable<TreeNode> = before; node; node = node.parent)
        beforeAncestors.add(node);

    // The shared container: the lowest ancestor of `after` that also
    // contains `before`.
    let afterBranch: TreeNode = after;
    while (
        afterBranch.parent
        && !afterBranch.parent.isScrollPage
        && !beforeAncestors.has(afterBranch.parent)
    ) {
        afterBranch = afterBranch.parent;
    }

    const commonParent = afterBranch.parent;
    const beforeBranch = commonParent
        ? [...beforeAncestors].find(node => node.parent === commonParent)
        : null;

    // Remove every sibling strictly between `beforeBranch` and
    // `afterBranch` inside the shared container.
    let between = beforeBranch ? beforeBranch.next : afterBranch.prev;
    while (between && between !== afterBranch) {
        const temp = between.next;
        between.remove();
        between = temp;
    }

    // Does any content leaf after `after` survive inside `afterBranch`? If
    // not, `afterBranch` is fully consumed — remove it once (this also keeps
    // atomic blocks like code/math/html/diagram/frontmatter, whose inner
    // tree collapses to a single json node, from being double-removed).
    const nextContent = after.nextContentInContext();
    const afterHasSurvivors
        = nextContent != null && nextContent.isInBlock(afterBranch as Parent);

    if (!afterHasSurvivors) {
        if (afterBranch.parent)
            afterBranch.remove();

        return;
    }

    pruneAfterBranch(afterBranch, after);
}

export function cutSelection(clipboard: Clipboard): void {
    // Cut a selected image: the copy half wrote its raw markdown; remove it here.
    const selectedImage = clipboard.selection.image;
    if (selectedImage) {
        const { block, ...imageInfo } = selectedImage;
        block.deleteImage(imageInfo);
        clipboard.selection.activate(SelectionType.TEXT);

        return;
    }

    if (clipboard.selection.table.hasSelection) {
        clipboard.selection.table.clearSelectedCells();
        return;
    }

    const selection = clipboard.selection.getSelection();
    if (selection == null)
        return;

    const {
        isSelectionInSameBlock,
        anchor,
        focus,
        direction,
    } = selection;
    const anchorBlock = anchor.block;
    const focusBlock = focus.block;

    // Handler `cut` event in the same block.
    if (isSelectionInSameBlock) {
        if (anchorBlock.blockName === 'pagebreak.content') {
            cutPageBreakBlock(clipboard, anchorBlock);

            return;
        }

        const { text } = anchorBlock;
        const startOffset
            = direction === SelectionDirection.FORWARD
                ? anchor.offset
                : focus.offset;
        const endOffset = direction === SelectionDirection.FORWARD
            ? focus.offset
            : anchor.offset;

        anchorBlock.text
            = text.substring(0, startOffset) + text.substring(endOffset);

        setCursorAndConvert(anchorBlock, startOffset);

        return;
    }

    const startBlock = direction === SelectionDirection.FORWARD
        ? anchorBlock
        : focusBlock;
    const endBlock = direction === SelectionDirection.FORWARD
        ? focusBlock
        : anchorBlock;
    const startOffset = direction === SelectionDirection.FORWARD
        ? anchor.offset
        : focus.offset;
    const endOffset = direction === SelectionDirection.FORWARD
        ? focus.offset
        : anchor.offset;

    // Whole-document selection collapses to a single empty paragraph.
    if (isSelectAll(clipboard, startBlock, startOffset, endBlock, endOffset)) {
        resetToEmptyParagraph(clipboard);

        return;
    }

    // #918: a cross-block cut that starts inside a code fence's language line
    // collapses the start code block to a paragraph holding the merged text,
    // rather than corrupting the code block's language with the merged content.
    if (startBlock.blockName === 'language-input') {
        collapseLanguageInputCut(clipboard, startBlock, endBlock, startOffset, endOffset);

        return;
    }

    if (
        startBlock.blockName === 'pagebreak.content'
        || endBlock.blockName === 'pagebreak.content'
    ) {
        cutWithPageBreakBoundary(clipboard, startBlock, endBlock, startOffset, endOffset);

        return;
    }

    // Leaf-level merge: keep the
    // start head and the end tail in the start content block, then remove
    // only the structure strictly between the two leaves (and the emptied
    // end-side containers). The start block keeps its container — a list
    // item stays a list item, a quote stays a quote.
    startBlock.text
        = startBlock.text.substring(0, startOffset)
            + endBlock.text.substring(endOffset);

    removeBlocks(startBlock, endBlock);

    setCursorAndConvert(startBlock, startOffset);
    resetIfEmpty(clipboard);
}

// #918: collapse the start code block (whose language line begins the
// selection) into a paragraph carrying the merged head + end-tail text, then
// remove the spanned structure.
function collapseLanguageInputCut(
    clipboard: Clipboard,
    startBlock: Content,
    endBlock: Content,
    startOffset: number,
    endOffset: number,
): void {
    const mergedText
        = startBlock.text.substring(0, startOffset)
            + endBlock.text.substring(endOffset);
    const codeBlock = startBlock.outMostBlock;

    removeBlocks(startBlock, endBlock);

    const paragraph = ScrollPage.loadBlock('paragraph').create(clipboard.muya, {
        name: 'paragraph',
        text: mergedText,
    });
    codeBlock?.replaceWith(paragraph);

    paragraph.firstContentInDescendant()?.setCursor(startOffset, startOffset, true);

    resetIfEmpty(clipboard);
}

function prunePrecedingInContainer(container: Parent, target: TreeNode): void {
    let onPath: TreeNode = target;
    while (onPath.parent && onPath !== container) {
        removePrecedingSiblings(onPath);
        onPath = onPath.parent;
    }
}

function cutPageBreakBlock(clipboard: Clipboard, anchorBlock: Content): void {
    const pageBreak = anchorBlock.parent;
    const prevContent = pageBreak?.prev?.lastContentInDescendant();
    const nextContent = pageBreak?.next?.firstContentInDescendant();
    pageBreak?.remove();

    if (prevContent)
        setCursorAndConvert(prevContent, prevContent.text.length);
    else if (nextContent)
        setCursorAndConvert(nextContent, 0);

    resetIfEmpty(clipboard);
}

function removeOutmostSpanUntil(start: Nullable<TreeNode>, stopNode: Nullable<TreeNode>): void {
    let cur = start;
    while (cur && cur !== stopNode) {
        const next = cur.next;
        cur.remove();
        cur = next;
    }
}

function cutFromPageBreakWithSurvivingEnd(
    startPageBreak: Nullable<Parent>,
    endBlock: Content,
    endOffset: number,
): void {
    const afterTable = endBlock.closestBlock('table');
    const stopNode: Nullable<TreeNode> = afterTable ?? endBlock.outMostBlock;
    removeOutmostSpanUntil(startPageBreak, stopNode);

    if (afterTable?.isParent()) {
        const firstCell = afterTable.firstContentInDescendant();
        if (firstCell && firstCell !== endBlock)
            emptyCellContentsUntil(firstCell, endBlock.previousContentInContext() ?? endBlock);
    }
    else if (stopNode?.isParent()) {
        prunePrecedingInContainer(stopNode, endBlock);
    }

    endBlock.text = endBlock.text.substring(endOffset);
    setCursorAndConvert(endBlock, 0);
}

function cutWithPageBreakBoundary(
    clipboard: Clipboard,
    startBlock: Content,
    endBlock: Content,
    startOffset: number,
    endOffset: number,
): void {
    // End lands on an atomic page break: keep only startBlock's unselected head
    // without appending any substring of `<!-- pagebreak -->`, then remove the span.
    if (startBlock.blockName !== 'pagebreak.content') {
        startBlock.text = startBlock.text.substring(0, startOffset);
        removeBlocks(startBlock, endBlock);
        setCursorAndConvert(startBlock, startOffset);
        resetIfEmpty(clipboard);
        return;
    }

    const startPageBreak = startBlock.outMostBlock;
    const prevContent = startPageBreak?.prev?.lastContentInDescendant() ?? null;

    if (endBlock.blockName !== 'pagebreak.content' && endOffset < endBlock.text.length) {
        cutFromPageBreakWithSurvivingEnd(startPageBreak, endBlock, endOffset);
        return;
    }

    const nextContent = endBlock.nextContentInContext();
    if (startPageBreak) {
        removeBlocks(startPageBreak, endBlock);
        if (startPageBreak.parent)
            startPageBreak.remove();
    }
    if (prevContent?.parent?.parent)
        setCursorAndConvert(prevContent, prevContent.text.length);
    else if (nextContent?.parent?.parent)
        setCursorAndConvert(nextContent, 0);
    resetIfEmpty(clipboard);
}

// Keyboard delete over a frozen table selection always means content deletion.
// Selection geometry never escalates Delete/Backspace into a structural command.
export function deleteTableSelection(clipboard: Clipboard): void {
    clipboard.selection.table.emptySelectedCells();
}
