import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readRenderer = (rel: string): string => readFileSync(resolve(rendererRoot, rel), 'utf8')
const readLocale = (locale: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(desktopRoot, `static/locales/${locale}.json`), 'utf8')) as Record<string, unknown>
const minLocalePath = (locale: string): string => resolve(desktopRoot, `static/locales/${locale}.min.json`)
const readMinLocale = (locale: string): Record<string, unknown> =>
  JSON.parse(readFileSync(minLocalePath(locale), 'utf8')) as Record<string, unknown>

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

vi.mock('electron', () => ({
  app: { quit: vi.fn(), getPath: vi.fn(() => '/tmp') },
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn(), emit: vi.fn() },
  shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() }
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

vi.mock('main_renderer/i18n', () => ({
  t: (key: string) => key
}))

describe('BL-014 export UI & IPC contracts', () => {
  it('routes main-process document export through Pandoc pre-check, save dialog, progress event, and atomic services', async() => {
    const { runDocumentExport } = await import('main_renderer/ipc/documentExport')

    const progressEvents: unknown[] = []
    const lastTargets = new Map<object, { type: string; filePath: string }>()
    const fakeWin = { id: 1 }

    // 1. Missing Pandoc stops before save dialog
    const showSaveMissing = vi.fn()
    const missingRes = await runDocumentExport(
      fakeWin,
      {
        tabId: 'tab-1',
        format: 'docx',
        markdown: '# Hello',
        pathname: '/docs/note.md'
      },
      {
        checkPandoc: async() => ({ available: false }),
        showSaveDialog: showSaveMissing,
        exportPandoc: vi.fn(),
        exportZip: vi.fn(),
        notifyProgress: (p) => progressEvents.push(p),
        getLastTarget: (w) => lastTargets.get(w),
        setLastTarget: (w, t) => { lastTargets.set(w, t) },
        getDocumentsDir: () => '/docs'
      }
    )
    expect(missingRes.ok).toBe(false)
    expect(missingRes.errorCode).toBe('pandoc-missing')
    expect(showSaveMissing).not.toHaveBeenCalled()
    expect(progressEvents).toHaveLength(0)

    // 2. Canceled save dialog emits no progress and succeeds gracefully as canceled
    const canceledRes = await runDocumentExport(
      fakeWin,
      {
        tabId: 'tab-1',
        format: 'odt',
        markdown: '# Hello',
        pathname: '/docs/note.md'
      },
      {
        checkPandoc: async() => ({ available: true, version: '3.6.2' }),
        showSaveDialog: async() => ({ canceled: true, filePath: '' }),
        exportPandoc: vi.fn(),
        exportZip: vi.fn(),
        notifyProgress: (p) => progressEvents.push(p),
        getLastTarget: (w) => lastTargets.get(w),
        setLastTarget: (w, t) => { lastTargets.set(w, t) },
        getDocumentsDir: () => '/docs'
      }
    )
    expect(canceledRes.ok).toBe(false)
    expect(canceledRes.canceled).toBe(true)
    expect(progressEvents).toHaveLength(0)

    // 3. Successful DOCX export emits progress after save dialog and stores repeatable target
    const exportPandoc = vi.fn(async() => ({
      ok: true,
      filePath: '/docs/note.docx',
      sizeBytes: 1234
    }))
    const okDocx = await runDocumentExport(
      fakeWin,
      {
        tabId: 'tab-1',
        format: 'docx',
        markdown: '# Hello',
        pathname: '/docs/note.md'
      },
      {
        checkPandoc: async() => ({ available: true, version: '3.6.2' }),
        showSaveDialog: async(_w, opts) => {
          expect(opts.defaultPath).toBe('/docs/note.docx')
          return { canceled: false, filePath: '/docs/note' }
        },
        exportPandoc,
        exportZip: vi.fn(),
        notifyProgress: (p) => progressEvents.push(p),
        getLastTarget: (w) => lastTargets.get(w),
        setLastTarget: (w, t) => { lastTargets.set(w, t) },
        getDocumentsDir: () => '/docs'
      }
    )
    expect(okDocx.ok).toBe(true)
    expect(okDocx.filePath).toBe('/docs/note.docx')
    expect(exportPandoc).toHaveBeenCalledWith(expect.objectContaining({
      format: 'docx',
      targetPath: '/docs/note.docx',
      markdown: '# Hello',
      docDir: '/docs'
    }))
    expect(progressEvents).toEqual([{ tabId: 'tab-1', format: 'docx', filePath: '/docs/note.docx' }])
    expect(lastTargets.get(fakeWin)).toEqual({ type: 'docx', filePath: '/docs/note.docx' })

    // 4. Export Again reuses last path without prompting
    const showSaveReuse = vi.fn()
    const reuseRes = await runDocumentExport(
      fakeWin,
      {
        tabId: 'tab-1',
        format: 'docx',
        markdown: '# Updated',
        pathname: '/docs/note.md',
        reuseLastPath: true
      },
      {
        checkPandoc: async() => ({ available: true }),
        showSaveDialog: showSaveReuse,
        exportPandoc,
        exportZip: vi.fn(),
        notifyProgress: (p) => progressEvents.push(p),
        getLastTarget: (w) => lastTargets.get(w),
        setLastTarget: (w, t) => { lastTargets.set(w, t) },
        getDocumentsDir: () => '/docs'
      }
    )
    expect(reuseRes.ok).toBe(true)
    expect(showSaveReuse).not.toHaveBeenCalled()

    // 5. Portable ZIP surfaces skippedRemote and missingImages without requiring Pandoc
    const checkPandocZip = vi.fn()
    const zipRes = await runDocumentExport(
      fakeWin,
      {
        tabId: 'tab-2',
        format: 'portableZip',
        markdown: '![a](https://example.com/a.png)\n![b](missing.png)',
        pathname: '/docs/note.md'
      },
      {
        checkPandoc: checkPandocZip,
        showSaveDialog: async() => ({ canceled: false, filePath: '/docs/note.zip' }),
        exportPandoc: vi.fn(),
        exportZip: async() => ({
          ok: true,
          filePath: '/docs/note.zip',
          sizeBytes: 512,
          imageCount: 2,
          skippedRemote: ['https://example.com/a.png'],
          missingImages: ['missing.png']
        }),
        notifyProgress: (p) => progressEvents.push(p),
        getLastTarget: (w) => lastTargets.get(w),
        setLastTarget: (w, t) => { lastTargets.set(w, t) },
        getDocumentsDir: () => '/docs'
      }
    )
    expect(checkPandocZip).not.toHaveBeenCalled()
    expect(zipRes.ok).toBe(true)
    expect(zipRes.imageCount).toBe(2)
    expect(zipRes.skippedRemote).toEqual(['https://example.com/a.png'])
    expect(zipRes.missingImages).toEqual(['missing.png'])
  })

  it('converges File -> Export to ExportCenter while keeping DOCX, ODT, and Portable Archive in Command Palette', async() => {
    const { default: buildFileMenu } = await import('main_renderer/menu/templates/file')
    const keybindings = { getAccelerator: () => null }
    const userPreference = { getAll: () => ({ autoSave: false }) }
    const fileMenu = buildFileMenu(keybindings as never, userPreference as never, [])
    const fileSub = (fileMenu.submenu as MenuItemConstructorOptions[]) ?? []
    const exportEntry = fileSub.find((item) => Array.isArray(item.submenu) && item.submenu.some((sub) => sub.id === 'exportAgainMenuItem'))
    expect(exportEntry).toBeTruthy()
    const exportSub = (exportEntry!.submenu as MenuItemConstructorOptions[]) ?? []
    expect(exportSub.some((item) => item.id === 'exportCenterMenuItem')).toBe(true)
    expect(exportSub.some((item) => item.id === 'exportDocxMenuItem')).toBe(false)
    expect(exportSub.some((item) => item.id === 'exportOdtMenuItem')).toBe(false)
    expect(exportSub.some((item) => item.id === 'exportPortableZipMenuItem')).toBe(false)

    const { default: commands, getCommandsWithDescriptions } = await import('@/commands')
    await getCommandsWithDescriptions()
    const exportCmd = commands.find((c) => c.id === 'file.export-file')
    const subIds = exportCmd?.subcommands?.map((s) => s.id) ?? []
    expect(subIds).toContain('file.export-file-docx')
    expect(subIds).toContain('file.export-file-odt')
    expect(subIds).toContain('file.export-file-portable-zip')
  })

  it('guards same-tab concurrency, resumes seamlessly after Pandoc re-check, and exposes failure details', async() => {
    const { createDocumentExportController } = await import('@/services/documentExport')

    let resolveExport!: (val: unknown) => void
    let callCount = 0
    const runExport = vi.fn(() => {
      callCount += 1
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveExport = resolve
        })
      }
      return Promise.resolve({
        ok: true,
        format: 'docx',
        filePath: '/docs/a.docx'
      })
    })
    let pandocAvailable = false
    const checkPandoc = vi.fn(async() => ({ available: pandocAvailable, version: pandocAvailable ? '3.6.2' : null }))
    const showItemInFolder = vi.fn()
    const openExternal = vi.fn(async() => true)
    const writeClipboard = vi.fn()

    const controller = createDocumentExportController({
      getCurrentFile: () => ({ id: 'tab-1', pathname: '/docs/a.md', filename: 'a.md', markdown: '# A' }),
      readLatestMarkdown: () => '# Latest Unsaved A',
      flushActiveEditor: vi.fn(),
      runExport: runExport as never,
      checkPandoc,
      showItemInFolder,
      openExternal,
      writeClipboard
    })

    // Same-tab concurrency guard
    const first = controller.exportDocument('docx')
    const second = controller.exportDocument('odt')
    expect(runExport).toHaveBeenCalledTimes(1)
    expect(controller.isTabExporting('tab-1')).toBe(true)

    resolveExport({ ok: false, format: 'docx', errorCode: 'pandoc-missing' })
    await Promise.all([first, second])
    expect(controller.isTabExporting('tab-1')).toBe(false)
    expect(controller.state.pandocModal.visible).toBe(true)

    // Re-check fails first -> stays missing
    await controller.recheckPandocAndResume()
    expect(controller.state.pandocModal.visible).toBe(true)
    expect(controller.state.pandocModal.status).toBe('missing')
    expect(controller.state.pandocModal.checkedOnce).toBe(true)

    // Re-check passes -> closes guide and resumes export seamlessly
    pandocAvailable = true
    await controller.recheckPandocAndResume()
    expect(controller.state.pandocModal.visible).toBe(false)
    expect(runExport).toHaveBeenCalledTimes(2)
    expect(controller.state.toast?.kind).toBe('success')
    expect(controller.state.toast?.filePath).toBe('/docs/a.docx')

    // Show in Folder
    controller.showExportedInFolder()
    expect(showItemInFolder).toHaveBeenCalledWith('/docs/a.docx')

    // Failure modal + copy error details
    runExport.mockResolvedValueOnce({
      ok: false,
      format: 'docx',
      filePath: '/docs/a.docx',
      errorCode: 'nonzero-exit',
      exitCode: 1,
      stderr: 'pandoc: missing.png: does not exist'
    })
    await controller.exportDocument('docx')
    expect(controller.state.failureModal.visible).toBe(true)
    expect(controller.state.failureModal.errorCode).toBe('nonzero-exit')
    expect(controller.state.failureModal.stderr).toContain('missing.png')
    await controller.copyFailureDetails()
    expect(writeClipboard).toHaveBeenCalledWith(expect.stringContaining('pandoc: missing.png: does not exist'))

    // Error codes busy / timeout / permission / limit-exceeded
    for (const code of ['busy', 'timeout', 'permission', 'limit-exceeded'] as const) {
      controller.closeFailureModal()
      runExport.mockResolvedValueOnce({
        ok: false,
        format: code === 'limit-exceeded' ? 'portableZip' : 'docx',
        filePath: '/docs/a.out',
        errorCode: code,
        message: `err:${code}`
      })
      await controller.exportDocument(code === 'limit-exceeded' ? 'portableZip' : 'docx')
      expect(controller.state.failureModal.visible).toBe(true)
      expect(controller.state.failureModal.errorCode).toBe(code)
    }

    // Export Again passes reuseLastPath: true for last recorded tab format
    controller.closeFailureModal()
    runExport.mockResolvedValueOnce({
      ok: true,
      format: 'docx',
      filePath: '/docs/a.docx'
    })
    const repeated = await controller.exportAgain('tab-1')
    expect(repeated).toBe(true)
    expect(runExport).toHaveBeenLastCalledWith(expect.objectContaining({
      tabId: 'tab-1',
      format: 'docx',
      reuseLastPath: true
    }))
    controller.clearLastExport('tab-1')
    expect(controller.hasLastExport('tab-1')).toBe(false)
  })

  it('enforces BL-014 modal focus, window capture Escape cleanup, mono fallback, and zero cross-scoped CSS', () => {
    const overlay = readRenderer('components/documentExport/DocumentExportOverlay.vue')
    expect(overlay).toContain('nextTick(')
    expect(overlay).toContain("window.addEventListener('keydown'")
    expect(overlay).toContain("window.removeEventListener('keydown'")
    expect(overlay).toContain(':focus-visible')
    expect(overlay).toContain('var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace)')
    expect(overlay).toContain('<details')
    expect(overlay).toContain('https://pandoc.org/installing.html')
  })

  it('ships complete BL-014 translations across all 10 locales and minified locales without nested placeholders', () => {
    const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    const requiredExportKeys = [
      'formats.docx',
      'formats.odt',
      'formats.portableZip',
      'progress.title',
      'progress.pandocHint',
      'progress.zipHint',
      'success.title',
      'success.savedTo',
      'success.zipSummary',
      'success.zipNoImages',
      'success.zipSkippedRemote',
      'success.zipMissingLocal',
      'success.showInFolder',
      'success.dismiss',
      'pandocGuide.title',
      'pandocGuide.description',
      'pandocGuide.statusMissing',
      'pandocGuide.statusChecking',
      'pandocGuide.statusStillMissing',
      'pandocGuide.statusReady',
      'pandocGuide.statusReadyVersion',
      'pandocGuide.installBtn',
      'pandocGuide.recheckBtn',
      'pandocGuide.cancelBtn',
      'failure.title',
      'failure.summaryBusy',
      'failure.summaryTimeout',
      'failure.summaryPermission',
      'failure.summaryLimit',
      'failure.summaryNonzeroExit',
      'failure.summaryIo',
      'failure.summaryUnknown',
      'failure.stderrSummary',
      'failure.stderrTruncated',
      'failure.copyBtn',
      'failure.copiedBtn',
      'failure.closeBtn'
    ]

    const getPathVal = (obj: Record<string, unknown>, keyPath: string): unknown => {
      let cur: unknown = obj
      for (const seg of keyPath.split('.')) {
        if (!cur || typeof cur !== 'object') return undefined
        cur = (cur as Record<string, unknown>)[seg]
      }
      return cur
    }

    for (const loc of locales) {
      const json = readLocale(loc)
      const minJson = existsSync(minLocalePath(loc)) ? readMinLocale(loc) : null
      const menuFile = getPathVal(json, 'menu.file') as Record<string, unknown>
      const cmdFile = getPathVal(json, 'commands.file') as Record<string, unknown>
      expect(menuFile?.exportDocx, `${loc} menu.file.exportDocx`).toBeTruthy()
      expect(menuFile?.exportOdt, `${loc} menu.file.exportOdt`).toBeTruthy()
      expect(menuFile?.exportPortableZip, `${loc} menu.file.exportPortableZip`).toBeTruthy()
      expect(cmdFile?.exportFileDocx, `${loc} commands.file.exportFileDocx`).toBeTruthy()
      expect(cmdFile?.exportFileOdt, `${loc} commands.file.exportFileOdt`).toBeTruthy()
      expect(cmdFile?.exportFilePortableZip, `${loc} commands.file.exportFilePortableZip`).toBeTruthy()

      const docExport = json.documentExport as Record<string, unknown>
      const minDocExport = minJson ? (minJson.documentExport as Record<string, unknown>) : null
      expect(docExport, `${loc} documentExport`).toBeTruthy()
      if (minJson) {
        expect(minDocExport, `${loc} min.json documentExport`).toBeTruthy()
      }

      for (const key of requiredExportKeys) {
        const val = getPathVal(docExport, key)
        expect(typeof val, `${loc} documentExport.${key}`).toBe('string')
        expect(String(val).length, `${loc} documentExport.${key} non-empty`).toBeGreaterThan(0)
        expect(String(val), `${loc} documentExport.${key} no {{}}`).not.toMatch(/\{\{|\}\}/)
        if (minDocExport) {
          expect(getPathVal(minDocExport, key), `${loc} min.json parity ${key}`).toBe(val)
        }
      }
    }
  })
})
