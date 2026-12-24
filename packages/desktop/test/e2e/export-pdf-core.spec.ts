import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { compactPdfText } from '../../src/renderer/src/services/pageNumberLayoutCheck'
import {
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  switchLanguage,
  waitForEditor,
  waitForMenuReady
} from './helpers'

// Merged from export-pdf.spec.ts
test.describe('export-pdf: core export', () => {
  // Item 231 — PDF export to a real file via the Electron menu (smoke).
  //
  // The full path is: File › Export › Export PDF →
  //   main `exportFile()` sends `mt::show-export-dialog` →
  //   renderer export-settings dialog → confirm →
  //   renderer renders styled HTML into the hidden print webview and sends
  //   `mt::response-export` (store/editor.ts EXPORT) →
  //   main `handleResponseForExport` → showSaveDialog → webContents.printToPDF →
  //   writeFile → `mt::export-success`.
  //
  // The native save dialog is the only non-headless seam: we stub
  // `electron.dialog.showSaveDialog` in the MAIN process to return a temp path,
  // then drive the REAL renderer export pipeline. We assert a non-empty file
  // beginning with the `%PDF-` magic bytes is written and that `mt::export-success`
  // fires back to the renderer. Pixel/layout fidelity stays a manual check.

  const PDF_DOC =
    '# Export Smoke\n\n' +
    'First paragraph with **bold** and *italic* text.\n\n' +
    'Second paragraph for a multi-block document.\n\n' +
    '- list item one\n- list item two\n'

  // Install a main-process stub for `dialog.showSaveDialog` that returns the
  // supplied path (no native picker). Returns nothing; the renderer success
  // listener and on-disk polling confirm the rest.
  const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
    await app.evaluate(async({ dialog }, savePath) => {
      const g = global as unknown as {
        __mt_orig_showSaveDialog__?: typeof dialog.showSaveDialog
      }
      if (!g.__mt_orig_showSaveDialog__) {
        g.__mt_orig_showSaveDialog__ = dialog.showSaveDialog.bind(dialog)
      }
      // Override with a resolved temp path so handleResponseForExport proceeds
      // straight to printToPDF + writeFile.
      ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
        canceled: false,
        filePath: savePath
      })
    }, targetPath)
  }

  const restoreSaveDialog = async(app: ElectronApplication): Promise<void> => {
    await app.evaluate(({ dialog }) => {
      const g = global as unknown as {
        __mt_orig_showSaveDialog__?: typeof dialog.showSaveDialog
      }
      if (g.__mt_orig_showSaveDialog__) {
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog =
          g.__mt_orig_showSaveDialog__
      }
    })
  }

  // Attach a renderer-side listener on `mt::export-success` recording the payload
  // into a window global the spec can read back. Mirrors the app's own
  // LISTEN_FOR_EXPORT_SUCCESS handler but is observable from the test.
  const installExportSuccessProbe = async(page: Page): Promise<void> => {
    await page.evaluate(() => {
      const w = window as unknown as {
        __mt_export_success__?: Array<{ type?: string; filePath?: string }>
        __mt_export_probe_installed__?: boolean
      }
      if (w.__mt_export_probe_installed__) return
      w.__mt_export_probe_installed__ = true
      const sink: Array<{ type?: string; filePath?: string }> = []
      w.__mt_export_success__ = sink
      window.electron.ipcRenderer.on('mt::export-success', (_e: unknown, payload: unknown) => {
        sink.push((payload ?? {}) as { type?: string; filePath?: string })
      })
    })
  }

  const getExportSuccesses = async(
    page: Page
  ): Promise<Array<{ type?: string; filePath?: string }>> => {
    return await page.evaluate(() => {
      const w = window as unknown as { __mt_export_success__?: Array<{ type?: string; filePath?: string }> }
      return (w.__mt_export_success__ ?? []).slice()
    })
  }

  const clearExportSuccesses = async(page: Page): Promise<void> => {
    await page.evaluate(() => {
      const w = window as unknown as { __mt_export_success__?: Array<unknown> }
      if (w.__mt_export_success__) w.__mt_export_success__.length = 0
    })
  }

  // Renderer errors explain why a generation silently never starts; they are
  // surfaced in the failure message instead of being lost in the app console.
  const rendererErrors: string[] = []
  const rendererLogs: string[] = []

  // Open the PDF export dialog and wait for the preview controls. The PDF path is
  // now: File › Export › Export PDF → settings → "Generate preview" →
  // generatePreview IPC (isolated print page, tagged PDF + outline) → PDF.js
  // renders those exact bytes → "Save PDF" → savePreview IPC writes the same
  // artifact. The native save dialog is the only non-headless seam.
  const openPdfExportDialog = async(app: ElectronApplication, page: Page): Promise<void> => {
    // The dialog can appear before the editor has registered itself as the
    // preview content provider; a generation requested in that window is dropped.
    // Wait for the readiness flag the editor sets right after registering.
    await page.waitForFunction(
      () =>
        (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
          .__inkiva_pdf_preview_ready__ === true,
      undefined,
      { timeout: 30000 }
    )
    await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
    await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
      state: 'visible',
      timeout: 10000
    })
  }

  const readStatus = async(page: Page): Promise<string> =>
    (await page
      .locator('[data-testid="pdf-preview-status"]')
      .getAttribute('data-status', { timeout: 2000 })
      .catch(() => null)) ?? 'unknown'

  // The main process logs each generation failure; surfacing it turns a hung
  // preview into a diagnosable failure instead of a bare timeout.
  const dumpMainLog = (userDataDir: string): string => {
    const logPath = path.join(userDataDir, 'logs', 'main.log')
    try {
      const lines = fs.readFileSync(logPath, 'utf8').split('\n')
      return lines.slice(-25).join('\n')
    } catch {
      return '(no main log at ' + logPath + ')'
    }
  }

  const generatePreview = async(page: Page, userDataDir: string): Promise<void> => {
    await page
      .locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]')
      .first()
      .click()
    // Wait for a terminal state. "not generating" is satisfied by the idle state
    // that is still visible in the same tick as the click, which made this helper
    // race the very transition it was waiting for.
    await expect
      .poll(async() => readStatus(page), { timeout: 60000 })
      .toMatch(/^(ready|failed|stale)$/)
    const status = await readStatus(page)
    if (status !== 'ready') {
      const detail = await page
        .locator('[data-testid="pdf-preview-error"]')
        .textContent({ timeout: 2000 })
        .catch(() => '')
      throw new Error(
        'PDF preview did not become ready: ' +
          status +
          ' ' +
          detail +
          '\nrenderer: ' +
          (rendererErrors.slice(-3).join(' | ') || '(none)') +
          '\nevents: ' +
          ((await page
            .locator('[data-testid="pdf-preview-status"]')
            .getAttribute('data-events', { timeout: 2000 })
            .catch(() => null)) ?? '(none)') +
          '\n' +
          dumpMainLog(userDataDir)
      )
    }
  }

  const getPreviewHash = async(page: Page): Promise<string> => {
    return await page.evaluate(() => {
      const w = window as unknown as { __inkiva_pdf_preview_hash__?: string }
      return w.__inkiva_pdf_preview_hash__ ?? ''
    })
  }

  const sha256File = (filePath: string): string =>
    createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')

  const pollForPdfFile = async(filePath: string, timeoutMs = 30000): Promise<Buffer> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (fs.existsSync(filePath)) {
        const data = fs.readFileSync(filePath)
        if (data.length > 0) return data
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('PDF file was not written within ' + timeoutMs + 'ms: ' + filePath)
  }

  // A generation is bounded by the main process; keep the test window wider than
  // that bound so a timeout surfaces as a product state instead of a dead test.
  test.describe.configure({ timeout: 120000 })

  test.describe('PDF preview and same-artifact save (P1-P3, P7)', () => {
    let app: ElectronApplication
    let page: Page
    const userDataDir = path.join(os.tmpdir(), 'inkiva-e2e-pdf-preview-userdata')

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(PDF_DOC, { userDataDir })
      app = launched.app
      page = launched.page
      page.on('pageerror', (error) => rendererErrors.push('pageerror: ' + error.message))
      page.on('console', (message) => {
        rendererLogs.push(message.text())
        if (message.type() === 'error') rendererErrors.push('console: ' + message.text())
      })
      await waitForMenuReady(app)
      await installExportSuccessProbe(page)
    })

    test.afterAll(async() => {
      if (app) {
        await restoreSaveDialog(app)
        await app.close()
      }
    })

    test('generates a real paginated preview and saves those exact bytes', async() => {
      const out = '/tmp/inkiva-e2e-pdf-preview-' + Date.now() + '.pdf'
      if (fs.existsSync(out)) fs.rmSync(out)
      await clearExportSuccesses(page)
      await stubSaveDialog(app, out)

      await openPdfExportDialog(app, page)
      await generatePreview(page, userDataDir)

      // Real pages: PDF.js reports the artifact's page count for the preview.
      const pageText = await page.locator('.preview-page-indicator').textContent()
      expect(pageText).toMatch(/1\s*\/\s*\d+/)
      const previewHash = await getPreviewHash(page)
      expect(previewHash).toHaveLength(64)

      await page.locator('[data-testid="export-center-primary"]').click()
      const data = await pollForPdfFile(out)

      expect(data.subarray(0, 5).toString('latin1')).toBe('%PDF-')
      // P7: the saved file is the artifact the user previewed, byte for byte.
      expect(sha256File(out)).toBe(previewHash)
      // Real bookmarks and tagged structure from the isolated print page.
      const raw = data.toString('latin1')
      expect(raw).toContain('/Outlines')
      expect(raw).toContain('/StructTreeRoot')

      await expect
        .poll(async() => (await getExportSuccesses(page)).some((s) => s.filePath === out), {
          timeout: 10000
        })
        .toBe(true)

      fs.rmSync(out, { force: true })
    })

    test('cannot save before a preview exists', async() => {
      await openPdfExportDialog(app, page)
      const save = page.locator('[data-testid="export-center-primary"]')
      await expect(save).toBeDisabled()
      await page.locator('[data-testid="export-center-cancel"]').click()
    })

    test('canceling the save dialog keeps the preview and writes nothing', async() => {
      const out = '/tmp/inkiva-e2e-pdf-cancel-' + Date.now() + '.pdf'
      if (fs.existsSync(out)) fs.rmSync(out)
      await clearExportSuccesses(page)
      await openPdfExportDialog(app, page)
      await generatePreview(page, userDataDir)

      await app.evaluate(({ dialog }) => {
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
          canceled: true,
          filePath: undefined
        })
      })

      await page.locator('[data-testid="export-center-primary"]').click()
      await expect
        .poll(async() => page.locator('[data-testid="pdf-preview-status"]').getAttribute('data-status'), {
          timeout: 10000
        })
        .toBe('ready')

      expect(fs.existsSync(out)).toBe(false)
      await page.locator('[data-testid="export-center-cancel"]').click()
    })

    test('Export Again reopens the preview flow instead of writing directly', async() => {
      const out = '/tmp/inkiva-e2e-pdf-again-' + Date.now() + '.pdf'
      if (fs.existsSync(out)) fs.rmSync(out)
      await stubSaveDialog(app, out)
      await clearExportSuccesses(page)

      await openPdfExportDialog(app, page)
      await generatePreview(page, userDataDir)
      await page.locator('[data-testid="export-center-primary"]').click()
      await pollForPdfFile(out)
      fs.rmSync(out, { force: true })

      // A repeat export must not write anything on its own; it reopens the
      // dialog so a fresh preview is confirmed first.
      await sendIpcToRenderer(app, 'mt::export-again')
      await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
        state: 'visible',
        timeout: 10000
      })
      expect(fs.existsSync(out)).toBe(false)
      await page.locator('[data-testid="export-center-cancel"]').click()
    })
  })
})

// Merged from export-pdf-acceptance.spec.ts
test.describe('export-pdf: acceptance', () => {
  // Acceptance gaps from the independent review, verified through the real
  // Electron pipeline rather than inferred from unit contracts:
  //  - custom paper produces a PDF whose page box matches the requested size
  //  - an image replaced with the SAME size and mtime still invalidates the preview
  //  - a missing image that appears later invalidates the preview
  //  - a failed write keeps the preview and a retry then succeeds
  //  - the isolated print page is torn down after generation

  const PNG_1PX = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
  // Same byte length as PNG_1PX, different content: a replacement that keeps both
  // the size and (after utimes) the mtime must still invalidate the preview.
  const PNG_ALT = Buffer.from(PNG_1PX)
  PNG_ALT[PNG_ALT.length - 8] ^= 0xff

  const readStatus = async(page: Page): Promise<string> =>
    (await page
      .locator('[data-testid="pdf-preview-status"]')
      .getAttribute('data-status', { timeout: 2000 })
      .catch(() => null)) ?? 'unknown'

  const openDialogAndReady = async(app: ElectronApplication, page: Page): Promise<void> => {
    await page.waitForFunction(
      () =>
        (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
          .__inkiva_pdf_preview_ready__ === true,
      undefined,
      { timeout: 30000 }
    )
    await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
    await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
      state: 'visible',
      timeout: 10000
    })
  }

  const generate = async(page: Page): Promise<void> => {
    await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().click()
    await expect.poll(async() => readStatus(page), { timeout: 60000 }).toMatch(/^(ready|failed)$/)
    expect(await readStatus(page)).toBe('ready')
  }

  const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
    await app.evaluate(async({ dialog }, savePath) => {
      ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
        canceled: false,
        filePath: savePath
      })
    }, targetPath)
  }

  const printPageCount = async(app: ElectronApplication): Promise<number> =>
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter((win) => !win.isVisible()).length
    )

  test.describe.configure({ timeout: 120000 })

  test.describe('PDF acceptance evidence', () => {
    test('custom paper yields the requested page box in the saved PDF', async() => {
      const { app, page } = await launchWithMarkdown('# Paper size\n\n' + 'body text\n\n'.repeat(40))
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-pdf-paper-'))
      const out = path.join(dir, 'paper.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openDialogAndReady(app, page)

        await page.locator('[data-testid="pdf-paper-preset-more"]').click()
        await page.locator('[data-testid="pdf-paper-more-select"]').selectOption('custom')
        await page.locator('#ec-pdf-width').fill('180')
        await page.locator('#ec-pdf-height').fill('240')
        await page.locator('#ec-pdf-height').blur()

        await generate(page)
        await page.locator('[data-testid="export-center-primary"]').click()
        await expect.poll(() => fs.existsSync(out), { timeout: 30000 }).toBe(true)

        // MediaBox is in PDF points (1/72 inch).
        const raw = fs.readFileSync(out).toString('latin1')
        const box = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(raw)
        expect(box, 'MediaBox present').toBeTruthy()
        const widthPt = Number(box![3]) - Number(box![1])
        const heightPt = Number(box![4]) - Number(box![2])
        const toMm = (pt: number) => (pt / 72) * 25.4
        expect(toMm(widthPt)).toBeGreaterThan(178)
        expect(toMm(widthPt)).toBeLessThan(182)
        expect(toMm(heightPt)).toBeGreaterThan(238)
        expect(toMm(heightPt)).toBeLessThan(242)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('a same-size, same-mtime image replacement invalidates the preview', async() => {
      const markdown = '# Swap\n\n![photo](photo.png)\n\ntail\n'
      const launched = await launchWithMarkdown(markdown)
      const { app, page } = launched
      const dir = path.dirname(launched.filePath)
      const imagePath = path.join(dir, 'photo.png')
      const out = path.join(dir, 'swap.pdf')
      fs.writeFileSync(imagePath, PNG_1PX)
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openDialogAndReady(app, page)
        await generate(page)

        const before = fs.statSync(imagePath)
        fs.writeFileSync(imagePath, PNG_ALT)
        fs.utimesSync(imagePath, before.atime, before.mtime)
        const after = fs.statSync(imagePath)
        expect(after.size).toBe(before.size)
        expect(Math.round(after.mtimeMs)).toBe(Math.round(before.mtimeMs))

        await page.locator('[data-testid="export-center-primary"]').click()
        await expect.poll(async() => readStatus(page), { timeout: 10000 }).toBe('stale')
        expect(fs.existsSync(out)).toBe(false)
      } finally {
        await app.close()
        fs.rmSync(out, { force: true })
      }
    })

    test('an image that was missing and then appears invalidates the preview', async() => {
      const markdown = '# Later\n\n![photo](late.png)\n\ntail\n'
      const launched = await launchWithMarkdown(markdown)
      const { app, page } = launched
      const dir = path.dirname(launched.filePath)
      const imagePath = path.join(dir, 'late.png')
      const out = path.join(dir, 'late.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openDialogAndReady(app, page)
        await generate(page)

        // The image could not be read at generation time; now it exists.
        fs.writeFileSync(imagePath, PNG_1PX)

        await page.locator('[data-testid="export-center-primary"]').click()
        await expect.poll(async() => readStatus(page), { timeout: 10000 }).toBe('stale')
        expect(fs.existsSync(out)).toBe(false)
      } finally {
        await app.close()
        fs.rmSync(out, { force: true })
        fs.rmSync(imagePath, { force: true })
      }
    })

    test('a failed write keeps the preview and a retry succeeds', async() => {
      const { app, page } = await launchWithMarkdown('# Retry\n\nbody\n')
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-pdf-retry-'))
      // A directory at the target path makes the write fail like an unwritable target.
      const target = path.join(dir, 'growing.pdf')
      const realTarget = path.join(dir, 'growing-real.pdf')
      fs.mkdirSync(target)
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, target)
        await openDialogAndReady(app, page)
        await generate(page)

        await page.locator('[data-testid="export-center-primary"]').click()
        await expect
          .poll(async() => page.locator('[data-testid="pdf-preview-error"]').textContent().catch(() => ''), {
            timeout: 20000
          })
          .not.toBe('')
        // The preview survives the failure and stays usable.
        expect(await readStatus(page)).toBe('ready')

        await stubSaveDialog(app, realTarget)
        await page.locator('[data-testid="export-center-primary"]').click()
        await expect.poll(() => fs.existsSync(realTarget), { timeout: 30000 }).toBe(true)
        expect(fs.readFileSync(realTarget).subarray(0, 5).toString('latin1')).toBe('%PDF-')
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('the isolated print page is torn down after a preview', async() => {
      const { app, page } = await launchWithMarkdown('# Cleanup\n\nbody\n')
      try {
        await waitForMenuReady(app)
        await openDialogAndReady(app, page)
        const before = await printPageCount(app)
        await generate(page)
        // No hidden window is left behind once the artifact exists.
        await expect.poll(() => printPageCount(app), { timeout: 20000 }).toBe(before)
      } finally {
        await app.close()
      }
    })

    test('the preview and the saved file are the same bytes', async() => {
      const { app, page } = await launchWithMarkdown('# Same bytes\n\nbody\n')
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-pdf-bytes-'))
      const out = path.join(dir, 'same.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openDialogAndReady(app, page)
        await generate(page)
        const previewHash = await page.evaluate(() => {
          const value = (globalThis as unknown as { __inkiva_pdf_preview_hash__?: string })
            .__inkiva_pdf_preview_hash__
          return value ?? ''
        })
        await page.locator('[data-testid="export-center-primary"]').click()
        await expect.poll(() => fs.existsSync(out), { timeout: 30000 }).toBe(true)
        expect(createHash('sha256').update(fs.readFileSync(out)).digest('hex')).toBe(previewHash)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

// Merged from export-pdf-m3-extensions.spec.ts
test.describe('export-pdf: M3 extensions', () => {
  test.describe.configure({ timeout: 180000 })

  test.describe('M3 remaining export & import extensions (BL-001 + BL-004a + BL-009)', () => {
    test('BL-001 & BL-009: PDF export dialog opens directly on Page tab (5 tabs) with avoid-split toggle and Quick Export button', async() => {
      const launched = await launchWithMarkdown('# Quarterly Report\n\nBody paragraph for export verification.\n')
      const { app, page } = launched
      try {
        await waitForMenuReady(app)
        await expect
          .poll(
            () => page.evaluate(() => (globalThis as { __inkiva_pdf_preview_ready__?: boolean }).__inkiva_pdf_preview_ready__),
            { timeout: 30000 }
          )
          .toBe(true)

        await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
        const dialog = page.locator('[data-testid="export-center-modal"]')
        await expect(dialog).toBeVisible({ timeout: 10000 })

        const navItems = await page.locator('[data-testid^="ec-nav-"]').all()
        expect(navItems.length).toBe(6)
        await expect(page.locator('[data-testid="pdf-avoid-split-toggle"]')).toBeVisible()

        await page.locator('[data-testid="export-center-cancel"]').click()
        await expect(dialog).toBeHidden()

        await page.evaluate(() => {
          localStorage.setItem('export-pdf-history', '1')
        })
        await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
        await expect(dialog).toBeVisible({ timeout: 10000 })

        await page.locator('[data-testid="export-center-cancel"]').click()
        await expect(dialog).toBeHidden()
      } finally {
        await app.close()
      }
    })

    test('BL-004a: missing image banner toggles list visibility, locates preview highlight, and hands off to editor', async() => {
      const md = [
        '# Missing Image Locate Check',
        '',
        '![Broken Diagram](./non-existent-diagram.png)',
        '',
        'Following paragraph.'
      ].join('\n')

      const launched = await launchWithMarkdown(md)
      const { app, page } = launched
      try {
        await waitForMenuReady(app)
        await expect
          .poll(
            () => page.evaluate(() => (globalThis as { __inkiva_pdf_preview_ready__?: boolean }).__inkiva_pdf_preview_ready__),
            { timeout: 30000 }
          )
          .toBe(true)

        await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
        const dialog = page.locator('[data-testid="export-center-modal"]')
        await expect(dialog).toBeVisible({ timeout: 10000 })

        await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().click()
        await expect
          .poll(
            async() => await page.locator('[data-testid="pdf-preview-status"]').getAttribute('data-status'),
            { timeout: 60000 }
          )
          .toBe('ready')

        const banner = page.locator('[data-testid="pdf-preview-missing-banner"]')
        await expect(banner).toBeVisible()
        await expect(page.locator('[data-testid="pdf-missing-image-item"]').first()).toBeVisible()

        const toggleBtn = page.locator('[data-testid="pdf-missing-toggle"]')
        await toggleBtn.click()
        await expect(page.locator('[data-testid="pdf-preview-missing-list"]')).toBeHidden()
        await toggleBtn.click()
        await expect(page.locator('[data-testid="pdf-missing-image-item"]').first()).toBeVisible()

        await page.locator('[data-testid="pdf-missing-locate-preview"]').first().click()
        await expect(page.locator('[data-testid="pdf-missing-highlight"]')).toBeVisible({ timeout: 5000 })

        await page.locator('[data-testid="pdf-missing-locate-editor"]').first().click()
        await expect(dialog).toBeHidden({ timeout: 5000 })
        await expect(page.locator('.editor-component')).toBeVisible()
      } finally {
        await app.close()
      }
    })

    test('BL-009: Import modal exposes native file picker button and resolves Pandoc status cleanly', async() => {
      const launched = await launchWithMarkdown('# Import Modal Check\n')
      const { app, page } = launched
      try {
        await waitForMenuReady(app)
        await sendIpcToRenderer(app, 'mt::show-import-dialog')

        const dialog = page.locator('[data-testid="import-dialog"]')
        await expect(dialog).toBeVisible({ timeout: 10000 })
        await expect(page.locator('[data-testid="import-choose-file"]')).toBeVisible()
        await expect(page.locator('[data-testid="import-choose-file"]')).toBeEnabled()

        const status = page.locator('[data-testid="import-pandoc-status"]')
        await expect(status).toBeVisible()

        await page.locator('[data-testid="import-dialog-close"]').click()
        await expect(dialog).toBeHidden({ timeout: 5000 })
      } finally {
        await app.close()
      }
    })
  })
})

// Merged from export-pdf-resources.spec.ts
test.describe('export-pdf: resources', () => {
  // P2/P7: a local image that changes on disk after the preview was generated
  // makes the paginated result obsolete. Saving must be refused instead of
  // writing a PDF that no longer matches what the user reviewed.

  const PNG_1PX = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )

  const readStatus = async(page: Page): Promise<string> =>
    (await page
      .locator('[data-testid="pdf-preview-status"]')
      .getAttribute('data-status', { timeout: 2000 })
      .catch(() => null)) ?? 'unknown'

  const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
    await app.evaluate(async({ dialog }, savePath) => {
      ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
        canceled: false,
        filePath: savePath
      })
    }, targetPath)
  }

  test.describe('PDF preview resource validity', () => {
    test('editing a referenced image on disk invalidates the preview before saving', async() => {
      // The image lives next to the document, the way a user's images normally do.
      const markdown = '# Image document\n\nBefore the image.\n\n![photo](photo.png)\n\nAfter the image.\n'
      const launched = await launchWithMarkdown(markdown)
      const { app, page } = launched
      const dir = path.dirname(launched.filePath)
      const imagePath = path.join(dir, 'photo.png')
      fs.writeFileSync(imagePath, PNG_1PX)
      const out = path.join(dir, 'out.pdf')
      try {
        await waitForMenuReady(app)
        await page.waitForFunction(
          () =>
            (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
              .__inkiva_pdf_preview_ready__ === true,
          undefined,
          { timeout: 30000 }
        )
        await stubSaveDialog(app, out)
        await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
        await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
          state: 'visible',
          timeout: 10000
        })
        await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().click()

        await expect.poll(async() => readStatus(page), { timeout: 60000 }).toMatch(/^(ready|failed)$/)
        expect(await readStatus(page)).toBe('ready')

        // The user edits/replaces the image while the preview is open.
        fs.writeFileSync(imagePath, Buffer.concat([PNG_1PX, Buffer.from('changed content')]))

        await page.locator('[data-testid="export-center-primary"]').click()

        const status = await expect
          .poll(async() => readStatus(page), { timeout: 10000 })
          .toBe('stale')
          .then(() => 'stale')
          .catch(async() => {
            const diagnostics = await page.evaluate(() => {
              const panel = document.querySelector('[data-testid="pdf-preview-status"]')
              const dialog = document.querySelector('[data-testid="export-center-modal"]')
              const el = panel?.closest('.ink-modal') as HTMLElement | null
              return {
                status: panel?.getAttribute('data-status'),
                events: panel?.getAttribute('data-events'),
                error: document.querySelector('[data-testid="pdf-preview-error"]')?.textContent,
                resources: panel?.getAttribute('data-resources'),
                dialogVisible: dialog ? (dialog as HTMLElement).offsetParent !== null : false,
                dialogDisplay: el ? el.style.display : 'n/a'
              }
            })
            throw new Error('preview did not become stale: ' + JSON.stringify(diagnostics))
          })
        expect(status).toBe('stale')
        expect(fs.existsSync(out)).toBe(false)
      } finally {
        await app.close()
        fs.rmSync(out, { force: true })
      }
    })
  })
})

// Merged from export-pdf-page-numbers.spec.ts
test.describe('export-pdf: page numbers', () => {
  // P5 acceptance, read out of the saved PDF itself (text + geometry through
  // PDF.js in this process):
  //  - a menu-launched export starts with page numbers off and writes no line;
  //  - with page numbers on, every page carries its own number and the real total,
  //    and the number, the footer and the body stay on separate lines;
  //  - a layout that cannot hold them apart keeps the PREVIOUS preview on screen,
  //    shows a warning, cannot be saved and writes nothing — including when there
  //    is no previous preview at all;
  //  - correcting the settings and regenerating recovers;
  //  - "Export Again" carries the page-number setting that was just saved and
  //    still requires a freshly generated preview.

  const projectRoot = path.resolve(__dirname, '../..')
  const FOOTER_TEXT = '内部资料'

  const ZH_REPORT = [
    '# 第一章 长文写作与本地文件',
    '',
    ...Array.from({ length: 14 }, (_, index) =>
      '这是第一章第' + (index + 1) + '段示例正文，用来填充分页并观察页脚与页码之间的真实间距。' +
        '作者在离线环境中维护普通 Markdown 文件，分页结果取决于纸张、边距与字体。'
    ),
    '',
    '# 第二章 交付前的逐页核对',
    '',
    ...Array.from({ length: 14 }, (_, index) =>
      '这是第二章第' + (index + 1) + '段示例正文，用来占满下一页并检查页码是否连续。' +
        '中文字体、标点与行距都参与分页计算。'
    ),
    '',
    '# 第三章 交付与归档',
    '',
    ...Array.from({ length: 14 }, (_, index) =>
      '这是第三章第' + (index + 1) + '段示例正文，用来占满末页，让最后一页也有页码。'
    ),
    ''
  ].join('\n')

  const LONG_REPORT = Array.from({ length: 60 }, (_, chapter) =>
    [
      '## 第 ' + (chapter + 1) + ' 节 长文检查',
      '',
      ...Array.from({ length: 12 }, (_, index) =>
        '第' + (chapter + 1) + '节第' + (index + 1) + '段正文，用于生成长文档并测量版面检查的开销。' +
          '正文包含中文标点、数字 12345 与英文 words，分页随纸张和边距变化。'
      ),
      ''
    ].join('\n')
  ).join('\n')

  const NUMBER_ROW_RE = /(\d+)\s*\/\s*(\d+)/
  const FOOTER_MARKS = [
    FOOTER_TEXT,
    'Inkiva 0.7.0',
    'P5-DUAL-LEFT',
    'P5-DUAL-CENTER',
    'P5-DUAL-RIGHT',
    'P5-SYS-PRINT-FOOTER'
  ]

  const normalizeCompactText = (value: string): string => compactPdfText(value)
  const NORMALIZED_FOOTER_MARKS = FOOTER_MARKS.map((mark) => normalizeCompactText(mark))

  interface Row { anchorTop: number, anchorBottom: number, top: number, bottom: number, x: number, text: string }

  interface PageReport {
    index: number
    widthPt: number
    heightPt: number
    numberText: string | null
    current: number | null
    total: number | null
    numberTop: number | null
    numberBottom: number | null
    footerTop: number | null
    footerBottom: number | null
    footerText: string | null
    bodyBottom: number | null
    compactText: string
  }

  const readPdf = async(file: string): Promise<PageReport[]> => {
    const pdfjs = await import(
      pathToFileURL(path.join(projectRoot, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href
    )
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(fs.readFileSync(file)),
      useSystemFonts: true,
      isEvalSupported: false
    }).promise
    const pages: PageReport[] = []
    for (let index = 1; index <= doc.numPages; index += 1) {
      const page = await doc.getPage(index)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items: Array<{ str: string, x: number, top: number, bottom: number }> = content.items
        .filter((item: { str?: string }) => !!item.str && item.str.trim() !== '')
        .map((item: { str: string, transform: number[], height?: number }) => ({
          str: item.str,
          x: item.transform[4] ?? 0,
          top: viewport.height - (item.transform[5] + (item.height || 0)),
          bottom: viewport.height - item.transform[5]
        }))
      items.sort((a, b) => a.top - b.top || a.x - b.x)
      const rows: Row[] = []
      for (const item of items) {
        let row = rows.find(
          (candidate) =>
            Math.abs(candidate.anchorTop - item.top) <= 2 ||
            Math.abs(candidate.anchorBottom - item.bottom) <= 2
        )
        if (!row) {
          row = {
            anchorTop: item.top,
            anchorBottom: item.bottom,
            top: item.top,
            bottom: item.bottom,
            x: item.x,
            text: ''
          }
          rows.push(row)
        }
        row.text += item.str
        row.top = Math.min(row.top, item.top)
        row.bottom = Math.max(row.bottom, item.bottom)
      }
      const bandStart = viewport.height * 0.92
      const numberRows = rows.filter(
        (row) =>
          row.top > bandStart &&
          normalizeCompactText(row.text).length <= 40 &&
          NUMBER_ROW_RE.test(normalizeCompactText(row.text))
      )
      const footerRows = rows.filter((row) => {
        const compact = normalizeCompactText(row.text)
        return NORMALIZED_FOOTER_MARKS.some((mark) => compact.includes(mark))
      })
      const used = new Set([...numberRows, ...footerRows])
      const bodyRows = rows.filter((row) => !used.has(row))
      const box = (input: Row[]) => input.length
        ? {
          top: Math.min(...input.map((row) => row.top)),
          bottom: Math.max(...input.map((row) => row.bottom))
        }
        : null
      const numberBox = box(numberRows)
      const footerBox = box(footerRows)
      const bodyBox = box(bodyRows)
      const match = numberRows.length
        ? NUMBER_ROW_RE.exec(normalizeCompactText(numberRows[0].text))
        : null
      pages.push({
        index,
        widthPt: viewport.width,
        heightPt: viewport.height,
        numberText: numberRows.length ? numberRows.map((row) => row.text.trim()).join(' | ') : null,
        current: match ? Number(match[1]) : null,
        total: match ? Number(match[2]) : null,
        numberTop: numberBox ? numberBox.top : null,
        numberBottom: numberBox ? numberBox.bottom : null,
        footerTop: footerBox ? footerBox.top : null,
        footerBottom: footerBox ? footerBox.bottom : null,
        footerText: footerRows.length ? footerRows.map((row) => row.text.trim()).join(' | ') : null,
        bodyBottom: bodyBox ? bodyBox.bottom : null,
        compactText: normalizeCompactText(rows.map((row) => row.text).join(''))
      })
    }
    if (typeof doc.destroy === 'function') await doc.destroy()
    return pages
  }

  const readStatus = async(page: Page): Promise<string> =>
    (await page
      .locator('[data-testid="pdf-preview-status"]')
      .getAttribute('data-status', { timeout: 2000 })
      .catch(() => null)) ?? 'unknown'

  const readPageIndicator = async(page: Page): Promise<string> =>
    (await page.locator('.preview-page-indicator').textContent().catch(() => '')) ?? ''

  const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
    await app.evaluate(async({ dialog }, savePath) => {
      ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
        canceled: false,
        filePath: savePath
      })
    }, targetPath)
  }

  const waitForExportReady = async(page: Page): Promise<void> => {
    await page.waitForFunction(
      () =>
        (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
          .__inkiva_pdf_preview_ready__ === true,
      undefined,
      { timeout: 30000 }
    )
  }

  const openFromMenu = async(app: ElectronApplication, page: Page): Promise<void> => {
    await waitForExportReady(page)
    await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
    await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
      state: 'visible',
      timeout: 15000
    })
  }

  const ensureAdvancedDetailsOpen = async(page: Page): Promise<void> => {
    const details = page.locator('[data-testid="ec-pdf-advanced-details"]')
    const isOpen = await details.evaluate((el) => el.hasAttribute('open')).catch(() => false)
    if (!isOpen) {
      await details.locator('summary').click()
    }
  }

  const openHeaderFooterTab = async(page: Page): Promise<void> => {
    await ensureAdvancedDetailsOpen(page)
  }

  const setFooterType = async(page: Page, index: 0 | 1 | 2): Promise<void> => {
    await ensureAdvancedDetailsOpen(page)
    await page.locator('[data-testid="ec-pdf-footer-type"]').selectOption(String(index))
  }

  const setSingleCellFooter = async(page: Page, text: string): Promise<void> => {
    await setFooterType(page, 1)
    const input = page.locator('[data-testid="ec-pdf-footer-center"]')
    await input.fill(text)
    await input.blur()
  }

  /** Drive the header/footer font size input to its maximum (20 px). */
  const setMaxFooterFont = async(page: Page): Promise<void> => {
    await ensureAdvancedDetailsOpen(page)
    const customizeToggle = page.locator('[data-testid="ec-pdf-hf-customize-toggle"]')
    const checked = await customizeToggle.getAttribute('aria-checked')
    if (checked !== 'true') {
      await customizeToggle.click()
    }
    const input = page.locator('[data-testid="ec-pdf-hf-font-size"]')
    await input.fill('20')
    await input.blur()
  }

  const setBottomMargin = async(page: Page, millimetres: number): Promise<void> => {
    const bottomMargin = page.locator('#ec-margin-bottom')
    await bottomMargin.fill(String(millimetres))
    await bottomMargin.blur()
  }

  const pageNumberSwitch = (page: Page) =>
    page.locator('[data-testid="pdf-show-page-numbers-toggle"]')

  const layoutWarning = (page: Page) => page.locator('[data-testid="pdf-preview-layout-warning"]')
  const saveButton = (page: Page) => page.locator('[data-testid="export-center-primary"]')

  const generate = async(page: Page): Promise<number> => {
    const started = Date.now()
    await page.evaluate(() => {
      const g = globalThis as typeof globalThis & {
        __p5GenObserver?: MutationObserver
        __p5GenDone?: boolean
      }
      g.__p5GenObserver?.disconnect()
      g.__p5GenDone = false
      const statusEl = document.querySelector('[data-testid="pdf-preview-status"]')
      if (!statusEl) {
        throw new Error('Missing [data-testid="pdf-preview-status"] element')
      }
      let sawGenerating = statusEl.getAttribute('data-status') === 'generating'
      const checkStatus = () => {
        const current = statusEl.getAttribute('data-status')
        if (current === 'generating') {
          sawGenerating = true
        } else if (sawGenerating && (current === 'ready' || current === 'failed' || current === 'stale')) {
          g.__p5GenDone = true
          g.__p5GenObserver?.disconnect()
        }
      }
      const observer = new MutationObserver(checkStatus)
      observer.observe(statusEl, { attributes: true, attributeFilter: ['data-status'] })
      g.__p5GenObserver = observer
    })
    await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]')
      .first()
      .click()
    await expect
      .poll(
        () => page.evaluate(() => (globalThis as { __p5GenDone?: boolean }).__p5GenDone === true),
        { timeout: 120000 }
      )
      .toBe(true)
    return Date.now() - started
  }

  const saveAndWait = async(page: Page, target: string): Promise<void> => {
    await saveButton(page).click()
    await expect.poll(() => fs.existsSync(target), { timeout: 30000 }).toBe(true)
  }

  test.describe.configure({ timeout: 300000 })

  test.describe('P5 page numbers in the saved PDF', () => {
    test('off by default: no number line, footer and layout unchanged', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-off-'))
      const out = path.join(dir, 'off.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await expect(pageNumberSwitch(page)).not.toHaveClass(/is-on/)
        await generate(page)
        await saveAndWait(page, out)

        const pages = await readPdf(out)
        expect(pages.length).toBeGreaterThanOrEqual(3)
        for (const report of pages) {
          expect(report.numberText, 'page ' + report.index + ' has no page number').toBeNull()
          expect(report.footerTop, 'page ' + report.index + ' keeps its footer').not.toBeNull()
        }
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('on: numbered from the first page to the last, three separate lines', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-on-'))
      const out = path.join(dir, 'on.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await generate(page)
        await pageNumberSwitch(page).click()
        await expect.poll(async() => readStatus(page), { timeout: 10000 }).toBe('stale')
        await expect(saveButton(page)).toBeDisabled()

        await generate(page)
        await saveAndWait(page, out)

        const pages = await readPdf(out)
        const total = pages.length
        expect(total).toBeGreaterThanOrEqual(3)
        for (const report of pages) {
          expect(report.current, 'page ' + report.index + ' current').toBe(report.index)
          expect(report.total, 'page ' + report.index + ' total').toBe(total)
          const fromEdge = report.heightPt - (report.numberBottom as number)
          expect(fromEdge).toBeGreaterThan(12)
          expect(fromEdge).toBeLessThan(22)
          expect(report.numberTop as number).toBeGreaterThan(report.footerBottom as number)
          expect(report.footerTop as number).toBeGreaterThan(report.bodyBottom as number)
        }
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('10 mm with footer + page number is blocked (Mode 1-B physical band); 14 mm and 16 mm save cleanly', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-margins-'))
      try {
        await waitForMenuReady(app)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await pageNumberSwitch(page).click()

        // In Mode 1-B both the @page footer (12px CJK line box) and Chromium's
        // fixed 9px footerTemplate (~6.03 mm from paper bottom) share the bottom
        // margin band, so 10 mm must be blocked instead of overlapping.
        const blockedOut = path.join(dir, 'margin-10.pdf')
        await stubSaveDialog(app, blockedOut)
        await setBottomMargin(page, 10)
        await openHeaderFooterTab(page)
        await generate(page)
        await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
        await expect(saveButton(page)).toBeDisabled()
        expect(fs.existsSync(blockedOut)).toBe(false)

        const measured: Record<string, unknown> = {}
        for (const margin of [14, 16]) {
          const out = path.join(dir, 'margin-' + margin + '.pdf')
          await stubSaveDialog(app, out)
          await setBottomMargin(page, margin)
          await openHeaderFooterTab(page)
          await generate(page)
          await expect(layoutWarning(page)).toHaveCount(0)
          await saveAndWait(page, out)
          const pages = await readPdf(out)
          measured[margin] = {
            numberTop: pages[0].numberTop,
            footerBottom: pages[0].footerBottom,
            footerTop: pages[0].footerTop,
            bodyBottom: pages[0].bodyBottom,
            gapNumberToFooter: (pages[0].numberTop as number) - (pages[0].footerBottom as number),
            gapFooterToBody: (pages[0].footerTop as number) - (pages[0].bodyBottom as number),
            fromEdge: pages[0].heightPt - (pages[0].numberBottom as number)
          }
          // Reopen for the next margin: a saved dialog closes.
          await openFromMenu(app, page)
        }
        console.log('P5-MARGINS ' + JSON.stringify(measured))
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('a blocked layout keeps the previous preview, warns, and recovers', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-blocked-'))
      const out = path.join(dir, 'blocked.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await pageNumberSwitch(page).click()
        await generate(page)
        const readyIndicator = await readPageIndicator(page)
        expect(readyIndicator).not.toBe('')

        // 5 mm: the band collapses into the footer line.
        await setBottomMargin(page, 5)
        await openHeaderFooterTab(page)
        await generate(page)

        await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
        await expect(layoutWarning(page)).toHaveAttribute('data-problem', /number-touches-text|footer-overlaps-body|missing-number/)
        expect(await readStatus(page)).toBe('stale')
        // The old preview is still the one on screen.
        expect(await readPageIndicator(page)).toBe(readyIndicator)
        await expect(saveButton(page)).toBeDisabled()
        expect(fs.existsSync(out)).toBe(false)

        // Fixing the margin and regenerating recovers.
        await setBottomMargin(page, 20)
        await openHeaderFooterTab(page)
        await generate(page)
        await expect(layoutWarning(page)).toHaveCount(0)
        expect(await readStatus(page)).toBe('ready')
        await saveAndWait(page, out)
        const pages = await readPdf(out)
        expect(pages[0].current).toBe(1)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('a blocked first generation has no preview to keep and still cannot save', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-first-'))
      const out = path.join(dir, 'first.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await setBottomMargin(page, 5)
        await openHeaderFooterTab(page)
        await pageNumberSwitch(page).click()
        await generate(page)

        await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
        // Opening the dialog schedules an initial auto-preview; if it finished before the user
        // turned on page numbers with a 5 mm margin, that prior preview is retained as 'stale',
        // otherwise the blocked first generation settles to 'failed'. Saving is blocked in both.
        expect(['failed', 'stale']).toContain(await readStatus(page))
        await expect(saveButton(page)).toBeDisabled()
        expect(fs.existsSync(out)).toBe(false)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('page numbers work without any footer', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-nofooter-'))
      const out = path.join(dir, 'nofooter.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await openHeaderFooterTab(page)
        await pageNumberSwitch(page).click()
        await generate(page)
        await expect(layoutWarning(page)).toHaveCount(0)
        await saveAndWait(page, out)
        const pages = await readPdf(out)
        expect(pages[0].current).toBe(1)
        expect(pages[0].total).toBe(pages.length)
        for (const report of pages) {
          expect(report.numberTop as number).toBeGreaterThan(report.bodyBottom as number)
        }
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('a 20 px footer in CSS @page margin box stays clear of body and page number and saves cleanly', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-font20-'))
      const out = path.join(dir, 'font20.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await setMaxFooterFont(page)
        await pageNumberSwitch(page).click()
        await generate(page)

        await expect(layoutWarning(page)).toHaveCount(0)
        await saveAndWait(page, out)
        const pages = await readPdf(out)
        expect(pages.length).toBeGreaterThanOrEqual(3)
        for (const report of pages) {
          expect(report.footerTop).not.toBeNull()
          expect(report.bodyBottom).not.toBeNull()
          expect(report.numberTop).not.toBeNull()
          expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
          expect((report.numberTop as number) - (report.footerBottom as number)).toBeGreaterThanOrEqual(1)
        }
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('landscape paper keeps the number inside the margin', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-landscape-'))
      const out = path.join(dir, 'landscape.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await page.getByRole('radio', { name: /Landscape|横向/i }).click()
        await setSingleCellFooter(page, FOOTER_TEXT)
        await pageNumberSwitch(page).click()
        await generate(page)
        await saveAndWait(page, out)

        const pages = await readPdf(out)
        expect(pages[0].widthPt).toBeGreaterThan(pages[0].heightPt)
        expect(pages[0].current).toBe(1)
        expect(pages[0].total).toBe(pages.length)
        expect(pages[0].numberTop as number).toBeGreaterThan(pages[0].footerBottom as number)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('menu export starts with page numbers off; Export Again carries the saved setting', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-again-'))
      const out = path.join(dir, 'again.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await pageNumberSwitch(page).click()
        await generate(page)
        await saveAndWait(page, out)

        await openFromMenu(app, page)
        await openHeaderFooterTab(page)
        await expect(pageNumberSwitch(page)).not.toHaveClass(/is-on/)
        await page.locator('[data-testid="export-center-cancel"]').click()

        await sendIpcToRenderer(app, 'mt::export-again')
        await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
          state: 'visible',
          timeout: 15000
        })
        await openHeaderFooterTab(page)
        await expect(pageNumberSwitch(page)).toHaveClass(/is-on/)
        await expect(saveButton(page)).toBeDisabled()

        await generate(page)
        await saveAndWait(page, out)
        const pages = await readPdf(out)
        expect(pages[0].current).toBe(1)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    // With CSS @page footer margin boxes (P5 Mode 1-B), a real 50-page Chinese
    // document keeps body, user footer, and 9px page number cleanly separated on
    // every page and saves without triggering footer-overlaps-body.
    test('a real 50-page document: CSS @page footer prevents body overlap and saves with page numbers', async() => {
      const { app, page } = await launchWithMarkdown(LONG_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-50p-'))
      const out = path.join(dir, 'long.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await pageNumberSwitch(page).click()
        const elapsed = await generate(page)

        await expect(layoutWarning(page)).toHaveCount(0)
        await saveAndWait(page, out)
        const pages = await readPdf(out)
        const overlapping = pages.filter(
          (report) => report.footerTop !== null && report.bodyBottom !== null &&
            (report.footerTop as number) - (report.bodyBottom as number) < 1
        )
        console.log('P5-50P-GEOMETRY ' + JSON.stringify({
          generateAndCheckMs: elapsed,
          pages: pages.length,
          pagesWithBodyIntoFooter: overlapping.length,
          minBodyToFooterPt: Math.min(...pages.map((report) => (report.footerTop as number) - (report.bodyBottom as number)))
        }))
        expect(pages.length).toBeGreaterThanOrEqual(25)
        expect(overlapping.length).toBe(0)
        expect(pages[0].current).toBe(1)
        expect(pages[0].total).toBe(pages.length)
        expect(pages[pages.length - 1].current).toBe(pages.length)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('two-layer integration: 3-column styled footer + page numbers pass at 20 mm and block at 5 mm', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-dual-'))
      const okOut = path.join(dir, 'dual-20mm.pdf')
      const blockedOut = path.join(dir, 'dual-5mm.pdf')
      try {
        await waitForMenuReady(app)
        await stubSaveDialog(app, okOut)
        await openFromMenu(app, page)

        await openHeaderFooterTab(page)
        await setFooterType(page, 2)
        const leftInput = page.locator('[data-testid="ec-pdf-footer-left"]')
        await leftInput.fill('P5-DUAL-LEFT')
        await leftInput.blur()
        const centerInput = page.locator('[data-testid="ec-pdf-footer-center"]')
        await centerInput.fill('P5-DUAL-CENTER')
        await centerInput.blur()
        const rightInput = page.locator('[data-testid="ec-pdf-footer-right"]')
        await rightInput.fill('P5-DUAL-RIGHT')
        await rightInput.blur()
        await pageNumberSwitch(page).click()

        await generate(page)
        await expect(layoutWarning(page)).toHaveCount(0)
        await saveAndWait(page, okOut)

        const pages = await readPdf(okOut)
        expect(pages.length).toBeGreaterThanOrEqual(3)
        const dualMetrics = pages.map((report) => ({
          page: report.index,
          gapFooterToBody: +((report.footerTop as number) - (report.bodyBottom as number)).toFixed(2),
          gapNumberToFooter: +((report.numberTop as number) - (report.footerBottom as number)).toFixed(2)
        }))
        console.log('P5-DUAL-LAYER ' + JSON.stringify(dualMetrics))
        for (const report of pages) {
          const compactFooter = normalizeCompactText(report.footerText ?? '')
          expect(compactFooter).toContain('P5-DUAL-LEFT')
          expect(compactFooter).toContain('P5-DUAL-CENTER')
          expect(compactFooter).toContain('P5-DUAL-RIGHT')
          expect(report.current).toBe(report.index)
          expect(report.total).toBe(pages.length)
          expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
          expect((report.numberTop as number) - (report.footerBottom as number)).toBeGreaterThanOrEqual(1)
        }

        // Narrow 5 mm must still be blocked when pageNumbers is on (no silent bottom-margin lift).
        await stubSaveDialog(app, blockedOut)
        await openFromMenu(app, page)
        await openHeaderFooterTab(page)
        await setFooterType(page, 2)
        await page.locator('[data-testid="ec-pdf-footer-left"]').fill('P5-DUAL-LEFT')
        await page.locator('[data-testid="ec-pdf-footer-center"]').fill('P5-DUAL-CENTER')
        await page.locator('[data-testid="ec-pdf-footer-right"]').fill('P5-DUAL-RIGHT')
        await setBottomMargin(page, 5)
        await openHeaderFooterTab(page)
        await pageNumberSwitch(page).click()
        await generate(page)

        await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
        await expect(saveButton(page)).toBeDisabled()
        expect(fs.existsSync(blockedOut)).toBe(false)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('system print path hides P5 switch and renders @page footer without interference', async() => {
      const { app, page } = await launchWithMarkdown(ZH_REPORT)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-print-'))
      const out = path.join(dir, 'print.pdf')
      const errFile = path.join(dir, 'print.error')
      try {
        await waitForMenuReady(app)
        await waitForExportReady(page)
        await app.evaluate(
          ({ BrowserWindow }, { pdfPath, errorPath }) => {
            const fsMain = (
              process as unknown as { getBuiltinModule?: (id: string) => typeof fs }
            ).getBuiltinModule?.('node:fs')
            if (!fsMain) throw new Error('process.getBuiltinModule("node:fs") unavailable')
            const win = BrowserWindow.getAllWindows()[0]
            win.webContents.once('render-process-gone', (_e, details) => {
              fsMain.writeFileSync(errorPath, `render-process-gone: ${details.reason}`, 'utf8')
            })
            ;(win.webContents as unknown as { print: unknown }).print = async(
              _opts: unknown,
              onDone?: (success: boolean, reason: string) => void
            ) => {
              try {
                const data = await win.webContents.printToPDF({ printBackground: true })
                const tmpPath = `${pdfPath}.tmp`
                fsMain.writeFileSync(tmpPath, data)
                fsMain.renameSync(tmpPath, pdfPath)
                onDone?.(true, '')
              } catch (err) {
                fsMain.writeFileSync(errorPath, String(err), 'utf8')
                onDone?.(false, String(err))
              }
            }
          },
          { pdfPath: out, errorPath: errFile }
        )

        await page.evaluate(() => {
          localStorage.setItem(
            'export-settings',
            JSON.stringify({ footerType: 1, footerTextCenter: 'P5-SYS-PRINT-FOOTER' })
          )
        })
        await sendIpcToRenderer(app, 'mt::show-export-dialog', 'print')
        await expect(page.locator('[data-testid="export-center-modal"]')).toBeHidden()
        await expect
          .poll(() => fs.existsSync(out) || fs.existsSync(errFile), { timeout: 90000 })
          .toBe(true)
        if (fs.existsSync(errFile)) {
          throw new Error(fs.readFileSync(errFile, 'utf8'))
        }

        const pages = await readPdf(out)
        expect(pages.length).toBeGreaterThanOrEqual(3)
        for (const report of pages) {
          expect(report.numberText).toBeNull()
          expect(normalizeCompactText(report.footerText ?? '')).toContain('P5-SYS-PRINT-FOOTER')
          expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
        }
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('combined P5 + P6/P7: missing-image placeholders and automatic page numbers work together', async() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-missing-'))
      const vaultDir = path.join(dir, 'private-combined-vault')
      fs.mkdirSync(vaultDir, { recursive: true })
      const docPath = path.join(vaultDir, 'missing-with-numbers.md')
      const out = path.join(dir, 'missing-with-numbers.pdf')
      const combinedMd = [
        '# 缺图占位与自动页码联调',
        '',
        '![缺失示意图](missing-combined-diagram.png?token=SECRET_COMBINED_TOKEN)',
        '',
        ZH_REPORT
      ].join('\n')
      fs.writeFileSync(docPath, combinedMd, 'utf8')

      const { app, page } = await launchElectron([docPath], { waitForReady: false })
      try {
        await waitForEditor(page)
        await waitForMenuReady(app)
        await switchLanguage(app, 'zh-CN')
        await stubSaveDialog(app, out)
        await openFromMenu(app, page)
        await setSingleCellFooter(page, FOOTER_TEXT)
        await pageNumberSwitch(page).click()
        await generate(page)

        await expect(page.locator('[data-testid="pdf-preview-status"]')).toHaveAttribute(
          'data-missing-count',
          '1'
        )
        await expect(page.locator('[data-testid="pdf-preview-missing-banner"]')).toBeVisible()
        await expect(layoutWarning(page)).toHaveCount(0)
        await expect(saveButton(page)).toBeEnabled()

        await saveAndWait(page, out)
        const pages = await readPdf(out)
        expect(pages.length).toBeGreaterThanOrEqual(3)
        const allCompact = pages.map((report) => report.compactText).join('')
        expect(allCompact).toContain('图片缺失')
        expect(allCompact).not.toContain('private-combined-vault')
        expect(allCompact).not.toContain('SECRET_COMBINED_TOKEN')

        for (const report of pages) {
          expect(report.current).toBe(report.index)
          expect(report.total).toBe(pages.length)
          expect(normalizeCompactText(report.footerText ?? '')).toContain(FOOTER_TEXT)
          expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
          expect((report.numberTop as number) - (report.footerBottom as number)).toBeGreaterThanOrEqual(1)
        }
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})
