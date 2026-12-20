import { describe, expect, it, vi } from 'vitest'
import type { EditorHostEvents, EditorHostPort, EditorTocItem } from '@/editor/EditorHostPort'
import { bindInkivayaHostToStore, toStoreTocItems } from '@/editor/inkivayaHostSync'

function createFakeHost(initialMarkdown: string, initialToc: EditorTocItem[]) {
  let markdown = initialMarkdown
  let toc = initialToc
  let snapshotReleased = 0
  const listeners = new Map<keyof EditorHostEvents, Set<(payload: unknown) => void>>()
  const outlineListeners = new Set<(entries: readonly EditorTocItem[]) => void>()

  const host = {
    kernel: 'inkivaya' as const,
    captureSnapshot() {
      return {
        docVersion: 1,
        * toUtf8Chunks() {},
        toMarkdownString: () => markdown,
        release: () => {
          snapshotReleased += 1
        }
      }
    },
    getTOC: () => toc,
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
    onOutlineChange(cb: (entries: readonly EditorTocItem[]) => void) {
      outlineListeners.add(cb)
      return () => {
        outlineListeners.delete(cb)
      }
    }
  } as unknown as EditorHostPort & {
    onOutlineChange: (cb: (entries: readonly EditorTocItem[]) => void) => () => void
  }

  return {
    host,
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
  it('converts EditorTocItem entries with githubSlug preserved', () => {
    expect(
      toStoreTocItems([{ content: 'Alpha', lvl: 2, slug: 'alpha', blockIndex: 3 }])
    ).toEqual([{ content: 'Alpha', lvl: 2, slug: 'alpha', githubSlug: 'alpha', blockIndex: 3 }])
  })

  it('syncs initial TOC on mount, forwards content-change and outline-change, releases snapshots, and cleans up', () => {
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

    const dispose = bindInkivayaHostToStore({
      host: fake.host,
      getCurrentFileId: () => 'tab-1',
      onContentChange,
      onUpdateToc,
      computeWordCount
    })

    // Initial mount pushes TOC with force=true
    expect(onUpdateToc).toHaveBeenCalledTimes(1)
    expect(onUpdateToc).toHaveBeenCalledWith(toStoreTocItems(initialToc), true)

    // Content change captures snapshot, releases it, forwards markdown + wordCount + toc
    const updatedToc: EditorTocItem[] = [
      { content: 'A edited', lvl: 1, slug: 'a-edited', blockIndex: 0 }
    ]
    fake.emitContentChange('# A edited\n\nbody\n', updatedToc)

    expect(fake.getSnapshotReleaseCount()).toBe(1)
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(onContentChange).toHaveBeenCalledWith({
      id: 'tab-1',
      markdown: '# A edited\n\nbody\n',
      wordCount: expect.objectContaining({ word: 4 }),
      toc: toStoreTocItems(updatedToc),
      preserveTrailingNewlines: true
    })

    // Live outline change updates TOC with force=false
    fake.emitOutlineChange([{ content: 'Renamed', lvl: 1, slug: 'renamed', blockIndex: 0 }])
    expect(onUpdateToc).toHaveBeenLastCalledWith(
      [{ content: 'Renamed', lvl: 1, slug: 'renamed', githubSlug: 'renamed', blockIndex: 0 }],
      false
    )

    // Dispose unsubscribes all listeners
    dispose()
    fake.emitContentChange('# After dispose\n')
    fake.emitOutlineChange([])
    expect(onContentChange).toHaveBeenCalledTimes(1)
    expect(onUpdateToc).toHaveBeenCalledTimes(2)
  })
})
