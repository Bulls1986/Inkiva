import type { Muya } from '../../../muya';
import type { IPageBreakState } from '../../../state/types';
import type PageBreakContent from '../../content/pageBreakContent';
import { mixins } from '../../../utils';
import Parent from '../../base/parent';
import LeafQueryBlock from '../../mixins/leafQueryBlock';
import { ScrollPage } from '../../scrollPage';

@mixins(LeafQueryBlock)
class PageBreak extends Parent {
    static override blockName = 'page-break';

    static create(muya: Muya, state: IPageBreakState) {
        const pageBreak = new PageBreak(muya);

        pageBreak.append(
            ScrollPage.loadBlock('pagebreak.content').create(muya, state.text),
        );

        return pageBreak;
    }

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(muya: Muya) {
        super(muya);
        const label = muya.i18n.t('Page Break');
        this.tagName = 'div';
        this.classList = ['mu-page-break'];
        this.attributes = {
            'data-page-break': 'true',
            'data-label': label,
            'role': 'separator',
            'aria-label': label,
        };
        this.createDomNode();
    }

    override getState(): IPageBreakState {
        return {
            name: 'page-break',
            text: (this.children.head as PageBreakContent).text,
        };
    }
}

export default PageBreak;
