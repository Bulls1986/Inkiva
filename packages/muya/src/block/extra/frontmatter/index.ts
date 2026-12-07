import type { Muya } from '../../../muya';
import type { IFrontmatterMeta, IFrontmatterState } from '../../../state/types';
// import { operateClassName } from '../../../utils/dom'
import type { TBlockPath } from '../../types';
import { analyzeYamlFrontmatter } from '../../../utils/frontmatter';
import logger from '../../../utils/logger';
// import { diffToTextOp } from '../../../utils'
import { loadLanguage } from '../../../utils/prism';
// import diff from 'fast-diff'
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';

const debug = logger('frontmatter:');

// The before/after focus markers mirror the delimiters `stateToMarkdown`
// serializes for each front-matter type, so they reflect the real fences:
// yaml `---`, toml `+++`, json `;;;`, or the json-braces variant (`{` / `}`).
function delimiters(meta: IFrontmatterMeta): [string, string] {
    switch (meta.lang) {
        case 'toml':
            return ['+++', '+++'];
        case 'json':
            return meta.style === ';'
                ? [';;;', ';;;']
                : ['{', '}'];
        default:
            return ['---', '---'];
    }
}

class Frontmatter extends Parent {
    public meta: IFrontmatterMeta;
    private _sourceText: string = '';
    private _collapsed: boolean = true;
    private _barEl: HTMLElement | null = null;
    private _keysEl: HTMLElement | null = null;
    private _toggleBtnEl: HTMLButtonElement | null = null;

    static override blockName = 'frontmatter';

    static create(muya: Muya, state: IFrontmatterState) {
        const frontmatter = new Frontmatter(muya, state);
        const { lang } = state.meta;
        const code = ScrollPage.loadBlock('code').create(muya, state);

        frontmatter.append(code);
        frontmatter.refreshFoldBar();

        if (lang)
            frontmatter.lang = lang;

        return frontmatter;
    }

    get lang() {
        return this.meta.lang;
    }

    set lang(value) {
        this.meta.lang = value;

        !!value
        && loadLanguage(value)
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

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(muya: Muya, state: IFrontmatterState) {
        const { meta, text = '' } = state;
        super(muya);
        this.tagName = 'pre';
        this.meta = meta;
        this._sourceText = text;
        this._collapsed = analyzeYamlFrontmatter(text, meta.style).valid;
        this.classList = ['mu-frontmatter'];
        const [start, end] = delimiters(meta);
        this.attributes.frontMatterStart = start;
        this.attributes.frontMatterEnd = end;
        this.createDomNode();
    }

    override createDomNode() {
        super.createDomNode();
        const dom = this.domNode;
        if (!dom)
            return;

        this.refreshFoldBar();
        const onInput = () => {
            this.refreshFoldBar();
        };
        dom.addEventListener('input', onInput);
        this.registerDisposable(() => dom.removeEventListener('input', onInput));
    }

    refreshFoldBar(): void {
        const dom = this.domNode;
        if (!dom)
            return;

        const currentText = this.lastContentInDescendant()?.text ?? this._sourceText;
        this._sourceText = currentText;
        const analysis = analyzeYamlFrontmatter(currentText, this.meta.style);

        if (!analysis.valid) {
            dom.classList.remove('mu-frontmatter-collapsed');
            if (this._barEl) {
                this._barEl.remove();
                this._barEl = null;
                this._keysEl = null;
                this._toggleBtnEl = null;
            }
            return;
        }

        if (!this._barEl) {
            const bar = document.createElement('div');
            bar.className = 'mu-frontmatter-bar';
            bar.setAttribute('contenteditable', 'false');

            const left = document.createElement('span');
            left.className = 'mu-frontmatter-summary';

            const badge = document.createElement('span');
            badge.className = 'mu-frontmatter-badge';
            badge.textContent = 'YAML';

            const keysEl = document.createElement('span');
            keysEl.className = 'mu-frontmatter-keys';
            left.append(badge, keysEl);

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'mu-frontmatter-toggle';
            toggleBtn.addEventListener('mousedown', (event) => {
                event.preventDefault();
                event.stopPropagation();
            });
            toggleBtn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                this._collapsed = !this._collapsed;
                this._applyCollapsedUi();
            });

            bar.append(left, toggleBtn);
            this._barEl = bar;
            this._keysEl = keysEl;
            this._toggleBtnEl = toggleBtn;
            dom.prepend(bar);
        }

        if (this._keysEl) {
            const previewKeys = analysis.keys.slice(0, 6).join(', ');
            const suffix = analysis.keys.length > 6
                ? ', …'
                : '';
            this._keysEl.textContent = `${analysis.count} ${this.muya.i18n.t('fields')} (${previewKeys}${suffix})`;
        }

        this._applyCollapsedUi();
    }

    private _applyCollapsedUi(): void {
        const dom = this.domNode;
        if (!dom)
            return;

        dom.classList.toggle('mu-frontmatter-collapsed', this._collapsed);
        if (this._toggleBtnEl) {
            this._toggleBtnEl.setAttribute('aria-expanded', String(!this._collapsed));
            this._toggleBtnEl.textContent = this._collapsed
                ? this.muya.i18n.t('Expand source')
                : this.muya.i18n.t('Collapse source');
        }
    }

    queryBlock(path: TBlockPath) {
        if (path.length === 0) {
            return this;
        }
        else {
            if (path[0] === 'meta' || path[0] === 'type') {
                return this;
            }
            else if (path[0] === 'lang') {
                // TODO is there right?
                return this.firstContentInDescendant();
            }
            else {
                return this.lastContentInDescendant();
            }
        }
    }

    override getState(): IFrontmatterState {
        const state: IFrontmatterState = {
            name: 'frontmatter',
            meta: { ...this.meta },
            text: this.lastContentInDescendant()?.text ?? '',
        };

        return state;
    }
}

export default Frontmatter;
