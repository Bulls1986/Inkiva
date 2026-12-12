import type { Muya } from '../../../muya';
import type { ICodeBlockState } from '../../../state/types';
import type { TBlockPath } from '../../types';
import type Code from './code';
import diff from 'fast-diff';
import { diffToTextOp, firstWordOfInfo } from '../../../utils';
import { operateClassName } from '../../../utils/dom';
import logger from '../../../utils/logger';
import { loadLanguage } from '../../../utils/prism';
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';

const debug = logger('codeblock:');

class CodeBlock extends Parent {
    public meta: ICodeBlockState['meta'];
    private _collapsed: boolean = false;
    private _summaryEl: HTMLElement | null = null;
    private _summaryTextEl: HTMLElement | null = null;
    static override blockName = 'code-block';

    static create(muya: Muya, state: ICodeBlockState) {
        const codeBlock = new CodeBlock(muya, state);
        const { lang } = state.meta;

        const langInput = ScrollPage.loadBlock('language-input').create(
            muya,
            state,
        );
        const code = ScrollPage.loadBlock('code').create(muya, state);

        codeBlock.append(langInput);
        codeBlock.append(code);

        // Move the line-numbers gutter from .mu-code into the pre so that
        // .mu-code's overflow (hidden/auto) does not clip the left-side gutter.
        // The pre already has position:relative and padding-left:2.5em for this.
        const lnWrapper = (code as { lineNumbersWrapper?: HTMLElement | null }).lineNumbersWrapper;
        if (lnWrapper) {
            codeBlock.domNode!.appendChild(lnWrapper);
            // The gutter fills from CodeBlockContent.update(), a no-op until the
            // tree is wired. The language-load callback below re-runs it, but
            // language-less / unknown-language / indented blocks never load one —
            // seed them here so first render fills the gutter regardless of language.
            requestAnimationFrame(() => {
                codeBlock.lastContentInDescendant()?.update();
            });
        }

        if (lang) {
            requestAnimationFrame(() => {
                codeBlock.lang = lang;
            });
        }

        return codeBlock;
    }

    get lang() {
        return this.meta.lang;
    }

    set lang(value) {
        this.meta.lang = value;

        if (this.meta.type !== 'fenced') {
            this.meta.type = 'fenced';
            // dispatch change to modify json state
            const diffs = diff('indented', 'fenced');
            const { path } = this;
            path.push('meta', 'type');

            this.jsonState.editOperation(path, diffToTextOp(diffs));

            operateClassName(this.domNode!, 'remove', 'mu-indented-code');
            operateClassName(this.domNode!, 'add', 'mu-fenced-code');
        }

        // `value` is the full info string; load Prism for its first word only.
        const language = firstWordOfInfo(value);
        !!language
        && loadLanguage(language)
            .then((infoList) => {
                if (!Array.isArray(infoList))
                    return;
                // There are three status `loaded`, `noexist` and `cached`.
                // if the status is `loaded`, indicated that it's a new loaded language
                const needRender = infoList.some(
                    ({ status }) => status === 'loaded' || status === 'cached',
                );
                if (needRender)
                    this.lastContentInDescendant()?.update();
            })
            .catch((err) => {
                // if no parameter provided, will cause error.
                debug.warn(err);
            });
    }

    override get path(): TBlockPath {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(muya: Muya, { meta }: ICodeBlockState) {
        super(muya);
        this.tagName = 'pre';
        this.meta = meta;
        this.classList = ['mu-code-block', `mu-${meta.type}-code`];
        if (muya.options.codeBlockLineNumbers)
            this.classList.push('mu-line-numbers');
        this.createDomNode();
    }

    queryBlock(path: TBlockPath) {
        if (path.length === 0) {
            return this;
        }
        else {
            if (path[0] === 'meta' || path[0] === 'type')
                return this;
            else if (path[0] === 'lang')
                return this.firstContentInDescendant();
            else
                return this.lastContentInDescendant();
        }
    }

    override getState(): ICodeBlockState {
        const state: ICodeBlockState = {
            name: 'code-block',
            meta: { ...this.meta },
            text: this.lastContentInDescendant()!.text,
        };

        return state;
    }

    get isCollapsed(): boolean {
        return this._collapsed;
    }

    public setCollapsed(collapsed: boolean): void {
        if (this._collapsed === collapsed)
            return;

        this._collapsed = collapsed;
        if (this.domNode) {
            operateClassName(
                this.domNode,
                collapsed ? 'add' : 'remove',
                'mu-code-collapsed',
            );
            this.domNode.setAttribute('data-collapsed', collapsed ? 'true' : 'false');
        }

        const foldBtn = this.domNode?.querySelector<HTMLElement>('button.mu-code-fold');
        if (foldBtn) {
            const { i18n } = this.muya;
            const label = collapsed
                ? i18n.t('Expand code block')
                : i18n.t('Collapse code block');
            foldBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            foldBtn.setAttribute('title', label);
            foldBtn.setAttribute('aria-label', label);
        }

        if (collapsed) {
            this._ensureSummaryBar();
            this._updateSummaryBar();
        }
    }

    public toggleCollapsed(): void {
        this.setCollapsed(!this._collapsed);
    }

    private _getCodeBlockChild(): Code | null {
        const parent = this.lastContentInDescendant()?.parent;
        return parent && parent.blockName === 'code'
            ? (parent as Code)
            : null;
    }

    private _formatSummaryLabel(): string {
        const { i18n } = this.muya;
        const rawLang = firstWordOfInfo(this.lang || '') || (this.lang || '').trim();
        const langLabel = rawLang || i18n.t('Plain text');
        const text = this.lastContentInDescendant()?.text ?? '';
        const lineCount = text.length === 0
            ? 1
            : text.split('\n').length;
        const linesLabel = i18n.lang?.toLowerCase().startsWith('zh')
            ? `${lineCount} 行`
            : `${lineCount} ${lineCount === 1
                ? 'line'
                : 'lines'}`;
        return `${langLabel} · ${linesLabel}`;
    }

    private _updateSummaryBar(): void {
        if (!this._summaryTextEl)
            return;
        this._summaryTextEl.textContent = this._formatSummaryLabel();
    }

    private _ensureSummaryBar(): void {
        if (this._summaryEl || !this.domNode)
            return;

        const { i18n } = this.muya;
        const summary = document.createElement('div');
        summary.className = 'mu-code-summary';
        summary.setAttribute('contenteditable', 'false');

        const meta = document.createElement('span');
        meta.className = 'mu-code-summary-meta';

        const arrow = document.createElement('span');
        arrow.className = 'mu-code-summary-arrow';
        arrow.textContent = '▸';

        const textEl = document.createElement('span');
        textEl.className = 'mu-code-summary-text';
        this._summaryTextEl = textEl;

        meta.appendChild(arrow);
        meta.appendChild(textEl);

        const actions = document.createElement('span');
        actions.className = 'mu-code-summary-actions';

        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'mu-code-summary-btn mu-code-summary-expand';
        expandBtn.setAttribute('contenteditable', 'false');
        expandBtn.textContent = i18n.t('Expand');
        expandBtn.setAttribute('aria-label', i18n.t('Expand code block'));

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'mu-code-summary-btn mu-code-summary-copy';
        copyBtn.setAttribute('contenteditable', 'false');
        copyBtn.textContent = i18n.t('Copy');
        copyBtn.setAttribute('aria-label', i18n.t('Copy content'));

        actions.appendChild(expandBtn);
        actions.appendChild(copyBtn);

        summary.appendChild(meta);
        summary.appendChild(actions);

        const onMousedown = (event: MouseEvent) => {
            event.preventDefault();
        };
        const onSummaryClick = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest('.mu-code-summary-copy'))
                return;
            event.preventDefault();
            event.stopPropagation();
            this.setCollapsed(false);
        };
        const onCopyClick = (event: MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            this._getCodeBlockChild()?.copyCodeContent();
        };

        summary.addEventListener('mousedown', onMousedown);
        summary.addEventListener('click', onSummaryClick);
        copyBtn.addEventListener('click', onCopyClick);

        this.registerDisposable(() => {
            summary.removeEventListener('mousedown', onMousedown);
            summary.removeEventListener('click', onSummaryClick);
            copyBtn.removeEventListener('click', onCopyClick);
        });

        this._summaryEl = summary;
        this.domNode.appendChild(summary);
    }
}

export default CodeBlock;
