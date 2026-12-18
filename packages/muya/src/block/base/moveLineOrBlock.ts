import type { Nullable } from '../../types';
import type Content from './content';
import type Parent from './parent';

type MoveDirection = 'up' | 'down';

function swapLinesInContent(
    content: Content,
    direction: MoveDirection,
): boolean {
    const cursor = content.getCursor();
    if (!cursor)
        return false;

    const text = content.text;
    const lines = text.split('\n');
    if (lines.length <= 1)
        return false;

    const startOffset = Math.min(cursor.start.offset, cursor.end.offset);
    const endOffset = Math.max(cursor.start.offset, cursor.end.offset);

    const lineStartIndex = text.slice(0, startOffset).split('\n').length - 1;
    // If endOffset is at column 0 of a line and selection is non-empty, keep endLine on the previous line.
    const effectiveEnd = endOffset > startOffset && text[endOffset - 1] === '\n'
        ? endOffset - 1
        : endOffset;
    const lineEndIndex = text.slice(0, effectiveEnd).split('\n').length - 1;

    if (direction === 'up' && lineStartIndex === 0)
        return false;
    if (direction === 'down' && lineEndIndex >= lines.length - 1)
        return false;

    // Compute line start offsets to preserve relative cursor offset.
    const lineOffsets: number[] = [];
    let acc = 0;
    for (const line of lines) {
        lineOffsets.push(acc);
        acc += line.length + 1;
    }

    const movingCount = lineEndIndex - lineStartIndex + 1;
    const nextLines = [...lines];
    let deltaOffset = 0;

    if (direction === 'up') {
        const swapLine = nextLines[lineStartIndex - 1];
        const moving = nextLines.splice(lineStartIndex, movingCount);
        nextLines.splice(lineStartIndex - 1, 1, ...moving, swapLine);
        deltaOffset = -(swapLine.length + 1);
    }
    else {
        const swapLine = nextLines[lineEndIndex + 1];
        const moving = nextLines.splice(lineStartIndex, movingCount);
        nextLines.splice(lineStartIndex, 1, swapLine, ...moving);
        deltaOffset = swapLine.length + 1;
    }

    const nextText = nextLines.join('\n');
    const nextStart = Math.max(0, Math.min(nextText.length, cursor.start.offset + deltaOffset));
    const nextEnd = Math.max(0, Math.min(nextText.length, cursor.end.offset + deltaOffset));

    content.muya.editor.history.runUserOperation(() => {
        content.text = nextText;
        content.update();
        content.setCursor(nextStart, nextEnd, true);
    });
    return true;
}

function findListItemAncestor(block: Nullable<Parent>): Nullable<Parent> {
    let cur: Nullable<Parent> = block;
    while (cur) {
        if (cur.blockName === 'list-item')
            return cur;
        cur = cur.parent;
    }
    return null;
}

function swapSiblingBlock(
    block: Parent,
    content: Content,
    direction: MoveDirection,
): boolean {
    const parent = block.parent;
    if (!parent)
        return false;

    const targetSibling = direction === 'up'
        ? block.prev
        : block.next;
    if (!targetSibling)
        return false;
    if (content.muya.options.hideFrontmatter && targetSibling.blockName === 'frontmatter')
        return false;

    const cursor = content.getCursor();
    const startOffset = cursor ? cursor.start.offset : 0;
    const endOffset = cursor ? cursor.end.offset : 0;

    content.muya.editor.history.runUserOperation(() => {
        const refNode = direction === 'up'
            ? targetSibling
            : targetSibling.next;
        block.remove('move');
        parent.insertBefore(block, refNode, 'user');
        content.setCursor(startOffset, endOffset, true);
    });
    return true;
}

export function moveLineOrBlock(
    content: Content,
    direction: MoveDirection,
): boolean {
    // Inside a fenced code block, move only by line and never cross the fence boundary.
    if (content.blockName === 'codeblock.content') {
        return swapLinesInContent(content, direction);
    }
    if (content.blockName === 'language.input') {
        return false;
    }

    // Inside a list item (including nested sublists), move the whole list-item unit.
    const listItem = findListItemAncestor(content.parent);
    if (listItem) {
        return swapSiblingBlock(listItem, content, direction);
    }

    // Inside a multi-line paragraph (soft line breaks), try swapping lines first.
    if (content.blockName === 'paragraph.content' && content.text.includes('\n')) {
        if (swapLinesInContent(content, direction))
            return true;
    }

    // Otherwise move the nearest movable block (paragraph, heading, container, etc.).
    const block = content.parent;
    if (!block)
        return false;

    return swapSiblingBlock(block, content, direction);
}
