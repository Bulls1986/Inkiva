import type { ReferenceElement } from '@floating-ui/dom';
import type { VNode } from 'snabbdom';
import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type Footnote from '../../block/extra/footnote';
import type { Muya } from '../../muya';
import type { IFootnoteBlockState } from '../../state/types';
import type { IBaseOptions } from '../types';
import { ScrollPage } from '../../block/scrollPage';
import { h, patch } from '../../utils/snabbdom';
import BaseFloat from '../baseFloat';

import './index.css';

interface IFootnoteToolPayload {
    reference: ReferenceElement | null;
    identifier: string;
    footnotes: Map<string, Footnote>;
    trigger?: 'hover' | 'focus' | 'click';
}

const PREVIEW_MAX_LENGTH = 240;

const defaultOptions: IBaseOptions = {
    placement: 'bottom',
    offsetOptions: {
        mainAxis: 2,
        crossAxis: 0,
        alignmentAxis: 0,
    },
    showArrow: false,
};

export class FootnoteTool extends BaseFloat {
    static pluginName = 'footnoteTool';

    private _oldVNode: VNode | null = null;
    private _identifier: string = '';
    private _footnotes: Map<string, Footnote> = new Map();
    private _hideTimer: ReturnType<typeof setTimeout> | null = null;
    private _toolContainer: HTMLDivElement = document.createElement('div');

    constructor(muya: Muya, options: Partial<IBaseOptions> = {}) {
        const name = 'mu-footnote-tool';
        super(muya, name, Object.assign({}, defaultOptions, options));
        this.container!.appendChild(this._toolContainer);
        this.floatBox!.classList.add('mu-footnote-tool-container');
        this.listen();
    }

    override listen() {
        super.listen();
        const { eventCenter } = this.muya;

        if (this.floatBox) {
            const cancelHide = () => {
                if (this._hideTimer) {
                    clearTimeout(this._hideTimer);
                    this._hideTimer = null;
                }
            };
            eventCenter.attachDOMEvent(this.floatBox, 'mouseenter', cancelHide);
            eventCenter.attachDOMEvent(this.floatBox, 'mouseover', cancelHide);
            eventCenter.attachDOMEvent(this.floatBox, 'mousemove', cancelHide);
            eventCenter.attachDOMEvent(this.floatBox, 'mouseleave', () => {
                cancelHide();
                this._hideTimer = setTimeout(() => this.hide(), 800);
            });
        }

        eventCenter.subscribe(
            'muya-footnote-tool',
            ((payload: IFootnoteToolPayload) => {
                const { reference, identifier, footnotes, trigger } = payload;
                if (this._hideTimer) {
                    clearTimeout(this._hideTimer);
                    this._hideTimer = null;
                }
                if (reference) {
                    this._identifier = identifier;
                    this._footnotes = footnotes;
                    if (trigger === 'hover' || trigger === 'focus') {
                        this._render();
                        this.show(reference);
                        return;
                    }
                    // Defer through a microtask so the originating click can
                    // finish bubbling before BaseFloat's document-click hide
                    // handler races the open. Without this the float opens
                    // and immediately closes on the same tick.
                    setTimeout(() => {
                        this._render();
                        this.show(reference);
                    }, 0);
                    return;
                }
                this._hideTimer = setTimeout(() => this.hide(), 1000);
            }) as (...args: unknown[]) => void,
        );
    }

    private _render() {
        const hasFootnote = this._footnotes.has(this._identifier);
        let previewText = `Can't find footnote with syntax [^${this._identifier}]:`;
        let lineNumber: number | null = null;
        if (hasFootnote) {
            const block = this._footnotes.get(this._identifier)!;
            const collected = collectFootnoteText(block);
            previewText = collected || 'Input the footnote definition...';
            lineNumber = computeFootnoteLineNumber(this.muya, block);
        }

        const headerLabel = `${this.muya.i18n.t('Footnote')} [^${this._identifier}]`;
        const lineText = lineNumber !== null
            ? this.muya.options?.locale?.name?.startsWith('zh')
                ? ` · 第 ${lineNumber} 行`
                : ` · ${this.muya.i18n.t('Line')} ${lineNumber}`
            : '';

        const header = h('div.mu-footnote-tool-head', [
            h('span.mu-footnote-tool-title', `${headerLabel}${lineText}`),
            h('span.mu-footnote-tool-badge', hasFootnote
                ? this.muya.i18n.t('Read-only preview')
                : ''),
        ]);
        const textNode = h('div.text', previewText);
        const button = h(
            'a.btn',
            {
                attrs: {
                    role: 'button',
                    tabindex: '0',
                },
                on: {
                    click: (event: Event) => this._handleButtonClick(event, hasFootnote),
                },
            },
            this.muya.i18n.t(hasFootnote ? 'Go to' : 'Create'),
        );
        const footer = h('div.mu-footnote-tool-foot', [button]);
        const children = hasFootnote
            ? [header, textNode, footer]
            : [
                    header,
                    h('div.mu-footnote-tool-missing', [
                        h('span.icon-wrapper'),
                        textNode,
                    ]),
                    footer,
                ];

        // Root stays plain `<div>` — BaseFloat already puts `mu-footnote-tool`
        // on the outer container, and the CSS selector `.mu-footnote-tool > div`
        // styles this inner wrapper.
        const vnode = h('div', children);
        patch(this._oldVNode || this._toolContainer, vnode);
        this._oldVNode = vnode;

        // Sync floatBox dimensions immediately before BaseFloat.show() measures
        // placement so the first computePosition pass never uses an empty 0x0 box.
        if (this.floatBox && this.container) {
            const { offsetWidth, offsetHeight } = this.container;
            if (offsetWidth > 0 && offsetHeight > 0) {
                Object.assign(this.floatBox.style, {
                    width: `${offsetWidth}px`,
                    height: `${offsetHeight}px`,
                });
            }
        }
    }

    private _handleButtonClick(event: Event, hasFootnote: boolean) {
        event.preventDefault();
        event.stopPropagation();
        if (hasFootnote)
            this._goTo();
        else
            this._createDefinition();
        this.hide();
    }

    private _goTo() {
        const block = this._footnotes.get(this._identifier);
        if (!block)
            return;
        block.domNode?.scrollIntoView({ behavior: 'smooth' });
        const content = block.firstContentInDescendant();
        content?.setCursor(0, 0, true);
    }

    private _createDefinition() {
        const { scrollPage } = this.muya.editor;
        if (!scrollPage)
            return;

        const state: IFootnoteBlockState = {
            name: 'footnote',
            meta: { identifier: this._identifier },
            children: [
                { name: 'paragraph', text: '' },
            ],
        };
        const newBlock = ScrollPage.loadBlock('footnote').create(this.muya, state) as Parent;
        // 'user' source dispatches the corresponding ot-json1 insert through
        // jsonState, so history + collaborative transport see the change.
        scrollPage.append(newBlock, 'user');
        const content = newBlock.firstContentInDescendant() as Content | null;
        content?.setCursor(0, 0, true);
    }
}

function computeFootnoteLineNumber(muya: Muya, block: Footnote): number | null {
    const scrollPage = muya.editor?.scrollPage as
        | { children?: { head?: (Parent & { next?: unknown; getState?: () => unknown }) | null } }
        | undefined;
    let child = scrollPage?.children?.head ?? null;
    if (!child)
        return null;

    let lines = 1;
    while (child) {
        if (Object.is(child, block))
            return lines;
        const text = typeof child.getState === 'function'
            ? extractLinesCount(child.getState())
            : 1;
        lines += text + 1;
        child = (child.next as typeof child) ?? null;
    }
    return null;
}

function extractLinesCount(node: unknown): number {
    if (!node || typeof node !== 'object')
        return 1;
    const obj = node as { text?: string; children?: unknown[] };
    if (typeof obj.text === 'string')
        return Math.max(1, obj.text.split(/\r?\n/).length);
    if (Array.isArray(obj.children) && obj.children.length > 0)
        return obj.children.reduce<number>((sum, item) => sum + extractLinesCount(item), 0);
    return 1;
}

function collectFootnoteText(block: Footnote): string {
    // Real footnote blocks (Parent-derived) expose `depthFirstTraverse`. If a
    // caller passes a structurally-typed stand-in (ad-hoc probes / tests),
    // skip the walk rather than throw — the preview just degrades to empty.
    if (typeof (block as { depthFirstTraverse?: unknown }).depthFirstTraverse !== 'function')
        return '';

    const parts: string[] = [];
    block.depthFirstTraverse((node) => {
        if (node.isContent() && node.text)
            parts.push(node.text);
    });
    return parts.join('\n').slice(0, PREVIEW_MAX_LENGTH);
}

export default FootnoteTool;
