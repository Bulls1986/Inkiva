import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type * as FsExtra from 'fs-extra'
import fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const mainHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const mainInvokeHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const mainSendSpy = vi.fn()
  const emitSpy = vi.fn()
  const appOnSpy = vi.fn()
  const showSaveDialogSpy = vi.fn()
  const showMessageBoxSpy = vi.fn()
  const windows = new Map<number, {
    id: number
    dead: boolean
    destroyedListeners: Array<() => void>
    sent: Array<[string, ...unknown[]]>
    webContents: {
      id: number
      send: (ch: string, ...args: unknown[]) => void
      isDestroyed: () => boolean
      once: (ev: string, fn: () => void) => void
      off: (ev: string, fn: () => void) => void
      removeListener: (ev: string, fn: () => void) => void
    }
    isDestroyed: () => boolean
  }>()
  const webContentsToWin = new Map<object, { id: number }>()
  return {
    mainHandlers,
    mainInvokeHandlers,
    mainSendSpy,
    emitSpy,
    appOnSpy,
    showSaveDialogSpy,
    showMessageBoxSpy,
    windows,
    webContentsToWin
  }
})

vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getAppPath: () => tmpdir(),
    isPackaged: false,
    on: mocks.appOnSpy,
    off: vi.fn(),
    removeListener: vi.fn()
  },
  BrowserWindow: {
    fromWebContents: (wc: object) => {
      const ref = mocks.webContentsToWin.get(wc)
      return ref ? mocks.windows.get(ref.id) ?? null : null
    },
    fromId: (id: number) => mocks.windows.get(id) ?? null,
    getAllWindows: () => [...mocks.windows.values()]
  },
  dialog: {
    showSaveDialog: mocks.showSaveDialogSpy,
    showMessageBox: mocks.showMessageBoxSpy
  },
  ipcMain: {
    on: (ch: string, fn: (...args: unknown[]) => unknown) => {
      mocks.mainHandlers.set(ch, fn)
    },
    handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
      mocks.mainInvokeHandlers.set(ch, fn)
    },
    removeHandler: (ch: string) => {
      mocks.mainInvokeHandlers.delete(ch)
    },
    removeListener: vi.fn(),
    emit: mocks.emitSpy
  }
}))

vi.mock('../../../src/main/i18n', () => ({
  t: (key: string) => key
}))

vi.mock('../../../src/main/documentState/collapseStateService', () => ({
  getCollapseStateStore: () => ({ rekey: vi.fn().mockResolvedValue(undefined) })
}))
vi.mock('../../../src/main/documentState/reviewAnnotationStore', () => ({
  getReviewAnnotationStore: () => ({ rekey: vi.fn().mockResolvedValue(undefined) })
}))
vi.mock('../../../src/main/documentState/viewStateStore', () => ({
  getViewStateStore: () => ({ rekey: vi.fn().mockResolvedValue(undefined) })
}))
vi.mock('../../../src/main/pdfPreview/imageDimensionService', () => ({
  rekeyImageDimensionsAfterVerifiedSave: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../src/main/performance/runtime', () => ({
  mainPerformance: { enabled: false, recordSample: vi.fn() }
}))

// Track real filesystem hooks so tests can inject deterministic Promise barriers.
const fsHooks = vi.hoisted(() => ({
  trustedRoot: '' as string,
  beforeReadFile: null as null | ((p: string, hasOptions: boolean) => Promise<void>),
  beforeRename: null as null | ((src: string, dest: string) => Promise<void>),
  beforeChmod: null as null | ((p: string) => Promise<void>),
  afterLstatMiss: null as null | ((p: string) => Promise<void>),
  beforeRestoreBytes: null as null | ((p: string) => Promise<void>)
}))

vi.mock('../../../src/main/ipc/workspaceRead', () => ({
  resolveWindowWorkspaceRoot: () => fsHooks.trustedRoot || null
}))

vi.mock('fs-extra', async(importOriginal) => {
  const actual = await importOriginal<typeof FsExtra>()
  return {
    ...actual,
    rename: async(src: Parameters<typeof actual.rename>[0], dest: Parameters<typeof actual.rename>[1]) => {
      if (fsHooks.beforeRename) await fsHooks.beforeRename(String(src), String(dest))
      return actual.rename(src, dest)
    }
  }
})

vi.mock('node:fs/promises', async(importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>()
  return {
    ...actual,
    default: {
      ...actual,
      readFile: async(...args: Parameters<typeof actual.readFile>) => {
        const p = String(args[0])
        const hasOptions = args.length > 1 && args[1] !== undefined
        if (fsHooks.beforeReadFile) await fsHooks.beforeReadFile(p, hasOptions)
        return actual.readFile(...args)
      },
      rename: async(src: Parameters<typeof actual.rename>[0], dest: Parameters<typeof actual.rename>[1]) => {
        if (fsHooks.beforeRename) await fsHooks.beforeRename(String(src), String(dest))
        return actual.rename(src, dest)
      },
      chmod: async(p: Parameters<typeof actual.chmod>[0], mode: Parameters<typeof actual.chmod>[1]) => {
        if (fsHooks.beforeChmod) await fsHooks.beforeChmod(String(p))
        return actual.chmod(p, mode)
      },
      lstat: async(...args: Parameters<typeof actual.lstat>) => {
        try {
          return await actual.lstat(...args)
        } catch (err) {
          if (fsHooks.afterLstatMiss) await fsHooks.afterLstatMiss(String(args[0]))
          throw err
        }
      }
    }
  }
})

import { ENCRYPTION_CHANNELS } from '../../../src/shared/types/encryption'
import { ASSETS_RENAME_CHANNELS } from '../../../src/shared/types/assetsRename'
import {
  documentEncryptionSessions
} from '../../../src/main/encryption/encryptionSessionStore'
import {
  decryptDocumentEnvelope,
  encryptDocumentEnvelope
} from '../../../src/main/encryption/documentEncryption'
import {
  getDocumentFileCommitVersion,
  issueDocumentWriteWindowGeneration,
  recordDocumentFileCommit,
  retireDocumentWriteScope,
  retireDocumentWriteWindow,
  runExclusiveDocumentPathMutation
} from '../../../src/main/filesystem'
import { DocumentWriteQueue } from '../../../src/main/filesystem/writeQueue'
import { AssetsRenameService } from '../../../src/main/assetsRename/assetsRenameService'
import { registerEncryptionHandlers } from '../../../src/main/ipc/encryption'
import { registerAssetsRenameHandlers } from '../../../src/main/ipc/assetsRename'
import { saveUnsavedFilesForUpdate } from '../../../src/main/menu/actions/file'

const saveOpts = {
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf' as const,
  adjustLineEndingOnSave: false
}

const makeDeferred = () => {
  let resolve!: () => void
  let reject!: (err: unknown) => void
  const promise = new Promise<void>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

const makeWindow = (id: number) => {
  const sent: Array<[string, ...unknown[]]> = []
  const destroyedListeners: Array<() => void> = []
  const win = {
    id,
    dead: false,
    destroyedListeners,
    sent,
    webContents: {
      id: id * 100,
      send: (ch: string, ...args: unknown[]) => {
        if (win.dead) return
        sent.push([ch, ...args])
        mocks.mainSendSpy(ch, ...args)
      },
      isDestroyed: () => win.dead,
      once: (ev: string, fn: () => void) => {
        if (ev === 'destroyed') destroyedListeners.push(fn)
      },
      off: vi.fn(),
      removeListener: vi.fn()
    },
    isDestroyed: () => win.dead
  }
  mocks.windows.set(id, win)
  mocks.webContentsToWin.set(win.webContents, { id })
  const gen = issueDocumentWriteWindowGeneration(id)
  return {
    win,
    sent,
    gen,
    meta: (tabId = 'mt-0', inst = `w${id}-inst1`, req = `req-${id}`, extra?: Record<string, unknown>) => ({
      windowGeneration: gen.windowGeneration,
      tabInstanceId: inst,
      requestId: req,
      ...extra
    }),
    close: () => {
      win.dead = true
      retireDocumentWriteWindow(id)
      for (const fn of destroyedListeners.splice(0)) fn()
    },
    event: { sender: win.webContents }
  }
}

const waitForChannel = async(
  sent: Array<[string, ...unknown[]]>,
  channels: string[],
  timeoutMs = 3000
): Promise<[string, ...unknown[]]> => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const found = sent.find(([ch]) => channels.includes(ch))
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out waiting for [${channels.join(', ')}]; got [${sent.map(([c]) => c).join(', ')}]`)
}

const tempDirs: string[] = []
const makeDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-arch21-'))
  tempDirs.push(dir)
  return dir
}

describe('PR #656 architect 21-failure matrix & watcher/rollback guards', () => {
  beforeEach(() => {
    mocks.mainSendSpy.mockClear()
    mocks.emitSpy.mockClear()
    mocks.showSaveDialogSpy.mockReset()
    mocks.showMessageBoxSpy.mockReset()
    mocks.windows.clear()
    mocks.webContentsToWin.clear()
    fsHooks.beforeReadFile = null
    fsHooks.beforeRename = null
    fsHooks.beforeChmod = null
    fsHooks.afterLstatMiss = null
    fsHooks.beforeRestoreBytes = null
    documentEncryptionSessions.clearAll()
    registerEncryptionHandlers()
  })

  afterEach(() => {
    fsHooks.beforeReadFile = null
    fsHooks.beforeRename = null
    fsHooks.beforeChmod = null
    fsHooks.afterLstatMiss = null
    fsHooks.beforeRestoreBytes = null
    documentEncryptionSessions.clearAll()
    for (const id of [...mocks.windows.keys()]) {
      retireDocumentWriteWindow(id)
    }
    mocks.windows.clear()
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true })
    }
  })

  it('V01/V02/V03/V04: eviction (1025 paths), late observe, stale reset, ABA, and close-window-confirm all block OLD overwrite', async() => {
    const dir = makeDir()
    const bump = (filePrefix: string) => {
      for (let j = 0; j < 1025; j += 1) {
        recordDocumentFileCommit(path.join(dir, `${filePrefix}-${j}.md`), undefined)
      }
    }

    // V01: lateEvict
    {
      const p = path.join(dir, 'v01.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(701)
      const b = makeWindow(702)
      const v0 = getDocumentFileCommitVersion(p)
      // B observes & writes NEW
      mocks.mainHandlers.get('mt::observe-document-version')?.(b.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: b.meta('mt-0', 'b1', 'bo') })
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'v01.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b1', 'bs1', { baseFileVersion: v0 }))
      await waitForChannel(b.sent, ['mt::tab-saved'])
      expect(readFileSync(p, 'utf8')).toBe('NEW')
      // Evict v01.md from 1024-path LRU
      bump('v01-other')
      // A late-registers v0 and saves OLD
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'a1', 'ao') })
      mocks.mainHandlers.get('mt::response-file-save')?.(a.event, 'mt-0', 'v01.md', p, 'OLD', saveOpts, dir, 2, a.meta('mt-0', 'a1', 'as1', { baseFileVersion: v0 }))
      const msg = await waitForChannel(a.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      expect(readFileSync(p, 'utf8'), 'V01 lateEvict must keep NEW').toBe('NEW')
      expect(msg[0], 'V01 must fail, not tab-saved').toBe('mt::tab-save-failure')
    }

    // V02: reloadEvict (stale reset: true with old version 0)
    {
      const p = path.join(dir, 'v02.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(703)
      const b = makeWindow(704)
      const v0 = getDocumentFileCommitVersion(p)
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'a2', 'ao') })
      mocks.mainHandlers.get('mt::observe-document-version')?.(b.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: b.meta('mt-0', 'b2', 'bo') })
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'v02.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b2', 'bs1', { baseFileVersion: v0 }))
      await waitForChannel(b.sent, ['mt::tab-saved'])
      bump('v02-other')
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, reset: true, writeMeta: a.meta('mt-0', 'a2', 'ar') })
      mocks.mainHandlers.get('mt::response-file-save')?.(a.event, 'mt-0', 'v02.md', p, 'OLD', saveOpts, dir, 2, a.meta('mt-0', 'a2', 'as1', { baseFileVersion: v0 }))
      const msg = await waitForChannel(a.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      expect(readFileSync(p, 'utf8'), 'V02 reloadEvict must keep NEW').toBe('NEW')
      expect(msg[0], 'V02 must fail, not tab-saved').toBe('mt::tab-save-failure')
    }

    // V03: ABA (version reused as 1 after eviction)
    {
      const q = new DocumentWriteQueue({ maxTrackedPaths: 1024 })
      const p = path.join(dir, 'v03.md')
      const sA = 'win:705:g:1:inst:a3:tab:mt-0'
      const sB = 'win:706:g:2:inst:b3:tab:mt-0'
      const v1 = q.recordFileCommit(p, sB)
      q.observeFileVersion(p, sA, { version: v1 })
      for (let j = 0; j < 1025; j += 1) q.recordFileCommit(path.join(dir, `v03-other-${j}.md`), undefined)
      const v2 = q.recordFileCommit(p, sB)
      expect(v2, 'V03 global commit version must never ABA-collide with evicted v1').toBeGreaterThan(v1)
      expect(q.isFileVersionConflict(p, sA, v1)).toBe(true)
    }

    // V04: evictQuit
    {
      const p = path.join(dir, 'v04.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(707)
      const b = makeWindow(708)
      const v0 = getDocumentFileCommitVersion(p)
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'v04.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b4', 'bs1', { baseFileVersion: v0 }))
      await waitForChannel(b.sent, ['mt::tab-saved'])
      bump('v04-other')
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'a4', 'ao') })
      mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
      mocks.mainHandlers.get('mt::close-window-confirm')?.(
        a.event,
        [{ id: 'mt-0', filename: 'v04.md', pathname: p, markdown: 'OLD', options: saveOpts, defaultPath: dir, revision: 2, writeMeta: a.meta('mt-0', 'a4', 'ac1', { baseFileVersion: v0 }) }],
        'close-v04'
      )
      const msg = await waitForChannel(a.sent, ['mt::close-window-cancelled', 'mt::flush-saved-and-close-window'])
      expect(readFileSync(p, 'utf8'), 'V04 evictQuit must keep NEW').toBe('NEW')
      expect(msg[0], 'V04 must emit close-window-cancelled').toBe('mt::close-window-cancelled')
    }
  })

  it('C01/C02/C03: late unlock/encrypt/changePassword after window close must NOT recreate session', async() => {
    const dir = makeDir()

    // C01: late unlock
    {
      const p = path.join(dir, 'c01.md')
      const enc = await encryptDocumentEnvelope(Buffer.from('SECRET', 'utf8'), 'pw-1')
      writeFileSync(p, enc.envelope, 'utf8')
      enc.derivedKey.fill(0)
      enc.salt.fill(0)

      const a = makeWindow(711)
      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeReadFile = async(fp) => {
        if (path.resolve(fp) === path.resolve(p)) {
          reached.resolve()
          await gate.promise
        }
      }
      const unlockPromise = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.unlock)?.(a.event, {
        tabId: 'mt-0', pathname: p, password: 'pw-1'
      }) as Promise<{ ok: boolean }>
      await reached.promise
      a.close()
      gate.resolve()
      const res = await unlockPromise
      expect(res.ok, 'C01 late unlock after close must fail').toBe(false)
      expect(documentEncryptionSessions.getSessionForWindow('mt-0', 711), 'C01 session must not exist').toBeUndefined()
    }

    // C02: late encrypt completing during chmod after close
    {
      fsHooks.beforeReadFile = null
      const p = path.join(dir, 'c02.md')
      const pB = path.join(dir, 'c02-b.md')
      writeFileSync(p, 'INIT', 'utf8')
      writeFileSync(pB, 'B-INIT', 'utf8')
      const a = makeWindow(712)
      const b = makeWindow(713)
      const bRes = await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)?.(b.event, {
        tabId: 'mt-0', pathname: pB, filename: 'c02-b.md', markdown: 'B-DATA', password: 'pw-b', options: saveOpts
      }) as { ok: boolean }
      expect(bRes.ok).toBe(true)

      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeChmod = async(fp) => {
        if (fp.includes('c02.md')) {
          reached.resolve()
          await gate.promise
        }
      }
      const encPromise = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)?.(a.event, {
        tabId: 'mt-0', pathname: p, filename: 'c02.md', markdown: 'OLD', password: 'pw-a', options: saveOpts
      }) as Promise<{ ok: boolean }>
      await reached.promise
      a.close()
      gate.resolve()
      await encPromise
      expect(documentEncryptionSessions.getSessionForWindow('mt-0', 712), 'C02 A session must NOT be recreated after close').toBeUndefined()
      expect(documentEncryptionSessions.getSessionForWindow('mt-0', 713), 'C02 B session must remain alive').toBeDefined()
    }

    // C03: late changePassword completing during chmod after close
    {
      fsHooks.beforeChmod = null
      const p = path.join(dir, 'c03.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(714)
      const initRes = await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)?.(a.event, {
        tabId: 'mt-0', pathname: p, filename: 'c03.md', markdown: 'OLD', password: 'pw-1', options: saveOpts
      }) as { ok: boolean }
      expect(initRes.ok).toBe(true)

      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeChmod = async(fp) => {
        if (fp.includes('c03.md')) {
          reached.resolve()
          await gate.promise
        }
      }
      const cpPromise = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.changePassword)?.(a.event, {
        tabId: 'mt-0', pathname: p, currentPassword: 'pw-1', newPassword: 'pw-2', markdown: 'OLD', options: saveOpts
      }) as Promise<{ ok: boolean }>
      await reached.promise
      a.close()
      gate.resolve()
      await cpPromise
      expect(documentEncryptionSessions.getSessionForWindow('mt-0', 714), 'C03 A session must NOT be recreated after close').toBeUndefined()
    }
  })

  it('C04/C05/C06: encrypt/changePassword/removeEncryption without writeMeta must NOT overwrite another window NEW commit', async() => {
    const dir = makeDir()

    // C04: encrypt
    {
      const p = path.join(dir, 'c04.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(721)
      const b = makeWindow(722)
      const v0 = getDocumentFileCommitVersion(p)
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'a1', 'ao') })
      mocks.mainHandlers.get('mt::observe-document-version')?.(b.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: b.meta('mt-0', 'b1', 'bo') })
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'c04.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b1', 'bs', { baseFileVersion: v0 }))
      await waitForChannel(b.sent, ['mt::tab-saved'])
      const dataBefore = readFileSync(p, 'utf8')
      const res = await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)?.(a.event, {
        tabId: 'mt-0', pathname: p, filename: 'c04.md', markdown: 'OLD', password: 'pw', options: saveOpts
      }) as { ok: boolean }
      expect(readFileSync(p, 'utf8'), 'C04 encrypt must NOT overwrite B NEW').toBe(dataBefore)
      expect(res.ok).toBe(false)
    }

    // C05: changePassword
    {
      const p = path.join(dir, 'c05.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(723)
      const b = makeWindow(724)
      await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)?.(a.event, {
        tabId: 'mt-0', pathname: p, filename: 'c05.md', markdown: 'INIT', password: 'pw1', options: saveOpts
      })
      await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.unlock)?.(b.event, {
        tabId: 'mt-0', pathname: p, password: 'pw1'
      })
      const v0 = getDocumentFileCommitVersion(p)
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'a2', 'ao') })
      mocks.mainHandlers.get('mt::observe-document-version')?.(b.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: b.meta('mt-0', 'b2', 'bo') })
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'c05.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b2', 'bs', { baseFileVersion: v0 }))
      await waitForChannel(b.sent, ['mt::tab-saved'])
      const dataBefore = readFileSync(p, 'utf8')
      const decCheck = await decryptDocumentEnvelope(dataBefore, 'pw1')
      expect(decCheck.ok && decCheck.plaintext).toBe('NEW')
      const res = await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.changePassword)?.(a.event, {
        tabId: 'mt-0', pathname: p, currentPassword: 'pw1', newPassword: 'pw2', markdown: 'OLD', options: saveOpts
      }) as { ok: boolean }
      expect(readFileSync(p, 'utf8'), 'C05 changePassword must NOT overwrite B NEW').toBe(dataBefore)
      expect(res.ok).toBe(false)
    }

    // C06: removeEncryption
    {
      const p = path.join(dir, 'c06.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(725)
      const b = makeWindow(726)
      await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)?.(a.event, {
        tabId: 'mt-0', pathname: p, filename: 'c06.md', markdown: 'INIT', password: 'pw1', options: saveOpts
      })
      await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.unlock)?.(b.event, {
        tabId: 'mt-0', pathname: p, password: 'pw1'
      })
      const v0 = getDocumentFileCommitVersion(p)
      mocks.mainHandlers.get('mt::observe-document-version')?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'a3', 'ao') })
      mocks.mainHandlers.get('mt::observe-document-version')?.(b.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: b.meta('mt-0', 'b3', 'bo') })
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'c06.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b3', 'bs', { baseFileVersion: v0 }))
      await waitForChannel(b.sent, ['mt::tab-saved'])
      const dataBefore = readFileSync(p, 'utf8')
      const res = await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.removeEncryption)?.(a.event, {
        tabId: 'mt-0', pathname: p, currentPassword: 'pw1', markdown: 'OLD', options: saveOpts
      }) as { ok: boolean }
      expect(readFileSync(p, 'utf8'), 'C06 removeEncryption must NOT overwrite B NEW').toBe(dataBefore)
      expect(res.ok).toBe(false)
    }
  })

  it('P03/P04: ordinary save must coordinate on path lock with mt::rename and assetsRename (cross-window & same-scope)', async() => {
    const dir = makeDir()

    // P03: mt::rename paused before fsRename(orig, two), B saves NEW to two.md
    {
      fsHooks.trustedRoot = dir
      registerAssetsRenameHandlers({ getEditorWindows: () => [] })
      const orig = path.join(dir, 'p03-orig.md')
      const two = path.join(dir, 'p03-two.md')
      writeFileSync(orig, '<img src="p03-orig.assets/a.svg">', 'utf8')
      const a = makeWindow(731)
      const b = makeWindow(732)
      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeRename = async(src, dest) => {
        if (path.resolve(src) === path.resolve(orig) && path.resolve(dest) === path.resolve(two)) {
          reached.resolve()
          await gate.promise
        }
      }
      const renamePromise = mocks.mainHandlers.get('mt::rename')?.(a.event, {
        id: 'mt-0', pathname: orig, newPathname: two, writeMeta: a.meta('mt-0', 'a1', 'ar1', { opSeq: 1 })
      })
      await reached.promise
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'p03-two.md', two, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b1', 'bs1', { basePathOpSeq: 0 }))
      // B must NOT complete before rename releases the path lock
      await new Promise((resolve) => setTimeout(resolve, 30))
      const bSavedBeforeRelease = b.sent.some(([ch]) => ch === 'mt::tab-saved')
      gate.resolve()
      await renamePromise
      await waitForChannel(b.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      expect(bSavedBeforeRelease, 'P03 ordinary save must wait for rename path lock').toBe(false)
      // If B won AFTER rename committed, B should be blocked by version conflict (not silent overwrite)
      // Either way two.md must not hold stale OLD overwritten on top of confirmed NEW
      expect(existsSync(two)).toBe(true)
    }

    // P04: sameScope ordinary save during assetsRename must NOT recreate orig.md
    {
      fsHooks.beforeRename = null
      const orig = path.join(dir, 'p04-orig.md')
      const two = path.join(dir, 'p04-two.md')
      const oa = path.join(dir, 'p04-orig.assets')
      mkdirSync(oa)
      writeFileSync(path.join(oa, 'a.svg'), '<svg/>', 'utf8')
      writeFileSync(orig, '<img src="p04-orig.assets/a.svg">', 'utf8')
      const a = makeWindow(733)
      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeReadFile = async(fp, hasOpts) => {
        if (hasOpts && path.resolve(fp) === path.resolve(two)) {
          reached.resolve()
          await gate.promise
        }
      }
      const execPromise = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(a.event, {
        tabId: 'mt-0',
        fromPath: orig,
        toPath: two,
        rootPath: dir,
        renameAssetsDir: true,
        openTabs: [],
        writeMeta: a.meta('mt-0', 'a4', 'ar4', { opSeq: 1 })
      }) as Promise<{ ok: boolean }>
      await reached.promise
      // Same A attempts ordinary save to orig.md with basePathOpSeq=0 while assetsRename holds lock
      mocks.mainHandlers.get('mt::response-file-save')?.(a.event, 'mt-0', 'p04-orig.md', orig, 'NEW', saveOpts, dir, 1, a.meta('mt-0', 'a4', 'as4', { basePathOpSeq: 0 }))
      await new Promise((resolve) => setTimeout(resolve, 30))
      gate.resolve()
      const res = await execPromise
      await waitForChannel(a.sent, ['mt::tab-save-skipped', 'mt::tab-saved', 'mt::tab-save-failure'])
      expect(res.ok).toBe(true)
      expect(existsSync(orig), 'P04 same-scope save must NOT recreate orig.md after rename succeeded').toBe(false)
    }
  })

  it('R01/R02: backup read failure stops before rewriting links; restore failure keeps moved doc + assets paired and reports rollbackFailed=true', async() => {
    const dir = makeDir()

    // R01: backup read fails (no encoding option) while text read succeeds
    {
      const orig = path.join(dir, 'r01-orig.md')
      const two = path.join(dir, 'r01-two.md')
      const oa = path.join(dir, 'r01-orig.assets')
      mkdirSync(oa)
      writeFileSync(path.join(oa, 'a.svg'), '<svg/>', 'utf8')
      const origBody = '<img src="r01-orig.assets/a.svg">'
      writeFileSync(orig, origBody, 'utf8')

      fsHooks.beforeReadFile = async(fp, hasOpts) => {
        if (!hasOpts && path.resolve(fp) === path.resolve(two)) {
          throw new Error('fault backup two.md')
        }
      }
      const svc = new AssetsRenameService({
        probeOpenTabs: async() => ({ ok: true, tabs: [] })
      })
      const res = await svc.execute(
        { fromPath: orig, toPath: two, rootPath: dir, renameAssetsDir: true, openTabs: [] },
        {
          beforeMutate: () => null
        }
      )
      expect(res.ok).toBe(false)
      expect(res.rewriteFailed).toBe(true)
      expect(res.rollbackFailed).toBe(false)
      expect(res.actualDocPath).toBe(orig)
      expect(res.actualAssetsDir).toBe(oa)
      expect(readFileSync(orig, 'utf8'), 'R01 orig.md must retain original links, NOT two.assets').toBe(origBody)
      expect(existsSync(oa)).toBe(true)
      expect(existsSync(two)).toBe(false)
    }

    // R02: restoreFileBytes throws during blockedBeforeCommit rollback
    {
      fsHooks.beforeReadFile = null
      const orig = path.join(dir, 'r02-orig.md')
      const two = path.join(dir, 'r02-two.md')
      const oa = path.join(dir, 'r02-orig.assets')
      const ta = path.join(dir, 'r02-two.assets')
      mkdirSync(oa)
      writeFileSync(path.join(oa, 'a.svg'), '<svg/>', 'utf8')
      writeFileSync(orig, '<img src="r02-orig.assets/a.svg">', 'utf8')

      let retired = false
      const svc = new AssetsRenameService({
        probeOpenTabs: async() => ({ ok: true, tabs: [] }),
        rewriteDiskFile: async(fp, transform) => {
          const text = await fsPromises.readFile(fp, 'utf8')
          const out = transform(text)
          if (out.rewrittenCount > 0) {
            writeFileSync(fp, out.markdown, 'utf8')
            retired = true // retire strictly after Step 3 wrote rewritten bytes
          }
          return out
        }
      })
      const res = await svc.execute(
        { fromPath: orig, toPath: two, rootPath: dir, renameAssetsDir: true, openTabs: [] },
        {
          beforeMutate: () => (retired ? 'retired' : null),
          restoreFileBytes: async() => {
            throw new Error('fault restore bytes')
          }
        }
      )
      expect(res.ok).toBe(false)
      expect(res.rollbackFailed).toBe(true)
      expect(res.actualDocPath, 'R02 must keep rewritten doc at two.md paired with two.assets').toBe(two)
      expect(res.actualAssetsDir, 'R02 must keep assets at two.assets paired with two.md').toBe(ta)
      expect(existsSync(two)).toBe(true)
      expect(existsSync(ta)).toBe(true)
      expect(readFileSync(two, 'utf8')).toContain('r02-two.assets/a.svg')
      expect(existsSync(orig)).toBe(false)
    }
  })

  it('P01/P02/P05: ordinary save must wait on path lock during assetsRename doc move, Step 3 rollback, and R12-12 commit rollback', async() => {
    const dir = makeDir()
    fsHooks.trustedRoot = dir
    registerAssetsRenameHandlers({ getEditorWindows: () => [] })

    // P02: toMoved — pause right before moving orig.md -> two.md, B saves NEW to two.md
    {
      const orig = path.join(dir, 'p02-orig.md')
      const two = path.join(dir, 'p02-two.md')
      const oa = path.join(dir, 'p02-orig.assets')
      mkdirSync(oa)
      writeFileSync(path.join(oa, 'a.svg'), '<svg/>', 'utf8')
      const origBody = '<img src="p02-orig.assets/a.svg">'
      writeFileSync(orig, origBody, 'utf8')
      const a = makeWindow(741)
      const b = makeWindow(742)
      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeRename = async(src, dest) => {
        if (path.resolve(src) === path.resolve(orig) && path.resolve(dest) === path.resolve(two)) {
          reached.resolve()
          await gate.promise
        }
      }
      const execPromise = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(a.event, {
        tabId: 'mt-0',
        fromPath: orig,
        toPath: two,
        rootPath: dir,
        renameAssetsDir: true,
        openTabs: [],
        writeMeta: a.meta('mt-0', 'a-p02', 'ar-p02', { opSeq: 1 })
      }) as Promise<{ ok: boolean }>
      await reached.promise
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'p02-two.md', two, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b-p02', 'bs-p02', { basePathOpSeq: 0, baseFileVersion: 0 }))
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(b.sent.some(([ch]) => ch === 'mt::tab-saved'), 'P02 B save must wait for assetsRename lock').toBe(false)
      gate.resolve()
      const res = await execPromise
      await waitForChannel(b.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      expect(res.ok).toBe(true)
      // B must NOT have overwritten two.md's rewritten links with stale un-renamed NEW
      expect(readFileSync(two, 'utf8')).toContain('p02-two.assets/a.svg')
      expect(b.sent.some(([ch]) => ch === 'mt::tab-save-failure')).toBe(true)
    }

    // P01: rollbackLate — Step 3 read fails, pause after lstat(orig.md) ENOENT, B saves NEW to orig.md
    {
      fsHooks.beforeRename = null
      const orig = path.join(dir, 'p01-orig.md')
      const two = path.join(dir, 'p01-two.md')
      const oa = path.join(dir, 'p01-orig.assets')
      mkdirSync(oa)
      writeFileSync(path.join(oa, 'a.svg'), '<svg/>', 'utf8')
      const origBody = '<img src="p01-orig.assets/a.svg">'
      writeFileSync(orig, origBody, 'utf8')
      const a = makeWindow(743)
      const b = makeWindow(744)
      const reached = makeDeferred()
      const gate = makeDeferred()
      fsHooks.beforeReadFile = async(fp, hasOpts) => {
        if (hasOpts && path.resolve(fp) === path.resolve(two)) {
          throw new Error('fault read two.md')
        }
      }
      fsHooks.afterLstatMiss = async(fp) => {
        if (path.resolve(fp) === path.resolve(orig) && existsSync(two)) {
          fsHooks.afterLstatMiss = null
          reached.resolve()
          await gate.promise
        }
      }
      const execPromise = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(a.event, {
        tabId: 'mt-0',
        fromPath: orig,
        toPath: two,
        rootPath: dir,
        renameAssetsDir: true,
        openTabs: [],
        writeMeta: a.meta('mt-0', 'a-p01', 'ar-p01', { opSeq: 1 })
      }) as Promise<{ ok: boolean; rollbackFailed?: boolean }>
      await reached.promise
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'p01-orig.md', orig, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b-p01', 'bs-p01', { basePathOpSeq: 0, baseFileVersion: 0 }))
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(b.sent.some(([ch]) => ch === 'mt::tab-saved'), 'P01 B save must wait during rollback').toBe(false)
      const rollbackEvents: string[] = []
      gate.resolve()
      const res = await execPromise.then((r) => { rollbackEvents.push('rollback-done'); return r })
      const bMsg = await waitForChannel(b.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      rollbackEvents.push(`b-${bMsg[0]}`)
      expect(res.ok).toBe(false)
      expect(res.rollbackFailed).toBe(false)
      expect(rollbackEvents[0], 'P01 rollback MUST finish before B save acquires lock').toBe('rollback-done')
      // Because B waited until rollback finished cleanly, NEW is NEVER clobbered by old origBody.
      expect(readFileSync(orig, 'utf8')).toBe('NEW')
    }

    // P05: commitRollbackLate — retire A after Step 3 wrote links, pause after lstat(orig.md) ENOENT, B saves orig.md
    {
      fsHooks.beforeReadFile = null
      fsHooks.afterLstatMiss = null
      const orig = path.join(dir, 'p05-orig.md')
      const two = path.join(dir, 'p05-two.md')
      const oa = path.join(dir, 'p05-orig.assets')
      mkdirSync(oa)
      writeFileSync(path.join(oa, 'a.svg'), '<svg/>', 'utf8')
      const origBody = '<img src="p05-orig.assets/a.svg">'
      writeFileSync(orig, origBody, 'utf8')
      const a = makeWindow(745)
      const b = makeWindow(746)
      const reached = makeDeferred()
      const gate = makeDeferred()
      let retired = false
      fsHooks.afterLstatMiss = async(fp) => {
        if (retired && path.resolve(fp) === path.resolve(orig)) {
          fsHooks.afterLstatMiss = null
          reached.resolve()
          await gate.promise
        }
      }
      const svc = new AssetsRenameService({
        probeOpenTabs: async() => ({ ok: true, tabs: [] }),
        rewriteDiskFile: async(fp, transform) => {
          const text = await fsPromises.readFile(fp, 'utf8')
          const out = transform(text)
          if (out.rewrittenCount > 0) {
            writeFileSync(fp, out.markdown, 'utf8')
            retired = true
          }
          return out
        }
      })
      const execPromise = svc.execute(
        { fromPath: orig, toPath: two, rootPath: dir, renameAssetsDir: true, openTabs: [] },
        {
          runExclusiveCommit: (task) => runExclusiveDocumentPathMutation(a.win.id, 'mt-0', a.meta('mt-0', 'a-p05', 'ar-p05', { opSeq: 1 }), task, [orig, two]),
          beforeMutate: () => (retired ? 'retired' : null)
        }
      )
      await reached.promise
      mocks.mainHandlers.get('mt::response-file-save')?.(b.event, 'mt-0', 'p05-orig.md', orig, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b-p05', 'bs-p05', { basePathOpSeq: 0, baseFileVersion: 0 }))
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(b.sent.some(([ch]) => ch === 'mt::tab-saved'), 'P05 B save must wait during commit rollback').toBe(false)
      const rollbackEvents: string[] = []
      gate.resolve()
      const res = await execPromise.then((r) => { rollbackEvents.push('rollback-done'); return r })
      const bMsg = await waitForChannel(b.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      rollbackEvents.push(`b-${bMsg[0]}`)
      expect(res.ok).toBe(false)
      expect(res.rollbackFailed).toBe(false)
      expect(rollbackEvents[0], 'P05 commit rollback MUST finish before B save acquires lock').toBe('rollback-done')
      expect(readFileSync(orig, 'utf8')).toBe('NEW')
    }
  })

  it('LOCKS-60: 60 interleaved cross-window mutations keep max concurrency 1 and release on throws', async() => {
    const dir = makeDir()
    const p = path.join(dir, 'lock-p.md')
    const to = path.join(dir, 'lock-to.md')
    let active = 0
    let max = 0
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, (_, i) =>
        runExclusiveDocumentPathMutation(
          i % 2 ? 7 : 8,
          'mt-0',
          undefined,
          async() => {
            max = Math.max(max, ++active)
            await new Promise((resolve) => setImmediate(resolve))
            active -= 1
            if (i % 10 === 0) throw new Error('boom')
          },
          i % 2 ? [p, to, p] : [to, p]
        )
      )
    )
    expect(max).toBe(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(6)
  })

  it('V05/V06/watcher: restored tab and watcher source paths capture baseFileVersion before loadMarkdownFile and propagate it to renderer', () => {
    const winEditorSrc = readFileSync(
      path.resolve(__dirname, '../../../src/main/windows/editor.ts'),
      'utf8'
    )
    const watcherSrc = readFileSync(
      path.resolve(__dirname, '../../../src/main/filesystem/watcher.ts'),
      'utf8'
    )
    const rendererEditorSrc = readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/store/editor.ts'),
      'utf8'
    )
    // V05: restoreTabFromDisk always attaches baseFileVersion onto restored tab
    expect(winEditorSrc).toContain('tab.baseFileVersion = baseFileVersion')
    // V06: incremental restore sends reconcile IPC with baseFileVersion even when markdown matches
    expect(winEditorSrc).toContain('if (publishIncrementally && (isDiskEncrypted || diskChanged || tab.isSaved))')
    // Renderer RESTORE_BUFFERED_STATE reads baseFileVersion and observes it
    expect(rendererEditorSrc).toContain('rawBaseVersionByOldId.get(oldId)')
    // Watcher captures baseFileVersion before loadMarkdownFile on both add and change
    const watcherMatches = watcherSrc.match(/const baseFileVersion = getDocumentFileCommitVersion\(pathname\)/g) ?? []
    expect(watcherMatches.length).toBeGreaterThanOrEqual(2)
    expect(watcherSrc).toContain('file.data.baseFileVersion = baseFileVersion')
    expect(watcherSrc).toContain('data.baseFileVersion = baseFileVersion')
    // loadChange advances baseline when external change is accepted
    expect(rendererEditorSrc).toContain('recordObservedBaseFileVersion(oldId, pathname, changeBaseFileVersion, true, changeDiskDigest)')
  })

  it('mt::observe-document-version enforces sender liveness, payload types, and active bound scope', async() => {
    const dir = makeDir()
    const p = path.join(dir, 'observe-guard.md')
    writeFileSync(p, 'INIT', 'utf8')
    const a = makeWindow(751)
    const b = makeWindow(752)
    const v0 = getDocumentFileCommitVersion(p)
    const handler = mocks.mainHandlers.get('mt::observe-document-version')
    expect(handler).toBeTypeOf('function')

    // Non-string payloads must be ignored without throwing
    expect(() => handler?.(a.event, { id: 123, pathname: p, version: v0, writeMeta: a.meta('mt-0', 'g1', 'o1') })).not.toThrow()
    expect(() => handler?.(a.event, { id: 'mt-0', pathname: { bad: true }, version: v0, writeMeta: a.meta('mt-0', 'g1', 'o2') })).not.toThrow()

    // Destroyed window sender must be ignored
    const deadWin = makeWindow(753)
    mocks.webContentsToWin.set(deadWin.win.webContents, deadWin.win)
    deadWin.close()
    expect(() =>
      handler?.(deadWin.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: deadWin.meta('mt-0', 'dead1', 'od') })
    ).not.toThrow()

    // Missing writeMeta, stale generation, and retired tabInstanceId must be ignored
    const oldMeta = a.meta('mt-0', 'stale-inst', 'os')
    const retiredMeta = a.meta('mt-0', 'retired-inst', 'or')
    retireDocumentWriteScope(p, 'mt-0', a.win.id, retiredMeta)
    handler?.(a.event, { id: 'mt-0', pathname: p, version: v0 })
    handler?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: retiredMeta })
    handler?.(a.event, {
      id: 'mt-0',
      pathname: p,
      version: v0,
      writeMeta: { windowGeneration: oldMeta.windowGeneration - 1, tabInstanceId: 'old-gen' }
    })

    // Valid active sender observes v0; B commits NEW; A saving with observed v0 must conflict
    handler?.(a.event, { id: 'mt-0', pathname: p, version: v0, writeMeta: a.meta('mt-0', 'live-a', 'oa') })
    mocks.mainHandlers.get('mt::response-file-save')?.(
      b.event,
      'mt-0',
      'observe-guard.md',
      p,
      'NEW',
      saveOpts,
      dir,
      1,
      b.meta('mt-0', 'live-b', 'sb1', { baseFileVersion: v0 })
    )
    await waitForChannel(b.sent, ['mt::tab-saved'])
    expect(readFileSync(p, 'utf8')).toBe('NEW')

    mocks.mainHandlers.get('mt::response-file-save')?.(
      a.event,
      'mt-0',
      'observe-guard.md',
      p,
      'OLD',
      saveOpts,
      dir,
      2,
      a.meta('mt-0', 'live-a', 'sa1', { baseFileVersion: v0 })
    )
    const msgA = await waitForChannel(a.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
    expect(readFileSync(p, 'utf8')).toBe('NEW')
    expect(msgA[0]).toBe('mt::tab-save-failure')
  })

  it('P0-1: missing baseline on existing file fails closed for save, close-confirm, and encrypt', async() => {
    const dir = makeDir()
    // Plain save without baseFileVersion or prior observation
    {
      const p = path.join(dir, 'nobase-save.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(761)
      const b = makeWindow(762)
      mocks.mainHandlers.get('mt::response-file-save')?.(
        b.event, 'mt-0', 'nobase-save.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b1', 'bs1')
      )
      await waitForChannel(b.sent, ['mt::tab-saved'])
      expect(readFileSync(p, 'utf8')).toBe('NEW')

      mocks.mainHandlers.get('mt::response-file-save')?.(
        a.event, 'mt-0', 'nobase-save.md', p, 'OLD', saveOpts, dir, 2, a.meta('mt-0', 'a1', 'as1')
      )
      const msg = await waitForChannel(a.sent, ['mt::tab-saved', 'mt::tab-save-failure', 'mt::tab-save-skipped'])
      expect(readFileSync(p, 'utf8')).toBe('NEW')
      expect(msg[0]).toBe('mt::tab-save-failure')
    }

    // Close-window-confirm without baseline must cancel close and keep NEW
    {
      const p = path.join(dir, 'nobase-close.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(763)
      const b = makeWindow(764)
      mocks.mainHandlers.get('mt::response-file-save')?.(
        b.event, 'mt-0', 'nobase-close.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b2', 'bs2')
      )
      await waitForChannel(b.sent, ['mt::tab-saved'])
      mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
      mocks.mainHandlers.get('mt::close-window-confirm')?.(
        a.event,
        [{ id: 'mt-0', filename: 'nobase-close.md', pathname: p, markdown: 'OLD', options: saveOpts, defaultPath: dir, revision: 2, writeMeta: a.meta('mt-0', 'a2', 'ac1') }],
        'close-nobase'
      )
      const closeMsg = await waitForChannel(a.sent, ['mt::close-window-cancelled', 'mt::flush-saved-and-close-window'])
      expect(readFileSync(p, 'utf8')).toBe('NEW')
      expect(closeMsg[0]).toBe('mt::close-window-cancelled')
    }

    // Encrypt without baseline must return conflict and keep NEW plaintext
    {
      const p = path.join(dir, 'nobase-enc.md')
      writeFileSync(p, 'INIT', 'utf8')
      const a = makeWindow(765)
      const b = makeWindow(766)
      mocks.mainHandlers.get('mt::response-file-save')?.(
        b.event, 'mt-0', 'nobase-enc.md', p, 'NEW', saveOpts, dir, 1, b.meta('mt-0', 'b3', 'bs3')
      )
      await waitForChannel(b.sent, ['mt::tab-saved'])
      const encryptHandler = mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.encrypt)!
      const res = await encryptHandler(a.event, {
        tabId: 'mt-0',
        pathname: p,
        password: 'pw-nobase',
        markdown: 'OLD',
        options: saveOpts,
        writeMeta: a.meta('mt-0', 'a3', 'ae1')
      }) as { ok: boolean; reason?: string }
      expect(res.ok).toBe(false)
      expect(res.reason).toBe('conflict')
      expect(readFileSync(p, 'utf8')).toBe('NEW')
    }
  })

  it('P0-2: saveUnsavedFilesForUpdate fails fast during active rename/rollback without deadlock or overwrite', async() => {
    const dir = makeDir()
    fsHooks.trustedRoot = dir
    const p = path.join(dir, 'upd-orig.md')
    const to = path.join(dir, 'upd-two.md')
    const pa = path.join(dir, 'upd-orig.assets')
    writeFileSync(p, '<img src="upd-orig.assets/a.svg">', 'utf8')
    mkdirSync(pa)
    writeFileSync(path.join(pa, 'a.svg'), '<svg/>', 'utf8')

    const a = makeWindow(771)
    const b = makeWindow(772)
    const entered = makeDeferred()
    const release = makeDeferred()
    fsHooks.beforeRename = async(_src, dest) => {
      if (dest === to) {
        entered.resolve()
        await release.promise
      }
    }
    const renameJob = mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)!(a.event, {
      tabId: 'mt-0',
      fromPath: p,
      toPath: to,
      writeMeta: a.meta('mt-0', 'a-upd', 'op-upd', { opSeq: 1 }),
      renameAssetsDir: true
    })
    await entered.promise

    const ok = await saveUnsavedFilesForUpdate(b.win as never, [{
      id: 'mt-0',
      filename: 'upd-two.md',
      pathname: to,
      markdown: 'NEW',
      options: saveOpts,
      defaultPath: dir,
      revision: 2,
      writeMeta: b.meta('mt-0', 'b-upd', 'bu1', { opSeq: 1, baseFileVersion: 0 })
    }])
    expect(ok).toBe(false)
    expect(b.sent.some(([ch]) => ch === 'mt::tab-save-failure')).toBe(true)
    expect(b.sent.some(([ch]) => ch === 'mt::tab-saved')).toBe(false)

    release.resolve()
    await renameJob
    expect(readFileSync(to, 'utf8')).toBe('<img src="upd-two.assets/a.svg">')
  })

  it('P2: pinned versions prevent unrelated eviction false conflicts, ignore stale non-reset observations, and keep Bloom FP low', () => {
    const q = new DocumentWriteQueue({ maxTrackedPaths: 1024 })
    const p = '/docs/pinned.md'
    const sA = 'win:801:g:1:inst:a1:tab:mt-0'
    const sB = 'win:802:g:2:inst:b1:tab:mt-0'

    // delayedObservation: stale non-reset observe(0, false) after reset(1, true) is ignored
    q.observeFileVersion(p, sA, { version: 0 })
    const v1 = q.recordFileCommit(p, sB)
    q.observeFileVersion(p, sA, { version: v1, reset: true })
    q.observeFileVersion(p, sA, { version: 0, reset: false })
    expect(q.isFileVersionConflict(p, sA, v1)).toBe(false)

    // sameWriter & freshAfterEviction: 1025 unrelated commits do not bump pinned path
    for (let i = 0; i < 1025; i += 1) {
      q.recordFileCommit(`/docs/other-${i}.md`, undefined)
    }
    expect(q.getFileCommitVersion(p)).toBe(v1)
    expect(q.isFileVersionConflict(p, sB, v1)).toBe(false)
    expect(q.isFileVersionConflict(p, sA, v1)).toBe(false)

    // bloom: observed path at v0 survives 65,536 unrelated commits
    const q2 = new DocumentWriteQueue({ maxTrackedPaths: 1024 })
    const pZero = '/docs/zero.md'
    q2.observeFileVersion(pZero, sA, { version: 0 })
    for (let i = 1; i <= 65536; i += 1) {
      q2.recordFileCommit(`/docs/set/file-${i}.md`, undefined)
    }
    expect(q2.getFileCommitVersion(pZero)).toBe(0)
    expect(q2.isFileVersionConflict(pZero, sA, 0)).toBe(false)

    // bloomRate: < 1% false positives across 10,000 never-committed paths after 65,536 commits
    let positives = 0
    for (let k = 0; k < 10000; k += 1) {
      if (q2.getFileCommitVersion(`/docs/control/doc-${k}.md`) > 0) positives += 1
    }
    expect(positives).toBeLessThan(100)
  })

  it('P3: renderer loadChange sends recordObservedBaseFileVersion only once per external change', () => {
    const rendererEditorSrc = readFileSync(
      path.resolve(__dirname, '../../../src/renderer/src/store/editor.ts'),
      'utf8'
    )
    const start = rendererEditorSrc.indexOf('loadChange(change: FileChangePayload): void {')
    const end = rendererEditorSrc.indexOf('FORMAT_LINK_CLICK(', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const body = rendererEditorSrc.slice(start, end)
    const matches = body.match(/recordObservedBaseFileVersion\(/g) ?? []
    expect(matches).toHaveLength(1)
  })
})
