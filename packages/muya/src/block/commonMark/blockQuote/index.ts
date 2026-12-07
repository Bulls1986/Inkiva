import type { Muya } from '../../../muya';
import type { IBlockQuoteMeta, IBlockQuoteState } from '../../../state/types';
import { mixins } from '../../../utils';
import { renderAlertIconSvg } from '../../../utils/marked/alert';
import Parent from '../../base/parent';
import IContainerQueryBlock from '../../mixins/containerQueryBlock';
import { ScrollPage } from '../../scrollPage';

@mixins(IContainerQueryBlock)
class BlockQuote extends Parent {
    public meta?: IBlockQuoteMeta;
    private _collapsed: boolean = false;
    private _alertHeaderEl: HTMLElement | null = null;

    static override blockName = 'block-quote';

    static create(muya: Muya, state: IBlockQuoteState) {
        const blockQuote = new BlockQuote(muya, state.meta);

        for (const child of state.children)
            blockQuote.append(ScrollPage.loadBlock(child.name).create(muya, child));

        return blockQuote;
    }

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset, 'children'];
    }

    constructor(muya: Muya, meta?: IBlockQuoteMeta) {
        super(muya);
        this.tagName = 'blockquote';
        this.meta = meta?.alertType
            ? { ...meta }
            : undefined;
        this._collapsed = meta?.calloutFold === 'collapsed';
        this.classList = ['mu-block-quote'];
        this.createDomNode();
    }

    override createDomNode() {
        super.createDomNode();
        this._syncAlertDecoration();
    }

    private _syncAlertDecoration(): void {
        const dom = this.domNode;
        if (!dom)
            return;

        for (const cls of [
            'mu-alert',
            'mu-alert-note',
            'mu-alert-tip',
            'mu-alert-important',
            'mu-alert-warning',
            'mu-alert-caution',
            'mu-callout',
            'mu-callout-collapsed',
        ])
            dom.classList.remove(cls);
        dom.removeAttribute('data-alert-type');
        dom.removeAttribute('data-callout-fold');

        if (this._alertHeaderEl) {
            this._alertHeaderEl.remove();
            this._alertHeaderEl = null;
        }

        const alertType = this.meta?.alertType;
        if (!alertType)
            return;

        dom.classList.add('mu-alert', `mu-alert-${alertType.toLowerCase()}`);
        dom.setAttribute('data-alert-type', alertType);

        const header = document.createElement('div');
        header.className = 'mu-alert-header';
        header.setAttribute('contenteditable', 'false');

        const titleWrap = document.createElement('span');
        titleWrap.className = 'mu-alert-title';
        const iconSpan = document.createElement('span');
        iconSpan.className = 'mu-alert-icon';
        iconSpan.innerHTML = renderAlertIconSvg(alertType);
        const labelSpan = document.createElement('span');
        labelSpan.textContent = this.meta?.calloutTitle?.trim() || alertType;
        titleWrap.append(iconSpan, labelSpan);
        header.appendChild(titleWrap);

        const calloutFold = this.meta?.calloutFold ?? null;
        if (calloutFold) {
            dom.classList.add('mu-callout');
            dom.setAttribute('data-callout-fold', calloutFold);
            if (this._collapsed)
                dom.classList.add('mu-callout-collapsed');

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'mu-callout-toggle';
            toggleBtn.setAttribute('aria-expanded', String(!this._collapsed));
            toggleBtn.textContent = '▾';
            toggleBtn.addEventListener('mousedown', (event) => {
                event.preventDefault();
                event.stopPropagation();
            });
            toggleBtn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                this._collapsed = !this._collapsed;
                dom.classList.toggle('mu-callout-collapsed', this._collapsed);
                toggleBtn.setAttribute('aria-expanded', String(!this._collapsed));
            });
            header.appendChild(toggleBtn);
        }

        this._alertHeaderEl = header;
        dom.prepend(header);
    }

    override getState(): IBlockQuoteState {
        const state: IBlockQuoteState = {
            name: 'block-quote',
            ...(this.meta?.alertType
                ? {
                        meta: { ...this.meta },
                    }
                : {}),
            children: this.children.map(child => (child as Parent).getState()),
        };

        return state;
    }
}

export default BlockQuote;
