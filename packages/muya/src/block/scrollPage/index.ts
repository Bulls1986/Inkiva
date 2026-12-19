import type { Muya } from '../../muya';
import type { TState } from '../../state/types';
import type { Nullable } from '../../types';
import type Content from '../base/content';
import type TreeNode from '../base/treeNode';
import type { IConstructor, TBlockPath } from '../types';
import { BLOCK_DOM_PROPERTY, VIRTUAL_BLOCK_MOUNT_EVENT } from '../../config';
import { stableSlug } from '../../state/getTOC';
import { computeHeadingNumbers } from '../../state/headingNumbering';
import { deepClone, isHTMLElement, isMouseEvent } from '../../utils';
import { findScrollContainer } from '../../utils/dom';
import logger from '../../utils/logger';
import Parent from '../base/parent';
import { withDeferredBlockDomCreation } from '../base/treeNode';
import HeadingCollapseToggle from '../commonMark/headingCollapseToggle';

const debug = logger('scrollpage:');

interface IBlurFocus {
    blur: Nullable<Content>;
    focus: Nullable<Content>;
}

interface IScrollPageCreateOptions {
    cloneBlocksOnMount?: boolean;
    progressiveStartDelayMs?: number;
}

export interface IDocumentSurface {
    revealBlock: (index: number, options?: { viewportOffset?: number }) => boolean;
    getBlockOffset: (index: number) => number | null;
    isWindowed: () => boolean;
    prepareForNavigation: () => void;
}

/**
 * Collapse state uses a document-position key rather than a runtime block id so
 * a later cross-session persistence layer can store and match it. The key is
 * the heading's GitHub slug plus its duplicate occurrence (for example
 * `intro` and `intro-1`), matching the outline's stable key convention.
 */
export interface IHeadingCollapseState {
    key: string;
    level: number;
    collapsed: boolean;
    collapsible: boolean;
}

interface IHeadingSection {
    block: Parent;
    index: number;
    end: number;
    level: number;
    hasContent: boolean;
}

// Constructing and parsing every inline content node before the browser gets a
// paint makes a large document look frozen even though the first screen only
// needs a small prefix. Keep ordinary documents on the existing synchronous
// path and progressively mount larger documents after the first paint.
export const PROGRESSIVE_RENDER_THRESHOLD = 200;
export const PROGRESSIVE_RENDER_INITIAL_BLOCKS = 32;
const PROGRESSIVE_RENDER_CHUNK_BUDGET_MS = 8;
const DETACHED_BLOCK_DISPOSAL_BUDGET_MS = 4;
// Keep at most one detached tree queued for idle disposal so rapid document
// switches dispose older detached blocks before they survive into Old Space.
const MAX_PENDING_DETACHED_BATCHES = 1;
export const INITIAL_PROGRESSIVE_RENDER_START_DELAY_MS = 100;
// The progressive tail is idle-scheduled below, so a fixed tab-switch delay
// only leaves useful work pending long enough to collide with the next action.
// Keep the exported contract for the desktop caller, but let the scheduler
// decide when the main thread is actually available.
export const CONTENT_SWITCH_PROGRESSIVE_RENDER_START_DELAY_MS = 0;
const PROGRESSIVE_RENDER_LINE_HEIGHT_PX = 24;
const VIRTUAL_RENDERER_PROTOTYPE_FLAG = '__INKIVA_VIRTUAL_RENDERER_PROTOTYPE__';
const VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX = 720;
const VIRTUAL_RENDERER_OVERSCAN_VIEWPORTS = 1;
export const VIRTUAL_RENDERER_SEGMENT_BLOCKS = 64;

interface IVirtualRendererPrototypeGlobal {
    __INKIVA_VIRTUAL_RENDERER_PROTOTYPE__?: boolean;
}

interface IVirtualizationSnapshot {
    enabled: boolean;
    totalBlocks: number;
    mountedBlocks: number;
    materializedBlocks: number;
    retainedDetachedDomBlocks: number;
    pendingDetachedBlocks: number;
    windowStart: number;
    windowEnd: number;
    beforeHeight: number;
    afterHeight: number;
    totalEstimatedHeight: number;
    viewportHeight: number;
    renderCacheEntries: number;
    segmentSize: number;
    totalSegments: number;
    mountedSegments: number;
    windowStartSegment: number;
    windowEndSegment: number;
    geometryRevision: number;
}

interface IVirtualRange {
    start: number;
    end: number;
}

interface IVirtualBlockMeasurementEntry {
    target: Element;
}

interface IVirtualGeometryInvalidation {
    reason: 'mounted-block-resized';
    generation: number;
    entries: readonly ResizeObserverEntry[];
}

class VirtualOffsetIndex {
    private _values: number[] = [];
    private _tree: number[] = [0];

    clear(): void {
        this._values = [];
        this._tree = [0];
    }

    reset(values: readonly number[]): void {
        this._values = [...values];
        this._tree = Array.from<number>({ length: values.length + 1 }).fill(0);
        for (let index = 0; index < values.length; index += 1) {
            const treeIndex = index + 1;
            this._tree[treeIndex] += values[index] ?? 0;
            const parent = treeIndex + (treeIndex & -treeIndex);
            if (parent < this._tree.length)
                this._tree[parent] += this._tree[treeIndex] ?? 0;
        }
    }

    update(index: number, value: number): void {
        if (index < 0 || index >= this._values.length)
            return;
        const previous = this._values[index] ?? 0;
        const delta = value - previous;
        if (Math.abs(delta) < 0.0001)
            return;
        this._values[index] = value;
        for (let treeIndex = index + 1; treeIndex < this._tree.length; treeIndex += treeIndex & -treeIndex)
            this._tree[treeIndex] = (this._tree[treeIndex] ?? 0) + delta;
    }

    offsetAt(index: number): number {
        let treeIndex = Math.max(0, Math.min(index, this._values.length));
        let sum = 0;
        while (treeIndex > 0) {
            sum += this._tree[treeIndex] ?? 0;
            treeIndex -= treeIndex & -treeIndex;
        }
        return sum;
    }

    total(): number {
        return this.offsetAt(this._values.length);
    }

    indexAtOffset(offset: number): number {
        if (this._values.length === 0)
            return 0;
        const target = Math.max(0, Math.min(offset, this.total()));
        let index = 0;
        let prefix = 0;
        let bit = 1;
        while ((bit << 1) <= this._values.length)
            bit <<= 1;
        for (; bit > 0; bit >>= 1) {
            const next = index + bit;
            if (next <= this._values.length && prefix + (this._tree[next] ?? 0) <= target) {
                index = next;
                prefix += this._tree[next] ?? 0;
            }
        }
        return Math.min(index, this._values.length - 1);
    }
}

function shouldUseVirtualization(muya: Muya): boolean {
    const prototypeGlobal = globalThis as typeof globalThis & IVirtualRendererPrototypeGlobal;
    return muya.options.virtualizeLargeDocuments === true
        || prototypeGlobal[VIRTUAL_RENDERER_PROTOTYPE_FLAG] === true;
}

function canDeferVirtualStateDom(state: TState): boolean {
    if (state.name !== 'paragraph' && state.name !== 'atx-heading')
        return false;

    const text = 'text' in state && typeof state.text === 'string'
        ? state.text
        : '';
    return !/!\[|<img\b/i.test(text);
}

interface IIdleDeadline {
    timeRemaining: () => number;
}

type TIdleCallback = (deadline?: IIdleDeadline) => void;

interface IIdleScheduler {
    requestIdleCallback?: (callback: TIdleCallback) => number;
    cancelIdleCallback?: (handle: number) => void;
}

const idleScheduler = (): IIdleScheduler => globalThis as typeof globalThis & IIdleScheduler;

const MAX_RENDER_CACHE_ENTRIES = 2;

interface IRenderedCacheEntry {
    state: TState[];
    stateSignature: string | null;
    blocks: Parent[];
    mountedCount: number;
    cloneBlocks: boolean;
}

function stateSignature(state: TState[]): string | null {
    try {
        return JSON.stringify(state) ?? null;
    }
    catch {
        return null;
    }
}

function estimateStateHeight(state: TState, viewportWidth?: number): number {
    if ('text' in state) {
        const text = state.text || '';
        let explicitLines = 1;
        for (const character of text) {
            if (character === '\n')
                explicitLines += 1;
        }
        // The original 88-char estimate roughly matches an ~880px editor line.
        // Scale it with the live viewport width for virtualized documents so a
        // responsive width change invalidates offscreen spacer geometry instead
        // of preserving stale heights from the previous layout.
        const estimatedCharsPerLine = viewportWidth
            ? Math.max(24, Math.min(160, Math.floor((viewportWidth / 880) * 88)))
            : 88;
        const lines = Math.max(1, explicitLines, Math.ceil(text.length / estimatedCharsPerLine));

        if (state.name === 'page-break')
            return 48;
        if (state.name === 'diagram')
            return 192;
        if (state.name === 'code-block' || state.name === 'math-block')
            return Math.max(PROGRESSIVE_RENDER_LINE_HEIGHT_PX, lines * 20 + 16);

        return lines * PROGRESSIVE_RENDER_LINE_HEIGHT_PX;
    }

    if ('children' in state && Array.isArray(state.children)) {
        const children = state.children as TState[];
        const childrenHeight = children.reduce(
            (height, child) => height + estimateStateHeight(child, viewportWidth),
            0,
        );
        return Math.max(PROGRESSIVE_RENDER_LINE_HEIGHT_PX, childrenHeight);
    }

    return PROGRESSIVE_RENDER_LINE_HEIGHT_PX;
}

function estimateStatesHeight(states: TState[], startIndex = 0): number {
    let height = 0;
    for (let index = startIndex; index < states.length; index += 1)
        height += estimateStateHeight(states[index]);

    return height;
}

interface IVirtualTypography {
    fontSize: number;
    lineHeight: number;
    paragraphSpacing: number;
}

const HEADING_FONT_SCALE: Record<number, number> = {
    1: 2,
    2: 1.5,
    3: 1.35,
    4: 1.2,
    5: 1.05,
    6: 1,
};

function estimateVirtualTextLines(
    text: string,
    viewportWidth: number | undefined,
    fontScale = 1,
): number {
    let explicitLines = 1;
    for (const character of text) {
        if (character === '\n')
            explicitLines += 1;
    }

    // The editor reserves 50px on each horizontal side. Keep the same
    // 88 chars / 880px heuristic as progressive rendering, but apply it to the
    // actual text column and scale for larger heading glyphs.
    const textWidth = viewportWidth
        ? Math.max(120, viewportWidth - 100)
        : 780;
    const estimatedCharsPerLine = Math.max(
        16,
        Math.min(160, Math.floor(((textWidth / 880) * 88) / fontScale)),
    );
    return Math.max(1, explicitLines, Math.ceil(text.length / estimatedCharsPerLine));
}

function virtualHeadingLevel(state: TState): number | null {
    if (state.name !== 'atx-heading' && state.name !== 'setext-heading')
        return null;
    const level = Number((state as { meta?: { level?: unknown } }).meta?.level);
    return Number.isInteger(level) && level >= 1 && level <= 6
        ? level
        : 1;
}

function estimateVirtualBlockBoxHeight(
    state: TState,
    viewportWidth: number | undefined,
    typography: IVirtualTypography,
): number {
    const headingLevel = virtualHeadingLevel(state);
    if (headingLevel !== null) {
        const scale = HEADING_FONT_SCALE[headingLevel] ?? 1;
        const lines = estimateVirtualTextLines(
            'text' in state
                ? state.text || ''
                : '',
            viewportWidth,
            scale,
        );
        return Math.max(
            typography.fontSize * scale * 1.3,
            lines * typography.fontSize * scale * 1.3,
        );
    }

    if (state.name === 'paragraph' && 'text' in state) {
        const lines = estimateVirtualTextLines(state.text || '', viewportWidth);
        return Math.max(
            typography.fontSize * typography.lineHeight,
            lines * typography.fontSize * typography.lineHeight,
        );
    }

    if (state.name === 'page-break')
        return 28;

    return estimateStateHeight(state, viewportWidth);
}

function virtualBlockMargins(
    state: TState,
    typography: IVirtualTypography,
): { top: number; bottom: number } {
    const headingLevel = virtualHeadingLevel(state);
    if (headingLevel !== null) {
        const headingFontSize = typography.fontSize * (HEADING_FONT_SCALE[headingLevel] ?? 1);
        return {
            top: 1.3 * headingFontSize,
            bottom: (headingLevel === 1
                ? 0.15
                : 0.2) * headingFontSize,
        };
    }

    if (state.name === 'paragraph') {
        const margin = typography.paragraphSpacing * typography.fontSize;
        return { top: margin, bottom: margin };
    }

    if (state.name === 'page-break')
        return { top: 20, bottom: 20 };

    const margin = 0.75 * typography.fontSize;
    return { top: margin, bottom: margin };
}

function estimateVirtualBlockAdvance(
    states: TState[],
    index: number,
    viewportWidth: number | undefined,
    typography: IVirtualTypography,
): number {
    const state = states[index];
    if (!state)
        return 0;

    const boxHeight = estimateVirtualBlockBoxHeight(state, viewportWidth, typography);
    const currentMargins = virtualBlockMargins(state, typography);
    const next = states[index + 1];

    if (!next)
        return boxHeight + currentMargins.bottom;

    const nextMargins = virtualBlockMargins(next, typography);
    // Adjacent positive vertical margins collapse to the larger margin. A
    // paragraph directly after a heading has margin-top reset to zero in CSS.
    const nextTop = virtualHeadingLevel(state) !== null && next.name === 'paragraph'
        ? 0
        : nextMargins.top;
    return boxHeight + Math.max(currentMargins.bottom, nextTop);
}

export class ScrollPage extends Parent implements IDocumentSurface {
    private _blurFocus: IBlurFocus = { blur: null, focus: null };
    private _activeStatusFrames = new Set<number>();
    private _progressiveStates: TState[] | null = null;
    private _progressiveIndex = 0;
    private _progressiveFrameId: number | null = null;
    private _progressiveIdleCallbackId: number | null = null;
    private _progressiveTimerId: ReturnType<typeof setTimeout> | null = null;
    private _progressiveSpacer: HTMLElement | null = null;
    private _progressiveRemainingHeight = 0;
    private _progressiveGeneration = 0;
    private _progressiveCompletion: Promise<void> | null = null;
    private _resolveProgressiveCompletion: (() => void) | null = null;
    private _cloneProgressiveBlocks = false;
    private _virtualizationEnabled = false;
    private _virtualBlocks: Parent[] = [];
    private _virtualBlockIndexes = new Map<Parent, number>();
    private _virtualMountedIndexes = new Set<number>();
    private _virtualMaterializedIndexes = new Set<number>();
    private _virtualStates: TState[] = [];
    private _virtualOffsetIndex = new VirtualOffsetIndex();
    private _virtualSegmentOffsetIndex = new VirtualOffsetIndex();
    private _virtualMeasuredHeights = new Map<number, number>();
    private _virtualGeometryGeneration = 0;
    private _virtualGeometryRevision = 0;
    private _virtualGeometryWidth: number | null = null;
    private _virtualAppliedGeometryRevision = -1;
    private _virtualStructureRevision = 0;
    private _virtualAppliedStructureRevision = -1;
    private _virtualStructureDirty = false;
    private _childIndexCacheDirty = true;
    private _cachedChildrenList: TreeNode[] = [];
    private _cachedChildIndexes = new Map<TreeNode, number>();
    private _virtualWindowStart = 0;
    private _virtualWindowEnd = 0;
    private _virtualRevealIndex: number | null = null;
    private _virtualNavigationTarget: { index: number; viewportOffset: number } | null = null;
    private _virtualBeforeSpacer: HTMLElement | null = null;
    private _virtualGapSpacers: HTMLElement[] = [];
    private _virtualSegmentNodes = new Map<number, HTMLElement>();
    private _virtualAfterSpacer: HTMLElement | null = null;
    private _virtualScrollContainer: HTMLElement | null = null;
    private _virtualScrollHandler: (() => void) | null = null;
    private _virtualScrollEndHandler: (() => void) | null = null;
    private _virtualResizeObserver: ResizeObserver | null = null;
    private _virtualBlockResizeObserver: ResizeObserver | null = null;
    private _virtualBlockMeasurementDeferred = false;
    private _virtualDeferredMeasurementNodes = new Set<HTMLElement>();
    private _virtualScrollHydrationFrameId: number | null = null;
    private _virtualScrollHydrationGeneration = 0;
    private _virtualWindowResizeHandler: (() => void) | null = null;
    private _virtualResizeCorrectionFrameId: number | null = null;
    private _virtualResizeCorrectionGeneration = 0;
    private _virtualResizeCorrectionTarget: number | null = null;
    private _virtualResizeAnchorIndex: number | null = null;
    private _virtualResizeAnchorOffset: number | null = null;
    private _virtualViewportAnchorIndex: number | null = null;
    private _virtualViewportAnchorOffset: number | null = null;
    private _virtualViewportAnchorExact = false;
    private _virtualUserScrollIntent = false;
    private _virtualResizeInteractionHandler: (() => void) | null = null;
    private _virtualLastScrollTop = 0;
    private _virtualLastViewportHeight = VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
    private _collapsedHeadings = new Set<Parent>();
    private _collapsedHeadingKeys = new Set<string>();
    private _collapsedHeadingLevelByKey = new Map<string, number>();
    private _headingSections: IHeadingSection[] = [];
    private _headingSectionBySlug = new Map<string, IHeadingSection>();
    private _headingKeyByBlock = new Map<Parent, string>();
    private _headingStructureSignature = '';
    private _headingStructureDirty = true;
    private _collapseDomApplied = false;
    private _collapseClampRestore: {
        heading: Parent;
        preViewportOffset: number;
        clampedScrollTop: number;
    } | null = null;

    private _hiddenVirtualRanges: IVirtualRange[] = [];

    // The desktop keeps at most two non-active tabs warm. Cache the bounded
    // progressive render window for non-virtualized documents. Virtualized
    // documents deliberately skip this cache so inactive tabs do not retain
    // stale DOM; switching them back rebuilds only the bounded viewport window.
    private _renderCache = new Map<string, IRenderedCacheEntry>();
    private _renderCacheKey: string | null = null;
    private _renderedState: TState[] | null = null;

    // Replacing a large rendered document must not synchronously call
    // `remove()` for every block. Keep detached roots in small background
    // batches so the next document can mount before old resources are
    // released. Batch cursors avoid shifting every remaining item on each
    // disposal, which otherwise turns repeated tab switches into O(n²) work.
    private _detachedBlockBatches: Parent[][] = [];
    private _detachedBatchIndex = 0;
    private _detachedBlockIndex = 0;

    private _detachedDisposalFrameId: number | null = null;
    private _detachedDisposalIdleCallbackId: number | null = null;

    static override blockName = 'scrollpage';

    // Registry of block constructors keyed by their static blockName.
    // Stored as Parent constructors — the overwhelming majority of
    // call sites do `loadBlock(...).create(...).append(child)`, which only
    // makes sense for Parent. Content leaves register themselves through
    // their containing Parent's create flow and don't go through
    // `loadBlock(...).create()` externally.
    private static _registeredBlocks = new Map<string, IConstructor<Parent>>();

    static register(Block: IConstructor<TreeNode>) {
        const { blockName } = Block;
        this._registeredBlocks.set(blockName, Block as IConstructor<Parent>);
    }

    // Returns the registered constructor. Asserts non-undefined for
    // callers (the registry is populated by `registerBlocks()` once at
    // `editor.init()` time, and `loadBlock` runs strictly after init.).
    // Mismatched names hit the warn branch and the caller crashes at
    // `.create()` — matches the original loose contract.
    static loadBlock(blockName: string): IConstructor<Parent> {
        const block = this._registeredBlocks.get(blockName);

        if (!block)
            debug.warn(`block:${blockName} is not existed.`);

        return block as IConstructor<Parent>;
    }

    static create(
        muya: Muya,
        state: TState[],
        options: IScrollPageCreateOptions = {},
    ) {
        const scrollPage = new ScrollPage(muya);
        scrollPage._mountState(
            state,
            options.cloneBlocksOnMount === true,
            options.progressiveStartDelayMs ?? 0,
        );

        scrollPage.parent!.domNode!.appendChild(scrollPage.domNode!);

        return scrollPage;
    }

    override get path() {
        return [];
    }

    constructor(muya: Muya) {
        super(muya);
        // muya is not extends Parent, but it is the parent of scrollPage.
        // ScrollPage is the tree root; widening the base `TreeNode.parent`
        // declaration would ripple to every node, so spell out the boundary.
        // eslint-disable-next-line no-restricted-syntax
        this.parent = muya as unknown as Parent;
        this.tagName = 'div';
        this.classList = ['mu-container'];

        this.createDomNode();
        this._listenDomEvent();
    }

    isProgressiveRenderPending(): boolean {
        return this._progressiveStates !== null;
    }

    protected override childStructureDidMutate(): void {
        this._headingStructureDirty = true;
        this._childIndexCacheDirty = true;
        if (this._virtualizationEnabled)
            this._virtualStructureDirty = true;
    }

    private _ensureChildIndexCache(): void {
        if (!this._childIndexCacheDirty)
            return;
        const list: TreeNode[] = [];
        const indexes = new Map<TreeNode, number>();
        let index = 0;
        let cur = this.children.head;
        const len = this.children.length;
        while (index < len && cur) {
            list.push(cur);
            indexes.set(cur, index);
            index += 1;
            cur = cur.next;
        }
        this._cachedChildrenList = list;
        this._cachedChildIndexes = indexes;
        this._childIndexCacheDirty = false;
    }

    override offset(node: TreeNode): number {
        if (this._virtualizationEnabled && !this._virtualStructureDirty)
            return this._virtualBlockIndexes.get(node as Parent) ?? -1;
        this._ensureChildIndexCache();
        return this._cachedChildIndexes.get(node) ?? -1;
    }

    override find(offset: number): Nullable<TreeNode> {
        if (this._virtualizationEnabled && !this._virtualStructureDirty) {
            return offset >= 0 && offset < this._virtualBlocks.length
                ? this._virtualBlocks[offset]
                : null;
        }
        this._ensureChildIndexCache();
        return offset >= 0 && offset < this._cachedChildrenList.length
            ? this._cachedChildrenList[offset]
            : null;
    }

    protected override get domInsertionAnchor(): Nullable<Node> {
        return this._virtualAfterSpacer ?? this._progressiveSpacer;
    }

    protected override insertChildDomBefore(newNode: Parent, refNode: Nullable<Parent>): void {
        if (!this._virtualizationEnabled) {
            super.insertChildDomBefore(newNode, refNode);
            return;
        }

        const root = this.domNode;
        const childDom = newNode.domNode;
        if (!root || !childDom)
            return;

        const segmentFor = (node: Nullable<Parent>): HTMLElement | null => {
            const dom = node?.domNode;
            const parent = dom?.parentElement;
            return dom && parent?.classList.contains('mu-virtual-segment') && root.contains(dom)
                ? parent
                : null;
        };

        const refSegment = segmentFor(refNode);
        const refDom = refNode?.domNode;
        if (refSegment && refDom) {
            refSegment.insertBefore(childDom, refDom);
            return;
        }

        // `children.insertBefore` has already linked the new node, so `prev`
        // describes the logical predecessor even when the explicit ref sibling
        // is currently dematerialized. Keep the temporary DOM placement beside
        // that mounted predecessor; the next JsonState flush rebuilds segment
        // membership from the authoritative logical order.
        const previous = newNode.prev;
        const previousSegment = segmentFor(previous);
        const previousDom = previous?.domNode;
        if (previousSegment && previousDom) {
            previousSegment.insertBefore(childDom, previousDom.nextSibling);
            return;
        }

        // No mounted virtual neighbor exists. Preserve the historical fallback
        // ahead of the root tail placeholder; once the pending state operation
        // flushes, updateVirtualWindowForViewport places it in the right segment.
        super.insertChildDomBefore(newNode, refNode);
    }

    whenRenderComplete(): Promise<void> {
        return this._progressiveCompletion ?? Promise.resolve();
    }

    override getState() {
        debug.warn('You can never call `getState` in scrollPage');

        return {} as TState;
    }

    private _listenDomEvent() {
        const { eventCenter } = this.muya;
        const { domNode } = this;

        eventCenter.attachDOMEvent(domNode!, 'click', this._clickHandler.bind(this));
    }

    private _createBlocks(state: TState[], cloneBlocks = false): Parent[] {
        // Clone the visible window as one structured-clone operation. Calling
        // structuredClone once per block adds avoidable overhead on the cold
        // path while still cloning the same isolated state boundary.
        const renderStates = cloneBlocks
            ? deepClone(state)
            : state;
        return renderStates.map((block) => {
            return ScrollPage.loadBlock(block.name).create(this.muya, block);
        });
    }

    private _createVirtualBlocks(state: TState[], cloneBlocks = false): Parent[] {
        const renderStates = cloneBlocks
            ? deepClone(state)
            : state;
        return renderStates.map((block) => {
            const create = () => ScrollPage.loadBlock(block.name).create(this.muya, block);
            return canDeferVirtualStateDom(block)
                ? withDeferredBlockDomCreation(create)
                : create();
        });
    }

    private _appendBlocks(blocks: Parent[], beforeSpacer = false): void {
        if (blocks.length === 0)
            return;

        const fragment = document.createDocumentFragment();

        blocks.forEach((block) => {
            block.parent = this;
            fragment.appendChild(block.domNode!);
        });
        this.children.append(...blocks);
        this._childIndexCacheDirty = true;

        if (beforeSpacer && this._progressiveSpacer)
            this.domNode!.insertBefore(fragment, this._progressiveSpacer);
        else
            this.domNode!.appendChild(fragment);
    }

    private _mountBlocks(
        state: TState[],
        beforeSpacer = false,
        cloneBlocks = false,
    ): void {
        this._appendBlocks(this._createBlocks(state, cloneBlocks), beforeSpacer);
    }

    private _mountState(
        state: TState[],
        cloneBlocks = false,
        progressiveStartDelayMs = 0,
    ): void {
        this._renderedState = state;
        if (state.length > PROGRESSIVE_RENDER_THRESHOLD && shouldUseVirtualization(this.muya)) {
            this._mountVirtualization(state, cloneBlocks);
            this._refreshHeadingSections();
            this._syncHeadingCollapseDom();
            return;
        }

        if (state.length <= PROGRESSIVE_RENDER_THRESHOLD) {
            this._mountBlocks(state, false, cloneBlocks);
            this._refreshHeadingSections();
            this._syncHeadingCollapseDom();
            return;
        }

        const initialIndex = Math.min(PROGRESSIVE_RENDER_INITIAL_BLOCKS, state.length);
        this._mountBlocks(state.slice(0, initialIndex), false, cloneBlocks);
        this._startProgressiveRender(state, initialIndex, cloneBlocks, progressiveStartDelayMs);
        this._refreshHeadingSections();
        this._syncHeadingCollapseDom();
    }

    private _mountVirtualization(state: TState[], cloneBlocks: boolean): void {
        this._teardownVirtualization();
        this._virtualizationEnabled = true;
        this._virtualStates = state;
        this._virtualMeasuredHeights.clear();
        this._virtualStructureRevision = 0;
        this._virtualAppliedStructureRevision = -1;
        this._virtualGeometryRevision = 0;
        this._virtualAppliedGeometryRevision = -1;
        this._virtualBlocks = this._createVirtualBlocks(state, cloneBlocks);

        this._virtualBlocks.forEach((block) => {
            block.parent = this;
        });

        this._reindexVirtualBlocks();
        this.children.append(...this._virtualBlocks);
        this._childIndexCacheDirty = true;

        const before = document.createElement('div');
        before.className = 'mu-virtual-render-placeholder mu-virtual-render-placeholder-before';
        before.setAttribute('aria-hidden', 'true');
        before.style.pointerEvents = 'none';
        before.style.userSelect = 'none';
        const after = document.createElement('div');
        after.className = 'mu-virtual-render-placeholder mu-virtual-render-placeholder-after';
        after.setAttribute('aria-hidden', 'true');
        after.style.pointerEvents = 'none';
        after.style.userSelect = 'none';
        this._virtualBeforeSpacer = before;
        this._virtualGapSpacers = [];
        this._virtualSegmentNodes.clear();
        this._virtualAfterSpacer = after;
        this.domNode!.replaceChildren(before, after);

        this._attachVirtualScrollListener();
        const initialScrollTop = this._virtualScrollContainer?.scrollTop ?? 0;
        const initialViewportHeight = this._virtualScrollContainer?.clientHeight
            || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
        this.updateVirtualWindowForViewport(initialScrollTop, initialViewportHeight);
        if (this._virtualScrollContainer)
            this._rememberVirtualViewportAnchor(this._virtualScrollContainer);
    }

    private _cancelVirtualResizeCorrection(): void {
        this._virtualResizeCorrectionGeneration += 1;
        this._virtualResizeCorrectionTarget = null;
        this._virtualResizeAnchorIndex = null;
        this._virtualResizeAnchorOffset = null;
        if (this._virtualResizeCorrectionFrameId !== null) {
            cancelAnimationFrame(this._virtualResizeCorrectionFrameId);
            this._virtualResizeCorrectionFrameId = null;
        }
    }

    prepareForNavigation(): void {
        if (!this._virtualizationEnabled)
            return;
        this._virtualViewportAnchorExact = false;
        this._cancelVirtualResizeCorrection();
    }

    private _captureVirtualViewportAnchor(container: HTMLElement): { index: number; viewportOffset: number } {
        const containerTop = container.getBoundingClientRect().top;
        let bestIndex: number | null = null;
        let bestViewportOffset = 0;
        let bestDistance = Number.POSITIVE_INFINITY;

        const mountedBlocks = this.domNode?.querySelectorAll<HTMLElement>('[data-virtual-block-index]') ?? [];
        for (const child of Array.from(mountedBlocks)) {
            const rawIndex = child.dataset.virtualBlockIndex;
            if (rawIndex === undefined)
                continue;
            const index = Number(rawIndex);
            if (!Number.isInteger(index))
                continue;
            // Selection/caret ranges may pin offscreen blocks outside the primary
            // viewport window. They must never compete for the viewport anchor:
            // pinned DOM exists for editing semantics, not because it is visible.
            if (index < this._virtualWindowStart || index >= this._virtualWindowEnd)
                continue;
            const viewportOffset = child.getBoundingClientRect().top - containerTop;
            const distance = Math.abs(viewportOffset);
            if (distance < bestDistance) {
                bestDistance = distance;
                bestIndex = index;
                bestViewportOffset = viewportOffset;
            }
        }

        if (bestIndex !== null)
            return { index: bestIndex, viewportOffset: bestViewportOffset };

        const index = this._virtualIndexAtOffset(container.scrollTop);
        return {
            index,
            viewportOffset: this._virtualOffsetAt(index) - container.scrollTop,
        };
    }

    private _virtualResizeScrollTopFromMountedAnchor(
        container: HTMLElement,
        index: number,
        viewportOffset: number,
    ): number | null {
        const node = this._virtualBlocks[index]?.domNode;
        if (!(node instanceof HTMLElement) || !this.domNode?.contains(node))
            return null;
        const currentViewportOffset = node.getBoundingClientRect().top - container.getBoundingClientRect().top;
        if (!Number.isFinite(currentViewportOffset))
            return null;
        return Math.max(0, container.scrollTop + currentViewportOffset - viewportOffset);
    }

    private _rememberVirtualViewportAnchor(container: HTMLElement): void {
        // Scroll fires on every animation frame. Keep the hot path layout-read
        // free and remember an approximate logical anchor immediately. The
        // authoritative DOM anchor is captured by the hydration boundary below;
        // width reflow also captures live DOM geometry when this anchor is not exact.
        const index = this._virtualIndexAtOffset(container.scrollTop);
        this._virtualViewportAnchorIndex = index;
        this._virtualViewportAnchorOffset = this._virtualOffsetAt(index) - container.scrollTop;
        this._virtualViewportAnchorExact = false;
    }

    private _settleVirtualResizeScroll(container: HTMLElement, target: number): void {
        if (this._virtualResizeCorrectionTarget !== null) {
            this._virtualResizeCorrectionTarget = target;
            if (this._virtualResizeCorrectionFrameId !== null)
                return;
        }
        else {
            const anchorIndex = this._virtualResizeAnchorIndex;
            const anchorOffset = this._virtualResizeAnchorOffset;
            this._cancelVirtualResizeCorrection();
            this._virtualResizeAnchorIndex = anchorIndex;
            this._virtualResizeAnchorOffset = anchorOffset;
            this._virtualResizeCorrectionTarget = target;
        }
        const generation = this._virtualResizeCorrectionGeneration;
        const settle = () => {
            this._virtualResizeCorrectionFrameId = null;
            if (
                generation !== this._virtualResizeCorrectionGeneration
                || !this._virtualizationEnabled
                || this._virtualScrollContainer !== container
            ) {
                return;
            }

            let currentTarget = this._virtualResizeCorrectionTarget;
            if (currentTarget === null)
                return;
            if (
                this._virtualResizeAnchorIndex !== null
                && this._virtualResizeAnchorOffset !== null
            ) {
                const liveTarget = this._virtualResizeScrollTopFromMountedAnchor(
                    container,
                    this._virtualResizeAnchorIndex,
                    this._virtualResizeAnchorOffset,
                );
                if (liveTarget !== null) {
                    currentTarget = liveTarget;
                    this._virtualResizeCorrectionTarget = liveTarget;
                }
            }
            if (Math.abs(container.scrollTop - currentTarget) > 1)
                container.scrollTop = currentTarget;
        };
        this._virtualResizeCorrectionFrameId = requestAnimationFrame(settle);
    }

    private _deferVirtualBlockMeasurement(): void {
        if (!this._virtualBlockResizeObserver)
            return;
        this._virtualBlockMeasurementDeferred = true;
    }

    private _resumeVirtualBlockMeasurement(): void {
        const observer = this._virtualBlockResizeObserver;
        if (!observer || !this._virtualBlockMeasurementDeferred)
            return;
        this._virtualBlockMeasurementDeferred = false;
        if (!this._virtualizationEnabled || this._virtualBlockResizeObserver !== observer) {
            this._virtualDeferredMeasurementNodes.clear();
            return;
        }
        for (const index of this._virtualMountedIndexes) {
            const node = this._virtualBlocks[index]?.domNode;
            if (node instanceof HTMLElement && this.domNode?.contains(node))
                observer.observe(node, { box: 'border-box' });
        }
        if (this._virtualDeferredMeasurementNodes.size > 0) {
            const entries: IVirtualBlockMeasurementEntry[] = Array.from(
                this._virtualDeferredMeasurementNodes,
                target => ({ target }),
            );
            this._virtualDeferredMeasurementNodes.clear();
            this._measureVirtualBlockHeights(entries);
        }
    }

    private _hydrateVirtualWindowAtCurrentViewport(container: HTMLElement): void {
        if (!this._virtualizationEnabled || this._virtualScrollContainer !== container)
            return;
        this._virtualScrollHydrationGeneration += 1;
        if (this._virtualScrollHydrationFrameId !== null) {
            cancelAnimationFrame(this._virtualScrollHydrationFrameId);
            this._virtualScrollHydrationFrameId = null;
        }
        this.updateVirtualWindowForViewport(
            container.scrollTop,
            container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
        );
        this._resumeVirtualBlockMeasurement();
        // A logical navigation target must survive the approximate jump until
        // the target window has been mounted and measured. Reconcile once more
        // against real DOM geometry at the hydration boundary; only release the
        // target after that exact position has settled.
        if (this._virtualNavigationTarget !== null) {
            const correctedScrollTop = this._virtualNavigationScrollTop(
                container,
                this._virtualNavigationTarget,
            );
            if (Math.abs(container.scrollTop - correctedScrollTop) > 1) {
                container.scrollTop = correctedScrollTop;
                this._scheduleVirtualWindowHydration(container);
                return;
            }
            this._virtualNavigationTarget = null;
        }

        // Hydration is already the debounced "scroll settled" boundary. Once the
        // target window is mounted, capture the authoritative DOM anchor in the
        // same turn so a subsequent responsive width change cannot land between
        // window hydration and a separate anchor-settle timer.
        if (this._virtualResizeCorrectionTarget === null) {
            const exact = this._captureVirtualViewportAnchor(container);
            this._virtualViewportAnchorIndex = exact.index;
            this._virtualViewportAnchorOffset = exact.viewportOffset;
            this._virtualViewportAnchorExact = true;
            this._virtualUserScrollIntent = false;
        }
    }

    private _scheduleVirtualWindowHydration(container: HTMLElement): void {
        this._virtualLastScrollTop = Math.max(0, container.scrollTop);
        this._virtualLastViewportHeight = container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
        const generation = ++this._virtualScrollHydrationGeneration;
        if (this._virtualScrollHydrationFrameId !== null) {
            cancelAnimationFrame(this._virtualScrollHydrationFrameId);
            this._virtualScrollHydrationFrameId = null;
        }
        // `scrollend` remains the authoritative completion signal when Chromium
        // delivers it, but direct/programmatic scrollTop changes do not reliably
        // produce a scrollend event. Keep a generation-invalidated double-rAF
        // backup on every engine: continuous scrolling supersedes these frames,
        // while two stable paint boundaries establish the exact viewport anchor
        // without reintroducing an arbitrary wall-clock settle delay.
        this._virtualScrollHydrationFrameId = requestAnimationFrame(() => {
            if (generation !== this._virtualScrollHydrationGeneration)
                return;
            this._virtualScrollHydrationFrameId = requestAnimationFrame(() => {
                if (generation !== this._virtualScrollHydrationGeneration)
                    return;
                this._virtualScrollHydrationFrameId = null;
                if (!this._virtualizationEnabled || this._virtualScrollContainer !== container)
                    return;
                this._hydrateVirtualWindowAtCurrentViewport(container);
            });
        });
    }

    private _attachVirtualScrollListener(): void {
        if (!this._virtualizationEnabled || !this.muya.domNode)
            return;

        const container = findScrollContainer(this.muya.domNode);
        const geometryGeneration = this._virtualGeometryGeneration;
        const contentWidth = () => this.domNode?.clientWidth || container.clientWidth || undefined;
        let observedContentWidth = contentWidth();
        let observedViewportHeight = container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
        const handler = () => {
            // scrollend owns the expensive hydration boundary on current Chromium.
            const currentContentWidth = contentWidth();
            const contentWidthChangePending = (
                observedContentWidth !== undefined
                && currentContentWidth !== undefined
                && Math.abs(currentContentWidth - observedContentWidth) > 1
            );
            if (
                contentWidthChangePending
                && this._virtualResizeCorrectionTarget === null
                && !this._virtualUserScrollIntent
            ) {
                // Responsive layout can emit scroll before ResizeObserver. Keep
                // the pre-reflow exact anchor intact for the resize callback;
                // treating this synthetic scroll as navigation would capture an
                // already-reflowed viewport and lose the user's logical position.
                this._deferVirtualBlockMeasurement();
                return;
            }
            const resizeTarget = this._virtualResizeCorrectionTarget;
            if (resizeTarget !== null) {
                if (Math.abs(container.scrollTop - resizeTarget) > 1) {
                    container.scrollTop = resizeTarget;
                    return;
                }
            }
            else {
                this._deferVirtualBlockMeasurement();
            }

            // A virtual TOC jump keeps its logical block authoritative while
            // estimates converge to measured heights. Any scroll that moves
            // away from the current target is a new navigation source and
            // releases that programmatic anchor immediately.
            const navigationTarget = this._virtualNavigationTarget;
            if (navigationTarget && this._virtualUserScrollIntent) {
                const expected = this._virtualNavigationScrollTop(container, navigationTarget);
                if (Math.abs(container.scrollTop - expected) > 2)
                    this._virtualNavigationTarget = null;
            }

            // An exact viewport anchor describes the viewport that existed when
            // it was captured; it must not silently remain authoritative after a
            // later programmatic scroll. User wheel/pointer input already clears
            // this state explicitly, but TOC/find/test harnesses can move
            // scrollTop directly. Adopt that new viewport before any later width
            // reflow can turn the stale anchor into a resize-correction target.
            if (
                this._virtualResizeCorrectionTarget === null
                && this._virtualNavigationTarget === null
                && this._virtualViewportAnchorExact
                && this._virtualViewportAnchorIndex !== null
                && this._virtualViewportAnchorOffset !== null
            ) {
                const anchoredScrollTop = Math.max(
                    0,
                    this._virtualOffsetAt(this._virtualViewportAnchorIndex)
                    - this._virtualViewportAnchorOffset,
                );
                if (Math.abs(container.scrollTop - anchoredScrollTop) > 2) {
                    this._virtualViewportAnchorIndex = null;
                    this._virtualViewportAnchorOffset = null;
                    this._virtualViewportAnchorExact = false;
                }
            }

            this._scheduleVirtualWindowHydration(container);
            if (
                this._virtualResizeCorrectionTarget === null
                && (
                    this._virtualUserScrollIntent
                    || this._virtualNavigationTarget !== null
                    || !this._virtualViewportAnchorExact
                )
            ) {
                this._rememberVirtualViewportAnchor(container);
            }
        };
        const scrollEndHandler = () => {
            if (!this._virtualizationEnabled || this._virtualScrollContainer !== container)
                return;
            // Chromium can emit `scrollend` after each discrete programmatic
            // scrollTop write, including the rAF-driven fast-gate workload. Treat
            // it as a candidate completion signal, not permission to mutate the
            // render surface synchronously. The shared generation-aware two-paint
            // boundary is invalidated by any newer scroll and hydrates only once
            // the viewport actually stays stable.
            this._scheduleVirtualWindowHydration(container);
        };
        const resizeHandler = () => {
            const nextContentWidth = contentWidth();
            const nextViewportHeight = container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
            const widthChanged = (
                observedContentWidth !== undefined
                && nextContentWidth !== undefined
                && Math.abs(nextContentWidth - observedContentWidth) > 1
            );
            const viewportHeightChanged = Math.abs(nextViewportHeight - observedViewportHeight) > 1;
            observedContentWidth = nextContentWidth;
            observedViewportHeight = nextViewportHeight;

            if (!widthChanged) {
                // Root/content height changes are expected while virtual blocks
                // mount, unmount, or async media settles. They do not invalidate
                // text-width estimates, so never turn them into an O(N) offset
                // rebuild. A real viewport-height change only needs a new window.
                if (viewportHeightChanged) {
                    this.updateVirtualWindowForViewport(
                        container.scrollTop,
                        nextViewportHeight,
                    );
                }
                return;
            }

            // During a responsive reflow Chromium may programmatically reveal
            // the focused caret between ResizeObserver callbacks. While the
            // resize correction is active, keep the original logical viewport
            // target authoritative instead of adopting that transient scroll.
            // A segment keeps the scroll hot path free of layout reads, so the
            // remembered viewport index is intentionally approximate. Width
            // reflow is rare and already invalidates geometry; capture the exact
            // mounted DOM anchor once at the start of the resize correction.
            // Subsequent callbacks reuse _virtualResizeAnchor* so a late caret
            // reveal cannot replace the original user viewport anchor.
            const rememberedAnchor = (
                this._virtualViewportAnchorIndex !== null
                && this._virtualViewportAnchorOffset !== null
                && (
                    this._virtualViewportAnchorExact
                    || this._virtualUserScrollIntent
                )
            )
                ? {
                        index: this._virtualViewportAnchorIndex,
                        viewportOffset: this._virtualViewportAnchorOffset,
                    }
                : null;
            const capturedAnchor = (
                this._virtualResizeAnchorIndex === null
                || this._virtualResizeAnchorOffset === null
            ) && rememberedAnchor === null
                ? this._captureVirtualViewportAnchor(container)
                : null;
            const anchorIndex = this._virtualResizeAnchorIndex
                ?? rememberedAnchor?.index
                ?? capturedAnchor!.index;
            const anchorOffset = this._virtualResizeAnchorOffset
                ?? rememberedAnchor?.viewportOffset
                ?? capturedAnchor!.viewportOffset;
            this._virtualResizeAnchorIndex = anchorIndex;
            this._virtualResizeAnchorOffset = anchorOffset;
            // Width changes invalidate measured text/table/media geometry. Keep
            // the logical anchor, rebuild from width-aware estimates, then let
            // mounted blocks repopulate exact measurements via ResizeObserver.
            this._virtualMeasuredHeights.clear();
            this._rebuildVirtualOffsets(this._virtualStates, nextContentWidth);
            // The prefix index now describes the new width, but the live before/
            // after spacers still carry the old geometry. Refresh the currently
            // mounted segment first so an exact DOM anchor read does not mix new
            // logical offsets with stale spacer positions and clamp to the end.
            this._applyVirtualWindow(
                this._virtualWindowStart,
                this._virtualWindowEnd,
                [
                    { start: anchorIndex, end: anchorIndex + 1 },
                ],
            );
            const correctedScrollTop = this._virtualResizeScrollTopFromMountedAnchor(
                container,
                anchorIndex,
                anchorOffset,
            ) ?? this._virtualNavigationScrollTop(
                container,
                { index: anchorIndex, viewportOffset: anchorOffset },
            );
            if (correctedScrollTop <= 1 && container.scrollTop <= 1) {
                // At the document top there is no viewport anchor to preserve.
                // Starting the bounded resize scroll lock here only blocks the
                // first explicit scrollbar/programmatic jump during startup.
                // Rebuild the virtual geometry, but leave scrolling unlocked.
                this._cancelVirtualResizeCorrection();
                this.updateVirtualWindowForViewport(
                    0,
                    container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
                );
                this._rememberVirtualViewportAnchor(container);
                return;
            }
            this._settleVirtualResizeScroll(container, correctedScrollTop);
            if (Math.abs(container.scrollTop - correctedScrollTop) > 1)
                container.scrollTop = correctedScrollTop;
            handler();
        };
        const cancelResizeCorrection = () => {
            this._virtualUserScrollIntent = true;
            this._virtualViewportAnchorExact = false;
            this._cancelVirtualResizeCorrection();
        };
        this._virtualScrollContainer = container;
        this._virtualScrollHandler = handler;
        this._virtualScrollEndHandler = scrollEndHandler;
        this._virtualResizeInteractionHandler = cancelResizeCorrection;
        this._rebuildVirtualOffsets(this._virtualStates, contentWidth());
        container.addEventListener('scroll', handler, { passive: true });
        if ('onscrollend' in container)
            container.addEventListener('scrollend', scrollEndHandler, { passive: true });
        for (const eventName of [
            'wheel',
            'touchstart',
            'pointerdown',
            'mousedown',
            'keydown',
        ] as const)
            container.addEventListener(eventName, cancelResizeCorrection, { passive: true });
        if (typeof ResizeObserver !== 'undefined') {
            this._virtualBlockResizeObserver = new ResizeObserver((entries) => {
                this._invalidateVirtualGeometry({
                    reason: 'mounted-block-resized',
                    generation: geometryGeneration,
                    entries,
                });
            });
            this._virtualResizeObserver = new ResizeObserver(resizeHandler);
            this._virtualResizeObserver.observe(container);
            // Editor max-width changes only resize the Markdown surface while
            // leaving the outer scroll container unchanged. Observe both so
            // virtual height estimates are rebuilt for the actual text width.
            if (this.domNode !== container)
                this._virtualResizeObserver.observe(this.domNode!);
        }
        else if (typeof window !== 'undefined') {
            this._virtualWindowResizeHandler = resizeHandler;
            window.addEventListener('resize', resizeHandler, { passive: true });
        }
    }

    private _teardownVirtualization(): void {
        // Invalidate already-queued ResizeObserver callbacks before disconnecting
        // the current surface. A callback from an older mount may still be delivered
        // by the browser, but it cannot mutate the next surface generation.
        this._virtualGeometryGeneration += 1;
        if (this._virtualScrollContainer && this._virtualScrollHandler)
            this._virtualScrollContainer.removeEventListener('scroll', this._virtualScrollHandler);
        if (this._virtualScrollContainer && this._virtualScrollEndHandler)
            this._virtualScrollContainer.removeEventListener('scrollend', this._virtualScrollEndHandler);
        if (this._virtualScrollContainer && this._virtualResizeInteractionHandler) {
            for (const eventName of [
                'wheel',
                'touchstart',
                'pointerdown',
                'mousedown',
                'keydown',
            ] as const)
                this._virtualScrollContainer.removeEventListener(eventName, this._virtualResizeInteractionHandler);
        }
        this._cancelVirtualResizeCorrection();
        this._virtualResizeObserver?.disconnect();
        this._virtualBlockResizeObserver?.disconnect();
        this._virtualScrollHydrationGeneration += 1;
        if (this._virtualScrollHydrationFrameId !== null) {
            cancelAnimationFrame(this._virtualScrollHydrationFrameId);
            this._virtualScrollHydrationFrameId = null;
        }
        this._virtualBlockMeasurementDeferred = false;
        this._virtualDeferredMeasurementNodes.clear();
        if (this._virtualWindowResizeHandler && typeof window !== 'undefined')
            window.removeEventListener('resize', this._virtualWindowResizeHandler);

        this._virtualScrollContainer = null;
        this._virtualScrollHandler = null;
        this._virtualScrollEndHandler = null;
        this._virtualResizeObserver = null;
        this._virtualBlockResizeObserver = null;
        this._virtualWindowResizeHandler = null;
        this._virtualResizeInteractionHandler = null;
        this._virtualViewportAnchorIndex = null;
        this._virtualViewportAnchorOffset = null;
        this._virtualViewportAnchorExact = false;
        this._virtualUserScrollIntent = false;
        this._virtualizationEnabled = false;
        this._virtualStructureDirty = false;
        this._virtualBlocks = [];
        this._virtualBlockIndexes.clear();
        this._virtualMountedIndexes.clear();
        this._virtualMaterializedIndexes.clear();
        this._virtualStates = [];
        this._collapseClampRestore = null;
        this._virtualOffsetIndex.clear();
        this._virtualSegmentOffsetIndex.clear();
        this._virtualMeasuredHeights.clear();
        this._virtualGeometryWidth = null;
        this._virtualWindowStart = 0;
        this._virtualWindowEnd = 0;
        this._virtualRevealIndex = null;
        this._virtualNavigationTarget = null;
        this._virtualBeforeSpacer = null;
        for (const spacer of this._virtualGapSpacers) {
            if (spacer.parentNode === this.domNode)
                this.domNode?.removeChild(spacer);
        }
        this._virtualGapSpacers = [];
        for (const segmentNode of this._virtualSegmentNodes.values())
            segmentNode.remove();
        this._virtualSegmentNodes.clear();
        this._virtualAfterSpacer = null;
        this._virtualLastScrollTop = 0;
        this._virtualLastViewportHeight = VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
        this._publishVirtualizationDiagnostics();
    }

    private _rebuildVirtualOffsets(state: TState[], viewportWidth?: number): void {
        if (viewportWidth !== undefined && Number.isFinite(viewportWidth) && viewportWidth > 0)
            this._virtualGeometryWidth = viewportWidth;
        const typography: IVirtualTypography = {
            fontSize: this.muya.options.fontSize,
            lineHeight: this.muya.options.lineHeight,
            paragraphSpacing: this.muya.options.paragraphSpacing,
        };
        const advances = state.map((_, index) => {
            if (this._isVirtualIndexHidden(index))
                return 0;
            // The measured value is the real block-top -> next-block-top
            // advance, so it includes collapsed vertical margins just like the
            // virtual spacer geometry it replaces.
            return this._virtualMeasuredHeights.get(index)
                ?? estimateVirtualBlockAdvance(state, index, viewportWidth, typography);
        });
        this._virtualOffsetIndex.reset(advances);
        this._rebuildVirtualSegmentOffsets();
        this._virtualGeometryRevision += 1;
    }

    private _virtualOffsetAt(index: number): number {
        return this._virtualOffsetIndex.offsetAt(index);
    }

    private _virtualSegmentCount(): number {
        return Math.ceil(this._virtualBlocks.length / VIRTUAL_RENDERER_SEGMENT_BLOCKS);
    }

    private _virtualSegmentStartBlock(segmentIndex: number): number {
        return Math.max(0, Math.min(
            this._virtualBlocks.length,
            segmentIndex * VIRTUAL_RENDERER_SEGMENT_BLOCKS,
        ));
    }

    private _virtualSegmentEndBlock(segmentIndex: number): number {
        return Math.max(0, Math.min(
            this._virtualBlocks.length,
            (segmentIndex + 1) * VIRTUAL_RENDERER_SEGMENT_BLOCKS,
        ));
    }

    private _rebuildVirtualSegmentOffsets(): void {
        const heights: number[] = [];
        for (let segment = 0; segment < this._virtualSegmentCount(); segment += 1) {
            const start = this._virtualSegmentStartBlock(segment);
            const end = this._virtualSegmentEndBlock(segment);
            heights.push(Math.max(0, this._virtualOffsetAt(end) - this._virtualOffsetAt(start)));
        }
        this._virtualSegmentOffsetIndex.reset(heights);
    }

    private _updateVirtualSegmentOffsetForBlock(blockIndex: number): void {
        if (this._virtualBlocks.length === 0)
            return;
        const segment = Math.max(0, Math.min(
            this._virtualSegmentCount() - 1,
            Math.floor(blockIndex / VIRTUAL_RENDERER_SEGMENT_BLOCKS),
        ));
        const start = this._virtualSegmentStartBlock(segment);
        const end = this._virtualSegmentEndBlock(segment);
        this._virtualSegmentOffsetIndex.update(
            segment,
            Math.max(0, this._virtualOffsetAt(end) - this._virtualOffsetAt(start)),
        );
    }

    private _virtualSegmentIndexAtOffset(offset: number): number {
        return this._virtualSegmentOffsetIndex.indexAtOffset(offset);
    }

    private _virtualIndexAtOffsetWithinSegment(offset: number, segmentIndex: number): number {
        const start = this._virtualSegmentStartBlock(segmentIndex);
        const end = this._virtualSegmentEndBlock(segmentIndex);
        if (end <= start)
            return start;

        let low = start;
        let high = end - 1;
        while (low < high) {
            const middle = Math.floor((low + high + 1) / 2);
            if (this._virtualOffsetAt(middle) <= offset)
                low = middle;
            else
                high = middle - 1;
        }
        return low;
    }

    private _canMeasureVirtualBlockAdvance(
        node: HTMLElement,
        nextNode: HTMLElement,
        index: number,
    ): boolean {
        const segment = node.parentElement;
        const nextSegment = nextNode.parentElement;
        if (
            !segment?.classList.contains('mu-virtual-segment')
            || !nextSegment?.classList.contains('mu-virtual-segment')
            || segment.parentElement !== this.domNode
            || nextSegment.parentElement !== this.domNode
        ) {
            return false;
        }

        if (segment === nextSegment)
            return nextNode.previousElementSibling === node;

        const segmentIndex = Math.floor(index / VIRTUAL_RENDERER_SEGMENT_BLOCKS);
        const nextSegmentIndex = Math.floor((index + 1) / VIRTUAL_RENDERER_SEGMENT_BLOCKS);
        return nextSegmentIndex === segmentIndex + 1
            && index + 1 === this._virtualSegmentStartBlock(nextSegmentIndex)
            && node.nextElementSibling === null
            && nextNode.previousElementSibling === null;
    }

    private _virtualBlockAdvanceEndNode(node: HTMLElement, index: number): HTMLElement | null {
        const nextNode = this._virtualBlocks[index + 1]?.domNode;
        if (nextNode && !this._isVirtualIndexHidden(index + 1)
            && this._canMeasureVirtualBlockAdvance(node, nextNode, index)) {
            return nextNode;
        }

        if (index !== this._virtualBlocks.length - 1)
            return null;

        const segment = node.parentElement;
        const after = this._virtualAfterSpacer;
        if (
            !segment?.classList.contains('mu-virtual-segment')
            || segment.parentElement !== this.domNode
            || node.nextElementSibling !== null
            || !after
            || after.parentElement !== this.domNode
            || segment.nextElementSibling !== after
        ) {
            return null;
        }

        // The trailing spacer is the document-end boundary. When the final block
        // is mounted, its top-to-spacer-top distance is the exact last block
        // advance, including collapsed margins that borderBoxSize cannot express.
        return after;
    }

    private _invalidateVirtualGeometry(invalidation: IVirtualGeometryInvalidation): void {
        if (
            invalidation.generation !== this._virtualGeometryGeneration
            || !this._virtualizationEnabled
        ) {
            return;
        }

        switch (invalidation.reason) {
            case 'mounted-block-resized':
                if (this._virtualBlockMeasurementDeferred) {
                    for (const entry of invalidation.entries) {
                        if (entry.target instanceof HTMLElement)
                            this._virtualDeferredMeasurementNodes.add(entry.target);
                    }
                    return;
                }
                this._measureVirtualBlockHeights(invalidation.entries);
                break;
        }
    }

    private _measureVirtualBlockHeights(entries: readonly IVirtualBlockMeasurementEntry[]): void {
        if (!this._virtualizationEnabled || !this._virtualScrollContainer)
            return;

        const container = this._virtualScrollContainer;
        const liveContentWidth = this.domNode?.clientWidth || container.clientWidth || undefined;
        if (
            this._virtualGeometryWidth !== null
            && liveContentWidth !== undefined
            && Math.abs(liveContentWidth - this._virtualGeometryWidth) > 1
            && this._virtualResizeCorrectionTarget === null
        ) {
            // Block ResizeObserver callbacks can run before the root/content
            // ResizeObserver that owns width reflow. At that point the DOM is
            // already post-reflow while the virtual prefix geometry and exact
            // viewport anchor still describe the pre-reflow surface. Measuring
            // or recapturing an anchor here would overwrite the authoritative
            // pre-reflow anchor with a post-reflow one. Let the width resize
            // transaction rebuild geometry first; later measurements refine it.
            return;
        }

        let changed = false;
        let earliestChangedIndex = Number.POSITIVE_INFINITY;
        const canPreserveViewportAnchor = (
            this._virtualNavigationTarget === null
            && this._virtualResizeCorrectionTarget === null
            && !this._virtualUserScrollIntent
        );
        const rememberedMeasurementAnchor = (
            canPreserveViewportAnchor
            && this._virtualViewportAnchorIndex !== null
            && this._virtualViewportAnchorOffset !== null
            && Math.abs(container.scrollTop - this._virtualLastScrollTop) <= 2
        )
            ? {
                    index: this._virtualViewportAnchorIndex,
                    viewportOffset: this._virtualViewportAnchorOffset,
                }
            : null;
        // ResizeObserver runs after layout, so this live capture already includes
        // the resized block's visual delta. The remembered logical anchor is still
        // valid before hydration marks it exact as long as no newer user scroll has
        // superseded it and scrollTop still matches the last handled scroll. Keep
        // live DOM capture as the natural-layout fallback for mutations at/after
        // the viewport.
        const liveMeasurementAnchor = canPreserveViewportAnchor
            ? this._captureVirtualViewportAnchor(container)
            : null;
        const previousMaxScrollTop = Math.max(
            0,
            container.scrollHeight - container.clientHeight,
        );
        const keepBottomPinned = previousMaxScrollTop > 0
            && previousMaxScrollTop - container.scrollTop <= 2;

        for (const entry of entries) {
            const node = entry.target;
            if (!(node instanceof HTMLElement))
                continue;
            const segment = node.parentElement;
            if (
                !segment?.classList.contains('mu-virtual-segment')
                || segment.parentElement !== this.domNode
            ) {
                continue;
            }

            const block = node[BLOCK_DOM_PROPERTY];
            if (!(block instanceof Parent))
                continue;
            const index = this._virtualBlockIndexes.get(block);
            if (index === undefined)
                continue;
            if (this._isVirtualIndexHidden(index)) {
                this._virtualMeasuredHeights.delete(index);
                continue;
            }

            // ResizeObserver border-box height excludes collapsed margins. Measure
            // the exact logical advance from this block's top to the next logical
            // boundary. For ordinary blocks that is the next block top; for the
            // final document block it is the trailing spacer top.
            const advanceEndNode = this._virtualBlockAdvanceEndNode(node, index);
            if (!advanceEndNode)
                continue;

            const currentTop = node.getBoundingClientRect().top;
            const advanceEndTop = advanceEndNode.getBoundingClientRect().top;
            const advance = advanceEndTop - currentTop;
            if (!Number.isFinite(advance) || advance <= 0)
                continue;

            const previous = this._virtualMeasuredHeights.get(index);
            if (previous !== undefined && Math.abs(previous - advance) < 0.5)
                continue;

            this._virtualMeasuredHeights.set(index, advance);
            this._virtualOffsetIndex.update(index, advance);
            this._updateVirtualSegmentOffsetForBlock(index);
            changed = true;
            earliestChangedIndex = Math.min(earliestChangedIndex, index);
        }

        if (!changed)
            return;

        // Mounted geometry refinement changes only the measured block advances.
        // Keep the prefix index incremental here: point updates above are O(log N),
        // while full O(N) rebuilds are reserved for structural/width invalidation.
        // The latest logical viewport anchor remains authoritative while the
        // corrected prefix sums settle.
        this._virtualGeometryRevision += 1;
        if (this._virtualNavigationTarget) {
            const correctedScrollTop = this._virtualNavigationScrollTop(
                container,
                this._virtualNavigationTarget,
            );
            if (Math.abs(container.scrollTop - correctedScrollTop) > 1)
                container.scrollTop = correctedScrollTop;
        }
        else if (
            this._virtualResizeCorrectionTarget !== null
            && this._virtualResizeAnchorIndex !== null
            && this._virtualResizeAnchorOffset !== null
        ) {
            const correctedScrollTop = this._virtualResizeScrollTopFromMountedAnchor(
                container,
                this._virtualResizeAnchorIndex,
                this._virtualResizeAnchorOffset,
            ) ?? this._virtualNavigationScrollTop(
                container,
                {
                    index: this._virtualResizeAnchorIndex,
                    viewportOffset: this._virtualResizeAnchorOffset,
                },
            );
            this._settleVirtualResizeScroll(container, correctedScrollTop);
            if (Math.abs(container.scrollTop - correctedScrollTop) > 1)
                container.scrollTop = correctedScrollTop;
        }
        else {
            const measurementAnchor = (
                rememberedMeasurementAnchor
                && earliestChangedIndex < rememberedMeasurementAnchor.index
            )
                ? rememberedMeasurementAnchor
                : liveMeasurementAnchor;
            if (measurementAnchor) {
                const correctedScrollTop = this._virtualResizeScrollTopFromMountedAnchor(
                    container,
                    measurementAnchor.index,
                    measurementAnchor.viewportOffset,
                ) ?? Math.max(
                    0,
                    this._virtualOffsetAt(measurementAnchor.index)
                    - measurementAnchor.viewportOffset,
                );
                if (Math.abs(container.scrollTop - correctedScrollTop) > 1)
                    container.scrollTop = correctedScrollTop;
                this._virtualViewportAnchorIndex = measurementAnchor.index;
                this._virtualViewportAnchorOffset = measurementAnchor.viewportOffset;
                this._virtualViewportAnchorExact = true;
                this._virtualUserScrollIntent = false;
            }
        }
        this.updateVirtualWindowForViewport(
            container.scrollTop,
            container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
        );

        // If the user explicitly had the scrollbar pinned to the bottom, keep
        // it pinned when newly mounted measurements refine total height. This
        // is not a general anchor replay: middle-of-document wheel/trackpad
        // scrolling remains authoritative, preserving the async-diagram
        // scroll-back fix.
        if (
            keepBottomPinned
            && this._virtualNavigationTarget === null
            && this._virtualResizeCorrectionTarget === null
        ) {
            const nextMaxScrollTop = Math.max(
                0,
                container.scrollHeight - container.clientHeight,
            );
            if (Math.abs(container.scrollTop - nextMaxScrollTop) > 1) {
                container.scrollTop = nextMaxScrollTop;
                this.updateVirtualWindowForViewport(
                    nextMaxScrollTop,
                    container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
                );
            }
        }
    }

    private _virtualIndexAtOffset(offset: number): number {
        return this._virtualOffsetIndex.indexAtOffset(offset);
    }

    private _virtualIndexFromPath(path: TBlockPath): number | null {
        const index = path[0];
        return typeof index === 'number' && index >= 0 && index < this._virtualBlocks.length
            ? index
            : null;
    }

    private _reindexVirtualBlocks(): void {
        this._virtualStructureRevision += 1;
        this._virtualBlockIndexes.clear();
        this._virtualMountedIndexes.clear();
        this._virtualMaterializedIndexes.clear();
        for (let index = 0; index < this._virtualBlocks.length; index += 1) {
            const block = this._virtualBlocks[index];
            this._virtualBlockIndexes.set(block, index);
            const node = block.domNode;
            if (!node)
                continue;
            this._virtualMaterializedIndexes.add(index);
            if (this.domNode?.contains(node))
                this._virtualMountedIndexes.add(index);
        }
    }

    private _virtualPinnedRanges(): IVirtualRange[] {
        if (!this._virtualizationEnabled)
            return [];

        const indexes = new Set<number>();
        const activeIndex = this.muya.editor.activeContentBlock?.outMostBlock
            ? (this._virtualBlockIndexes.get(this.muya.editor.activeContentBlock.outMostBlock) ?? -1)
            : -1;
        if (activeIndex >= 0)
            indexes.add(activeIndex);

        const { anchorPath, focusPath } = this.muya.editor.selection;
        const anchorIndex = this._virtualIndexFromPath(anchorPath);
        const focusIndex = this._virtualIndexFromPath(focusPath);
        if (anchorIndex !== null)
            indexes.add(anchorIndex);
        if (focusIndex !== null)
            indexes.add(focusIndex);
        if (this._virtualRevealIndex !== null)
            indexes.add(this._virtualRevealIndex);
        // A TOC jump can first reveal the destination using an estimated
        // prefix, then correct scrollTop using its real DOM position. If that
        // correction leaves the estimated window, retain the destination
        // until the navigation target settles instead of unmounting it and
        // oscillating between the approximate and exact positions.
        if (this._virtualNavigationTarget !== null)
            indexes.add(this._virtualNavigationTarget.index);
        if (
            this._virtualResizeCorrectionTarget !== null
            && this._virtualResizeAnchorIndex !== null
        ) {
            indexes.add(this._virtualResizeAnchorIndex);
        }

        return [...indexes]
            .filter(index => !this._isVirtualIndexHidden(index))
            .sort((left, right) => left - right)
            .map(index => ({ start: index, end: index + 1 }));
    }

    private _buildVirtualRanges(
        start: number,
        end: number,
        pinned: readonly IVirtualRange[] = [],
    ): IVirtualRange[] {
        const totalBlocks = this._virtualBlocks.length;
        const safeStart = Math.max(0, Math.min(start, totalBlocks));
        const safeEnd = Math.max(safeStart, Math.min(end, totalBlocks));
        const ranges: IVirtualRange[] = safeEnd > safeStart
            ? [
                    { start: safeStart, end: safeEnd },
                ]
            : [];

        for (const pinnedRange of pinned) {
            if (pinnedRange.end <= pinnedRange.start)
                continue;
            const pinnedStart = Math.max(0, Math.min(pinnedRange.start, this._virtualBlocks.length));
            const pinnedEnd = Math.max(pinnedStart, Math.min(pinnedRange.end, this._virtualBlocks.length));
            if (pinnedEnd > pinnedStart)
                ranges.push({ start: pinnedStart, end: pinnedEnd });
        }

        ranges.sort((left, right) => left.start - right.start);
        const mergedRanges: IVirtualRange[] = [];
        for (const range of ranges) {
            const previous = mergedRanges.at(-1);
            const sharesSegment = previous
                ? Math.floor(Math.max(previous.start, previous.end - 1) / VIRTUAL_RENDERER_SEGMENT_BLOCKS)
                === Math.floor(range.start / VIRTUAL_RENDERER_SEGMENT_BLOCKS)
                : false;
            if (previous && (range.start <= previous.end || sharesSegment))
                previous.end = Math.max(previous.end, range.end);
            else
                mergedRanges.push({ ...range });
        }
        return mergedRanges;
    }

    private _collectVirtualIndexes(ranges: IVirtualRange[]): Set<number> {
        const desired = new Set<number>();
        for (const range of ranges) {
            for (let index = range.start; index < range.end; index += 1)
                desired.add(index);
        }
        return desired;
    }

    private _virtualSegmentNode(segmentIndex: number): HTMLElement {
        let segment = this._virtualSegmentNodes.get(segmentIndex);
        if (segment)
            return segment;

        segment = document.createElement('div');
        segment.className = 'mu-virtual-segment';
        segment.dataset.virtualSegmentIndex = String(segmentIndex);
        segment.setAttribute('role', 'presentation');
        segment.style.display = 'contents';
        this._virtualSegmentNodes.set(segmentIndex, segment);
        return segment;
    }

    private _detachVirtualSegment(segmentIndex: number): void {
        const root = this.domNode;
        const segment = this._virtualSegmentNodes.get(segmentIndex);
        if (!root || !segment)
            return;

        // The segment wrapper is the root-level mutation boundary. Removing it
        // disconnects every block in the segment with one child-list mutation.
        if (segment.parentNode === root)
            root.removeChild(segment);

        const start = this._virtualSegmentStartBlock(segmentIndex);
        const end = this._virtualSegmentEndBlock(segmentIndex);
        for (let index = start; index < end; index += 1) {
            const block = this._virtualBlocks[index];
            if (!block)
                continue;
            if (block.domNode)
                this._virtualBlockResizeObserver?.unobserve(block.domNode);
            if (canDeferVirtualStateDom(this._virtualStates[index])) {
                block.dematerializeDomTree();
                this._virtualMaterializedIndexes.delete(index);
            }
        }
    }

    private _removeBlocksOutsideVirtualRanges(desired: Set<number>): void {
        const desiredSegments = new Set<number>();
        for (const index of desired)
            desiredSegments.add(Math.floor(index / VIRTUAL_RENDERER_SEGMENT_BLOCKS));

        const mountedSegments = new Set<number>();
        for (const index of this._virtualMountedIndexes)
            mountedSegments.add(Math.floor(index / VIRTUAL_RENDERER_SEGMENT_BLOCKS));

        for (const segmentIndex of mountedSegments) {
            if (!desiredSegments.has(segmentIndex))
                this._detachVirtualSegment(segmentIndex);
        }

        // Structural edits/undo can resurrect block objects whose DOM still
        // belongs to an already-detached segment. They are not in
        // _virtualMountedIndexes, so segment detach alone cannot reclaim them.
        // Keep the materialized set bounded by dropping cheap detached DOM that
        // is outside the newly desired segments. This scan is over the bounded
        // materialized set during normal scrolling and over restored blocks only
        // after structural edits; it never walks the whole document per frame.
        for (const index of [...this._virtualMaterializedIndexes]) {
            if (desired.has(index))
                continue;
            const block = this._virtualBlocks[index];
            if (!block?.domNode) {
                this._virtualMaterializedIndexes.delete(index);
                continue;
            }
            if (!canDeferVirtualStateDom(this._virtualStates[index]))
                continue;
            this._virtualBlockResizeObserver?.unobserve(block.domNode);
            block.dematerializeDomTree();
            this._virtualMaterializedIndexes.delete(index);
        }
    }

    private _virtualSegmentSpacer(
        segment: HTMLElement,
        side: 'before' | 'after',
    ): HTMLElement {
        const selector = `.mu-virtual-segment-placeholder-${side}`;
        let spacer = segment.querySelector<HTMLElement>(`:scope > ${selector}`);
        if (spacer)
            return spacer;

        spacer = document.createElement('div');
        spacer.className = `mu-virtual-render-placeholder mu-virtual-segment-placeholder ${selector.slice(1)}`;
        spacer.setAttribute('aria-hidden', 'true');
        spacer.style.pointerEvents = 'none';
        spacer.style.userSelect = 'none';
        return spacer;
    }

    private _syncVirtualSegmentContents(
        segmentIndex: number,
        range: IVirtualRange,
    ): HTMLElement {
        const segment = this._virtualSegmentNode(segmentIndex);
        const segmentStart = this._virtualSegmentStartBlock(segmentIndex);
        const segmentEnd = this._virtualSegmentEndBlock(segmentIndex);
        const localStart = Math.max(segmentStart, range.start);
        const localEnd = Math.min(segmentEnd, range.end);
        const sequence: Node[] = [];

        if (localStart > segmentStart) {
            const before = this._virtualSegmentSpacer(segment, 'before');
            const height = `${Math.max(0, this._virtualOffsetAt(localStart) - this._virtualOffsetAt(segmentStart))}px`;
            if (before.style.height !== height)
                before.style.height = height;
            sequence.push(before);
        }

        const previousState = this._virtualStates[localStart - 1];
        const firstState = this._virtualStates[localStart];
        if (
            localStart > 0
            && firstState?.name === 'paragraph'
            && previousState
            && virtualHeadingLevel(previousState) !== null
        ) {
            segment.dataset.virtualPreviousHeading = 'true';
        }
        else {
            delete segment.dataset.virtualPreviousHeading;
        }

        for (let index = localStart; index < localEnd; index += 1) {
            if (this._isVirtualIndexHidden(index))
                continue;
            const block = this._virtualBlocks[index];
            if (!block)
                continue;
            let node = block.domNode;
            if (!node) {
                node = block.materializeDomTree();
                if (node)
                    this._virtualMaterializedIndexes.add(index);
            }
            if (!node)
                continue;
            if (node.dataset.virtualBlockIndex !== String(index))
                node.dataset.virtualBlockIndex = String(index);
            this._applyCollapseToMountedBlock(block, index);
            sequence.push(node);
        }

        if (localEnd < segmentEnd) {
            const after = this._virtualSegmentSpacer(segment, 'after');
            const height = `${Math.max(0, this._virtualOffsetAt(segmentEnd) - this._virtualOffsetAt(localEnd))}px`;
            if (after.style.height !== height)
                after.style.height = height;
            sequence.push(after);
        }

        const desiredNodes = new Set(sequence);
        for (const child of Array.from(segment.childNodes)) {
            if (!desiredNodes.has(child))
                child.remove();
        }

        let ref: Node | null = null;
        for (let index = sequence.length - 1; index >= 0; index -= 1) {
            const node = sequence[index];
            const wasConnected = node.parentNode === segment;
            if (!wasConnected || node.nextSibling !== ref)
                segment.insertBefore(node, ref);
            if (!wasConnected && segment.isConnected && node instanceof HTMLElement)
                this._notifyVirtualBlockMounted(node);
            ref = node;
        }
        return segment;
    }

    private _virtualGapSpacer(index: number): HTMLElement {
        let spacer = this._virtualGapSpacers[index];
        if (spacer)
            return spacer;

        spacer = document.createElement('div');
        spacer.className = 'mu-virtual-render-placeholder mu-virtual-render-placeholder-middle';
        spacer.setAttribute('aria-hidden', 'true');
        spacer.style.pointerEvents = 'none';
        spacer.style.userSelect = 'none';
        this._virtualGapSpacers[index] = spacer;
        return spacer;
    }

    private _buildVirtualDomSequence(ranges: IVirtualRange[]): Node[] | null {
        const before = this._virtualBeforeSpacer;
        const after = this._virtualAfterSpacer;
        if (!before || !after)
            return null;

        const totalHeight = this._virtualOffsetIndex.total();
        const segmentRanges = new Map<number, IVirtualRange>();
        for (const range of ranges) {
            if (range.end <= range.start)
                continue;
            const startSegment = Math.floor(range.start / VIRTUAL_RENDERER_SEGMENT_BLOCKS);
            const endSegment = Math.floor((range.end - 1) / VIRTUAL_RENDERER_SEGMENT_BLOCKS);
            for (let segmentIndex = startSegment; segmentIndex <= endSegment; segmentIndex += 1) {
                const localRange = {
                    start: Math.max(range.start, this._virtualSegmentStartBlock(segmentIndex)),
                    end: Math.min(range.end, this._virtualSegmentEndBlock(segmentIndex)),
                };
                const existing = segmentRanges.get(segmentIndex);
                if (existing) {
                    existing.start = Math.min(existing.start, localRange.start);
                    existing.end = Math.max(existing.end, localRange.end);
                }
                else {
                    segmentRanges.set(segmentIndex, localRange);
                }
            }
        }
        const mountedSegments = [
            ...segmentRanges.keys(),
        ].sort((left, right) => left - right);
        const firstSegment = mountedSegments[0] ?? 0;
        const lastSegment = mountedSegments.at(-1) ?? firstSegment;
        const beforeHeight = `${this._virtualOffsetAt(this._virtualSegmentStartBlock(firstSegment))}px`;
        const afterHeight = `${Math.max(
            0,
            totalHeight - this._virtualOffsetAt(this._virtualSegmentEndBlock(lastSegment)),
        )}px`;
        if (before.style.height !== beforeHeight)
            before.style.height = beforeHeight;
        if (after.style.height !== afterHeight)
            after.style.height = afterHeight;

        const requiredGapCount = Math.max(0, mountedSegments.length - 1);
        for (let index = requiredGapCount; index < this._virtualGapSpacers.length; index += 1) {
            const spacer = this._virtualGapSpacers[index];
            if (spacer?.parentNode === this.domNode)
                this.domNode?.removeChild(spacer);
        }

        const sequence: Node[] = [before];
        for (let segmentOrder = 0; segmentOrder < mountedSegments.length; segmentOrder += 1) {
            const segmentIndex = mountedSegments[segmentOrder];
            const range = segmentRanges.get(segmentIndex)!;
            sequence.push(this._syncVirtualSegmentContents(segmentIndex, range));

            const nextSegment = mountedSegments[segmentOrder + 1];
            if (nextSegment !== undefined) {
                const gapHeight = Math.max(
                    0,
                    this._virtualOffsetAt(this._virtualSegmentStartBlock(nextSegment))
                    - this._virtualOffsetAt(this._virtualSegmentEndBlock(segmentIndex)),
                );
                const spacer = this._virtualGapSpacer(segmentOrder);
                const gapHeightPx = `${gapHeight}px`;
                if (spacer.style.height !== gapHeightPx)
                    spacer.style.height = gapHeightPx;
                sequence.push(spacer);
            }
        }
        sequence.push(after);
        return sequence;
    }

    private _notifyVirtualBlockMounted(node: HTMLElement): void {
        if (node.classList.contains('mu-virtual-render-placeholder'))
            return;

        if (!this._virtualBlockMeasurementDeferred)
            this._virtualBlockResizeObserver?.observe(node, { box: 'border-box' });

        node.querySelectorAll<HTMLElement>('[data-image-lazy="pending"]').forEach((image) => {
            image.dispatchEvent(new Event(VIRTUAL_BLOCK_MOUNT_EVENT));
        });
    }

    private _syncVirtualDomSequence(sequence: Node[]): void {
        const root = this.domNode!;
        const structureChanged = this._virtualAppliedStructureRevision !== this._virtualStructureRevision;
        let ref: Node | null = null;
        for (let index = sequence.length - 1; index >= 0; index -= 1) {
            const node = sequence[index];
            const wasConnected = node.parentNode === root;
            const isSpacer = node instanceof HTMLElement
                && node.classList.contains('mu-virtual-render-placeholder');
            const isSegment = node instanceof HTMLElement
                && node.classList.contains('mu-virtual-segment');

            if (!wasConnected || ((structureChanged || isSpacer) && node.nextSibling !== ref))
                root.insertBefore(node, ref);

            if (!wasConnected && isSegment) {
                for (const child of Array.from(node.children)) {
                    if (child instanceof HTMLElement)
                        this._notifyVirtualBlockMounted(child);
                }
            }
            ref = node;
        }
    }

    private _applyVirtualWindow(
        start: number,
        end: number,
        pinned: readonly IVirtualRange[] = [],
        preparedRanges?: IVirtualRange[],
        preparedDesiredIndexes?: Set<number>,
    ): void {
        if (!this._virtualizationEnabled || !this.domNode)
            return;

        const primaryRange = {
            start: Math.max(0, Math.min(start, this._virtualBlocks.length)),
            end: Math.max(0, Math.min(end, this._virtualBlocks.length)),
        };
        primaryRange.end = Math.max(primaryRange.start, primaryRange.end);
        const ranges = this._subtractHiddenRanges(
            preparedRanges ?? this._buildVirtualRanges(primaryRange.start, primaryRange.end, pinned),
        );
        const desiredIndexes = preparedDesiredIndexes
            ? new Set([...preparedDesiredIndexes].filter(index => !this._isVirtualIndexHidden(index)))
            : this._collectVirtualIndexes(ranges);
        this._removeBlocksOutsideVirtualRanges(desiredIndexes);
        const sequence = this._buildVirtualDomSequence(ranges);
        if (!sequence)
            return;

        this._syncVirtualDomSequence(sequence);
        this._virtualMountedIndexes = desiredIndexes;
        this._virtualAppliedGeometryRevision = this._virtualGeometryRevision;
        this._virtualAppliedStructureRevision = this._virtualStructureRevision;
        this._virtualWindowStart = primaryRange.start;
        this._virtualWindowEnd = primaryRange.end;
        this._publishVirtualizationDiagnostics();
    }

    updateVirtualWindowForViewport(scrollTop: number, viewportHeight: number): void {
        if (!this._virtualizationEnabled)
            return;

        const height = Math.max(1, viewportHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX);
        this._virtualLastScrollTop = Math.max(0, scrollTop);
        this._virtualLastViewportHeight = height;
        // Top-level tree mutations become authoritative in setRenderedState().
        // Until then `_virtualBlocks` still describes the previous structure;
        // reconciling segments against it can detach a freshly inserted caret
        // node and permanently collapse Chromium's native Range to the wrapper.
        if (this._virtualStructureDirty)
            return;
        const overscan = height * VIRTUAL_RENDERER_OVERSCAN_VIEWPORTS;
        const startOffset = Math.max(0, this._virtualLastScrollTop - overscan);
        const endOffset = this._virtualLastScrollTop + height + overscan;
        const startSegment = this._virtualSegmentIndexAtOffset(startOffset);
        const endSegment = this._virtualSegmentIndexAtOffset(endOffset);
        const start = this._virtualIndexAtOffsetWithinSegment(startOffset, startSegment);
        const end = Math.min(
            this._virtualBlocks.length,
            this._virtualIndexAtOffsetWithinSegment(endOffset, endSegment) + 1,
        );
        const pinned = this._virtualPinnedRanges();
        const ranges = this._buildVirtualRanges(start, end, pinned);
        const desiredIndexes = this._collectVirtualIndexes(ranges);
        const mountedUnchanged = desiredIndexes.size === this._virtualMountedIndexes.size
            && [...desiredIndexes].every(index => this._virtualMountedIndexes.has(index));
        const geometryUnchanged = this._virtualAppliedGeometryRevision === this._virtualGeometryRevision;
        const windowUnchanged = start === this._virtualWindowStart && end === this._virtualWindowEnd;
        if (!windowUnchanged || !mountedUnchanged || !geometryUnchanged)
            this._applyVirtualWindow(start, end, pinned, ranges, desiredIndexes);

        // Replacing large DOM gaps with spacers can make Chromium's native
        // scroll anchoring choose the still-connected active block and pull the
        // viewport back toward it. The requested scrollTop is the user's source
        // of truth; restore it after the window mutation when layout adjusted it.
        if (
            this._virtualScrollContainer
            && Math.abs(this._virtualScrollContainer.scrollTop - this._virtualLastScrollTop) > 1
        ) {
            this._virtualScrollContainer.scrollTop = this._virtualLastScrollTop;
        }
    }

    setVirtualRevealPath(path: TBlockPath | null): void {
        if (!this._virtualizationEnabled)
            return;

        this._virtualRevealIndex = path === null
            ? null
            : this._virtualIndexFromPath(path);

        this.updateVirtualWindowForViewport(
            this._virtualLastScrollTop,
            this._virtualLastViewportHeight,
        );
    }

    private _virtualPathMatchesCurrentStructure(path: TBlockPath): boolean {
        const index = path[0];
        if (typeof index !== 'number' || index < 0)
            return false;
        const logicalBlock = this.find(index) as Parent | null;
        return logicalBlock !== null && logicalBlock === this._virtualBlocks[index];
    }

    ensureVirtualSelectionRange(anchorPath: TBlockPath, focusPath: TBlockPath): void {
        if (!this._virtualizationEnabled)
            return;
        // A top-level edit mutates `children` synchronously, while `_virtualBlocks`
        // is refreshed from the authoritative rendered state on the following
        // state flush. Re-applying a window against that stale index would evict
        // the freshly inserted/replaced DOM node before setCursor() can establish
        // its native Range. Preserve the live mutation until setRenderedState()
        // reindexes the virtual surface.
        if (
            !this._virtualPathMatchesCurrentStructure(anchorPath)
            || !this._virtualPathMatchesCurrentStructure(focusPath)
        ) {
            return;
        }
        const anchorIndex = this._virtualIndexFromPath(anchorPath);
        const focusIndex = this._virtualIndexFromPath(focusPath);
        if (anchorIndex === null || focusIndex === null)
            return;

        const pinned: IVirtualRange[] = [
            { start: anchorIndex, end: anchorIndex + 1 },
        ];
        if (focusIndex !== anchorIndex)
            pinned.push({ start: focusIndex, end: focusIndex + 1 });

        this._applyVirtualWindow(
            this._virtualWindowStart,
            this._virtualWindowEnd,
            pinned,
        );
    }

    private _pendingDetachedBlockCount(): number {
        let pending = 0;
        for (let batchIndex = this._detachedBatchIndex; batchIndex < this._detachedBlockBatches.length; batchIndex += 1) {
            const batch = this._detachedBlockBatches[batchIndex];
            const startIndex = batchIndex === this._detachedBatchIndex
                ? this._detachedBlockIndex
                : 0;
            pending += Math.max(0, batch.length - startIndex);
        }
        return pending;
    }

    private _headingText(section: IHeadingSection): string {
        const text = section.block.firstContentInDescendant()?.text ?? '';
        return section.block.blockName === 'atx-heading'
            ? text.replace(/^\s*#{1,6}\s+/, '').trim()
            : text.trim();
    }

    /**
     * Rebuild the top-level heading section ranges. A section runs from its
     * heading to the next heading of the same or a higher level. The heading is
     * always visible; only the blocks after it participate in collapsing.
     */
    private _collectHeadingEntries(): {
        headings: Array<{ block: Parent; index: number; level: number }>;
        totalBlocks: number;
    } {
        const headings: Array<{ block: Parent; index: number; level: number }> = [];
        let totalBlocks = 0;
        for (const child of this.children.iterator()) {
            if (!child.isParent())
                continue;
            const index = totalBlocks;
            totalBlocks += 1;
            const block = child as Parent;
            if (block.blockName !== 'atx-heading' && block.blockName !== 'setext-heading')
                continue;
            const level = Number((block as Parent & { meta?: { level?: unknown } }).meta?.level);
            headings.push({
                block,
                index,
                level: Number.isInteger(level) && level >= 1 && level <= 6
                    ? level
                    : 1,
            });
        }
        return { headings, totalBlocks };
    }

    private _buildHeadingSectionsMonotonic(
        headings: ReadonlyArray<{ block: Parent; index: number; level: number }>,
        totalBlocks: number,
    ): IHeadingSection[] {
        const sections: IHeadingSection[] = Array.from({ length: headings.length });
        const stack: number[] = [];
        for (let i = 0; i < headings.length; i += 1) {
            const heading = headings[i];
            while (stack.length > 0 && headings[stack[stack.length - 1]].level >= heading.level) {
                const poppedIndex = stack.pop()!;
                const popped = headings[poppedIndex];
                sections[poppedIndex] = {
                    block: popped.block,
                    index: popped.index,
                    end: heading.index,
                    level: popped.level,
                    hasContent: heading.index > popped.index + 1,
                };
            }
            stack.push(i);
        }
        while (stack.length > 0) {
            const poppedIndex = stack.pop()!;
            const popped = headings[poppedIndex];
            sections[poppedIndex] = {
                block: popped.block,
                index: popped.index,
                end: totalBlocks,
                level: popped.level,
                hasContent: totalBlocks > popped.index + 1,
            };
        }
        return sections;
    }

    private _refreshHeadingSections(): boolean {
        const { headings, totalBlocks } = this._collectHeadingEntries();
        const sections = this._buildHeadingSectionsMonotonic(headings, totalBlocks);

        const before = new Set(this._collapsedHeadings);
        const sectionByBlock = new Map(sections.map(section => [section.block, section]));
        this._headingSections = sections;
        this._headingSectionBySlug = new Map(
            sections.map(section => [
                stableSlug(section.block),
                section,
            ]),
        );
        // getTOC() walks every top-level block. On a 50k cold mount there is
        // no collapsed state to reconcile, so defer that walk until state is
        // requested or a heading is actually collapsed.
        if (this._collapsedHeadings.size > 0 || this._collapsedHeadingKeys.size > 0)
            this._updateHeadingKeys();
        const sectionByKey = new Map(
            sections.flatMap((section) => {
                const key = this._headingKeyByBlock.get(section.block);
                return key
                    ? [
                            [key, section] as const,
                        ]
                    : [];
            }),
        );

        // Remove persisted keys whose heading no longer has a collapsible
        // section or whose level changed. A source/tab rebuild creates new block
        // objects but keeps the same keys, so state survives that boundary.
        for (const key of [...this._collapsedHeadingKeys]) {
            const section = sectionByKey.get(key);
            const previousLevel = this._collapsedHeadingLevelByKey.get(key);
            if (
                !section
                || !section.hasContent
                || (previousLevel !== undefined && previousLevel !== section.level)
            ) {
                this._collapsedHeadingKeys.delete(key);
                this._collapsedHeadingLevelByKey.delete(key);
            }
        }

        for (const block of [...this._collapsedHeadings]) {
            const section = sectionByBlock.get(block);
            if (!section) {
                this._collapsedHeadings.delete(block);
                continue;
            }
            const key = this._headingKeyByBlock.get(block);
            if (key) {
                this._collapsedHeadingKeys.add(key);
                this._collapsedHeadingLevelByKey.set(key, section.level);
            }
            if (!section.hasContent)
                this._collapsedHeadings.delete(block);
        }

        for (const section of sections) {
            const key = this._headingKeyByBlock.get(section.block);
            if (key && section.hasContent && this._collapsedHeadingKeys.has(key))
                this._collapsedHeadings.add(section.block);
        }

        let changed = before.size !== this._collapsedHeadings.size
            || [...before].some(block => !this._collapsedHeadings.has(block));
        this._hiddenVirtualRanges = this._computeHiddenRanges();

        const signature = sections
            .map(section => `${section.index}:${section.level}:${section.end}:${section.hasContent}:${this._headingText(section)}`)
            .join('|');
        if (signature !== this._headingStructureSignature) {
            this._headingStructureSignature = signature;
            changed = true;
        }
        this._headingStructureDirty = false;
        return changed;
    }

    private _hasDetachedCollapsedBlocks(): boolean {
        for (const block of this._collapsedHeadings) {
            if (block.parent !== this)
                return true;
        }
        return false;
    }

    private _updateHeadingKeys(): void {
        const previousKeys = new Map(this._headingKeyByBlock);
        this._headingKeyByBlock.clear();
        // During ScrollPage construction the editor has not published this
        // instance yet, so getTOC() is unavailable. Keys are only consumed after
        // mount, when callers ask for state or navigate.
        const toc = this.muya.editor.scrollPage === this
            ? this.muya.getTOC()
            : [];
        const tocBySlug = new Map(toc.map(item => [item.slug, item]));
        const seen = new Map<string, number>();
        for (const section of this._headingSections) {
            const item = tocBySlug.get(stableSlug(section.block));
            const base = item?.githubSlug || 'heading';
            const occurrence = seen.get(base) ?? 0;
            seen.set(base, occurrence + 1);
            this._headingKeyByBlock.set(
                section.block,
                occurrence === 0
                    ? base
                    : `${base}-${occurrence}`,
            );
        }

        // A live heading can be renamed while collapsed. Move its persisted key
        // instead of losing the state; the block object is the in-session
        // identity, while the key survives a later block-tree rebuild.
        for (const block of this._collapsedHeadings) {
            const previousKey = previousKeys.get(block);
            const nextKey = this._headingKeyByBlock.get(block);
            if (previousKey && nextKey && previousKey !== nextKey) {
                this._collapsedHeadingKeys.delete(previousKey);
                this._collapsedHeadingLevelByKey.delete(previousKey);
            }
        }
    }

    private _computeHiddenRanges(): IVirtualRange[] {
        const merged: IVirtualRange[] = [];
        for (const section of this._headingSections) {
            if (!this._collapsedHeadings.has(section.block) || !section.hasContent)
                continue;
            const start = section.index + 1;
            const end = section.end;
            if (end <= start)
                continue;
            const previous = merged.at(-1);
            if (previous && start <= previous.end)
                previous.end = Math.max(previous.end, end);
            else
                merged.push({ start, end });
        }
        return merged;
    }

    /**
     * First content the user can actually focus / navigate into.
     *
     * When `muya.options.hideFrontmatter` is active (Desktop hides `pre.mu-frontmatter`
     * in favor of `FrontmatterPropertyBar`), skip leading `frontmatter` blocks so
     * initial focus and `Ctrl/Cmd+Home` land on the first visible body block.
     */
    firstVisibleContentInDescendant(): Content | null {
        const hideFrontmatter = Boolean(this.muya.options.hideFrontmatter);
        for (const child of this.children.iterator()) {
            if (!child?.isParent())
                continue;
            if (hideFrontmatter && child.blockName === 'frontmatter')
                continue;
            const content = child.firstContentInDescendant();
            if (content)
                return content;
        }
        if (hideFrontmatter)
            return null;
        return this.firstContentInDescendant();
    }

    /**
     * Last content the user can actually reach.
     *
     * A collapsed section hides the blocks after its heading, so the tree-wide
     * last content can sit inside a collapsed section, where setCursor() cannot
     * place the caret and Ctrl/Cmd+End then falls back to the document start.
     * Walk the top-level blocks backwards and take the last one whose index is not
     * hidden: a collapsed heading itself stays visible, so a fully collapsed tail
     * resolves to that heading.
     */
    lastVisibleContentInDescendant(): Content | null {
        if (this._headingStructureDirty)
            this._refreshHeadingSections();

        const hideFrontmatter = Boolean(this.muya.options.hideFrontmatter);
        let lastVisible: Parent | null = null;
        let index = this.children.length - 1;
        while (index >= 0) {
            const hiddenRange = this._findHiddenRangeContaining(index);
            if (hiddenRange) {
                index = hiddenRange.start - 1;
                continue;
            }
            const child = this.find(index);
            index -= 1;
            if (!child?.isParent())
                continue;
            const candidate = child as Parent;
            if (hideFrontmatter && candidate.blockName === 'frontmatter')
                continue;
            if (!lastVisible)
                lastVisible = candidate;
            const content = candidate.lastContentInDescendant();
            // Expanding a section materialises an empty trailing *paragraph* as the
            // editor's end sentinel: it is covered by neither a range nor a collapsed
            // section, and landing there puts the caret on an empty line. Only that
            // paragraph is skipped - empty code blocks, empty list items and other
            // editable structures stay valid targets, and their text may be empty.
            const syntheticEndParagraph = candidate.blockName === 'paragraph'
                && (content?.text ?? '').trim().length === 0;
            if (content && !syntheticEndParagraph)
                return content;
        }

        if (!lastVisible) {
            return hideFrontmatter
                ? null
                : this.lastContentInDescendant();
        }
        return lastVisible.lastContentInDescendant();
    }

    private _findHiddenRangeContaining(index: number): IVirtualRange | null {
        const ranges = this._hiddenVirtualRanges;
        if (!ranges || ranges.length === 0)
            return null;
        let low = 0;
        let high = ranges.length - 1;
        while (low <= high) {
            const mid = (low + high) >> 1;
            const range = ranges[mid];
            if (index < range.start)
                high = mid - 1;
            else if (index >= range.end)
                low = mid + 1;
            else
                return range;
        }
        return null;
    }

    private _isVirtualIndexHidden(index: number): boolean {
        return this._findHiddenRangeContaining(index) !== null;
    }

    private _syncHeadingCollapseDom(): void {
        const hasHiddenRanges = this._hiddenVirtualRanges.length > 0;
        // With no collapsed section the only work is heading control state.
        // Avoid an O(all blocks) cold scan on large documents; once a section
        // has actually been hidden, the full scan is needed to clear classes on
        // expand.
        if (hasHiddenRanges || this._collapseDomApplied) {
            const ranges = this._hiddenVirtualRanges;
            let rangeIdx = 0;
            let index = 0;
            for (const child of this.children.iterator()) {
                if (!child.isParent())
                    continue;
                const block = child as Parent;
                while (rangeIdx < ranges.length && index >= ranges[rangeIdx].end)
                    rangeIdx += 1;
                const activeRange = ranges[rangeIdx];
                const hidden = Boolean(activeRange && index >= activeRange.start && index < activeRange.end);
                const node = block.domNode;
                if (node) {
                    node.classList.toggle('mu-heading-section-hidden', hidden);
                    if (hidden)
                        node.setAttribute('aria-hidden', 'true');
                    else
                        node.removeAttribute('aria-hidden');
                    if (block.blockName === 'atx-heading' || block.blockName === 'setext-heading') {
                        node.classList.toggle('mu-heading-collapsed', this._collapsedHeadings.has(block));
                    }
                }
                index += 1;
            }
        }

        for (const section of this._headingSections)
            this._syncHeadingToggle(section);
        this._collapseDomApplied = hasHiddenRanges;
        this.syncHeadingNumbers();
    }

    syncHeadingNumbers(): void {
        const enabled = this.muya.options.autoNumberingHeadings === true;
        if (this._headingStructureDirty)
            this._refreshHeadingSections();

        if (!enabled) {
            for (const section of this._headingSections) {
                section.block.domNode?.removeAttribute('data-heading-number');
            }
            return;
        }

        const numbers = computeHeadingNumbers(
            this._headingSections.map(section => ({
                level: section.level,
                nocount: section.block.domNode?.classList.contains('nocount') ?? false,
            })),
        );

        for (let i = 0; i < this._headingSections.length; i += 1) {
            const node = this._headingSections[i].block.domNode;
            if (!node)
                continue;
            const num = numbers[i];
            if (num)
                node.setAttribute('data-heading-number', num);
            else
                node.removeAttribute('data-heading-number');
        }
    }

    private _syncHeadingToggle(section: IHeadingSection): void {
        const collapsed = this._collapsedHeadings.has(section.block);
        const headingText = this._headingText(section);
        section.block.attachments.forEach((attachment) => {
            if (!(attachment instanceof HeadingCollapseToggle))
                return;
            attachment.setHeadingLabel(headingText);
            attachment.setAvailable(section.hasContent);
            attachment.setExpanded(!collapsed);
        });
    }

    private _setHeadingSectionCollapsed(section: IHeadingSection, collapsed: boolean): void {
        const key = this._headingKeyByBlock.get(section.block);
        if (collapsed) {
            this._collapsedHeadings.add(section.block);
            if (key) {
                this._collapsedHeadingKeys.add(key);
                this._collapsedHeadingLevelByKey.set(key, section.level);
            }
        }
        else {
            this._collapsedHeadings.delete(section.block);
            if (key) {
                this._collapsedHeadingKeys.delete(key);
                this._collapsedHeadingLevelByKey.delete(key);
            }
        }
    }

    private _applyCollapseToMountedBlock(block: Parent, index: number): void {
        const hidden = this._isVirtualIndexHidden(index);
        const node = block.domNode;
        if (!node)
            return;
        node.classList.toggle('mu-heading-section-hidden', hidden);
        if (hidden)
            node.setAttribute('aria-hidden', 'true');
        else
            node.removeAttribute('aria-hidden');
    }

    private _subtractHiddenRanges(ranges: readonly IVirtualRange[]): IVirtualRange[] {
        const result: IVirtualRange[] = [];
        for (const range of ranges) {
            let cursor = range.start;
            for (const hidden of this._hiddenVirtualRanges ?? []) {
                if (hidden.end <= cursor)
                    continue;
                if (hidden.start >= range.end)
                    break;
                if (hidden.start > cursor) {
                    result.push({
                        start: cursor,
                        end: Math.min(hidden.start, range.end),
                    });
                }
                cursor = Math.max(cursor, hidden.end);
                if (cursor >= range.end)
                    break;
            }
            if (cursor < range.end)
                result.push({ start: cursor, end: range.end });
        }
        return result.filter(range => range.end > range.start);
    }

    private _isComposing(): boolean {
        return Boolean(this.muya.editor.activeContentBlock?.isComposing);
    }

    private _captureHeadingAnchorNode(
        container: HTMLElement,
        preferredHeading: Parent | null,
    ): { node: HTMLElement; viewportOffset: number } | null {
        const containerTop = container.getBoundingClientRect().top;
        const preferredNode = preferredHeading?.domNode;
        if (
            preferredNode instanceof HTMLElement
            && this.domNode?.contains(preferredNode)
            && !preferredNode.classList.contains('mu-heading-section-hidden')
        ) {
            return {
                node: preferredNode,
                viewportOffset: preferredNode.getBoundingClientRect().top - containerTop,
            };
        }

        let bestNode: HTMLElement | null = null;
        let bestViewportOffset = 0;
        let bestDistance = Number.POSITIVE_INFINITY;
        this.children.forEach((child) => {
            if (!child.isParent())
                return;
            const node = (child as Parent).domNode;
            if (!(node instanceof HTMLElement) || node.classList.contains('mu-heading-section-hidden'))
                return;
            const viewportOffset = node.getBoundingClientRect().top - containerTop;
            const distance = Math.abs(viewportOffset);
            if (distance < bestDistance) {
                bestDistance = distance;
                bestNode = node;
                bestViewportOffset = viewportOffset;
            }
        });
        return bestNode
            ? { node: bestNode, viewportOffset: bestViewportOffset }
            : null;
    }

    private _captureVirtualHeadingAnchor(
        container: HTMLElement,
        preferredHeading: Parent | null,
    ): { index: number; viewportOffset: number } {
        if (preferredHeading) {
            const index = this.offset(preferredHeading);
            const node = preferredHeading.domNode;
            if (
                index >= this._virtualWindowStart
                && index < this._virtualWindowEnd
                && !this._isVirtualIndexHidden(index)
                && node instanceof HTMLElement
                && this.domNode?.contains(node)
            ) {
                const containerRect = container.getBoundingClientRect();
                const nodeRect = node.getBoundingClientRect();
                const viewportOffset = nodeRect.top - containerRect.top;
                const viewportHeight = container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX;
                if (viewportOffset >= -nodeRect.height && viewportOffset <= viewportHeight) {
                    return { index, viewportOffset };
                }
            }
        }
        return this._captureVirtualViewportAnchor(container);
    }

    private _applyHeadingCollapse(options: {
        moveCaret?: boolean;
        preferredHeading?: Parent | null;
    } = {}): void {
        const preferredHeading = options.preferredHeading ?? null;
        const clampRestore = this._collapseClampRestore;
        this._collapseClampRestore = null;
        const isExpandingPreferred = Boolean(
            preferredHeading && !this._collapsedHeadings.has(preferredHeading),
        );

        const virtualContainer = this._virtualizationEnabled
            ? this._virtualScrollContainer
            : null;
        const virtualAnchor = virtualContainer
            ? this._captureVirtualHeadingAnchor(virtualContainer, preferredHeading)
            : null;
        const preVirtualAnchorOffset = virtualAnchor
            ? this._virtualOffsetAt(virtualAnchor.index)
            : 0;
        const preVirtualScrollTop = virtualContainer?.scrollTop ?? this._virtualLastScrollTop;

        const nonVirtualContainer = !this._virtualizationEnabled
            ? findScrollContainer(this.muya.domNode)
            : null;
        const nonVirtualAnchor = nonVirtualContainer
            ? this._captureHeadingAnchorNode(nonVirtualContainer, preferredHeading)
            : null;

        const activeContainer = virtualContainer ?? nonVirtualContainer;
        const canRestoreClampedOffset = Boolean(
            clampRestore
            && preferredHeading
            && clampRestore.heading === preferredHeading
            && isExpandingPreferred
            && activeContainer
            && Math.abs(activeContainer.scrollTop - clampRestore.clampedScrollTop) <= 2,
        );

        const structureChanged = this._refreshHeadingSections();
        this._syncHeadingCollapseDom();

        if (options.moveCaret !== false)
            this._moveCaretOutOfHiddenSection(preferredHeading);

        if (this._virtualizationEnabled) {
            this._rebuildVirtualOffsets(this._virtualStates);
            if (virtualContainer) {
                const postVirtualAnchorOffset = virtualAnchor
                    ? this._virtualOffsetAt(virtualAnchor.index)
                    : 0;
                const targetViewportOffset = canRestoreClampedOffset && clampRestore
                    ? clampRestore.preViewportOffset
                    : (virtualAnchor?.viewportOffset ?? 0);
                const clampDelta = canRestoreClampedOffset && clampRestore && virtualAnchor
                    ? (virtualAnchor.viewportOffset - clampRestore.preViewportOffset)
                    : 0;
                const intendedScrollTop = virtualAnchor
                    ? Math.max(0, preVirtualScrollTop + (postVirtualAnchorOffset - preVirtualAnchorOffset) + clampDelta)
                    : this._virtualLastScrollTop;
                virtualContainer.scrollTop = intendedScrollTop;
                const appliedScrollTop = virtualContainer.scrollTop;
                if (
                    preferredHeading
                    && this._collapsedHeadings.has(preferredHeading)
                    && intendedScrollTop - appliedScrollTop > 1
                ) {
                    this._collapseClampRestore = {
                        heading: preferredHeading,
                        preViewportOffset: targetViewportOffset,
                        clampedScrollTop: appliedScrollTop,
                    };
                }
                this.updateVirtualWindowForViewport(
                    appliedScrollTop,
                    virtualContainer.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
                );
                this._virtualLastScrollTop = appliedScrollTop;
                if (
                    virtualAnchor
                    && (preferredHeading !== null || structureChanged || this._collapsedHeadings.size > 0)
                ) {
                    this._virtualViewportAnchorIndex = virtualAnchor.index;
                    this._virtualViewportAnchorOffset = this._virtualOffsetAt(virtualAnchor.index) - appliedScrollTop;
                    this._virtualViewportAnchorExact = true;
                    this._virtualUserScrollIntent = false;
                }
                else {
                    this._virtualViewportAnchorIndex = null;
                    this._virtualViewportAnchorOffset = null;
                    this._virtualViewportAnchorExact = false;
                }
            }
        }
        else if (
            nonVirtualContainer
            && nonVirtualAnchor
            && this.domNode?.contains(nonVirtualAnchor.node)
        ) {
            const targetViewportOffset = canRestoreClampedOffset && clampRestore
                ? clampRestore.preViewportOffset
                : nonVirtualAnchor.viewportOffset;
            const postViewportOffset = nonVirtualAnchor.node.getBoundingClientRect().top
                - nonVirtualContainer.getBoundingClientRect().top;
            const delta = postViewportOffset - targetViewportOffset;
            if (Math.abs(delta) > 0.5) {
                const intendedScrollTop = Math.max(0, nonVirtualContainer.scrollTop + delta);
                nonVirtualContainer.scrollTop = intendedScrollTop;
                const appliedScrollTop = nonVirtualContainer.scrollTop;
                if (
                    preferredHeading
                    && this._collapsedHeadings.has(preferredHeading)
                    && intendedScrollTop - appliedScrollTop > 1
                ) {
                    this._collapseClampRestore = {
                        heading: preferredHeading,
                        preViewportOffset: targetViewportOffset,
                        clampedScrollTop: appliedScrollTop,
                    };
                }
            }
        }

        this.muya.eventCenter.emit('heading-collapse-change', {
            state: this.getHeadingCollapseState(),
            structureChanged,
        });
    }

    private _moveCaretOutOfHiddenSection(preferredHeading: Parent | null): void {
        if (this._hiddenVirtualRanges.length === 0)
            return;

        const selection = this.muya.editor.selection;
        const live = selection.getSelection();
        const anchorBlock = (live?.anchor.block ?? selection.anchorBlock) as Parent | null;
        const focusBlock = (live?.focus.block ?? selection.focusBlock) as Parent | null;
        const indexOf = (block: Parent | null): number => {
            const outMost = block?.outMostBlock;
            return outMost
                ? this.offset(outMost)
                : -1;
        };
        const hiddenIndex = [
            indexOf(anchorBlock),
            indexOf(focusBlock),
        ]
            .find(index => index >= 0 && this._isVirtualIndexHidden(index));
        if (hiddenIndex === undefined)
            return;

        let heading = preferredHeading;
        if (!heading) {
            heading = this._headingSections
                .filter(section => (
                    section.index < hiddenIndex
                    && section.end > hiddenIndex
                    && !this._isVirtualIndexHidden(section.index)
                ))
                .at(-1)
                ?.block ?? null;
        }
        const content = heading?.firstContentInDescendant();
        if (!content)
            return;
        content.setCursor(content.text.length, content.text.length, true);
        this.muya.editor.activeContentBlock = content;
    }

    private _findHeadingSection(slug: string): IHeadingSection | null {
        this._refreshHeadingSections();
        return this._headingSectionBySlug.get(slug) ?? null;
    }

    getCollapsedHeadingIndices(): number[] {
        if (this._collapsedHeadings.size === 0)
            return [];
        if (this._headingStructureDirty)
            this._refreshHeadingSections();
        return this._headingSections
            .filter(section => this._collapsedHeadings.has(section.block))
            .map(section => section.index);
    }

    restoreCollapsedHeadingIndices(indices: readonly number[]): void {
        this._refreshHeadingSections();
        this._updateHeadingKeys();
        const byIndex = new Map(
            this._headingSections.map(section => [section.index, section]),
        );
        this._collapsedHeadings.clear();
        this._collapsedHeadingKeys.clear();
        this._collapsedHeadingLevelByKey.clear();
        for (const index of indices) {
            const section = byIndex.get(index);
            if (!section?.hasContent)
                continue;
            this._collapsedHeadings.add(section.block);
            const key = this._headingKeyByBlock.get(section.block);
            if (key) {
                this._collapsedHeadingKeys.add(key);
                this._collapsedHeadingLevelByKey.set(key, section.level);
            }
        }
        this._applyHeadingCollapse({ moveCaret: true });
    }

    getHeadingCollapseState(): IHeadingCollapseState[] {
        this._refreshHeadingSections();
        this._updateHeadingKeys();
        return this._headingSections.map(section => ({
            key: this._headingKeyByBlock.get(section.block) ?? stableSlug(section.block),
            level: section.level,
            collapsed: this._collapsedHeadings.has(section.block),
            collapsible: section.hasContent,
        }));
    }

    setHeadingCollapseState(state: readonly IHeadingCollapseState[]): void {
        this._refreshHeadingSections();
        this._updateHeadingKeys();
        const byKey = new Map(
            this._headingSections.map(section => [
                this._headingKeyByBlock.get(section.block) ?? stableSlug(section.block),
                section,
            ]),
        );
        this._collapsedHeadings.clear();
        this._collapsedHeadingKeys.clear();
        this._collapsedHeadingLevelByKey.clear();
        for (const entry of state) {
            const section = byKey.get(entry.key);
            if (entry.collapsed && section?.hasContent) {
                this._collapsedHeadingKeys.add(entry.key);
                this._collapsedHeadingLevelByKey.set(entry.key, section.level);
                this._collapsedHeadings.add(section.block);
            }
        }
        this._applyHeadingCollapse({ moveCaret: false });
    }

    setHeadingCollapsed(slug: string, collapsed: boolean): boolean {
        const section = this._findHeadingSection(slug);
        if (!section)
            return false;
        if (collapsed && (!section.hasContent || this._isComposing()))
            return false;
        this._setHeadingSectionCollapsed(section, collapsed);
        this._applyHeadingCollapse({
            moveCaret: true,
            preferredHeading: section.block,
        });
        return true;
    }

    toggleHeadingCollapse(heading: Parent): boolean {
        if (this._isComposing())
            return false;
        this._refreshHeadingSections();
        const section = this._headingSections.find(candidate => candidate.block === heading);
        if (!section?.hasContent)
            return false;
        this._setHeadingSectionCollapsed(section, !this._collapsedHeadings.has(heading));
        this._applyHeadingCollapse({ moveCaret: true, preferredHeading: heading });
        return true;
    }

    /**
     * Toggle fold state for the active heading (or innermost enclosing heading
     * section covering the current caret) without mutating Markdown.
     */
    toggleCurrentHeadingCollapse(): boolean {
        if (this._isComposing())
            return false;
        this._refreshHeadingSections();
        const selection = this.muya.editor.selection;
        const live = selection.getSelection();
        const block = (live?.anchor.block ?? selection.anchorBlock ?? this.muya.editor.activeContentBlock) as Parent | null;
        const outMost = block?.outMostBlock;
        if (!outMost)
            return false;
        const currentIndex = this.offset(outMost);
        if (currentIndex < 0)
            return false;

        const section = this._headingSections
            .filter(candidate => (
                candidate.hasContent
                && currentIndex >= candidate.index
                && currentIndex < candidate.end
                && !this._isVirtualIndexHidden(candidate.index)
            ))
            .at(-1);
        if (!section)
            return false;

        this._setHeadingSectionCollapsed(section, !this._collapsedHeadings.has(section.block));
        this._applyHeadingCollapse({ moveCaret: true, preferredHeading: section.block });
        return true;
    }

    /** Fold every collapsible heading section in the current document. */
    collapseAllHeadings(): boolean {
        if (this._isComposing())
            return false;
        this._refreshHeadingSections();
        const collapsibleSections = this._headingSections.filter(section => section.hasContent);
        if (collapsibleSections.length === 0)
            return false;

        let changed = false;
        for (const section of collapsibleSections) {
            if (!this._collapsedHeadings.has(section.block)) {
                this._setHeadingSectionCollapsed(section, true);
                changed = true;
            }
        }
        if (changed)
            this._applyHeadingCollapse({ moveCaret: true, preferredHeading: null });
        return true;
    }

    /** Expand every currently folded heading section in the current document. */
    expandAllHeadings(): boolean {
        if (this._isComposing())
            return false;
        this._refreshHeadingSections();
        const collapsibleSections = this._headingSections.filter(section => section.hasContent);
        let changed = false;
        for (const section of this._headingSections) {
            if (this._collapsedHeadings.has(section.block)) {
                this._setHeadingSectionCollapsed(section, false);
                changed = true;
            }
        }
        if (changed)
            this._applyHeadingCollapse({ moveCaret: false });
        return changed || collapsibleSections.length > 0;
    }

    /**
     * Expand only the collapsed ancestors that hide a heading target. The
     * target heading keeps its own collapsed state; callers that need to reveal
     * body content use revealBlockTarget instead.
     */
    revealHeadingTarget(slug: string): boolean {
        const target = this._findHeadingSection(slug);
        if (!target)
            return false;

        let changed = false;
        for (const candidate of this._headingSections) {
            if (
                candidate.level < target.level
                && candidate.index < target.index
                && candidate.end > target.index
                && this._collapsedHeadings.has(candidate.block)
            ) {
                this._setHeadingSectionCollapsed(candidate, false);
                changed = true;
            }
        }
        if (changed)
            this._applyHeadingCollapse({ moveCaret: false });
        return true;
    }

    /**
     * Expand every section containing a body block. Strict containment means a
     * heading index expands its ancestors but not the heading's own section.
     */
    revealBlockTarget(index: number): boolean {
        if (!Number.isInteger(index) || index < 0 || index >= this.children.length)
            return false;
        this._refreshHeadingSections();
        let changed = false;
        for (const section of this._headingSections) {
            if (
                section.index < index
                && section.end > index
                && this._collapsedHeadings.has(section.block)
            ) {
                this._setHeadingSectionCollapsed(section, false);
                changed = true;
            }
        }
        if (changed)
            this._applyHeadingCollapse({ moveCaret: false });
        return true;
    }

    revealElementTarget(element: Element): boolean {
        const virtual = element.closest('[data-virtual-block-index]');
        const rawIndex = virtual?.getAttribute('data-virtual-block-index');
        const parsed = rawIndex === null || rawIndex === undefined
            ? Number.NaN
            : Number(rawIndex);
        if (Number.isInteger(parsed))
            return this.revealBlockTarget(parsed);

        let node: Element | null = element;
        while (
            node?.parentElement
            && !node.parentElement.classList.contains('mu-container')
            && !node.parentElement.classList.contains('mu-virtual-segment')
        ) {
            node = node.parentElement;
        }
        const block = node ? (node as HTMLElement)[BLOCK_DOM_PROPERTY] : null;
        if (!(block instanceof Parent))
            return false;
        return this.revealBlockTarget(this.offset(block));
    }

    isTocItemVisible(slug: string): boolean {
        // Called once per outline entry when the active-highlight list is
        // rebuilt. Keep it a map lookup; structure refresh happens on the
        // collapse/tab/TOC change boundaries instead.
        const section = this._headingSectionBySlug.get(slug);
        return section
            ? !this._isVirtualIndexHidden(section.index)
            : false;
    }

    isWindowed(): boolean {
        return this._virtualizationEnabled;
    }

    getVirtualizationSnapshot(): IVirtualizationSnapshot {
        const totalBlocks = this._virtualBlocks.length;
        const totalEstimatedHeight = this._virtualOffsetIndex.total();
        const mountedSegments = new Set<number>();
        for (const index of this._virtualMountedIndexes)
            mountedSegments.add(Math.floor(index / VIRTUAL_RENDERER_SEGMENT_BLOCKS));
        const totalSegments = this._virtualSegmentCount();
        return {
            enabled: this._virtualizationEnabled,
            totalBlocks,
            mountedBlocks: this._virtualizationEnabled
                ? this._virtualMountedIndexes.size
                : this.children.length,
            materializedBlocks: this._virtualizationEnabled
                ? this._virtualMaterializedIndexes.size
                : this.children.length,
            retainedDetachedDomBlocks: this._virtualizationEnabled
                ? Math.max(0, this._virtualMaterializedIndexes.size - this._virtualMountedIndexes.size)
                : 0,
            pendingDetachedBlocks: this._pendingDetachedBlockCount(),
            windowStart: this._virtualWindowStart,
            windowEnd: this._virtualWindowEnd,
            beforeHeight: this._virtualizationEnabled
                ? this._virtualOffsetAt(this._virtualWindowStart)
                : 0,
            afterHeight: this._virtualizationEnabled
                ? Math.max(
                        0,
                        totalEstimatedHeight - this._virtualOffsetAt(this._virtualWindowEnd),
                    )
                : 0,
            totalEstimatedHeight,
            viewportHeight: this._virtualLastViewportHeight,
            renderCacheEntries: this._renderCache.size,
            segmentSize: VIRTUAL_RENDERER_SEGMENT_BLOCKS,
            totalSegments,
            mountedSegments: this._virtualizationEnabled ? mountedSegments.size : 0,
            windowStartSegment: totalSegments > 0
                ? Math.min(totalSegments - 1, Math.floor(this._virtualWindowStart / VIRTUAL_RENDERER_SEGMENT_BLOCKS))
                : 0,
            windowEndSegment: this._virtualWindowEnd > 0
                ? Math.min(totalSegments, Math.ceil(this._virtualWindowEnd / VIRTUAL_RENDERER_SEGMENT_BLOCKS))
                : 0,
            geometryRevision: this._virtualGeometryRevision,
        };
    }

    private _virtualNavigationScrollTop(
        container: HTMLElement,
        target: { index: number; viewportOffset: number },
    ): number {
        const totalHeight = this._virtualOffsetIndex.total();
        const maxScrollTop = Math.max(0, totalHeight - container.clientHeight);
        const blockNode = this._virtualBlocks[target.index]?.domNode;

        // Once the approximate virtual jump has mounted the target block, its
        // real DOM position is authoritative. This automatically includes the
        // spacer boundary and collapsed margins that an estimate cannot know
        // exactly, so TOC navigation lands on the requested logical block.
        if (blockNode && this.domNode?.contains(blockNode)) {
            const containerTop = container.getBoundingClientRect().top;
            const blockTop = blockNode.getBoundingClientRect().top;
            const exactScrollTop
                = container.scrollTop + blockTop - containerTop - target.viewportOffset;
            return Math.max(0, Math.min(maxScrollTop, exactScrollTop));
        }

        return Math.max(
            0,
            Math.min(
                maxScrollTop,
                this._virtualOffsetAt(target.index) - target.viewportOffset,
            ),
        );
    }

    revealBlock(index: number, options: { viewportOffset?: number } = {}): boolean {
        if (
            !this._virtualizationEnabled
            || !this._virtualScrollContainer
            || !Number.isInteger(index)
            || index < 0
            || index >= this._virtualBlocks.length
        ) {
            return false;
        }

        this.prepareForNavigation();
        // A new logical navigation request supersedes any pointer/keyboard intent
        // captured while the user clicked the link/TOC item that initiated it.
        // Otherwise the first programmatic scroll event can be misclassified as
        // user redirection and cancel this target before hydration reaches it.
        this._virtualUserScrollIntent = false;
        this._virtualNavigationTarget = {
            index,
            viewportOffset: Math.max(0, options.viewportOffset ?? 0),
        };
        const container = this._virtualScrollContainer;
        const targetScrollTop = this._virtualNavigationScrollTop(
            container,
            this._virtualNavigationTarget,
        );
        this.updateVirtualWindowForViewport(
            targetScrollTop,
            container.clientHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
        );
        const exactTargetScrollTop = this._virtualNavigationScrollTop(
            container,
            this._virtualNavigationTarget,
        );
        if (Math.abs(container.scrollTop - exactTargetScrollTop) > 1)
            container.scrollTop = exactTargetScrollTop;
        return true;
    }

    getBlockOffset(index: number): number | null {
        if (
            !this._virtualizationEnabled
            || !Number.isInteger(index)
            || index < 0
            || index >= this._virtualBlocks.length
        ) {
            return null;
        }
        return this._virtualOffsetAt(index);
    }

    // Virtualization diagnostics/tests only. Desktop must use the document-surface contract.
    getVirtualBlockOffset(index: number): number | null {
        return this.getBlockOffset(index);
    }

    getVirtualizationPrototypeSnapshot(): IVirtualizationSnapshot {
        return this.getVirtualizationSnapshot();
    }

    private _publishVirtualizationDiagnostics(): void {
        const { domNode } = this;
        if (!domNode)
            return;

        if (!this._virtualizationEnabled) {
            for (const key of [
                'virtualizationEnabled',
                'virtualTotalBlocks',
                'virtualMountedBlocks',
                'virtualMaterializedBlocks',
                'virtualRetainedDetachedBlocks',
                'virtualPendingDetachedBlocks',
                'virtualWindowStart',
                'virtualWindowEnd',
                'virtualSegmentSize',
                'virtualTotalSegments',
                'virtualMountedSegments',
                'virtualWindowStartSegment',
                'virtualWindowEndSegment',
            ] as const) {
                if (domNode.dataset[key] !== undefined)
                    delete domNode.dataset[key];
            }
            return;
        }

        const snapshot = this.getVirtualizationSnapshot();
        const setDiagnostic = (key: keyof DOMStringMap, value: string): void => {
            if (domNode.dataset[key] !== value)
                domNode.dataset[key] = value;
        };
        setDiagnostic('virtualizationEnabled', 'true');
        setDiagnostic('virtualTotalBlocks', String(snapshot.totalBlocks));
        setDiagnostic('virtualMountedBlocks', String(snapshot.mountedBlocks));
        setDiagnostic('virtualMaterializedBlocks', String(snapshot.materializedBlocks));
        setDiagnostic('virtualRetainedDetachedBlocks', String(snapshot.retainedDetachedDomBlocks));
        setDiagnostic('virtualPendingDetachedBlocks', String(snapshot.pendingDetachedBlocks));
        setDiagnostic('virtualWindowStart', String(snapshot.windowStart));
        setDiagnostic('virtualWindowEnd', String(snapshot.windowEnd));
        setDiagnostic('virtualSegmentSize', String(snapshot.segmentSize));
        setDiagnostic('virtualTotalSegments', String(snapshot.totalSegments));
        setDiagnostic('virtualMountedSegments', String(snapshot.mountedSegments));
        setDiagnostic('virtualWindowStartSegment', String(snapshot.windowStartSegment));
        setDiagnostic('virtualWindowEndSegment', String(snapshot.windowEndSegment));
    }

    private _startProgressiveRender(
        state: TState[],
        startIndex: number,
        cloneBlocks: boolean,
        progressiveStartDelayMs: number,
    ): void {
        if (startIndex >= state.length)
            return;

        this._cloneProgressiveBlocks = cloneBlocks;
        this._progressiveStates = state;
        this._progressiveIndex = startIndex;
        this._progressiveRemainingHeight = estimateStatesHeight(state, startIndex);
        this._progressiveCompletion = new Promise((resolve) => {
            this._resolveProgressiveCompletion = resolve;
        });

        const spacer = document.createElement('div');
        spacer.className = 'mu-progressive-render-placeholder';
        spacer.setAttribute('aria-hidden', 'true');
        spacer.style.height = `${this._progressiveRemainingHeight}px`;
        spacer.style.pointerEvents = 'none';
        spacer.style.userSelect = 'none';
        this._progressiveSpacer = spacer;
        this.domNode!.appendChild(spacer);

        const generation = this._progressiveGeneration;
        // Leave two paint boundaries before background work starts. The
        // initial cold mount can still opt into its small startup delay, but
        // tab switches use the idle scheduler instead of a fixed quiet window.
        this._progressiveFrameId = requestAnimationFrame(() => {
            if (generation !== this._progressiveGeneration)
                return;

            this._progressiveFrameId = requestAnimationFrame(() => {
                if (generation !== this._progressiveGeneration)
                    return;

                this._progressiveTimerId = setTimeout(() => {
                    this._progressiveTimerId = null;
                    this._scheduleProgressiveWork(generation);
                }, progressiveStartDelayMs);
            });
        });
    }

    private _scheduleProgressiveWork(generation: number): void {
        const scheduler = idleScheduler();
        if (typeof scheduler.requestIdleCallback === 'function') {
            this._progressiveIdleCallbackId = scheduler.requestIdleCallback((deadline) => {
                this._progressiveIdleCallbackId = null;
                const budgetMs = deadline
                    ? Math.min(PROGRESSIVE_RENDER_CHUNK_BUDGET_MS, Math.max(0, deadline.timeRemaining()))
                    : PROGRESSIVE_RENDER_CHUNK_BUDGET_MS;
                if (budgetMs > 0)
                    this._renderProgressiveChunk(generation, budgetMs);
                else
                    this._scheduleProgressiveWork(generation);
            });
            return;
        }

        this._progressiveFrameId = requestAnimationFrame(() => {
            this._progressiveFrameId = null;
            this._renderProgressiveChunk(generation);
        });
    }

    private _renderProgressiveChunk(
        generation: number,
        budgetMs = PROGRESSIVE_RENDER_CHUNK_BUDGET_MS,
    ): void {
        if (generation !== this._progressiveGeneration)
            return;

        const states = this._progressiveStates;
        if (!states) {
            this._finishProgressiveRender();
            return;
        }

        // Measure the expensive operation itself. Advancing an index in a
        // tight loop is cheap and would otherwise select the whole document
        // before `_mountBlocks` constructs any of its DOM.
        const startedAt = performance.now();
        const blocks: Parent[] = [];
        do {
            const state = states[this._progressiveIndex];
            if (!state)
                break;

            const renderState = this._cloneProgressiveBlocks
                ? deepClone(state)
                : state;
            blocks.push(ScrollPage.loadBlock(renderState.name).create(this.muya, renderState));
            this._progressiveRemainingHeight -= estimateStateHeight(state);
            this._progressiveIndex += 1;
        }
        while (
            this._progressiveIndex < states.length
            && performance.now() - startedAt < budgetMs
        );

        this._appendBlocks(blocks, true);
        this._progressiveRemainingHeight = Math.max(0, this._progressiveRemainingHeight);
        if (this._progressiveSpacer)
            this._progressiveSpacer.style.height = `${this._progressiveRemainingHeight}px`;

        if (this._progressiveIndex >= states.length) {
            this._finishProgressiveRender();
            return;
        }

        this._scheduleProgressiveWork(generation);
    }

    private _finishProgressiveRender(): void {
        this._progressiveSpacer?.remove();
        this._progressiveSpacer = null;
        this._progressiveStates = null;
        this._progressiveIndex = 0;
        this._progressiveRemainingHeight = 0;
        this._cloneProgressiveBlocks = false;

        const resolve = this._resolveProgressiveCompletion;
        this._resolveProgressiveCompletion = null;
        this._progressiveCompletion = null;
        resolve?.();
    }

    private _detachRenderedBlocks(): Parent[] {
        const detached: Parent[] = [];
        this.children.forEach(child => detached.push(child as Parent));

        this.children.clear();
        this._childIndexCacheDirty = true;
        this._cachedChildrenList = [];
        this._cachedChildIndexes.clear();

        detached.forEach((block) => {
            block.parent = null;
            block.prev = null;
            block.next = null;
        });

        const domNode = this.domNode;
        if (domNode) {
            const selection = domNode.ownerDocument.getSelection();
            const selectionIsInside = selection?.rangeCount
                && ((selection.anchorNode && domNode.contains(selection.anchorNode))
                    || (selection.focusNode && domNode.contains(selection.focusNode)));
            if (selectionIsInside)
                selection?.removeAllRanges();

            // Remove the entire rendered surface in one DOM operation. The
            // detached block roots are disposed incrementally below.
            domNode.replaceChildren();
        }

        return detached;
    }

    private _trimDetachedBlockBatches(maxRemaining: number): void {
        const targetLength = Math.max(0, maxRemaining);
        while (this._detachedBlockBatches.length - this._detachedBatchIndex > targetLength) {
            const batch = this._detachedBlockBatches[this._detachedBatchIndex];
            if (batch) {
                for (let index = this._detachedBlockIndex; index < batch.length; index += 1)
                    batch[index]?.dispose();
                this._detachedBlockBatches[this._detachedBatchIndex] = [];
            }
            this._detachedBatchIndex += 1;
            this._detachedBlockIndex = 0;
        }
        if (this._detachedBatchIndex >= this._detachedBlockBatches.length) {
            this._detachedBlockBatches = [];
            this._detachedBatchIndex = 0;
            this._detachedBlockIndex = 0;
        }
        else if (this._detachedBatchIndex > 0) {
            this._detachedBlockBatches.splice(0, this._detachedBatchIndex);
            this._detachedBatchIndex = 0;
        }
    }

    private _queueDetachedBlocks(blocks: Parent[]): void {
        if (blocks.length === 0)
            return;

        this._trimDetachedBlockBatches(MAX_PENDING_DETACHED_BATCHES - 1);
        this._detachedBlockBatches.push(blocks);
        this._publishVirtualizationDiagnostics();
        this._scheduleDetachedDisposal();
    }

    private _buildRenderedCacheEntry(
        key: string | null,
        state: TState[] | null,
        progressiveStates: TState[] | null,
        progressiveIndex: number,
        cloneBlocks: boolean,
        blocks: Parent[],
    ): IRenderedCacheEntry | null {
        if (!key || !state)
            return null;

        const complete = progressiveStates === null && blocks.length === state.length;
        const partial = progressiveStates === state
            && progressiveIndex > 0
            && progressiveIndex < state.length
            && blocks.length === progressiveIndex;
        if (!complete && !partial)
            return null;

        const cachedBlockCount = state.length > PROGRESSIVE_RENDER_THRESHOLD
            ? Math.min(PROGRESSIVE_RENDER_INITIAL_BLOCKS, blocks.length)
            : blocks.length;
        const cachedBlocks = blocks.slice(0, cachedBlockCount);
        if (cachedBlockCount < blocks.length)
            this._queueDetachedBlocks(blocks.slice(cachedBlockCount));

        return {
            state,
            stateSignature: stateSignature(state),
            blocks: cachedBlocks,
            mountedCount: cachedBlockCount,
            cloneBlocks,
        };
    }

    private _storeRenderedCacheEntry(key: string, entry: IRenderedCacheEntry): void {
        const existing = this._renderCache.get(key);
        if (existing)
            this._queueDetachedBlocks(existing.blocks);

        this._renderCache.delete(key);
        this._renderCache.set(key, entry);

        while (this._renderCache.size > MAX_RENDER_CACHE_ENTRIES) {
            const oldestKey = this._renderCache.keys().next().value;
            if (oldestKey === undefined)
                break;

            const oldest = this._renderCache.get(oldestKey);
            this._renderCache.delete(oldestKey);
            if (oldest)
                this._queueDetachedBlocks(oldest.blocks);
        }
    }

    private _takeRenderedCacheEntry(
        key: string | null,
        state: TState[],
        progressive: boolean,
    ): IRenderedCacheEntry | null {
        if (!key)
            return null;

        const entry = this._renderCache.get(key);
        if (!entry)
            return null;

        this._renderCache.delete(key);
        const targetSignature = entry.state === state
            ? entry.stateSignature
            : stateSignature(state);
        const stateMatches = entry.state === state
            || (entry.stateSignature !== null && entry.stateSignature === targetSignature);
        const shapeMatches = entry.mountedCount === entry.blocks.length
            && entry.mountedCount <= state.length
            && (entry.mountedCount === state.length || state.length > PROGRESSIVE_RENDER_THRESHOLD);
        if (!progressive || !stateMatches || !shapeMatches) {
            this._queueDetachedBlocks(entry.blocks);
            return null;
        }

        return entry;
    }

    private _restoreRenderedCacheEntry(
        state: TState[],
        entry: IRenderedCacheEntry,
        progressiveStartDelayMs: number,
    ): void {
        this._renderedState = state;
        this._appendBlocks(entry.blocks);
        if (entry.mountedCount < state.length) {
            this._startProgressiveRender(
                state,
                entry.mountedCount,
                entry.cloneBlocks,
                progressiveStartDelayMs,
            );
        }
    }

    private _scheduleDetachedDisposal(): void {
        const hasPendingBatches = this._detachedBatchIndex < this._detachedBlockBatches.length;
        if (
            !hasPendingBatches
            || this._detachedDisposalFrameId !== null
            || this._detachedDisposalIdleCallbackId !== null
        ) {
            return;
        }

        const scheduler = idleScheduler();
        if (typeof scheduler.requestIdleCallback === 'function') {
            this._detachedDisposalIdleCallbackId = scheduler.requestIdleCallback((deadline) => {
                this._detachedDisposalIdleCallbackId = null;
                const budgetMs = deadline
                    ? Math.min(DETACHED_BLOCK_DISPOSAL_BUDGET_MS, Math.max(0, deadline.timeRemaining()))
                    : DETACHED_BLOCK_DISPOSAL_BUDGET_MS;
                if (budgetMs > 0)
                    this._disposeDetachedBlocksChunk(budgetMs);
                else
                    this._scheduleDetachedDisposal();
            });
            return;
        }

        // Keep the fallback on two paint boundaries for browsers without an
        // idle callback implementation.
        this._detachedDisposalFrameId = requestAnimationFrame(() => {
            this._detachedDisposalFrameId = requestAnimationFrame(() => {
                this._detachedDisposalFrameId = null;
                this._disposeDetachedBlocksChunk();
            });
        });
    }

    private _disposeDetachedBlocksChunk(
        budgetMs = DETACHED_BLOCK_DISPOSAL_BUDGET_MS,
    ): void {
        const startedAt = performance.now();
        while (
            this._detachedBatchIndex < this._detachedBlockBatches.length
            && performance.now() - startedAt < budgetMs
        ) {
            const batch = this._detachedBlockBatches[this._detachedBatchIndex];
            const block = batch[this._detachedBlockIndex];
            if (block) {
                block.dispose();
                // Release already-disposed refs so partial drains do not keep
                // detached trees alive until the entire queue empties.
                (batch as Array<Parent | undefined>)[this._detachedBlockIndex] = undefined;
            }
            this._detachedBlockIndex += 1;
            if (this._detachedBlockIndex >= batch.length) {
                this._detachedBlockBatches[this._detachedBatchIndex] = [];
                this._detachedBatchIndex += 1;
                this._detachedBlockIndex = 0;
            }
        }

        if (this._detachedBatchIndex >= this._detachedBlockBatches.length) {
            this._detachedBlockBatches = [];
            this._detachedBatchIndex = 0;
            this._detachedBlockIndex = 0;
        }
        this._publishVirtualizationDiagnostics();
        this._scheduleDetachedDisposal();
    }

    private _disposeDetachedBlocksImmediately(): void {
        for (let batchIndex = this._detachedBatchIndex; batchIndex < this._detachedBlockBatches.length; batchIndex += 1) {
            const batch = this._detachedBlockBatches[batchIndex];
            const blockIndex = batchIndex === this._detachedBatchIndex
                ? this._detachedBlockIndex
                : 0;
            for (let index = blockIndex; index < batch.length; index += 1)
                batch[index].dispose();
        }
        this._detachedBlockBatches = [];
        this._detachedBatchIndex = 0;
        this._detachedBlockIndex = 0;
        this._publishVirtualizationDiagnostics();
    }

    private _cancelProgressiveRender(): void {
        this._progressiveGeneration += 1;
        if (this._progressiveFrameId !== null)
            cancelAnimationFrame(this._progressiveFrameId);
        const scheduler = idleScheduler();
        if (
            this._progressiveIdleCallbackId !== null
            && typeof scheduler.cancelIdleCallback === 'function'
        ) {
            scheduler.cancelIdleCallback(this._progressiveIdleCallbackId);
        }
        if (this._progressiveTimerId !== null)
            clearTimeout(this._progressiveTimerId);

        this._progressiveFrameId = null;
        this._progressiveIdleCallbackId = null;
        this._progressiveTimerId = null;
        this._progressiveSpacer?.remove();
        this._progressiveSpacer = null;
        this._progressiveStates = null;
        this._progressiveIndex = 0;
        this._progressiveRemainingHeight = 0;
        this._cloneProgressiveBlocks = false;

        const resolve = this._resolveProgressiveCompletion;
        this._resolveProgressiveCompletion = null;
        this._progressiveCompletion = null;
        resolve?.();
    }

    updateState(
        state: TState[],
        progressive = true,
        cloneBlocks = false,
        progressiveStartDelayMs = 0,
        renderCacheKey: string | null = null,
    ) {
        const previousKey = this._renderCacheKey;
        const previousState = this._renderedState;
        const previousProgressiveStates = this._progressiveStates;
        const previousProgressiveIndex = this._progressiveIndex;
        const previousCloneBlocks = this._cloneProgressiveBlocks;
        const previousWasVirtualized = this._virtualizationEnabled;
        const targetIsCurrent = renderCacheKey !== null && renderCacheKey === previousKey;
        let targetEntry: IRenderedCacheEntry | null = null;
        if (!targetIsCurrent) {
            targetEntry = this._takeRenderedCacheEntry(renderCacheKey, state, progressive);
        }
        else {
            const staleEntry = this._renderCache.get(renderCacheKey);
            if (staleEntry) {
                this._renderCache.delete(renderCacheKey);
                this._queueDetachedBlocks(staleEntry.blocks);
            }
        }

        this._cancelProgressiveRender();
        this._teardownVirtualization();
        const detached = this._detachRenderedBlocks();

        const cacheEntry = previousWasVirtualized
            ? null
            : this._buildRenderedCacheEntry(
                    previousKey === renderCacheKey
                        ? null
                        : previousKey,
                    previousState,
                    previousProgressiveStates,
                    previousProgressiveIndex,
                    previousCloneBlocks,
                    detached,
                );
        if (cacheEntry)
            this._storeRenderedCacheEntry(previousKey as string, cacheEntry);
        else
            this._queueDetachedBlocks(detached);

        this._renderCacheKey = renderCacheKey;
        if (state.length > PROGRESSIVE_RENDER_THRESHOLD && shouldUseVirtualization(this.muya)) {
            if (targetEntry)
                this._queueDetachedBlocks(targetEntry.blocks);
            this._mountVirtualization(state, cloneBlocks);
        }
        else if (targetEntry) {
            this._restoreRenderedCacheEntry(state, targetEntry, progressiveStartDelayMs);
        }
        else if (progressive) {
            this._mountState(state, cloneBlocks, progressiveStartDelayMs);
        }
        else {
            this._renderedState = state;
            this._mountBlocks(state, false, cloneBlocks);
        }

        // updateState is the whole-document render boundary (setContent,
        // replaceContent, undo/redo rebuild). Unlike incremental text edits it
        // may replace every block without a child-structure callback, so always
        // re-evaluate heading controls here.
        this._refreshHeadingSections();
        this._syncHeadingCollapseDom();
        this.muya.eventCenter.emit('heading-collapse-change', {
            state: this.getHeadingCollapseState(),
        });
    }

    private _authoritativeVirtualViewport(): { scrollTop: number; viewportHeight: number } {
        const container = this._virtualScrollContainer;
        if (!container) {
            return {
                scrollTop: this._virtualLastScrollTop,
                viewportHeight: this._virtualLastViewportHeight,
            };
        }

        let scrollTop = Math.max(0, container.scrollTop);
        if (this._virtualResizeCorrectionTarget !== null) {
            scrollTop = this._virtualResizeCorrectionTarget;
        }
        else if (this._virtualNavigationTarget !== null) {
            scrollTop = this._virtualNavigationScrollTop(container, this._virtualNavigationTarget);
        }

        return {
            scrollTop,
            viewportHeight: container.clientHeight || this._virtualLastViewportHeight || VIRTUAL_RENDERER_DEFAULT_VIEWPORT_PX,
        };
    }

    private _updateActiveVirtualBlockAdvance(state: TState[]): void {
        const activeOutMost = this.muya.editor.activeContentBlock?.outMostBlock;
        const activeIndex = activeOutMost
            ? this._virtualBlockIndexes.get(activeOutMost)
            : undefined;
        if (
            activeIndex === undefined
            || this._isVirtualIndexHidden(activeIndex)
            || this._virtualMeasuredHeights.has(activeIndex)
        ) {
            return;
        }
        const typography: IVirtualTypography = {
            fontSize: this.muya.options.fontSize,
            lineHeight: this.muya.options.lineHeight,
            paragraphSpacing: this.muya.options.paragraphSpacing,
        };
        const nextAdvance = estimateVirtualBlockAdvance(
            state,
            activeIndex,
            this._virtualGeometryWidth ?? undefined,
            typography,
        );
        const currentAdvance = this._virtualOffsetAt(activeIndex + 1)
            - this._virtualOffsetAt(activeIndex);
        if (Math.abs(nextAdvance - currentAdvance) >= 0.5) {
            this._virtualOffsetIndex.update(activeIndex, nextAdvance);
            this._updateVirtualSegmentOffsetForBlock(activeIndex);
            this._virtualGeometryRevision += 1;
        }
    }

    /** Keep the render-cache state aligned after an incremental tree update. */
    setRenderedState(state: TState[]): void {
        this._renderedState = state;
        if (this._virtualizationEnabled) {
            if (!this._virtualStructureDirty && state.length === this._virtualBlocks.length) {
                this._virtualStates = state;
                if (this._headingStructureDirty) {
                    this._refreshHeadingSections();
                    this._syncHeadingCollapseDom();
                    this.muya.eventCenter.emit('heading-collapse-change', {
                        state: this.getHeadingCollapseState(),
                    });
                }
                this._updateActiveVirtualBlockAdvance(state);
                return;
            }
            const measuredByBlock = new Map<Parent, number>();
            for (const [index, height] of this._virtualMeasuredHeights) {
                const block = this._virtualBlocks[index];
                if (block)
                    measuredByBlock.set(block, height);
            }

            const blocks: Parent[] = [];
            this.children.forEach(child => blocks.push(child as Parent));
            this._virtualBlocks = blocks;
            this._virtualStates = state;
            // Incremental edits may shift indexes, but unchanged live block
            // objects keep their measured geometry. Re-key measurements by
            // block identity so typing in one block never throws the whole
            // document back to estimates and moves the virtual viewport.
            this._virtualMeasuredHeights.clear();
            for (let index = 0; index < blocks.length; index += 1) {
                const measuredHeight = measuredByBlock.get(blocks[index]);
                if (measuredHeight !== undefined)
                    this._virtualMeasuredHeights.set(index, measuredHeight);
            }
            this._reindexVirtualBlocks();
            if (this._headingStructureDirty || this._hasDetachedCollapsedBlocks()) {
                this._refreshHeadingSections();
                this._syncHeadingCollapseDom();
                this.muya.eventCenter.emit('heading-collapse-change', {
                    state: this.getHeadingCollapseState(),
                });
            }
            this._rebuildVirtualOffsets(state);
            this._virtualStructureDirty = false;
            // Structural edits can flush state before Chromium dispatches the
            // scroll event from a preceding programmatic reveal. The live
            // container is therefore the source of truth unless an explicit
            // resize/navigation transaction owns the viewport. Replaying the
            // cached scrollTop here can remount the document top and evict the
            // just-created caret block.
            const viewport = this._authoritativeVirtualViewport();
            this.updateVirtualWindowForViewport(viewport.scrollTop, viewport.viewportHeight);
            return;
        }

        if (this._headingStructureDirty || this._hasDetachedCollapsedBlocks()) {
            this._refreshHeadingSections();
            this._syncHeadingCollapseDom();
            this.muya.eventCenter.emit('heading-collapse-change', {
                state: this.getHeadingCollapseState(),
            });
        }

        if (this._progressiveStates === null)
            return;

        const mountedCount = this.children.length;
        if (mountedCount > state.length) {
            this._cancelProgressiveRender();
            return;
        }

        if (mountedCount === state.length) {
            this._finishProgressiveRender();
            return;
        }

        this._progressiveStates = state;
        this._progressiveIndex = mountedCount;
        this._progressiveRemainingHeight = estimateStatesHeight(state, mountedCount);
        if (this._progressiveSpacer)
            this._progressiveSpacer.style.height = `${this._progressiveRemainingHeight}px`;
    }

    /**
     * Find the content block by the path
     * @param {Array} path
     */
    queryBlock(path: TBlockPath) {
        if (path.length === 0)
            return this;

        const p = path.shift() as number;
        const block = this.find(p) as Parent & { queryBlock: (p: TBlockPath) => Parent | Content | undefined };
        return block && path.length
            ? block.queryBlock(path)
            : block;
    }

    updateRefLinkAndImage(label: string) {
        const REG = new RegExp(`\\[${label}\\](?!:)`);

        this.breadthFirstTraverse((node) => {
            if (node.isContent() && REG.test(node.text))
                node.update();
        });
    }

    handleBlurFromContent(block: Content) {
        this._blurFocus.blur = block;
        this._scheduleActiveStatusUpdate();
    }

    handleFocusFromContent(block: Content) {
        this._blurFocus.focus = block;
        this._scheduleActiveStatusUpdate();
    }

    private _scheduleActiveStatusUpdate() {
        const frameId = requestAnimationFrame(() => {
            this._activeStatusFrames.delete(frameId);
            this._updateActiveStatus();
        });
        this._activeStatusFrames.add(frameId);
    }

    override dispose(): void {
        this._cancelProgressiveRender();
        this._teardownVirtualization();
        if (this._detachedDisposalFrameId !== null)
            cancelAnimationFrame(this._detachedDisposalFrameId);
        const scheduler = idleScheduler();
        if (
            this._detachedDisposalIdleCallbackId !== null
            && typeof scheduler.cancelIdleCallback === 'function'
        ) {
            scheduler.cancelIdleCallback(this._detachedDisposalIdleCallbackId);
        }
        this._detachedDisposalFrameId = null;
        this._detachedDisposalIdleCallbackId = null;
        this._disposeDetachedBlocksImmediately();
        this._renderCache.forEach(entry => entry.blocks.forEach(block => block.dispose()));
        this._renderCache.clear();
        this._renderCacheKey = null;
        this._renderedState = null;
        this._activeStatusFrames.forEach(frameId => cancelAnimationFrame(frameId));
        this._activeStatusFrames.clear();
        this._blurFocus = { blur: null, focus: null };
        super.dispose();
    }

    private _updateActiveStatus = () => {
        const { blur, focus } = this._blurFocus;

        if (blur == null && focus == null)
            return;

        let needBlurBlocks: Parent[] = [];
        let needFocusBlocks: Parent[] = [];
        let block;

        if (blur && focus) {
            needFocusBlocks = focus.getAncestors();
            block = blur.parent;
            while (block && block.isParent && block.isParent() && !needFocusBlocks.includes(block)) {
                needBlurBlocks.push(block);
                block = block.parent;
            }
        }
        else if (blur) {
            needBlurBlocks = blur.getAncestors();
        }
        else if (focus) {
            needFocusBlocks = focus.getAncestors();
        }

        if (needBlurBlocks.length) {
            needBlurBlocks.forEach((b) => {
                b.active = false;
            });
        }

        if (needFocusBlocks.length) {
            needFocusBlocks.forEach((b) => {
                b.active = true;
            });
        }

        this._blurFocus = {
            blur: null,
            focus: null,
        };
    };

    // Create a new paragraph if click the blank area in editor.
    private _clickHandler(event: Event) {
        if (!isMouseEvent(event) || !isHTMLElement(event.target))
            return;

        const target = event.target;

        if (target[BLOCK_DOM_PROPERTY] === this) {
            const lastChild = this.lastChild as Parent | null;
            if (!lastChild)
                return;
            const lastContentBlock = lastChild.lastContentInDescendant();
            const { clientY } = event;
            const lastChildDom = lastChild.domNode;
            // A virtualized tail block can be dematerialized between selection
            // mouseup and the following click. Never dereference a stale DOM
            // node from that race; the next mounted click will handle the
            // blank-area behavior normally.
            if (!lastContentBlock || !lastChildDom || !lastChildDom.isConnected)
                return;
            const { bottom } = lastChildDom.getBoundingClientRect();

            if (clientY > bottom) {
                if (
                    lastChild.blockName === 'paragraph'
                    && lastContentBlock.text === ''
                ) {
                    lastContentBlock.setCursor(0, 0);
                }
                else {
                    const state = {
                        name: 'paragraph',
                        text: '',
                    };
                    const newNode = ScrollPage.loadBlock(state.name).create(
                        this.muya,
                        state,
                    );
                    this.append(newNode, 'user');
                    const cursorBlock = newNode.lastContentInDescendant();
                    cursorBlock.setCursor(0, 0, true);
                }
            }
        }
    }
}
