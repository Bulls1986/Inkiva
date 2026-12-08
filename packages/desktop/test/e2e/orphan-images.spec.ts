import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  clickMenuById,
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  waitForMenuReady,
  waitForWorkspaceReady
} from './helpers'

// Valid 1x1 transparent PNG
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

const makeTempDir = (prefix: string): string =>
  fs.mkdtempSync(path.join(os.tmpdir(), prefix))

const writeBinaryPng = (filePath: string): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, Buffer.from(VALID_PNG_BASE64, 'base64'))
}

test.describe('M5a: Orphan Images Scan, Cleanup & Trash E2E', () => {
  test('folder mode: scans across disk docs, protects referenced images, shows broken placeholder, and moves selected to recycle bin', async() => {
    const workspace = makeTempDir('inkiva-m5a-folder-')
    const xdgDataHome = makeTempDir('inkiva-m5a-xdg-')
    const assetsDir = path.join(workspace, 'assets')

    const usedPng = path.join(assetsDir, 'used.png')
    const htmlUsedPng = path.join(assetsDir, 'html-used.png')
    const refUsedPng = path.join(assetsDir, 'ref-used.png')
    const unusedPng = path.join(assetsDir, 'unused.png')
    const corruptPng = path.join(assetsDir, 'corrupt.png')
    const codeTrapPng = path.join(assetsDir, 'code-trap.png')

    writeBinaryPng(usedPng)
    writeBinaryPng(htmlUsedPng)
    writeBinaryPng(refUsedPng)
    writeBinaryPng(unusedPng)
    writeBinaryPng(codeTrapPng)
    // Corrupt bytes so Chromium triggers <img> @error and renders the broken placeholder badge
    fs.writeFileSync(corruptPng, 'not-a-valid-png-image')

    fs.writeFileSync(
      path.join(workspace, 'README.md'),
      [
        '# Workspace Root',
        '',
        '![Used](assets/used.png)',
        '',
        '```markdown',
        '![Ignored inside code fence](assets/code-trap.png)',
        '```',
        ''
      ].join('\n'),
      'utf8'
    )

    fs.writeFileSync(
      path.join(workspace, 'notes.md'),
      [
        '# Notes',
        '',
        '<img src="./assets/html-used.png" alt="html" />',
        '',
        '![Reference][ref-img]',
        '',
        '[ref-img]: assets/ref-used.png',
        ''
      ].join('\n'),
      'utf8'
    )

    const { app, page } = await launchElectron([workspace], {
      env: { XDG_DATA_HOME: xdgDataHome }
    })

    try {
      await waitForWorkspaceReady(page)
      await waitForMenuReady(app)
      await clickMenuById(app, 'cleanUnusedImagesMenuItem')

      const dialog = page.locator('[data-testid="orphan-images-dialog"]')
      await expect(dialog).toBeVisible({ timeout: 8000 })
      await expect(page.locator('[data-testid="orphan-images-single-file-warning"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="orphan-images-scope-badge"]')).toBeVisible()

      const rows = page.locator('[data-testid="orphan-images-row"]')
      await expect(rows).toHaveCount(3, { timeout: 8000 })

      // Folder mode must default all orphan checkboxes to checked
      const checkboxes = page.locator('[data-testid="orphan-images-item-checkbox"]')
      for (let i = 0; i < 3; i++) {
        await expect(checkboxes.nth(i)).toBeChecked()
      }

      // Referenced images appear only under the collapsible skipped section
      const skippedDetails = page.locator('[data-testid="orphan-images-skipped-details"]')
      await expect(skippedDetails).toBeVisible()
      await skippedDetails.locator('summary').click()
      await expect(page.locator('[data-testid="orphan-images-skipped-item"]')).toHaveCount(3)

      // Corrupt image renders broken placeholder badge via real browser @error
      await expect(page.locator('[data-testid="orphan-images-broken-badge"]')).toHaveCount(1, {
        timeout: 8000
      })

      // Uncheck code-trap.png so only unused.png & corrupt.png are moved to Trash
      const codeTrapRow = rows.filter({ hasText: 'code-trap.png' })
      await codeTrapRow.locator('[data-testid="orphan-images-item-checkbox"]').uncheck()

      const trashBtn = page.locator('[data-testid="orphan-images-trash-btn"]')
      await expect(trashBtn).toBeEnabled()
      await trashBtn.click()

      const resultBanner = page.locator('[data-testid="orphan-images-trash-result"]')
      await expect(resultBanner).toBeVisible({ timeout: 10000 })

      expect(fs.existsSync(unusedPng)).toBe(false)
      expect(fs.existsSync(corruptPng)).toBe(false)
      expect(fs.existsSync(codeTrapPng)).toBe(true)
      expect(fs.existsSync(usedPng)).toBe(true)
      expect(fs.existsSync(htmlUsedPng)).toBe(true)
      expect(fs.existsSync(refUsedPng)).toBe(true)

      await expect(rows).toHaveCount(1)
    } finally {
      await app.close()
      fs.rmSync(workspace, { recursive: true, force: true })
      fs.rmSync(xdgDataHome, { recursive: true, force: true })
    }
  })

  test('folder mode: empty state shows Got it button and closes cleanly; command palette opens dialog', async() => {
    const workspace = makeTempDir('inkiva-m5a-empty-')
    const assetsDir = path.join(workspace, 'assets')
    writeBinaryPng(path.join(assetsDir, 'referenced.png'))
    fs.writeFileSync(
      path.join(workspace, 'doc.md'),
      '# All Clean\n\n![Referenced](assets/referenced.png)\n',
      'utf8'
    )

    const { app, page } = await launchElectron([workspace])
    try {
      await waitForWorkspaceReady(page)
      await waitForMenuReady(app)

      await sendIpcToRenderer(app, 'mt::show-command-palette')
      const searchInput = page.locator('input.search').first()
      await expect(searchInput).toBeVisible({ timeout: 5000 })
      await searchInput.fill('file.clean-unused-images')
      await expect(page.locator('#command-palette-option-file-clean-unused-images')).toBeVisible({
        timeout: 5000
      })
      await searchInput.press('Enter')

      const emptyState = page.locator('[data-testid="orphan-images-empty"]')
      await expect(emptyState).toBeVisible({ timeout: 8000 })

      const gotIt = page.locator('[data-testid="orphan-images-got-it"]')
      await expect(gotIt).toBeVisible()
      await gotIt.click()
      await expect(page.locator('[data-testid="orphan-images-dialog"]')).toHaveCount(0)
    } finally {
      await app.close()
      fs.rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('single-file mode: shows yellow warning banner and defaults orphan checkboxes to unchecked', async() => {
    const launched = await launchWithMarkdown('# Single File\n\n![Used](assets/used.png)\n')
    const { app, page, filePath } = launched
    const docDir = path.dirname(filePath)
    const assetsDir = path.join(docDir, 'assets')

    try {
      writeBinaryPng(path.join(assetsDir, 'used.png'))
      writeBinaryPng(path.join(assetsDir, 'maybe-shared.png'))

      await clickMenuById(app, 'cleanUnusedImagesMenuItem')

      await expect(page.locator('[data-testid="orphan-images-dialog"]')).toBeVisible({
        timeout: 8000
      })
      await expect(page.locator('[data-testid="orphan-images-single-file-warning"]')).toBeVisible()

      const rows = page.locator('[data-testid="orphan-images-row"]')
      await expect(rows).toHaveCount(1, { timeout: 8000 })
      await expect(rows.first()).toContainText('maybe-shared.png')

      const checkbox = page.locator('[data-testid="orphan-images-item-checkbox"]').first()
      await expect(checkbox).not.toBeChecked()
      await expect(page.locator('[data-testid="orphan-images-trash-btn"]')).toBeDisabled()
    } finally {
      await app.close()
      fs.rmSync(docDir, { recursive: true, force: true })
    }
  })
})
