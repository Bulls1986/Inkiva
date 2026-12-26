import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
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
  })
})
