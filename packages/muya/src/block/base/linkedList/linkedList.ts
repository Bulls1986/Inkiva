import type { Nullable } from '../../../types';
import type { ILinkedNode } from './linkedNode';

const LINKED_LIST_OWNER = Symbol('linkedListOwner');

type OwnedLinkedNode<T extends ILinkedNode> = T & {
    [LINKED_LIST_OWNER]?: LinkedList<T> | Set<LinkedList<T>>;
};

export class LinkedList<T extends ILinkedNode> {
    head: Nullable<T> = null;

    tail: Nullable<T> = null;

    length: number = 0;

    private _registerOwner(node: T): void {
        const owned = node as OwnedLinkedNode<T>;
        const owner = owned[LINKED_LIST_OWNER];
        if (owner === undefined) {
            owned[LINKED_LIST_OWNER] = this;
        }
        else if (owner !== this) {
            if (owner instanceof Set)
                owner.add(this);
            else
                owned[LINKED_LIST_OWNER] = new Set([owner, this]);
        }
    }

    private _unregisterOwner(node: T): void {
        const owned = node as OwnedLinkedNode<T>;
        const owner = owned[LINKED_LIST_OWNER];
        if (owner === this) {
            delete owned[LINKED_LIST_OWNER];
        }
        else if (owner instanceof Set) {
            owner.delete(this);
            if (owner.size === 1)
                owned[LINKED_LIST_OWNER] = owner.values().next().value;
            else if (owner.size === 0)
                delete owned[LINKED_LIST_OWNER];
        }
    }

    * iterator(curNode = this.head, length = this.length) {
        let count = 0;

        while (count < length && curNode) {
            yield curNode;
            count++;
            curNode = curNode.next as T;
        }
    }

    append(...nodes: T[]) {
        for (const node of nodes)
            this.insertBefore(node);
    }

    contains(node: T) {
        if (!node)
            return false;
        const owner = (node as OwnedLinkedNode<T>)[LINKED_LIST_OWNER];
        if (owner === undefined)
            return false;
        if (owner === this)
            return true;
        return owner instanceof Set && owner.has(this);
    }

    insertBefore(node: T, refNode: T | null = null) {
        if (!node)
            return;
        node.next = refNode;
        if (refNode !== null) {
            node.prev = refNode.prev;
            if (refNode.prev != null)
                refNode.prev.next = node;

            refNode.prev = node;
            if (this.head === refNode)
                this.head = node;
        }
        else if (this.tail != null) {
            this.tail.next = node;
            node.prev = this.tail;
            this.tail = node;
        }
        else {
            node.prev = null;
            this.head = this.tail = node;
        }
        this._registerOwner(node);
        this.length += 1;
    }

    offset(node: T) {
        if (!this.contains(node))
            return -1;
        let curNode = this.head;
        let index = 0;
        while (index < this.length && curNode) {
            if (curNode === node)
                return index;
            curNode = curNode.next as T;
            index += 1;
        }
        return -1;
    }

    remove(node: T) {
    // If linkedList does not contain this node, just return
        if (!this.contains(node))
            return;
        if (node.prev)
            node.prev.next = node.next;

        if (node.next)
            node.next.prev = node.prev;

        if (this.head === node)
            this.head = node.next as T;

        if (this.tail === node)
            this.tail = node.prev as T;

        this._unregisterOwner(node);
        this.length -= 1;
    }

    clear() {
        let curNode = this.head;
        let count = 0;
        while (count < this.length && curNode) {
            const next = curNode.next as T;
            this._unregisterOwner(curNode);
            curNode = next;
            count += 1;
        }
        this.head = null;
        this.tail = null;
        this.length = 0;
    }

    find(index: number) {
        if (index < 0 || index >= this.length)
            return null;

        if (index <= (this.length >> 1)) {
            let curNode = this.head;
            for (let i = 0; i < index && curNode; i += 1)
                curNode = curNode.next as T;
            return curNode;
        }

        let curNode = this.tail;
        for (let i = this.length - 1; i > index && curNode; i -= 1)
            curNode = curNode.prev as T;
        return curNode;
    }

    forEach(callback: (cur: T, i: number) => void) {
        return [
            ...this.iterator(),
        ].forEach(callback);
    }

    forEachAt(
        index: number,
        length: number = this.length,
        callback: (cur: T, i: number) => void,
    ) {
        const curNode = this.find(index);

        return [
            ...this.iterator(curNode, length),
        ].forEach((node, i) => {
            callback(node, i + index);
        });
    }

    map<M>(callback: (cur: T, i: number) => M): M[] {
        const nodes = [
            ...this.iterator(),
        ];
        const result: M[] = [];
        for (let i = 0; i < nodes.length; i += 1)
            result.push(callback(nodes[i], i));
        return result;
    }

    reduce<M>(callback: (memo: M, cur: T, i: number) => M, memo: M): M {
        return [
            ...this.iterator(),
        ].reduce(callback, memo);
    }
}
