import type { TState } from '../../state/types';
import type { Nullable } from '../../types';
import type { TBlockPath } from '../types';
import { LinkedList } from '../../block/base/linkedList/linkedList';
import TreeNode from '../../block/base/treeNode';
import { CLASS_NAMES } from '../../config';
import { operateClassName } from '../../utils/dom';
import logger from '../../utils/logger';

const debug = logger('parent:');

class Parent extends TreeNode {
    // Used to store icon, checkbox(span) etc. these blocks are not in children properties in json state.
    attachments: LinkedList<Parent> = new LinkedList();

    children: LinkedList<TreeNode> = new LinkedList();

    override prev: Nullable<Parent> = null;

    override next: Nullable<Parent> = null;

    private _active: boolean = false;
    private _childrenDisposed = false;

    /**
     * Optional DOM anchor for children appended without an explicit sibling.
     * The progressive ScrollPage uses this to keep live inserts ahead of its
     * temporary tail placeholder; ordinary parents have no anchor.
     */
    protected get domInsertionAnchor(): Nullable<Node> {
        return null;
    }

    /**
     * Mount a logical child into this parent's current DOM representation.
     * Most blocks map logical and DOM parentage 1:1. ScrollPage overrides this
     * hook while segment virtualization is active because top-level blocks live
     * inside presentation-only segment wrappers even though their logical parent
     * remains the ScrollPage.
     */
    protected insertChildDomBefore(newNode: Parent, refNode: Nullable<Parent>): void {
        const parentDom = this.domNode;
        const childDom = newNode.domNode;
        if (!parentDom || !childDom)
            return;
        const domRef = refNode?.domNode ?? this.domInsertionAnchor;
        parentDom.insertBefore(childDom, domRef ?? null);
    }

    get active() {
        return this._active;
    }

    set active(value) {
        if (
            value
            && this.muya?.options?.readOnly
            && (this.blockName === 'diagram'
                || this.blockName === 'math-block'
                || this.blockName === 'html-block'
                || this.blockName === 'page-break')
        ) {
            this.muya.eventCenter.emit('readonly-blocked', {
                source: 'parent-active',
                blockName: this.blockName,
            });
            return;
        }

        this._active = value;

        if (this.domNode == null) {
            debug.error('domNode is null.');

            return;
        }

        if (value)
            operateClassName(this.domNode, 'add', CLASS_NAMES.MU_ACTIVE);
        else
            operateClassName(this.domNode, 'remove', CLASS_NAMES.MU_ACTIVE);
    }

    get firstChild() {
        return this.children.head;
    }

    get lastChild() {
        return this.children.tail;
    }

    protected get isContainerBlock() {
        // `task-list-item` is intentionally omitted: it shares the
        // `task-list` prefix and would be matched by the alternative above.
        return /block-quote|order-list|bullet-list|task-list|list-item/.test(
            this.blockName,
        );
    }

    get path(): TBlockPath {
    // You should never call get path on Parent.
        debug.error('You should never call get path on Parent.');
        return [];
    }

    override dispose(): void {
        if (this._childrenDisposed)
            return;

        this._childrenDisposed = true;
        this.attachments.forEach(node => node.dispose());
        this.children.forEach(node => node.dispose());
        super.dispose();
    }

    override materializeDomTree(): Nullable<HTMLElement> {
        const domNode = super.materializeDomTree();
        if (!domNode)
            return null;

        this.attachments.forEach((node) => {
            const attachmentDom = node.materializeDomTree();
            if (attachmentDom && attachmentDom.parentNode !== domNode)
                domNode.appendChild(attachmentDom);
        });
        this.children.forEach((node) => {
            const childDom = node.materializeDomTree();
            if (childDom && childDom.parentNode !== domNode)
                domNode.appendChild(childDom);
        });
        return domNode;
    }

    override dematerializeDomTree(): void {
        this.attachments.forEach(node => node.dematerializeDomTree());
        this.children.forEach(node => node.dematerializeDomTree());
        super.dematerializeDomTree();
    }

    private _getJsonPath() {
        const { path } = this;
        if (this.isContainerBlock)
            path.pop();

        return path;
    }

    getState(): TState {
    // You should never call get state on Parent.
        debug.error('You should never call get state on Parent.');
        return {} as TState;
    }

    /**
     * Clone itself.
     */
    clone() {
        const state = this.getState();
        const { muya } = this;

        return this.static.create(muya, state);
    }

    /**
     * Return the length of children.
     */
    length() {
        return this.children.length;
    }

    offset(node: TreeNode) {
        return this.children.offset(node);
    }

    find(offset: number) {
        return this.children.find(offset);
    }

    /**
     * Append node in linkedList, mounted it into the DOM tree, dispatch operation if necessary.
     * @param  {...any} args
     */
    append(...childrenAndSource: [...Parent[], string]): void;
    append(...children: Parent[]): void;
    append(...args: unknown[]) {
        const source
            = typeof args[args.length - 1] === 'string'
                ? args.pop()
                : 'api';

        (args as Parent[]).forEach((node) => {
            node.parent = this;
            const { domNode } = node;
            const anchor = this.domInsertionAnchor;
            if (this.domNode && domNode) {
                if (anchor)
                    this.domNode.insertBefore(domNode, anchor);
                else
                    this.domNode.appendChild(domNode);
            }
        });

        this.children.append(...(args as Parent[]));
        if (args.length > 0)
            this.childStructureDidMutate();

        // push operations
        if (source === 'user') {
            (args as Parent[]).forEach((node) => {
                const path = node._getJsonPath();
                const state = node.getState();
                this.jsonState.insertOperation(path, state);
            });
        }
    }

    /**
     * This method will only be used when initialization.
     * @param  {...any} nodes attachment blocks
     */
    protected appendAttachment(...nodes: Parent[]) {
        nodes.forEach((node) => {
            node.parent = this;
            const { domNode } = node;
            if (this.domNode && domNode)
                this.domNode.appendChild(domNode);
        });

        this.attachments.append(...nodes);
    }

    forEachAt(
        index: number,
        length: number = this.length(),
        callback: (cur: TreeNode, i: number) => void,
    ) {
        return this.children.forEachAt(index, length, callback);
    }

    forEach(callback: (cur: TreeNode, i: number) => void) {
        return this.children.forEach(callback);
    }

    map<M>(callback: (cur: TreeNode, i: number) => M): M[] {
        return this.children.map(callback);
    }

    reduce<M>(
        callback: (memo: M, cur: TreeNode, i: number) => M,
        initialValue: M,
    ): M {
        return this.children.reduce<M>(callback, initialValue);
    }

    /**
     * Use the `block` to replace the current block(this)
     * @param {TreeNode} block
     */
    replaceWith(block: Parent, source = 'user') {
        if (!this.parent) {
            debug.warn('Call replaceWith need has a parent block');

            return;
        }

        this.parent.insertBefore(block, this, source);
        block.parent = this.parent;
        this.remove(source);

        return block;
    }

    insertBefore(
        newNode: Parent,
        refNode: Nullable<Parent> = null,
        source = 'user',
    ) {
        newNode.parent = this;
        this.children.insertBefore(newNode, refNode);
        this.childStructureDidMutate();
        this.insertChildDomBefore(newNode, refNode);

        if (source === 'user') {
            // dispatch json1 operation
            const path = newNode._getJsonPath();
            const state = newNode.getState();
            this.jsonState.insertOperation(path, state);
        }

        return newNode;
    }

    insertAfter(newNode: Parent, refNode: Nullable<Parent> = null, source = 'user') {
        this.insertBefore(newNode, refNode ? refNode.next : null, source);

        return newNode;
    }

    override remove(source = 'user') {
        // A move is still a user-visible tree mutation; it only suppresses
        // resource disposal while the existing node is detached temporarily.
        if (source === 'user' || source === 'move') {
            // dispatch json1 operation
            const path = this._getJsonPath();
            this.jsonState.removeOperation(path);
        }

        super.remove(source);

        return this;
    }

    protected empty() {
        this.forEach((child) => {
            this.removeChild(child, 'api');
        });
    }

    removeChild(node: TreeNode, source = 'user') {
        if (!this.children.contains(node)) {
            debug.warn(
                'Can not removeChild(node), because node is not child of this block',
            );
        }

        if (node.isParent() || node.isContent())
            node.remove(source);

        return node;
    }

    /**
     * find the first content block, paragraph.content etc.
     */
    firstContentInDescendant() {
        let likeContentBlock: Nullable<TreeNode> = this.children.head;

        while (likeContentBlock && likeContentBlock.isParent())
            likeContentBlock = likeContentBlock.children.head;

        return likeContentBlock?.isContent()
            ? likeContentBlock
            : null;
    }

    /**
     * find the last content block in container block.
     */
    lastContentInDescendant() {
        let likeContentBlock: Nullable<TreeNode> = this.children.tail;

        while (likeContentBlock && likeContentBlock.isParent())
            likeContentBlock = likeContentBlock.children.tail;

        return likeContentBlock?.isContent()
            ? likeContentBlock
            : null;
    }

    breadthFirstTraverse(this: Parent, callback: (node: TreeNode) => void) {
        const queue: TreeNode[] = [this];
        let nextIndex = 0;

        while (nextIndex < queue.length) {
            const node = queue[nextIndex++];
            if (!node) {
                continue;
            }

            callback(node);

            if (node.isParent())
                node.children.forEach(child => queue.push(child));
        }
    }

    depthFirstTraverse(this: Parent, callback: (node: TreeNode) => void) {
        const stack: TreeNode[] = [this];

        while (stack.length) {
            const node = stack.pop();
            if (!node) {
                continue;
            }

            callback(node);

            if (node.isParent()) {
                const children: TreeNode[] = [];
                node.children.forEach(child => children.push(child));
                for (let i = children.length - 1; i >= 0; i--) {
                    const child = children[i];
                    if (child) {
                        stack.push(child);
                    }
                }
            }
        }
    }
}

export default Parent;
