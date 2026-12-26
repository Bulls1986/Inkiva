import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionManifestStore } from '../../../src/main/session/sessionManifestStore'
import { DraftStore } from '../../../src/main/session/draftStore'
import { migrateLegacyRecoveryStores } from '../../../src/main/session/recoveryMigration'
import { formatEncryptedEnvelope } from '../../../src/shared/encryption/documentEncryptionFormat'
import type { SessionManifestV2 } from '../../../src/shared/types/ipc'

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

const createDeferred = <T = void>(): Deferred<T> => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

const tempDirs: string[] = []

const makeTempDir = async(): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-session-v2-'))
  tempDirs.push(dir)
  return dir
}

const fileExists = async(filePath: string): Promise<boolean> => {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

afterEach(async() => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
  vi.restoreAllMocks()
})

describe('SessionManifestStore (V2)', () => {
  it('writes lightweight manifest without markdown, history, or blocks and increments revision monotonically', async() => {
    const baseDir = await makeTempDir()
    const store = new SessionManifestStore(baseDir)

    const first = await store.commit('win-1', {
      activeId: 'doc-a',
      tabs: [
        {
          id: 'doc-a',
          pathname: '/docs/A.md',
          pinned: true,
          sourceCodeMode: true,
          // @ts-expect-error verifying runtime stripping of heavy fields
          markdown: 'SECRET BODY MUST NOT BE IN MANIFEST',
          history: { stack: [{ id: 1 }], index: 0 },
          blocks: [{ type: 'p', text: 'heavy' }]
        }
      ],
      retainedDraftIds: [],
      project: { rootDirectory: '/docs' },
      layout: { focus: false, typewriter: true }
    })

    expect(first.version).toBe(2)
    expect(first.windowId).toBe('win-1')
    expect(first.revision).toBe(1)

    const raw = await fs.readFile(store.getManifestPath('win-1'), 'utf8')
    expect(raw).not.toContain('SECRET BODY MUST NOT BE IN MANIFEST')
    expect(raw).not.toContain('"history"')
    expect(raw).not.toContain('"blocks"')

    const parsed = JSON.parse(raw) as SessionManifestV2
    expect(parsed.tabs[0]).toEqual({
      id: 'doc-a',
      pathname: '/docs/A.md',
      pinned: true,
      sourceCodeMode: true
    })

    const second = await store.commit('win-1', {
      activeId: 'doc-b',
      tabs: [
        { id: 'doc-a', pathname: '/docs/A.md' },
        { id: 'doc-b', pathname: '/docs/B.md' }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    expect(second.revision).toBe(2)

    const readBack = await store.read('win-1')
    expect(readBack?.revision).toBe(2)
    expect(readBack?.activeId).toBe('doc-b')
  })

  it('rejects path-traversal windowId and tolerates corrupt manifest on read', async() => {
    const baseDir = await makeTempDir()
    const store = new SessionManifestStore(baseDir)

    await expect(
      store.commit('../escape', {
        activeId: null,
        tabs: [],
        retainedDraftIds: [],
        project: null,
        layout: null
      })
    ).rejects.toThrow()

    const manifestPath = store.getManifestPath('corrupt-win')
    await fs.mkdir(path.dirname(manifestPath), { recursive: true })
    await fs.writeFile(manifestPath, '{broken json', 'utf8')
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await store.read('corrupt-win')
    expect(result).toBeNull()
    expect(consoleErr).toHaveBeenCalled()
  })
})

describe('DraftStore (V2)', () => {
  it('writes zero manifest updates and zero other-document drafts during high-frequency edits to A', async() => {
    const baseDir = await makeTempDir()
    const manifestWrites: string[] = []
    const draftWrites: string[] = []

    const manifestStore = new SessionManifestStore(baseDir, {
      writeAtomic: async(targetPath, payload) => {
        manifestWrites.push(targetPath)
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, payload, 'utf8')
      }
    })

    const draftStore = new DraftStore(baseDir, {
      writeTempFile: async(tmpPath, payload) => {
        draftWrites.push(tmpPath)
        await fs.mkdir(path.dirname(tmpPath), { recursive: true })
        await fs.writeFile(tmpPath, payload, 'utf8')
      }
    })

    await manifestStore.commit('win-1', {
      activeId: 'doc-a',
      tabs: [
        { id: 'doc-a', pathname: '/docs/A.md' },
        { id: 'doc-b', pathname: '/docs/B.md' }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    manifestWrites.length = 0

    for (let rev = 1; rev <= 20; rev++) {
      const res = await draftStore.save('win-1', {
        documentId: 'doc-a',
        generation: 1,
        revision: rev,
        pathname: '/docs/A.md',
        markdown: `Draft A rev ${rev}`,
        encoding: 'utf8',
        lineEnding: 'lf'
      })
      expect(res.status).toBe('committed')
    }

    expect(manifestWrites.length).toBe(0)
    expect(draftWrites.every((p) => p.includes('doc-a.json'))).toBe(true)
    expect(draftWrites.some((p) => p.includes('doc-b.json'))).toBe(false)
    expect((await draftStore.read('win-1', 'doc-a'))?.markdown).toBe('Draft A rev 20')
  })

  it('prevents slow in-flight draft A write (>3.5s) from resurrecting closed tab B on resolve, reject, and quit timeout (FU-658-02)', async() => {
    for (const outcome of ['resolve', 'reject', 'timeout'] as const) {
      const baseDir = await makeTempDir()
      const gate = createDeferred<void>()
      const started = createDeferred<void>()

      const manifestStore = new SessionManifestStore(baseDir)
      const draftStore = new DraftStore(baseDir, {
        writeTempFile: async(tmpPath, payload) => {
          await fs.mkdir(path.dirname(tmpPath), { recursive: true })
          if (tmpPath.includes('doc-a.json')) {
            started.resolve()
            await gate.promise
          }
          await fs.writeFile(tmpPath, payload, 'utf8')
        }
      })

      await manifestStore.commit('win-1', {
        activeId: 'doc-a',
        tabs: [
          { id: 'doc-a', pathname: '/docs/A.md' },
          { id: 'doc-b', pathname: '/docs/B.md' }
        ],
        retainedDraftIds: [],
        project: null,
        layout: null
      })

      const slowSave = draftStore.save('win-1', {
        documentId: 'doc-a',
        generation: 1,
        revision: 1,
        pathname: '/docs/A.md',
        markdown: 'Slow A edit',
        encoding: 'utf8',
        lineEnding: 'lf'
      }, { mustPersist: true })
      await started.promise

      // Immediately close B and commit manifest with only A.
      await draftStore.discard('win-1', 'doc-b')
      await manifestStore.commit('win-1', {
        activeId: 'doc-a',
        tabs: [{ id: 'doc-a', pathname: '/docs/A.md' }],
        retainedDraftIds: [],
        project: null,
        layout: null
      })

      if (outcome === 'resolve') {
        // Simulate late resolution after >3.5s
        await new Promise((resolve) => setTimeout(resolve, 20))
        gate.resolve()
        await slowSave
      } else if (outcome === 'reject') {
        gate.reject(new Error('late disk failure'))
        await expect(slowSave).rejects.toThrow('late disk failure')
      } else {
        const drainResult = await draftStore.drain(80, {
          windowId: 'win-1',
          commitManifest: async() => {
            const m = await manifestStore.read('win-1')
            return m !== null
          }
        })
        expect(drainResult.manifestCommitted).toBe(true)
        expect(drainResult.timedOutIds).toEqual(['doc-a'])
        // Let the dangling promise settle cleanly after drain timeout.
        gate.resolve()
        await slowSave.catch(() => {})
      }

      const finalManifest = await manifestStore.read('win-1')
      expect(finalManifest?.tabs.map((t) => t.id)).toEqual(['doc-a'])
      expect(finalManifest?.retainedDraftIds).toEqual([])
      expect(await draftStore.read('win-1', 'doc-b')).toBeNull()
    }
  })

  it('blocks late write from old generation after discard and reopen (generation + revision lock)', async() => {
    const baseDir = await makeTempDir()
    const oldWriteGate = createDeferred<void>()
    const oldWriteStarted = createDeferred<void>()
    let firstWrite = true

    const draftStore = new DraftStore(baseDir, {
      writeTempFile: async(tmpPath, payload) => {
        await fs.mkdir(path.dirname(tmpPath), { recursive: true })
        await fs.writeFile(tmpPath, payload, 'utf8')
        if (firstWrite) {
          firstWrite = false
          oldWriteStarted.resolve()
          await oldWriteGate.promise
        }
      }
    })

    const gen1 = draftStore.reopen('win-1', 'doc-b')
    const staleWrite = draftStore.save('win-1', {
      documentId: 'doc-b',
      generation: gen1,
      revision: 1,
      pathname: '/docs/B.md',
      markdown: 'STALE GEN 1',
      encoding: 'utf8',
      lineEnding: 'lf'
    })
    await oldWriteStarted.promise

    // Discard B -> advances generation
    const discardedGen = await draftStore.discard('win-1', 'doc-b')
    expect(discardedGen).toBeGreaterThan(gen1)

    // Reopen B with new generation and write fresh draft
    const gen3 = draftStore.reopen('win-1', 'doc-b')
    expect(gen3).toBeGreaterThan(discardedGen)
    const freshRes = await draftStore.save('win-1', {
      documentId: 'doc-b',
      generation: gen3,
      revision: 1,
      pathname: '/docs/B.md',
      markdown: 'FRESH GEN 3',
      encoding: 'utf8',
      lineEnding: 'lf'
    })
    expect(freshRes.status).toBe('committed')

    // Now let stale gen1 write finish -> must NOT overwrite gen3!
    oldWriteGate.resolve()
    const staleRes = await staleWrite
    expect(staleRes.status).toBe('stale')

    const persisted = await draftStore.read('win-1', 'doc-b')
    expect(persisted?.generation).toBe(gen3)
    expect(persisted?.markdown).toBe('FRESH GEN 3')
  })

  it('prevents plaintext draft writes for encrypted documents and preserves existing draft on ENOSPC', async() => {
    const baseDir = await makeTempDir()
    let failWithEnospc = false

    const draftStore = new DraftStore(baseDir, {
      writeTempFile: async(tmpPath, payload) => {
        if (failWithEnospc) {
          const err = new Error('No space left on device') as NodeJS.ErrnoException
          err.code = 'ENOSPC'
          throw err
        }
        await fs.mkdir(path.dirname(tmpPath), { recursive: true })
        await fs.writeFile(tmpPath, payload, 'utf8')
      }
    })

    const encryptedEnvelope = formatEncryptedEnvelope({
      salt: Buffer.alloc(16, 1),
      iv: Buffer.alloc(12, 2),
      tag: Buffer.alloc(16, 3),
      ciphertext: Buffer.from('cipher')
    })

    const encRes1 = await draftStore.save('win-1', {
      documentId: 'enc-1',
      generation: 1,
      revision: 1,
      pathname: '/docs/secret.md',
      markdown: 'TOP SECRET PLAINTEXT',
      isEncrypted: true
    })
    const encRes2 = await draftStore.save('win-1', {
      documentId: 'enc-2',
      generation: 1,
      revision: 1,
      pathname: '/docs/secret2.md',
      markdown: encryptedEnvelope
    })

    expect(encRes1.status).toBe('skipped-encrypted')
    expect(encRes2.status).toBe('skipped-encrypted')
    expect(await fileExists(draftStore.getDraftPath('win-1', 'enc-1'))).toBe(false)
    expect(await fileExists(draftStore.getDraftPath('win-1', 'enc-2'))).toBe(false)

    // Save valid draft first, then simulate ENOSPC on subsequent edit
    await draftStore.save('win-1', {
      documentId: 'doc-c',
      generation: 1,
      revision: 1,
      pathname: '/docs/C.md',
      markdown: 'Committed v1'
    })
    failWithEnospc = true
    await expect(
      draftStore.save('win-1', {
        documentId: 'doc-c',
        generation: 1,
        revision: 2,
        pathname: '/docs/C.md',
        markdown: 'Failed v2'
      })
    ).rejects.toThrow(/No space left/)
    expect((await draftStore.read('win-1', 'doc-c'))?.markdown).toBe('Committed v1')
  })

  it('invalidates only saved revisions and never drops a newer unsaved edit', async() => {
    const baseDir = await makeTempDir()
    const draftStore = new DraftStore(baseDir)

    await draftStore.save('win-1', {
      documentId: 'doc-a',
      generation: 1,
      revision: 3,
      pathname: '/docs/A.md',
      markdown: 'unsaved rev 3'
    })

    await draftStore.invalidateSaved('win-1', 'doc-a', 2)
    expect((await draftStore.read('win-1', 'doc-a'))?.markdown).toBe('unsaved rev 3')

    await draftStore.invalidateSaved('win-1', 'doc-a', 3)
    expect(await draftStore.read('win-1', 'doc-a')).toBeNull()
  })
})

describe('recoveryMigration (V1 -> V2)', () => {
  it('migrates root-level tabs, wrapped editor.tabs, retainedRecoveryTabs, and untitled drafts while leaving legacy files untouched', async() => {
    const baseDir = await makeTempDir()
    const rootLegacyPath = path.join(baseDir, 'win-root_editor_buffer_store.json')
    const wrappedLegacyPath = path.join(baseDir, 'win-wrapped_editor_buffer_store.json')
    const corruptLegacyPath = path.join(baseDir, 'win-corrupt_editor_buffer_store.json')

    await fs.writeFile(
      rootLegacyPath,
      JSON.stringify({
        version: 1,
        currentFileId: 'doc-u',
        tabs: [
          {
            id: 'doc-a',
            pathname: '/docs/A.md',
            markdown: 'saved body',
            isSaved: true,
            pinned: true
          },
          {
            id: 'doc-u',
            pathname: '',
            filename: 'Untitled-1',
            markdown: 'untitled draft body',
            isSaved: false,
            encoding: { encoding: 'utf8', isBom: false },
            lineEnding: 'lf'
          },
          {
            id: 'doc-enc',
            pathname: '/docs/secret.md',
            markdown: 'MUST NOT LEAK',
            isEncrypted: true,
            isSaved: false
          }
        ],
        retainedRecoveryTabs: [
          {
            id: 'doc-ret',
            pathname: '/docs/R.md',
            markdown: 'retained body',
            isSaved: false,
            encoding: 'utf8',
            lineEnding: 'crlf'
          }
        ],
        project: { rootDirectory: '/docs' },
        layout: { typewriter: true }
      }),
      'utf8'
    )

    await fs.writeFile(
      wrappedLegacyPath,
      JSON.stringify({
        editor: {
          currentFileId: 'doc-w',
          tabs: [
            {
              id: 'doc-w',
              pathname: '/docs/W.md',
              markdown: 'wrapped unsaved body',
              isSaved: false
            }
          ]
        },
        layout: { focus: true }
      }),
      'utf8'
    )

    await fs.writeFile(corruptLegacyPath, '{corrupted json!!!', 'utf8')
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})

    const manifestStore = new SessionManifestStore(baseDir)
    const draftStore = new DraftStore(baseDir)
    const report = await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore,
      draftStore
    })

    expect(report.migratedSources).toEqual(
      expect.arrayContaining(['win-root', 'win-wrapped'])
    )
    expect(report.skippedSources.map((s) => s.sourceId)).toContain('win-corrupt')
    expect(consoleErr).toHaveBeenCalled()

    // Legacy files preserved read-only
    expect(await fileExists(rootLegacyPath)).toBe(true)
    expect(await fileExists(wrappedLegacyPath)).toBe(true)
    expect(await fileExists(corruptLegacyPath)).toBe(true)

    const rootManifest = await manifestStore.read('win-root')
    expect(rootManifest?.activeId).toBe('doc-u')
    expect(rootManifest?.tabs.map((t) => t.id)).toEqual(['doc-a', 'doc-u', 'doc-enc'])
    expect(rootManifest?.retainedDraftIds).toEqual(['doc-ret'])
    expect(rootManifest?.layout).toEqual({ typewriter: true })
    expect(JSON.stringify(rootManifest)).not.toContain('untitled draft body')
    expect(JSON.stringify(rootManifest)).not.toContain('MUST NOT LEAK')

    expect((await draftStore.read('win-root', 'doc-u'))?.markdown).toBe('untitled draft body')
    expect((await draftStore.read('win-root', 'doc-ret'))?.markdown).toBe('retained body')
    expect(await draftStore.read('win-root', 'doc-enc')).toBeNull()
    expect((await draftStore.read('win-wrapped', 'doc-w'))?.markdown).toBe('wrapped unsaved body')

    // Closing tabs in V2 and re-running migration must NOT re-import completed sources
    await manifestStore.commit('win-root', {
      activeId: null,
      tabs: [],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    const secondReport = await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore,
      draftStore
    })
    expect(secondReport.newlyMigratedSources).toEqual([])
    expect((await manifestStore.read('win-root'))?.tabs).toEqual([])
  })

  it('retries idempotently when migration is interrupted mid-draft-write', async() => {
    const baseDir = await makeTempDir()
    const legacyPath = path.join(baseDir, 'win-retry_editor_buffer_store.json')
    await fs.writeFile(
      legacyPath,
      JSON.stringify({
        version: 1,
        tabs: [
          {
            id: 'doc-1',
            pathname: '/docs/1.md',
            markdown: 'draft 1',
            isSaved: false
          },
          {
            id: 'doc-2',
            pathname: '/docs/2.md',
            markdown: 'draft 2',
            isSaved: false
          }
        ]
      }),
      'utf8'
    )

    let failSecond = true
    const manifestStore = new SessionManifestStore(baseDir)
    const draftStore = new DraftStore(baseDir, {
      writeTempFile: async(tmpPath, payload) => {
        if (failSecond && tmpPath.includes('doc-2.json')) {
          const err = new Error('Simulated ENOSPC') as NodeJS.ErrnoException
          err.code = 'ENOSPC'
          throw err
        }
        await fs.mkdir(path.dirname(tmpPath), { recursive: true })
        await fs.writeFile(tmpPath, payload, 'utf8')
      }
    })

    const first = await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore,
      draftStore
    })
    expect(first.migratedSources).not.toContain('win-retry')
    expect(first.failedSources.map((s) => s.sourceId)).toContain('win-retry')

    failSecond = false
    const retry = await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore,
      draftStore
    })
    expect(retry.newlyMigratedSources).toEqual(['win-retry'])
    expect((await draftStore.read('win-retry', 'doc-1'))?.markdown).toBe('draft 1')
    expect((await draftStore.read('win-retry', 'doc-2'))?.markdown).toBe('draft 2')
  })
})
