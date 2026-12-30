export type PoolableBlockKind =
  | 'paragraph'
  | 'blank'
  | 'heading'
  | 'code'
  | 'blockquote'
  | 'list-item'
  | 'table'
  | 'thematic-break'
  | 'math-block'
  | 'frontmatter'
  | 'html-block'
  | 'footnote'

export interface DomTextLike {
  data: string
  readonly length: number
  replaceData(offset: number, count: number, data: string): void
}

export interface DomElementLike {
  readonly tagName: string
  textContent: string | null
  firstChild: DomTextLike | DomElementLike | null
  readonly childNodes: ArrayLike<DomTextLike | DomElementLike>
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  removeAttribute(name: string): void
  appendChild<T extends DomTextLike | DomElementLike>(child: T): T
  insertBefore<T extends DomTextLike | DomElementLike>(
    node: T,
    child: DomTextLike | DomElementLike | null
  ): T
  removeChild<T extends DomTextLike | DomElementLike>(child: T): T
  focus?(): void
}

export interface DomFactoryLike {
  createElement(tag: string): DomElementLike
  createElementNS?(namespaceURI: string, tagName: string): DomElementLike
  createTextNode(text: string): DomTextLike
}

export interface DomBlockSlot {
  readonly kind: PoolableBlockKind
  readonly rootEl: DomElementLike
  readonly textNodes: DomTextLike[]
  readonly spanPool: DomElementLike[]
  boundBlockId: number
}

export interface ViewportDomPool {
  acquire(kind: PoolableBlockKind, blockId: number, blockIndex: number): DomBlockSlot
  release(slot: DomBlockSlot): void
  releaseAll(): void
  stats(): { active: number; pooled: number; createdTotal: number; reusedTotal: number }
}

function tagForKind(kind: PoolableBlockKind): string {
  switch (kind) {
    case 'heading':
      return 'h1'
    case 'code':
      return 'pre'
    case 'blockquote':
      return 'blockquote'
    case 'list-item':
      return 'li'
    case 'table':
      return 'table'
    case 'thematic-break':
      return 'div'
    case 'frontmatter':
      return 'div'
    case 'math-block':
      return 'figure'
    case 'html-block':
    case 'footnote':
      return 'figure'
    default:
      return 'p'
  }
}

const TRANSIENT_DIAGRAM_CLASSES = new Set([
  'mu-diagram-block',
  'mu-diagram-editing',
  'mu-diagram-preview-only',
  'mu-diagram-error-state'
])

function resetPooledSlot(slot: DomBlockSlot): void {
  slot.boundBlockId = -1
  slot.spanPool.length = 0
  slot.rootEl.removeAttribute('style')
  slot.rootEl.removeAttribute('hidden')
  if (slot.rootEl.getAttribute('data-diagram-pending') !== null) {
    slot.rootEl.removeAttribute('data-diagram-pending')
  }
  const rawClass = slot.rootEl.getAttribute('class')
  if (rawClass && rawClass.includes('mu-diagram-')) {
    const tokens = rawClass.split(/\s+/).filter((token) => token && !TRANSIENT_DIAGRAM_CLASSES.has(token))
    if (tokens.length === 0) {
      slot.rootEl.removeAttribute('class')
    } else if (tokens.length !== rawClass.split(/\s+/).filter(Boolean).length) {
      slot.rootEl.setAttribute('class', tokens.join(' '))
    }
  }
}

export function createViewportDomPool(factory: DomFactoryLike): ViewportDomPool {
  const buckets = new Map<PoolableBlockKind, DomBlockSlot[]>()
  const activeSet = new Set<DomBlockSlot>()
  let createdTotal = 0
  let reusedTotal = 0

  const getBucket = (kind: PoolableBlockKind): DomBlockSlot[] => {
    let bucket = buckets.get(kind)
    if (!bucket) {
      bucket = []
      buckets.set(kind, bucket)
    }
    return bucket
  }

  return {
    acquire(kind: PoolableBlockKind, blockId: number, blockIndex: number): DomBlockSlot {
      const bucket = getBucket(kind)
      let slot = bucket.pop()
      if (slot) {
        reusedTotal++
      } else {
        const rootEl = factory.createElement(tagForKind(kind))
        slot = {
          kind,
          rootEl,
          textNodes: [],
          spanPool: [],
          boundBlockId: -1
        }
        createdTotal++
      }
      slot.boundBlockId = blockId
      slot.rootEl.setAttribute('data-block-id', String(blockId))
      slot.rootEl.setAttribute('data-block-index', String(blockIndex))
      slot.rootEl.setAttribute('data-block-kind', kind)
      activeSet.add(slot)
      return slot
    },

    release(slot: DomBlockSlot): void {
      if (!activeSet.delete(slot)) return
      resetPooledSlot(slot)
      getBucket(slot.kind).push(slot)
    },

    releaseAll(): void {
      for (const slot of activeSet) {
        resetPooledSlot(slot)
        getBucket(slot.kind).push(slot)
      }
      activeSet.clear()
    },

    stats() {
      let pooled = 0
      for (const bucket of buckets.values()) {
        pooled += bucket.length
      }
      return {
        active: activeSet.size,
        pooled,
        createdTotal,
        reusedTotal
      }
    }
  }
}
