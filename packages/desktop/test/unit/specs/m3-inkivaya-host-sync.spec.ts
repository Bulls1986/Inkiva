import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SyntheticHistory } from '@/components/editorWithTabs/syntheticHistory'
import type { EditorHostEvents, EditorHostPort, EditorTocItem } from '@/editor/EditorHostPort'
import {
  bindInkivayaHostToStore,
  DEFAULT_CONTENT_CHANGE_DEBOUNCE_MS,
  toStoreTocItems
} from '@/editor/inkivayaHostSync'

function createFakeHost(
  initialMarkdown: string,
  initialToc: EditorTocItem[],
  options: { withOutlineChange?: boolean } = {}
) {
  const { withOutlineChange = true } = options
  let markdown = initialMarkdown
  let toc = initialToc
  let snapshotCaptureCount = 0
  let snapshotReleased = 0
  const getTocSpy = vi.fn(() => toc)
  const listeners = new Map<keyof EditorHostEvents, Set<(payload: unknown) => void>>()
  const outlineListeners = new Set<(entries: readonly EditorTocItem[]) => void>()

  const host = {
    kernel: 'inkivaya' as const,
    captureSnapshot() {
      snapshotCaptureCount += 1
      return {
        docVersion: 1,
        * toUtf8Chunks() {},
        toMarkdownString: () => markdown,
        release: () => {
          snapshotReleased += 1
        }
      }
    },
    getTOC: getTocSpy,
    on<K extends keyof EditorHostEvents>(event: K, cb: (payload: EditorHostEvents[K]) => void) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(cb as (payload: unknown) => void)
      return () => {
        set?.delete(cb as (payload: unknown) => void)
      }
    },
    ...(withOutlineChange
      ? {
        onOutlineChange(cb: (entries: readonly EditorTocItem[]) => void) {
          outlineListeners.add(cb)
          return () => {
            outlineListeners.delete(cb)
          }
        }
      }
      : {})
  } as unknown as EditorHostPort

  return {
    host,
    getTocSpy,
    getSnapshotCaptureCount: () => snapshotCaptureCount,
    getSnapshotReleaseCount: () => snapshotReleased,
    emitContentChange(nextMarkdown: string, nextToc?: EditorTocItem[]) {
      markdown = nextMarkdown
      if (nextToc) toc = nextToc
      const set = listeners.get('content-change')
      if (!set) return
      for (const fn of set) fn({ docVersion: 2 })
    },
    emitOutlineChange(nextToc: EditorTocItem[]) {
      toc = nextToc
      for (const fn of outlineListeners) fn(nextToc)
    }
  }
}

describe('M3-Stream B Phase 2: bindInkivayaHostToStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('converts EditorTocItem entries with githubSlug preserved', () => {
    expect(
      toStoreTocItems([{ content: 'Alpha', lvl: 2, slug: 'alpha', blockIndex: 3 }])
    ).toEqual([{ content: 'Alpha', lvl: 2, slug: 'alpha', githubSlug: 'alpha', blockIndex: 3 }])
  })

  it('coalesces 20 rapid content-change events off the typing hot path and skips redundant getTOC', () => {
    const initialToc: EditorTocItem[] = [
      { content: 'A', lvl: 1, slug: 'a', blockIndex: 0 },
      { content: 'B', lvl: 2, slug: 'b', blockIndex: 2 }
    ]
    const fake = createFakeHost('# A\n\n## B\n', initialToc)
    const onContentChange = vi.fn()
    const onUpdateToc = vi.fn()
    const computeWordCount = vi.fn((md: string) => ({
      word: md.trim().split(/\s+/).length,
      character: md.length,
      paragraph: 1,
      all: md.length
    }))

    const handle = bindInkivayaHostToStore({
      host: fake.host,
      getCurrentFileId: () => 'tab-1',
      onContentChange,
      onUpdateToc,
      computeWordCount
    })

    // Initial mount pushes TOC with force=true
    expect(onUpdateToc).toHaveBeenCalledTimes(1)
    expect(onUpdateToc).toHaveBeenCalledWith(toStoreTocItems(initialToc), true)
    expect(fake.getTocSpy).toHaveBeenCalledTimes(1)

    // 20 rapid keystrokes: zero synchronous snapshot/wordCount/getTOC work
    for (let i = 1; i <= 20; i += 1) {
      fake.emitContentChange(`# A\n\nkeystroke ${i}\n`)
    }
    expect(fake.getSnapshotCaptureCount()).toBe(0)
    expect(computeWordCount).toHaveBeenCalledTimes(0)
    expect(onContentChange).toHaveBeenCalledTimes(0)
    expect(fake.getTocSpy).toHaveBeenCalledTimes(1)

    // After trailing debounce window, exactly one snapshot is captured and released
    vi.advanceTimersByTime(DEFAULT_CONTENT_CHANGE_DEBOUNCE_MS)
    expect(fake.getSnapshotCaptureCount()).toBe(1)
    expect(fake.getSnapshotReleaseCount()).toBe(1)
    expect(computeWordCount).toHaveBeenCalledTimes(1)
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(onContentChange).toHaveBeenCalledWith({
      id: 'tab-1',
      markdown: '# A\n\nkeystroke 20\n',
      wordCount: expect.objectContaining({ word: 4 }),
      preserveTrailingNewlines: true
    })
    // onOutlineChange handles incremental TOC updates, so getTOC is not re-run
    expect(fake.getTocSpy).toHaveBeenCalledTimes(1)

    // Live outline change updates TOC with force=false
    fake.emitOutlineChange([{ content: 'Renamed', lvl: 1, slug: 'renamed', blockIndex: 0 }])
    expect(onUpdateToc).toHaveBeenLastCalledWith(
      [{ content: 'Renamed', lvl: 1, slug: 'renamed', githubSlug: 'renamed', blockIndex: 0 }],
      false
    )

    handle.dispose()
  })

  it('flush() synchronously emits pending edits without double-firing and dispose() cancels pending timers', () => {
    const fake = createFakeHost('# Start\n', [{ content: 'Start', lvl: 1, slug: 'start', blockIndex: 0 }])
    const onContentChange = vi.fn()
    const onUpdateToc = vi.fn()
    const computeWordCount = vi.fn((md: string) => ({
      word: md.trim().split(/\s+/).length,
      character: md.length,
      paragraph: 1,
      all: md.length
    }))

    const handle = bindInkivayaHostToStore({
      host: fake.host,
      getCurrentFileId: () => 'tab-2',
      onContentChange,
      onUpdateToc,
      computeWordCount,
      debounceMs: 200
    })

    // Typing followed by explicit flush (e.g. save / tab switch)
    fake.emitContentChange('# Flushed\n')
    expect(fake.getSnapshotCaptureCount()).toBe(0)

    handle.flush()
    expect(fake.getSnapshotCaptureCount()).toBe(1)
    expect(fake.getSnapshotReleaseCount()).toBe(1)
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(onContentChange).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'tab-2', markdown: '# Flushed\n' })
    )

    // Advancing past the debounce window must not fire again
    vi.advanceTimersByTime(500)
    expect(fake.getSnapshotCaptureCount()).toBe(1)
    expect(onContentChange).toHaveBeenCalledTimes(1)

    // Dispose cancels pending timer and unsubscribes all listeners
    fake.emitContentChange('# Pending before dispose\n')
    handle.dispose()
    vi.advanceTimersByTime(500)
    expect(fake.getSnapshotCaptureCount()).toBe(1)
    expect(onContentChange).toHaveBeenCalledTimes(1)

    fake.emitContentChange('# After dispose\n')
    fake.emitOutlineChange([])
    vi.advanceTimersByTime(500)
    handle.flush()
    expect(fake.getSnapshotCaptureCount()).toBe(1)
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(onUpdateToc).toHaveBeenCalledTimes(1)
  })

  it('includes toc in debounced payload when host does not expose onOutlineChange', () => {
    const initialToc: EditorTocItem[] = [{ content: 'A', lvl: 1, slug: 'a', blockIndex: 0 }]
    const updatedToc: EditorTocItem[] = [{ content: 'B', lvl: 1, slug: 'b', blockIndex: 0 }]
    const fake = createFakeHost('# A\n', initialToc, { withOutlineChange: false })
    const onContentChange = vi.fn()
    const onUpdateToc = vi.fn()

    const handle = bindInkivayaHostToStore({
      host: fake.host,
      getCurrentFileId: () => 'tab-3',
      onContentChange,
      onUpdateToc,
      computeWordCount: (md) => ({ word: 1, character: md.length, paragraph: 1, all: md.length })
    })

    fake.emitContentChange('# B\n', updatedToc)
    expect(onContentChange).toHaveBeenCalledTimes(0)

    vi.advanceTimersByTime(DEFAULT_CONTENT_CHANGE_DEBOUNCE_MS)
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(onContentChange).toHaveBeenCalledWith({
      id: 'tab-3',
      markdown: '# B\n',
      wordCount: { word: 1, character: 4, paragraph: 1, all: 4 },
      toc: toStoreTocItems(updatedToc),
      preserveTrailingNewlines: true
    })

    handle.dispose()
  })

  it('emits synthetic history so undoing back to baseline restores id 0 while divergent edits get new ids', () => {
    const tracker = new SyntheticHistory('alpha\n')
    const fake = createFakeHost('alpha\n', [])
    const onContentChange = vi.fn()

    const handle = bindInkivayaHostToStore({
      host: fake.host,
      getCurrentFileId: () => 'tab-dirty',
      onContentChange,
      onUpdateToc: vi.fn(),
      computeWordCount: (md) => ({ word: 1, character: md.length, paragraph: 1, all: md.length }),
      buildHistory: (_id, markdown) => tracker.build(markdown)
    })

    // 1. User edit -> monotonic id 1 (dirty vs lastSavedHistoryId=0)
    fake.emitContentChange('alpha MARKERA\n')
    handle.flush()
    expect(onContentChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'tab-dirty',
        markdown: 'alpha MARKERA\n',
        history: expect.objectContaining({
          index: 0,
          lastEditIndex: 0,
          lastInitIndex: -1,
          stack: [expect.objectContaining({ id: 1 })]
        })
      })
    )

    // 2. Undo back to saved baseline (even with different trailing newlines) -> id 0 (clean)
    fake.emitContentChange('alpha')
    handle.flush()
    expect(onContentChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'tab-dirty',
        markdown: 'alpha',
        history: expect.objectContaining({
          lastEditIndex: 0,
          stack: [expect.objectContaining({ id: 0 })]
        })
      })
    )

    // 3. Divergent re-edit -> brand new monotonic id 2 (never reuses id 1)
    fake.emitContentChange('alpha MARKERB\n')
    handle.flush()
    expect(onContentChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'tab-dirty',
        markdown: 'alpha MARKERB\n',
        history: expect.objectContaining({
          lastEditIndex: 0,
          stack: [expect.objectContaining({ id: 2 })]
        })
      })
    )

    handle.dispose()
  })

  it('wires SyntheticHistory baseline, buildHistory and scheduleEditorMilestones in Inkivaya branch of editor.vue', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const source = readFileSync(editorVuePath, 'utf8')
    const start = source.indexOf("if (activeKernel === 'inkivaya') {")
    const end = source.indexOf('onBeforeUnmount(() => {', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const branch = source.slice(start, end)
    expect(branch).toContain('resetSyntheticHistory(activeInkivayaTabId,')
    expect(branch).toContain('buildHistory:')
    expect(branch).toContain('scheduleEditorMilestones(performanceDocumentId, true)')
    expect(source).toContain('el.style.fontFamily = resolveEditorFont(editorFontFamily.value)')
  })
})
