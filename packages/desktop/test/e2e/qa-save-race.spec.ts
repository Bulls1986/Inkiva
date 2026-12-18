import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  getMarkdownContent,
  launchWithMarkdown,
  sendIpcToRenderer,
  setSourceMarkdown,
  waitForMenuReady
} from './helpers'

// Formal regression for the PDF save race (v070-save-race). Every case drives the
// production chain: renderer session -> mt::pdf-preview-* IPC -> PdfPreviewService
// -> real fs write. Only dialog.showSaveDialog is stubbed, and it is gated so the
// test can act while the "native" dialog is open.
//
// The probes that established these cases (qa-save-race-adjudicate,
// qa-save-race-boundary) were folded in here.

const MARK = 'MODEL_EDIT_WHILE_DIALOG_OPEN'

const gate = async(app: ElectronApplication, target: string | null) => {
  await app.evaluate(async({ dialog }, p) => {
    ;(globalThis as unknown as { __gate?: unknown }).__gate = { path: p }
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => {
      await new Promise<void>((resolve) => {
        const g = (globalThis as unknown as { __gate: { release?: () => void, path?: string | null } }).__gate
        g.release = resolve
      })
      const g = (globalThis as unknown as { __gate: { path?: string | null } }).__gate
      return { canceled: !g.path, filePath: g.path ?? '' }
    }
  }, target)
}

const waitOpen = (app: ElectronApplication) =>
  expect.poll(
    () => app.evaluate(async() => !!(globalThis as unknown as { __gate?: { release?: () => void } }).__gate?.release),
    { timeout: 20000 }
  ).toBe(true)

const release = (app: ElectronApplication) =>
  app.evaluate(async() => { (globalThis as unknown as { __gate?: { release?: () => void } }).__gate?.release?.() })

const status = (page: Page) =>
  page.locator('[data-testid="pdf-preview-status"]').getAttribute('data-status').catch(() => null)

const settle = async(page: Page) => {
  await expect.poll(() => status(page), { timeout: 25000 }).not.toBe('saving')
  return status(page)
}

const openAndGenerate = async(app: ElectronApplication, page: Page) => {
  await expect.poll(
    () => page.evaluate(() => !!(globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean }).__inkiva_pdf_preview_ready__),
    { timeout: 30000 }
  ).toBe(true)
  await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
  await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().click()
  await expect.poll(() => status(page), { timeout: 60000 }).toBe('ready')
}

const regenerate = async(page: Page) => {
  await page.locator('[data-testid="pdf-preview-regenerate"], [data-testid="pdf-preview-generate"]').first()
    .click({ timeout: 10000 })
  await expect.poll(() => status(page), { timeout: 60000 }).toBe('ready')
}

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

test.describe.configure({ timeout: 240000 })

test.describe('PDF save race', () => {
  test('T1a a model-level document change during the dialog blocks the write', async() => {
    const launched = await launchWithMarkdown('# race\n\nfirst line\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-a.pdf')
    try {
      await waitForMenuReady(app)
      const before = await getMarkdownContent(page, app)
      await openAndGenerate(app, page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)

      // Change the document through the editor's own source/model path, then read
      // it back: the assertion must prove the model moved, not just the DOM.
      await setSourceMarkdown(page, app, '# race\n\n' + MARK + ' second line\n')
      const after = await getMarkdownContent(page, app)
      console.log('T1a-MODEL ' + JSON.stringify({ changed: after !== before, hasMark: after.includes(MARK) }))
      expect(after).not.toBe(before)
      expect(after).toContain(MARK)

      await release(app)
      const st = await settle(page)
      const wrote = fs.existsSync(out)
      console.log('T1a ' + JSON.stringify({ status: st, wrote, bytes: wrote ? fs.statSync(out).size : 0 }))
      expect(wrote, 'T1a must not write after a model-level document change').toBe(false)
      expect(st).toBe('stale')
    } finally {
      await app.close(); fs.rmSync(out, { force: true })
    }
  })

  test('T1b an export setting change during the dialog blocks the write', async() => {
    const launched = await launchWithMarkdown('# race\n\nsetting line\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-b.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)

      // UI-05 hides the export dialog while the native save dialog is open, so
      // the UI settings path is positively sealed during the gate. Verify the
      // UI unreachability contract, then exercise the real settings-invalidation
      // guard (`pdfPreviewSession.invalidate('settings')`) while the gate holds.
      await expect(page.locator('.print-settings-dialog')).toHaveClass(/is-native-save-hidden/)
      await expect(page.locator('.print-settings-dialog .el-dialog')).toBeHidden()
      await expect(page.getByRole('tab', { name: /页面|Page/i })).toBeHidden()
      await expect(page.locator('.el-tab-pane input[type="number"]').first()).toBeHidden()

      await page.evaluate(() => {
        ;(globalThis as unknown as {
          __inkiva_pdf_preview_invalidate_settings__?: () => void
        }).__inkiva_pdf_preview_invalidate_settings__?.()
      })

      await release(app)
      const st = await settle(page)
      const wrote = fs.existsSync(out)
      console.log('T1b ' + JSON.stringify({ status: st, wrote }))
      expect(wrote, 'T1b must not write after a settings change').toBe(false)
      expect(st).toBe('stale')
    } finally {
      await app.close(); fs.rmSync(out, { force: true })
    }
  })

  test('B1 a referenced image changed during the dialog blocks the write', async() => {
    const launched = await launchWithMarkdown('# b1\n\n![photo](photo.png)\n\ntail\n')
    const { app, page } = launched
    const dir = path.dirname(launched.filePath)
    const img = path.join(dir, 'photo.png')
    fs.writeFileSync(img, PNG_1PX)
    const out = path.join(dir, 'race-b1.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)
      const alt = Buffer.from(PNG_1PX)
      alt[alt.length - 8] ^= 0xff
      fs.writeFileSync(img, alt)
      await page.waitForTimeout(500)
      await release(app)
      const st = await settle(page)
      const wrote = fs.existsSync(out)
      console.log('B1 ' + JSON.stringify({ status: st, wrote }))
      expect(wrote, 'B1 must not write after the referenced image changed').toBe(false)
    } finally {
      await app.close(); fs.rmSync(out, { force: true }); fs.rmSync(img, { force: true })
    }
  })

  test('B4a closing the owning window during the dialog writes nothing', async() => {
    const launched = await launchWithMarkdown('# b4a\n\ncontent\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-b4a.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)
      await app.evaluate(async({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.isVisible()) ?? BrowserWindow.getAllWindows()[0]
        win?.close()
      })
      // The page is gone once the window closed, so wait without it: the whole
      // point of B4a is that the closed window can no longer cause a write.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await release(app).catch(() => undefined)
      await new Promise((resolve) => setTimeout(resolve, 2500))
      const wrote = fs.existsSync(out)
      console.log('B4a ' + JSON.stringify({ wrote, bytes: wrote ? fs.statSync(out).size : 0 }))
      expect(wrote, 'B4a must not write after the owning window closed').toBe(false)
    } finally {
      await app.close().catch(() => undefined); fs.rmSync(out, { force: true })
    }
  })

  test('B5 a successful save writes once and reports one export success', async() => {
    const launched = await launchWithMarkdown('# b5\n\ncontent\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-b5.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await page.evaluate(() => {
        const w = window as unknown as {
          electron?: { ipcRenderer?: { on(c: string, f: (...a: unknown[]) => void): void } }
          __qa_success__: number
        }
        w.__qa_success__ = 0
        w.electron?.ipcRenderer?.on('mt::export-success', () => { w.__qa_success__ += 1 })
      })
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)
      await release(app)
      await expect.poll(() => fs.existsSync(out), { timeout: 30000 }).toBe(true)
      await page.locator('[data-testid="pdf-preview-save"]').click({ timeout: 3000 }).catch(() => undefined)
      await page.waitForTimeout(2000)
      const successes = await page.evaluate(() => (window as unknown as { __qa_success__: number }).__qa_success__)
      const bytes = fs.statSync(out).size
      console.log('B5 ' + JSON.stringify({ bytes, successes }))
      expect(bytes).toBeGreaterThan(1000)
      expect(successes, 'B5: mt::export-success must fire exactly once per write').toBe(1)
    } finally {
      await app.close(); fs.rmSync(out, { force: true })
    }
  })

  test('B6 stale recovery: regenerate in the same dialog session, then save', async() => {
    const launched = await launchWithMarkdown('# b6\n\nfirst\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-b6.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)
      await setSourceMarkdown(page, app, '# b6\n\n' + MARK + '\n')
      await release(app)
      const staleStatus = await settle(page)
      console.log('B6-stale ' + JSON.stringify({ status: staleStatus }))
      expect(staleStatus).toBe('stale')

      await regenerate(page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click({ timeout: 15000 })
      await waitOpen(app)
      await release(app)
      await expect.poll(() => fs.existsSync(out), { timeout: 30000 }).toBe(true)
      console.log('B6 ' + JSON.stringify({ recoveredWrite: fs.statSync(out).size }))
      expect(fs.statSync(out).size).toBeGreaterThan(1000)
    } finally {
      await app.close(); fs.rmSync(out, { force: true })
    }
  })

  test('T3 an unchanged document still saves', async() => {
    const launched = await launchWithMarkdown('# race\n\nplain\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-ok.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await gate(app, out)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)
      await release(app)
      await expect.poll(() => fs.existsSync(out), { timeout: 30000 }).toBe(true)
      const bytes = fs.statSync(out).size
      console.log('T3 ' + JSON.stringify({ wrote: true, bytes }))
      expect(bytes).toBeGreaterThan(1000)
    } finally {
      await app.close(); fs.rmSync(out, { force: true })
    }
  })

  test('T4 cancel writes nothing and keeps the preview', async() => {
    const launched = await launchWithMarkdown('# race\n\ncancel\n')
    const { app, page } = launched
    const out = path.join(path.dirname(launched.filePath), 'race-cancel.pdf')
    try {
      await waitForMenuReady(app)
      await openAndGenerate(app, page)
      await gate(app, null)
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await waitOpen(app)
      await release(app)
      await page.waitForTimeout(2000)
      const wrote = fs.existsSync(out)
      const st = await status(page)
      console.log('T4 ' + JSON.stringify({ status: st, wrote }))
      expect(wrote).toBe(false)
      expect(st).not.toBe('saved')
    } finally {
      await app.close(); fs.rmSync(out, { force: true })
    }
  })
})
