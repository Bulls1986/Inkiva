import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  PdfPreviewSession,
  type PdfPreviewSessionDeps,
  type PdfPreviewVersionSnapshot
} from '@/services/pdfPreviewSession'
import type {
  PdfPreviewCommitSaveRequest,
  PdfPreviewGenerateResponse,
  PdfPreviewPrepareSaveResponse,
  PdfPreviewSaveResponse
} from '@shared/types/pdfPreview'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const rendererRoot = resolve(desktopRoot, 'src/renderer/src')

const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(desktopRoot, rel), 'utf8')) as Record<string, unknown>

const readSrc = (rel: string): string =>
  readFileSync(resolve(rendererRoot, rel), 'utf8')

const VERSIONS: PdfPreviewVersionSnapshot = {
  documentVersion: 'doc-1',
  settingsVersion: 'set-1',
  resourceVersion: 'res-1'
}

const createSession = (overrides: Partial<PdfPreviewSessionDeps> = {}) => {
  const deps: PdfPreviewSessionDeps = {
    generate: vi.fn(async(): Promise<PdfPreviewGenerateResponse> => ({
      ok: true,
      previewId: 'preview-1',
      byteLength: 5
    })),
    read: vi.fn(async() => new Uint8Array([0x25, 0x50, 0x44, 0x46])),
    save: vi.fn(async(): Promise<PdfPreviewSaveResponse> => ({
      ok: true,
      status: 'saved',
      filePath: '/out/report.pdf',
      byteLength: 5
    })),
    cancel: vi.fn(),
    release: vi.fn(),
    openDocument: vi.fn(async() => ({
      numPages: 3,
      destroy: vi.fn(async() => {})
    })),
    ...overrides
  }
  const session = new PdfPreviewSession(deps)
  return { session, deps }
}

describe('UI-01: exportSettings locale labels and punctuation', () => {
  for (const localeFile of ['static/locales/en.json', 'static/locales/zh-CN.json']) {
    it(`${localeFile} removes trailing colons and provides all redesigned PDF dialog labels`, () => {
      const root = readJson(localeFile)
      const exportSettings = root.exportSettings as Record<string, unknown>
      const page = exportSettings.page as Record<string, string>
      const style = exportSettings.style as Record<string, string>
      const preview = exportSettings.preview as Record<string, unknown>

      for (const key of ['pageTitle', 'pageSize', 'pageMargin', 'widthHeight']) {
        expect(page[key], `${localeFile} exportSettings.page.${key}`).toBeTruthy()
        expect(page[key], `${localeFile} exportSettings.page.${key} trailing colon`).not.toMatch(/[:：]\s*$/)
      }
      expect(style.fontFamily).toBeTruthy()
      expect(style.fontFamily).not.toMatch(/[:：]\s*$/)

      for (const key of [
        'orientation',
        'portrait',
        'landscape',
        'marginTop',
        'marginBottom',
        'marginLeft',
        'marginRight',
        'pageWidth',
        'pageHeight',
        'unitMm',
        'marginRangeError'
      ]) {
        expect(page[key], `${localeFile} exportSettings.page.${key}`).toBeTruthy()
        expect(page[key]).not.toMatch(/[:：]\s*$/)
      }

      expect(exportSettings.viewSettings).toBeTruthy()
      expect(exportSettings.retryPreview).toBeTruthy()
      expect(preview.emptyTitle).toBeTruthy()
      expect(preview.saveFailedTitle).toBeTruthy()
      expect(preview.saveFailedDetail).toBeTruthy()
      expect(preview.staleTitle).toBeTruthy()
      expect(preview.lastPreviewBadge).toBeTruthy()
      expect(preview.missingResources).toBeTruthy()
      expect(preview.pagePlaceholderEmpty).toBeTruthy()
      expect(preview.pagePlaceholderFailed).toBeTruthy()
    })
  }
})

describe('UI-01: shared prefComponents preserve Preferences behavior while allowing clean export labels', () => {
  it('supports hideColon and hideStatus on all shared preference leaf controls used in exportSettings', () => {
    const sharedControls = [
      'prefComponents/common/select/index.vue',
      'prefComponents/common/bool/index.vue',
      'prefComponents/common/range/index.vue',
      'prefComponents/common/textBox/index.vue',
      'prefComponents/common/fontTextBox/index.vue'
    ]
    for (const rel of sharedControls) {
      const src = readSrc(rel)
      expect(src, `${rel} hideColon`).toContain('hideColon')
      expect(src, `${rel} hideStatus`).toContain('hideStatus')
      expect(src, `${rel} keeps preference-status for Preferences pages`).toContain('<preference-status')
    }
    const exportDialog = readSrc('components/exportSettings/index.vue')
    expect(exportDialog).toContain('hide-status')
    expect(exportDialog).toContain('hide-colon')
  })
})

describe('UI-04 / UI-05: PdfPreviewSession state transitions for cancel, save failure, and missing resources', () => {
  it('preserves currentPage and returns to ready without error when native save dialog is canceled', async() => {
    const prepareSave = vi.fn(async(): Promise<PdfPreviewPrepareSaveResponse> => ({
      ok: true,
      status: 'canceled'
    }))
    const commitSave = vi.fn(async(_req: PdfPreviewCommitSaveRequest): Promise<PdfPreviewSaveResponse> => ({
      ok: true,
      status: 'saved',
      filePath: '/out/report.pdf',
      byteLength: 5
    }))
    const { session } = createSession({ prepareSave, commitSave })
    await session.requestPreview({
      html: '<p>hi</p>',
      pageOptions: { pageSize: 'A4' },
      versions: VERSIONS
    })
    session.setPage(2)

    const outcome = await session.save({
      defaultPath: '/out/report.pdf',
      readCurrentVersions: () => VERSIONS
    })

    expect(outcome).toBe('canceled')
    expect(session.state.status).toBe('ready')
    expect(session.state.currentPage).toBe(2)
    expect(session.state.error).toBeNull()
    expect(session.state.saveFailed).toBe(false)
    expect(commitSave).not.toHaveBeenCalled()
  })

  it('tracks saveFailed cleanly on write error while keeping preview ready at currentPage for retry', async() => {
    let attempt = 0
    const prepareSave = vi.fn(async(): Promise<PdfPreviewPrepareSaveResponse> => ({
      ok: true,
      status: 'prepared',
      token: 'tok-1'
    }))
    const commitSave = vi.fn(async(): Promise<PdfPreviewSaveResponse> => {
      attempt += 1
      if (attempt === 1) {
        return { ok: false, code: 'save-failed', message: 'Permission denied' }
      }
      return { ok: true, status: 'saved', filePath: '/out/retry.pdf', byteLength: 5 }
    })
    const { session } = createSession({ prepareSave, commitSave })
    await session.requestPreview({
      html: '<p>hi</p>',
      pageOptions: { pageSize: 'A4' },
      versions: VERSIONS
    })
    session.setPage(2)

    const first = await session.save({
      defaultPath: '/out/blocked.pdf',
      readCurrentVersions: () => VERSIONS
    })
    expect(first).toBe('failed')
    expect(session.state.status).toBe('ready')
    expect(session.state.currentPage).toBe(2)
    expect(session.state.saveFailed).toBe(true)
    expect(session.state.error).toBe('Permission denied')

    const second = await session.save({
      defaultPath: '/out/retry.pdf',
      readCurrentVersions: () => VERSIONS
    })
    expect(second).toBe('saved')
    expect(session.state.status).toBe('saved')
    expect(session.state.saveFailed).toBe(false)
    expect(session.state.error).toBeNull()
  })

  it('keeps missing-image warning informational and allows saving the generated preview', async() => {
    const { session } = createSession()
    await session.requestPreview({
      html: '<img src="missing.png" />',
      pageOptions: { pageSize: 'A4' },
      versions: VERSIONS,
      resources: [{ path: '/doc/missing.png', hash: null }]
    })

    expect(session.state.status).toBe('ready')
    expect(session.state.missingResources).toEqual(['/doc/missing.png'])

    const outcome = await session.save({ defaultPath: '/out/with-missing.pdf' })
    expect(outcome).toBe('saved')
  })

  it('provides localized missing-image badge, known/unknown breakdown, pagination warning, and export-success count copy', () => {
    for (const localeFile of ['static/locales/en.json', 'static/locales/zh-CN.json']) {
      const root = readJson(localeFile)
      const exportSettings = root.exportSettings as Record<string, unknown>
      const preview = exportSettings.preview as Record<string, unknown>
      const storeEditor = ((root.store as Record<string, unknown>)?.editor ?? {}) as Record<string, unknown>

      expect(preview.missingImageLabel, `${localeFile} missingImageLabel`).toBeTruthy()
      expect(preview.missingImagesSummary, `${localeFile} missingImagesSummary`).toBeTruthy()
      expect(preview.missingKnownSizeTag, `${localeFile} missingKnownSizeTag`).toBeTruthy()
      expect(preview.missingUnknownSizeTag, `${localeFile} missingUnknownSizeTag`).toBeTruthy()
      expect(preview.missingUnknownPaginationNote, `${localeFile} missingUnknownPaginationNote`).toBeTruthy()
      expect(storeEditor.exportSuccessMessageWithMissingImages, `${localeFile} exportSuccessMessageWithMissingImages`).toBeTruthy()
    }
  })

  it('wires missingImages and missingImageCount into exportSettings footer, PdfPreviewPanel, and mt::export-success', () => {
    const dialogSrc = readSrc('components/exportSettings/index.vue')
    const panelSrc = readSrc('components/exportSettings/PdfPreviewPanel.vue')
    const editorStoreSrc = readSrc('store/editor.ts')

    expect(dialogSrc).toContain('previewState.missingImageCount')
    expect(dialogSrc).toContain('previewState.missingImages')
    expect(panelSrc).toContain('pdf-preview-missing-banner')
    expect(panelSrc).toContain('pdf-missing-image-item')
    expect(editorStoreSrc).toContain('missingImageCount')
    expect(editorStoreSrc).toContain('exportSuccessMessageWithMissingImages')
  })

  it('Arch-P1-3 & UI-P1-1/2/3 contracts: tab-switch invalidation, AA footer contrast, compact surface min-height, and concise wrapping tags', () => {
    const dialogSrc = readSrc('components/exportSettings/index.vue')
    const panelSrc = readSrc('components/exportSettings/PdfPreviewPanel.vue')
    const editorSrc = readSrc('components/editorWithTabs/editor.vue')
    const enLocale = readJson('static/locales/en.json') as { exportSettings: { preview: { missingUnknownSizeTag: string } } }
    const zhLocale = readJson('static/locales/zh-CN.json') as { exportSettings: { preview: { missingUnknownSizeTag: string } } }

    // Arch-P1-3: composite `${id}:${revision}` documentVersion in both editor & dialog + watcher on currentFile?.id
    expect(editorSrc).toMatch(/\$\{id\}:\$\{editorRuntime\.currentRevision\(id\)\}/)
    expect(dialogSrc).toMatch(/\$\{id\}:\$\{documentRevisionSnapshots\.currentRevision\(id\)\}/)
    expect(dialogSrc).toContain("pdfPreviewSession.invalidate('document')")
    expect(dialogSrc).toContain('editorStore.currentFile?.id')
    // Arch-P1-2: handleEditorImageDecoded guards documentContentSwitching & !matched,
    // and both Muya and Inkivaya wire onImageDecoded to handleEditorImageDecoded.
    expect(editorSrc).toMatch(
      /const\s+handleEditorImageDecoded\s*=\s*\([^)]*\)[^{]*\{\s*if\s*\(\s*documentContentSwitching\s*\)\s*return/
    )
    expect(editorSrc).toMatch(
      /onImageDecoded:\s*\([^)]*\)\s*=>\s*\{\s*handleEditorImageDecoded\(/
    )
    expect(editorSrc).toMatch(/onImageDecoded:\s*handleEditorImageDecoded\b/)
    expect(editorSrc).toMatch(/if\s*\(!matched\)\s*return/)

    // UI-P1-1: preserve 300px min-height in idle preview (#295 baseline) while lifting it when missing banner shows
    const surfaceRule = /\.preview-surface\s*\{([^}]*)\}/.exec(panelSrc)?.[1] ?? ''
    expect(surfaceRule).toContain('min-height: 300px')
    expect(panelSrc).toMatch(/\.pdf-preview-panel\.has-missing-banner\s+\.preview-surface\s*\{[^}]*min-height:\s*0/)
    expect(panelSrc).toContain("'has-missing-banner': showMissingBanner")

    // UI-P1-2: .footer-status-detail uses --text-secondary (WCAG AA >= 4.5:1)
    const detailRule = /\.footer-status-detail\s*\{([^}]*)\}/.exec(dialogSrc)?.[1] ?? ''
    expect(detailRule).toContain('--text-secondary')
    expect(detailRule).not.toContain('--text-tertiary')

    // UI-P1-3: concise tags + narrow flex-wrap
    expect(enLocale.exportSettings.preview.missingUnknownSizeTag).toBe('Compact placeholder')
    expect(zhLocale.exportSettings.preview.missingUnknownSizeTag).toBe('紧凑占位')
    expect(panelSrc).toMatch(/@media\s*\(max-width:\s*480px\)[\s\S]*flex-wrap:\s*wrap/)
  })
})

describe('UX-71-05: dialog close affordance, light-mode surface token, and scoped input-number style', () => {
  it('renders keyboard-accessible close controls in import and exportSettings headers without mutating saving lock', () => {
    const importSrc = readSrc('components/import/index.vue')
    const exportSrc = readSrc('components/exportSettings/index.vue')

    expect(importSrc).toContain('class="dialog-header"')
    expect(importSrc).toMatch(/\.dialog-header\s*\{[^}]*justify-content:\s*flex-end/)
    expect(importSrc.match(/t\('import\.title'\)/g)).toHaveLength(1)
    expect(importSrc).toMatch(/class="dialog-close-btn"[\s\S]*:aria-label="t\('dialog\.close'\)"/)
    expect(importSrc).toContain('@click="showImport = false"')

    expect(exportSrc).toContain('data-testid="export-settings-close"')
    expect(exportSrc).toMatch(/data-testid="export-settings-close"[\s\S]*:aria-label="t\('dialog\.close'\)"/)
    expect(exportSrc).toMatch(/data-testid="export-settings-close"[\s\S]*:disabled="hiddenForNativeSave \|\| previewState\.status === 'saving'"/)
    expect(exportSrc).toMatch(/data-testid="export-settings-close"[\s\S]*@click="handleCancelPreview"/)
  })

  it('uses defined --surface-chrome token for PDF preview surface and scopes .el-input-number under .print-settings-dialog', () => {
    const panelSrc = readSrc('components/exportSettings/PdfPreviewPanel.vue')
    const exportSrc = readSrc('components/exportSettings/index.vue')

    const surfaceRule = /\.preview-surface\s*\{([^}]*)\}/.exec(panelSrc)?.[1] ?? ''
    expect(surfaceRule).not.toContain('--surface-subtle')
    expect(surfaceRule).toContain('var(--surface-chrome')
    expect(panelSrc).toMatch(/\.preview-canvas\s*\{[^}]*box-sizing:\s*border-box/)
    expect(panelSrc).toContain('fitCanvasToStage')

    const styleBlock = exportSrc.slice(exportSrc.indexOf('<style'))
    expect(styleBlock).toMatch(/\.print-settings-dialog\s+\.el-input-number\s*\{/)
    expect(styleBlock).toMatch(/\.print-settings-dialog\s+\.custom-size-field\s+\.el-input-number/)
    expect(styleBlock).not.toMatch(/\.print-settings-dialog[^\n{]*\.print-settings-dialog/)
    expect(styleBlock).not.toMatch(/^\s*\.el-input-number\s*\{/m)
  })
})
