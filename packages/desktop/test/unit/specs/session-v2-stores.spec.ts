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

  it('A3: does not overwrite modified V2 drafts or resurrect closed tabs when migration mark write fails (ENOSPC) or is corrupted', async() => {
    const baseDir = await makeTempDir()
    const legacyPath = path.join(baseDir, 'win-a3_editor_buffer_store.json')
    await fs.writeFile(
      legacyPath,
      JSON.stringify({
        version: 1,
        currentFileId: 'doc-a',
        tabs: [
          { id: 'doc-a', pathname: '/docs/A.md', markdown: 'OLD V1 A', isSaved: false },
          { id: 'doc-b', pathname: '/docs/B.md', markdown: 'OLD V1 B', isSaved: false }
        ]
      }),
      'utf8'
    )

    let failMark = true
    const manifestStore = new SessionManifestStore(baseDir)
    const draftStore = new DraftStore(baseDir)
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})

    const first = await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore,
      draftStore,
      writeMigrationMark: async(targetPath, payload) => {
        if (failMark) {
          const err = new Error('ENOSPC writing migration.json') as NodeJS.ErrnoException
          err.code = 'ENOSPC'
          throw err
        }
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, payload, 'utf8')
      }
    })
    expect(first.failedSources.map((s) => s.sourceId)).toContain('win-a3')

    // Simulate app restart with fresh store instances after ENOSPC
    const restartedManifestStore = new SessionManifestStore(baseDir)
    const restartedDraftStore = new DraftStore(baseDir)

    // User edits A in V2 and closes B
    await restartedDraftStore.save('win-a3', {
      documentId: 'doc-a',
      generation: 1,
      revision: 2,
      pathname: '/docs/A.md',
      markdown: 'NEW V2 A'
    })
    await restartedDraftStore.discard('win-a3', 'doc-b')
    await restartedManifestStore.commit('win-a3', {
      activeId: 'doc-a',
      tabs: [{ id: 'doc-a', pathname: '/docs/A.md' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    // Simulate another app restart and re-run migration after ENOSPC clears
    failMark = false
    const secondManifestStore = new SessionManifestStore(baseDir)
    const secondDraftStore = new DraftStore(baseDir)
    await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore: secondManifestStore,
      draftStore: secondDraftStore
    })

    expect((await secondDraftStore.read('win-a3', 'doc-a'))?.markdown).toBe('NEW V2 A')
    expect(await secondDraftStore.read('win-a3', 'doc-b')).toBeNull()
    expect((await secondManifestStore.read('win-a3'))?.tabs.map((t) => t.id)).toEqual(['doc-a'])

    // Corrupt migration.json and restart again -> must still NOT overwrite V2 or resurrect B
    const markPath = path.join(baseDir, 'v2', 'migration.json')
    await fs.writeFile(markPath, '{corrupted!!!', 'utf8')
    const thirdManifestStore = new SessionManifestStore(baseDir)
    const thirdDraftStore = new DraftStore(baseDir)
    await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore: thirdManifestStore,
      draftStore: thirdDraftStore
    })

    expect((await thirdDraftStore.read('win-a3', 'doc-a'))?.markdown).toBe('NEW V2 A')
    expect(await thirdDraftStore.read('win-a3', 'doc-b')).toBeNull()
    expect((await thirdManifestStore.read('win-a3'))?.tabs.map((t) => t.id)).toEqual(['doc-a'])
    expect(consoleErr).toHaveBeenCalled()
  })

  it('A6: strips nested markdown, history, and blocks fields from migrated manifests', async() => {
    const baseDir = await makeTempDir()
    const legacyPath = path.join(baseDir, 'win-a6_editor_buffer_store.json')
    await fs.writeFile(
      legacyPath,
      JSON.stringify({
        version: 1,
        tabs: [
          {
            id: 'doc-a',
            pathname: '/docs/A.md',
            cursor: { anchor: { key: '1', offset: 2 }, markdown: 'LEAKED' },
            muyaIndexCursor: { anchor: { offset: 0 }, history: [{ secret: true }] }
          }
        ],
        project: { rootDirectory: '/docs', extra: { markdown: 'PROJ_LEAK' } },
        layout: {
          focus: true,
          other: { history: ['HIST_LEAK'], blocks: [{ text: 'BLOCK_LEAK' }] }
        }
      }),
      'utf8'
    )

    const manifestStore = new SessionManifestStore(baseDir)
    const draftStore = new DraftStore(baseDir)
    await migrateLegacyRecoveryStores({
      editorBufferStorePath: baseDir,
      manifestStore,
      draftStore
    })

    const raw = await fs.readFile(manifestStore.getManifestPath('win-a6'), 'utf8')
    expect(raw).not.toContain('LEAKED')
    expect(raw).not.toContain('HIST_LEAK')
    expect(raw).not.toContain('BLOCK_LEAK')
    expect(raw).not.toContain('PROJ_LEAK')
    expect(raw).not.toContain('"history"')
    expect(raw).not.toContain('"blocks"')
    expect(raw).not.toContain('"markdown"')
  })
})

describe('Round 1 review regression fixes (A1, A2, A4, A5, A6, B1)', () => {
  it('A1: delayed invalidateSaved and delayed encrypted check from old generation never delete new generation draft', async() => {
    const baseDir = await makeTempDir()
    const encCheckGate = createDeferred<boolean>()
    const encCheckStarted = createDeferred<void>()
    let encRaceIntercepted = false

    const draftStore = new DraftStore(baseDir, {
      isEncryptedPathOnDisk: async(pathname) => {
        if (pathname === '/docs/enc-race.md' && !encRaceIntercepted) {
          encRaceIntercepted = true
          encCheckStarted.resolve()
          return encCheckGate.promise
        }
        return false
      }
    })

    // 1. Delayed invalidateSaved across reopen + new generation write
    const gen1 = draftStore.reopen('win-1', 'doc-inv')
    await draftStore.save('win-1', {
      documentId: 'doc-inv',
      generation: gen1,
      revision: 1,
      pathname: '/docs/inv.md',
      markdown: 'gen1 content'
    })

    const origReadFile = fs.readFile.bind(fs)
    const readSpy = vi.spyOn(fs, 'readFile')
    const readGate = createDeferred<string>()
    const readStarted = createDeferred<void>()
    let intercepted = false
    readSpy.mockImplementation(((...args: Parameters<typeof fs.readFile>) => {
      const target = String(args[0])
      if (!intercepted && target.includes('doc-inv.json')) {
        intercepted = true
        readStarted.resolve()
        return readGate.promise
      }
      return origReadFile(...args)
    }) as typeof fs.readFile)

    const staleInvalidate = draftStore.invalidateSaved('win-1', 'doc-inv', 1, gen1)
    await readStarted.promise

    const gen2 = draftStore.reopen('win-1', 'doc-inv')
    await draftStore.save('win-1', {
      documentId: 'doc-inv',
      generation: gen2,
      revision: 1,
      pathname: '/docs/inv.md',
      markdown: 'gen2 FRESH content'
    })

    readGate.resolve(
      JSON.stringify({
        version: 2,
        documentId: 'doc-inv',
        generation: gen1,
        revision: 1,
        pathname: '/docs/inv.md',
        markdown: 'gen1 content'
      })
    )
    await staleInvalidate
    readSpy.mockRestore()

    const afterInv = await draftStore.read('win-1', 'doc-inv')
    expect(afterInv?.generation).toBe(gen2)
    expect(afterInv?.markdown).toBe('gen2 FRESH content')

    // 2. Delayed encrypted check from old generation must NOT delete new generation plaintext draft
    const encGen1 = draftStore.reopen('win-1', 'doc-enc-race')
    const staleEncCheck = draftStore.save('win-1', {
      documentId: 'doc-enc-race',
      generation: encGen1,
      revision: 1,
      pathname: '/docs/enc-race.md',
      markdown: 'old plaintext'
    })
    await encCheckStarted.promise

    const encGen2 = draftStore.reopen('win-1', 'doc-enc-race')
    await draftStore.save('win-1', {
      documentId: 'doc-enc-race',
      generation: encGen2,
      revision: 1,
      pathname: '/docs/enc-race.md',
      markdown: 'new gen2 plaintext'
    })

    encCheckGate.resolve(true)
    const encRes = await staleEncCheck
    expect(encRes.status).toBe('stale')

    const afterEnc = await draftStore.read('win-1', 'doc-enc-race')
    expect(afterEnc?.generation).toBe(encGen2)
    expect(afterEnc?.markdown).toBe('new gen2 plaintext')
  })

  it('A2: draining window W1 does not block ordinary writes in window W2 and resetDrain(W1) restores W1', async() => {
    const baseDir = await makeTempDir()
    const draftStore = new DraftStore(baseDir)

    const drainW1 = await draftStore.drain(150, { windowId: 'win-1' })
    expect(drainW1.manifestCommitted).toBe(true)

    // W1 ordinary writes are blocked while W1 is draining
    const w1Blocked = await draftStore.save('win-1', {
      documentId: 'doc-1',
      generation: 1,
      revision: 1,
      pathname: '/docs/1.md',
      markdown: 'should cancel in W1'
    })
    expect(w1Blocked.status).toBe('canceled')

    // W2 ordinary writes MUST continue succeeding unaffected
    const w2Write = await draftStore.save('win-2', {
      documentId: 'doc-2',
      generation: 1,
      revision: 1,
      pathname: '/docs/2.md',
      markdown: 'W2 still writable'
    })
    expect(w2Write.status).toBe('committed')

    // Resetting W1 restores W1 writability
    draftStore.resetDrain('win-1')
    const w1Resumed = await draftStore.save('win-1', {
      documentId: 'doc-1',
      generation: 1,
      revision: 2,
      pathname: '/docs/1.md',
      markdown: 'W1 resumed'
    })
    expect(w1Resumed.status).toBe('committed')
  })

  it('A4: delayed initial manifest read never overwrites newer committed manifest and ENOSPC drain returns committed=false', async() => {
    const baseDir = await makeTempDir()
    const store = new SessionManifestStore(baseDir)

    // Seed an existing manifest on disk so first read executes
    await fs.mkdir(store.sessionsDir, { recursive: true })
    await fs.writeFile(
      store.getManifestPath('win-race'),
      JSON.stringify({
        version: 2,
        windowId: 'win-race',
        revision: 1,
        activeId: 'doc-seed',
        tabs: [{ id: 'doc-seed', pathname: '/docs/seed.md' }],
        retainedDraftIds: [],
        project: null,
        layout: null
      }),
      'utf8'
    )

    const origRead = store.read.bind(store)
    const readGate = createDeferred<SessionManifestV2 | null>()
    const readStarted = createDeferred<void>()
    let intercepted = false
    vi.spyOn(store, 'read').mockImplementation(async(windowId) => {
      if (!intercepted && windowId === 'win-race') {
        intercepted = true
        readStarted.resolve()
        return readGate.promise
      }
      return origRead(windowId)
    })

    // First commit AB starts delayed initialization read
    const commitAB = store.commit('win-race', {
      activeId: 'doc-a',
      tabs: [
        { id: 'doc-a', pathname: '/docs/A.md' },
        { id: 'doc-b', pathname: '/docs/B.md' }
      ],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    await readStarted.promise

    // Close B and commit A twice while initial read is still pending
    const commitA1 = store.commit('win-race', {
      activeId: 'doc-a',
      tabs: [{ id: 'doc-a', pathname: '/docs/A.md' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    const commitA2 = store.commit('win-race', {
      activeId: 'doc-a',
      tabs: [{ id: 'doc-a', pathname: '/docs/A.md' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    // Drain should wait for initial read rather than finishing early,
    // and releasing initial read MUST NOT let AB overwrite A!
    const drainBeforeRelease = store.drain('win-race', 500)
    readGate.resolve({
      version: 2,
      windowId: 'win-race',
      revision: 1,
      activeId: 'doc-seed',
      tabs: [{ id: 'doc-seed', pathname: '/docs/seed.md' }],
      retainedDraftIds: [],
      project: null,
      layout: null
    })

    await Promise.all([commitAB, commitA1, commitA2])
    const drainRes = await drainBeforeRelease
    expect(drainRes.committed).toBe(true)

    const finalManifest = await origRead('win-race')
    expect(finalManifest?.tabs.map((t) => t.id)).toEqual(['doc-a'])

    // ENOSPC failure must cause drain() to report committed: false
    const failingStore = new SessionManifestStore(baseDir, {
      writeAtomic: async() => {
        const err = new Error('No space left on device') as NodeJS.ErrnoException
        err.code = 'ENOSPC'
        throw err
      }
    })
    const failedCommit = failingStore.commit('win-enospc', {
      activeId: null,
      tabs: [],
      retainedDraftIds: [],
      project: null,
      layout: null
    })
    const failedDrain = await failingStore.drain('win-enospc', 200)
    await expect(failedCommit).rejects.toThrow(/No space left/)
    expect(failedDrain.committed).toBe(false)
    expect(failedDrain.timedOut).toBe(false)
  })

  it('A5: cancel during async encryption check prevents commit and drain waits for queued mustPersist task', async() => {
    const baseDir = await makeTempDir()
    const encGate = createDeferred<boolean>()
    const encStarted = createDeferred<void>()
    const writeGate1 = createDeferred<void>()
    const writeStarted1 = createDeferred<void>()
    const writeGate2 = createDeferred<void>()
    const writeStarted2 = createDeferred<void>()
    let writeCount = 0

    const draftStore = new DraftStore(baseDir, {
      isEncryptedPathOnDisk: async(pathname) => {
        if (pathname === '/docs/cancel-enc.md') {
          encStarted.resolve()
          return encGate.promise
        }
        return false
      },
      writeTempFile: async(tmpPath, payload) => {
        await fs.mkdir(path.dirname(tmpPath), { recursive: true })
        if (tmpPath.includes('doc-queue.json')) {
          writeCount += 1
          if (writeCount === 1) {
            writeStarted1.resolve()
            await writeGate1.promise
          } else if (writeCount === 2) {
            writeStarted2.resolve()
            await writeGate2.promise
          }
        }
        await fs.writeFile(tmpPath, payload, 'utf8')
      }
    })

    // 1. Cancel during async encrypted check
    const cancelGen = draftStore.reopen('win-1', 'doc-cancel-enc')
    const savePromise = draftStore.save('win-1', {
      documentId: 'doc-cancel-enc',
      generation: cancelGen,
      revision: 1,
      pathname: '/docs/cancel-enc.md',
      markdown: 'should not commit'
    })
    await encStarted.promise
    draftStore.cancel('win-1', 'doc-cancel-enc', cancelGen)
    encGate.resolve(false)
    const canceledRes = await savePromise
    expect(canceledRes.status).toBe('canceled')
    expect(await draftStore.read('win-1', 'doc-cancel-enc')).toBeNull()

    // 2. Drain must wait for BOTH in-flight task 1 AND queued mustPersist task 2
    const firstWrite = draftStore.save('win-1', {
      documentId: 'doc-queue',
      generation: 1,
      revision: 1,
      pathname: '/docs/queue.md',
      markdown: 'rev 1'
    }, { mustPersist: true })
    await writeStarted1.promise

    const secondWrite = draftStore.save('win-1', {
      documentId: 'doc-queue',
      generation: 1,
      revision: 2,
      pathname: '/docs/queue.md',
      markdown: 'rev 2 MUST PERSIST'
    }, { mustPersist: true })

    let drainFinished = false
    const drainPromise = draftStore.drain(500, { windowId: 'win-1' }).then((res) => {
      drainFinished = true
      return res
    })

    // Finish first write while second write is still gated
    writeGate1.resolve()
    await writeStarted2.promise
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(drainFinished).toBe(false)

    // Now finish second write -> drain completes with committed rev 2
    writeGate2.resolve()
    const [, , drainRes] = await Promise.all([firstWrite, secondWrite, drainPromise])
    expect(drainRes.committedIds).toContain('doc-queue')
    expect((await draftStore.read('win-1', 'doc-queue'))?.markdown).toBe('rev 2 MUST PERSIST')
  })

  it('A6: SessionManifestStore enforces explicit whitelist stripping nested forbidden fields', async() => {
    const baseDir = await makeTempDir()
    const store = new SessionManifestStore(baseDir)

    await store.commit('win-wl', {
      activeId: 'doc-a',
      tabs: [
        {
          id: 'doc-a',
          pathname: '/docs/A.md',
          cursor: { anchor: { key: '1', offset: 2 }, markdown: 'TAB_CURSOR_LEAK' },
          muyaIndexCursor: { offset: 3, history: [{ op: 'SECRET' }], blocks: [{ t: 'X' }] }
        }
      ],
      retainedDraftIds: [],
      project: { rootDirectory: '/docs', secret: { markdown: 'PROJ_LEAK' } },
      layout: {
        focus: true,
        sideBarWidth: 280,
        other: { history: ['LAY_HIST'], blocks: ['LAY_BLK'] }
      }
    })

    const raw = await fs.readFile(store.getManifestPath('win-wl'), 'utf8')
    expect(raw).not.toContain('TAB_CURSOR_LEAK')
    expect(raw).not.toContain('SECRET')
    expect(raw).not.toContain('PROJ_LEAK')
    expect(raw).not.toContain('LAY_HIST')
    expect(raw).not.toContain('LAY_BLK')
    expect(raw).not.toContain('"markdown"')
    expect(raw).not.toContain('"history"')
    expect(raw).not.toContain('"blocks"')

    const parsed = JSON.parse(raw) as SessionManifestV2
    expect(parsed.project).toEqual({ rootDirectory: '/docs' })
    expect(parsed.layout).toEqual({ focus: true, sideBarWidth: 280 })
  })

  it('B1: clearEncryptedDraft removes old plaintext draft and drain surfaces skipped-encrypted mustPersist drafts', async() => {
    const baseDir = await makeTempDir()
    const draftStore = new DraftStore(baseDir)

    const gen = draftStore.reopen('win-1', 'doc-sec')
    await draftStore.save('win-1', {
      documentId: 'doc-sec',
      generation: gen,
      revision: 1,
      pathname: '/docs/sec.md',
      markdown: 'OLD PLAINTEXT'
    })
    expect(await draftStore.read('win-1', 'doc-sec')).not.toBeNull()

    // Clearing under stale generation does nothing
    const staleCleared = draftStore.clearEncryptedDraft('win-1', 'doc-sec', gen - 1)
    expect(staleCleared).toBe(false)
    expect(await draftStore.read('win-1', 'doc-sec')).not.toBeNull()

    // Clearing under current generation removes old plaintext immediately
    const cleared = draftStore.clearEncryptedDraft('win-1', 'doc-sec', gen)
    expect(cleared).toBe(true)
    expect(await draftStore.read('win-1', 'doc-sec')).toBeNull()

    // mustPersist encrypted save during/before drain is surfaced explicitly
    const encRes = await draftStore.save('win-1', {
      documentId: 'doc-enc-must',
      generation: 1,
      revision: 1,
      pathname: '/docs/enc-must.md',
      markdown: 'MUST NOT WRITE',
      isEncrypted: true
    }, { mustPersist: true })
    expect(encRes.status).toBe('skipped-encrypted')

    const drainRes = await draftStore.drain(150, { windowId: 'win-1' })
    expect(drainRes.skippedEncryptedIds).toContain('doc-enc-must')
    expect(drainRes.completed).toBe(false)
  })

  it('R2-1: clearEncryptedDraft and invalidateSaved advance uninitialized slot generation after restart while still rejecting older generations', async() => {
    const baseDir = await makeTempDir()
    const seedStore = new DraftStore(baseDir)
    await seedStore.save('win-restart', {
      documentId: 'doc-t1',
      generation: 1,
      revision: 1,
      pathname: '/docs/t1.md',
      markdown: 'OLD-PLAINTEXT'
    })
    await seedStore.save('win-restart', {
      documentId: 'doc-t2',
      generation: 1,
      revision: 1,
      pathname: '/docs/t2.md',
      markdown: 'OLD-SAVED'
    })

    // Fresh DraftStore simulates app restart (memory slots start at generation 0)
    const restartedStore = new DraftStore(baseDir)
    expect(restartedStore.getDocumentState('win-restart', 'doc-t1').generation).toBe(0)

    const cleared = restartedStore.clearEncryptedDraft('win-restart', 'doc-t1', 2)
    expect(cleared).toBe(true)
    expect(await restartedStore.read('win-restart', 'doc-t1')).toBeNull()
    expect(restartedStore.getDocumentState('win-restart', 'doc-t1').generation).toBe(2)

    // Write a newer gen 2 draft and confirm stale expectedGeneration=1 is still rejected
    await restartedStore.save('win-restart', {
      documentId: 'doc-t1',
      generation: 2,
      revision: 1,
      pathname: '/docs/t1.md',
      markdown: 'NEW-GEN2-DRAFT'
    })
    expect(restartedStore.clearEncryptedDraft('win-restart', 'doc-t1', 1)).toBe(false)
    expect((await restartedStore.read('win-restart', 'doc-t1'))?.markdown).toBe('NEW-GEN2-DRAFT')

    // invalidateSaved after restart with expectedGeneration=2 clears old gen 1 draft
    await restartedStore.invalidateSaved('win-restart', 'doc-t2', 1, 2)
    expect(await restartedStore.read('win-restart', 'doc-t2')).toBeNull()
  })

  it('R2-2b: skippedEncryptedIds does not stickily poison subsequent drains and releaseDrainOnFinish restores window writability', async() => {
    const baseDir = await makeTempDir()
    const draftStore = new DraftStore(baseDir)

    const skipRes = await draftStore.save('win-skip', {
      documentId: 'e1',
      generation: 1,
      revision: 1,
      pathname: '/docs/e1.md',
      markdown: 'SECRET',
      isEncrypted: true
    }, { mustPersist: true })
    expect(skipRes.status).toBe('skipped-encrypted')

    // Drain with empty requiredDocumentIds must NOT fail due to non-required e1
    const unrelatedDrain = await draftStore.drain(150, {
      windowId: 'win-skip',
      isRequired: () => false,
      releaseDrainOnFinish: true
    })
    expect(unrelatedDrain.skippedEncryptedIds).toEqual([])
    expect(unrelatedDrain.completed).toBe(true)

    // releaseDrainOnFinish leaves window writable for subsequent ordinary edits
    const followUpWrite = await draftStore.save('win-skip', {
      documentId: 'normal-doc',
      generation: 1,
      revision: 1,
      pathname: '/docs/normal.md',
      markdown: 'still writable'
    })
    expect(followUpWrite.status).toBe('committed')

    // Drain requiring e1 reports it once, then clears it so follow-up drain does not stick
    const requiredDrain = await draftStore.drain(150, {
      windowId: 'win-skip',
      isRequired: (_winId, docId) => docId === 'e1',
      releaseDrainOnFinish: true
    })
    expect(requiredDrain.skippedEncryptedIds).toEqual(['e1'])
    expect(requiredDrain.completed).toBe(false)

    await draftStore.discard('win-skip', 'e1')
    const afterDiscardDrain = await draftStore.drain(150, {
      windowId: 'win-skip',
      releaseDrainOnFinish: true
    })
    expect(afterDiscardDrain.skippedEncryptedIds).toEqual([])
    expect(afterDiscardDrain.completed).toBe(true)
  })

  it('R2-3: cancel during async encryption check blocks first write when input.generation > slot.generation', async() => {
    const baseDir = await makeTempDir()
    const encGate = createDeferred<boolean>()
    const encStarted = createDeferred<void>()

    const draftStore = new DraftStore(baseDir, {
      isEncryptedPathOnDisk: async(pathname) => {
        if (pathname === '/docs/g1.md') {
          encStarted.resolve()
          return encGate.promise
        }
        return false
      }
    })

    // First write on fresh slot: input.generation = 1 while slot.generation = 0
    expect(draftStore.getDocumentState('win-1', 'g1').generation).toBe(0)
    const savePromise = draftStore.save('win-1', {
      documentId: 'g1',
      generation: 1,
      revision: 1,
      pathname: '/docs/g1.md',
      markdown: 'must be canceled'
    })
    await encStarted.promise
    draftStore.cancel('win-1', 'g1')
    encGate.resolve(false)

    const res = await savePromise
    expect(res.status).toBe('canceled')
    expect(await draftStore.read('win-1', 'g1')).toBeNull()
  })
})
