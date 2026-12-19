import type { Muya } from '../../../muya';
import type { IDiagramMeta, IDiagramState } from '../../../state/types';
import type { TBlockPath } from '../../types';
import logger from '../../../utils/logger';
import { loadLanguage } from '../../../utils/prism';
import Parent from '../../base/parent';
import { ScrollPage } from '../../scrollPage';
import { attachBlockToolbar, serializeSvgToDataUrl } from '../shared/blockToolbar';

const debug = logger('diagram:');

class DiagramBlock extends Parent {
    public meta: IDiagramMeta;
    static override blockName = 'diagram';

    // Focusing the source editor is an explicit request to edit the diagram.
    // Keep this separate from the renderer result so a valid diagram can stay
    // preview-only until the user enters it again.
    override get active() {
        return super.active;
    }

    override set active(value) {
        const wasActive = super.active;
        super.active = value;

        const preview = this.attachments.head as (Parent & {
            showSource?: () => void;
            showPreviewOnBlur?: () => Promise<void>;
        }) | null;
        if (value) {
            preview?.showSource?.();
        }
        else if (wasActive) {
            void preview?.showPreviewOnBlur?.();
        }
    }

    static create(muya: Muya, state: IDiagramState) {
        const diagramBlock = new DiagramBlock(muya, state);
        const { lang } = state.meta;
        const diagramPreview = ScrollPage.loadBlock('diagram-preview').create(
            muya,
            state,
        );
        const diagramContainer = ScrollPage.loadBlock('diagram-container').create(
            muya,
            state,
        );

        diagramBlock.appendAttachment(diagramPreview);
        diagramBlock.append(diagramContainer);

        !!lang
        && loadLanguage(lang)
            .then((infoList) => {
                if (!Array.isArray(infoList))
                    return;
                // There are three status `loaded`, `noexist` and `cached`.
                // if the status is `loaded`, indicated that it's a new loaded language
                const needRender = infoList.some(
                    ({ status }) => status === 'loaded' || status === 'cached',
                );
                if (needRender)
                    diagramBlock.lastContentInDescendant()?.update();
            })
            .catch((err) => {
                // if no parameter provided, will cause error.
                debug.warn(err);
            });

        return diagramBlock;
    }

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(muya: Muya, { meta }: IDiagramState) {
        super(muya);
        this.tagName = 'figure';
        this.meta = meta;
        this.classList = ['mu-diagram-block'];
        this.createDomNode();
        this.registerDisposable(attachBlockToolbar({
            block: this,
            kind: 'diagram',
            getCopyText: () => {
                const svg = this.domNode?.querySelector<SVGElement>('.mu-diagram-preview svg');
                if (svg) {
                    return typeof XMLSerializer !== 'undefined'
                        ? new XMLSerializer().serializeToString(svg)
                        : svg.outerHTML;
                }
                return this.firstContentInDescendant()?.text ?? '';
            },
            getZoomPayload: () => {
                const svg = this.domNode?.querySelector<SVGElement>('.mu-diagram-preview svg');
                if (svg) {
                    return {
                        src: serializeSvgToDataUrl(svg),
                        alt: `${this.meta.type} diagram`,
                        diagramType: this.meta.type,
                    };
                }
                const img = this.domNode?.querySelector<HTMLImageElement>('.mu-diagram-preview img');
                if (img?.src) {
                    return {
                        src: img.src,
                        alt: img.alt || `${this.meta.type} diagram`,
                        diagramType: this.meta.type,
                    };
                }
                return null;
            },
            onEditSource: () => {
                const preview = this.attachments.head as (Parent & { showSource?: () => void }) | null;
                preview?.showSource?.();
                this.firstContentInDescendant()?.setCursor(0, 0);
            },
        }));
    }

    queryBlock(path: TBlockPath) {
        if (!path.length)
            return this;
        if (path[0] === 'meta')
            return this;
        if (path[0] === 'type')
            return this.firstContentInDescendant();
        if (path[0] === 'text')
            return this.lastContentInDescendant();

        return this;
    }

    override getState(): IDiagramState {
        const { meta } = this;
        const text = this.lastContentInDescendant()?.text;

        if (text == null)
            throw new Error('text is null when getState in diagram block.');

        return {
            name: 'diagram',
            text,
            meta,
        };
    }

    override remove(source = 'user') {
        // Parent.dispose() recursively releases attachment previews. Keep the
        // remove path source-aware so insertInto(...), which uses 'move', does
        // not permanently dispose a diagram that is only being reparented.
        super.remove(source);

        return this;
    }
}

export default DiagramBlock;
