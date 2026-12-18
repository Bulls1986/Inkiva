import type { IHighlight } from '../../inlineRenderer/types';
import type { Muya } from '../../muya';
import type { IContentCursor, INodeOffset, IRenderCursor } from '../../selection/types';
import type { Nullable } from '../../types';
import type { TBlockPath } from '../types';
import type Parent from './parent';
import diff from 'fast-diff';
import TreeNode from '../../block/base/treeNode';
import { ScrollPage } from '../../block/scrollPage';
import { BACK_HASH, BRACKET_HASH, EVENT_KEYS, isFirefox } from '../../config';
import Selection from '../../selection';
import {
    adjustOffset,
    diffToTextOp,
    isInputEvent,
    isKeyboardEvent,
    isMouseEvent,
} from '../../utils';
import { moveLineOrBlock } from './moveLineOrBlock';

// import logger from './utils/logger'

// const debug = logger('block.content:')

// Word boundary regexes derived from VSCode's wordHelper. Used by `extractWord`
// to find the word at the cursor for spell-check replacement.
const WORD_SEPARATORS = /[`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]/g;
const WORD_DEFINITION = /-?\d*\.\d\w*|[^`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]+/g;

/**
 * Extract the word at the given offset from the text.
 *
 * @param text The line text.
 * @param offset Normalized cursor offset (e.g. `ab|c def` -> 2).
 * @returns The matched word with its `left`/`right` offsets, or null when the
 * cursor is not inside a word.
 */
function extractWord(
    text: string,
    offset: number,
): { left: number; right: number; word: string } | null {
    if (!text || text.length === 0) {
        return null;
    }
    else if (offset < 0) {
        offset = 0;
    }
    else if (offset >= text.length) {
        offset = text.length - 1;
    }

    // Matches all words starting at a good position.
    WORD_DEFINITION.lastIndex = text.lastIndexOf(' ', offset - 1) + 1;
    let match: RegExpExecArray | null = null;
    let left = -1;
    // eslint-disable-next-line no-cond-assign
    while ((match = WORD_DEFINITION.exec(text))) {
        if (match && match.index <= offset) {
            if (WORD_DEFINITION.lastIndex > offset)
                left = match.index;
        }
        else {
            break;
        }
    }
    WORD_DEFINITION.lastIndex = 0;

    // Cursor is between two word separators (e.g. `*|*` or ` |*`).
    if (left <= -1)
        return null;

    // Find word ending.
    WORD_SEPARATORS.lastIndex = offset;
    match = WORD_SEPARATORS.exec(text);
    let right = -1;
    if (match)
        right = match.index;

    WORD_SEPARATORS.lastIndex = 0;

    // The last word in the string is a special case.
    if (right < 0) {
        return {
            left,
            right: text.length,
            word: text.slice(left),
        };
    }

    return {
        left,
        right,
        word: text.slice(left, right),
    };
}

function shouldRemoveClosingChar(
    inputChar: string,
    preInputChar: string,
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
        superSubScript: boolean;
    },
) {
    const {
        autoPairBracket,
        autoPairMarkdownSyntax,
        autoPairQuote,
        superSubScript,
    } = options;

    return (
        (autoPairQuote && /'/.test(inputChar))
        || (autoPairQuote && /"/.test(inputChar))
        || (autoPairBracket && /[}\])]/.test(inputChar))
        || (autoPairMarkdownSyntax && /\$/.test(inputChar))
        || (autoPairMarkdownSyntax
            && (!/\^/.test(inputChar) || superSubScript)
            && /[*$`~_^]/.test(inputChar)
            && preInputChar !== inputChar)
    );
}

function shouldInsertClosingPair(
    inputChar: string,
    preInputChar: string,
    postIsNotTouching: boolean,
    ctx: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
        superSubScript: boolean;
        isInInlineMath: boolean;
        isInInlineCode: boolean;
        type: string;
    },
) {
    const {
        autoPairBracket,
        autoPairMarkdownSyntax,
        autoPairQuote,
        superSubScript,
        isInInlineMath,
        isInInlineCode,
        type,
    } = ctx;

    return (
        (autoPairQuote
            && /'/.test(inputChar)
            && postIsNotTouching
            && !/[a-z\d]/i.test(preInputChar))
        || (autoPairQuote && /"/.test(inputChar) && postIsNotTouching)
        || (autoPairBracket && /[{[(]/.test(inputChar) && postIsNotTouching)
        || (type === 'format'
            && !isInInlineMath
            && !isInInlineCode
            && autoPairMarkdownSyntax
            && (!/\^/.test(inputChar) || superSubScript)
            && !/[a-z0-9]/i.test(preInputChar)
            && /[*$`~_^]/.test(inputChar))
    );
}

function selectionPairForKey(
    key: string,
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
        superSubScript: boolean;
    },
    type: string,
) {
    if (key.length !== 1)
        return null;

    const close = key === '`'
        ? '`'
        : BRACKET_HASH[key];
    if (!close)
        return null;

    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;
    if (autoPairQuote && /['"]/.test(key))
        return { open: key, close };
    if (autoPairBracket && /[{[(]/.test(key))
        return { open: key, close };
    if (
        type === 'format'
        && autoPairMarkdownSyntax
        && (!/\^/.test(key) || options.superSubScript)
        && /[*$~_^`]/.test(key)
    ) {
        return { open: key, close };
    }

    return null;
}

interface IAutoPairCollapsedContext {
    blockText: string;
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
        superSubScript: boolean;
    };
    isInInlineMath: boolean;
    isInInlineCode: boolean;
    type: string;
}

function deleteAutoPair(
    event: InputEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    offset: number,
    inputChar: string,
    postInputChar: string,
    blockText: string,
) {
    let needRender = false;
    // handle `deleteContentBackward` or `deleteContentForward`
    const deletedChar = blockText[offset];
    if (
        event.inputType === 'deleteContentBackward'
        && postInputChar === BRACKET_HASH[deletedChar]
    ) {
        needRender = true;
        text = text.substring(0, offset) + text.substring(offset + 1);
    }

    if (
        event.inputType === 'deleteContentForward'
        && inputChar === BACK_HASH[deletedChar]
    ) {
        needRender = true;
        start.offset -= 1;
        end.offset -= 1;
        text = text.substring(0, offset - 1) + text.substring(offset);
    }

    return { text, needRender };
}

function collapsedInputAutoPair(
    event: InputEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    ctx: IAutoPairCollapsedContext,
) {
    const { blockText, options, isInInlineMath, isInInlineCode, type } = ctx;
    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;
    const { offset } = start;
    const inputChar = text.charAt(+offset - 1);
    const preInputChar = text.charAt(+offset - 2);
    const postInputChar = text.charAt(+offset);
    let needRender = false;

    if (event.inputType.startsWith('delete'))
        return deleteAutoPair(event, text, start, end, offset, inputChar, postInputChar, blockText);

    if (
        !event.inputType.includes('delete')
        && inputChar === postInputChar
        && shouldRemoveClosingChar(inputChar, preInputChar, options)
    ) {
        needRender = true;
        text = text.substring(0, offset) + text.substring(offset + 1);

        return { text, needRender };
    }

    // Not Unicode aware, since things like \p{Alphabetic} or \p{L} are not supported yet

    // Only pair quotes/brackets when the cursor is at
    // end-of-line or before whitespace.
    // Inserting `"foo` would otherwise become `""foo` and force
    // the user to immediately delete the spurious closing char.
    const postIsNotTouching = !/\S/.test(postInputChar);
    if (
        !/\\/.test(preInputChar)
        && shouldInsertClosingPair(inputChar, preInputChar, postIsNotTouching, {
            autoPairBracket,
            autoPairMarkdownSyntax,
            autoPairQuote,
            superSubScript: options.superSubScript,
            isInInlineMath,
            isInInlineCode,
            type,
        })
    ) {
        needRender = true;
        text
            = typeof event.data === 'string' && BRACKET_HASH[event.data]
                ? text.substring(0, offset)
                + BRACKET_HASH[inputChar]
                + text.substring(offset)
                : text;
    }

    // Delete the last `*` of `**` when you insert one space between `**` to create a bullet list.
    if (
        type === 'format'
        && typeof event.data === 'string'
        && /\s/.test(event.data)
        && /^\* /.test(text)
        && preInputChar === '*'
        && postInputChar === '*'
    ) {
        text = text.substring(0, offset) + text.substring(offset + 1);
        needRender = true;
    }

    return { text, needRender };
}

function lineBreakAutoPair(
    event: Event,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    oldStart: INodeOffset,
    blockText: string,
) {
    const inputType = 'inputType' in event && typeof event.inputType === 'string'
        ? event.inputType
        : '';
    const eventData = 'data' in event && typeof event.data === 'string'
        ? event.data
        : '';

    // Just work for `Shift + Enter` to create a soft and hard line break.
    if (
        blockText.endsWith('\n')
        && start.offset === text.length
        && (inputType === 'insertText' || event.type === 'compositionend')
    ) {
        text = blockText + eventData;
        // I don't know why firefox don't need to offset++
        // For more info: https://github.com/marktext/muya/issues/130
        if (!isFirefox) {
            start.offset++;
            end.offset++;
        }
    }
    else if (
        blockText.length === oldStart.offset
        && blockText[oldStart.offset - 2] === '\n'
        && inputType === 'deleteContentBackward'
    ) {
        text = blockText.substring(0, oldStart.offset - 1);
        start.offset = text.length;
        end.offset = text.length;
    }

    return text;
}

class Content extends TreeNode {
    private _text: string;
    protected isComposed: boolean;

    static override blockName = 'content';

    protected get hasSelection() {
        return !!this.getCursor();
    }

    protected get selection() {
        return this.muya.editor.selection;
    }

    protected get inlineRenderer() {
        return this.muya.editor.inlineRenderer;
    }

    protected get autoPairType() {
        return this.blockName;
    }

    get path(): TBlockPath {
        if (this.parent == null)
            return ['text'];

        const { path: pPath } = this.parent;

        return [...pPath, 'text'];
    }

    get text() {
        return this._text;
    }

    set text(text) {
        const oldText = this._text;
        this._text = text;
        const { path } = this;
        if (this.blockName === 'language-input') {
            path.pop();
            path.push(
                'meta',
                this.parent?.blockName === 'diagram-container'
                    ? 'type'
                    : 'lang',
            );
        }

        // dispatch change to modify json state
        if (oldText !== text) {
            const diffs = diff(oldText, text);

            this.jsonState.editOperation(path, diffToTextOp(diffs));
        }
    }

    protected get isCollapsed() {
        const { isCollapsed } = this.getCursor() ?? {};

        return isCollapsed;
    }

    get isContainerBlock() {
        return false;
    }

    constructor(muya: Muya, text: string) {
        super(muya);

        this.tagName = 'span';
        this.classList = ['mu-content'];
        this.attributes = {
            contenteditable: true,
        };
        this._text = text;
        this.isComposed = false;
    }

    /** Whether an IME composition currently owns this content block. */
    get isComposing(): boolean {
        return this.isComposed;
    }

    getAnchor(): Nullable<Parent> {
        return null;
    }

    clickHandler(event: Event): void {
        if (!isMouseEvent(event))
            return;

        requestAnimationFrame(() => {
            if (event.shiftKey && this.selection.anchorBlock !== this)
                return;

            const cursor = this.getCursor();
            if (!cursor)
                return;

            this.setCursor(cursor.start.offset, cursor.end.offset);
        });
    }

    contextMenuHandler(_event: Event): void {
        // Content blocks opt in when they own a contextual editing surface.
    }

    tabHandler(_event: Event): void {
    // Do nothing.
    }

    keyupHandler(_event: Event): void {
    // Do nothing.
    }

    inputHandler(_event: Event): void {
    // Do nothing.
    }

    /**
     * Reconcile a native contenteditable mutation that has happened before its
     * `input` event reaches the editor listener. Chromium can leave that event
     * queued while an IPC tab switch is already being delivered, so flushing
     * only JSONState would otherwise persist the previous text.
     */
    flushPendingInput(): void {
        const domText = this.getDomText();
        if (domText == null || domText === this.text)
            return;

        if (this.isComposed) {
            this.text = domText;
            return;
        }

        // The native selection gives Format/CodeBlockContent the offsets needed
        // by their normal input handlers. Use a plain Event deliberately: the
        // DOM already contains the browser's final text, so auto-pair logic must
        // not apply the same keystroke a second time.
        if (this.getCursor()) {
            this.inputHandler(new Event('input'));
        }
        else {
            // A selection can disappear while a DOM node is being replaced.
            // Preserve the text even in that fallback; the next normal focus
            // operation will restore the caret independently.
            this.text = domText;
        }
    }

    protected getDomText(): string | null {
        return this.domNode?.textContent ?? null;
    }

    backspaceHandler(_event: Event): void {
    // Do nothing.
    }

    enterHandler(_event: Event): void {
    // Do nothing.
    }

    deleteHandler(event: Event): void {
        const { start, end } = this.getCursor()!;
        const { text } = this;
        // Only `languageInputContent` and `codeBlockContent` will call this method.
        if (start.offset === end.offset && start.offset === text.length)
            event.preventDefault();
    }

    arrowHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        const previousContentBlock = this.previousContentInContext();
        const nextContentBlock = this.nextContentInContext();
        const { start, end } = this.getCursor()!;
        const { topOffset, bottomOffset } = Selection.getCursorYOffset(
            this.domNode!,
        );

        // Just do nothing if the cursor is not collapsed or `shiftKey` pressed
        if (start.offset !== end.offset || event.shiftKey)
            return;

        if (
            (event.key === EVENT_KEYS.ArrowUp && topOffset > 0)
            || (event.key === EVENT_KEYS.ArrowDown && bottomOffset > 0)
        ) {
            return;
        }

        const { muya } = this;
        let cursorBlock = null;
        let offset = 0;
        // In RTL the physical Left/Right arrows are visually mirrored, so the
        // cross-block boundary keys swap (offset 0 is the visual right end).
        const isRtl = this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const prevKey = isRtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft;
        const nextKey = isRtl ? EVENT_KEYS.ArrowLeft : EVENT_KEYS.ArrowRight;

        if (
            event.key === EVENT_KEYS.ArrowUp
            || (event.key === prevKey && start.offset === 0)
        ) {
            event.preventDefault();
            event.stopPropagation();

            if (!previousContentBlock) {
                // First block, no previous: ArrowUp moves the caret to the
                // start of the line (offset 0) instead of staying put (#3193).
                // A boundary ArrowLeft has nowhere to go, so leave it. Skip the
                // re-set when the caret is already at offset 0, so a no-op
                // ArrowUp doesn't emit a spurious selection-change or re-render.
                if (event.key === EVENT_KEYS.ArrowUp && start.offset !== 0)
                    this.setCursor(0, 0, true);

                return;
            }

            cursorBlock = previousContentBlock;
            offset = previousContentBlock.text.length;
        }
        else if (
            event.key === EVENT_KEYS.ArrowDown
            || (event.key === nextKey && start.offset === this.text.length)
        ) {
            event.preventDefault();
            event.stopPropagation();
            if (nextContentBlock) {
                cursorBlock = nextContentBlock;
            }
            // Only append a trailing paragraph when the last block has content.
            // Otherwise ArrowDown in an already-empty last paragraph would keep
            // creating empty paragraphs on every keypress (#3520).
            else if (this.text.length > 0) {
                const newNodeState = {
                    name: 'paragraph',
                    text: '',
                };
                const newNode = ScrollPage.loadBlock(newNodeState.name).create(
                    muya,
                    newNodeState,
                );
                // Creating the trailing paragraph is a structural keyboard
                // action (e.g. ArrowDown out of a final fenced code block), so
                // it must not coalesce with the preceding text edit.
                muya.editor.history.cutoff();
                this.scrollPage?.append(newNode, 'user');
                cursorBlock = newNode.children.head;
            }
            if (cursorBlock)
                offset = adjustOffset(0, cursorBlock, event);
        }

        if (cursorBlock) {
            this.update();
            cursorBlock.setCursor(offset, offset, true);
        }
    }

    override createDomNode() {
        super.createDomNode();
        if (this.domNode)
            this.update();
    }

    /**
     * Get cursor if selection is in this block.
     */
    getCursor(): IContentCursor | null {
        const selection = this.selection.getSelection();
        if (selection == null)
            return null;

        const {
            anchor,
            focus,
            isCollapsed,
            isSelectionInSameBlock, // This is always be true.
            direction,
            type,
        } = selection;

        if (anchor.block !== this || focus.block !== this)
            return null;

        return {
            start: {
                offset: Math.min(anchor.offset, focus.offset),
            },
            end: {
                offset: Math.max(anchor.offset, focus.offset),
            },
            anchor,
            focus,
            isCollapsed,
            isSelectionInSameBlock,
            direction,
            type,
        };
    }

    /**
     * Set cursor at the special position
     * @param {number} begin
     * @param {number} end
     * @param {boolean} needUpdate
     */
    setCursor(begin: number, end: number, needUpdate = false) {
        const path = this.path;
        this.scrollPage?.ensureVirtualSelectionRange?.(path, path);
        const anchor = { offset: begin, block: this, path };
        const focus = { offset: end, block: this, path };

        if (needUpdate)
            this.update({ anchor, focus, block: this });

        this.muya.editor.activeContentBlock = this;

        this.selection.setSelection(anchor, focus);
    }

    update(_cursor?: IRenderCursor, _highlights: IHighlight[] = []) {
        const { text } = this;
        this.domNode!.innerHTML = `<span class="mu-syntax-text">${text}</span>`;
    }

    composeHandler(event: Event) {
        if (event.type === 'compositionstart') {
            this.isComposed = true;
        }
        else if (event.type === 'compositionend') {
            this.isComposed = false;
            // Because the compose event will not cause `input` event, So need call `inputHandler` by ourself
            this.inputHandler(event);
        }
    }

    /**
     * used in input handler
     * @param {input event} event
     */
    autoPair(
        event: Event,
        text: string,
        start: INodeOffset,
        end: INodeOffset,
        isInInlineMath = false,
        isInInlineCode = false,
        type = 'format',
    ) {
    // TODO: @JOCS, remove use this selection directly.
        const { anchor, focus } = this.selection;
        const oldStart = anchor && focus
            ? anchor.offset <= focus.offset
                ? anchor
                : focus
            : null;
        let needRender = false;

        // The event will not be input event, when click task list item input element.
        // CompositionEvent is the one intentional exception: the composition
        // handler invokes inputHandler itself after the IME commits, and native
        // CompositionEvent instances do not expose `inputType`.
        if ((!isInputEvent(event) && event.type !== 'compositionend') || !oldStart)
            return { text, needRender };

        if (this.text !== text) {
            if (start.offset === end.offset && event.type === 'input') {
                const collapsed = collapsedInputAutoPair(event as InputEvent, text, start, end, {
                    blockText: this.text,
                    options: this.muya.options,
                    isInInlineMath,
                    isInInlineCode,
                    type,
                });
                text = collapsed.text;
                needRender = collapsed.needRender || needRender;
            }

            text = lineBreakAutoPair(event, text, start, end, oldStart, this.text);
        }

        return { text, needRender };
    }

    protected insertTab() {
        const { muya, text } = this;
        const { tabSize } = muya.options;
        const tabCharacter = String.fromCharCode(32).repeat(tabSize);
        const { start, end } = this.getCursor()!;

        if (this.isCollapsed) {
            this.text
                = text.substring(0, start.offset)
                    + tabCharacter
                    + text.substring(end.offset);
            const offset = start.offset + tabCharacter.length;

            this.setCursor(offset, offset, true);
        }
    }

    /**
     * Replace the word at/around the current cursor with `replacement`.
     *
     * Used by the desktop spell checker: right
     * clicking a misspelled word selects the whole word via Chromium, and
     * choosing a suggestion replaces it inline. `extractWord` uses
     * VSCode-derived word boundaries.
     *
     * Unsafe: the caller asserts that exactly the word `word` is selected. If
     * the word found at the cursor does not match `word` the call is a no-op
     * (returns false) — this guards against a Chromium selection mismatch.
     *
     * @param word The expected word at the cursor; the whole word must be selected.
     * @param replacement The replacement text.
     * @returns True when the replacement was applied.
     */
    replaceCurrentWordInlineUnsafe(word: string, replacement: string): boolean {
        const cursor = this.getCursor();
        if (cursor == null)
            return false;

        const { text } = this;
        // Use the start offset of the (possibly whole-word) selection as the
        // probe point.
        const wordInfo = extractWord(text, cursor.start.offset);
        if (wordInfo == null)
            return false;

        const { left, right, word: selectedWord } = wordInfo;
        if (selectedWord !== word)
            return false;

        // Reuse the text setter so the change dispatches a json edit op.
        this.text = text.substring(0, left) + replacement + text.substring(right);

        const offset = left + replacement.length;
        this.setCursor(offset, offset, true);

        return true;
    }

    keydownHandler = (event: Event) => {
        if (!isKeyboardEvent(event))
            return;

        if (this.muya.ui.handleContentKeydown(event))
            return;

        // Native Ctrl/Cmd+Home/End only sees the currently mounted DOM. Under
        // top-level virtualization that would stop at the render-window edge
        // instead of the logical document boundary. Resolve the destination
        // from the block tree, let setCursor() reveal/pin it, then scroll the
        // newly mounted endpoint into view.
        if (
            (event.ctrlKey || event.metaKey)
            && !event.altKey
            && !event.shiftKey
            && (event.key === 'Home' || event.key === 'End')
        ) {
            // End must stop at the last *visible* content: the trailing section
            // can be collapsed, and its body cannot hold a cursor.
            const target = event.key === 'Home'
                ? this.scrollPage?.firstVisibleContentInDescendant()
                : this.scrollPage?.lastVisibleContentInDescendant();

            if (target) {
                this.muya.editor.history.closeCurrentOperation();
                event.preventDefault();
                event.stopPropagation();
                const offset = event.key === 'Home'
                    ? 0
                    : target.text.length;
                target.setCursor(offset, offset, true);
                target.domNode?.scrollIntoView({
                    block: event.key === 'Home'
                        ? 'start'
                        : 'end',
                });
                return;
            }
        }

        if (
            event.altKey
            && !event.ctrlKey
            && !event.metaKey
            && !event.shiftKey
            && (event.key === EVENT_KEYS.ArrowUp || event.key === EVENT_KEYS.ArrowDown)
        ) {
            if (this.isComposed || event.isComposing)
                return;
            if (this.blockName === 'table.cell.content') {
                this.arrowHandler(event);
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            moveLineOrBlock(this, event.key === EVENT_KEYS.ArrowUp
                ? 'up'
                : 'down');
            return;
        }

        if (this._wrapSelectionWithAutoPair(event))
            return;

        switch (event.key) {
            case EVENT_KEYS.Backspace:
                this.backspaceHandler(event);
                break;

            case EVENT_KEYS.Delete:
                this.deleteHandler(event);
                break;

            case EVENT_KEYS.Enter:
                if (!this.isComposed) {
                    this.muya.editor.history.runUserOperation(() => {
                        this.enterHandler(event);
                    });
                }

                break;

            case EVENT_KEYS.ArrowUp: // fallthrough

            case EVENT_KEYS.ArrowDown: // fallthrough

            case EVENT_KEYS.ArrowLeft: // fallthrough

            case EVENT_KEYS.ArrowRight: // fallthrough
                if (!this.isComposed) {
                    this.muya.editor.history.closeCurrentOperation();
                    this.arrowHandler(event);
                }

                break;

            case EVENT_KEYS.Tab:
                if (!this.isComposed) {
                    this.muya.editor.history.runUserOperation(() => {
                        this.tabHandler(event);
                    });
                }

                break;
            default:
                break;
        }
    };

    private _wrapSelectionWithAutoPair(event: KeyboardEvent) {
        if (
            this.isComposed
            || event.defaultPrevented
            || event.ctrlKey
            || event.metaKey
            || event.altKey
        ) {
            return false;
        }

        const cursor = this.getCursor();
        if (!cursor || cursor.start.offset === cursor.end.offset)
            return false;

        const pair = selectionPairForKey(event.key, this.muya.options, this.autoPairType);
        if (!pair)
            return false;

        event.preventDefault();
        event.stopPropagation();
        this.muya.editor.history.markInputBoundary('insertText', event.key);

        const { start, end } = cursor;
        const selectedText = this.text.substring(start.offset, end.offset);
        const wrappedText = `${pair.open}${selectedText}${pair.close}`;
        this.text
            = this.text.substring(0, start.offset)
                + wrappedText
                + this.text.substring(end.offset);

        const selectionStart = start.offset + pair.open.length;
        const selectionEnd = selectionStart + selectedText.length;
        this.setCursor(selectionStart, selectionEnd, true);

        return true;
    }

    blurHandler() {
        this.scrollPage?.handleBlurFromContent(this);
    }

    focusHandler() {
        this.scrollPage?.handleFocusFromContent(this);
    }

    getAncestors() {
        const ancestors = [];
        let block = this.parent;

        while (block && block.isParent && block.isParent()) {
            ancestors.push(block);
            block = block.parent;
        }

        return ancestors;
    }

    override remove(source = 'user') {
        super.remove(source);

        return this;
    }
}

export default Content;
