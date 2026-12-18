import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopLevelBlockRange } from '@/util/lineNavigation'
import * as gitGutterLayout from '@/services/git/gitGutterLayout'
import type { GitGutterHunk } from '@/services/git/gitGutterDiff'
import * as collapseRestore from '@/services/collapseRestore'
import { parseOutlineChapters } from '@shared/outlineStudio/chapterTree'
import type { TreeNode } from '@/components/sideBar/types'
import * as treeCtrl from '@/store/treeCtrl'
import * as queryAndViews from '@shared/workspaceIndex/queryAndViews'
import type { WorkspaceIndexEntry } from '@shared/types/workspaceIndex'
import {
  buildBilingualSyncMap,
  mapLeftLineToRight,
  mapRightLineToLeft
} from '@shared/outlineExt/bilingualSync'
import * as languagetoolStore from '@/store/languagetool'
import * as lockedRegions from '@shared/inlineReview/lockedRegions'
import {
  applyGlossaryReplacements,
  parseGlossaryJson,
  scanGlossaryIssues
} from '@shared/preflight/glossaryGuard'

function createCountingProxy<T extends object>(arr: readonly T[]): {
  proxy: readonly T[]
  getReads: () => number
  resetReads: () => void
} {
  let reads = 0
  const proxy = new Proxy(arr, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        reads += 1
      }
      return Reflect.get(target, prop, receiver)
    }
  })
  return {
    proxy,
    getReads: () => reads,
    resetReads: () => {
      reads = 0
    }
  }
}

describe('Package B: Desktop hotpath complexity & regression suite', () => {
  const originalWindowPath = window.path

  beforeEach(() => {
    window.path = {
      normalize: (p: string) => path.posix.normalize(p),
      basename: (p: string) => path.posix.basename(p),
      dirname: (p: string) => path.posix.dirname(p),
      isAbsolute: (p: string) => path.posix.isAbsolute(p),
      relative: (from: string, to: string) => path.posix.relative(from, to),
      join: (...parts: string[]) => path.posix.join(...parts)
    } as unknown as typeof window.path
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.path = originalWindowPath
  })

  it('P0-3: resolveBlockRange uses O(log B) binary search and computeVisibleGutterMarkers slices visible hunks in O(log K + V log B)', () => {
    const blocks: TopLevelBlockRange[] = Array.from({ length: 4000 }, (_, i) => ({
      blockIndex: i,
      startLine: i * 3 + 1,
      endLine: i * 3 + 2
    }))

    const { proxy: proxyBlocks, getReads: getBlockReads, resetReads: resetBlockReads } =
      createCountingProxy(blocks)

    const span = gitGutterLayout.resolveBlockRange(proxyBlocks, 6001, 6002)
    expect(span).toEqual({ firstBlockIdx: 2000, lastBlockIdx: 2000 })
    expect(getBlockReads()).toBeLessThanOrEqual(40)

    // Gap between blocks (line 3 is between block 0 [1..2] and block 1 [4..5])
    resetBlockReads()
    const gapSpan = gitGutterLayout.resolveBlockRange(proxyBlocks, 3, 3)
    expect(gapSpan).toEqual({ firstBlockIdx: 1, lastBlockIdx: 1 })
    expect(getBlockReads()).toBeLessThanOrEqual(40)

    // Out-of-bounds clamping parity
    expect(gitGutterLayout.resolveBlockRange(blocks, 0, 0)).toEqual({ firstBlockIdx: 0, lastBlockIdx: 0 })
    expect(gitGutterLayout.resolveBlockRange(blocks, 99999, 100000)).toEqual({
      firstBlockIdx: 3999,
      lastBlockIdx: 3999
    })

    const hunks: GitGutterHunk[] = Array.from({ length: 2000 }, (_, i) => {
      const line = i * 6 + 1
      return {
        id: `h-${i}`,
        type: 'add',
        newStartLine: line,
        newEndLine: line,
        oldStartLine: null,
        oldEndLine: null,
        anchorLine: line,
        delEdge: 'bottom',
        insertIndex: line - 1,
        removedText: '',
        addedText: 'x',
        removedLines: [],
        addedLines: ['x'],
        rows: []
      }
    })
    const { proxy: proxyHunks, getReads: getHunkReads } = createCountingProxy(hunks)
    resetBlockReads()

    // Only blocks 1000 and 1002 are visible in the viewport (lines 3001..3008 -> hunks 500..501)
    const rectByBlockIndex = new Map<number, DOMRect>([
      [1000, { left: 20, top: 100, right: 400, bottom: 120, width: 380, height: 20 } as DOMRect],
      [1002, { left: 20, top: 130, right: 400, bottom: 150, width: 380, height: 20 } as DOMRect]
    ])

    const markers = gitGutterLayout.computeVisibleGutterMarkers({
      hunks: proxyHunks,
      blocks: proxyBlocks,
      rectByBlockIndex,
      wrapperRect: { left: 0, top: 0 },
      scrollRect: { top: 0, bottom: 600 }
    })

    expect(markers.map((m) => m.hunk.id)).toEqual(['h-500', 'h-501'])
    expect(getHunkReads()).toBeLessThanOrEqual(80)
    expect(getBlockReads()).toBeLessThanOrEqual(200)
  })

  it('P0-3: viewport slice helper and overlay SFCs slice sorted annotations in O(log K)', () => {
    const layoutMod = gitGutterLayout as Record<string, unknown>
    expect(typeof layoutMod.sliceSortedLineRange).toBe('function')
    expect(typeof layoutMod.collectVisibleBlockLineWindow).toBe('function')

    const sliceSortedLineRange = layoutMod.sliceSortedLineRange as <T>(
      items: readonly T[],
      minLine: number,
      maxLine: number,
      getStartLine: (item: T) => number,
      getEndLine: (item: T) => number
    ) => { startIdx: number; endIdx: number }

    const items = Array.from({ length: 3000 }, (_, i) => ({
      id: `d-${i}`,
      startLine: i * 4 + 1,
      endLine: i * 4 + 2
    }))
    const { proxy, getReads } = createCountingProxy(items)

    const range = sliceSortedLineRange(
      proxy,
      4001,
      4010,
      (x) => x.startLine,
      (x) => x.endLine
    )
    expect(range).toEqual({ startIdx: 1000, endIdx: 1003 })
    expect(getReads()).toBeLessThanOrEqual(60)

    const diagVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/EditorInlineDiagnosticsOverlay.vue'),
      'utf8'
    )
    const styleVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/StyleLinterOverlay.vue'),
      'utf8'
    )
    expect(diagVue).toContain('sliceSortedLineRange')
    expect(styleVue).toContain('sliceSortedLineRange')
    expect(diagVue).toContain('buildPrefixMaxEndLines')
    expect(styleVue).toContain('buildPrefixMaxEndLines')
    expect(diagVue).toContain('diag.endLine < visibleWindow.minLine')
    expect(styleVue).toContain('issueEndLine < visibleWindow.minLine')
  })

  it('P0-3: sliceSortedLineRange with buildPrefixMaxEndLines preserves long spanning/nested items across non-monotonic endLines', () => {
    const layoutMod = gitGutterLayout as unknown as {
      buildPrefixMaxEndLines?: <T>(
        items: readonly T[],
        getEndLine: (item: T) => number
      ) => number[]
      sliceSortedLineRange: <T>(
        items: readonly T[],
        minLine: number,
        maxLine: number,
        getStartLine: (item: T) => number,
        getEndLine: (item: T) => number,
        prefixMaxEndLines?: readonly number[]
      ) => { startIdx: number; endIdx: number }
    }

    expect(typeof layoutMod.buildPrefixMaxEndLines).toBe('function')

    const items = [
      { id: 'before-short', startLine: 1, endLine: 2 },
      { id: 'long-span', startLine: 3, endLine: 200 },
      { id: 'short-1', startLine: 10, endLine: 12 },
      { id: 'short-2', startLine: 20, endLine: 22 },
      { id: 'in-window', startLine: 55, endLine: 60 },
      { id: 'after-window', startLine: 90, endLine: 95 }
    ]

    const prefixMaxEndLines = layoutMod.buildPrefixMaxEndLines!(items, (item) => item.endLine)
    expect(prefixMaxEndLines).toEqual([2, 200, 200, 200, 200, 200])

    const { startIdx, endIdx } = layoutMod.sliceSortedLineRange(
      items,
      50,
      80,
      (item) => item.startLine,
      (item) => item.endLine,
      prefixMaxEndLines
    )
    expect(startIdx).toBe(1)
    expect(endIdx).toBe(5)

    const overlapping = items
      .slice(startIdx, endIdx)
      .filter((item) => item.endLine >= 50)
      .map((item) => item.id)
    expect(overlapping).toEqual(['long-span', 'in-window'])
  })

  it('P1-2: collapse state restore and diff lookup run in O(H) via Map instead of O(H^2) .find()', () => {
    const count = 3000
    const recorded = Array.from({ length: count }, (_, i) => ({
      key: `k-${i}`,
      level: 1,
      text: `Heading ${i}`,
      collapsed: i % 3 === 0,
      ancestors: [] as string[]
    }))
    const current = Array.from({ length: count }, (_, i) => ({
      key: `cur-${i}`,
      level: 1,
      text: `Heading ${i}`,
      ancestors: [] as string[]
    }))
    const { proxy: proxyCurrent, getReads } = createCountingProxy(current)
    const res = collapseRestore.resolveCollapseRestore(recorded, proxyCurrent)
    expect(res.collapsedKeys).toHaveLength(1000)
    // O(H) reads current once for counting + Map indexing instead of O(H^2) (~4.5M reads)
    expect(getReads()).toBeLessThanOrEqual(count * 4)

    const mod = collapseRestore as Record<string, unknown>
    expect(typeof mod.mergeRestoredCollapseStates).toBe('function')
    expect(typeof mod.collectTouchedCollapseKeys).toBe('function')

    const mergeRestoredCollapseStates = mod.mergeRestoredCollapseStates as (
      currentRecords: readonly collapseRestore.CurrentHeading[],
      currentState: ReadonlyArray<{ key: string; level: number; collapsed?: boolean; collapsible?: boolean }>,
      collapsedKeys: readonly string[],
      userTouched: ReadonlySet<string>
    ) => Array<{ key: string; level: number; collapsed: boolean; collapsible: boolean }>

    const collectTouchedCollapseKeys = mod.collectTouchedCollapseKeys as (
      previousState: ReadonlyArray<{ key: string; collapsed?: boolean }>,
      nextState: ReadonlyArray<{ key: string; collapsed?: boolean }>,
      touched: Set<string>
    ) => void

    const stateArr = current.map((c, i) => ({
      key: c.key,
      level: c.level,
      collapsed: i === 5,
      collapsible: i % 2 === 0
    }))
    const { proxy: proxyState, getReads: getStateReads } = createCountingProxy(stateArr)
    const merged = mergeRestoredCollapseStates(
      current,
      proxyState,
      ['cur-0', 'cur-3'],
      new Set(['cur-5'])
    )
    expect(merged[0]).toEqual({ key: 'cur-0', level: 1, collapsed: true, collapsible: true })
    expect(merged[1]).toEqual({ key: 'cur-1', level: 1, collapsed: false, collapsible: false })
    expect(merged[5]).toEqual({ key: 'cur-5', level: 1, collapsed: true, collapsible: false })
    expect(getStateReads()).toBeLessThanOrEqual(count * 2)

    const nextStateArr = stateArr.map((s, i) => ({
      ...s,
      collapsed: i === 100 ? !s.collapsed : s.collapsed
    }))
    const { proxy: proxyPrev, getReads: getPrevReads } = createCountingProxy(stateArr)
    const touched = new Set<string>()
    collectTouchedCollapseKeys(proxyPrev, nextStateArr, touched)
    expect(Array.from(touched)).toEqual(['cur-100'])
    expect(getPrevReads()).toBeLessThanOrEqual(count * 2)

    const editorVue = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('mergeRestoredCollapseStates')
    expect(editorVue).toContain('collectTouchedCollapseKeys')
  })

  it('P1-3: parseOutlineChapters handles deep & large 3,000-heading docs in linear O(H + L) time with exact word counts', () => {
    const sampleMd = [
      '---',
      'title: Sample',
      '---',
      'Preamble two words.',
      '# Chapter A',
      'Alpha beta gamma.',
      '## Section A1',
      '中文测试四个字 hello world',
      '### Sub A1a',
      'Leaf content here.',
      '# Chapter B',
      'Final line.'
    ].join('\n')

    const parsedSample = parseOutlineChapters(sampleMd)
    expect(parsedSample.chapters).toHaveLength(2)
    expect(parsedSample.chapters[0]?.ownWordCount).toBe(5) // "Chapter A" (2) + "Alpha beta gamma." (3)
    expect(parsedSample.chapters[0]?.wordCount).toBe(21)
    expect(parsedSample.chapters[0]?.endLine).toBe(10)
    expect(parsedSample.totalWords).toBe(28)

    // Large document scaling: 3,000 headings across 4 nesting levels
    const buildLargeDoc = (n: number): string => {
      const parts: string[] = []
      for (let i = 0; i < n; i += 1) {
        const level = (i % 4) + 1
        parts.push(`${'#'.repeat(level)} Heading ${i}`)
        parts.push(`Sentence for section ${i} with 中文字 ${i}.`)
      }
      return parts.join('\n')
    }

    const smallDoc = buildLargeDoc(300)
    const largeDoc = buildLargeDoc(3000)

    const findSpy = vi.spyOn(Array.prototype, 'find')
    const joinSpy = vi.spyOn(Array.prototype, 'join')

    const t0 = performance.now()
    const smallParsed = parseOutlineChapters(smallDoc)
    const tSmall = performance.now() - t0

    findSpy.mockClear()
    joinSpy.mockClear()
    const t1 = performance.now()
    const largeParsed = parseOutlineChapters(largeDoc)
    const tLarge = performance.now() - t1

    expect(smallParsed.flatChapters).toHaveLength(300)
    expect(largeParsed.flatChapters).toHaveLength(3000)
    expect(largeParsed.chapters).toHaveLength(750)
    expect(largeParsed.chapters[0]?.children).toHaveLength(1)
    expect(largeParsed.chapters[0]?.endLine).toBe(8)
    // Monotonic stack + single ownSlice count: zero publicNodes.find() and at most 1 join per section
    expect(findSpy.mock.calls.length).toBe(0)
    expect(joinSpy.mock.calls.length).toBeLessThanOrEqual(3005)
    expect(tLarge).toBeLessThan(60)
    expect(tLarge).toBeLessThan(Math.max(30, tSmall * 25))
  })

  it('P1-4: treeCtrl uses binary insertion, Map dedup synced on unlink/prune, and batch append+sort for cold start', () => {
    const createRoot = (): TreeNode => ({
      pathname: '/ws',
      name: 'ws',
      isDirectory: true as const,
      isFile: false as const,
      isMarkdown: false as const,
      folders: [],
      files: []
    })

    const tree = createRoot()
    const localeSpy = vi.spyOn(String.prototype, 'localeCompare')

    // Insert 400 files in reverse order into one folder
    for (let i = 400; i >= 1; i -= 1) {
      treeCtrl.addFile(tree, {
        pathname: `/ws/notes/file-${i}.md`,
        name: `file-${i}.md`,
        isDirectory: false,
        isFile: true,
        isMarkdown: true
      })
    }

    // With binary search (O(F log F)), 400 inserts do ~3,500 naturalCompare calls instead of ~80,000
    expect(localeSpy.mock.calls.length).toBeLessThan(12000)
    expect(tree.folders[0]?.files).toHaveLength(400)
    expect(tree.folders[0]?.files[0]?.name).toBe('file-1.md')
    expect(tree.folders[0]?.files[1]?.name).toBe('file-2.md')
    expect(tree.folders[0]?.files[399]?.name).toBe('file-400.md')

    // Duplicate add is ignored via Map, unlink removes it from Map too, then re-add succeeds
    treeCtrl.addFile(tree, {
      pathname: '/ws/notes/file-10.md',
      name: 'file-10.md',
      isDirectory: false,
      isFile: true,
      isMarkdown: true
    })
    expect(tree.folders[0]?.files).toHaveLength(400)

    treeCtrl.unlinkFile(tree, { pathname: '/ws/notes/file-10.md' })
    expect(tree.folders[0]?.files).toHaveLength(399)

    treeCtrl.addFile(tree, {
      pathname: '/ws/notes/file-10.md',
      name: 'file-10.md',
      isDirectory: false,
      isFile: true,
      isMarkdown: true
    })
    expect(tree.folders[0]?.files).toHaveLength(400)

    // Cold-start batch builder
    const mod = treeCtrl as Record<string, unknown>
    expect(typeof mod.addTreeEntriesBatch).toBe('function')
    const addTreeEntriesBatch = mod.addTreeEntriesBatch as (
      root: typeof tree,
      entries: Array<{ type: 'add' | 'addDir'; change: Record<string, unknown> }>,
      sortBy?: string,
      sortOrder?: string
    ) => void

    const batchTree = createRoot()
    const entries = Array.from({ length: 500 }, (_, i) => ({
      type: 'add' as const,
      change: {
        pathname: `/ws/sub-${i % 5}/doc-${500 - i}.md`,
        name: `doc-${500 - i}.md`,
        isDirectory: false,
        isFile: true,
        isMarkdown: true
      }
    }))
    localeSpy.mockClear()
    addTreeEntriesBatch(batchTree, entries, 'title', 'asc')
    expect(batchTree.folders).toHaveLength(5)
    expect(batchTree.folders[0]?.files).toHaveLength(100)
    expect(batchTree.folders[0]?.files[0]?.name).toBe('doc-5.md')
    expect(localeSpy.mock.calls.length).toBeLessThan(8000)

    // unlinkDirectory cleans Map so re-adding same dir succeeds
    treeCtrl.unlinkDirectory(batchTree, { pathname: '/ws/sub-0' })
    expect(batchTree.folders).toHaveLength(4)
    treeCtrl.addDirectory(batchTree, { pathname: '/ws/sub-0' })
    expect(batchTree.folders).toHaveLength(5)
  })

  it('P2-1: queryAndViews provides inverted backlinksByTarget & entriesByTag Maps for O(1)/O(k) relation lookups', () => {
    const mod = queryAndViews as Record<string, unknown>
    expect(typeof mod.buildWorkspaceRelationIndex).toBe('function')
    expect(typeof mod.extractWorkspaceRelationsFromIndex).toBe('function')

    const entries: WorkspaceIndexEntry[] = Array.from({ length: 2000 }, (_, i) => ({
      relativePath: `docs/doc-${i}.md`,
      title: `Doc ${i}`,
      sizeBytes: 100,
      mtimeMs: i,
      frontmatter: {},
      frontmatterSupported: true,
      tags: i < 5 ? ['shared-tag'] : [`unique-${i}`],
      headings: [],
      todoTotal: 0,
      todoOpen: 0,
      hasCodeBlocks: false,
      hasImages: false,
      outlinks: i === 10 || i === 20 ? ['docs/doc-0.md'] : []
    }))

    const { proxy, getReads, resetReads } = createCountingProxy(entries)

    // Repeated extractWorkspaceRelations calls on the same array reuse inverted index
    const rel1 = queryAndViews.extractWorkspaceRelations(proxy, 'docs/doc-0.md')
    expect(rel1.backlinks.map((b) => b.relativePath)).toEqual(['docs/doc-10.md', 'docs/doc-20.md'])
    expect(rel1.sharedTagDocs.map((s) => s.relativePath)).toEqual([
      'docs/doc-1.md',
      'docs/doc-2.md',
      'docs/doc-3.md',
      'docs/doc-4.md'
    ])

    resetReads()
    const rel2 = queryAndViews.extractWorkspaceRelations(proxy, 'docs/doc-1.md')
    expect(rel2.sharedTagDocs.map((s) => s.relativePath)).toEqual([
      'docs/doc-0.md',
      'docs/doc-2.md',
      'docs/doc-3.md',
      'docs/doc-4.md'
    ])
    // Second query on cached entries must not rescan all 2,000 entries
    expect(getReads()).toBe(0)
  })

  it('P2-2: bilingualSync precomputes paired alignments and maps lines in O(log P) binary search', () => {
    const sections = Array.from({ length: 1000 }, (_, i) => `# H${i}\nParagraph ${i}`).join('\n\n')
    const syncMap = buildBilingualSyncMap(sections, sections)

    const { proxy: proxyAlignments, getReads: getAlignmentReads } = createCountingProxy(
      syncMap.alignments
    )
    syncMap.alignments = proxyAlignments as typeof syncMap.alignments

    const mappedRight = mapLeftLineToRight(syncMap, 1499)
    const mappedLeft = mapRightLineToLeft(syncMap, 1499)
    expect(mappedRight).toBe(1499)
    expect(mappedLeft).toBe(1499)
    // Precomputed paired array + binary search means syncMap.alignments is not scanned linearly
    expect(getAlignmentReads()).toBe(0)
  })

  it('P2-3a: languagetool partitions matches into chunkRanges using O(M log C) binary search', () => {
    const mod = languagetoolStore as Record<string, unknown>
    expect(typeof mod.partitionMatchesIntoChunkRanges).toBe('function')

    const partition = mod.partitionMatchesIntoChunkRanges as (
      matches: ReadonlyArray<{ offset: number; length: number; message: string; replacements: [] }>,
      chunkRanges: ReadonlyArray<{ segmentIndex: number; start: number; end: number; cacheKey: string }>,
      byChunk: Map<number, Array<{ offset: number; length: number; message: string; replacements: [] }>>
    ) => void

    const chunkRanges = Array.from({ length: 1500 }, (_, i) => ({
      segmentIndex: i,
      start: i * 20,
      end: i * 20 + 18,
      cacheKey: `k-${i}`
    }))
    const byChunk = new Map<number, Array<{ offset: number; length: number; message: string; replacements: [] }>>()
    for (const r of chunkRanges) byChunk.set(r.segmentIndex, [])

    const matches = Array.from({ length: 50 }, (_, i) => ({
      offset: (i * 29 + 3) * 20 + 4,
      length: 5,
      message: 'm',
      replacements: [] as []
    }))

    const { proxy, getReads } = createCountingProxy(chunkRanges)
    partition(matches, proxy, byChunk)

    expect(byChunk.get(3)?.[0]?.offset).toBe(4)
    expect(getReads()).toBeLessThanOrEqual(50 * 25)
  })

  it('P2-3b: computeLocalChangeSummary maps changed lines to headings in O(C log H) binary search', () => {
    const mod = lockedRegions as Record<string, unknown>
    expect(typeof mod.resolveTouchedHeadings).toBe('function')
    const resolveTouchedHeadings = mod.resolveTouchedHeadings as (
      changedCurrentLines: readonly number[],
      headings: ReadonlyArray<{ line: number; level: number; title: string }>
    ) => Array<{ line: number; level: number; title: string }>

    const headings = Array.from({ length: 4000 }, (_, i) => ({
      line: i * 10 + 1,
      level: 1,
      title: `Heading ${i}`
    }))
    const changed = Array.from({ length: 100 }, (_, i) => (i * 37 + 15) * 10 + 3)
    const { proxy, getReads } = createCountingProxy(headings)
    const touched = resolveTouchedHeadings(changed, proxy)
    expect(touched).toHaveLength(100)
    expect(getReads()).toBeLessThanOrEqual(100 * 25)

    const headingCount = 2500
    const baseLines: string[] = []
    const curLines: string[] = []
    for (let i = 0; i < headingCount; i += 1) {
      baseLines.push(`# Heading ${i}`)
      baseLines.push(`Body line ${i}`)
      curLines.push(`# Heading ${i}`)
      curLines.push(i % 5 === 0 ? `Body line ${i} edited` : `Body line ${i}`)
    }

    const summary = lockedRegions.computeLocalChangeSummary(baseLines.join('\n'), curLines.join('\n'))

    expect(summary.touchedHeadings).toHaveLength(500)
    expect(summary.touchedHeadings[0]?.title).toBe('Heading 0')
    expect(summary.touchedHeadings[499]?.title).toBe('Heading 2495')
  })

  it('P2-3c: glossaryGuard compiles combined regexes for single-pass O(L) scanning while keeping case sensitivity & boundaries', () => {
    const config = parseGlossaryJson(
      JSON.stringify({
        entries: [
          ...Array.from({ length: 200 }, (_, i) => ({
            term: `CanonicalTerm${i}`,
            aliases: [`legacyAlias${i}`, `old_alias_${i}`]
          })),
          { term: 'Inkiva', aliases: ['inkiva'], caseSensitive: false },
          { term: 'OpenAI', aliases: ['openai'], caseSensitive: true },
          { term: 'Foo-Bar', aliases: ['foo-bar'] },
          { term: 'Foo', aliases: ['foo'] }
        ]
      })
    )

    const body = [
      'Use inkiva and legacyAlias5 and old_alias_199 here.',
      'Do not replace inkiva_plugin or myinkiva.',
      'Case sensitive openai -> OpenAI, but OpenAi stays unchanged.',
      'Prefer longest alias foo-bar over foo.',
      '`legacyAlias5` and https://example.com/legacyAlias5 stay protected.'
    ].join('\n')

    const execSpy = vi.spyOn(RegExp.prototype, 'exec')
    const issues = scanGlossaryIssues(body, config)
    const bodyScanCalls = execSpy.mock.calls.filter(([arg]) => arg === body).length
    // Combined regex runs O(L) once per sensitivity group, NOT 200+ regex passes over body
    expect(bodyScanCalls).toBeLessThanOrEqual(20)

    expect(issues.some((i) => i.target === 'inkiva' && i.replacement === 'Inkiva')).toBe(true)
    expect(issues.some((i) => i.target === 'inkiva_plugin')).toBe(false)
    expect(issues.some((i) => i.target === 'myinkiva')).toBe(false)
    expect(issues.some((i) => i.target === 'openai' && i.replacement === 'OpenAI')).toBe(true)
    expect(issues.some((i) => i.target === 'OpenAi')).toBe(false)
    expect(issues.some((i) => i.target === 'foo-bar' && i.replacement === 'Foo-Bar')).toBe(true)

    const fixed = applyGlossaryReplacements(body, config)
    expect(fixed.ok).toBe(true)
    expect(fixed.markdown).toContain('Use Inkiva and CanonicalTerm5 and CanonicalTerm199 here.')
    expect(fixed.markdown).toContain('Do not replace inkiva_plugin or myinkiva.')
    expect(fixed.markdown).toContain('Case sensitive OpenAI -> OpenAI, but OpenAi stays unchanged.')
    expect(fixed.markdown).toContain('Prefer longest alias Foo-Bar over Foo.')
    expect(fixed.markdown).toContain('`legacyAlias5` and https://example.com/legacyAlias5 stay protected.')
  })
})
