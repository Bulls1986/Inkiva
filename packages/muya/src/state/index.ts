import type { Doc, JSONOp, JSONOpList, Path } from 'ot-json1';
import type { Muya } from '../muya';
import type { TDiff } from '../utils';
import type { DocumentMutationKind } from './tocChange';
import type { TState } from './types';
import * as json1 from 'ot-json1';
import { deepClone } from '../utils';
import logger from '../utils/logger';
import { getTOC } from './getTOC';
import { MarkdownToState } from './markdownToState';

import StateToMarkdown from './stateToMarkdown';
import { classifyDocumentMutation, isTopLevelTocChange } from './tocChange';

const debug = logger('jsonState:');

// Re-parsing the same clean document on every tab return is unnecessary, but
// retaining every parsed AST would make memory grow with the number of tabs.
// Keep a small, input-size-bounded LRU for the document-first tab workflow. Edited
// documents leave this cache through immutable state application, while large
// documents above the budget are parsed normally and never retained here.
const MAX_MARKDOWN_STATE_CACHE_ENTRIES = 8;
const MAX_MARKDOWN_STATE_CACHE_CHARS = 1_024 * 1_024;

interface IMarkdownStateCacheEntry {
    state: TState[];
    chars: number;
}

// ot-json1 declares its document type as the opaque `Doc`. Muya treats the
// document as `TState[]`; bridging the two requires `unknown` casts that
// happen at every callsite. Concentrate them here so production code never
// writes `as unknown as Doc` itself.
export function asDoc(state: TState[] | TState): Doc {
    // eslint-disable-next-line no-restricted-syntax
    return state as unknown as Doc;
}

export function asState(doc: unknown): TState[] {
    return doc as TState[];
}

class JSONState {
    static invert(op: JSONOpList) {
        return json1.type.invert(op);
    }

    static compose(op1: JSONOpList, op2: JSONOpList) {
        return json1.type.compose(op1, op2);
    }

    static transform(
        op: JSONOpList,
        otherOp: JSONOpList,
        type: 'left' | 'right',
    ) {
        return json1.type.transform(op, otherOp, type);
    }

    private _operationCache: JSONOpList[] = [];

    // Handle of the scheduled deferred-op flush. Doubles as the "a flush is
    // already scheduled" guard (non-null ⇒ batching in progress), and lets
    // `setContent` cancel a pending batch that belongs to the outgoing
    // document (#2938).
    private _rafId: number | null = null;

    private _disposed = false;

    private _state: TState[] = [];

    private _markdownStateCache = new Map<string, IMarkdownStateCacheEntry>();

    private _markdownStateCacheChars = 0;

    private _markdownStateCacheOptionsKey = '';

    constructor(private _muya: Muya, stateOrMarkdown: TState[] | string) {
        this.setContent(stateOrMarkdown);
    }

    private _apply(op: JSONOp) {
        // ot-json1's noop is the literal `null`. `json1.type.apply` accepts it
        // and returns the doc unchanged — short-circuit instead so the rest of
        // the call site can treat `op` as definitely applied.
        if (op === null)
            return;
        this._state = asState(json1.type.apply(asDoc(this._state), op));
    }

    private _buildHistoryInverse(
        op: JSONOp,
        previousState: TState[],
        mutationKind: DocumentMutationKind,
    ): JSONOpList | undefined {
        // C1 is intentionally limited to structural edits: text and diagram
        // mutations keep their existing History inversion path. Structural ops
        // may need document context, so compute their inverse while the
        // authoritative pre-change state is still available. This walks only
        // the operation paths instead of forcing History to deep-clone the full
        // document through `prevDoc` on every structural edit.
        if (op === null || mutationKind !== 'structural')
            return undefined;

        return (json1.type.invertWithDoc(op, asDoc(previousState)) as JSONOpList | null) ?? undefined;
    }

    setContent(content: TState[] | string) {
        if (this._disposed)
            return;

        // A pending deferred-op batch belongs to the OUTGOING document. Applying
        // it to the new content would corrupt it (or throw and leave the flush
        // guard stuck, freezing all future edits). Drop the batch and cancel its
        // scheduled flush before swapping the state (#2938).
        if (this._rafId !== null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        this._operationCache = [];

        if (typeof content === 'object')
            this._setState(content);
        else
            this._setMarkdown(content);
    }

    private _setState(state: TState[]) {
        this._state = state;
    }

    private _setMarkdown(markdown: string) {
        this._syncMarkdownStateCacheOptions();

        const cached = this._markdownStateCache.get(markdown);
        if (cached) {
            // Map insertion order is the LRU order. Touch a cache hit so a
            // repeatedly toggled document remains available for later tabs.
            this._markdownStateCache.delete(markdown);
            this._markdownStateCache.set(markdown, cached);
            this._state = cached.state;
            return;
        }

        const state = this.markdownToState(markdown);
        this._state = state;

        const chars = markdown.length;
        if (chars > MAX_MARKDOWN_STATE_CACHE_CHARS)
            return;

        this._markdownStateCache.set(markdown, { state, chars });
        this._markdownStateCacheChars += chars;
        while (
            this._markdownStateCache.size > MAX_MARKDOWN_STATE_CACHE_ENTRIES
            || this._markdownStateCacheChars > MAX_MARKDOWN_STATE_CACHE_CHARS
        ) {
            const oldestMarkdown = this._markdownStateCache.keys().next().value;
            if (oldestMarkdown === undefined)
                break;

            const oldest = this._markdownStateCache.get(oldestMarkdown);
            this._markdownStateCache.delete(oldestMarkdown);
            this._markdownStateCacheChars -= oldest?.chars ?? 0;
        }
    }

    private _syncMarkdownStateCacheOptions(): void {
        const {
            footnote,
            isGitlabCompatibilityEnabled,
            trimUnnecessaryCodeBlockEmptyLines,
            frontMatter,
            math,
        } = this._muya.options;
        const optionsKey = [
            footnote,
            isGitlabCompatibilityEnabled,
            trimUnnecessaryCodeBlockEmptyLines,
            frontMatter,
            math,
        ].join('|');

        if (optionsKey === this._markdownStateCacheOptionsKey)
            return;

        this._markdownStateCache.clear();
        this._markdownStateCacheChars = 0;
        this._markdownStateCacheOptionsKey = optionsKey;
    }

    // Parse markdown into a block-state array with the editor's current
    // render-affecting options, WITHOUT mutating `this._state`. Used by
    // `buildReplaceOp` to compute the target state for a bulk replacement.
    markdownToState(markdown: string): TState[] {
        const {
            footnote,
            isGitlabCompatibilityEnabled,
            trimUnnecessaryCodeBlockEmptyLines,
            frontMatter,
            math,
        } = this._muya.options;

        return new MarkdownToState({
            footnote,
            isGitlabCompatibilityEnabled,
            trimUnnecessaryCodeBlockEmptyLines,
            frontMatter,
            math,
        }).generate(markdown);
    }

    /**
     * Build a single, fully-invertible ot-json1 op that turns the CURRENT
     * document state into `content` (markdown or a state array), and return it
     * together with the before/after states.
     *
     * The op is deliberately MOVE-FREE: it replaces each overlapping top-level
     * block, inserts the tail, and removes the surplus (highest index first).
     * It never emits a pick/drop `move`, so `json1.type.apply` reproduces the
     * target state exactly and `invertWithDoc` yields a lossless inverse. The op
     * is applied to the live tree via `ScrollPage.updateState` (a full rebuild),
     * never the incremental DOM walker, so arbitrary block-type changes are safe.
     */
    buildReplaceOp(content: TState[] | string): {
        op: JSONOpList;
        prevState: TState[];
        nextState: TState[];
    } {
        const prevState = this.getState();
        const nextState
            = typeof content === 'string'
                ? this.markdownToState(content)
                : deepClone(content);

        const components: JSONOpList[] = [];
        const max = Math.max(prevState.length, nextState.length);

        for (let i = 0; i < max; i++) {
            if (i < prevState.length && i < nextState.length) {
                if (
                    JSON.stringify(prevState[i]) !== JSON.stringify(nextState[i])
                ) {
                    components.push(
                        json1.replaceOp(
                            [i],
                            asDoc(prevState[i]),
                            asDoc(nextState[i]),
                        )!,
                    );
                }
            }
            else if (i < nextState.length) {
                components.push(json1.insertOp([i], asDoc(nextState[i]))!);
            }
        }

        // Remove surplus trailing blocks from the end so earlier indices stay
        // stable while composing.
        for (let i = prevState.length - 1; i >= nextState.length; i--)
            components.push(json1.removeOp([i])!);

        // Compose the components into one op. `json1.type.compose` returns
        // `JSONOp` (= null | JSONOpList) and its identity element is `null`
        // (composing onto `[]` throws "Empty descent"). Start from `null`, then
        // normalize the final result to the empty op `[]` when nothing changed
        // (the documents were identical) so callers can rely on `op.length`.
        let composed: JSONOp = null;
        for (const component of components)
            composed = json1.type.compose(composed, component);

        const op: JSONOpList = composed ?? [];

        return { op, prevState, nextState };
    }

    insertOperation(path: Path, state: TState) {
        if (this._disposed)
            return;

        const operation = json1.insertOp(path, asDoc(state))!;

        this._operationCache.push(operation);

        this._emitStateChange();
    }

    removeOperation(path: Path) {
        if (this._disposed)
            return;

        const operation = json1.removeOp(path)!;

        this._operationCache.push(operation);

        this._emitStateChange();
    }

    editOperation(path: Path, diff: TDiff[]) {
        if (this._disposed)
            return;

        const operation = json1.editOp(path, 'text-unicode', diff)!;

        this._operationCache.push(operation);

        this._emitStateChange();
    }

    replaceOperation(path: Path, oldValue: Doc, newValue: Doc) {
        if (this._disposed)
            return;

        const operation = json1.replaceOp(path, oldValue, newValue)!;

        this._operationCache.push(operation);

        this._emitStateChange();
    }

    dispatch(op: JSONOp, source = 'user' /* user, api */) {
        if (this._disposed)
            return;

        // ot-json1 apply returns a new tree. Keep this immutable reference for
        // the cheap mutation classification and only deep-clone it if a legacy
        // listener actually reads `prevDoc`.
        const previousState = this._state;
        const tocChanged = isTopLevelTocChange(op, previousState);
        const mutationKind = classifyDocumentMutation(op, previousState, tocChanged);
        let cachedInverseOp: JSONOpList | undefined;
        const getInverseOp = () =>
            (cachedInverseOp ??= this._buildHistoryInverse(op, previousState, mutationKind));
        this._apply(op);
        const getDoc = () => this.getState();
        let previousSnapshot: TState[] | undefined;
        debug.log(JSON.stringify(op));
        this._muya.eventCenter.emit('json-change', {
            op,
            source,
            tocChanged,
            mutationKind,
            get inverseOp() {
                return getInverseOp();
            },
            get prevDoc() {
                return (previousSnapshot ??= deepClone(previousState));
            },
            // Most listeners (History and the desktop shell) only need op/
            // source/prevDoc. Preserve the public `doc` field but clone the
            // current full AST only if a consumer actually reads it.
            get doc() {
                return getDoc();
            },
        });
    }

    getState(): TState[] {
        return deepClone(this._state);
    }

    // The initial ScrollPage can render a large document progressively. Give it
    // the authoritative state as a read-only source so it can clone only the
    // blocks entering the DOM; public callers must continue to use getState(),
    // which returns an isolated snapshot.
    getStateForRender(): TState[] {
        return this._state;
    }

    getMarkdown() {
        // StateToMarkdown is read-only with respect to the document tree (it
        // only clones list meta before applying output-only marker overrides),
        // so cloning the entire AST before every serialization is unnecessary.
        // This is a hot path: desktop serializes Markdown on every json-change.
        return this.getMarkdownFromState(this._state);
    }

    getTOC() {
        return getTOC(this._muya);
    }

    // Serialize an ARBITRARY state array to markdown with the same generator
    // `getMarkdown` uses. Used by `Muya.getCursorOffset` to serialize a
    // sentinel-bearing state clone WITHOUT mutating the live `_state`.
    getMarkdownFromState(state: TState[]): string {
        const mdGenerator = new StateToMarkdown({
            listIndentation: this._muya.options.listIndentation,
        });

        return mdGenerator.generate(state);
    }

    private _emitStateChange() {
        if (this._disposed || this._rafId !== null)
            return;

        this._rafId = requestAnimationFrame(() => {
            this._rafId = null;
            this._flushOperationCache();
        });
    }

    // Apply queued edits to the current document now instead of on the next
    // frame. Lets a tab switch persist the outgoing tab's last keystroke before
    // `setContent` replaces the document, otherwise that edit is lost (#2938).
    flush() {
        if (this._rafId === null)
            return;

        cancelAnimationFrame(this._rafId);
        this._rafId = null;
        this._flushOperationCache();
    }

    /** Drop deferred work when the owning editor is destroyed. */
    dispose() {
        if (this._disposed)
            return;

        this._disposed = true;
        if (this._rafId !== null)
            cancelAnimationFrame(this._rafId);
        this._rafId = null;
        this._operationCache = [];
        this._markdownStateCache.clear();
        this._markdownStateCacheChars = 0;
    }

    private _flushOperationCache() {
        if (!this._operationCache.length)
            return;

        // Wrap compose in a lambda — `Array.prototype.reduce` passes
        // (acc, current, index, array) to the callback, but
        // `json1.type.compose` only accepts (op1, op2). Without the
        // wrapper TS rejects the signature mismatch.
        // `compose` returns JSONOp (= null | JSONOpList). Multiple queued
        // operations may cancel each other out (for example during IME
        // composition), producing the identity operation (`null`).
        const op = this._operationCache.reduce(
            (acc, curr) => json1.type.compose(acc, curr) as JSONOpList,
        );
        const previousState = this._state;
        const tocChanged = isTopLevelTocChange(op, previousState);
        const mutationKind = classifyDocumentMutation(op, previousState, tocChanged);
        let cachedInverseOp: JSONOpList | undefined;
        const getInverseOp = () =>
            (cachedInverseOp ??= this._buildHistoryInverse(op, previousState, mutationKind));
        this._apply(op);
        this._muya.editor?.scrollPage?.setRenderedState(this._state);
        const getDoc = () => this.getState();
        let previousSnapshot: TState[] | undefined;
        // Clear before emitting: a listener that edits synchronously then starts
        // a fresh batch instead of mutating the one being flushed.
        this._operationCache = [];

        if (op === null)
            return;

        this._muya.eventCenter.emit('json-change', {
            op,
            source: 'user',
            tocChanged,
            mutationKind,
            get inverseOp() {
                return getInverseOp();
            },
            get prevDoc() {
                return (previousSnapshot ??= deepClone(previousState));
            },
            // Lazily materialize the post-change AST for compatibility with
            // consumers that need it, without penalizing every keystroke.
            get doc() {
                return getDoc();
            },
        });
    }
}

export default JSONState;
