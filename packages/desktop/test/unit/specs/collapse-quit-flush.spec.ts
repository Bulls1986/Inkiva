import { describe, expect, it, vi } from 'vitest'
import { CollapseStateStore } from '../../../src/main/documentState/collapseStateStore'
import {
  flushStagedCollapseWrites,
  stageCollapseFlush
} from '../../../src/main/documentState/collapseStateService'

// D10-D12: the quit flush has three boundaries that the earlier heads got wrong.
//  - a fresh profile has no state file yet, and quitting must still write it;
//  - a staged write made before a newer save must not overwrite that save;
//  - a staged write is keyed by path, so a replacement at the same path must not
//    receive the previous document's headings.

type Heading = { key: string, level: number, text?: string, collapsed?: boolean, ancestors: string[] }

const createStore = (options: { identity?: () => string | null, now?: () => number } = {}) => {
  const files = new Map<string, string>()
  const read = (path: string) => {
    const value = files.get(path)
    if (value === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return value
  }
  const store = new CollapseStateStore({
    filePath: '/userData/collapse-state.json',
    readFile: async(path) => read(path),
    writeFile: async(path, text) => {
      files.set(path, text)
    },
    identity: async() => options.identity ? options.identity() : 'dev1:ino1',
    now: options.now ?? (() => 100),
    sync: {
      readFile: read,
      writeFile: (path, text) => {
        files.set(path, text)
      },
      identity: () => (options.identity ? options.identity() : 'dev1:ino1')
    }
  })
  return { store, files }
}

const stored = (files: Map<string, string>) => {
  const raw = files.get('/userData/collapse-state.json')
  return raw ? JSON.parse(raw) : null
}

describe('quit flush when the state file does not exist yet', () => {
  it('writes the record instead of dropping it', async() => {
    const { store, files } = createStore()
    const headings: Heading[] = [{ key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }]

    expect(store.mergeSync('/docs/a.md', headings, { stagedAt: 10 })).toBe(true)
    expect(stored(files)?.documents['dev1:ino1']?.headings).toEqual([
      { key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }
    ])
  })
})

describe('quit flush against a newer save', () => {
  it('keeps the newer saved state instead of applying the older staged write', async() => {
    const { store, files } = createStore({ now: () => 100 })
    await store.save('/docs/a.md', {
      headings: [{ key: 'installation', level: 2, text: 'Installation', collapsed: false, ancestors: [] }]
    })

    const merged = store.mergeSync('/docs/a.md', [
      { key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }
    ], { stagedAt: 10 })

    expect(merged).toBe(false)
    expect(stored(files)?.documents['dev1:ino1']?.headings[0].collapsed).toBe(false)
  })

  it('still merges a staged write newer than the saved state', async() => {
    const { store, files } = createStore({ now: () => 100 })
    await store.save('/docs/a.md', {
      headings: [{ key: 'installation', level: 2, text: 'Installation', collapsed: false, ancestors: [] }]
    })

    const merged = store.mergeSync('/docs/a.md', [
      { key: 'usage', level: 2, text: 'Usage', collapsed: true, ancestors: [] }
    ], { stagedAt: 200 })

    expect(merged).toBe(true)
    const headings = stored(files)?.documents['dev1:ino1']?.headings ?? []
    expect(headings.map((heading: Heading) => heading.text)).toEqual(['Installation', 'Usage'])
  })
})

describe('stageCollapseFlush identity binding', () => {
  it('drops the staged headings when the file was replaced at the same path', () => {
    const mergeSync = vi.fn(() => true)
    stageCollapseFlush('/docs/a.md', [
      { key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }
    ], { identitySync: () => 'dev1:ino1', now: () => 10 })

    flushStagedCollapseWrites({ store: { mergeSync } as never, identitySync: () => 'dev1:ino2' })

    expect(mergeSync).not.toHaveBeenCalled()
  })

  it('merges with the staged identity and timestamp when the file is unchanged', () => {
    const mergeSync = vi.fn(() => true)
    stageCollapseFlush('/docs/a.md', [
      { key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }
    ], { identitySync: () => 'dev1:ino1', now: () => 10 })

    flushStagedCollapseWrites({ store: { mergeSync } as never, identitySync: () => 'dev1:ino1' })

    expect(mergeSync).toHaveBeenCalledWith(
      '/docs/a.md',
      [{ key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }],
      { identity: 'dev1:ino1', stagedAt: 10 }
    )
  })

  it('drops the staged headings when the identity cannot be confirmed', () => {
    const mergeSync = vi.fn(() => true)
    stageCollapseFlush('/docs/a.md', [
      { key: 'installation', level: 2, text: 'Installation', collapsed: true, ancestors: [] }
    ], { identitySync: () => 'dev1:ino1', now: () => 10 })

    flushStagedCollapseWrites({ store: { mergeSync } as never, identitySync: () => null })

    expect(mergeSync).not.toHaveBeenCalled()
  })
})
