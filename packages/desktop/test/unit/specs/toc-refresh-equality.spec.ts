import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, isReactive, nextTick, watch } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      electron?: {
        clipboard: { writeText: (s: string) => void }
        ipcRenderer: { send: (...a: unknown[]) => void; on: (...a: unknown[]) => void }
      }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.electron ??= {
    clipboard: { writeText: () => {} },
    ipcRenderer: { send: () => {}, on: () => {} }
  }
})

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))

import { useEditorStore } from '@/store/editor'

describe('TOC refresh equality guard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('skips rebuilding when an incremental TOC snapshot is unchanged', () => {
    const store = useEditorStore()
    const first = [{ slug: 'uid-1', githubSlug: 'intro', content: 'Intro', lvl: 1 }]
    store.UPDATE_TOC(first)
    const previousList = store.listToc
    const previousTree = store.toc

    expect(store.UPDATE_TOC([{ ...first[0] }], false)).toBe(false)
    expect(store.listToc).toBe(previousList)
    expect(store.toc).toBe(previousTree)
  })

  it('rebuilds when a scalar TOC field changes', () => {
    const store = useEditorStore()
    store.UPDATE_TOC([{ slug: 'uid-1', githubSlug: 'old', content: 'Old', lvl: 1 }])

    expect(store.UPDATE_TOC([
      { slug: 'uid-1', githubSlug: 'new', content: 'New', lvl: 1 }
    ], false)).toBe(true)
    expect(store.listToc).toEqual([
      { slug: 'uid-1', githubSlug: 'new', content: 'New', lvl: 1 }
    ])
  })

  it('stores listToc and toc as non-reactive raw arrays while top-level replacement notifies computed and watch', async() => {
    const store = useEditorStore()
    expect(isReactive(store.listToc)).toBe(false)
    expect(isReactive(store.toc)).toBe(false)

    const listLength = computed(() => store.listToc.length)
    const treeLength = computed(() => store.toc.length)
    const watched = vi.fn()
    const stop = watch(() => store.listToc, watched)

    const headings = [
      { slug: 'uid-1', githubSlug: 'intro', content: 'Intro', lvl: 1 },
      { slug: 'uid-2', githubSlug: 'details', content: 'Details', lvl: 2 }
    ]
    store.UPDATE_TOC(headings)
    await nextTick()

    expect(isReactive(store.listToc)).toBe(false)
    expect(isReactive(store.toc)).toBe(false)
    expect(isReactive(store.listToc[0])).toBe(false)
    expect(isReactive(store.toc[0])).toBe(false)
    expect(listLength.value).toBe(2)
    expect(treeLength.value).toBe(1)
    expect(watched).toHaveBeenCalledTimes(1)

    store.UPDATE_TOC([])
    await nextTick()
    expect(isReactive(store.listToc)).toBe(false)
    expect(isReactive(store.toc)).toBe(false)
    expect(listLength.value).toBe(0)
    expect(treeLength.value).toBe(0)
    expect(watched).toHaveBeenCalledTimes(2)
    stop()
  })
})
