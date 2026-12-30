import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  launchElectron,
  sendIpcToRenderer,
  waitForEditor,
  waitForMenuReady
} from './helpers'

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const ADJACENT_MD = [
  'Paragraph',
  '| A | B |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  'Intro',
  '<img src="a.png" width="200">',
  '',
  'Unsafe',
  '<img src="a.png" onerror="alert(1)">',
  ''
].join('\n')

const stubSaveDialog = async(
  app: ElectronApplication,
  result: { canceled: boolean; filePath: string }
): Promise<void> => {
  await app.evaluate(async({ dialog }, res) => {
    const g = global as unknown as {
      __mt_orig_showSaveDialog__?: typeof dialog.showSaveDialog
    }
    if (!g.__mt_orig_showSaveDialog__) {
      g.__mt_orig_showSaveDialog__ = dialog.showSaveDialog.bind(dialog)
    }
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => res
  }, result)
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

const openExportCenter = async(app: ElectronApplication, page: Page, initial: 'styledHtml' | 'longPng'): Promise<void> => {
  await sendIpcToRenderer(app, 'mt::show-export-dialog', initial)
  await expect(page.locator('[data-testid="export-center-modal"]')).toBeVisible({ timeout: 15_000 })
}

test.describe('plan-b export consistency & export center (#1, #5)', () => {
  test('renders HTML & PNG panes synchronously, clears progress toast on cancel, writes real .html/.png with adjacent table & safe <img>', async() => {
    test.setTimeout(90_000)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-plan-b-e2e-'))
    const docPath = path.join(tmpDir, 'adjacent.md')
    fs.writeFileSync(docPath, ADJACENT_MD, 'utf8')
    fs.writeFileSync(path.join(tmpDir, 'a.png'), TINY_PNG_BYTES)
    const htmlOut = path.join(tmpDir, 'adjacent.html')
    const pngOut = path.join(tmpDir, 'adjacent.png')
    const { app, page } = await launchElectron([docPath])

    try {
      await waitForEditor(page)
      await waitForMenuReady(app)

      // 1. Open Export Center directly on HTML pane -> controls visible & primary enabled
      await openExportCenter(app, page, 'styledHtml')
      await expect(page.locator('[data-testid="ec-html-title-input"]')).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('[data-testid="html-export-self-contained-checkbox"]')).toBeVisible()
      await expect(page.locator('[data-testid="export-center-primary"]')).toBeEnabled()

      // Cancel HTML export -> progress toast must be dismissed
      await stubSaveDialog(app, { canceled: true, filePath: '' })
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect(page.locator('[data-testid="export-center-modal"]')).toBeHidden({ timeout: 10_000 })
      await expect(page.locator('[data-testid="export-bg-progress-toast"]')).toHaveCount(0, { timeout: 10_000 })
      await restoreSaveDialog(app)

      // Confirm HTML export -> real .html written, contains <table> + safe <img>, escapes unsafe onerror, shows success toast
      await openExportCenter(app, page, 'styledHtml')
      await stubSaveDialog(app, { canceled: false, filePath: htmlOut })
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect(page.locator('[data-testid="export-bg-success-toast"]')).toBeVisible({ timeout: 15_000 })
      await expect.poll(() => fs.existsSync(htmlOut), { timeout: 10_000 }).toBe(true)
      const htmlContent = fs.readFileSync(htmlOut, 'utf8')
      expect(htmlContent).toContain('<p>Paragraph</p>')
      expect(htmlContent).toMatch(/<table>[\s\S]*<th>A<\/th>[\s\S]*<td>1<\/td>[\s\S]*<\/table>/)
      expect(htmlContent).toMatch(/<img\s+[^>]*src="data:image\/png;base64,[^"]+"[^>]*width="200"/)
      expect(htmlContent).not.toMatch(/<img[^>]*onerror=/i)
      expect(htmlContent).toContain('&lt;img src=&quot;a.png&quot; onerror=&quot;alert(1)&quot;&gt;')
      await restoreSaveDialog(app)

      // 2. Open Export Center directly on PNG pane -> controls visible & primary enabled
      await openExportCenter(app, page, 'longPng')
      await expect(page.locator('[data-testid="long-png-width-860"]')).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('[data-testid="long-png-estimate-box"]')).toBeVisible()
      await expect(page.locator('[data-testid="export-center-primary"]')).toBeEnabled()

      // Cancel PNG export -> progress toast must be dismissed
      await stubSaveDialog(app, { canceled: true, filePath: '' })
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect(page.locator('[data-testid="export-center-modal"]')).toBeHidden({ timeout: 10_000 })
      await expect(page.locator('[data-testid="export-bg-progress-toast"]')).toHaveCount(0, { timeout: 10_000 })
      await restoreSaveDialog(app)

      // Confirm PNG export -> real PNG file with magic bytes & success toast
      await openExportCenter(app, page, 'longPng')
      await stubSaveDialog(app, { canceled: false, filePath: pngOut })
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect(page.locator('[data-testid="export-bg-success-toast"]')).toBeVisible({ timeout: 30_000 })
      await expect.poll(() => fs.existsSync(pngOut), { timeout: 10_000 }).toBe(true)
      const pngBytes = fs.readFileSync(pngOut)
      expect(pngBytes.byteLength).toBeGreaterThan(100)
      expect(pngBytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      await restoreSaveDialog(app)
    } finally {
      await app.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
