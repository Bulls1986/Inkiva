import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const invokeHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const emitSpy = vi.fn()
  const sendSpy = vi.fn()
  const showSaveDialogSpy = vi.fn()
  const isGenerationActiveSpy = vi.fn((_winId: number, gen?: number) => gen === 2)
  const fsRenameSpy = vi.fn(
    (src: string, dest: string, cb?: (err: NodeJS.ErrnoException | null) => void) => {
      void src
      void dest
      if (cb) {
        cb(null)
        return
      }
      return Promise.resolve()
    }
  )
  const executeSpy = vi.fn()
  return {
    listeners,
    invokeHandlers,
    emitSpy,
    sendSpy,
    showSaveDialogSpy,
    isGenerationActiveSpy,
    fsRenameSpy,
    executeSpy
  }
})

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  BrowserWindow: {
    fromWebContents: () => ({
      id: 11,
      isDestroyed: () => false,
      webContents: { send: mocks.sendSpy, removeListener: vi.fn(), once: vi.fn() }
    }),
    getAllWindows: () => []
  },
  dialog: {
    showMessageBox: vi.fn(async() => ({ response: 0 })),
    showSaveDialog: mocks.showSaveDialogSpy
  },
  shell: {},
  ipcMain: {
    on: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.listeners.set(channel, handler)
    },
    emit: mocks.emitSpy,
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.invokeHandlers.set(channel, handler)
    }
  }
}))

vi.mock('fs-extra', () => ({
  rename: (...args: unknown[]) =>
    mocks.fsRenameSpy(...(args as [string, string, ((err: NodeJS.ErrnoException | null) => void)?]))
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

vi.mock('common/filesystem', () => ({
  isDirectory: vi.fn(() => false),
  isFile: vi.fn(() => true),
  exists: vi.fn(async() => false)
}))

vi.mock('main_renderer/menu/actions/inkiva', () => ({ userSetting: vi.fn() }))
vi.mock('main_renderer/menu/actions/view', () => ({ showTabBar: vi.fn() }))
vi.mock('main_renderer/filesystem', () => ({
  WriteFileConflictError: class WriteFileConflictError extends Error {},
  WritePathOpSupersededError: class WritePathOpSupersededError extends Error {},
  applyCommittedAssetRelocations: vi.fn((input: { markdown: string }) => ({ markdown: input.markdown, rewrittenCount: 0 })),
  getAssetRelocationVersion: vi.fn(() => 0),
  getDocumentFileCommitVersion: vi.fn(() => 0),
  isDocumentFileVersionConflict: vi.fn(() => false),
  isDocumentTabWriteRetired: vi.fn(() => false),
  recordCommittedAssetRelocation: vi.fn(() => 1),
  recordDocumentFileCommit: vi.fn(() => 1),
  resolveBoundDocumentWriteScope: vi.fn(() => null),
  isDocumentWriteGenerationActive: (winId: number, gen?: number) =>
    mocks.isGenerationActiveSpy(winId, gen),
  getCommittedDocumentPath: vi.fn(() => undefined),
  isDocumentPathOpStale: vi.fn(() => false),
  tryCommitDocumentPathOp: vi.fn(() => true),
  runExclusiveDocumentPathMutation: vi.fn(
    async(_winId: number, _tabId: string, _meta: unknown, task: () => Promise<unknown>) => task()
  ),
  normalizeAndResolvePath: vi.fn((p: string) => p),
  writeFile: vi.fn(async() => undefined)
}))
vi.mock('main_renderer/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn(),
  writeMarkdownFile: vi.fn(async() => undefined),
  encodeMarkdownBuffer: vi.fn((content: string) => Buffer.from(content, 'utf8'))
}))
vi.mock('main_renderer/utils', () => ({
  getPath: vi.fn(() => '/tmp'),
  getRecommendTitleFromMarkdownString: vi.fn(() => 'Draft')
}))
vi.mock('main_renderer/utils/pandoc', () => ({ default: {} }))
vi.mock('main_renderer/i18n', () => ({ t: (k: string) => k }))
vi.mock('main_renderer/assetsRename/assetsRenameService', () => ({
  rewriteDocumentAssetLinks: vi.fn(({ markdown }: { markdown: string }) => ({ markdown, rewrittenCount: 0 })),
  AssetsRenameService: class {
    inspect = vi.fn()
    execute = (...args: unknown[]) => mocks.executeSpy(...args)
  }
}))

import { ASSETS_RENAME_CHANNELS } from '@shared/types/assetsRename'
import { encryptDocumentEnvelope } from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { registerAssetsRenameHandlers } from 'main_renderer/ipc/assetsRename'
import { registerWorkspaceReadHandlers } from 'main_renderer/ipc/workspaceRead'

await import('main_renderer/menu/actions/file')
registerWorkspaceReadHandlers()
registerAssetsRenameHandlers({ getEditorWindows: () => [] })

describe('encrypted document rename/move session sync (P1-6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    documentEncryptionSessions.clearAll()
  })

  afterEach(() => {
    mocks.listeners.get('watcher-unwatch-all-by-id')?.(11)
    documentEncryptionSessions.clearAll()
  })

  it('migrates session pathname and encryptedPaths on mt::rename success', async() => {
    const oldPath = path.resolve('/tmp/enc-old.md')
    const newPath = path.resolve('/tmp/enc-new.md')
    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# Secret', 'pw-rename')
    documentEncryptionSessions.setSession({
      tabId: 'tab-enc-1',
      windowId: 11,
      pathname: oldPath,
      derivedKey,
      salt,
      scrypt
    })

    const handler = mocks.listeners.get('mt::rename')
    expect(handler).toBeTypeOf('function')
    await handler?.(
      { sender: { send: mocks.sendSpy } },
      { id: 'tab-enc-1', pathname: oldPath, newPathname: newPath }
    )

    expect(documentEncryptionSessions.getSession('tab-enc-1')?.pathname).toBe(newPath)
    expect(documentEncryptionSessions.isEncryptedPath(oldPath)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(newPath)).toBe(true)
  })

  it('migrates encryptedPaths for locked files and unlocked sessions on mt::response-file-move-to success', async() => {
    const oldPath = path.resolve('/tmp/enc-move-old.md')
    const newPath = path.resolve('/tmp/enc-move-new.md')
    documentEncryptionSessions.markEncryptedPath(oldPath)
    mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: newPath, canceled: false })

    const handler = mocks.listeners.get('mt::response-file-move-to')
    expect(handler).toBeTypeOf('function')
    await handler?.({ sender: { send: mocks.sendSpy } }, { id: 'tab-enc-2', pathname: oldPath })

    expect(documentEncryptionSessions.isEncryptedPath(oldPath)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(newPath)).toBe(true)
  })

  it('migrates session pathname and encryptedPaths on assetsRename execute success', async() => {
    const oldPath = path.resolve('/tmp/assets-enc-old.md')
    const newPath = path.resolve('/tmp/assets-enc-new.md')
    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# Secret', 'pw-assets')
    documentEncryptionSessions.setSession({
      tabId: 'tab-enc-3',
      windowId: 11,
      pathname: oldPath,
      derivedKey,
      salt,
      scrypt
    })
    mocks.executeSpy.mockResolvedValueOnce({
      ok: true,
      fromPath: oldPath,
      toPath: newPath
    })

    const watchDirListener = mocks.listeners.get('watcher-watch-directory')
    expect(watchDirListener).toBeTypeOf('function')
    watchDirListener?.({ id: 11, once: vi.fn() }, path.resolve('/tmp'))

    const handler = mocks.invokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)
    expect(handler).toBeTypeOf('function')
    await handler?.(
      { sender: { send: mocks.sendSpy } },
      { fromPath: oldPath, toPath: newPath, tabId: 'tab-enc-3' }
    )

    expect(documentEncryptionSessions.getSession('tab-enc-3')?.pathname).toBe(newPath)
    expect(documentEncryptionSessions.isEncryptedPath(oldPath)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(newPath)).toBe(true)
  })

  it('preserves encrypted marker on same-key rename and ignores plaintext rename', () => {
    const encPath = path.resolve('/tmp/enc-same.md')
    const plainOld = path.resolve('/tmp/plain-old.md')
    const plainNew = path.resolve('/tmp/plain-new.md')

    documentEncryptionSessions.markEncryptedPath(encPath)
    expect(documentEncryptionSessions.movePath(encPath, encPath)).toBe(true)
    expect(documentEncryptionSessions.isEncryptedPath(encPath)).toBe(true)

    expect(documentEncryptionSessions.movePath(plainOld, plainNew)).toBe(false)
    expect(documentEncryptionSessions.isEncryptedPath(plainNew)).toBe(false)
  })

  it('forwards valid writeMeta on mt::set-pathname and rejects stale windowGeneration in rename/move/assetsRename', async() => {
    const oldPath = path.resolve('/tmp/meta-old.md')
    const newPath = path.resolve('/tmp/meta-new.md')
    const staleMeta = { windowGeneration: 1, tabInstanceId: 'w11-g1-t1', requestId: 'old-ren-1' }
    const validMeta = { windowGeneration: 2, tabInstanceId: 'w11-g2-t1', requestId: 'ren-2' }

    const renameHandler = mocks.listeners.get('mt::rename')
    await renameHandler?.(
      { sender: { send: mocks.sendSpy } },
      { id: 'tab-meta', pathname: oldPath, newPathname: newPath, writeMeta: staleMeta }
    )
    expect(mocks.fsRenameSpy).not.toHaveBeenCalled()
    expect(mocks.sendSpy).not.toHaveBeenCalled()

    await renameHandler?.(
      { sender: { send: mocks.sendSpy } },
      { id: 'tab-meta', pathname: oldPath, newPathname: newPath, writeMeta: validMeta }
    )
    expect(mocks.fsRenameSpy).toHaveBeenCalledTimes(1)
    expect(mocks.sendSpy).toHaveBeenCalledWith(
      'mt::set-pathname',
      expect.objectContaining({
        id: 'tab-meta',
        pathname: newPath,
        writeMeta: validMeta,
        identityMove: { fromPath: oldPath, pathKind: 'file' }
      })
    )

    mocks.sendSpy.mockClear()
    mocks.fsRenameSpy.mockClear()
    const moveHandler = mocks.listeners.get('mt::response-file-move-to')
    await moveHandler?.(
      { sender: { send: mocks.sendSpy } },
      { id: 'tab-meta', pathname: oldPath, writeMeta: staleMeta }
    )
    expect(mocks.showSaveDialogSpy).not.toHaveBeenCalled()

    mocks.showSaveDialogSpy.mockResolvedValueOnce({ filePath: newPath, canceled: false })
    await moveHandler?.(
      { sender: { send: mocks.sendSpy } },
      { id: 'tab-meta', pathname: oldPath, writeMeta: validMeta }
    )
    expect(mocks.sendSpy).toHaveBeenCalledWith(
      'mt::set-pathname',
      expect.objectContaining({
        id: 'tab-meta',
        pathname: newPath,
        writeMeta: validMeta,
        identityMove: { fromPath: oldPath, pathKind: 'file' }
      })
    )

    mocks.sendSpy.mockClear()
    const watchDirListener = mocks.listeners.get('watcher-watch-directory')
    watchDirListener?.({ id: 11, once: vi.fn() }, path.resolve('/tmp'))
    const assetsHandler = mocks.invokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)
    const staleResult = await assetsHandler?.(
      { sender: { send: mocks.sendSpy } },
      { tabId: 'tab-meta', fromPath: oldPath, toPath: newPath, renameAssetsDir: false, writeMeta: staleMeta }
    ) as { ok: boolean } | undefined
    expect(staleResult?.ok).toBe(false)
    expect(mocks.executeSpy).not.toHaveBeenCalled()

    mocks.executeSpy.mockResolvedValueOnce({
      ok: true,
      fromPath: oldPath,
      toPath: newPath
    })
    await assetsHandler?.(
      { sender: { send: mocks.sendSpy } },
      { tabId: 'tab-meta', fromPath: oldPath, toPath: newPath, renameAssetsDir: false, writeMeta: validMeta }
    )
    expect(mocks.sendSpy).toHaveBeenCalledWith(
      'mt::set-pathname',
      expect.objectContaining({
        id: 'tab-meta',
        pathname: newPath,
        writeMeta: validMeta,
        identityMove: { fromPath: oldPath, pathKind: 'file' }
      })
    )
  })

  it('emits mt::tab-save-skipped superseded and suppresses rewrittenMarkdown when assetsRename finishes after newer path op committed', async() => {
    const fsMod = await import('main_renderer/filesystem')
    vi.mocked(fsMod.tryCommitDocumentPathOp).mockReturnValueOnce(false)

    const oldPath = path.resolve('/tmp/late-assets-old.md')
    const newPath = path.resolve('/tmp/late-assets-new.md')
    const validMeta = { windowGeneration: 2, tabInstanceId: 'w11-g2-t9', requestId: 'assets-late-1', opSeq: 1 }

    const watchDirListener = mocks.listeners.get('watcher-watch-directory')
    watchDirListener?.({ id: 11, once: vi.fn() }, path.resolve('/tmp'))
    const assetsHandler = mocks.invokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)
    mocks.executeSpy.mockResolvedValueOnce({
      ok: true,
      fromPath: oldPath,
      toPath: newPath,
      rewrittenMarkdown: '# stale rewrite\n',
      rewrittenCount: 1
    })

    mocks.sendSpy.mockClear()
    const res = await assetsHandler?.(
      { sender: { send: mocks.sendSpy } },
      { tabId: 'tab-late-assets', fromPath: oldPath, toPath: newPath, renameAssetsDir: false, writeMeta: validMeta }
    ) as { rewrittenMarkdown?: string; rewrittenCount?: number } | undefined

    expect(mocks.sendSpy).toHaveBeenCalledWith(
      'mt::tab-save-skipped',
      'tab-late-assets',
      undefined,
      'superseded',
      validMeta
    )
    expect(mocks.sendSpy).not.toHaveBeenCalledWith('mt::set-pathname', expect.anything())
    expect(res?.rewrittenMarkdown).toBeUndefined()
    expect(res?.rewrittenCount).toBe(0)
  })

  it('P1-02: rejects stale-source assetsRename execute when committed path already moved to one.md', async() => {
    const fsMod = await import('main_renderer/filesystem')
    const origPath = path.resolve('/tmp/assets-stale-orig.md')
    const onePath = path.resolve('/tmp/assets-stale-one.md')
    const twoPath = path.resolve('/tmp/assets-stale-two.md')
    vi.mocked(fsMod.getCommittedDocumentPath).mockReturnValue(onePath)

    const { derivedKey, salt, scrypt } = await encryptDocumentEnvelope('# Secret', 'pw-assets-stale')
    documentEncryptionSessions.setSession({
      tabId: 'tab-assets-stale',
      windowId: 11,
      pathname: onePath,
      derivedKey,
      salt,
      scrypt
    })

    const watchDirListener = mocks.listeners.get('watcher-watch-directory')
    watchDirListener?.({ id: 11, once: vi.fn() }, path.resolve('/tmp'))
    const assetsHandler = mocks.invokeHandlers.get(ASSETS_RENAME_CHANNELS.execute)
    const staleResult = await assetsHandler?.(
      { sender: { send: mocks.sendSpy } },
      {
        tabId: 'tab-assets-stale',
        fromPath: origPath,
        toPath: twoPath,
        renameAssetsDir: false,
        writeMeta: { windowGeneration: 2, tabInstanceId: 'w11-g2-t1', requestId: 'assets-stale-2', opSeq: 9 }
      }
    ) as { ok: boolean } | undefined

    expect(staleResult?.ok).toBe(false)
    expect(mocks.executeSpy).not.toHaveBeenCalled()
    expect(documentEncryptionSessions.getSession('tab-assets-stale')?.pathname).toBe(onePath)
    expect(mocks.emitSpy.mock.calls.filter(([ch]) => ch === 'window-change-file-path')).toHaveLength(0)
    expect(mocks.sendSpy.mock.calls.filter(([ch]) => ch === 'mt::set-pathname')).toHaveLength(0)
    vi.mocked(fsMod.getCommittedDocumentPath).mockReturnValue(undefined)
  })
})
