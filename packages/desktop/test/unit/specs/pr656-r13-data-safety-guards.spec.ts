import fsPromises from 'node:fs/promises'
import { createHash, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const mainListeners = new Map<string, (...args: unknown[]) => unknown>()
  const mainInvokeHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const emitSpy = vi.fn()
  const showSaveDialogSpy = vi.fn()
  const showMessageBoxSpy = vi.fn()
  const existsSpy = vi.fn(async(_targetPath?: string) => false)
  const fsRenameSpy = vi.fn()
  const windows = new Map<
    number,
    {
      id: number
      destroyed: boolean
      sent: Array<unknown[]>
      win: {
        id: number
        isDestroyed: () => boolean
        webContents: {
          id: number
          __winId: number
          isDestroyed: () => boolean
          once: () => void
          removeListener: () => void
          getURL: () => string
          send: (...args: unknown[]) => void
        }
      }
    }
  >()
  const fsWriteHooks = new Map<string, { before?: () => Promise<void>; after?: () => Promise<void> }>()
  let beforeOnCommitSuccess: (() => Promise<void> | void) | null = null

  const createWin = (id: number) => {
    const ctx = {
      id,
      destroyed: false,
      sent: [] as Array<unknown[]>,
      win: {
        id,
        isDestroyed: () => ctx.destroyed,
        webContents: {
          id,
          __winId: id,
          isDestroyed: () => ctx.destroyed,
          once: () => {},
          removeListener: () => {},
          getURL: () => '',
          send: (...args: unknown[]) => {
            ctx.sent.push(args)
          }
        }
      }
    }
    windows.set(id, ctx)
    return ctx
  }

  return {
    mainListeners,
    mainInvokeHandlers,
    emitSpy,
    showSaveDialogSpy,
    showMessageBoxSpy,
    existsSpy,
    fsRenameSpy,
    windows,
    fsWriteHooks,
    createWin,
    getBeforeOnCommitSuccess: () => beforeOnCommitSuccess,
    setBeforeOnCommitSuccess: (fn: (() => Promise<void> | void) | null) => {
      beforeOnCommitSuccess = fn
    }
  }
})

vi.mock('ced', () => ({ default: vi.fn(() => 'UTF-8') }))
vi.mock('electron-log', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', on: vi.fn() },
  BrowserWindow: {
    fromWebContents: (wc?: { __winId?: number }) =>
      wc?.__winId !== undefined ? mocks.windows.get(wc.__winId)?.win ?? null : null,
    getAllWindows: () => [...mocks.windows.values()].map((w) => w.win)
  },
  dialog: {
    showSaveDialog: mocks.showSaveDialogSpy,
    showMessageBox: mocks.showMessageBoxSpy,
    showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] }))
  },
  shell: {},
  ipcMain: {
    on: (ch: string, fn: (...args: unknown[]) => unknown) => {
      mocks.mainListeners.set(ch, fn)
    },
    emit: mocks.emitSpy,
    handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
      mocks.mainInvokeHandlers.set(ch, fn)
    }
  }
}))
vi.mock('fs-extra', () => ({
  rename: (src: string, dest: string, cb?: (err: NodeJS.ErrnoException | null) => void) => {
    const p = Promise.resolve().then(() => mocks.fsRenameSpy(src, dest))
    if (cb) {
      p.then(() => cb(null), (err) => cb(err as NodeJS.ErrnoException))
      return
    }
    return p
  },
  ensureDir: async(d: string) => {
    await fsPromises.mkdir(d, { recursive: true })
  },
  readlinkSync: vi.fn()
}))
vi.mock('common/filesystem', () => ({
  isDirectory: (p: string) => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  },
  isDirectory2: (p: string) => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  },
  isFile: (p: string) => {
    try {
      return statSync(p).isFile()
    } catch {
      return false
    }
  },
  isSymbolicLink: () => false,
  exists: (...args: unknown[]) => mocks.existsSpy(...(args as [string]))
}))
vi.mock('main_renderer/menu/actions/inkiva', () => ({ userSetting: vi.fn() }))
vi.mock('main_renderer/menu/actions/view', () => ({ showTabBar: vi.fn() }))
vi.mock('main_renderer/utils', () => ({
  getPath: vi.fn(() => '/tmp'),
  getRecommendTitleFromMarkdownString: vi.fn(() => 'Draft')
}))
vi.mock('main_renderer/utils/pandoc', () => ({ default: {} }))
vi.mock('main_renderer/i18n', () => ({ t: (k: string) => k }))

import {
  getDocumentFileCommitVersion,
  issueDocumentWriteWindowGeneration,
  observeDocumentFileVersion,
  recordDocumentFileCommit,
  resolveBoundDocumentWriteScope,
  retireDocumentWriteScope,
  retireDocumentWriteWindow
} from 'main_renderer/filesystem'
import { DocumentWriteQueue } from 'main_renderer/filesystem/writeQueue'
import {
  decryptDocumentEnvelope,
  encryptWithDerivedKey
} from 'main_renderer/encryption/documentEncryption'
import { EncryptedDocumentSessionStore, documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { writeTabMarkdownToDisk } from 'main_renderer/encryption/encryptedSaveHelper'
import { AssetsRenameService } from 'main_renderer/assetsRename/assetsRenameService'
import { registerAssetsRenameHandlers } from 'main_renderer/ipc/assetsRename'
import { registerEncryptionHandlers } from 'main_renderer/ipc/encryption'
import { registerWorkspaceReadHandlers } from 'main_renderer/ipc/workspaceRead'
import { ASSETS_RENAME_CHANNELS } from '@shared/types/assetsRename'
import { ENCRYPTION_CHANNELS } from '@shared/types/encryption'

await import('main_renderer/menu/actions/file')
registerWorkspaceReadHandlers()
registerAssetsRenameHandlers({ getEditorWindows: () => [] })
registerEncryptionHandlers()

const makeDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

const makeKey = (password: string, saltHex: string) => {
  const scrypt = { N: 16384, r: 8, p: 1, dkLen: 32 }
  const salt = Buffer.from(saltHex, 'hex')
  const derivedKey = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })
  return { password, scrypt, salt, derivedKey }
}

const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex')

const saveOpts = {
  encoding: { encoding: 'utf8', isBom: false },
  lineEnding: 'lf' as const,
  adjustLineEndingOnSave: false,
  trimTrailingNewline: 2
}

describe('PR #656 R13 pure-core data safety guards', () => {
  const tempDirs: string[] = []
  const makeDir = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'inkiva-r13-'))
    tempDirs.push(dir)
    return dir
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.windows.clear()
    mocks.fsWriteHooks.clear()
    mocks.setBeforeOnCommitSuccess(null)
    mocks.existsSpy.mockReset().mockResolvedValue(false)
    mocks.showSaveDialogSpy.mockReset().mockResolvedValue({ canceled: true, filePath: undefined })
    mocks.showMessageBoxSpy.mockReset().mockResolvedValue({ response: 1 })
    mocks.fsRenameSpy.mockReset().mockImplementation((src: string, dest: string) =>
      fsPromises.rename(src, dest)
    )
    documentEncryptionSessions.clearAll()
    retireDocumentWriteWindow(201)
    retireDocumentWriteWindow(202)
  })

  afterEach(() => {
    documentEncryptionSessions.clearAll()
    retireDocumentWriteWindow(201)
    retireDocumentWriteWindow(202)
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true })
    }
    vi.restoreAllMocks()
  })

  it('R13-01: cross-window version baseline blocks late first save, survives 1025-path LRU eviction, blocks silent close, and allows explicit reload', async() => {
    const dir = makeDir()
    const shared = path.join(dir, 'shared.md')
    writeFileSync(shared, '# INIT\n', 'utf8')

    const w1 = mocks.createWin(201)
    const w2 = mocks.createWin(202)
    const g1 = issueDocumentWriteWindowGeneration(201)
    const g2 = issueDocumentWriteWindowGeneration(202)

    const m1 = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w201-inst1', requestId: 'r13-w1-1', baseFileVersion: getDocumentFileCommitVersion(shared) }
    const m2 = { windowGeneration: g2.windowGeneration, tabInstanceId: 'w202-inst1', requestId: 'r13-w2-1', baseFileVersion: getDocumentFileCommitVersion(shared) }

    const s1 = resolveBoundDocumentWriteScope(201, 'mt-0', m1)
    const s2 = resolveBoundDocumentWriteScope(202, 'mt-0', m2)
    expect(s1).toBeTruthy()
    expect(s2).toBeTruthy()
    if (!s1 || !s2) throw new Error('expected bound scopes')
    observeDocumentFileVersion(shared, s1)
    observeDocumentFileVersion(shared, s2)

    // W1 saves NEW
    await mocks.mainListeners.get('mt::response-file-save')?.(
      { sender: w1.win.webContents },
      'mt-0', 'shared.md', shared, '# W1 NEW\n', saveOpts, dir, 1, m1
    )
    expect(readFileSync(shared, 'utf8')).toBe('# W1 NEW\n')

    // W2's late FIRST save (baseFileVersion from open time) must NOT overwrite W1 NEW
    await mocks.mainListeners.get('mt::response-file-save')?.(
      { sender: w2.win.webContents },
      'mt-0', 'shared.md', shared, '# W2 OLD\n', saveOpts, dir, 1, m2
    )
    expect(readFileSync(shared, 'utf8')).toBe('# W1 NEW\n')
    expect(w2.sent.some(([ch]) => ch === 'mt::tab-saved')).toBe(false)
    expect(w2.sent.some(([ch]) => ch === 'mt::tab-save-failure')).toBe(true)

    // Close-window confirm with stale W2 save must NOT emit mt::flush-saved-and-close-window
    w2.sent.length = 0
    mocks.showMessageBoxSpy.mockResolvedValueOnce({ response: 0 })
    await mocks.mainListeners.get('mt::close-window-confirm')?.(
      { sender: w2.win.webContents },
      [{
        id: 'mt-0',
        filename: 'shared.md',
        pathname: shared,
        markdown: '# W2 OLD\n',
        options: saveOpts,
        revision: 2,
        writeMeta: { ...m2, requestId: 'r13-w2-close' }
      }],
      'close-req-1'
    )
    await vi.waitFor(() => {
      expect(w2.sent.some(([ch]) => ch === 'mt::close-window-cancelled')).toBe(true)
    }, { timeout: 1000 })
    expect(w2.sent.some(([ch]) => ch === 'mt::flush-saved-and-close-window')).toBe(false)
    expect(readFileSync(shared, 'utf8')).toBe('# W1 NEW\n')

    // LRU eviction test (> 1025 other paths committed) using dedicated queue
    const q = new DocumentWriteQueue({ maxTrackedPaths: 1024 })
    const victim = path.join(dir, 'victim.md')
    const w1Scope = `win:201:g:${g1.windowGeneration}:inst:w201-inst1:tab:mt-0`
    const w2Scope = `win:202:g:${g2.windowGeneration}:inst:w202-inst1:tab:mt-0`
    q.observeFileVersion(victim, w1Scope)
    q.observeFileVersion(victim, w2Scope)
    const r1 = await q.enqueue({
      pathname: victim,
      revision: 1,
      revisionScope: w1Scope,
      write: async() => { writeFileSync(victim, '# VICTIM NEW\n', 'utf8') }
    })
    expect(r1.written).toBe(true)
    for (let i = 0; i < 1030; i += 1) {
      const other = path.join(dir, `other-${i}.md`)
      q.recordFileCommit(other, w1Scope)
    }
    const r2 = await q.enqueue({
      pathname: victim,
      revision: 1,
      revisionScope: w2Scope,
      write: async() => { writeFileSync(victim, '# VICTIM OLD\n', 'utf8') }
    })
    expect(r2.written).toBe(false)
    expect(r2.conflict).toBe(true)
    expect(readFileSync(victim, 'utf8')).toBe('# VICTIM NEW\n')

    // Reload/reopen after W1 committed must advance baseline so subsequent save succeeds
    q.observeFileVersion(victim, w2Scope, { reset: true })
    const r3 = await q.enqueue({
      pathname: victim,
      revision: 2,
      revisionScope: w2Scope,
      write: async() => { writeFileSync(victim, '# VICTIM RELOADED V2\n', 'utf8') }
    })
    expect(r3.written).toBe(true)
    expect(readFileSync(victim, 'utf8')).toBe('# VICTIM RELOADED V2\n')

    // Non-reset observe with older version must NOT regress baseline
    q.observeFileVersion(victim, w2Scope, { version: 0 })
    const r4 = await q.enqueue({
      pathname: victim,
      revision: 3,
      revisionScope: w2Scope,
      write: async() => { writeFileSync(victim, '# VICTIM V3\n', 'utf8') }
    })
    expect(r4.written).toBe(true)
    expect(readFileSync(victim, 'utf8')).toBe('# VICTIM V3\n')
  })

  it('R13-02: EncryptedDocumentSessionStore isolates identical tabId mt-0 across windows without zeroing keys or cross-decrypting', async() => {
    const dir = makeDir()
    const sameFile = path.join(dir, 'enc-same.md')
    const k1 = makeKey('pw-win-1', '11111111111111111111111111111111')
    const k2 = makeKey('pw-win-2', '22222222222222222222222222222222')
    const k1Snapshot = Buffer.from(k1.derivedKey)

    const store = new EncryptedDocumentSessionStore()
    store.setSession({ tabId: 'mt-0', windowId: 201, pathname: sameFile, ...k1 })
    store.setSession({ tabId: 'mt-0', windowId: 202, pathname: sameFile, ...k2 })

    // Win1's key MUST NOT have been zeroed when Win2 registered mt-0!
    expect(store.getSessionForWindow('mt-0', 201)?.derivedKey.equals(k1Snapshot)).toBe(true)
    expect(store.getSessionForWindow('mt-0', 202)?.derivedKey.equals(k2.derivedKey)).toBe(true)

    // Locking Win1's mt-0 must NOT touch Win2's mt-0
    expect(store.lockTab('mt-0', 201)).toBe(true)
    expect(store.getSessionForWindow('mt-0', 201)).toBeUndefined()
    expect(store.getSessionForWindow('mt-0', 202)).toBeDefined()

    // Live writeTabMarkdownToDisk isolation using global store with same mt-0 on different files
    const file1 = path.join(dir, 'w1.md')
    const file2 = path.join(dir, 'w2.md')
    const g1 = issueDocumentWriteWindowGeneration(201)
    const g2 = issueDocumentWriteWindowGeneration(202)
    const k1b = makeKey('pw-win-1b', '33333333333333333333333333333333')
    const k2b = makeKey('pw-win-2b', '44444444444444444444444444444444')
    documentEncryptionSessions.setSession({ tabId: 'mt-0', windowId: 201, pathname: file1, ...k1b })
    documentEncryptionSessions.setSession({ tabId: 'mt-0', windowId: 202, pathname: file2, ...k2b })

    const wr1 = await writeTabMarkdownToDisk({
      tabId: 'mt-0',
      windowId: 201,
      revisionScope: `win:201:g:${g1.windowGeneration}:inst:a:tab:mt-0`,
      filePath: file1,
      markdown: '# SECRET W1\n',
      options: saveOpts
    })
    const wr2 = await writeTabMarkdownToDisk({
      tabId: 'mt-0',
      windowId: 202,
      revisionScope: `win:202:g:${g2.windowGeneration}:inst:b:tab:mt-0`,
      filePath: file2,
      markdown: '# SECRET W2\n',
      options: saveOpts
    })
    expect(wr1.writeResult?.written).toBe(true)
    expect(wr2.writeResult?.written).toBe(true)

    const env1 = readFileSync(file1, 'utf8')
    const env2 = readFileSync(file2, 'utf8')
    expect(env1).not.toContain('SECRET W1')
    expect(env2).not.toContain('SECRET W2')
    const dec1 = await decryptDocumentEnvelope(env1, 'pw-win-1b')
    const dec2 = await decryptDocumentEnvelope(env2, 'pw-win-2b')
    expect(dec1.ok && dec1.plaintext).toBe('# SECRET W1\n')
    expect(dec2.ok && dec2.plaintext).toBe('# SECRET W2\n')

    // Wrong window (unauthenticated for file1) must NOT overwrite encrypted file1 with plaintext
    const g3 = issueDocumentWriteWindowGeneration(203)
    await expect(
      writeTabMarkdownToDisk({
        tabId: 'mt-0',
        windowId: 203,
        revisionScope: `win:203:g:${g3.windowGeneration}:inst:c:tab:mt-0`,
        filePath: file1,
        markdown: '# PLAINTEXT LEAK\n',
        options: saveOpts
      })
    ).rejects.toThrow(/locked/i)
    expect(readFileSync(file1, 'utf8')).toBe(env1)
    retireDocumentWriteWindow(203)

    // Lock via IPC for window 201 must NOT lock window 202's mt-0
    const w1 = mocks.createWin(201)
    mocks.createWin(202)
    await mocks.mainInvokeHandlers.get(ENCRYPTION_CHANNELS.lock)?.(
      { sender: w1.win.webContents },
      { tabId: 'mt-0' }
    )
    expect(documentEncryptionSessions.getSessionForWindow('mt-0', 201)).toBeUndefined()
    expect(documentEncryptionSessions.getSessionForWindow('mt-0', 202)).toBeDefined()
  })

  it('R13-03a: ordinary mt::rename paused during secondary exists() check cancels with zero move when tab retires', async() => {
    const dir = makeDir()
    const src = path.join(dir, 'ren-src.md')
    const dst = path.join(dir, 'ren-dst.md')
    writeFileSync(src, '# SRC\n', 'utf8')
    writeFileSync(dst, '# DST\n', 'utf8')

    const w1 = mocks.createWin(201)
    const g1 = issueDocumentWriteWindowGeneration(201)
    const meta = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w201-r1', requestId: 'req-r1', opSeq: 1 }

    const existsEntered = makeDeferred<void>()
    const existsRelease = makeDeferred<boolean>()
    let existsCalls = 0
    mocks.existsSpy.mockImplementation(async() => {
      existsCalls += 1
      if (existsCalls === 1) return false
      existsEntered.resolve()
      return existsRelease.promise
    })

    const p = mocks.mainListeners.get('mt::rename')?.(
      { sender: w1.win.webContents },
      { id: 'mt-0', pathname: src, newPathname: dst, writeMeta: meta }
    )
    await existsEntered.promise
    retireDocumentWriteScope(src, 'mt-0', 201, meta)
    existsRelease.resolve(false)
    await p

    expect(existsCalls).toBe(2)
    expect(mocks.fsRenameSpy).not.toHaveBeenCalled()
    expect(readFileSync(src, 'utf8')).toBe('# SRC\n')
    expect(readFileSync(dst, 'utf8')).toBe('# DST\n')
  })

  it('R13-03b: assetsRename cancels before moving files when window is destroyed during inspect/queue', async() => {
    const dir = makeDir()
    const src = path.join(dir, 'dest-orig.md')
    const srcAssets = path.join(dir, 'dest-orig.assets')
    const dst = path.join(dir, 'dest-new.md')
    const dstAssets = path.join(dir, 'dest-new.assets')
    mkdirSync(srcAssets, { recursive: true })
    writeFileSync(path.join(srcAssets, 'p.png'), 'PNG')
    writeFileSync(src, '![p](./dest-orig.assets/p.png)\n', 'utf8')

    const w1 = mocks.createWin(201)
    const g1 = issueDocumentWriteWindowGeneration(201)
    mocks.mainListeners.get('watcher-watch-directory')?.({ id: 201, once: vi.fn() }, dir)
    const meta = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w201-ar', requestId: 'ar-1', opSeq: 1 }

    // Destroy window right before execute runs mutation (simulate queued destroy)
    w1.destroyed = true
    const res = await mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
      { sender: w1.win.webContents },
      { fromPath: src, toPath: dst, rootPath: dir, renameAssetsDir: true, tabId: 'mt-0', writeMeta: meta }
    ) as { ok: boolean }

    expect(res.ok).toBe(false)
    expect(existsSync(src)).toBe(true)
    expect(existsSync(dst)).toBe(false)
    expect(existsSync(srcAssets)).toBe(true)
    expect(existsSync(dstAssets)).toBe(false)
  })

  it('R13-03c (R12-12): AssetsRenameService rolls back .md bytes, .md move, and .assets move if retired right before commit', async() => {
    const dir = makeDir()
    const src = path.join(dir, 't12-orig.md')
    const srcAssets = path.join(dir, 't12-orig.assets')
    const dst = path.join(dir, 't12-new.md')
    const dstAssets = path.join(dir, 't12-new.assets')
    mkdirSync(srcAssets, { recursive: true })
    const pngBytes = Buffer.from('REAL_PNG_R13_T12')
    writeFileSync(path.join(srcAssets, 'p.png'), pngBytes)
    const origMd = '# Orig\n![p](./t12-orig.assets/p.png)\n'
    writeFileSync(src, origMd, 'utf8')

    let retired = false
    const onCommitSuccess = vi.fn((r) => r)
    const service = new AssetsRenameService({
      rewriteDiskFile: async(filePath, transform) => {
        const raw = readFileSync(filePath, 'utf8')
        const out = transform(raw)
        if (out.rewrittenCount > 0) writeFileSync(filePath, out.markdown, 'utf8')
        // Simulate retire arriving right after Step 3 write, before commitSuccess
        retired = true
        return out
      }
    })

    const res = await service.execute(
      { fromPath: src, toPath: dst, rootPath: dir, renameAssetsDir: true },
      {
        beforeMutate: () => (retired ? 'Document rename cancelled because the tab or window was closed' : null),
        onCommitSuccess
      }
    )

    expect(res.ok).toBe(false)
    expect(onCommitSuccess).not.toHaveBeenCalled()
    expect(existsSync(src)).toBe(true)
    expect(existsSync(dst)).toBe(false)
    expect(existsSync(srcAssets)).toBe(true)
    expect(existsSync(dstAssets)).toBe(false)
    expect(readFileSync(src, 'utf8')).toBe(origMd)
    expect(sha256(readFileSync(path.join(srcAssets, 'p.png')))).toBe(sha256(pngBytes))
  })

  it('R13-04a: assetsRename Step 3 rollback never overwrites a newer file saved at original fromPath', async() => {
    const dir = makeDir()
    const src = path.join(dir, 'rb-orig.md')
    const srcAssets = path.join(dir, 'rb-orig.assets')
    const dst = path.join(dir, 'rb-new.md')
    mkdirSync(srcAssets, { recursive: true })
    writeFileSync(path.join(srcAssets, 'p.png'), 'PNG')
    writeFileSync(src, '# OLD\n![p](./rb-orig.assets/p.png)\n', 'utf8')

    const service = new AssetsRenameService({
      rewriteDiskFile: async() => {
        // Another window writes a brand new file at original src path while Step 3 fails
        writeFileSync(src, '# NEW AT ORIG\n', 'utf8')
        throw new Error('INJECTED_REWRITE_ERROR')
      }
    })

    const res = await service.execute({
      fromPath: src,
      toPath: dst,
      rootPath: dir,
      renameAssetsDir: true
    })

    expect(res.ok).toBe(false)
    expect(res.rollbackFailed).toBe(true)
    expect(res.actualDocPath).toBe(dst)
    expect(readFileSync(src, 'utf8')).toBe('# NEW AT ORIG\n')
    expect(existsSync(dst)).toBe(true)
  })

  it('R13-04b: assetsRename Step 3 rewrite does not clobber a concurrent confirmed save on toPath', async() => {
    const dir = makeDir()
    const src = path.join(dir, 'clob-orig.md')
    const srcAssets = path.join(dir, 'clob-orig.assets')
    const dst = path.join(dir, 'clob-new.md')
    mkdirSync(srcAssets, { recursive: true })
    writeFileSync(path.join(srcAssets, 'p.png'), 'PNG')
    writeFileSync(src, '# OLD\n![p](./clob-orig.assets/p.png)\n', 'utf8')

    const w1 = mocks.createWin(201)
    const w2 = mocks.createWin(202)
    const g1 = issueDocumentWriteWindowGeneration(201)
    const g2 = issueDocumentWriteWindowGeneration(202)
    mocks.mainListeners.get('watcher-watch-directory')?.({ id: 201, once: vi.fn() }, dir)

    // Seed an encrypted doc so rewrite uses ipc/assetsRename.ts rewriteDiskFile path
    const k1 = makeKey('pw-clob-1', '55555555555555555555555555555555')
    documentEncryptionSessions.setSession({ tabId: 'mt-0', windowId: 201, pathname: src, ...k1 })
    const origEnv = encryptWithDerivedKey(
      Buffer.from('# OLD\n![p](./clob-orig.assets/p.png)\n', 'utf8'),
      k1.derivedKey,
      k1.salt,
      k1.scrypt
    )
    writeFileSync(src, origEnv, 'utf8')

    // Pause right after rename moves src -> dst by hooking decryptForTab or simulating a concurrent save via recordDocumentFileCommit
    const m1 = { windowGeneration: g1.windowGeneration, tabInstanceId: 'w201-c', requestId: 'c1', opSeq: 1 }
    const m2 = { windowGeneration: g2.windowGeneration, tabInstanceId: 'w202-c', requestId: 'c2' }
    const s2 = resolveBoundDocumentWriteScope(202, 'mt-0', m2)
    expect(s2).toBeTruthy()
    if (!s2) throw new Error('expected bound scope for w2')
    const origReadFile = fsPromises.readFile.bind(fsPromises)
    let injected = false
    vi.spyOn(fsPromises, 'readFile').mockImplementation(async(...args) => {
      const content = await origReadFile(...args)
      if (!injected && String(args[0]) === dst) {
        injected = true
        // Simulate W2 writing NEW and getting confirmed commit on dst while assetsRename paused after read!
        await fsPromises.writeFile(dst, '# W2 CONFIRMED NEW\n', 'utf8')
        recordDocumentFileCommit(dst, s2)
      }
      return content
    })

    const res = await mocks.mainInvokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)?.(
      { sender: w1.win.webContents },
      { fromPath: src, toPath: dst, rootPath: dir, renameAssetsDir: true, tabId: 'mt-0', writeMeta: m1 }
    ) as { ok: boolean; actualDocPath?: string }

    expect(injected).toBe(true)
    expect(res.ok).toBe(false)
    expect(readFileSync(dst, 'utf8')).toBe('# W2 CONFIRMED NEW\n')
    expect(res.actualDocPath).toBe(dst)
    void w2
  })
})
