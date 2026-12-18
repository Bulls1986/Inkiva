import { expect, test } from '@playwright/test'
import { launchWithMarkdown, sendIpcToRenderer, waitForMenuReady } from './helpers'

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
      const dialog = page.locator('.print-settings-dialog .el-dialog')
      await expect(dialog).toBeVisible({ timeout: 10000 })

      const tabs = await page.locator('.print-settings-dialog [role="tab"]').all()
      expect(tabs.length).toBe(5)
      await expect(page.locator('[data-testid="pdf-avoid-split-toggle"]')).toBeVisible()
      await expect(page.locator('[data-testid="pdf-preview-quick-export"]')).toBeHidden()

      await page.locator('[data-testid="pdf-preview-cancel"]').click()
      await expect(dialog).toBeHidden()

      await page.evaluate(() => {
        localStorage.setItem('export-pdf-history', '1')
      })
      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      await expect(page.locator('[data-testid="pdf-preview-quick-export"]')).toBeVisible()

      await page.locator('[data-testid="pdf-preview-cancel"]').click()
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
      const dialog = page.locator('.print-settings-dialog .el-dialog')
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

      const dialog = page.locator('.import-dialog .el-dialog')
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
