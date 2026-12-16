import { describe, expect, it } from 'vitest'
import { isSameTocSnapshot } from '@/store/editor'
import listToTree from '@/util/listToTree'
import { deriveKeyedToc, type KeyedTocNode } from '@/util/tocKeys'
import { createTocRowModel } from '@/util/tocVirtualization'
import {
  computeEdgeAutoScrollVelocity,
  computeKeyboardMoveTarget,
  computeTocDropAction,
  findTocNodeKeyBySlug,
  flattenTocTree,
  isTocReorderDisabled,
  resolveBottomBlankDropTarget
} from '@/util/tocReorder'

const sampleTree: KeyedTocNode[] = [
  {
    key: 'alpha',
    label: 'Alpha',
    slug: 'slug-alpha',
    lvl: 1,
    blockIndex: 1,
    children: [
      {
        key: 'alpha-sub',
        label: 'Alpha Sub',
        slug: 'slug-alpha-sub',
        lvl: 2,
        blockIndex: 3,
        children: [
          {
            key: 'alpha-leaf',
            label: 'Alpha Leaf',
            slug: 'slug-alpha-leaf',
            lvl: 3,
            blockIndex: 4,
            children: []
          }
        ]
      }
    ]
  },
  {
    key: 'notes',
    label: 'Notes',
    slug: 'slug-notes-first',
    lvl: 2,
    blockIndex: 6,
    children: []
  },
  {
    key: 'notes-1',
    label: 'Notes',
    slug: 'slug-notes-second',
    lvl: 2,
    blockIndex: 8,
    children: []
  },
  {
    key: 'omega',
    label: 'Omega',
    slug: 'slug-omega',
    lvl: 1,
    blockIndex: 10,
    children: []
  }
]

describe('tocReorder helpers', () => {
  it('detects disabled states for read-only, source-code, and search filter', () => {
    expect(isTocReorderDisabled({ isReadOnly: false, isSourceCode: false, searchQuery: '' })).toBe(false)
    expect(isTocReorderDisabled({ isReadOnly: false, isSourceCode: false, searchQuery: '   ' })).toBe(false)
    expect(isTocReorderDisabled({ isReadOnly: true, isSourceCode: false, searchQuery: '' })).toBe(true)
    expect(isTocReorderDisabled({ isReadOnly: false, isSourceCode: true, searchQuery: '' })).toBe(true)
    expect(isTocReorderDisabled({ isReadOnly: false, isSourceCode: false, searchQuery: 'Notes' })).toBe(true)
  })

  it('flattens tree with exact subtree ranges and preserves blockIndex', () => {
    const flat = flattenTocTree(sampleTree)
    expect(flat.map((n) => [n.key, n.treeIndex, n.subtreeEndIndex, n.blockIndex])).toEqual([
      ['alpha', 0, 2, 1],
      ['alpha-sub', 1, 2, 3],
      ['alpha-leaf', 2, 2, 4],
      ['notes', 3, 3, 6],
      ['notes-1', 4, 4, 8],
      ['omega', 5, 5, 10]
    ])
    expect(findTocNodeKeyBySlug(sampleTree, 'slug-notes-second')).toBe('notes-1')
    expect(findTocNodeKeyBySlug(sampleTree, 'missing')).toBeNull()
  })

  it('rejects dropping onto self or descendants and detects adjacent no-op drops', () => {
    const flat = flattenTocTree(sampleTree)

    // Self or descendant -> invalid
    expect(computeTocDropAction(flat, 'alpha', 'alpha', 'before')).toEqual({
      valid: false,
      isNoOp: false
    })
    expect(computeTocDropAction(flat, 'alpha', 'alpha-sub', 'after')).toEqual({
      valid: false,
      isNoOp: false
    })
    expect(computeTocDropAction(flat, 'alpha', 'alpha-leaf', 'before')).toEqual({
      valid: false,
      isNoOp: false
    })

    // Adjacent no-op: alpha before notes, notes after alpha
    expect(computeTocDropAction(flat, 'alpha', 'notes', 'before')).toEqual({
      valid: true,
      isNoOp: true
    })
    expect(computeTocDropAction(flat, 'notes', 'alpha', 'after')).toEqual({
      valid: true,
      isNoOp: true
    })

    // Valid duplicate-title swap: first Notes after second Notes
    expect(computeTocDropAction(flat, 'notes', 'notes-1', 'after')).toEqual({
      valid: true,
      isNoOp: false,
      sourceBlockIndex: 6,
      targetBlockIndex: 8,
      position: 'after'
    })

    // Valid move: Omega before Alpha
    expect(computeTocDropAction(flat, 'omega', 'alpha', 'before')).toEqual({
      valid: true,
      isNoOp: false,
      sourceBlockIndex: 10,
      targetBlockIndex: 1,
      position: 'before'
    })
  })

  it('resolves bottom blank drop target to last visible node after', () => {
    const flat = flattenTocTree(sampleTree)
    expect(resolveBottomBlankDropTarget(flat)).toEqual({
      targetKey: 'omega',
      position: 'after'
    })
    expect(resolveBottomBlankDropTarget([])).toBeNull()
  })

  it('computes keyboard Alt+Up/Down move targets skipping subtrees', () => {
    const flat = flattenTocTree(sampleTree)

    // Notes (lvl 2) up -> skips Alpha Leaf (lvl 3) and lands before same-level Alpha Sub (blockIndex 3)
    expect(computeKeyboardMoveTarget(flat, 'notes', 'up')).toEqual({
      valid: true,
      isNoOp: false,
      sourceBlockIndex: 6,
      targetBlockIndex: 3,
      position: 'before'
    })

    // Alpha Sub (lvl 2) up -> lands before Alpha (blockIndex 1)
    expect(computeKeyboardMoveTarget(flat, 'alpha-sub', 'up')).toEqual({
      valid: true,
      isNoOp: false,
      sourceBlockIndex: 3,
      targetBlockIndex: 1,
      position: 'before'
    })

    // Alpha down -> skips its own subtree and lands after Notes (blockIndex 6)
    expect(computeKeyboardMoveTarget(flat, 'alpha', 'down')).toEqual({
      valid: true,
      isNoOp: false,
      sourceBlockIndex: 1,
      targetBlockIndex: 6,
      position: 'after'
    })

    // Alpha up at top -> null
    expect(computeKeyboardMoveTarget(flat, 'alpha', 'up')).toBeNull()
    // Omega down at bottom -> null
    expect(computeKeyboardMoveTarget(flat, 'omega', 'down')).toBeNull()
  })

  it('computes edge auto-scroll velocity within 36px top/bottom zones', () => {
    // Container top=100, bottom=500
    expect(computeEdgeAutoScrollVelocity(105, 100, 500)).toBeLessThan(0)
    expect(computeEdgeAutoScrollVelocity(495, 100, 500)).toBeGreaterThan(0)
    expect(computeEdgeAutoScrollVelocity(300, 100, 500)).toBe(0)
    expect(computeEdgeAutoScrollVelocity(136, 100, 500)).toBe(0)
    expect(computeEdgeAutoScrollVelocity(464, 100, 500)).toBe(0)
  })

  it('preserves blockIndex through listToTree -> deriveKeyedToc -> createTocRowModel for duplicate headings', () => {
    const rawToc = [
      { lvl: 2, content: 'Notes', slug: 's1', githubSlug: 'notes', blockIndex: 2 },
      { lvl: 2, content: 'Notes', slug: 's2', githubSlug: 'notes', blockIndex: 7 },
      { lvl: 2, content: '', slug: 's3', githubSlug: 'heading', blockIndex: 11 }
    ]
    const tree = listToTree(rawToc)
    const keyed = deriveKeyedToc(tree)
    expect(keyed.map((n) => ({ key: n.key, blockIndex: n.blockIndex, lvl: n.lvl }))).toEqual([
      { key: 'notes', blockIndex: 2, lvl: 2 },
      { key: 'notes-1', blockIndex: 7, lvl: 2 },
      { key: 'heading', blockIndex: 11, lvl: 2 }
    ])

    const rowModel = createTocRowModel(keyed, new Set())
    expect(rowModel.getRows(0, 3).map((r) => ({ key: r.key, blockIndex: r.blockIndex }))).toEqual([
      { key: 'notes', blockIndex: 2 },
      { key: 'notes-1', blockIndex: 7 },
      { key: 'heading', blockIndex: 11 }
    ])
  })

  it('invalidates TOC snapshot cache when blockIndex shifts after paragraph edits', () => {
    const before = [{ lvl: 1, content: 'Title', slug: 's1', githubSlug: 'title', blockIndex: 1 }]
    const same = [{ lvl: 1, content: 'Title', slug: 's1', githubSlug: 'title', blockIndex: 1 }]
    const shifted = [{ lvl: 1, content: 'Title', slug: 's1', githubSlug: 'title', blockIndex: 3 }]

    expect(isSameTocSnapshot(before, same)).toBe(true)
    expect(isSameTocSnapshot(before, shifted)).toBe(false)
  })
})
