import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => {
  const sendSpy = vi.fn()
  const emitSpy = vi.fn()
  const onHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const w = globalThis as unknown as { window?: Record<string, unknown> }
  w.window ??= {}
  w.window.path = {
    sep: '/',
    dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '/',
    basename: (p: string) => p.split('/').pop() || p,
    join: (...parts: string[]) => parts.join('/')
  }
  w.window.fileUtils = { isSamePathSync: (a: string, b: string) => a === b }
  w.window.documentEncryption = { lockDocument: vi.fn(async() => undefined) }
  w.window.lightboxRedact = { clearTab: vi.fn(async() => undefined) }
  w.window.electron = {
    process: { platform: 'darwin', env: {} },
    clipboard: { writeText: vi.fn() },
    shell: { showItemInFolder: vi.fn() },
    ipcRenderer: {
      send: sendSpy,
      on: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        onHandlers.set(channel, handler)
      }),
      invoke: vi.fn(async() => undefined)
    }
  }
  return { sendSpy, emitSpy, onHandlers }
})

vi.mock('@/bus', () => ({
  default: {
    on: vi.fn(),
    off: vi.fn(),
    emit: mocks.emitSpy
  }
}))

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn() }
}))

vi.mock('@/i18n', () => ({
  t: (k: string) => k,
  getCurrentLanguage: () => 'zh-CN'
}))

import { useEditorStore } from '@/store/editor'
import type { IFileState } from '@shared/types/files'

const makeTab = (overrides: Partial<IFileState> = {}): IFileState => ({
  id: 'tab-1',
  filename: 'doc1.md',
  pathname: '/tmp/doc1.md',
  markdown: '# Content',
  isSaved: false,
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf',
  adjustLineEndingOnSave: false,
  trimTrailingNewline: 0,
  history: { stack: [], index: -1 },
  cursor: null,
  wordCount: { paragraph: 1, word: 1, character: 9, all: 9 },
  searchMatches: { index: -1, matches: [], value: '' },
  scrollTop: 0,
  muyaIndexCursor: null,
  notifications: [],
  ...overrides
})

describe('BL-145 editor store runtime behavior', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.sendSpy.mockClear()
    mocks.emitSpy.mockClear()
  })

  it('batches unsaved tabs in CLOSE_ALL_TABS and CLOSE_OTHER_TABS', () => {
    const store = useEditorStore()
    const clean = makeTab({ id: 't-clean', filename: 'clean.md', pathname: '/tmp/clean.md', isSaved: true })
    const dirty1 = makeTab({ id: 't-d1', filename: 'd1.md', pathname: '/tmp/d1.md', isSaved: false })
    const dirty2 = makeTab({ id: 't-d2', filename: 'untitled', pathname: '', isSaved: false })
    store.tabs = [clean, dirty1, dirty2]
    store.currentFile = clean

    store.CLOSE_OTHER_TABS(clean)
    expect(store.unsavedCloseModalState?.files.map((f) => f.id)).toEqual(['t-d1', 't-d2'])

    store.CLOSE_UNSAVED_CLOSE_MODAL()
    store.CLOSE_ALL_TABS()
    expect(store.tabs.map((t) => t.id)).toEqual(['t-d1', 't-d2'])
    expect(store.unsavedCloseModalState?.files.map((f) => f.id)).toEqual(['t-d1', 't-d2'])
  })

  it('routes RESOLVE_UNSAVED_CLOSE_MODAL save to save-and-close for bound files and save-as for untitled', () => {
    const store = useEditorStore()
    const bound = makeTab({ id: 't-bound', filename: 'bound.md', pathname: '/tmp/bound.md', isSaved: false })
    const untitled = makeTab({ id: 't-untitled', filename: 'untitled', pathname: '', isSaved: false })
    store.tabs = [bound, untitled]
    store.currentFile = bound
    store.OPEN_UNSAVED_CLOSE_MODAL([bound, untitled])

    store.RESOLVE_UNSAVED_CLOSE_MODAL('save', ['t-bound', 't-untitled'])
    const saveAndCloseCall = mocks.sendSpy.mock.calls.find(([ch]) => ch === 'mt::save-and-close-tabs')
    expect(saveAndCloseCall).toBeTruthy()
    expect((saveAndCloseCall?.[1] as Array<{ id: string }>).map((f) => f.id)).toEqual(['t-bound'])

    const saveAsCall = mocks.sendSpy.mock.calls.find(([ch]) => ch === 'mt::response-file-save-as')
    expect(saveAsCall).toBeTruthy()
    expect(saveAsCall?.[1]).toBe('t-untitled')
    expect(store.unsavedCloseModalState).toBeNull()
  })

  it('_lockTabForExternalEncryption clears active editor plaintext, TOC and saving flag', () => {
    const store = useEditorStore()
    const tab = makeTab({ id: 't-enc', filename: 'secret.md', pathname: '/tmp/secret.md', markdown: 'sensitive', isSaved: true })
    store.tabs = [tab]
    store.currentFile = tab
    store.savingByTabId[tab.id] = true
    store.listToc = [{ slug: 'h1', content: 'Secret', lvl: 1, seen: 0, i: 0 }]
    store.toc = [{ parent: null, lvl: 1, label: 'Secret', slug: 'h1', githubSlug: 'h1', children: [] }]
    store.activeTocSlug = 'h1'

    store._lockTabForExternalEncryption(tab)

    expect(tab.isEncrypted).toBe(true)
    expect(tab.isLocked).toBe(true)
    expect(tab.markdown).toBe('')
    expect(tab.isSaved).toBe(true)
    expect(store.savingByTabId[tab.id]).toBeUndefined()
    expect(store.listToc).toEqual([])
    expect(store.toc).toEqual([])
    expect(store.activeTocSlug).toBeNull()
    expect(mocks.emitSpy).toHaveBeenCalledWith(
      'file-changed',
      expect.objectContaining({ id: 't-enc', markdown: '', isReload: true })
    )
  })
})
