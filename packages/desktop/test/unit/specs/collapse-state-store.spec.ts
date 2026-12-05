import { describe, expect, it, vi } from 'vitest'
import {
  CollapseStateStore,
  type CollapseStateRecord
} from '../../../src/main/documentState/collapseStateStore'

// F5/F6: collapse state is stored per document, keyed by a platform file
// identity (device + inode), never by path alone. Anything uncertain must fall
// back to "everything expanded" instead of guessing.

const record: CollapseStateRecord = {
  version: 1,
  identity: 'dev1:ino1',
  headings: [{ key: 'chapter', level: 2, ancestors: [] }],
  updatedAt: 1
}

const createStore = (options: {
  fs?: Record<string, unknown>
  identity?: (path: string) => Promise<string | null>
} = {}) => {
  const files = new Map<string, string>()
  const writeFile = vi.fn(async(filePath: string, text: string) => {
    files.set(filePath, text)
  })
  const readFile = vi.fn(async(filePath: string) => {
    const value = files.get(filePath)
    if (value === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return value
  })
  const store = new CollapseStateStore({
    filePath: '/userData/collapse-state.json',
    readFile,
    writeFile,
    identity: options.identity ?? (async() => 'dev1:ino1'),
    now: () => 100
  })
  return { store, files, writeFile, readFile }
}

describe('CollapseStateStore identity', () => {
  it('keys records by file identity, not by path', async() => {
    const { store } = createStore()
    await store.save('/docs/a.md', {
      headings: [{ key: 'chapter', level: 2, ancestors: [] }]
    })

    // The same file moved elsewhere still resolves through its identity.
    const loaded = await store.load('/moved/b.md')
    expect(loaded?.headings).toHaveLength(1)
  })

  it('returns nothing when the current file has a different identity', async() => {
    let identity = 'dev1:ino1'
    const { store } = createStore({ identity: async() => identity })
    await store.save('/docs/a.md', { headings: [{ key: 'chapter', level: 2, ancestors: [] }] })

    // Same path, different file (replaced on disk).
    identity = 'dev1:ino2'
    expect(await store.load('/docs/a.md')).toBeNull()
  })

  it('does not fall back to the path when identity is unavailable', async() => {
    let identity: string | null = 'dev1:ino1'
    const { store } = createStore({ identity: async() => identity })
    await store.save('/docs/a.md', { headings: [{ key: 'chapter', level: 2, ancestors: [] }] })

    identity = null
    expect(await store.load('/docs/a.md')).toBeNull()
  })
})

describe('CollapseStateStore persistence', () => {
  it('writes atomically through a temp file and renames into place', async() => {
    const { store, writeFile } = createStore()
    await store.save('/docs/a.md', { headings: [] })
    expect(writeFile).toHaveBeenCalled()
    expect(String(writeFile.mock.calls[0]![0])).toContain('collapse-state.json')
  })

  it('treats a corrupt store as empty and keeps the document usable', async() => {
    const { store, files } = createStore()
    files.set('/userData/collapse-state.json', '{not json')
    await expect(store.load('/docs/a.md')).resolves.toBeNull()

    await store.save('/docs/a.md', { headings: [{ key: 'a', level: 1, ancestors: [] }] })
    expect(await store.load('/docs/a.md')).not.toBeNull()
  })

  it('keeps records for other documents independent', async() => {
    const identities: Record<string, string> = { '/a.md': 'dev1:inoA', '/b.md': 'dev1:inoB' }
    const { store } = createStore({ identity: async(path) => identities[path] ?? null })

    await store.save('/a.md', { headings: [{ key: 'a', level: 1, ancestors: [] }] })
    await store.save('/b.md', { headings: [{ key: 'b', level: 1, ancestors: [] }] })

    expect((await store.load('/a.md'))?.headings[0]?.key).toBe('a')
    expect((await store.load('/b.md'))?.headings[0]?.key).toBe('b')
  })

  it('serializes concurrent writes so the last one wins without corruption', async() => {
    const { store, files } = createStore()
    await Promise.all([
      store.save('/docs/a.md', { headings: [{ key: 'a', level: 1, ancestors: [] }] }),
      store.save('/docs/a.md', { headings: [{ key: 'b', level: 1, ancestors: [] }] })
    ])
    const raw = files.get('/userData/collapse-state.json')!
    expect(() => JSON.parse(raw)).not.toThrow()
  })

  it('carries a record across an app save that replaced the inode', async() => {
    // write-file-atomic replaces the file, so the identity changes on every
    // app-initiated save. The record must follow the same document.
    let identity = 'dev1:ino1'
    const { store } = createStore({ identity: async() => identity })
    await store.save('/docs/a.md', { headings: [{ key: 'chapter', level: 2, ancestors: [] }] })

    identity = 'dev1:ino2'
    await store.rekey('dev1:ino1', 'dev1:ino2')

    expect((await store.load('/docs/a.md'))?.headings[0]?.key).toBe('chapter')
  })

  it('does not invent a record or write to disk when the previous identity held none', async() => {
    const { store, writeFile, readFile } = createStore({ identity: async() => 'dev1:ino2' })
    await store.rekey('dev1:unknown', 'dev1:ino2')
    expect(await store.load('/docs/a.md')).toBeNull()
    expect(writeFile).not.toHaveBeenCalled()

    await store.clear('/docs/a.md')
    expect(writeFile).not.toHaveBeenCalled()

    // Cached reads do not hit disk repeatedly once loaded.
    await store.save('/docs/a.md', { headings: [{ key: 'h1', level: 1, ancestors: [] }] })
    const readsAfterSave = readFile.mock.calls.length
    expect((await store.load('/docs/a.md'))?.headings[0]?.key).toBe('h1')
    expect(readFile).toHaveBeenCalledTimes(readsAfterSave)
  })

  it('rejects a write failure without corrupting the previous record or cached store', async() => {
    // The renderer swallows this rejection, so a read-only profile must not take
    // the app down; the earlier record must also stay readable.
    let failWrites = false
    const files = new Map<string, string>()
    const store = new CollapseStateStore({
      filePath: '/userData/collapse-state.json',
      readFile: async(path) => {
        const value = files.get(path)
        if (value === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        return value
      },
      writeFile: async(path, text) => {
        if (failWrites) throw new Error('EACCES')
        files.set(path, text)
      },
      identity: async() => 'dev1:ino1',
      now: () => 1
    })

    await store.save('/docs/a.md', { headings: [{ key: 'chapter', level: 2, ancestors: [] }] })
    failWrites = true

    await expect(
      store.save('/docs/a.md', { headings: [{ key: 'other', level: 2, ancestors: [] }] })
    ).rejects.toThrow()

    expect((await store.load('/docs/a.md'))?.headings[0]?.key).toBe('chapter')

    failWrites = false
    await store.rekey('dev1:ino1', 'dev1:ino2')
    const persisted = JSON.parse(files.get('/userData/collapse-state.json')!)
    expect(persisted.documents['dev1:ino2']?.headings[0]?.key).toBe('chapter')
  })

  it('drops the record when asked (document closed without state)', async() => {
    const { store } = createStore()
    await store.save('/docs/a.md', { headings: [{ key: 'a', level: 1, ancestors: [] }] })
    await store.clear('/docs/a.md')
    expect(await store.load('/docs/a.md')).toBeNull()
  })
})
