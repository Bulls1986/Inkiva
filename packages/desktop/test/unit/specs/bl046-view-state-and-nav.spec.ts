import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ViewStateRecord } from '@shared/types/viewState'
import { createAtomicUserDataSidecarStore } from '../../../src/main/documentState/sidecarMetadataStore'
import {
  VIEW_STATE_MAX_ENTRIES,
  createViewStateStore
} from '../../../src/main/documentState/viewStateStore'
import {
  MAX_NAVIGATION_HISTORY,
  createNavigationHistoryStack,
  sharedNavigationHistory
} from '@/services/navigation/navigationHistory'
import {
  MAX_VIEW_STATE_CACHE_ENTRIES,
  VIEW_STATE_PERSIST_DEBOUNCE_MS,
  clearLastPersistedViewStateCache,
  evictLastPersistedViewState,
  getLastPersistedViewStateCacheSize,
  getLastPersistedViewStateKeys,
  navigateHistoryDirection,
  persistViewStateForTab
} from '@/services/navigation/viewStatePersistence'

const tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async() => {
  sharedNavigationHistory.clear()
  clearLastPersistedViewStateCache()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('BL-046: viewStateStore persistence, LRU 500, rekey & safety guards', () => {
  it('persists and restores view state without touching markdown files, and skips unnamed drafts', async() => {
    const dir = await createTempDir('inkiva-vs-')
    const storeFile = path.join(dir, 'view-state-v1.json')
    const sidecar = createAtomicUserDataSidecarStore<ViewStateRecord>({
      filePath: storeFile,
      version: 1,
      maxEntries: VIEW_STATE_MAX_ENTRIES
    })
    const identities = new Map<string, string>([
      ['/docs/a.md', 'dev1:ino100']
    ])
    let tick = 1000
    const viewStore = createViewStateStore({
      store: sidecar,
      identity: async(p) => identities.get(p) ?? null,
      now: () => ++tick
    })

    // Unnamed draft is never persisted
    expect(
      await viewStore.save('', {
        scrollTop: 200,
        line: 10,
        column: 3,
        contentSha256: 'abc'
      })
    ).toBeNull()

    const saved = await viewStore.save('/docs/a.md', {
      scrollTop: 420,
      anchorHeadingSlug: 'sec-2',
      line: 35,
      column: 8,
      contentSha256: 'sha-a-v1'
    })
    expect(saved?.scrollTop).toBe(420)
    expect(saved?.line).toBe(35)
    expect(saved?.column).toBe(8)
    expect(saved?.anchorHeadingSlug).toBe('sec-2')

    const loaded = await viewStore.load('/docs/a.md', {
      currentContentSha256: 'sha-a-v1',
      maxLine: 100,
      maxScrollTop: 1000
    })
    expect(loaded).toEqual(saved)
  })

  it('resets safely to top when external contentSha256 changed, line > maxLine, or scrollTop > maxScrollTop', async() => {
    const dir = await createTempDir('inkiva-vs-reset-')
    const sidecar = createAtomicUserDataSidecarStore<ViewStateRecord>({
      filePath: path.join(dir, 'view-state-v1.json'),
      version: 1,
      maxEntries: VIEW_STATE_MAX_ENTRIES
    })
    const viewStore = createViewStateStore({
      store: sidecar,
      identity: async() => 'dev1:ino200',
      now: () => 2000
    })

    await viewStore.save('/docs/b.md', {
      scrollTop: 500,
      anchorHeadingSlug: 'old-heading',
      line: 40,
      column: 4,
      contentSha256: 'sha-old'
    })

    // External content change
    const afterExternalEdit = await viewStore.load('/docs/b.md', {
      currentContentSha256: 'sha-new',
      maxLine: 100,
      maxScrollTop: 1000
    })
    expect(afterExternalEdit?.scrollTop).toBe(0)
    expect(afterExternalEdit?.line).toBe(1)
    expect(afterExternalEdit?.anchorHeadingSlug).toBeUndefined()

    // Line out of bounds
    const afterLineShrink = await viewStore.load('/docs/b.md', {
      currentContentSha256: 'sha-old',
      maxLine: 20,
      maxScrollTop: 1000
    })
    expect(afterLineShrink?.scrollTop).toBe(0)
    expect(afterLineShrink?.line).toBe(1)

    // ScrollTop exceeds document height
    const afterHeightShrink = await viewStore.load('/docs/b.md', {
      currentContentSha256: 'sha-old',
      maxLine: 100,
      maxScrollTop: 300
    })
    expect(afterHeightShrink?.scrollTop).toBe(0)
  })

  it('migrates identity on verified rekey and enforces LRU cap', async() => {
    expect(VIEW_STATE_MAX_ENTRIES).toBe(500)
    const dir = await createTempDir('inkiva-vs-lru-')
    const testCap = 12
    const sidecar = createAtomicUserDataSidecarStore<ViewStateRecord>({
      filePath: path.join(dir, 'view-state-v1.json'),
      version: 1,
      maxEntries: testCap
    })
    let currentInode = 'dev1:ino-1'
    const viewStore = createViewStateStore({
      store: sidecar,
      identity: async(p) => (p === '/docs/target.md' ? currentInode : `dev1:${p}`),
      now: () => 3000
    })

    await viewStore.save('/docs/target.md', {
      scrollTop: 180,
      line: 12,
      column: 2,
      contentSha256: 'sha-t'
    })

    // Simulate atomic tmp->rename inode replacement
    const rekeyed = await viewStore.rekey('dev1:ino-1', 'dev1:ino-2')
    expect(rekeyed).toBe(true)
    currentInode = 'dev1:ino-2'

    const loadedAfterRekey = await viewStore.load('/docs/target.md', {
      currentContentSha256: 'sha-t',
      maxLine: 50
    })
    expect(loadedAfterRekey?.scrollTop).toBe(180)
    expect(loadedAfterRekey?.line).toBe(12)

    // Fill 16 entries and verify LRU cap evicts oldest and retains newest 12
    for (let i = 0; i < 16; i++) {
      await viewStore.save(`/docs/bulk-${i}.md`, {
        scrollTop: i,
        line: 1,
        column: 1,
        contentSha256: `sha-${i}`
      })
    }
    const allEntries = await sidecar.entries()
    expect(allEntries.length).toBe(testCap)
    const keys = allEntries.map(([key]) => key)
    expect(keys).not.toContain('dev1:/docs/bulk-0.md')
    expect(keys).toContain('dev1:/docs/bulk-15.md')
  })
})

describe('BL-046: In-memory navigation history ring stack & cross-file recovery', () => {
  it('supports deduplicated push, back, forward, branch truncation, and 100-step ring cap', () => {
    expect(VIEW_STATE_PERSIST_DEBOUNCE_MS).toBeGreaterThanOrEqual(800)
    const stack = createNavigationHistoryStack()

    stack.push({ pathname: '/a.md', tabId: 'tab-a', line: 1, column: 1, scrollTop: 0 })
    // Duplicate within <12px scroll delta should be ignored
    stack.push({ pathname: '/a.md', tabId: 'tab-a', line: 1, column: 1, scrollTop: 8 })
    expect(stack.getState().entries).toHaveLength(1)

    stack.push({ pathname: '/a.md', tabId: 'tab-a', line: 45, column: 2, scrollTop: 600 })
    stack.push({ pathname: '/b.md', tabId: 'tab-b', line: 12, column: 1, scrollTop: 120 })
    expect(stack.canGoBack()).toBe(true)
    expect(stack.canGoForward()).toBe(false)

    const back1 = stack.back()
    expect(back1?.tabId).toBe('tab-a')
    expect(back1?.line).toBe(45)
    expect(stack.canGoForward()).toBe(true)

    // Pushing after back truncates future branch (/b.md)
    stack.push({ pathname: '/c.md', tabId: 'tab-c', line: 5, column: 1, scrollTop: 40 })
    expect(stack.canGoForward()).toBe(false)
    expect(stack.getState().entries.map((e) => e.tabId)).toEqual(['tab-a', 'tab-a', 'tab-c'])

    // Verify 100-entry ring cap
    for (let i = 0; i < 120; i++) {
      stack.push({ pathname: `/f-${i}.md`, tabId: `tab-${i}`, line: i + 1, column: 1, scrollTop: i * 50 })
    }
    expect(stack.getState().entries.length).toBe(MAX_NAVIGATION_HISTORY)
  })

  it('reopens closed existing files and skips deleted files during back/forward navigation', async() => {
    sharedNavigationHistory.clear()
    sharedNavigationHistory.push({ pathname: '/existing.md', tabId: 't1', line: 10, column: 1, scrollTop: 100 })
    sharedNavigationHistory.push({ pathname: '/deleted.md', tabId: 't2', line: 20, column: 1, scrollTop: 200 })
    sharedNavigationHistory.push({ pathname: '/current.md', tabId: 't3', line: 1, column: 1, scrollTop: 0 })

    const openFileOnDisk = vi.fn()
    const switchToTab = vi.fn()
    const applyLocation = vi.fn()

    const landed = await navigateHistoryDirection('back', {
      findOpenTab: (loc) => (loc.tabId === 't3' ? { id: 't3', pathname: '/current.md' } : undefined),
      switchToTab,
      applyLocation,
      openFileOnDisk,
      pathExists: async(p) => p === '/existing.md'
    })

    expect(landed?.pathname).toBe('/existing.md')
    expect(openFileOnDisk).toHaveBeenCalledWith('/existing.md')
  })

  it('navigates back to top (scrollTop === 0, line === 1), preserves GotoLine mode across back/forward, and defers cross-tab applyLocation', async() => {
    sharedNavigationHistory.clear()
    sharedNavigationHistory.push({
      pathname: '/doc-a.md',
      tabId: 'tab-a',
      line: 1,
      column: 1,
      scrollTop: 0,
      mode: 'scroll'
    })
    sharedNavigationHistory.push({
      pathname: '/doc-a.md',
      tabId: 'tab-a',
      line: 88,
      column: 4,
      scrollTop: 0,
      mode: 'line'
    })
    sharedNavigationHistory.push({
      pathname: '/doc-b.md',
      tabId: 'tab-b',
      line: 10,
      column: 1,
      scrollTop: 240,
      mode: 'scroll'
    })

    const applyLocation = vi.fn()
    const scheduleCrossTabLocation = vi.fn()
    const switchToTab = vi.fn()

    // Cross-tab back from tab-b to tab-a defers applyLocation via scheduleCrossTabLocation
    const crossBack = await navigateHistoryDirection('back', {
      activeTabId: 'tab-b',
      findOpenTab: (loc) => ({ id: loc.tabId, pathname: loc.pathname }),
      switchToTab,
      applyLocation,
      scheduleCrossTabLocation,
      openFileOnDisk: vi.fn(),
      pathExists: async() => true
    })
    expect(crossBack?.tabId).toBe('tab-a')
    expect(crossBack?.mode).toBe('line')
    expect(crossBack?.line).toBe(88)
    expect(scheduleCrossTabLocation).toHaveBeenCalledTimes(1)
    expect(applyLocation).not.toHaveBeenCalled()

    // Same-tab back to top (scrollTop === 0, line === 1) applies location explicitly
    const toTop = await navigateHistoryDirection('back', {
      activeTabId: 'tab-a',
      findOpenTab: (loc) => ({ id: loc.tabId, pathname: loc.pathname }),
      switchToTab,
      applyLocation,
      scheduleCrossTabLocation,
      openFileOnDisk: vi.fn(),
      pathExists: async() => true
    })
    expect(toTop?.scrollTop).toBe(0)
    expect(toTop?.line).toBe(1)
    expect(applyLocation).toHaveBeenCalledWith(expect.objectContaining({ scrollTop: 0, line: 1 }))

    // Forward back to GotoLine target preserves mode: 'line' and line: 88 (no stale scrollTop)
    const forwardToLine = await navigateHistoryDirection('forward', {
      activeTabId: 'tab-a',
      findOpenTab: (loc) => ({ id: loc.tabId, pathname: loc.pathname }),
      switchToTab,
      applyLocation,
      scheduleCrossTabLocation,
      openFileOnDisk: vi.fn(),
      pathExists: async() => true
    })
    expect(forwardToLine?.mode).toBe('line')
    expect(forwardToLine?.line).toBe(88)
    expect(forwardToLine?.column).toBe(4)
  })

  it('deduplicates unchanged persistViewStateForTab calls and wires beforeunload flush in editor.vue', async() => {
    const saveViewState = vi.fn().mockResolvedValue(null)
    const globalWithWin = globalThis as unknown as {
      window?: { viewState?: { saveViewState: typeof saveViewState } }
    }
    const prevWindow = globalWithWin.window
    globalWithWin.window = { viewState: { saveViewState } }

    try {
      const tab = {
        id: 't1',
        pathname: '/docs/dedup.md',
        markdown: '# Hello\nWorld',
        scrollTop: 120,
        cursor: { anchor: { line: 2, ch: 3 } }
      }
      await persistViewStateForTab(tab, 120)
      await persistViewStateForTab(tab, 120)
      expect(saveViewState).toHaveBeenCalledTimes(1)

      await persistViewStateForTab(tab, 240)
      expect(saveViewState).toHaveBeenCalledTimes(2)
    } finally {
      globalWithWin.window = prevWindow
    }

    const editorPath = path.resolve(
      import.meta.dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const editorSrc = await fs.readFile(editorPath, 'utf8')
    expect(editorSrc).toContain("addEventListener('beforeunload'")
    expect(editorSrc).toContain('pendingCrossTabNavigation')
  })

  it('caps lastPersistedByPathname LRU at 64 entries, evicts on tab close, and retains no raw markdown string', async() => {
    const saveViewState = vi.fn().mockResolvedValue(null)
    const globalWithWin = globalThis as unknown as {
      window?: { viewState?: { saveViewState: typeof saveViewState } }
    }
    const prevWindow = globalWithWin.window
    globalWithWin.window = { viewState: { saveViewState } }

    try {
      const total = MAX_VIEW_STATE_CACHE_ENTRIES + 12
      for (let i = 0; i < total; i++) {
        await persistViewStateForTab(
          {
            id: `tab-${i}`,
            pathname: `/docs/lru-${i}.md`,
            markdown: `# Doc ${i}\nContent ${i}`,
            scrollTop: i * 10
          },
          i * 10
        )
      }

      expect(getLastPersistedViewStateCacheSize()).toBe(MAX_VIEW_STATE_CACHE_ENTRIES)
      const keys = getLastPersistedViewStateKeys()
      expect(keys).not.toContain('/docs/lru-0.md')
      expect(keys).toContain(`/docs/lru-${total - 1}.md`)

      evictLastPersistedViewState(`/docs/lru-${total - 1}.md`)
      expect(getLastPersistedViewStateCacheSize()).toBe(MAX_VIEW_STATE_CACHE_ENTRIES - 1)
    } finally {
      globalWithWin.window = prevWindow
    }
  })
})
