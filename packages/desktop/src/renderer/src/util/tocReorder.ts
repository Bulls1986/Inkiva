import type { KeyedTocNode } from './tocKeys'

export type TocDropPosition = 'before' | 'after'

export interface FlatTocNode {
  key: string
  label: unknown
  slug: unknown
  lvl: number | null
  blockIndex?: number
  depth: number
  treeIndex: number
  subtreeEndIndex: number
  hasChildren: boolean
}

export interface TocDropAction {
  valid: boolean
  isNoOp: boolean
  sourceBlockIndex?: number
  targetBlockIndex?: number
  position?: TocDropPosition
}

export interface TocKeyboardMoveAction {
  valid: true
  isNoOp: false
  sourceBlockIndex: number
  targetBlockIndex: number
  position: TocDropPosition
}

export const TOC_DRAG_THRESHOLD_PX = 5
export const TOC_EDGE_SCROLL_ZONE_PX = 36
export const TOC_EDGE_SCROLL_MAX_STEP_PX = 14

export function isTocReorderDisabled(options: {
  isReadOnly?: boolean
  isSourceCode?: boolean
  searchQuery?: string
}): boolean {
  if (options.isReadOnly || options.isSourceCode) return true
  return typeof options.searchQuery === 'string' && options.searchQuery.trim().length > 0
}

export function flattenTocTree(nodes: readonly KeyedTocNode[]): FlatTocNode[] {
  const result: FlatTocNode[] = []

  const visit = (items: readonly KeyedTocNode[], depth: number): void => {
    for (const node of items) {
      const treeIndex = result.length
      const entry: FlatTocNode = {
        key: node.key,
        label: node.label,
        slug: node.slug,
        lvl: typeof node.lvl === 'number' ? node.lvl : null,
        ...(typeof node.blockIndex === 'number' ? { blockIndex: node.blockIndex } : {}),
        depth,
        treeIndex,
        subtreeEndIndex: treeIndex,
        hasChildren: node.children.length > 0
      }
      result.push(entry)
      if (node.children.length > 0) {
        visit(node.children, depth + 1)
      }
      entry.subtreeEndIndex = result.length - 1
    }
  }

  visit(nodes, 0)
  return result
}

export function findTocNodeKeyBySlug(nodes: readonly KeyedTocNode[], slug: unknown): string | null {
  if (typeof slug !== 'string' || !slug) return null
  for (const node of nodes) {
    if (node.slug === slug) return node.key
    if (node.children.length > 0) {
      const nested = findTocNodeKeyBySlug(node.children, slug)
      if (nested) return nested
    }
  }
  return null
}

const isValidBlockIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

export function computeTocDropAction(
  flatNodes: readonly FlatTocNode[],
  sourceKey: string | null,
  targetKey: string | null,
  position: TocDropPosition | null
): TocDropAction {
  if (!sourceKey || !targetKey || !position) {
    return { valid: false, isNoOp: false }
  }
  const source = flatNodes.find((node) => node.key === sourceKey)
  const target = flatNodes.find((node) => node.key === targetKey)
  if (!source || !target) {
    return { valid: false, isNoOp: false }
  }
  if (!isValidBlockIndex(source.blockIndex) || !isValidBlockIndex(target.blockIndex)) {
    return { valid: false, isNoOp: false }
  }

  // Reject dropping onto self or any descendant inside the source subtree.
  if (target.treeIndex >= source.treeIndex && target.treeIndex <= source.subtreeEndIndex) {
    return { valid: false, isNoOp: false }
  }

  const isNoOp =
    (position === 'before' && source.subtreeEndIndex + 1 === target.treeIndex) ||
    (position === 'after' && target.subtreeEndIndex + 1 === source.treeIndex)

  if (isNoOp) {
    return { valid: true, isNoOp: true }
  }

  return {
    valid: true,
    isNoOp: false,
    sourceBlockIndex: source.blockIndex,
    targetBlockIndex: target.blockIndex,
    position
  }
}

export function resolveBottomBlankDropTarget(
  visibleFlatNodes: readonly { key: string }[]
): { targetKey: string; position: TocDropPosition } | null {
  const last = visibleFlatNodes[visibleFlatNodes.length - 1]
  if (!last) return null
  return { targetKey: last.key, position: 'after' }
}

export function computeKeyboardMoveTarget(
  flatNodes: readonly FlatTocNode[],
  sourceKey: string | null,
  direction: 'up' | 'down'
): TocKeyboardMoveAction | null {
  if (!sourceKey) return null
  const source = flatNodes.find((node) => node.key === sourceKey)
  if (!source) return null

  let targetNode: FlatTocNode | undefined
  let position: TocDropPosition

  if (direction === 'up') {
    if (source.treeIndex === 0) return null
    const prevIndex = source.treeIndex - 1
    let targetIndex = prevIndex
    const sourceLevel = source.lvl
    const prevLevel = flatNodes[prevIndex]?.lvl
    if (
      typeof sourceLevel === 'number' &&
      typeof prevLevel === 'number' &&
      prevLevel > sourceLevel
    ) {
      for (let i = prevIndex; i >= 0; i -= 1) {
        const candidateLevel = flatNodes[i]?.lvl
        if (typeof candidateLevel === 'number' && candidateLevel <= sourceLevel) {
          targetIndex = i
          break
        }
      }
    }
    targetNode = flatNodes[targetIndex]
    position = 'before'
  } else {
    const nextIndex = source.subtreeEndIndex + 1
    if (nextIndex >= flatNodes.length) return null
    targetNode = flatNodes[nextIndex]
    position = 'after'
  }

  if (!targetNode) return null
  const action = computeTocDropAction(flatNodes, source.key, targetNode.key, position)
  if (
    !action.valid ||
    action.isNoOp ||
    typeof action.sourceBlockIndex !== 'number' ||
    typeof action.targetBlockIndex !== 'number' ||
    !action.position
  ) {
    return null
  }
  return {
    valid: true,
    isNoOp: false,
    sourceBlockIndex: action.sourceBlockIndex,
    targetBlockIndex: action.targetBlockIndex,
    position: action.position
  }
}

export function computeEdgeAutoScrollVelocity(
  pointerY: number,
  containerTop: number,
  containerBottom: number,
  zonePx = TOC_EDGE_SCROLL_ZONE_PX,
  maxStepPx = TOC_EDGE_SCROLL_MAX_STEP_PX
): number {
  if (zonePx <= 0 || containerBottom <= containerTop) return 0
  const distFromTop = pointerY - containerTop
  if (distFromTop >= 0 && distFromTop < zonePx) {
    const ratio = (zonePx - distFromTop) / zonePx
    return -Math.max(1, Math.round(ratio * maxStepPx))
  }
  const distFromBottom = containerBottom - pointerY
  if (distFromBottom >= 0 && distFromBottom < zonePx) {
    const ratio = (zonePx - distFromBottom) / zonePx
    return Math.max(1, Math.round(ratio * maxStepPx))
  }
  return 0
}
