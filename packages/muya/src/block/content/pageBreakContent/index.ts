import type { Muya } from '../../../muya';
import type { IRenderCursor } from '../../../selection/types';
import type Content from '../../base/content';
import { EVENT_KEYS } from '../../../config';
import { adjustOffset, isKeyboardEvent } from '../../../utils';
import Format from '../../base/format';
import { ScrollPage } from '../../scrollPage';

class PageBreakContent extends Format {
    static override blockName = 'pagebreak.content';

    static create(muya: Muya, text: string) {
        return new PageBreakContent(muya, text);
    }

    constructor(muya: Muya, text: string) {
        super(muya, text);
        this.classList = [...this.classList, 'mu-page-break-content'];
        this.createDomNode();
    }

    override getAnchor() {
        return this.parent;
    }

    override update(_cursor?: IRenderCursor, _highlights = []) {
        if (this.domNode && this.domNode.textContent !== this.text) {
            this.domNode.textContent = this.text;
        }
    }

    override inputHandler(event: Event) {
        event.preventDefault();
        event.stopPropagation();
        this.update();
        if (this.parent?.parent) {
            this.setCursor(0, 0, true);
        }
    }

    override enterHandler(event: Event) {
        event.preventDefault();
        event.stopPropagation();
        const pageBreak = this.parent;
        if (!pageBreak?.parent)
            return;

        const newState = {
            name: 'paragraph',
            text: '',
        };
        const emptyParagraph = ScrollPage.loadBlock(newState.name).create(
            this.muya,
            newState,
        );
        pageBreak.parent.insertAfter(emptyParagraph, pageBreak);
        emptyParagraph.firstContentInDescendant()?.setCursor(0, 0, true);
    }

    private _removeAtomicBlock(preferNext: boolean, event: Event) {
        event.preventDefault();
        event.stopPropagation();
        const pageBreak = this.parent;
        if (!pageBreak?.parent)
            return;

        const targetSibling = preferNext
            ? pageBreak.next ?? pageBreak.prev
            : pageBreak.prev ?? pageBreak.next;

        if (!targetSibling) {
            this.text = '';
            this.convertToParagraph();
            return;
        }

        const isMovingToPrev = targetSibling === pageBreak.prev;
        const targetContent = isMovingToPrev
            ? targetSibling.lastContentInDescendant()
            : targetSibling.firstContentInDescendant();

        pageBreak.remove();

        if (targetContent) {
            const offset = isMovingToPrev ? targetContent.text.length : 0;
            targetContent.setCursor(offset, offset, true);
        }
    }

    override backspaceHandler(event: Event) {
        this._removeAtomicBlock(false, event);
    }

    override deleteHandler(event: KeyboardEvent) {
        this._removeAtomicBlock(true, event);
    }

    override arrowHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        const cursor = this.getCursor();
        if (!cursor || cursor.start.offset !== cursor.end.offset || event.shiftKey)
            return;

        const isRtl = this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const prevKey = isRtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft;
        const nextKey = isRtl ? EVENT_KEYS.ArrowLeft : EVENT_KEYS.ArrowRight;

        if (event.key === EVENT_KEYS.ArrowUp || event.key === prevKey) {
            event.preventDefault();
            event.stopPropagation();
            const previousContentBlock = this.previousContentInContext();
            if (previousContentBlock) {
                const offset = previousContentBlock.text.length;
                previousContentBlock.setCursor(offset, offset, true);
            }
            else if (cursor.start.offset !== 0) {
                this.setCursor(0, 0, true);
            }
            return;
        }

        if (event.key === EVENT_KEYS.ArrowDown || event.key === nextKey) {
            event.preventDefault();
            event.stopPropagation();
            let cursorBlock: Content | null = this.nextContentInContext() ?? null;
            if (!cursorBlock) {
                const newState = {
                    name: 'paragraph',
                    text: '',
                };
                const newNode = ScrollPage.loadBlock(newState.name).create(
                    this.muya,
                    newState,
                );
                this.muya.editor.history.cutoff();
                this.scrollPage?.append(newNode, 'user');
                cursorBlock = newNode.firstContentInDescendant();
            }
            if (cursorBlock) {
                const offset = adjustOffset(0, cursorBlock, event);
                cursorBlock.setCursor(offset, offset, true);
            }
        }
    }
}

export default PageBreakContent;
