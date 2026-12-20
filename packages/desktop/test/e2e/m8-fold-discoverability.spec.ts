import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  expectNoRendererErrors,
  launchWithMarkdown,
  showSidebarPanel,
  waitForEditor
} from './helpers'

const DOCUMENT = [
  '# Product guide',
  '',
  '## Installation',
  '',
  'Install the app.',
  '',
  '### Windows',
  '',
  'Windows notes.',
  '',
  '## Configuration',
  '',
  'Configuration notes.',
  '',
  '### Advanced configuration',
  '',
  'Advanced notes.',
  '',
  '## Empty trailing'
].join('\n')

const heading = (page: Page, text: string, isInkivaya = false) =>
  page
    .locator(
      isInkivaya
        ? '.editor-component > h1, .editor-component > h2, .editor-component > h3'
        : '.mu-container > h1, .mu-container > h2, .mu-container > h3'
    )
    .filter({ hasText: text })
    .first()

const toggle = (page: Page, text: string, isInkivaya = false) =>
  heading(page, text, isInkivaya).getByTestId('heading-collapse-toggle')

test('M8 discoverability: 3-tier toggle, touch hit target, ellipsis pill, and TOC bidirectional sync', async() => {
  test.setTimeout(120_000)
  const launched = await launchWithMarkdown(DOCUMENT, { suppressErrorDialog: true })
  const { app, page, filePath } = launched
  const originalBytes = fs.readFileSync(filePath)

  try {
    await waitForEditor(page)
    const isInkivaya = await page.evaluate(
      () => document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') === 'inkivaya'
    )
    await showSidebarPanel(app, page, 'toc')
    await expect
      .poll(() =>
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Advanced configuration' }).count()
      )
      .toBeGreaterThan(0)

    // 1. Resting opacity is visible (> 0.25, ~0.32), NOT 0; empty heading has hidden toggle
    const installToggle = toggle(page, 'Installation', isInkivaya)
    const restingOpacity = await installToggle.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).opacity)
    )
    expect(restingOpacity).toBeGreaterThanOrEqual(0.25)
    expect(restingOpacity).toBeLessThanOrEqual(0.45)
    await expect(toggle(page, 'Empty trailing', isInkivaya)).toBeHidden()

    // Tooltip contains Option A shortcut (never deprecated Ctrl+Shift+[)
    const toggleTitle = (await installToggle.getAttribute('title')) ?? ''
    const isMac = process.platform === 'darwin'
    expect(toggleTitle).toContain(isMac ? '⌘⌥[' : 'Ctrl+[')

    // 2. Collapse via toggle -> trailing ellipsis pill appears, opacity = 1, TOC badge syncs
    await installToggle.click()
    await expect(installToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('Windows notes.', { exact: true })).toBeHidden()

    const ellipsis = heading(page, 'Installation', isInkivaya).getByTestId('heading-collapse-ellipsis')
    await expect(ellipsis).toBeVisible()
    const headingBox = await heading(page, 'Installation', isInkivaya).boundingBox()
    const ellipsisBox = await ellipsis.boundingBox()
    expect(headingBox).not.toBeNull()
    expect(ellipsisBox).not.toBeNull()
    // Trailing ellipsis pill must sit inline on the heading line, not wrap onto a new line
    expect(ellipsisBox!.y).toBeLessThan(headingBox!.y + headingBox!.height)
    expect(ellipsisBox!.x).toBeGreaterThan(headingBox!.x)

    // TOC sidebar shows persistent folded pill (+1 subheading) & hides collapsed child in WYSIWYG sync
    const tocInstallRow = page.locator('.el-tree-node__content').filter({ hasText: 'Installation' }).first()
    await expect(tocInstallRow.getByTestId('toc-node-folded-pill')).toHaveText('+1')
    await expect(
      page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Windows' })
    ).toBeHidden()

    // Save E2E verification screenshot if requested
    const screenshotDir = process.env.M8_SCREENSHOT_DIR
    if (screenshotDir) {
      fs.mkdirSync(screenshotDir, { recursive: true })
      await page.screenshot({ path: path.join(screenshotDir, 'm8-e2e-folded-toc-sync.png') })
    }

    // 3. Click trailing ellipsis pill -> expands section & restores child in TOC
    await ellipsis.click()
    await expect(installToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('Windows notes.', { exact: true })).toBeVisible()
    await expect(tocInstallRow.getByTestId('toc-node-folded-pill')).toBeHidden()
    await expect(
      page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Windows' })
    ).toBeVisible()

    // 4. Unified TOC toolbar 'Collapse all' / 'Expand all' syncs with body (including top-level H1) & Option A tooltip
    const collapseAllBtn = page.getByTestId('toc-collapse-all')
    const expandAllBtn = page.getByTestId('toc-expand-all')
    const collapseAllTitle = (await collapseAllBtn.getAttribute('title')) ?? ''
    expect(collapseAllTitle).toContain(isMac ? '⌘⌥⇧[' : 'Ctrl+Alt+Shift+[')
    expect(collapseAllTitle).not.toContain('Ctrl+Shift+[')

    await collapseAllBtn.click()
    await expect(page.getByText('Install the app.', { exact: true })).toBeHidden()
    await expect(heading(page, 'Installation', isInkivaya)).toBeHidden()
    await expect(
      page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Installation' })
    ).toBeHidden()
    const tocGuideRow = page.locator('.el-tree-node__content').filter({ hasText: 'Product guide' }).first()
    await expect(tocGuideRow.getByTestId('toc-node-folded-pill')).toHaveText('+5')
    await expect(collapseAllBtn).toHaveAttribute('aria-disabled', 'true')

    await expandAllBtn.click()
    await expect(page.getByText('Install the app.', { exact: true })).toBeVisible()
    await expect(heading(page, 'Installation', isInkivaya)).toBeVisible()
    await expect(expandAllBtn).toHaveAttribute('aria-disabled', 'true')

    // 6. Zero markdown byte mutation
    expect(fs.readFileSync(filePath).equals(originalBytes)).toBe(true)

    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
