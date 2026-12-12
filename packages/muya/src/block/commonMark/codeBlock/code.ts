import type I18n from '../../../i18n';
import type { Muya } from '../../../muya';
import type { CodeContentState, TState } from '../../../state/types';
import type { Nullable } from '../../../types';
import type CodeBlock from './index';
import { fromEvent } from 'rxjs';
import copyIcon from '../../../assets/icons/copy/2.png';
import { CopyType } from '../../../clipboard/types';
import { LINE_NUMBERS_ROWS_CLASS, lineNumbersWrapperHTML } from '../../../utils/codeBlockLineNumbers';
import logger from '../../../utils/logger';
import { h, toHTML } from '../../../utils/snabbdom';
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';

const debug = logger('code:');

function renderCopyButton(i18n: I18n) {
    const selector = 'button.mu-code-copy';
    const iconVnode = h(
        'i.icon',
        h(
            'i.icon-inner',
            {
                style: {
                    'background': `url(${copyIcon}) no-repeat`,
                    'background-size': '100%',
                },
            },
            '',
        ),
    );

    return h(
        selector,
        {
            attrs: {
                'title': i18n.t('Copy content'),
                'aria-label': i18n.t('Copy content'),
                'type': 'button',
                'contenteditable': 'false',
            },
        },
        [
            iconVnode,
            h('span.mu-code-copy-label', {
                attrs: { 'aria-hidden': 'true' },
            }, i18n.t('Copied')),
        ],
    );
}

function renderFoldButton(i18n: I18n) {
    const label = i18n.t('Collapse code block');
    return h(
        'button.mu-code-fold',
        {
            attrs: {
                'title': label,
                'aria-label': label,
                'aria-expanded': 'true',
                'type': 'button',
                'contenteditable': 'false',
            },
        },
        '▾',
    );
}

function renderCodeToolbar(i18n: I18n) {
    return h(
        'div.mu-code-toolbar',
        {
            attrs: {
                contenteditable: 'false',
            },
        },
        [
            renderFoldButton(i18n),
            renderCopyButton(i18n),
        ],
    );
}

class Code extends Parent {
    public override parent: Nullable<CodeBlock> = null;
    // Line numbers only apply to real code blocks (`code-block`). Frontmatter,
    // math, diagram, and html containers all reuse `Code` but must not show
    // a gutter — so we gate creation on the state name, not just the option.
    private readonly _isCodeBlock: boolean;
    // Cached reference to the gutter wrapper so CodeBlockContent.update() does
    // not pay a querySelector on every keystroke.
    public lineNumbersWrapper: HTMLElement | null = null;
    private _copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;

    static override blockName = 'code';

    static create(muya: Muya, state: CodeContentState) {
        const code = new Code(muya, state.name === 'code-block');

        code.append(ScrollPage.loadBlock('codeblock.content').create(muya, state));

        return code;
    }

    override get path() {
        const { path: pPath } = this.parent!;

        return [...pPath];
    }

    constructor(muya: Muya, isCodeBlock: boolean = false) {
        super(muya);
        this.tagName = 'code';
        this.classList = ['mu-code'];
        this.attributes = { spellcheck: 'false' };
        this._isCodeBlock = isCodeBlock;
        this.createDomNode();
        this._createCopyNode();
        this._listen();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in code');
        return {} as TState;
    }

    // Create the copy/fold toolbar at the top-right; when codeBlockLineNumbers is on
    // AND this Code is hosted inside a real code-block (not frontmatter / math /
    // diagram / html), also create an empty line-numbers wrapper and cache
    // its element so CodeBlockContent.update() can sync rows without a
    // querySelector per keystroke.
    private _createCopyNode() {
        const { i18n, options } = this.muya;
        const withLineNumbers = options.codeBlockLineNumbers && this._isCodeBlock;
        let html = this._isCodeBlock
            ? toHTML(renderCodeToolbar(i18n))
            : toHTML(renderCopyButton(i18n));
        if (withLineNumbers)
            html += lineNumbersWrapperHTML();
        this.domNode!.innerHTML = html;
        this.lineNumbersWrapper = withLineNumbers
            ? this.domNode!.querySelector<HTMLElement>(`.${LINE_NUMBERS_ROWS_CLASS}`)
            : null;
    }

    public copyCodeContent(): boolean {
        const { editor } = this.muya;
        const codeContent = this.firstContentInDescendant();

        if (codeContent == null) {
            debug.error('Has no code content');
            return false;
        }

        editor.clipboard.copy(CopyType.COPY_CODE_CONTENT, codeContent.text);
        this._showCopyFeedback();
        return true;
    }

    private _showCopyFeedback() {
        const buttons = [
            this.domNode?.querySelector<HTMLElement>('button.mu-code-copy'),
            this.parent?.domNode?.querySelector<HTMLElement>('button.mu-code-summary-copy'),
        ].filter((btn): btn is HTMLElement => btn != null);

        if (this._copyFeedbackTimer != null) {
            clearTimeout(this._copyFeedbackTimer);
            this._copyFeedbackTimer = null;
        }

        for (const btn of buttons) {
            btn.classList.add('is-copied');
            btn.setAttribute('data-copied', 'true');
            if (btn.classList.contains('mu-code-summary-copy')) {
                btn.textContent = this.muya.i18n.t('Copied');
            }
        }

        this._copyFeedbackTimer = setTimeout(() => {
            this._copyFeedbackTimer = null;
            for (const btn of buttons) {
                btn.classList.remove('is-copied');
                btn.removeAttribute('data-copied');
                if (btn.classList.contains('mu-code-summary-copy')) {
                    btn.textContent = this.muya.i18n.t('Copy');
                }
            }
        }, 1500);
    }

    private _listen() {
        if (this.domNode == null)
            return;

        this.registerDisposable(() => {
            if (this._copyFeedbackTimer != null) {
                clearTimeout(this._copyFeedbackTimer);
                this._copyFeedbackTimer = null;
            }
        });

        const copyBtn = this.domNode.querySelector<HTMLElement>('button.mu-code-copy');
        const foldBtn = this.domNode.querySelector<HTMLElement>('button.mu-code-fold');

        const mousedownHandler = (event: Event) => {
            event.preventDefault();
        };

        if (copyBtn) {
            const clickHandler = (event: Event) => {
                event.preventDefault();
                event.stopPropagation();
                this.copyCodeContent();
            };
            const clickSubscription = fromEvent(copyBtn, 'click').subscribe(clickHandler);
            this.registerDisposable(() => clickSubscription.unsubscribe());

            const mousedownSubscription = fromEvent(copyBtn, 'mousedown').subscribe(mousedownHandler);
            this.registerDisposable(() => mousedownSubscription.unsubscribe());
        }

        if (foldBtn) {
            const foldClickHandler = (event: Event) => {
                event.preventDefault();
                event.stopPropagation();
                this.parent?.toggleCollapsed?.();
            };
            const foldClickSub = fromEvent(foldBtn, 'click').subscribe(foldClickHandler);
            this.registerDisposable(() => foldClickSub.unsubscribe());

            const foldMousedownSub = fromEvent(foldBtn, 'mousedown').subscribe(mousedownHandler);
            this.registerDisposable(() => foldMousedownSub.unsubscribe());
        }
    }
}

export default Code;
