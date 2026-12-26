import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn(), emit: vi.fn() }
}))

const { default: EditorBufferStore } = await import('main_renderer/editorBufferStore')
const { RecoveryCenterSession } = await import('main_renderer/session/recoveryCenter')
const { createPendingOnlyRecoveryState } = await import('main_renderer/session/restorePlan')

const here = path.dirname(fileURLToPath(import.meta.url))
const mainIndexPath = path.resolve(here, '../../../src/main/index.ts')

const tempDirs: string[] = []
const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'inkiva-close-quit-')))
  tempDirs.push(dir)
  return dir
}

const createStore = (dir: string) =>
  new EditorBufferStore({ editorBufferStorePath: dir })

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('close tab then immediate quit restore regressions', () => {
  it('decouples pending recovery drafts from automatic tabs so closing a saved doc never resurrects it', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docB = path.join(dir, 'doc-b.md')
    const docC = path.join(dir, 'doc-c.md')
    writeFileSync(docA, '# A', 'utf8')
    writeFileSync(docB, '# B', 'utf8')
    writeFileSync(docC, '# C disk', 'utf8')

    const oldId = 'old-session'
    const newId = 'new-session'
    const store = createStore(dir)
    const oldFile = path.join(dir, `${oldId}_editor_buffer_store.json`)
    await store.writeBufferStoreFile(oldFile, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-b', pathname: docB, filename: 'doc-b.md', markdown: '# B', isSaved: true },
        { id: 'tab-c', pathname: docC, filename: 'doc-c.md', markdown: '# C dirty', isSaved: false }
      ]
    })

    // First startup (hotExitEnabled: false) loads the mixed old session file.
    const initialPlan = await store.buildRestorePlan()
    expect(initialPlan.kind).toBe('restore')
    expect(initialPlan.pendingTabs.map((t) => t.pathname)).toEqual([docC])
    expect(initialPlan.automaticState?.tabs.map((t) => t.pathname)).toEqual([docA, docB])

    // Decouple pending recovery drafts into old-session, automatic tabs into new-session.
    const decouple = (store as unknown as {
      decouplePendingRecoveryState?: (
        plan: typeof initialPlan,
        activeBufferId: string
      ) => Promise<typeof initialPlan>
    }).decouplePendingRecoveryState
    const recoveryPlan =
      typeof decouple === 'function' ? await decouple.call(store, initialPlan, newId) : initialPlan

    // User closes doc-b in the live window and quits; new-session now only contains doc-a.
    const newFile = path.join(dir, `${newId}_editor_buffer_store.json`)
    await store.writeBufferStoreFile(newFile, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [{ id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true }]
    })

    // Next startup must NOT resurrect closed doc-b from old-session.
    const nextPlan = await store.buildRestorePlan()
    expect(nextPlan.automaticState?.tabs.map((t) => t.pathname)).toEqual([docA])
    expect(nextPlan.pendingTabs.map((t) => t.pathname)).toEqual([docC])

    // Discarding the last pending draft in Recovery Center removes old-session cleanly.
    const session = new RecoveryCenterSession()
    session.setRestorePlan(recoveryPlan, {
      safeMode: false,
      bufferStore: store,
      userDataPath: dir
    })
    await expect(session.discard('tab-c')).resolves.toBe(true)

    const afterDiscardPlan = await store.buildRestorePlan()
    expect(afterDiscardPlan.automaticState?.tabs.map((t) => t.pathname)).toEqual([docA])
    expect(afterDiscardPlan.pendingTabs).toEqual([])
    expect(typeof createPendingOnlyRecoveryState).toBe('function')
  })

  it('exposes hasPendingWrites and drainPendingWrites so before-quit waits for in-flight atomic writes', async() => {
    const dir = makeTempDir()
    const target = path.join(dir, 'win_editor_buffer_store.json')
    const store = createStore(dir)

    let releaseWrite!: () => void
    const writeStarted = new Promise<void>((resolve) => {
      vi.spyOn(store, 'writeBufferStoreFile').mockImplementation(async(filePath, state) => {
        resolve()
        await new Promise<void>((_resolve) => {
          releaseWrite = _resolve
        })
        writeFileSync(filePath, JSON.stringify(state), 'utf8')
      })
    })

    const enqueue = (store as unknown as {
      _enqueueBufferWrite: (filePath: string, state: unknown) => Promise<void>
    })._enqueueBufferWrite.bind(store)

    const writePromise = enqueue(target, {
      version: 1,
      tabs: [{ id: 'tab-a', pathname: '/tmp/a.md', isSaved: true }]
    })
    await writeStarted

    const hasPendingWrites = (store as unknown as {
      hasPendingWrites?: () => boolean
    }).hasPendingWrites
    const drainPendingWrites = (store as unknown as {
      drainPendingWrites?: (timeoutMs?: number) => Promise<boolean>
    }).drainPendingWrites

    expect(typeof hasPendingWrites).toBe('function')
    expect(typeof drainPendingWrites).toBe('function')
    expect(hasPendingWrites!.call(store)).toBe(true)

    let drainedResolved = false
    const drainPromise = drainPendingWrites!.call(store, 1000).then((ok) => {
      drainedResolved = true
      return ok
    })

    await Promise.resolve()
    expect(drainedResolved).toBe(false)

    releaseWrite()
    await expect(drainPromise).resolves.toBe(true)
    await writePromise
    expect(hasPendingWrites!.call(store)).toBe(false)
    expect(JSON.parse(readFileSync(target, 'utf8')).tabs.map((t: { id: string }) => t.id)).toEqual([
      'tab-a'
    ])
  })

  it('returns false from drainPendingWrites when an in-flight write exceeds the shutdown budget', async() => {
    const dir = makeTempDir()
    const target = path.join(dir, 'stuck_editor_buffer_store.json')
    const store = createStore(dir)

    vi.spyOn(store, 'writeBufferStoreFile').mockImplementation(() => new Promise<void>(() => {}))
    const enqueue = (store as unknown as {
      _enqueueBufferWrite: (filePath: string, state: unknown) => Promise<void>
    })._enqueueBufferWrite.bind(store)
    void enqueue(target, {
      version: 1,
      tabs: [{ id: 'tab-a', pathname: '/tmp/a.md', isSaved: true }]
    })

    const drainPendingWrites = (store as unknown as {
      drainPendingWrites?: (timeoutMs?: number) => Promise<boolean>
    }).drainPendingWrites
    expect(typeof drainPendingWrites).toBe('function')
    await expect(drainPendingWrites!.call(store, 30)).resolves.toBe(false)
  })

  it('drains editorBufferStore pending writes in main/index.ts before-quit with timeout protection', async() => {
    const source = await readFile(mainIndexPath, 'utf8')
    const marker = "app.on('before-quit'"
    const start = source.indexOf(marker)
    const end = source.indexOf('\n  })', start)
    const beforeQuit = source.slice(start, end)

    expect(beforeQuit).toContain('editorBufferStore.hasPendingWrites()')
    expect(beforeQuit).toContain('editorBufferStore.drainPendingWrites(SHUTDOWN_FLUSH_BUDGET_MS)')
    expect(beforeQuit).toContain('bufferWritesDrainTimedOut')
    expect(beforeQuit).toMatch(/if\s*\(shutdownFlushInProgress\)\s*\{\s*event\.preventDefault\(\)\s*return\s*\}/)
  })

  it('P0: preserves unsaved draft content when decouplePendingRecoveryState encounters a disk file that later became encrypted', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docC = path.join(dir, 'doc-c.md')
    writeFileSync(docA, '# A', 'utf8')
    // Initially plain on disk when the draft was created.
    writeFileSync(docC, '# C disk', 'utf8')

    const oldId = 'old-enc-session'
    const newId = 'new-enc-session'
    const store = createStore(dir)
    const oldFile = path.join(dir, `${oldId}_editor_buffer_store.json`)
    await store.writeBufferStoreFile(oldFile, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-c', pathname: docC, filename: 'doc-c.md', markdown: '# C unsaved draft', isSaved: false }
      ]
    })

    // Later, the file on disk at docC becomes encrypted.
    writeFileSync(
      docC,
      [
        '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----',
        'Version: INKIVA-ENC-v1',
        'Cipher: aes-256-gcm',
        'Salt: AA==',
        'IV: AA==',
        'Tag: AA==',
        '',
        'AA==',
        '-----END INKIVA ENCRYPTED DOCUMENT-----'
      ].join('\n'),
      'utf8'
    )

    const initialPlan = await store.buildRestorePlan()
    expect(initialPlan.pendingTabs.map((t) => t.pathname)).toEqual([docC])
    expect(initialPlan.pendingTabs[0]?.markdown).toBe('# C unsaved draft')
    expect(initialPlan.pendingTabs[0]?.isSaved).toBe(false)

    await store.decouplePendingRecoveryState(initialPlan, newId)

    const nextPlan = await store.buildRestorePlan()
    expect(nextPlan.pendingTabs.map((t) => t.pathname)).toEqual([docC])
    expect(nextPlan.pendingTabs[0]?.markdown).toBe('# C unsaved draft')
    expect(nextPlan.pendingTabs[0]?.isSaved).toBe(false)
  })

  it('P1: does not skip closing-state A via fingerprint dedup while an AB write is still in flight', async() => {
    const dir = makeTempDir()
    const target = path.join(dir, 'race_editor_buffer_store.json')
    const store = createStore(dir)
    const stateA = {
      version: 1,
      tabs: [{ id: 'tab-a', pathname: '/tmp/a.md', isSaved: true }]
    }
    const stateAB = {
      version: 1,
      tabs: [
        { id: 'tab-a', pathname: '/tmp/a.md', isSaved: true },
        { id: 'tab-b', pathname: '/tmp/b.md', isSaved: true }
      ]
    }

    const enqueue = (store as unknown as {
      _enqueueBufferWrite: (filePath: string, state: unknown) => Promise<void>
    })._enqueueBufferWrite.bind(store)

    // 1. State A is already persisted.
    await enqueue(target, stateA)
    expect(JSON.parse(readFileSync(target, 'utf8')).tabs.map((t: { id: string }) => t.id)).toEqual([
      'tab-a'
    ])

    // 2. State AB starts writing asynchronously and has NOT finished yet.
    let releaseAB!: () => void
    const abStarted = new Promise<void>((resolve) => {
      const origWrite = store.writeBufferStoreFile.bind(store)
      vi.spyOn(store, 'writeBufferStoreFile').mockImplementationOnce(async(filePath, state, serialized) => {
        resolve()
        await new Promise<void>((_resolve) => {
          releaseAB = _resolve
        })
        await origWrite(filePath, state, serialized)
      })
    })
    const writeAB = enqueue(target, stateAB)
    await abStarted

    // 3. User closes B and immediately quits -> state A is enqueued while AB is running.
    const writeA = enqueue(target, stateA)

    // 4. AB finishes; A must still be written afterward so disk ends at [tab-a].
    releaseAB()
    await Promise.all([writeAB, writeA])
    await expect(store.drainPendingWrites(1000)).resolves.toBe(true)

    expect(JSON.parse(readFileSync(target, 'utf8')).tabs.map((t: { id: string }) => t.id)).toEqual([
      'tab-a'
    ])
  })

  it('P1: drainPendingWrites awaits writes added on another path mid-drain without false timeout', async() => {
    const dir = makeTempDir()
    const target1 = path.join(dir, 'win1_editor_buffer_store.json')
    const target2 = path.join(dir, 'win2_editor_buffer_store.json')
    const store = createStore(dir)

    const enqueue = (store as unknown as {
      _enqueueBufferWrite: (filePath: string, state: unknown) => Promise<void>
    })._enqueueBufferWrite.bind(store)

    let releaseFirst!: () => void
    let releaseSecond!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      vi.spyOn(store, 'writeBufferStoreFile').mockImplementationOnce(async(filePath, state) => {
        resolve()
        await new Promise<void>((_resolve) => {
          releaseFirst = _resolve
        })
        writeFileSync(filePath, JSON.stringify(state), 'utf8')
      })
    })
    const secondStarted = new Promise<void>((resolve) => {
      vi.spyOn(store, 'writeBufferStoreFile').mockImplementationOnce(async(filePath, state) => {
        resolve()
        await new Promise<void>((_resolve) => {
          releaseSecond = _resolve
        })
        writeFileSync(filePath, JSON.stringify(state), 'utf8')
      })
    })

    const w1 = enqueue(target1, { version: 1, tabs: [{ id: 'tab-1', isSaved: true }] })
    await firstStarted

    const drainPromise = store.drainPendingWrites(1000)

    // Enqueue a second write on a different filePath while the first is draining.
    const w2 = enqueue(target2, { version: 1, tabs: [{ id: 'tab-2', isSaved: true }] })
    await secondStarted

    releaseFirst()
    // Give the first drain a tick to resolve while the second is still in flight.
    await new Promise((resolve) => setTimeout(resolve, 10))
    releaseSecond()

    await expect(drainPromise).resolves.toBe(true)
    await Promise.all([w1, w2])
    expect(store.hasPendingWrites()).toBe(false)
    expect(JSON.parse(readFileSync(target2, 'utf8')).tabs.map((t: { id: string }) => t.id)).toEqual([
      'tab-2'
    ])
  })

  it('P2: handleClose prunes tabs closed via recordClosedTab when the final snapshot write failed', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docB = path.join(dir, 'doc-b.md')
    const bufferId = 'win-fallback'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-b',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-b', pathname: docB, filename: 'doc-b.md', markdown: '# B', isSaved: true }
      ]
    })

    const recordClosedTab = (store as unknown as {
      recordClosedTab?: (restoreBufferId: string, pathname?: string, tabId?: string) => void
    }).recordClosedTab
    expect(typeof recordClosedTab).toBe('function')
    recordClosedTab!.call(store, bufferId, docB, 'tab-b')

    // Simulate final sendBufferedState() failing/timing out so handleClose runs while AB is still on disk.
    store.handleClose(bufferId, [{ id: 1, win: {} as never }])

    const saved = JSON.parse(readFileSync(filePath, 'utf8'))
    expect(saved.tabs.map((t: { pathname: string }) => t.pathname)).toEqual([docA])
    expect(saved.currentFileId).toBe('tab-a')
  })

  it('P0: Recovery Center discarding D and consolidateBufferStoreFiles preserve unsaved draft C even after C becomes encrypted on disk', async() => {
    const dir = makeTempDir()
    const docC = path.join(dir, 'doc-c.md')
    const docD = path.join(dir, 'doc-d.md')
    const docE = path.join(dir, 'doc-e.md')
    writeFileSync(docC, '# C disk', 'utf8')
    writeFileSync(docD, '# D disk', 'utf8')
    writeFileSync(docE, '# E disk', 'utf8')

    const store = createStore(dir)
    const oldFile = path.join(dir, 'old-rc_editor_buffer_store.json')
    const extraFile = path.join(dir, 'extra-rc_editor_buffer_store.json')
    await store.writeBufferStoreFile(oldFile, {
      version: 1,
      currentFileId: 'tab-c',
      tabs: [
        { id: 'tab-c', pathname: docC, filename: 'doc-c.md', markdown: '# C unsaved draft', isSaved: false },
        { id: 'tab-d', pathname: docD, filename: 'doc-d.md', markdown: '# D unsaved draft', isSaved: false }
      ]
    })
    await store.writeBufferStoreFile(extraFile, {
      version: 1,
      currentFileId: 'tab-e',
      tabs: [
        { id: 'tab-e', pathname: docE, filename: 'doc-e.md', markdown: '# E', isSaved: true }
      ]
    })

    // Later, docC becomes encrypted on disk.
    writeFileSync(
      docC,
      [
        '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----',
        'Version: INKIVA-ENC-v1',
        'Cipher: aes-256-gcm',
        'Salt: AA==',
        'IV: AA==',
        'Tag: AA==',
        '',
        'AA==',
        '-----END INKIVA ENCRYPTED DOCUMENT-----'
      ].join('\n'),
      'utf8'
    )

    // 1. Recovery Center discards D; C must keep its unsaved markdown and isSaved=false.
    const plan = await store.buildRestorePlan()
    const session = new RecoveryCenterSession()
    session.setRestorePlan(plan, {
      safeMode: false,
      bufferStore: store,
      userDataPath: dir
    })
    await expect(session.discard('tab-d')).resolves.toBe(true)

    const afterDiscard = await store.buildRestorePlan()
    const draftC = afterDiscard.pendingTabs.find((t) => t.pathname === docC)
    expect(draftC?.markdown).toBe('# C unsaved draft')
    expect(draftC?.isSaved).toBe(false)

    // 2. consolidateBufferStoreFiles must also preserve unsaved draft C.
    if (plan.state) {
      await store.consolidateBufferStoreFiles(oldFile, [oldFile, extraFile], plan.state)
    }
    const consolidated = JSON.parse(readFileSync(oldFile, 'utf8'))
    const consolidatedC = consolidated.tabs.find((t: { pathname: string }) => t.pathname === docC)
    expect(consolidatedC?.markdown).toBe('# C unsaved draft')
    expect(consolidatedC?.isSaved).toBe(false)
  })

  it('P0: handleClose fallback pruning writes atomically so ENOSPC leaves the original recovery file intact', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docB = path.join(dir, 'doc-b.md')
    const bufferId = 'win-enospc'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-b',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-b', pathname: docB, filename: 'doc-b.md', markdown: '# B', isSaved: true }
      ]
    })
    const originalContent = readFileSync(filePath, 'utf8')
    store.recordClosedTab(bufferId, docB, 'tab-b')

    const origWriteSync = fs.writeSync.bind(fs)
    const writeFileSyncSpy = vi.spyOn(fs, 'writeFileSync')
    const writeSyncSpy = vi.spyOn(fs, 'writeSync').mockImplementation((fd, buffer, ...rest) => {
      const err = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      void fd
      void buffer
      void rest
      throw err
    })

    try {
      store.handleClose(bufferId, [{ id: 1, win: {} as never }])
      // Must NOT have called fs.writeFileSync directly on the target filePath.
      expect(writeFileSyncSpy).not.toHaveBeenCalledWith(filePath, expect.anything(), expect.anything())
      expect(writeSyncSpy).toHaveBeenCalled()
      // Original file remains completely intact despite ENOSPC during temp write.
      expect(readFileSync(filePath, 'utf8')).toBe(originalContent)
    } finally {
      writeSyncSpy.mockImplementation(origWriteSync as typeof fs.writeSync)
      writeSyncSpy.mockRestore()
      writeFileSyncSpy.mockRestore()
    }
  })

  it('P0: closing b.md does not delete independent unsaved draft B.md on a case-sensitive volume', async() => {
    const dir = makeTempDir()
    const lowerB = path.join(dir, 'b.md')
    const upperB = path.join(dir, 'B.md')
    const docA = path.join(dir, 'a.md')
    const bufferId = 'win-case-sensitive'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'a.md', markdown: '# A', isSaved: true },
        { id: 'tab-lower', pathname: lowerB, filename: 'b.md', markdown: '# lower', isSaved: true },
        { id: 'tab-upper', pathname: upperB, filename: 'B.md', markdown: '# UPPER unsaved', isSaved: false }
      ]
    })

    const origStatSync = fs.statSync.bind(fs)
    const statSpy = vi.spyOn(fs, 'statSync').mockImplementation((target, opts) => {
      const targetStr = String(target)
      if (targetStr === lowerB) return { ino: 1001, dev: 1 } as unknown as ReturnType<typeof fs.statSync>
      if (targetStr === upperB) return { ino: 2002, dev: 1 } as unknown as ReturnType<typeof fs.statSync>
      return origStatSync(target, opts as never)
    })

    try {
      store.recordClosedTab(bufferId, lowerB, 'tab-lower')
      store.handleClose(bufferId, [{ id: 1, win: {} as never }])

      const saved = JSON.parse(readFileSync(filePath, 'utf8'))
      expect(saved.tabs.map((t: { pathname: string }) => t.pathname)).toEqual([docA, upperB])
      expect(saved.tabs[1]?.markdown).toBe('# UPPER unsaved')
    } finally {
      statSpy.mockRestore()
    }
  })

  it('P1: clearClosedTab invalidates the closed tabId so reopening the same file is not pruned on failed close write', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docB = path.join(dir, 'doc-b.md')
    const bufferId = 'win-reopen'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-b',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-b', pathname: docB, filename: 'doc-b.md', markdown: '# B', isSaved: true }
      ]
    })

    // User closes doc-b (tab-b) and then reopens doc-b before quitting.
    store.recordClosedTab(bufferId, docB, 'tab-b')
    store.clearClosedTab(bufferId, docB)

    // Final snapshot write fails; reopened doc-b must NOT be pruned by the stale tab-b record.
    store.handleClose(bufferId, [{ id: 1, win: {} as never }])

    const saved = JSON.parse(readFileSync(filePath, 'utf8'))
    expect(saved.tabs.map((t: { pathname: string }) => t.pathname)).toEqual([docA, docB])
  })

  it('P2: compensates by pruning closed tabs when an in-flight write fails after handleClose deferred cleanup', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docB = path.join(dir, 'doc-b.md')
    const bufferId = 'win-late-fail'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    // Disk initially holds AB.
    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-b',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-b', pathname: docB, filename: 'doc-b.md', markdown: '# B', isSaved: true }
      ]
    })

    // User closes B.
    store.recordClosedTab(bufferId, docB, 'tab-b')

    let rejectWrite!: (err: unknown) => void
    const writeStarted = new Promise<void>((resolve) => {
      vi.spyOn(store, 'writeBufferStoreFile').mockImplementationOnce(async() => {
        resolve()
        await new Promise<void>((_resolve, reject) => {
          rejectWrite = reject
        })
      })
    })

    const enqueue = (store as unknown as {
      _enqueueBufferWrite: (filePath: string, state: unknown) => Promise<void>
    })._enqueueBufferWrite.bind(store)

    const writeA = enqueue(filePath, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [{ id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true }]
    })
    await writeStarted

    // Renderer timed out after 2s and sent close; handleClose sees an in-flight write and defers cleanup.
    store.handleClose(bufferId, [{ id: 1, win: {} as never }])

    // Now the in-flight write fails during quit drain.
    rejectWrite(new Error('disk write failed after timeout'))
    await expect(writeA).rejects.toThrow('disk write failed after timeout')
    await expect(store.drainPendingWrites(1000)).resolves.toBe(true)

    const saved = JSON.parse(readFileSync(filePath, 'utf8'))
    expect(saved.tabs.map((t: { pathname: string }) => t.pathname)).toEqual([docA])
    expect(saved.currentFileId).toBe('tab-a')
  })

  it('P0: closing b.md does not delete independent unsaved draft B.md on a simulated Windows case-sensitive directory', async() => {
    const dir = makeTempDir()
    const lowerB = path.join(dir, 'b.md')
    const upperB = path.join(dir, 'B.md')
    const docA = path.join(dir, 'a.md')
    const bufferId = 'win-32-case-sensitive'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'a.md', markdown: '# A', isSaved: true },
        { id: 'tab-lower', pathname: lowerB, filename: 'b.md', markdown: '# lower', isSaved: true },
        { id: 'tab-upper', pathname: upperB, filename: 'B.md', markdown: '# UPPER unsaved', isSaved: false }
      ]
    })

    const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    const origStatSync = fs.statSync.bind(fs)
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const statSpy = vi.spyOn(fs, 'statSync').mockImplementation((target, opts) => {
      const targetStr = String(target)
      if (targetStr === lowerB) return { ino: 3001, dev: 9 } as unknown as ReturnType<typeof fs.statSync>
      if (targetStr === upperB) return { ino: 3002, dev: 9 } as unknown as ReturnType<typeof fs.statSync>
      return origStatSync(target, opts as never)
    })

    try {
      store.recordClosedTab(bufferId, lowerB, 'tab-lower')
      store.handleClose(bufferId, [{ id: 1, win: {} as never }])

      const saved = JSON.parse(readFileSync(filePath, 'utf8'))
      expect(saved.tabs.map((t: { pathname: string }) => t.pathname)).toEqual([docA, upperB])
      expect(saved.tabs[1]?.markdown).toBe('# UPPER unsaved')
    } finally {
      statSpy.mockRestore()
      if (origPlatform) Object.defineProperty(process, 'platform', origPlatform)
    }
  })

  it('P1: REOPEN_CLOSED_TAB notifies main process to clear closed tab record so a failed close write preserves reopened B', async() => {
    const windowManagerSource = await readFile(
      path.resolve(here, '../../../src/main/app/windowManager.ts'),
      'utf8'
    )
    const editorStoreSource = await readFile(
      path.resolve(here, '../../../src/renderer/src/store/editor.ts'),
      'utf8'
    )
    expect(windowManagerSource).toContain("ipcMain.on('mt::window-tab-reopened'")
    expect(editorStoreSource).toContain("'mt::window-tab-reopened'")
  })

  it('P2: drainPendingWrites atomically flushes pending close cleanups before returning false on timeout', async() => {
    const dir = makeTempDir()
    const docA = path.join(dir, 'doc-a.md')
    const docB = path.join(dir, 'doc-b.md')
    const bufferId = 'win-timeout-flush'
    const filePath = path.join(dir, `${bufferId}_editor_buffer_store.json`)
    const store = createStore(dir)

    // Disk initially holds AB.
    await store.writeBufferStoreFile(filePath, {
      version: 1,
      currentFileId: 'tab-b',
      tabs: [
        { id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true },
        { id: 'tab-b', pathname: docB, filename: 'doc-b.md', markdown: '# B', isSaved: true }
      ]
    })

    store.recordClosedTab(bufferId, docB, 'tab-b')

    let rejectWrite!: (err: unknown) => void
    const writeStarted = new Promise<void>((resolve) => {
      vi.spyOn(store, 'writeBufferStoreFile').mockImplementationOnce(async() => {
        resolve()
        await new Promise<void>((_resolve, reject) => {
          rejectWrite = reject
        })
      })
    })

    const enqueue = (store as unknown as {
      _enqueueBufferWrite: (filePath: string, state: unknown) => Promise<void>
    })._enqueueBufferWrite.bind(store)

    const writeA = enqueue(filePath, {
      version: 1,
      currentFileId: 'tab-a',
      tabs: [{ id: 'tab-a', pathname: docA, filename: 'doc-a.md', markdown: '# A', isSaved: true }]
    })
    await writeStarted

    store.handleClose(bufferId, [{ id: 1, win: {} as never }])

    // Drain times out while writeA is still stuck (simulating >3.5s disk stall).
    await expect(store.drainPendingWrites(40)).resolves.toBe(false)

    // Before the stalled write settles (i.e. at process exit time), disk MUST already be pruned to A.
    const savedAtTimeout = JSON.parse(readFileSync(filePath, 'utf8'))
    expect(savedAtTimeout.tabs.map((t: { pathname: string }) => t.pathname)).toEqual([docA])
    expect(savedAtTimeout.currentFileId).toBe('tab-a')

    // Clean up pending promise to avoid unhandled rejection.
    rejectWrite(new Error('late disk failure'))
    await expect(writeA).rejects.toThrow('late disk failure')
  })
})
