import type { Muya } from '../../muya';
import type { Nullable } from '../../types';
import type { IAttributes, IDatasets } from '../../utils/types';
import type { IConstructor } from '../types';
import type Content from './content';
import type { ILinkedNode } from './linkedList/linkedNode';
import type Parent from './parent';
import { BLOCK_DOM_PROPERTY } from '../../config';
import { createDomNode } from '../../utils/dom';

let blockDomCreationDeferralDepth = 0;

export function withDeferredBlockDomCreation<T>(callback: () => T): T {
    blockDomCreationDeferralDepth += 1;
    try {
        return callback();
    }
    finally {
        blockDomCreationDeferralDepth -= 1;
    }
}

function isBlockDomCreationDeferred(): boolean {
    return blockDomCreationDeferralDepth > 0;
}

class TreeNode implements ILinkedNode {
    prev: Nullable<TreeNode> = null;

    next: Nullable<TreeNode> = null;

    parent: Nullable<Parent> = null;

    domNode: Nullable<HTMLElement> = null;

    tagName: string = '';

    classList: string[] = [];

    attributes: IAttributes = {};

    datasets: IDatasets = {};

    private _disposables: Array<() => void> = [];
    private _resourcesDisposed = false;

    static blockName = 'tree.node';

    protected get static(): IConstructor<TreeNode> {
        // `this.constructor` is `Function` in lib.d.ts; subclasses' generated
        // constructors carry the static `blockName` etc., but TS can't see
        // through `Function` to the subclass shape.
        // eslint-disable-next-line no-restricted-syntax
        return this.constructor as unknown as IConstructor<TreeNode>;
    }

    // Subclasses that maintain a derived child index can invalidate it in the
    // same synchronous turn as the logical child-list mutation.
    protected childStructureDidMutate(): void {}

    get blockName() {
        return this.static.blockName;
    }

    get jsonState() {
        return this.muya.editor.jsonState;
    }

    get scrollPage() {
        return this.muya.editor.scrollPage;
    }

    get isScrollPage() {
        return this.blockName === 'scrollpage';
    }

    get isOutMostBlock(): boolean {
        return this.parent ? this.parent.isScrollPage : false;
    }

    get outMostBlock(): Nullable<Parent> {
        // `this.isContent()` returns false only when `this` is a Parent
        // subclass — but the base-class type signature is `TreeNode`. The
        // `this as Parent` widening can't be expressed without a cast.

        let node = this.isContent()
            ? this.parent
            // eslint-disable-next-line no-restricted-syntax
            : this as unknown as Parent;

        while (node) {
            if (node.isOutMostBlock)
                return node;

            node = node.parent;
        }

        return null;
    }

    constructor(public muya: Muya) {}

    /** Register a node-owned resource for both local removal and editor teardown. */
    protected registerDisposable(dispose: () => void): void {
        if (this._resourcesDisposed) {
            dispose();
            return;
        }

        this._disposables.push(dispose);
    }

    /** Release resources owned directly by this node. */
    dispose(): void {
        if (this._resourcesDisposed)
            return;

        this._resourcesDisposed = true;
        const disposables = this._disposables.splice(0);
        disposables.forEach(dispose => dispose());
    }

    /**
     * check this is a Content block?
     * @param this
     * @returns boolean
     */
    isContent(this: TreeNode): this is Content {
        return 'text' in this;
    }

    /**
     * check this is a Parent block?
     * @param this
     * @returns boolean
     */
    isParent(this: TreeNode): this is Parent {
        return 'children' in this;
    }

    /**
     * create domNode
     */
    createDomNode() {
        if (isBlockDomCreationDeferred())
            return;

        const { tagName, classList, attributes, datasets } = this;

        const domNode = createDomNode(tagName, {
            classList,
            attributes,
            datasets,
        });

        // Concrete subclasses are always Parent | Content, but the static
        // signature here is TreeNode (Format extends Content via a separate
        // file). Mark the DOM property with the runtime subtype.
        // eslint-disable-next-line no-restricted-syntax
        domNode[BLOCK_DOM_PROPERTY] = this as unknown as Parent | Content;

        this.domNode = domNode;
    }

    materializeDomTree(): Nullable<HTMLElement> {
        if (!this.domNode)
            this.createDomNode();
        return this.domNode;
    }

    dematerializeDomTree(): void {
        this.domNode?.remove();
        this.domNode = null;
    }

    // Get previous content block in block tree.
    previousContentInContext(): Nullable<Content> {
        if (this.isScrollPage || !this.parent)
            return null;

        const { parent } = this;

        // Walk previous siblings, skipping empty containers (e.g. a list item
        // whose only paragraph was removed) that hold no content descendant,
        // and skipping frontmatter when `hideFrontmatter` keeps it hidden.
        const hideFrontmatter = Boolean(this.muya?.options?.hideFrontmatter);
        let sibling = parent.prev;
        while (sibling) {
            if (hideFrontmatter && sibling.blockName === 'frontmatter') {
                sibling = sibling.prev;
                continue;
            }
            if (sibling.isParent()) {
                const content = sibling.lastContentInDescendant();
                if (content)
                    return content;
            }
            else {
                return sibling; // language input
            }
            sibling = sibling.prev;
        }

        return parent.previousContentInContext();
    }

    // Get next content block in block tree.
    nextContentInContext(): Nullable<Content> {
        if (this.isScrollPage || !this.parent)
            return null;

        const { parent } = this;

        if (this.blockName === 'language-input')
            return parent.lastContentInDescendant();

        // Walk next siblings, skipping empty containers with no content
        // descendant so the caret can cross them instead of getting stuck (#4644).
        let sibling = parent.next;
        while (sibling) {
            if (sibling.isParent()) {
                const content = sibling.firstContentInDescendant();
                if (content)
                    return content;
            }
            else {
                return sibling; // language input
            }
            sibling = sibling.next;
        }

        return parent.nextContentInContext();
    }

    /**
     * Weather `this` is the only child of its parent.
     */
    isOnlyChild() {
        return this.isFirstChild() && this.isLastChild();
    }

    /**
     * Weather `this` is the first child of its parent.
     */
    isFirstChild() {
        return this.prev === null;
    }

    /**
     * Weather `this` is the last child of its parent.
     */
    isLastChild() {
        return this.next === null;
    }

    /**
     * Weather `this` is descendant of `block`
     * @param {*} block
     */
    isInBlock(block: Parent) {
        let parent = this.parent;
        while (parent) {
            if (parent === block)
                return true;

            parent = parent.parent;
        }

        return false;
    }

    /**
     * Find the closest block which blockName is `blockName`. return `null` if not found.
     * @param {string} blockName
     */
    closestBlock(blockName: string): Nullable<TreeNode> {
        if (this.blockName === blockName)
            return this;

        let parent = this.parent;

        while (parent) {
            if (parent.blockName === blockName)
                return parent;

            parent = parent.parent;
        }

        return null;
    }

    farthestBlock(blockName: string): Nullable<TreeNode> {
        const results: TreeNode[] = [];
        if (this.blockName === blockName)
            results.push(this);

        let parent = this.parent;

        while (parent) {
            if (parent.blockName === blockName)
                results.push(parent);

            parent = parent.parent;
        }
        const popItem = results.pop();

        return popItem || null;
    }

    insertInto(parent: Parent, refBlock: Nullable<Parent> = null) {
        if (this.parent === parent && this.next === refBlock)
            return;

        if (this.parent)
            this.parent.removeChild(this, 'move');

        // `parent.insertBefore` takes a Parent (the tree's internal linked
        // list operates on Parent), but TreeNode.insertInto is also called
        // from Content subclasses which extend TreeNode, not Parent.
        // eslint-disable-next-line no-restricted-syntax
        parent.insertBefore(this as unknown as Parent, refBlock);
    }

    /**
     * Remove the current block in the block tree.
     */
    remove(source = 'user') {
        if (source !== 'move')
            this.dispose();

        if (!this.parent)
            return;

        // Removing a block can detach the DOM nodes that back the native
        // selection. WebKit may keep that selection object with zero ranges;
        // the next mouseup then calls Selection.extend() and throws
        // InvalidStateError. Clear only selections whose endpoint is inside
        // this block, leaving unrelated editor selections untouched.
        const domNode = this.domNode;
        const selection = domNode?.ownerDocument.getSelection();
        if (
            domNode
            && selection?.rangeCount
            && ((selection.anchorNode && domNode.contains(selection.anchorNode))
                || (selection.focusNode && domNode.contains(selection.focusNode)))
        ) {
            selection.removeAllRanges();
        }

        const parent = this.parent;
        parent.children.remove(this);
        parent.childStructureDidMutate?.();
        this.parent = null;
        domNode?.remove();

        return this;
    }
}

export default TreeNode;
