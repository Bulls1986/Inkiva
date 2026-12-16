import type { Muya } from '../../../muya';
import type { IHtmlBlockState, TState } from '../../../state/types';
import { CLASS_NAMES, PREVIEW_DOMPURIFY_CONFIG } from '../../../config';
import { sanitize } from '../../../utils';
import { createRemoteImageBlockedInfo, getImageSrc } from '../../../utils/image';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';

const debug = logger('htmlPreview:');

// Elements whose rendered content comes from attributes (e.g. `src`) rather
// than child nodes, so an empty tag body must not be treated as an empty block.
const SELF_CONTAINED_MEDIA = new Set(['video', 'audio']);

// A single element with an empty body (`<div></div>`), except self-contained
// media elements whose content lives in attributes (`<video src=...></video>`).
export function isEmptyHtmlBlock(html: string): boolean {
    // eslint-disable-next-line regexp/no-super-linear-backtracking, regexp/optimal-quantifier-concatenation
    const match = html.trim().match(/^<([a-z][a-z\d]*)[^>]*>\s*<\/\1>$/);
    return !!match && !SELF_CONTAINED_MEDIA.has(match[1]);
}

class HTMLPreview extends Parent {
    private _html: string;
    private _detailsOpenState = new Map<number, boolean>();
    private _eventIds: string[] = [];

    static override blockName = 'html-preview';

    static create(muya: Muya, state: IHtmlBlockState) {
        const htmlBlock = new HTMLPreview(muya, state);

        return htmlBlock;
    }

    override get path() {
        debug.warn('You can never call `get path` in htmlPreview');
        return [];
    }

    constructor(muya: Muya, { text }: IHtmlBlockState) {
        super(muya);
        this.tagName = 'div';
        this._html = text;
        this.classList = [CLASS_NAMES.MU_HTML_PREVIEW];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this._bindDetailsEvents();
        this.update();
    }

    private _detachDetailsEvents(): void {
        const eventIds = this._eventIds.splice(0);
        for (const id of eventIds)
            this.muya.eventCenter.detachDOMEvent(id);
    }

    override dispose(): void {
        this._detachDetailsEvents();
        super.dispose();
    }

    override dematerializeDomTree(): void {
        this._detachDetailsEvents();
        super.dematerializeDomTree();
    }

    override materializeDomTree() {
        const wasMaterialized = this.domNode !== null;
        const domNode = super.materializeDomTree();
        if (!wasMaterialized && domNode) {
            this._bindDetailsEvents();
            this.update();
        }
        return domNode;
    }

    private _bindDetailsEvents() {
        this._detachDetailsEvents();
        if (!this.domNode)
            return;

        this._eventIds.push(
            this.muya.eventCenter.attachDOMEvent(this.domNode, 'click', (event: Event) => {
                const target = event.target as HTMLElement | null;
                if (!target || !this.domNode)
                    return;

                const editBtn = target.closest('.mu-html-details-edit-btn');
                if (editBtn && this.domNode.contains(editBtn)) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!this.muya.options?.readOnly && this.parent) {
                        const cursorBlock = this.parent.firstContentInDescendant();
                        this.parent.active = true;
                        cursorBlock?.setCursor(0, 0, true);
                    }
                    return;
                }

                const summary = target.closest('summary');
                if (summary && this.domNode.contains(summary)) {
                    const details = summary.closest('details') as HTMLDetailsElement | null;
                    if (details && this.domNode.contains(details)) {
                        event.preventDefault();
                        event.stopPropagation();
                        details.open = !details.open;
                        const detailsList = Array.from(this.domNode.querySelectorAll('details'));
                        const idx = detailsList.indexOf(details);
                        if (idx !== -1)
                            this._detailsOpenState.set(idx, details.open);
                    }
                }
            }),
            this.muya.eventCenter.attachDOMEvent(this.domNode, 'dblclick', (event: Event) => {
                if (this.muya.options?.readOnly)
                    return;
                const target = event.target as HTMLElement | null;
                if (!target || !this.domNode)
                    return;
                if (target.closest('summary') || target.closest('.mu-html-details-edit-btn'))
                    return;
                const details = target.closest('details');
                if (details && this.domNode.contains(details) && this.parent) {
                    event.preventDefault();
                    event.stopPropagation();
                    const cursorBlock = this.parent.firstContentInDescendant();
                    this.parent.active = true;
                    cursorBlock?.setCursor(0, 0, true);
                }
            }),
        );
    }

    expandDetailsForMatch(): boolean {
        if (!this.domNode)
            return false;
        const detailsList = Array.from(this.domNode.querySelectorAll('details'));
        let expanded = false;
        detailsList.forEach((details, idx) => {
            if (!details.open) {
                details.open = true;
                this._detailsOpenState.set(idx, true);
                expanded = true;
            }
        });
        return expanded;
    }

    update(html = this._html) {
        if (this._html !== html) {
            this._html = html;
            this._detailsOpenState.clear();
        }

        const { disableHtml } = this.muya.options;
        const htmlContent = sanitize(html, PREVIEW_DOMPURIFY_CONFIG, disableHtml) as string;

        // handle empty html bock
        if (isEmptyHtmlBlock(htmlContent)) {
            this.domNode!.classList.remove('mu-html-preview-details');
            this.domNode!.innerHTML
                = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt;Empty HTML Block&gt;</div>`;
        }
        else {
            const parser = new DOMParser();
            const doc = parser.parseFromString(htmlContent, 'text/html');
            const imgs = doc.documentElement.querySelectorAll('img');

            for (const img of imgs) {
                const src = img.getAttribute('src') ?? '';
                const imageSrc = getImageSrc(src);
                const resolvedSrc = imageSrc.src;
                if (resolvedSrc && this.muya.options?.shouldBlockRemoteImage?.(resolvedSrc)) {
                    const info = createRemoteImageBlockedInfo(
                        resolvedSrc,
                        img.getAttribute('alt') ?? '',
                        this.muya.i18n.t('Remote image blocked'),
                    );
                    this.muya.eventCenter?.emit('remote-image-blocked', {
                        src: info.src,
                        alt: info.alt,
                        host: info.host,
                    });
                    const placeholder = doc.createElement('span');
                    placeholder.className = 'mu-image-blocked-placeholder';
                    placeholder.setAttribute('data-blocked-remote-src', info.src);
                    placeholder.setAttribute('data-testid', 'remote-image-placeholder');
                    placeholder.setAttribute('title', info.src);

                    const badge = doc.createElement('span');
                    badge.className = 'mu-image-blocked-badge';
                    badge.textContent = info.blockedLabel;

                    const label = doc.createElement('span');
                    label.className = 'mu-image-blocked-label';
                    label.textContent = info.placeholderLabel;

                    placeholder.append(badge, label);
                    img.replaceWith(placeholder);
                    continue;
                }
                img.setAttribute('src', resolvedSrc);
            }

            this.domNode!.innerHTML
                = doc.documentElement!.querySelector('body')!.innerHTML;

            const detailsList = Array.from(this.domNode!.querySelectorAll('details'));
            if (detailsList.length > 0) {
                this.domNode!.classList.add('mu-html-preview-details');
                detailsList.forEach((details, idx) => {
                    const saved = this._detailsOpenState.get(idx);
                    if (typeof saved === 'boolean')
                        details.open = saved;
                });
                if (!this.muya.options?.readOnly) {
                    const editBtn = document.createElement('button');
                    editBtn.type = 'button';
                    editBtn.className = 'mu-html-details-edit-btn';
                    editBtn.title = 'Edit HTML';
                    editBtn.setAttribute('aria-label', 'Edit HTML');
                    editBtn.textContent = 'HTML';
                    this.domNode!.appendChild(editBtn);
                }
            }
            else {
                this.domNode!.classList.remove('mu-html-preview-details');
            }
        }
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in htmlPreview');
        return {} as TState;
    }
}

export default HTMLPreview;
