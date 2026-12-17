import type { Muya } from '../../../muya';
import type { IDiagramMeta, IDiagramState, TState } from '../../../state/types';
import type { IDiagramRenderCoordinatorHandle } from '../../../utils/diagram/coordinator';
import { CLASS_NAMES, PREVIEW_DOMPURIFY_CONFIG } from '../../../config';
import { sanitize } from '../../../utils';
import { getDiagramRenderCoordinator } from '../../../utils/diagram/coordinator';
import { findScrollContainer } from '../../../utils/dom';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';
import {
    getDiagramHeightHint,
    rememberDiagramHeight,
} from './diagramHeightHint';

const debug = logger('diagramPreview:');
export const DIAGRAM_RENDER_DEBOUNCE_MS = 200;

const DIAGRAM_INTERACTION_EVENTS = [
    'keydown',
    'pointerdown',
    'wheel',
    'input',
    'scroll',
] as const;
let diagramInteractionRefCount = 0;
let diagramInteractionRevision = 0;
function recordDiagramInteraction() {
    diagramInteractionRevision += 1;
}
function acquireDiagramInteractionTracker() {
    diagramInteractionRefCount += 1;
    if (diagramInteractionRefCount !== 1 || typeof window === 'undefined')
        return;
    DIAGRAM_INTERACTION_EVENTS.forEach(eventName =>
        window.addEventListener(eventName, recordDiagramInteraction, { capture: true, passive: true }));
}
function releaseDiagramInteractionTracker() {
    diagramInteractionRefCount = Math.max(0, diagramInteractionRefCount - 1);
    if (diagramInteractionRefCount !== 0)
        return;
    diagramInteractionRevision = 0;
    if (typeof window === 'undefined')
        return;
    DIAGRAM_INTERACTION_EVENTS.forEach(eventName =>
        window.removeEventListener(eventName, recordDiagramInteraction, { capture: true }));
}
let nextDiagramPreviewId = 0;

type DiagramPresentationMode = 'source' | 'preview' | 'error';

const DIAGRAM_PRESENTATION_CLASSES = {
    source: 'mu-diagram-editing',
    preview: 'mu-diagram-preview-only',
    error: 'mu-diagram-error-state',
} as const;

class DiagramPreview extends Parent {
    private readonly _renderBlockId = `diagram-preview-${++nextDiagramPreviewId}`;
    private _code: string;
    private _type: IDiagramMeta['type'];
    private _presentationMode: DiagramPresentationMode = 'source';
    private _renderGeneration = 0;
    private _renderTimer: ReturnType<typeof setTimeout> | null = null;
    private _renderWaiters = new Map<number, () => void>();
    private _hasRenderedResult = false;
    private _lastValidatedCode: string | null = null;
    private _disposed = false;
    private _activeRenderHandle: IDiagramRenderCoordinatorHandle | null = null;
    private _eventAbortController: AbortController | null = null;
    private _viewportObserver: IntersectionObserver | null = null;
    private _viewportObserveTimer: ReturnType<typeof setTimeout> | null = null;
    private _viewportRenderFrameId: number | null = null;
    private _isViewportReady = false;
    private _renderAttempts = 0;
    private _applyHeightHint() {
        const node = this.domNode;
        if (!node)
            return;

        const height = getDiagramHeightHint(this._type, this._code);
        if (height == null) {
            node.style.removeProperty('min-height');
            node.removeAttribute('data-diagram-height-hint');
            return;
        }

        node.style.minHeight = `${height}px`;
        node.setAttribute('data-diagram-height-hint', String(height));
    }

    private _rememberRenderedHeight() {
        const node = this.domNode;
        if (!node)
            return;

        const previousMinHeight = node.style.minHeight;
        node.style.removeProperty('min-height');
        const rectHeight = node.getBoundingClientRect().height;
        const height = Math.max(rectHeight, node.offsetHeight);
        if (height > 0) {
            rememberDiagramHeight(this._type, this._code, height);
            node.removeAttribute('data-diagram-height-hint');
            return;
        }

        if (previousMinHeight)
            node.style.minHeight = previousMinHeight;
    }

    static override blockName = 'diagram-preview';

    static create(muya: Muya, state: IDiagramState) {
        const diagramPreview = new DiagramPreview(muya, state);

        return diagramPreview;
    }

    override get path() {
        debug.warn('You can never call `get path` in diagramPreview');
        return [];
    }

    constructor(muya: Muya, { text, meta }: IDiagramState) {
        super(muya);
        this.tagName = 'div';
        this._code = text;
        this._type = meta.type;
        this.classList = ['mu-diagram-preview'];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this._applyHeightHint();
        this._attachDOMEvents();
        acquireDiagramInteractionTracker();
        this._installViewportObserver();
        this.update();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in diagramPreview');
        return {} as TState;
    }

    private _attachDOMEvents() {
        this._eventAbortController?.abort();
        const controller = new AbortController();
        this._eventAbortController = controller;
        this.domNode!.addEventListener('click', this.clickHandler.bind(this), {
            signal: controller.signal,
        });
    }

    private _installViewportObserver() {
        if (typeof IntersectionObserver === 'undefined') {
            this._isViewportReady = true;
            return;
        }

        this.domNode?.setAttribute('data-diagram-lazy', 'pending');
        this._viewportObserveTimer = setTimeout(() => {
            this._viewportObserveTimer = null;
            if (this._disposed || !this.domNode)
                return;

            this._viewportObserver = new IntersectionObserver((entries) => {
                if (this._disposed)
                    return;

                const isIntersecting = entries.some(entry =>
                    entry.isIntersecting || entry.intersectionRatio > 0);
                this._isViewportReady = isIntersecting;
                if (!isIntersecting) {
                    if (this._viewportRenderFrameId !== null)
                        cancelAnimationFrame(this._viewportRenderFrameId);
                    this._viewportRenderFrameId = null;
                    return;
                }

                if (this._viewportRenderFrameId === null)
                    this._scheduleViewportRenderAfterPaint();
            }, { rootMargin: '400px 0px' });
            this._viewportObserver.observe(this.domNode);
        }, 0);
    }

    private _scheduleViewportRenderAfterPaint() {
        // Keep expensive Mermaid/Vega work behind the editor's useful paints.
        // Interaction is represented as a monotonic revision rather than a quiet
        // time window: any scroll/input/pointer/key event restarts the four-paint
        // stability sequence, so machine speed never changes correctness.
        const node = this.domNode;
        if (!node)
            return;

        const scrollContainer = findScrollContainer(this.muya.domNode ?? node);
        let remainingPaints = 4;
        let observedScrollTop = scrollContainer.scrollTop;
        let observedInteractionRevision = diagramInteractionRevision;
        const waitForPaint = () => {
            if (this._disposed || !this._isViewportReady) {
                this._viewportRenderFrameId = null;
                return;
            }

            const currentScrollTop = scrollContainer.scrollTop;
            const moved = Math.abs(currentScrollTop - observedScrollTop) > 0.5;
            const interactionChanged = diagramInteractionRevision !== observedInteractionRevision;
            if (moved || interactionChanged) {
                observedScrollTop = currentScrollTop;
                observedInteractionRevision = diagramInteractionRevision;
                remainingPaints = 4;
            }
            else {
                remainingPaints -= 1;
            }

            if (remainingPaints <= 0) {
                this._viewportRenderFrameId = null;
                this.domNode?.removeAttribute('data-diagram-lazy');
                this._viewportObserver?.disconnect();
                this._viewportObserver = null;
                void this.scheduleRender(this._code, diagramInteractionRevision);
                return;
            }

            this._viewportRenderFrameId = requestAnimationFrame(waitForPaint);
        };

        this._viewportRenderFrameId = requestAnimationFrame(waitForPaint);
    }

    /**
     * Switch the diagram back to its source editor. This is intentionally
     * public because DiagramBlock also uses it when focus enters the block.
     */
    showSource() {
        this._setPresentationMode('source');
    }

    /**
     * Reveal a prepared diagram after its source editor loses focus. Rendering
     * and presentation are deliberately separate: a debounce may validate and
     * stage a result while the user is still thinking in the source, but it
     * must not take the editor away from them.
     */
    showPreviewOnBlur(): Promise<void> {
        if (this._disposed || this.parent?.active === true)
            return Promise.resolve();

        if (this._lastValidatedCode === this._code) {
            if (this._hasRenderedResult)
                this._setPresentationMode('preview');

            return Promise.resolve();
        }

        return this._renderImmediately();
    }

    private _setPresentationMode(mode: DiagramPresentationMode) {
        this._presentationMode = mode;
        this.domNode?.setAttribute('data-diagram-mode', mode);

        const parentNode = this.parent?.domNode;
        if (!parentNode)
            return;

        Object.entries(DIAGRAM_PRESENTATION_CLASSES).forEach(([name, className]) => {
            parentNode.classList.toggle(className, name === mode);
        });
        parentNode.setAttribute('data-diagram-mode', mode);
    }

    clickHandler(event: Event) {
        const target = event.target;
        if (target instanceof Element) {
            if (target.closest('details, summary, .mu-diagram-stderr')) {
                event.stopPropagation();
                return;
            }
            const installBtn = target.closest('.mu-diagram-cli-install');
            if (installBtn) {
                event.preventDefault();
                event.stopPropagation();
                const installUrl = installBtn.getAttribute('data-install-url');
                if (installUrl) {
                    this.muya?.options?.openExternalUrl?.(installUrl);
                }
                return;
            }
            const recheckBtn = target.closest('.mu-diagram-cli-recheck');
            if (recheckBtn instanceof HTMLButtonElement) {
                event.preventDefault();
                event.stopPropagation();
                recheckBtn.disabled = true;
                recheckBtn.textContent = this.muya?.options?.externalDiagramUiLabels?.rechecking ?? 'Checking...';
                getDiagramRenderCoordinator(this.muya).clearCache();
                void this._renderImmediately(true);
                return;
            }
        }

        event.preventDefault();
        event.stopPropagation();

        if (target instanceof Element && target.closest('.mu-diagram-error-retry')) {
            getDiagramRenderCoordinator(this.muya).clearCache();
            void this._renderImmediately();
            return;
        }

        if (this.muya?.options?.readOnly) {
            this.muya.eventCenter.emit('readonly-blocked', { source: 'diagram-preview' });
            return;
        }

        this.showSource();

        if (this.parent == null)
            return;

        // The diagram container starts with its language input, so clicking a
        // settled preview must enter the source editor rather than the type
        // field. Keep the fallback for lightweight legacy test/mount hosts.
        const cursorBlock = this.parent.lastContentInDescendant?.()
            ?? this.parent.firstContentInDescendant();
        cursorBlock?.setCursor(0, 0);
    }

    private _resolveRenderWaiter(generation: number) {
        const resolve = this._renderWaiters.get(generation);
        if (!resolve)
            return;

        this._renderWaiters.delete(generation);
        resolve();
    }

    private _cancelOlderRenderWaiters(generation: number) {
        for (const [pendingGeneration, resolve] of this._renderWaiters) {
            if (pendingGeneration >= generation)
                continue;

            this._renderWaiters.delete(pendingGeneration);
            resolve();
        }
    }

    private async _render(code: string, generation: number, refreshProbe = false) {
        const { i18n } = this.muya;
        if (this._disposed || generation !== this._renderGeneration)
            return;

        const renderStartedAt = performance.now();
        const node = this.domNode;
        if (node) {
            node.setAttribute('data-diagram-render-start', String(renderStartedAt));
            if (!node.hasAttribute('data-diagram-first-render-start')) {
                node.setAttribute('data-diagram-first-render-start', String(renderStartedAt));
            }
        }
        this._renderAttempts += 1;
        this.domNode?.setAttribute('data-diagram-render-attempts', String(this._renderAttempts));

        if (!code) {
            this._hasRenderedResult = false;
            this._lastValidatedCode = code;
            this.domNode!.removeAttribute('data-diagram-error');
            this.domNode!.innerHTML = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt; ${i18n.t(
                'Empty Diagram',
            )} &gt;</div>`;
            this._setPresentationMode('source');
            return;
        }

        // Keep the last successful frame while a new render is being
        // calculated. This avoids flicker and makes transient parser errors
        // during typing harmless to the editing experience.
        this.domNode!.removeAttribute('data-diagram-error');
        if (!this._hasRenderedResult)
            this.domNode!.innerHTML = i18n.t('Loading...');

        const {
            mermaidTheme,
            vegaTheme,
            plantumlServer,
            sequenceTheme,
            externalDiagramRenderer,
            externalDiagramUiLabels,
        } = this.muya.options;
        const { _type: type } = this;

        let handle: IDiagramRenderCoordinatorHandle | null = null;
        try {
            handle = getDiagramRenderCoordinator(this.muya).schedule({
                blockId: this._renderBlockId,
                generation,
                target: this.domNode!,
                options: {
                    code,
                    type,
                    mermaidTheme,
                    vegaTheme,
                    plantumlServer,
                    sequenceTheme,
                    externalDiagramRenderer,
                    externalDiagramUiLabels,
                    refreshProbe,
                    fallbackMessage: i18n.t(
                        'Diagram renderer not bundled to keep Inkiva lightweight. Extend via plugin or click to edit source.',
                    ),
                },
                isCurrent: () => !this._disposed && generation === this._renderGeneration,
            });
            this._activeRenderHandle = handle;

            const outcome = await handle.promise;
            if (this._disposed || generation !== this._renderGeneration)
                return;
            if (outcome.status === 'cancelled')
                return;
            if (outcome.status === 'error') {
                this._showRenderError(outcome.error, code, type);
                return;
            }

            this._lastValidatedCode = code;
            const degradedNode = this.domNode!.querySelector('.mu-diagram-cli-banner, .mu-diagram-error');
            if (degradedNode) {
                this._hasRenderedResult = false;
                this.domNode!.removeAttribute('data-diagram-error');
                this._setPresentationMode('error');
                return;
            }

            this._hasRenderedResult = true;
            this.domNode!.removeAttribute('data-diagram-error');
            // A successful background validation must not steal focus from a
            // diagram source that is still being edited. The active block's
            // blur transition will reveal this prepared result later.
            if (this.parent?.active !== true)
                this._setPresentationMode('preview');
            else
                this._setPresentationMode('source');

            this._rememberRenderedHeight();
        }
        catch (error) {
            if (this._disposed || generation !== this._renderGeneration)
                return;

            this._showRenderError(error, code, type);
        }
        finally {
            if (this._activeRenderHandle === handle)
                this._activeRenderHandle = null;
        }
    }

    private _showRenderError(
        error: unknown,
        code: string,
        type: IDiagramMeta['type'],
    ) {
        const { i18n } = this.muya;
        const detail = error instanceof Error
            ? error.message
            : String(error);
        debug.error(`render ${type} diagram failed: ${detail}`);
        // Syntax errors are an editing state in Typora: keep the source
        // visible and put the diagnostic next to it. Do not leave the
        // previous SVG below the source, which makes the document appear
        // to contain two versions of the same diagram.
        this._hasRenderedResult = false;
        this._lastValidatedCode = code;
        this.domNode!.setAttribute('data-diagram-error', detail);
        this.domNode!.innerHTML = `<div class="mu-diagram-error">&lt; ${i18n.t(
            'Invalid Diagram Code',
        )} &gt;<div class="mu-diagram-error-detail">${sanitize(
            detail,
            PREVIEW_DOMPURIFY_CONFIG,
            true,
        )}</div><button type="button" class="mu-diagram-error-retry">${i18n.t(
            'Retry',
        )}</button></div>`;
        this._setPresentationMode('error');
    }

    private _prepareRender(code: string): number {
        const generation = ++this._renderGeneration;
        this._code = code;
        this._applyHeightHint();

        if (this._viewportRenderFrameId !== null)
            cancelAnimationFrame(this._viewportRenderFrameId);
        this._viewportRenderFrameId = null;
        if (this._renderTimer !== null)
            clearTimeout(this._renderTimer);
        this._renderTimer = null;
        this._activeRenderHandle?.cancel();
        this._activeRenderHandle = null;
        this._cancelOlderRenderWaiters(generation);

        return generation;
    }

    private _renderImmediately(refreshProbe = false): Promise<void> {
        if (this._disposed)
            return Promise.resolve();

        if (!this._isViewportReady && !refreshProbe) {
            this._prepareRender(this._code);
            return Promise.resolve();
        }

        const generation = this._prepareRender(this._code);

        return new Promise((resolve) => {
            this._renderWaiters.set(generation, resolve);
            void this._render(this._code, generation, refreshProbe)
                .catch((error) => {
                    debug.error(`render ${this._type} diagram crashed`, error);
                })
                .finally(() => {
                    this._resolveRenderWaiter(generation);
                });
        });
    }

    /** Schedule a debounced background validation for the latest source. */
    scheduleRender(code = this._code, interactionRevision?: number): Promise<void> {
        if (this._disposed)
            return Promise.resolve();

        const sourceChanged = code !== this._code;
        const generation = this._prepareRender(code);

        // A changed source is always shown while it is being edited. A
        // same-source redraw (for example a theme refresh) keeps the current
        // preview mode to avoid an unnecessary source/preview flash.
        if (sourceChanged || !this._hasRenderedResult || this._presentationMode === 'error')
            this.showSource();

        if (!this._isViewportReady)
            return Promise.resolve();

        return new Promise((resolve) => {
            this._renderWaiters.set(generation, resolve);
            this._renderTimer = setTimeout(() => {
                this._renderTimer = null;
                if (
                    interactionRevision !== undefined
                    && interactionRevision !== diagramInteractionRevision
                ) {
                    this._resolveRenderWaiter(generation);
                    if (!this._disposed && this._isViewportReady)
                        this._scheduleViewportRenderAfterPaint();
                    return;
                }
                void this._render(code, generation)
                    .catch((error) => {
                        debug.error(`render ${this._type} diagram crashed`, error);
                    })
                    .finally(() => {
                        this._resolveRenderWaiter(generation);
                    });
            }, DIAGRAM_RENDER_DEBOUNCE_MS);
        });
    }

    update(code = this._code) {
        return this.scheduleRender(code);
    }

    /** Release timers, subscriptions, and renderer resources on block removal. */
    override dispose() {
        if (this._disposed)
            return;

        this._rememberRenderedHeight();
        this._disposed = true;
        this._renderGeneration++;
        if (this._renderTimer !== null)
            clearTimeout(this._renderTimer);
        this._renderTimer = null;
        if (this._viewportObserveTimer !== null)
            clearTimeout(this._viewportObserveTimer);
        this._viewportObserveTimer = null;
        if (this._viewportRenderFrameId !== null)
            cancelAnimationFrame(this._viewportRenderFrameId);
        this._viewportRenderFrameId = null;
        this._viewportObserver?.disconnect();
        this._viewportObserver = null;
        this._activeRenderHandle?.dispose();
        this._activeRenderHandle = null;
        getDiagramRenderCoordinator(this.muya).dispose(this._renderBlockId);
        releaseDiagramInteractionTracker();
        this._eventAbortController?.abort();
        this._eventAbortController = null;

        for (const resolve of this._renderWaiters.values())
            resolve();
        this._renderWaiters.clear();
        super.dispose();
    }
}

export default DiagramPreview;
