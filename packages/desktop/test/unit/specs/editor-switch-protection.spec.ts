import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  capturePreSourceModeHeadingCollapse,
  consumePreSourceModeHeadingCollapse,
  isStaleEditorEvent,
  pruneKeyedDocumentCollections
} from '@/components/editorWithTabs/editorEventGuard'

const here = dirname(fileURLToPath(import.meta.url))
const editorPath = resolve(here, '../../../src/renderer/src/components/editorWithTabs/editor.vue')

const readEditor = (): string => readFileSync(editorPath, 'utf8')

describe('editor tab switch protection', () => {
  it.each([
    ['different active tab ids', 'tab-a', 'tab-b', true],
    ['same active tab id', 'tab-a', 'tab-a', false],
    ['missing event id', undefined, 'tab-a', false],
    ['missing active tab id', 'tab-a', undefined, false],
    ['both ids missing', undefined, undefined, false]
  ])('%s is classified correctly', (_caseName, eventId, activeId, expected) => {
    expect(isStaleEditorEvent(eventId, activeId)).toBe(expected)
  })

  it('guards both file lifecycle handlers before mutating the editor', () => {
    const source = readEditor()

    expect(source.match(/isStaleEditorEvent\(id, currentFile\.value\?\.id\)/g)).toHaveLength(1)
    expect(source).toContain('CONTENT_SWITCH_PROGRESSIVE_RENDER_START_DELAY_MS')
    expect(source).toContain('getSyntheticHistory(id, newMarkdown)')
    expect(source).toContain('if (id && !syntheticHistoryByTab.has(id))')
  })

  it('keeps presentation-resource teardown behind the editor runtime boundary', () => {
    const source = readEditor()
    const unmount = source.split('onBeforeUnmount(() => {')[1]?.split('\n})')[0] ?? ''

    expect(unmount).toContain('editorRuntime.dispose()')
    for (const forbidden of [
      "document.removeEventListener('keyup'",
      'inputParseProbe.cancel()',
      "removeEventListener('scroll'",
      'tocRefreshScheduler.cancel()',
      'editorLayoutReconciler?.destroy()',
      'tocScrollSync?.destroy()',
      'imageViewer.destroy()',
      'editor.value.destroy()'
    ]) {
      expect(unmount, forbidden).not.toContain(forbidden)
    }
  })

  it('keeps revision and snapshot scheduling behind the editor runtime boundary', () => {
    const source = readEditor()

    expect(source).not.toContain('documentRevisionSnapshots')
    expect(source).not.toMatch(/editorSnapshotScheduler\.(request|flush)\(/)
    expect(source).toContain('bindInkivayaHostToStore(')
    expect(source).toContain("editorRuntime.flushSnapshot(id, 'persistence')")
    expect(source).toContain("editorRuntime.flushSnapshot(id, 'switch')")
  })

  it('routes every editor Markdown serialization through the measured helper', () => {
    const source = readEditor()
    const directCalls = source.match(/(?:instance|editor\.value|muya)\.getMarkdown\(/g) ?? []

    expect(directCalls).toEqual(['instance.getMarkdown('])
  })

  it('removes static Muya plugin registration from editor.vue', () => {
    const source = readEditor()
    expect(source).not.toContain('requestLink: openLinkCompletion')
    expect(source).not.toContain('Muya.use(')
  })

  it('prunes all per-tab collapse and synthetic-history bookkeeping on tab close and teardown', () => {
    const mapA = new Map([['tab-live', [1]], ['tab-closed', [2]]])
    const mapB = new Map([['tab-live', new Set(['h1'])], ['tab-closed', new Set(['h2'])]])
    const setA = new Set(['tab-live', 'tab-closed'])
    const setB = new Set(['tab-live', 'tab-closed'])

    pruneKeyedDocumentCollections([mapA, mapB, setA, setB], new Set(['tab-live']))
    expect(Array.from(mapA.keys())).toEqual(['tab-live'])
    expect(Array.from(mapB.keys())).toEqual(['tab-live'])
    expect(Array.from(setA)).toEqual(['tab-live'])
    expect(Array.from(setB)).toEqual(['tab-live'])

    pruneKeyedDocumentCollections([mapA, mapB, setA, setB], null)
    expect(mapA.size).toBe(0)
    expect(mapB.size).toBe(0)
    expect(setA.size).toBe(0)
    expect(setB.size).toBe(0)

    const source = readEditor()
    for (const collection of [
      'syntheticHistoryByTab',
      'headingCollapseByDocument',
      'userTouchedByDocument',
      'collapseRestoreSettled',
      'collapseRestoreAttempted'
    ]) {
      expect(source).toMatch(new RegExp(`perTabBookkeepingCollections[\\s\\S]*${collection}`))
    }
    expect(source).toContain('pruneKeyedDocumentCollections(perTabBookkeepingCollections(), liveTabIds)')
    expect(source).toContain('pruneKeyedDocumentCollections(perTabBookkeepingCollections(), null)')
  })

  it('persists live caret before tab switch and never lets stale focus callbacks reset caret to 0,0', () => {
    const source = readEditor()

    expect(source).toMatch(/focusFreshEditor\(id\)/)
    expect(source).toMatch(
      /const focusFreshEditor = \(expectedDocumentId\?: string\) =>[\s\S]*?currentFile\.value\?\.id !== targetDocumentId/
    )
    expect(source).toMatch(
      /const flushActiveEditorForTabSwitch = \(\) =>[\s\S]*?editorStore\.PERSIST_CURSOR\(id, liveCursor\)/
    )
  })

  it('persists collapse only when pathname changes on the same tab id and guards setCursorByOffset rebuilds', () => {
    const source = readEditor()

    expect(source).toMatch(
      /watch\(\s*\(\)\s*=>\s*\[currentFile\.value\?\.id,\s*currentFile\.value\?\.pathname\][\s\S]*?if\s*\(!id\s*\|\|\s*id\s*!==\s*prevId\s*\|\|\s*!pathname\s*\|\|\s*pathname\s*===\s*prevPathname\)\s*\{\s*return\s*\}/
    )

    const setCursorCalls = source.match(/instance\.setCursorByOffset\(/g) ?? []
    const guardedCalls = source.match(/withDocumentContentSwitch\(\(\)\s*=>\s*instance\.setCursorByOffset\(/g) ?? []
    expect(setCursorCalls.length).toBeGreaterThan(0)
    expect(guardedCalls).toHaveLength(setCursorCalls.length)
  })

  it('scopes preSourceModeHeadingCollapse to the capturing tabId and clears it on cross-tab switch (P2-8)', () => {
    const saved = capturePreSourceModeHeadingCollapse('tab-a', [{ text: 'Intro', collapsed: true }])
    expect(consumePreSourceModeHeadingCollapse(saved, 'tab-b')).toBeNull()
    expect(consumePreSourceModeHeadingCollapse(saved, undefined)).toBeNull()
    expect(consumePreSourceModeHeadingCollapse(saved, 'tab-a')).toEqual([
      { text: 'Intro', collapsed: true }
    ])
    expect(capturePreSourceModeHeadingCollapse(null, [{ text: 'Intro', collapsed: true }])).toBeNull()

    const source = readEditor()

    expect(source).toContain('preSourceModeHeadingCollapse: { tabId: string; state: IHeadingCollapseState[] } | null')
    expect(source).toContain('capturePreSourceModeHeadingCollapse(')
    expect(source).toContain('consumePreSourceModeHeadingCollapse(preSourceModeHeadingCollapse, id)')
    expect(source).toMatch(/preSourceModeHeadingCollapse\s*&&\s*id\s*&&\s*preSourceModeHeadingCollapse\.tabId\s*!==\s*id/)
  })
})
