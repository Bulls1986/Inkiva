import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WORKSPACE_EXT_CHANNELS,
  toPlainBatchFrontmatterUpdateRequest,
  toPlainBatchRefactorRequest,
  toPlainCreateTodayNoteRequest,
  toPlainExportMocPageRequest,
  toPlainExportPortableBundleRequest,
  toPlainWorkspaceMemoryRecordRequest,
  toPlainWriteCanvasFileRequest
} from '@shared/types/workspaceExt'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'
import { encryptDocumentEnvelope } from '../../../src/main/encryption/documentEncryption'
import { exportPortableProjectBundle } from '../../../src/main/workspaceExt/portableProjectBundleService'
import {
  registerWorkspaceExtHandlers,
  runBatchUpdateFrontmatter,
  runCreateTodayNote,
  runExportMocPage,
  runExportPortableBundleViaDialog,
  runListCanvasFiles,
  runReadCanvasFile,
  runWriteCanvasFile,
  sanitizePortableBundleBaseName
} from '../../../src/main/ipc/workspaceExt'
import * as workspaceReadIpc from '../../../src/main/ipc/workspaceRead'

const electronMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
  fromWebContents: vi.fn(() => null)
}))

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()) },
  BrowserWindow: { fromWebContents: electronMocks.fromWebContents },
  dialog: {
    showSaveDialog: electronMocks.showSaveDialog,
    showOpenDialog: electronMocks.showOpenDialog
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronMocks.handlers.set(channel, handler)
    })
  }
}))

const readDesktop = (rel: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n')

describe('Wave 9 Engine 3 UI, Store, Bundle & IPC (BL-090..093, BL-106..107, BL-120..123)', () => {
  const tempDirs: string[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('useViewMorphStore restores workspace memory (BL-123), filters, pins smart views (BL-091), computes table/kanban/gantt/relations, and guards read-only', async() => {
    const win = window as unknown as Record<string, unknown>
    const sendMock = vi.fn()
    win.electron = {
      ipcRenderer: {
        send: sendMock,
        invoke: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
        removeListener: vi.fn(),
        removeAllListeners: vi.fn()
      },
      commands: {
        openFolderByWindowId: vi.fn(),
        newEditorWindow: vi.fn(),
        openFolderDialog: vi.fn()
      }
    }
    win.fileUtils = {
      isSamePathSync: (a: string, b: string) => a === b
    }
    win.path = {
      join: (...parts: string[]) => parts.join('/'),
      basename: (p: string) => p.split('/').pop() ?? p
    }
    win.inkiva = { env: { windowId: 7 } }

    const entries = [
      {
        relativePath: 'plan.md',
        title: 'Release Plan',
        sizeBytes: 200,
        mtimeMs: Date.UTC(2026, 11, 17, 10, 0),
        frontmatter: { status: 'review', start: '2026-12-01', due: '2026-12-10' },
        frontmatterSupported: true,
        tags: ['release'],
        headings: [{ level: 1, text: 'Release Plan', line: 1 }],
        todoTotal: 2,
        todoOpen: 1,
        hasCodeBlocks: true,
        hasImages: false,
        outlinks: ['notes/arch.md']
      },
      {
        relativePath: 'notes/arch.md',
        title: 'Architecture',
        sizeBytes: 300,
        mtimeMs: Date.UTC(2026, 11, 16, 12, 0),
        frontmatter: { status: 'done', start: '2026-12-01', due: '2026-12-05' },
        frontmatterSupported: true,
        tags: ['release', 'arch'],
        headings: [],
        todoTotal: 1,
        todoOpen: 0,
        hasCodeBlocks: false,
        hasImages: false,
        outlinks: []
      }
    ]

    const saveStarredMock = vi.fn().mockResolvedValue({
      views: [
        {
          id: 'sv-1',
          name: '#release @todo',
          query: '#release @todo',
          createdAt: 1,
          updatedAt: 1
        }
      ]
    })
    const deleteStarredMock = vi.fn().mockResolvedValue(true)
    const updateFmMock = vi.fn().mockResolvedValue({ ok: true, relativePath: 'plan.md', changed: true })

    win.workspaceIndex = {
      scanWorkspace: vi.fn().mockResolvedValue({
        workspaceRoot: '/ws',
        scannedAt: 10,
        totalFiles: 2,
        skippedEncryptedCount: 1,
        truncated: false,
        entries
      }),
      updateFrontmatter: updateFmMock,
      listStarredViews: vi.fn().mockResolvedValue([]),
      saveStarredView: saveStarredMock,
      deleteStarredView: deleteStarredMock
    }

    const createTodayMock = vi.fn().mockResolvedValue({
      ok: true,
      relativePath: '2026-12-18.md',
      filePath: '/ws/2026-12-18.md',
      created: true
    })
    win.workspaceExt = {
      loadWorkspaceMemory: vi.fn().mockResolvedValue({
        realPath: '/ws',
        title: 'ws',
        pinned: true,
        openTabs: ['plan.md'],
        activeTabPath: 'plan.md',
        filterQuery: '#release',
        viewMode: 'kanban',
        cursorLine: null,
        sidebarCollapsed: false,
        updatedAt: 5
      }),
      recordWorkspaceMemory: vi.fn().mockResolvedValue(null),
      listCanvasFiles: vi.fn().mockResolvedValue(['board.canvas']),
      readCanvasFile: vi.fn().mockResolvedValue({ ok: true, relativePath: 'board.canvas', document: { nodes: [], edges: [] } }),
      createTodayNote: createTodayMock
    }

    const { useEditorStore } = await import('@/store/editor')
    const editorStore = useEditorStore()
    editorStore.currentFile = {
      id: 'tab-1',
      pathname: '/ws/notes/arch.md',
      filename: 'arch.md',
      markdown: '# Arch',
      isSaved: true,
      isReadOnly: false
    } as never

    const { useViewMorphStore } = await import('@/store/viewMorph')
    const store = useViewMorphStore()

    await store.hydrateForWorkspace('/ws')
    expect(store.filterQuery).toBe('#release')
    expect(store.viewMode).toBe('kanban')
    expect(store.isMainCanvasMode).toBe(true)
    expect(store.skippedEncryptedCount).toBe(1)
    expect(store.kanbanColumns.find((c) => c.key === 'review')?.items.map((i) => i.relativePath)).toEqual(['plan.md'])
    expect(store.ganttModel.bars).toHaveLength(2)
    expect(store.relationContext?.backlinks.map((b) => b.relativePath)).toEqual(['plan.md'])

    store.setFilterQuery('#release @todo')
    expect(store.filteredEntries.map((e) => e.relativePath)).toEqual(['plan.md'])

    await store.togglePinCurrentFilter()
    expect(saveStarredMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceRoot: '/ws',
        view: expect.objectContaining({ query: '#release @todo' })
      })
    )
    expect(store.starredViews).toHaveLength(1)

    await store.removeStarredView('sv-1')
    expect(deleteStarredMock).toHaveBeenCalledWith({ workspaceRoot: '/ws', viewId: 'sv-1' })

    const fmRes = await store.updateDocumentFrontmatter('plan.md', 'status', 'done')
    expect(fmRes.ok).toBe(true)
    expect(updateFmMock).toHaveBeenCalled()

    await store.createTodayNoteAndOpen()
    expect(createTodayMock).toHaveBeenCalled()
    expect(sendMock).toHaveBeenCalledWith('mt::open-file', '/ws/2026-12-18.md', {})

    // BL-058 read-only guard on active tab blocks updateDocumentFrontmatter
    editorStore.tabs.push({
      id: 'tab-ro',
      pathname: '/ws/plan.md',
      isReadOnly: true
    } as never)
    const roRes = await store.updateDocumentFrontmatter('plan.md', 'status', 'draft')
    expect(roRes).toEqual({ ok: false, reason: 'read-only' })
  })

  it('BL-107 portableProjectBundleService packages filtered docs + recursive assets, skips encrypted/remote/orphans, and blocks escapes', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl107-'))
    tempDirs.push(tmpRoot)
    const ws = path.join(tmpRoot, 'ws')
    const outDir = path.join(tmpRoot, 'bundle-dir')
    const outZip = path.join(tmpRoot, 'bundle.zip')
    fs.mkdirSync(path.join(ws, 'assets'), { recursive: true })
    fs.mkdirSync(path.join(ws, 'sub'), { recursive: true })

    fs.writeFileSync(
      path.join(ws, 'index.md'),
      '# Index\n\n![Hero](./assets/hero.png)\n\nSee [Guide](./sub/guide.md) and [External](https://example.com) and [Missing](./missing.png).\n'
    )
    fs.writeFileSync(path.join(ws, 'sub', 'guide.md'), '# Guide\n\nBack to [Index](../index.md).\n')
    fs.writeFileSync(path.join(ws, 'assets', 'hero.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    fs.writeFileSync(path.join(ws, 'assets', 'orphan.png'), Buffer.from([1, 2, 3, 4]))

    const secretPath = path.join(ws, 'secret.md')
    const { envelope } = await encryptDocumentEnvelope('# Secret', 'pw-123')
    fs.writeFileSync(secretPath, envelope)

    const dirRes = await exportPortableProjectBundle({
      workspaceRoot: ws,
      relativePaths: ['index.md', 'secret.md', '../outside.md'],
      format: 'directory',
      targetPath: outDir
    })

    expect(dirRes.ok).toBe(true)
    expect(dirRes.docCount).toBe(2) // index.md + sub/guide.md (cycle handled cleanly)
    expect(dirRes.assetCount).toBe(1) // assets/hero.png only, orphan excluded
    expect(dirRes.skippedRemoteCount).toBe(1)
    expect(dirRes.skippedEncryptedCount).toBe(1)
    expect(dirRes.missingLinks).toContain('missing.png')
    expect(fs.existsSync(path.join(outDir, 'index.md'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'sub', 'guide.md'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'assets', 'hero.png'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'assets', 'orphan.png'))).toBe(false)
    expect(fs.existsSync(path.join(outDir, 'secret.md'))).toBe(false)

    const zipRes = await exportPortableProjectBundle({
      workspaceRoot: ws,
      relativePaths: ['index.md'],
      format: 'zip',
      targetPath: outZip
    })
    expect(zipRes.ok).toBe(true)
    const zipBytes = fs.readFileSync(outZip)
    expect(zipBytes.subarray(0, 4).toString('hex')).toBe('504b0304')
  })

  it('BL-092 / BL-093 / BL-120 backend helpers preserve body bytes, enforce BL-058/BL-075, and round-trip .canvas safely', async() => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ext-ipc-'))
    tempDirs.push(ws)

    const bodyVerbatim = '\n# Doc\n\nKeep trailing spaces   \r\nand exact bytes.\n'
    const docPath = path.join(ws, 'doc.md')
    fs.writeFileSync(docPath, `---\ntitle: Alpha\nstatus: draft\ntags: [one]\n---${bodyVerbatim}`)

    const encPath = path.join(ws, 'locked.md')
    const { envelope } = await encryptDocumentEnvelope('# Secret', 'pw-123')
    fs.writeFileSync(encPath, envelope)

    const batchTagRes = await runBatchUpdateFrontmatter(ws, {
      relativePaths: ['doc.md', 'locked.md', '../escape.md'],
      mode: 'add-tag',
      tag: 'v0.15'
    })
    expect(batchTagRes.modifiedFiles).toEqual(['doc.md'])
    expect(batchTagRes.skippedEncryption).toEqual(['locked.md'])
    expect(batchTagRes.failedFiles).toEqual([{ relativePath: '../escape.md', reason: 'path-escape' }])
    const updatedDoc = fs.readFileSync(docPath, 'utf8')
    expect(updatedDoc).toContain('v0.15')
    expect(updatedDoc.endsWith(bodyVerbatim)).toBe(true)

    const mocRes = await runExportMocPage(ws, {
      relativePaths: ['doc.md'],
      fileName: 'index-moc.md',
      title: 'Project MOC'
    })
    expect(mocRes.ok).toBe(true)
    expect(fs.readFileSync(path.join(ws, 'index-moc.md'), 'utf8')).toContain('- [doc](./doc.md)')

    const todayRes = await runCreateTodayNote(ws, { dateIso: '2026-12-18' })
    expect(todayRes.ok).toBe(true)
    expect(todayRes.created).toBe(true)
    expect(fs.existsSync(path.join(ws, '2026-12-18.md'))).toBe(true)

    const canvasWrite = await runWriteCanvasFile(ws, {
      relativePath: 'board.canvas',
      document: {
        nodes: [{ id: 'n1', type: 'file', file: 'doc.md', x: 10, y: 20, width: 200, height: 100 }],
        edges: []
      }
    })
    expect(canvasWrite.ok).toBe(true)
    expect(await runListCanvasFiles(ws)).toEqual(['board.canvas'])
    const canvasRead = await runReadCanvasFile(ws, { relativePath: 'board.canvas' })
    expect(canvasRead.ok).toBe(true)
    expect(canvasRead.document?.nodes).toHaveLength(1)

    // Path escape blocked on .canvas
    const badCanvas = await runWriteCanvasFile(ws, {
      relativePath: '../../evil.canvas',
      document: { nodes: [], edges: [] }
    })
    expect(badCanvas.ok).toBe(false)
    expect(badCanvas.errorCode).toBe('PATH_ESCAPE')
  })

  it('blocks symlink-before-mkdir escapes in MOC/canvas writes, sanitizes bundleName, and rejects renderer targetPath over IPC', async() => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ext-sec-'))
    const ws = path.join(base, 'ws')
    const outside = path.join(base, 'outside')
    const selectedExportRoot = path.join(base, 'selected-export')
    tempDirs.push(base)
    fs.mkdirSync(ws, { recursive: true })
    fs.mkdirSync(outside, { recursive: true })
    fs.mkdirSync(selectedExportRoot, { recursive: true })
    fs.writeFileSync(path.join(ws, 'doc.md'), '# Safe Doc\n')
    fs.symlinkSync(outside, path.join(ws, 'linked-out'))

    // 1. Symlink ancestor escape BEFORE mkdir (MOC & .canvas)
    const mocSymlinkRes = await runExportMocPage(ws, {
      relativePaths: ['doc.md'],
      fileName: 'linked-out/nested/moc.md'
    })
    expect(mocSymlinkRes.ok).toBe(false)
    expect(mocSymlinkRes.errorCode).toBe('PATH_ESCAPE')
    expect(fs.existsSync(path.join(outside, 'nested'))).toBe(false)

    const canvasSymlinkRes = await runWriteCanvasFile(ws, {
      relativePath: 'linked-out/nested/evil.canvas',
      document: { nodes: [], edges: [] }
    })
    expect(canvasSymlinkRes.ok).toBe(false)
    expect(canvasSymlinkRes.errorCode).toBe('PATH_ESCAPE')
    expect(fs.existsSync(path.join(outside, 'nested'))).toBe(false)

    // Existing symlink file target pointing outside workspace is also blocked
    const outsideTarget = path.join(outside, 'untouched.md')
    fs.writeFileSync(outsideTarget, 'ORIGINAL')
    fs.symlinkSync(outsideTarget, path.join(ws, 'sym-moc.md'))
    const symFileMocRes = await runExportMocPage(ws, {
      relativePaths: ['doc.md'],
      fileName: 'sym-moc.md'
    })
    expect(symFileMocRes.ok).toBe(false)
    expect(symFileMocRes.errorCode).toBe('PATH_ESCAPE')
    expect(fs.readFileSync(outsideTarget, 'utf8')).toBe('ORIGINAL')

    // 2. Single-segment bundleName sanitization blocks path traversal & dots
    expect(sanitizePortableBundleBaseName('../../etc/passwd')).toBe('etcpasswd')
    expect(sanitizePortableBundleBaseName('..\\..\\evil')).toBe('evil')
    expect(sanitizePortableBundleBaseName('....')).toBe('inkiva-project-bundle')
    expect(sanitizePortableBundleBaseName('../..')).toBe('inkiva-project-bundle')
    expect(sanitizePortableBundleBaseName('.')).toBe('inkiva-project-bundle')
    expect(sanitizePortableBundleBaseName('my.project-v0.15')).toBe('my.project-v0.15')

    // 3. Dialog helper always uses OS dialog & sanitized bundleName inside selected directory
    const showOpenDialog = vi.fn().mockResolvedValue({
      canceled: false,
      filePaths: [selectedExportRoot]
    })
    const dirDialogRes = await runExportPortableBundleViaDialog(
      ws,
      {
        relativePaths: ['doc.md'],
        format: 'directory',
        bundleName: '../../outside-escape',
        targetPath: path.join(outside, 'bypass-dir')
      } as never,
      {
        showSaveDialog: vi.fn(),
        showOpenDialog
      }
    )
    expect(showOpenDialog).toHaveBeenCalledTimes(1)
    expect(dirDialogRes.ok).toBe(true)
    expect(fs.realpathSync(dirDialogRes.outputPath ?? '')).toBe(
      path.join(fs.realpathSync(selectedExportRoot), 'outside-escape')
    )
    expect(fs.existsSync(path.join(outside, 'bypass-dir'))).toBe(false)

    // 4. Actual IPC handler ignores any spoofed renderer targetPath and forces save dialog
    electronMocks.handlers.clear()
    electronMocks.showSaveDialog.mockReset()
    electronMocks.showOpenDialog.mockReset()
    const spoofedZipPath = path.join(outside, 'evil-bypass.zip')
    const dialogZipPath = path.join(selectedExportRoot, 'user-picked.zip')
    electronMocks.showSaveDialog.mockResolvedValue({
      canceled: false,
      filePath: dialogZipPath
    })
    vi.spyOn(workspaceReadIpc, 'resolveWindowWorkspaceRoot').mockReturnValue(ws)

    registerWorkspaceExtHandlers()
    const exportHandler = electronMocks.handlers.get(WORKSPACE_EXT_CHANNELS.exportPortableBundle)
    expect(exportHandler).toBeTypeOf('function')

    const ipcRes = (await exportHandler?.(
      { sender: {} },
      {
        relativePaths: ['doc.md'],
        format: 'zip',
        bundleName: '../../evil-name',
        targetPath: spoofedZipPath
      }
    )) as { ok: boolean; outputPath?: string }

    expect(electronMocks.showSaveDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: 'evil-name.zip' })
    )
    expect(ipcRes.ok).toBe(true)
    expect(fs.realpathSync(ipcRes.outputPath ?? '')).toBe(fs.realpathSync(dialogZipPath))
    expect(fs.existsSync(spoofedZipPath)).toBe(false)

    // Preload sanitizer drops any injected targetPath
    const plainReq = toPlainExportPortableBundleRequest({
      relativePaths: ['doc.md'],
      format: 'zip',
      targetPath: spoofedZipPath
    } as never) as unknown as Record<string, unknown>
    expect('targetPath' in plainReq).toBe(false)
  })

  it('closes IPC contracts & structuredClone sanitizers for WORKSPACE_EXT_CHANNELS', () => {
    expect(WORKSPACE_EXT_CHANNELS.exportPortableBundle).toBe('mt::workspace-ext::export-portable-bundle')
    expect(WORKSPACE_EXT_CHANNELS.writeCanvasFile).toBe('mt::workspace-ext::write-canvas-file')
    expect(WORKSPACE_EXT_CHANNELS.executeBatchRefactor).toBe('mt::workspace-ext::execute-batch-refactor')
    expect(WORKSPACE_EXT_CHANNELS.recordWorkspaceMemory).toBe('mt::workspace-ext::record-workspace-memory')

    type BatchArgs = IpcInvokeChannels['mt::workspace-ext::batch-update-frontmatter']['args']
    type MocArgs = IpcInvokeChannels['mt::workspace-ext::export-moc-page']['args']
    type TodayArgs = IpcInvokeChannels['mt::workspace-ext::create-today-note']['args']
    type BundleArgs = IpcInvokeChannels['mt::workspace-ext::export-portable-bundle']['args']
    type CanvasArgs = IpcInvokeChannels['mt::workspace-ext::write-canvas-file']['args']
    type RefactorArgs = IpcInvokeChannels['mt::workspace-ext::execute-batch-refactor']['args']
    type MemoryArgs = IpcInvokeChannels['mt::workspace-ext::record-workspace-memory']['args']

    const payloads: [BatchArgs, MocArgs, TodayArgs, BundleArgs, CanvasArgs, RefactorArgs, MemoryArgs] = [
      [toPlainBatchFrontmatterUpdateRequest({ relativePaths: ['a.md'], mode: 'set-field', key: 'status', value: 'done' })],
      [toPlainExportMocPageRequest({ relativePaths: ['a.md'], fileName: 'moc.md' })],
      [toPlainCreateTodayNoteRequest({ dateIso: '2026-12-18' })],
      [toPlainExportPortableBundleRequest({ relativePaths: ['a.md'], format: 'zip' })],
      [toPlainWriteCanvasFileRequest({ relativePath: 'a.canvas', document: { nodes: [], edges: [] } })],
      [toPlainBatchRefactorRequest({ rules: [{ kind: 'wikilink-to-markdown' }] })],
      [toPlainWorkspaceMemoryRecordRequest({ workspaceRoot: '/ws', snapshot: { viewMode: 'kanban', filterQuery: '@todo' } })]
    ]

    for (const payload of payloads) {
      expect(() => structuredClone(payload)).not.toThrow()
    }
  })

  it('unmounts RelationVeinBar & PortableBundleDialog and keeps remaining ViewMorph UI files clean', () => {
    const uiFiles = [
      'src/renderer/src/components/viewMorph/UniversalFilterBar.vue',
      'src/renderer/src/components/viewMorph/ViewMorphStickyBar.vue',
      'src/renderer/src/components/viewMorph/TimelineDateList.vue',
      'src/renderer/src/components/viewMorph/ViewMorphCanvas.vue',
      'src/renderer/src/components/viewMorph/ViewMorphTable.vue',
      'src/renderer/src/components/viewMorph/ViewMorphKanban.vue',
      'src/renderer/src/components/viewMorph/ViewMorphGantt.vue',
      'src/renderer/src/components/viewMorph/ViewMorphJsonCanvas.vue',
      'src/renderer/src/components/viewMorph/BatchRefactorDialog.vue',
      'src/renderer/src/components/viewMorph/WorkspaceSwitcherDialog.vue'
    ]

    for (const rel of uiFiles) {
      const src = readDesktop(rel)
      expect(src).not.toMatch(/[\u4e00-\u9fff]/)
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    }

    const appVue = readDesktop('src/renderer/src/pages/app.vue')
    expect(appVue).toContain('view-morph-sticky-bar')
    expect(appVue).toContain('view-morph-canvas')
    expect(appVue).not.toContain('relation-vein-bar')
    expect(appVue).not.toContain('RelationVeinBar')
    expect(appVue).toContain('batch-refactor-dialog')
    expect(appVue).not.toContain('portable-bundle-dialog')
    expect(appVue).not.toContain('PortableBundleDialog')
    expect(appVue).toContain('workspace-switcher-dialog')

    const filterBar = readDesktop('src/renderer/src/components/viewMorph/UniversalFilterBar.vue')
    const stickyBar = readDesktop('src/renderer/src/components/viewMorph/ViewMorphStickyBar.vue')
    expect(filterBar).not.toContain('portableBundleOpen')
    expect(stickyBar).not.toContain('portableBundleOpen')

    const sidebarHelp = readDesktop('src/renderer/src/components/sideBar/help.ts')
    expect(sidebarHelp).not.toContain('view-morph')

    for (const loc of ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'de', 'es', 'fr', 'pt', 'tr']) {
      const parsed = JSON.parse(readDesktop(`static/locales/${loc}.json`)) as { viewMorph?: { modes?: Record<string, string> } }
      expect(parsed.viewMorph?.modes?.table).toBeTruthy()
      expect(parsed.viewMorph?.modes?.kanban).toBeTruthy()
      expect(parsed.viewMorph?.modes?.gantt).toBeTruthy()
      expect(parsed.viewMorph?.modes?.canvas).toBeTruthy()
    }
  })
})
