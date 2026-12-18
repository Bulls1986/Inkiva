import type Content from '../block/base/content';
import type TreeNode from '../block/base/treeNode';
import type HTMLPreview from '../block/commonMark/html/htmlPreview';
import type { IHighlight } from '../inlineRenderer/types';
import type { Muya } from '../muya';
import type { IMatch } from './types';
import { DEFAULT_SEARCH_OPTIONS } from '../config';
import { buildRegexValue, createSearchMatcher } from '../utils/search';

const SEARCH_SLICE_BUDGET_MS = 4;

function getSearchTime() {
    return typeof performance !== 'undefined'
        ? performance.now()
        : Date.now();
}

export class Search {
    private _value: string = '';
    public matches: IMatch[] = [];
    public index: number = -1;
    private _searchGeneration = 0;
    private _matchesByBlock = new Map<Content, IMatch[]>();

    get value() {
        return this._value;
    }

    private get _scrollPage() {
        return this._muya.editor.scrollPage;
    }

    constructor(private _muya: Muya) {}

    // Drop match state when the document is replaced (e.g. a tab switch), so
    // stale matches don't reference the previous document's blocks (#1932).
    reset() {
        this._searchGeneration += 1;
        this._value = '';
        this._scrollPage?.setVirtualRevealPath(null);
        this.matches = [];
        this.index = -1;
        this._matchesByBlock.clear();
    }

    private _appendMatchesToBlockIndex(matches: readonly IMatch[]) {
        for (let i = 0; i < matches.length; i += 1) {
            const match = matches[i];
            const existing = this._matchesByBlock.get(match.block);
            if (existing)
                existing.push(match);
            else
                this._matchesByBlock.set(match.block, [match]);
        }
    }

    private _expandHtmlPreviewForMatch(block: Content) {
        let ancestor = block.parent;
        while (ancestor) {
            if (ancestor.blockName === 'html-block') {
                const preview = ancestor.attachments?.head;
                if (preview?.blockName === 'html-preview')
                    (preview as HTMLPreview).expandDetailsForMatch();
                break;
            }
            ancestor = ancestor.parent;
        }
    }

    private _applyBlockHighlights(
        block: Content,
        blockMatches: readonly IMatch[],
        activeMatch: IMatch | undefined,
        isClear = false,
    ) {
        let isActive = false;
        const highlights: IHighlight[] = [];
        if (!isClear) {
            for (let i = 0; i < blockMatches.length; i += 1) {
                const match = blockMatches[i];
                const active = match === activeMatch;
                if (active)
                    isActive = true;
                highlights.push({ start: match.start, end: match.end, active });
            }
        }

        const activating = isActive && !isClear;
        if (activating)
            this._scrollPage?.setVirtualRevealPath(block.path);

        // Virtualized documents keep the complete logical Content tree but
        // may intentionally leave offscreen blocks without DOM. Preserve
        // their logical match ranges and only render highlights once the
        // block is materialized. The active Find target is special: mount
        // it first so focus/caret/highlight continue to use native DOM
        // Selection semantics.
        if (!block.domNode && activating)
            this._scrollPage?.ensureVirtualSelectionRange(block.path, block.path);
        if (block.domNode) {
            block.update(undefined, isClear
                ? []
                : highlights);
        }

        if (block.parent?.active && !isActive)
            block.blurHandler();

        if (activating) {
            this._expandHtmlPreviewForMatch(block);
            block.focusHandler();
        }
    }

    private _updateAffectedMatchBlocks(
        prevMatch: IMatch | undefined,
        nextMatch: IMatch | undefined,
    ) {
        if (prevMatch?.block && prevMatch.block !== nextMatch?.block) {
            const prevMatches = this._matchesByBlock.get(prevMatch.block) ?? [prevMatch];
            this._applyBlockHighlights(prevMatch.block, prevMatches, nextMatch, false);
        }
        if (nextMatch?.block) {
            const nextMatches = this._matchesByBlock.get(nextMatch.block) ?? [nextMatch];
            this._applyBlockHighlights(nextMatch.block, nextMatches, nextMatch, false);
        }
    }

    private _updateMatchHighlights(matches: readonly IMatch[], isClear = false) {
        const activeMatch = this.matches[this.index];
        const len = matches.length;
        const matchesMap = new Map<Content, IMatch[]>();

        for (let i = 0; i < len; i++) {
            const match = matches[i];
            const { block } = match;
            const grouped = matchesMap.get(block);
            if (grouped)
                grouped.push(match);
            else
                matchesMap.set(block, [match]);
        }

        for (const [block, blockMatches] of matchesMap.entries())
            this._applyBlockHighlights(block, blockMatches, activeMatch, isClear);
    }

    private _updateMatches(isClear = false) {
        if (isClear)
            this._scrollPage?.setVirtualRevealPath(null);
        this._updateMatchHighlights(this.matches, isClear);
    }

    private _innerReplace(matches: IMatch[], value: string) {
        if (!matches.length)
            return;

        let tempText = '';
        let lastBlock = matches[0].block;
        let lastEnd = 0;

        for (const match of matches) {
            const { start, end, block } = match;
            if (lastBlock !== block) {
                if (lastBlock)
                    lastBlock.text = tempText + lastBlock.text.substring(lastEnd);

                tempText = '';
                lastEnd = 0;
                lastBlock = block;
            }

            tempText += block.text.substring(lastEnd, start);
            tempText += value;
            lastEnd = end;
        }

        lastBlock.text = tempText + lastBlock.text.substring(lastEnd);
    }

    replace(replaceValue: string, opt = { isSingle: true, isRegexp: false }) {
        const { isSingle, isRegexp, ...rest } = opt;
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, rest);
        const { matches, index } = this;
        const value = this._value;

        if (matches.length) {
            if (isRegexp)
                replaceValue = buildRegexValue(matches[index], replaceValue);

            if (isSingle) {
                // replace one
                this._innerReplace([matches[index]], replaceValue);
            }
            else {
                // replace all
                this._innerReplace(matches, replaceValue);
            }
            const highlightIndex = index < matches.length - 1
                ? index
                : index - 1;

            this.search(value, {
                ...options,
                highlightIndex: isSingle
                    ? highlightIndex
                    : -1,
            });
        }

        return this;
    }

    /**
     * Find preview or next value, and highlight it.
     * @param {string} action : previous or next.
     */
    find(action: 'previous' | 'next'): this {
        const { matches } = this;
        const prevIndex = this.index;
        let index = prevIndex;
        const len = matches.length;

        if (!len)
            return this;

        index = action === 'next'
            ? index + 1
            : index - 1;

        if (index < 0)
            index = len - 1;

        if (index >= len)
            index = 0;

        this.index = index;
        this._updateAffectedMatchBlocks(matches[prevIndex], matches[index]);

        return this;
    }

    /**
     * Search value in current document.
     * @param {string} value
     * @param {object} opts
     */
    search(value: string, opts = {}) {
        this._searchGeneration += 1;
        const matches: IMatch[] = [];
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, opts);
        const { highlightIndex, selectHighlight } = options;
        const matcher = value
            ? createSearchMatcher(value, options)
            : null;
        let index = -1;

        // The currently active match, captured before it is cleared below, so a
        // `selectHighlight` request can drop the cursor back onto it when the
        // new search has no match of its own (e.g. closing the search bar).
        const prevActiveMatch = this.matches[this.index];

        // Empty last search.
        this._updateMatches(true);
        this._matchesByBlock.clear();

        // Highlight current search.
        if (matcher) {
            this._scrollPage?.depthFirstTraverse((block: TreeNode) => {
                if (block.isContent()) {
                    const { text } = block;
                    if (text && typeof text === 'string') {
                        const strMatches = matcher(text);
                        matches.push(
                            ...strMatches.map(({ index, match, subMatches }) => {
                                return {
                                    block,
                                    start: index,
                                    end: index + match.length,
                                    match,
                                    subMatches,
                                };
                            }),
                        );
                    }
                }
            });
        }

        if (highlightIndex !== -1) {
            // If set the highlight index, then highlight the highlighIndex
            index = highlightIndex;
        }
        else if (matches.length) {
            // highlight the first word that matches.
            index = 0;
        }

        Object.assign(this, { _value: value, matches, index });
        this._appendMatchesToBlockIndex(matches);

        this._updateMatches();

        // Restore the editor cursor onto the active match. Mirrors muyajs's
        // `render(selectHighlight)` -> `setCursor()` path: closing the search
        // bar empties the search with `selectHighlight`, which must place the
        // cursor where the highlight was so the user can keep typing there.
        if (selectHighlight) {
            const activeMatch = matches[index] ?? prevActiveMatch;
            if (activeMatch) {
                const { block, start, end } = activeMatch;
                block.setCursor(start, end, true);
            }
        }

        return this;
    }

    searchAsync(
        value: string,
        opts = {},
        onUpdate?: (search: Search) => void,
    ): Promise<this> {
        if (!value) {
            const result = this.search(value, opts);
            onUpdate?.(result);
            return Promise.resolve(result);
        }

        const generation = ++this._searchGeneration;
        const options = Object.assign({}, DEFAULT_SEARCH_OPTIONS, opts);
        const { highlightIndex, selectHighlight } = options;
        const matcher = createSearchMatcher(value, options);
        const previousActiveMatch = this.matches[this.index];

        this._updateMatches(true);
        this._matchesByBlock.clear();
        this._value = value;
        this.matches = [];
        this.index = -1;

        const root = this._scrollPage;
        if (!root) {
            onUpdate?.(this);
            return Promise.resolve(this);
        }

        if (!matcher) {
            onUpdate?.(this);
            return Promise.resolve(this);
        }

        // Search highlights live Content nodes, so it must not traverse the
        // partial tree while a large document is still being progressively
        // mounted. Waiting here keeps the async API complete without forcing
        // the initial editor paint to construct every block.
        return root.whenRenderComplete().then(() => new Promise<this>((resolve) => {
            const stack: TreeNode[] = [root];
            let firstBatchPublished = false;
            let settled = false;

            const finish = () => {
                if (settled)
                    return;
                settled = true;
                resolve(this);
            };

            let processSlice: () => void;
            const schedule = () => {
                setTimeout(processSlice, 0);
            };

            processSlice = () => {
                if (generation !== this._searchGeneration) {
                    finish();
                    return;
                }

                const startedAt = getSearchTime();
                const sliceMatches: IMatch[] = [];
                let visited = 0;

                while (
                    stack.length > 0
                    && (visited === 0 || getSearchTime() - startedAt < SEARCH_SLICE_BUDGET_MS)
                ) {
                    const node = stack.pop();
                    if (!node)
                        continue;

                    visited += 1;
                    if (node.isParent()) {
                        const children: TreeNode[] = [];
                        node.children.forEach(child => children.push(child));
                        for (let i = children.length - 1; i >= 0; i -= 1) {
                            const child = children[i];
                            if (child)
                                stack.push(child);
                        }
                    }

                    if (!node.isContent())
                        continue;

                    const { text } = node;
                    if (!text || typeof text !== 'string')
                        continue;

                    const strMatches = matcher(text);
                    sliceMatches.push(
                        ...strMatches.map(({ index, match, subMatches }) => ({
                            block: node,
                            start: index,
                            end: index + match.length,
                            match,
                            subMatches,
                        })),
                    );
                }

                if (sliceMatches.length > 0) {
                    this.matches.push(...sliceMatches);
                    this._appendMatchesToBlockIndex(sliceMatches);
                    if (this.index < 0)
                        this.index = 0;
                    this._updateMatchHighlights(sliceMatches);
                    if (!firstBatchPublished) {
                        firstBatchPublished = true;
                        onUpdate?.(this);
                    }
                }
                else if (!firstBatchPublished) {
                    firstBatchPublished = true;
                    onUpdate?.(this);
                }

                if (stack.length > 0) {
                    schedule();
                    return;
                }

                const previousIndex = this.index;
                if (highlightIndex !== -1)
                    this.index = highlightIndex;

                if (highlightIndex !== -1 && previousIndex !== this.index) {
                    this._updateAffectedMatchBlocks(
                        this.matches[previousIndex],
                        this.matches[this.index],
                    );
                }

                if (selectHighlight) {
                    const activeMatch = this.matches[this.index] ?? previousActiveMatch;
                    if (activeMatch) {
                        const { block, start, end } = activeMatch;
                        block.setCursor(start, end, true);
                    }
                }

                onUpdate?.(this);
                finish();
            };

            schedule();
        }));
    }
}
