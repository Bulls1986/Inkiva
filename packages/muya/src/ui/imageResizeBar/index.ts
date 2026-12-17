import type Format from '../../block/base/format';
import type { Muya } from '../../index';
import type { ImageToken } from '../../inlineRenderer/types';
import { autoUpdate } from '@floating-ui/dom';

import { isHTMLElement, isKeyboardEvent, isMouseEvent } from '../../utils';
import { findScrollContainer } from '../../utils/dom';
import './index.css';

const VERTICAL_BAR = ['left', 'right'] as const;

const PILL_HALF_WIDTH = 3;
const PILL_HEIGHT = 36;
const CORNER_HALF_SIZE = 5.5;
const MIN_IMAGE_WIDTH = 120;
const CAPSULE_FADEOUT_DELAY_MS = 300;
const CAPSULE_FADEOUT_TRANSITION_MS = 180;

export class ImageResizeBar {
    static pluginName = 'transformer';
    private _reference: HTMLElement | null = null;
    private _block: Format | null = null;
    private _imageInfo: {
        token: ImageToken;
        imageId: string;
    } | null = null;

    private _movingAnchor: string | null = null;
    private _status: boolean = false;
    private _width: number | null = null;
    private _didDrag: boolean = false;
    private _initialWidthAttr: string | null = null;
    private _eventId: string[] = [];
    private _windowKeydownHandler: ((event: Event) => void) | null = null;
    private _windowBlurHandler: (() => void) | null = null;
    private _lastScrollTop: number | null = null;
    private _resizing: boolean = false;
    // Stops the autoUpdate reposition loop set up in `_render`.
    private _cleanup: (() => void) | null = null;
    private _renderTimer: ReturnType<typeof setTimeout> | null = null;
    private _capsuleFadeTimer: ReturnType<typeof setTimeout> | null = null;
    private _capsuleRemoveTimer: ReturnType<typeof setTimeout> | null = null;
    private _capsule: HTMLDivElement | null = null;
    // A container for storing drag strips
    private _container: HTMLDivElement;

    constructor(public muya: Muya) {
        const container = (this._container = document.createElement('div'));
        container.classList.add('mu-transformer');
        document.body.appendChild(container);

        this._listen();
    }

    private _listen() {
        const { eventCenter, domNode } = this.muya;

        const scrollHandler = (event: Event) => {
            if (!isHTMLElement(event.target))
                return;
            if (typeof this._lastScrollTop !== 'number') {
                this._lastScrollTop = event.target.scrollTop;

                return;
            }

            // only when scroll distance great than 50px, then hide the float box.
            if (
                !this._resizing
                && this._status
                && Math.abs(event.target.scrollTop - this._lastScrollTop) > 50
            ) {
                this.hide();
            }
        };

        eventCenter.on('muya-transformer', ({ block, reference, imageInfo }) => {
            if (this._renderTimer !== null) {
                clearTimeout(this._renderTimer);
                this._renderTimer = null;
            }
            this._reference = reference;
            if (reference) {
                this._block = block;
                this._imageInfo = imageInfo;
                this._renderTimer = setTimeout(() => {
                    this._renderTimer = null;
                    this._render();
                });
            }
            else {
                this.hide();
            }
        });

        eventCenter.attachDOMEvent(document, 'click', () => this.hide());
        eventCenter.attachDOMEvent(findScrollContainer(domNode), 'scroll', scrollHandler);
        eventCenter.attachDOMEvent(this._container, 'dragstart', event =>
            event.preventDefault());
        eventCenter.attachDOMEvent(document.body, 'mousedown', this._mouseDown);
    }

    private _render() {
        if (!this._reference || !this._reference.isConnected)
            return;

        const { eventCenter } = this.muya;
        const reference = this._reference;
        if (this._status)
            this.hide();
        this._reference = reference;

        this._status = true;

        this._createElements();
        this._update();
        // Reposition the handles whenever the image moves (window/ancestor
        // resize, sidebar toggle, scroll), so they stay attached to it (#2939).
        this._cleanup = autoUpdate(this._reference, this._container, () => this._update());
        eventCenter.emit('muya-float', this, true);
    }

    private _createElements() {
        this._clearCapsuleTimers();
        this._container.innerHTML = '';

        VERTICAL_BAR.forEach((c) => {
            const bar = document.createElement('div');
            bar.classList.add('bar');
            bar.classList.add(c);
            bar.setAttribute('data-position', c);
            this._container.appendChild(bar);
        });

        const corner = document.createElement('div');
        corner.classList.add('corner');
        corner.setAttribute('data-position', 'corner');
        this._container.appendChild(corner);

        const capsule = document.createElement('div');
        capsule.classList.add('mu-image-width-capsule');
        capsule.setAttribute('aria-hidden', 'true');
        this._capsule = capsule;
        this._container.appendChild(capsule);
    }

    private _getMaxAvailableWidth(): number {
        const ref = this._reference;
        const containerEl = (this._block?.domNode as HTMLElement | undefined)
            ?? ref?.closest<HTMLElement>('p, li, td, blockquote, .mu-container')
            ?? this.muya.domNode;
        const rect = containerEl?.getBoundingClientRect?.();
        if (rect && rect.width > 0)
            return Math.round(rect.width);
        if (containerEl && containerEl.clientWidth > 0)
            return Math.round(containerEl.clientWidth);
        return Number.POSITIVE_INFINITY;
    }

    private _formatCapsuleText(width: number): string {
        const maxWidth = this._getMaxAvailableWidth();
        if (Number.isFinite(maxWidth) && maxWidth > 0) {
            const pct = Math.min(100, Math.round((width / maxWidth) * 100));
            return `${width} px · ${pct}%`;
        }
        return `${width} px`;
    }

    private _updateCapsule(width: number, visible: boolean) {
        const capsule = this._capsule;
        if (!capsule || !this._reference)
            return;

        const rect = this._reference.getBoundingClientRect();
        capsule.textContent = this._formatCapsuleText(width);
        capsule.style.left = `${rect.left + rect.width / 2}px`;
        capsule.style.top = `${rect.top + 10}px`;
        capsule.classList.toggle('is-visible', visible);
        capsule.classList.remove('is-fading');
    }

    private _update() {
        if (!this._reference) {
            this.hide();
            return;
        }
        const rect = this._reference.getBoundingClientRect();
        VERTICAL_BAR.forEach((c) => {
            const bar = this._container.querySelector<HTMLDivElement>(`.${c}`);
            if (!bar)
                return;

            switch (c) {
                case 'left':
                    bar.style.left = `${rect.left - PILL_HALF_WIDTH}px`;
                    bar.style.top = `${rect.top + rect.height / 2 - PILL_HEIGHT / 2}px`;
                    break;

                case 'right':
                    bar.style.left = `${rect.left + rect.width - PILL_HALF_WIDTH}px`;
                    bar.style.top = `${rect.top + rect.height / 2 - PILL_HEIGHT / 2}px`;
                    break;
            }
        });

        const corner = this._container.querySelector<HTMLDivElement>('.corner');
        if (corner) {
            corner.style.left = `${rect.left + rect.width - CORNER_HALF_SIZE}px`;
            corner.style.top = `${rect.top + rect.height - CORNER_HALF_SIZE}px`;
        }

        if (this._capsule && this._resizing && typeof this._width === 'number') {
            this._updateCapsule(this._width, true);
        }
    }

    private _clearCapsuleTimers() {
        if (this._capsuleFadeTimer !== null) {
            clearTimeout(this._capsuleFadeTimer);
            this._capsuleFadeTimer = null;
        }
        if (this._capsuleRemoveTimer !== null) {
            clearTimeout(this._capsuleRemoveTimer);
            this._capsuleRemoveTimer = null;
        }
    }

    private _detachDragListeners() {
        const { eventCenter } = this.muya;
        if (this._eventId.length) {
            for (const id of this._eventId)
                eventCenter.detachDOMEvent(id);

            this._eventId = [];
        }
        if (this._windowKeydownHandler) {
            window.removeEventListener('keydown', this._windowKeydownHandler, true);
            this._windowKeydownHandler = null;
        }
        if (this._windowBlurHandler) {
            window.removeEventListener('blur', this._windowBlurHandler);
            this._windowBlurHandler = null;
        }
    }

    private _cancelResize = () => {
        if (!this._resizing)
            return;

        const img = this._reference?.querySelector('img');
        if (img) {
            if (this._initialWidthAttr !== null)
                img.setAttribute('width', this._initialWidthAttr);
            else
                img.removeAttribute('width');
        }

        this._detachDragListeners();
        this._width = null;
        this._didDrag = false;
        this._resizing = false;
        this._movingAnchor = null;
        this._initialWidthAttr = null;
        this._capsule?.classList.remove('is-visible', 'is-fading');
        this._update();
    };

    private _mouseDown = (event: Event) => {
        if (!isHTMLElement(event.target))
            return;

        const handle = event.target.closest<HTMLElement>('.bar, .corner');
        if (!handle || !this._container.contains(handle))
            return;

        event.preventDefault();
        this._clearCapsuleTimers();

        const { eventCenter } = this.muya;
        this._movingAnchor = handle.getAttribute('data-position');
        const img = this._reference?.querySelector('img');
        this._initialWidthAttr = img
            ? img.getAttribute('width')
            : null;
        this._width = null;
        this._didDrag = false;

        const mouseMoveId = eventCenter.attachDOMEvent(
            document.body,
            'mousemove',
            this._mouseMove,
        );
        const mouseUpId = eventCenter.attachDOMEvent(
            document.body,
            'mouseup',
            this._mouseUp,
        );
        this._eventId.push(mouseMoveId, mouseUpId);

        this._windowKeydownHandler = (ev: Event) => {
            if (isKeyboardEvent(ev) && ev.key === 'Escape' && this._resizing) {
                ev.preventDefault();
                ev.stopPropagation();
                this._cancelResize();
            }
        };
        this._windowBlurHandler = () => {
            if (this._resizing)
                this._cancelResize();
        };
        window.addEventListener('keydown', this._windowKeydownHandler, true);
        window.addEventListener('blur', this._windowBlurHandler);

        this._resizing = true;
        // Hide image toolbar while actively dragging
        eventCenter.emit('muya-image-toolbar', { reference: null });
    };

    private _mouseMove = (event: Event) => {
        if (!isMouseEvent(event) || !this._reference)
            return;

        event.preventDefault();
        const { clientX } = event;
        const image = this._reference.querySelector('img');
        if (!image)
            return;

        const rect = this._reference.getBoundingClientRect();
        let rawWidth = rect.width;
        const leftBar = this._container.querySelector<HTMLDivElement>('.left');
        const rightBar = this._container.querySelector<HTMLDivElement>('.right');

        switch (this._movingAnchor) {
            case 'left': {
                const rightRect = rightBar?.getBoundingClientRect();
                const rightEdge = rightRect && rightRect.width > 0
                    ? rightRect.left + PILL_HALF_WIDTH
                    : rect.right;
                rawWidth = rightEdge - clientX;
                break;
            }

            case 'right':
            case 'corner': {
                const leftRect = leftBar?.getBoundingClientRect();
                const leftEdge = leftRect && leftRect.width > 0
                    ? leftRect.left + PILL_HALF_WIDTH
                    : rect.left;
                rawWidth = clientX - leftEdge;
                break;
            }
        }

        const maxAvailable = this._getMaxAvailableWidth();
        const minClamp = Number.isFinite(maxAvailable) && maxAvailable < MIN_IMAGE_WIDTH
            ? Math.max(50, maxAvailable)
            : MIN_IMAGE_WIDTH;
        const clamped = Math.max(minClamp, Math.min(rawWidth, maxAvailable));
        // Image width/height attribute must be an integer.
        const width = Math.round(clamped);
        this._width = width;
        this._didDrag = true;
        image.setAttribute('width', String(width));
        this._update();
        this._updateCapsule(width, true);
    };

    private _mouseUp = (event: Event) => {
        event.preventDefault();
        this._detachDragListeners();

        const committedWidth = this._width;
        const didDrag = this._didDrag;

        this._width = null;
        this._didDrag = false;
        this._resizing = false;
        this._movingAnchor = null;
        this._initialWidthAttr = null;

        if (didDrag && typeof committedWidth === 'number' && this._block && this._imageInfo) {
            const capsuleText = this._formatCapsuleText(committedWidth);
            const refRect = this._reference?.getBoundingClientRect();
            this._block.updateImage(this._imageInfo, 'width', String(committedWidth));
            this.hide(true);
            if (refRect && this._capsule) {
                this._capsule.textContent = capsuleText;
                this._capsule.style.left = `${refRect.left + refRect.width / 2}px`;
                this._capsule.style.top = `${refRect.top + 10}px`;
                this._capsule.classList.add('is-visible');
                this._capsule.classList.remove('is-fading');
                this._capsuleFadeTimer = setTimeout(() => {
                    this._capsuleFadeTimer = null;
                    this._capsule?.classList.add('is-fading');
                    this._capsuleRemoveTimer = setTimeout(() => {
                        this._capsuleRemoveTimer = null;
                        this._capsule?.remove();
                        this._capsule = null;
                    }, CAPSULE_FADEOUT_TRANSITION_MS);
                }, CAPSULE_FADEOUT_DELAY_MS);
            }
            return;
        }

        this._capsule?.classList.remove('is-visible', 'is-fading');
    };

    hide(preserveCapsuleForFade = false) {
        if (this._renderTimer !== null) {
            clearTimeout(this._renderTimer);
            this._renderTimer = null;
        }
        this._detachDragListeners();
        this._resizing = false;
        this._didDrag = false;
        this._width = null;
        this._movingAnchor = null;
        this._initialWidthAttr = null;

        const { eventCenter } = this.muya;
        this._cleanup?.();
        this._cleanup = null;
        this._reference = null;

        const handles = this._container.querySelectorAll('.bar, .corner');
        Array.from(handles).forEach(el => el.remove());

        if (!preserveCapsuleForFade) {
            this._clearCapsuleTimers();
            this._capsule?.remove();
            this._capsule = null;
        }

        this._status = false;
        eventCenter.emit('muya-float', this, false);
    }

    // Remove the `.mu-transformer` container appended to document.body in the
    // constructor; invoked by `Muya.destroy()` so it is not leaked (#3315).
    destroy() {
        if (this._renderTimer !== null) {
            clearTimeout(this._renderTimer);
            this._renderTimer = null;
        }
        this._clearCapsuleTimers();
        this._detachDragListeners();
        this._cleanup?.();
        this._cleanup = null;
        this._reference = null;
        this._capsule = null;
        this._container.remove();
    }
}
