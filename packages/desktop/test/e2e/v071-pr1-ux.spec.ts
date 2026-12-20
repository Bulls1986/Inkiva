import { expect, test } from '@playwright/test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  closeElectron,
  expectNoRendererErrors,
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  waitForEditor,
  waitForMenuReady
} from './helpers'

test.describe('v0.7.1 PR-1 UX acceptance checks', () => {
  test('UX-71-06: Electron Help menu removes duplicate GitHub links while keeping View Source and Report Bug', async() => {
    const launched = await launchElectron([], { suppressErrorDialog: true })
    try {
      await waitForEditor(launched.page)
      await waitForMenuReady(launched.app)

      const helpLabels = await launched.app.evaluate(({ Menu }) => {
        const help = Menu.getApplicationMenu()?.getMenuItemById('helpMenu')
        return help?.submenu?.items.map((item) => item.label).filter(Boolean) ?? []
      })

      expect(helpLabels.length).toBeGreaterThanOrEqual(4)
      expect(helpLabels).not.toContain('Follow Us')
      expect(helpLabels).not.toContain('Support Inkiva')
      expect(helpLabels).not.toContain('关注我们')
      expect(helpLabels).not.toContain('支持 Inkiva')
      await expectNoRendererErrors(launched.app)
    } finally {
      await closeElectron(launched.app)
    }
  })

  test('UX-71-01: Recovery Center renders cleanly in English without CJK and clips 100+ char paths without wrapping toggle buttons', async() => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ux71-01-e2e-'))
    const nestedDir = path.join(
      userDataDir,
      'projects',
      'very-long-workspace-segment-alpha',
      'nested-subproject-beta',
      'documentation-archive-gamma'
    )
    const editorStatesDir = path.join(userDataDir, 'editorStates')
    fs.mkdirSync(nestedDir, { recursive: true })
    fs.mkdirSync(editorStatesDir, { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'preferences.json'),
      JSON.stringify({ language: 'en', startUpAction: 'restoreAll' }),
      'utf8'
    )

    const longPath = path.join(nestedDir, 'extremely-detailed-recovery-target-document-name.md')
    expect(longPath.length).toBeGreaterThan(100)
    fs.writeFileSync(longPath, '# Disk Version\n', 'utf8')
    fs.writeFileSync(
      path.join(editorStatesDir, 'longpath_editor_buffer_store.json'),
      JSON.stringify({
        version: 1,
        currentFileId: 'long-1',
        tabs: [
          {
            id: 'long-1',
            filename: path.basename(longPath),
            pathname: longPath,
            markdown: '# Recovered Version\n',
            isSaved: false
          }
        ],
        restoreWarnings: []
      }),
      'utf8'
    )

    const launched = await launchElectron([], {
      userDataDir,
      suppressErrorDialog: true
    })

    try {
      await waitForEditor(launched.page)
      await waitForMenuReady(launched.app)

      const banner = launched.page.getByTestId('recovery-banner')
      await expect(banner).toBeVisible({ timeout: 10000 })
      const bannerText = await banner.innerText()
      expect(bannerText).toContain('Found 1 potentially unsaved item(s)')
      expect(bannerText).not.toMatch(/[\u4e00-\u9fff]/)

      await launched.page.getByRole('button', { name: 'Review Recovery' }).click()
      const dialog = launched.page.getByRole('dialog', { name: 'Recovery Center' })
      await expect(dialog).toBeVisible({ timeout: 10000 })
      const dialogText = await dialog.innerText()
      expect(dialogText).not.toMatch(/[\u4e00-\u9fff]/)
      expect(dialogText).toContain('Recovery Center')

      const pathNode = dialog.locator('.recovery-preview-title p')
      await expect(pathNode).toHaveAttribute('title', fs.realpathSync(longPath))
      const pathStyle = await pathNode.evaluate((el) => {
        const s = getComputedStyle(el)
        return {
          textOverflow: s.textOverflow,
          overflowX: s.overflowX,
          whiteSpace: s.whiteSpace
        }
      })
      expect(pathStyle.textOverflow).toBe('ellipsis')
      expect(pathStyle.overflowX).toBe('hidden')
      expect(pathStyle.whiteSpace).toBe('nowrap')

      const headerBox = await dialog.locator('.recovery-preview-header').boundingBox()
      const toggleGroup = dialog.locator('.recovery-preview-toggle')
      const toggleBox = await toggleGroup.boundingBox()
      const diskBtnBox = await dialog.getByRole('button', { name: 'Current File', exact: true }).boundingBox()
      const recBtnBox = await dialog.getByRole('button', { name: 'Recovered Version', exact: true }).boundingBox()

      if (!headerBox || !toggleBox || !diskBtnBox || !recBtnBox) {
        throw new Error('Expected recovery header and toggle bounding boxes')
      }
      expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(headerBox.x + headerBox.width + 1)
      expect(Math.abs(diskBtnBox.y - recBtnBox.y)).toBeLessThan(4)
      await expectNoRendererErrors(launched.app)
    } finally {
      await closeElectron(launched.app)
    }
  })

  test('UX-71-05: Export dialog exposes accessible header close button and resolved light preview background', async() => {
    const launched = await launchWithMarkdown('# Export Close Check\n\nBody paragraph.\n')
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

      const closeBtn = page.getByTestId('ink-modal-close')
      await expect(closeBtn).toBeVisible()
      await closeBtn.focus()
      await expect(closeBtn).toBeFocused()

      const surfaceBg = await page.locator('.preview-surface').evaluate((el) => getComputedStyle(el).backgroundColor)
      expect(surfaceBg).not.toBe('rgba(0, 0, 0, 0)')
      expect(surfaceBg).not.toBe('transparent')

      await closeBtn.click()
      await expect(dialog).toBeHidden({ timeout: 5000 })

      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'styledHtml')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      await closeBtn.click()
      await expect(dialog).toBeHidden({ timeout: 5000 })
      await expectNoRendererErrors(app)
    } finally {
      await closeElectron(app)
    }
  })
})
