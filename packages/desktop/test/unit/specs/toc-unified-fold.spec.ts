import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { KeyedTocNode } from '@/util/tocKeys'
import {
  buildTocDescendantCounts,
  computeTocToolbarFoldState,
  computeUnifiedExpandedKeys,
  formatTocFoldedPill,
  isTocNodeCollapsible
} from '@/util/tocOutline'

const readDesktop = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../../../', relPath), 'utf8')

const sampleTree: KeyedTocNode[] = [
  {
    key: 'sec-1',
    label: '1. Architecture',
    slug: 'slug-1',
    children: [
      {
        key: 'sec-1-1',
        label: '1.1 Pipeline',
        slug: 'slug-1-1',
        children: [
          { key: 'sec-1-1-1', label: '1.1.1 State Machine', slug: 'slug-1-1-1', children: [] },
          { key: 'sec-1-1-2', label: '1.1.2 Virtualization', slug: 'slug-1-1-2', children: [] }
        ]
      },
      {
        key: 'sec-1-2',
        label: '1.2 Leaf With Body',
        slug: 'slug-1-2',
        children: []
      }
    ]
  },
  {
    key: 'sec-2',
    label: '2. Empty Heading',
    slug: 'slug-2',
    children: []
  }
]

describe('Unified WYSIWYG TOC & editor fold', () => {
  it('counts nested descendants in O(n) and formats +N / ··· folded pills', () => {
    const counts = buildTocDescendantCounts(sampleTree)
    expect(counts.get('sec-1')).toBe(4)
    expect(counts.get('sec-1-1')).toBe(2)
    expect(counts.get('sec-1-1-1')).toBe(0)
    expect(counts.get('sec-1-2')).toBe(0)
    expect(counts.get('sec-2')).toBe(0)

    expect(formatTocFoldedPill(4)).toBe('+4')
    expect(formatTocFoldedPill(0)).toBe('···')
  })

  it('derives expandedKeys solely from headingCollapseBySlug in WYSIWYG mode and reveals search matches without mutating state', () => {
    const headingCollapseBySlug = {
      'sec-1': { collapsed: true, collapsible: true },
      'sec-1-1': { collapsed: false, collapsible: true },
      'sec-1-1-1': { collapsed: false, collapsible: true },
      'sec-1-1-2': { collapsed: false, collapsible: false },
      'sec-1-2': { collapsed: false, collapsible: true },
      'sec-2': { collapsed: false, collapsible: false }
    }

    // Top-level heading collapsed -> neither sec-1 nor sec-1-1 expanded in outline
    expect(
      computeUnifiedExpandedKeys(sampleTree, {
        searchQuery: '',
        sourceCode: false,
        headingCollapseBySlug,
        sourceCollapsedKeys: new Set()
      })
    ).toEqual([])

    // Search temporarily expands ancestors so deep match is visible
    expect(
      computeUnifiedExpandedKeys(sampleTree, {
        searchQuery: 'State Machine',
        sourceCode: false,
        headingCollapseBySlug,
        sourceCollapsedKeys: new Set()
      })
    ).toEqual(['sec-1', 'sec-1-1'])

    // Clearing search restores real collapsed state
    expect(
      computeUnifiedExpandedKeys(sampleTree, {
        searchQuery: '',
        sourceCode: false,
        headingCollapseBySlug,
        sourceCollapsedKeys: new Set()
      })
    ).toEqual([])
  })

  it('marks foldable leaf headings as collapsible in WYSIWYG while keeping empty headings non-collapsible', () => {
    const headingCollapseBySlug = {
      'sec-1': { collapsed: false, collapsible: true },
      'sec-1-2': { collapsed: true, collapsible: true },
      'sec-2': { collapsed: false, collapsible: false }
    }

    expect(
      isTocNodeCollapsible(sampleTree[0], { sourceCode: false, headingCollapseBySlug })
    ).toBe(true)
    expect(
      isTocNodeCollapsible(sampleTree[0].children[1], { sourceCode: false, headingCollapseBySlug })
    ).toBe(true)
    expect(
      isTocNodeCollapsible(sampleTree[1], { sourceCode: false, headingCollapseBySlug })
    ).toBe(false)

    // Source code mode falls back to tree-only children check
    expect(
      isTocNodeCollapsible(sampleTree[0].children[1], { sourceCode: true, headingCollapseBySlug })
    ).toBe(false)
    expect(
      isTocNodeCollapsible(sampleTree[0], { sourceCode: true, headingCollapseBySlug })
    ).toBe(true)
  })

  it('computes toolbar expand/collapse boundary disabled state across all collapsible headings including top-level', () => {
    const allExpandedMap = {
      'sec-1': { collapsed: false, collapsible: true },
      'sec-1-1': { collapsed: false, collapsible: true },
      'sec-1-2': { collapsed: false, collapsible: true },
      'sec-2': { collapsed: false, collapsible: false }
    }
    expect(
      computeTocToolbarFoldState(sampleTree, {
        sourceCode: false,
        headingCollapseBySlug: allExpandedMap,
        sourceCollapsedKeys: new Set()
      })
    ).toEqual({ allExpanded: true, allCollapsed: false })

    const partialMap = {
      ...allExpandedMap,
      'sec-1': { collapsed: true, collapsible: true }
    }
    expect(
      computeTocToolbarFoldState(sampleTree, {
        sourceCode: false,
        headingCollapseBySlug: partialMap,
        sourceCollapsedKeys: new Set()
      })
    ).toEqual({ allExpanded: false, allCollapsed: false })

    const allCollapsedMap = {
      'sec-1': { collapsed: true, collapsible: true },
      'sec-1-1': { collapsed: true, collapsible: true },
      'sec-1-2': { collapsed: true, collapsible: true },
      'sec-2': { collapsed: false, collapsible: false }
    }
    expect(
      computeTocToolbarFoldState(sampleTree, {
        sourceCode: false,
        headingCollapseBySlug: allCollapsedMap,
        sourceCollapsedKeys: new Set()
      })
    ).toEqual({ allExpanded: false, allCollapsed: true })
  })

  it('removes split toolbar/row controls in toc.vue & tocVirtualized.vue in favor of single left toggle + folded pill', () => {
    const tocVue = readDesktop('src/renderer/src/components/sideBar/toc.vue')
    const tocVirtualVue = readDesktop('src/renderer/src/components/sideBar/tocVirtualized.vue')

    expect(tocVue).not.toContain('data-testid="toc-fold-all-sections"')
    expect(tocVue).not.toContain('data-testid="toc-unfold-all-sections"')
    expect(tocVue).not.toContain('toc-toolbar-divider')
    expect(tocVue).not.toContain('topLevelKeys')
    expect(tocVue).toContain('data-testid="toc-expand-all"')
    expect(tocVue).toContain('data-testid="toc-collapse-all"')

    for (const src of [tocVue, tocVirtualVue]) {
      expect(src).not.toContain('data-testid="toc-node-fold-btn"')
      expect(src).not.toContain('data-testid="toc-node-folded-badge"')
      expect(src).toContain('data-testid="toc-node-toggle"')
      expect(src).toContain('data-testid="toc-node-folded-pill"')
    }
  })

  it('suppresses outer tree/node focus outlines and uses a single restrained keyboard indicator', () => {
    const tocVue = readDesktop('src/renderer/src/components/sideBar/toc.vue')
    const tocVirtualVue = readDesktop('src/renderer/src/components/sideBar/tocVirtualized.vue')

    expect(tocVue).toMatch(/\.side-bar-toc\s+\.el-tree-node:focus[\s\S]*outline:\s*none/)
    expect(tocVue).toMatch(/\.side-bar-toc\s+\.el-tree-node:focus-visible[\s\S]*outline:\s*none/)
    expect(tocVirtualVue).toMatch(/\.toc-virtualized-tree:focus[\s\S]*outline:\s*none/)
    expect(tocVirtualVue).toMatch(/\.toc-virtualized-tree:focus-visible[\s\S]*outline:\s*none/)

    // Avoid double 2px accent-focus outlines on tree rows
    expect(tocVue).not.toMatch(/\.el-tree-node__content:focus-visible[\s\S]*outline:\s*2px\s+solid/)
    expect(tocVirtualVue).not.toMatch(/\.el-tree-node\[data-focused="true"\]\s*>\s*\.el-tree-node__content[\s\S]*outline:\s*2px\s+solid/)
  })
})
