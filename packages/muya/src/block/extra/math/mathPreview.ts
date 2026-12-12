import type { Muya } from '../../../muya';
import type { IMathBlockState, TState } from '../../../state/types';
import { CLASS_NAMES } from '../../../config';
import { escapeHTML } from '../../../utils';
import { getKatex, loadKatex, onKatexLoaded, renderKatexString } from '../../../utils/katexLoader';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';

const debug = logger('mathPreview:');

class MathPreview extends Parent {
    private _math: string;
    private _disposed = false;
    private _isViewportReady = false;
    private _viewportObserver: IntersectionObserver | null = null;

    static override blockName = 'math-preview';

    static create(muya: Muya, state: IMathBlockState) {
        const mathBlock = new MathPreview(muya, state);

        return mathBlock;
    }

    override get path() {
        debug.warn('You can never call `get path` in htmlPreview');
        return [];
    }

    constructor(muya: Muya, { text }: IMathBlockState) {
        super(muya);
        this.tagName = 'div';
        this._math = text;
        this.classList = ['mu-math-preview'];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this._attachDOMEvents();
        this._installViewportObserver();
        // KaTeX resolves as a lazy chunk and nothing preloads it anymore: the
        // first math preview to exist triggers the load (memoized, so later
        // blocks are free) and re-renders once it lands.
        void loadKatex();
        onKatexLoaded(() => {
            if (this._disposed || this.muya.destroyed || !this._isViewportReady)
                return;
            this.update();
        });
        this.update();
    }

    private _installViewportObserver() {
        const isHappyDomDefaultStub
            = typeof window !== 'undefined'
                && 'happyDOM' in window
                && typeof IntersectionObserver === 'function'
                && IntersectionObserver.name === 'IntersectionObserver';
        if (typeof IntersectionObserver === 'undefined' || isHappyDomDefaultStub) {
            this._isViewportReady = true;
            return;
        }

        const node = this.domNode;
        if (!node)
            return;

        node.setAttribute('data-math-lazy', 'pending');
        this._viewportObserver = new IntersectionObserver((entries) => {
            if (this._disposed)
                return;

            const isIntersecting = entries.some(entry =>
                entry.isIntersecting || entry.intersectionRatio > 0);
            if (!isIntersecting)
                return;

            this._isViewportReady = true;
            this.domNode?.removeAttribute('data-math-lazy');
            this._viewportObserver?.disconnect();
            this._viewportObserver = null;
            this.update();
        }, { rootMargin: '400px 0px' });
        this._viewportObserver.observe(node);

        this.registerDisposable(() => {
            this._disposed = true;
            this._viewportObserver?.disconnect();
            this._viewportObserver = null;
        });
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in mathPreview');
        return {} as TState;
    }

    private _attachDOMEvents() {
        const controller = new AbortController();
        this.domNode!.addEventListener('click', this.clickHandler.bind(this), {
            signal: controller.signal,
        });
        this.registerDisposable(() => controller.abort());
    }

    clickHandler(event: Event) {
        event.preventDefault();
        event.stopPropagation();

        if (this.muya?.options?.readOnly) {
            this.muya.eventCenter.emit('readonly-blocked', { source: 'math-preview' });
            return;
        }

        const cursorBlock = this.parent!.firstContentInDescendant();
        cursorBlock?.setCursor(0, 0);
    }

    update(math = this._math) {
        if (this._math !== math)
            this._math = math;

        const { i18n } = this.muya;

        if (math) {
            if (!this._isViewportReady) {
                this.domNode!.innerHTML = '';
                return;
            }
            const katex = getKatex();
            if (!katex) {
                this.domNode!.innerHTML = '';
                return;
            }
            try {
                const html = renderKatexString(katex, math, {
                    displayMode: true,
                    macros: this.muya.options.katexMacros,
                });
                this.domNode!.innerHTML = html;
            }
            catch (err) {
                const message = err instanceof Error
                    ? err.message
                    : i18n.t('Invalid Mathematical Formula');
                this.domNode!.innerHTML = `<div class="${CLASS_NAMES.MU_MATH_ERROR}">${escapeHTML(message)}</div>`;
            }
        }
        else {
            this.domNode!.innerHTML = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt; ${i18n.t(
                'Empty Mathematical Formula',
            )} &gt;</div>`;
        }
    }
}

export default MathPreview;
