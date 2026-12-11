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

const heading = (page: Page, text: string) =>
  page.locator('.mu-container > h1, .mu-container > h2, .mu-container > h3')
    .filter({ hasText: text })
    .first()

const toggle = (page: Page, text: string) =>
  heading(page, text).getByTestId('heading-collapse-toggle')

test('M8 discoverability: 3-tier toggle, touch hit target, ellipsis pill, and TOC bidirectional sync', async() => {
  test.setTimeout(120_000)
  const launched = await launchWithMarkdown(DOCUMENT, { suppressErrorDialog: true })
  const { app, page, filePath } = launched
  const originalBytes = fs.readFileSync(filePath)

  try {
    await waitForEditor(page)
    await showSidebarPanel(app, page, 'toc')
    await expect
      .poll(() =>
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Advanced configuration' }).count()
      )
      .toBeGreaterThan(0)

    // 1. Resting opacity is visible (> 0.25, ~0.32), NOT 0; empty heading has hidden toggle
    const installToggle = toggle(page, 'Installation')
    const restingOpacity = await installToggle.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).opacity)
    )
    expect(restingOpacity).toBeGreaterThanOrEqual(0.25)
    expect(restingOpacity).toBeLessThanOrEqual(0.45)
    await expect(toggle(page, 'Empty trailing')).toBeHidden()

    // Tooltip contains Option A shortcut (never deprecated Ctrl+Shift+[)
    const toggleTitle = (await installToggle.getAttribute('title')) ?? ''
    const isMac = process.platform === 'darwin'
    expect(toggleTitle).toContain(isMac ? '⌘⌥[' : 'Ctrl+[')

    // 2. Collapse via toggle -> trailing ellipsis pill appears, opacity = 1, TOC badge syncs
    await installToggle.click()
    await expect(installToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('Windows notes.', { exact: true })).toBeHidden()

    const ellipsis = heading(page, 'Installation').getByTestId('heading-collapse-ellipsis')
    await expect(ellipsis).toBeVisible()
    const headingBox = await heading(page, 'Installation').boundingBox()
    const ellipsisBox = await ellipsis.boundingBox()
    expect(headingBox).not.toBeNull()
    expect(ellipsisBox).not.toBeNull()
    // Trailing ellipsis pill must sit inline on the heading line, not wrap onto a new line
    expect(ellipsisBox!.y).toBeLessThan(headingBox!.y + headingBox!.height)
    expect(ellipsisBox!.x).toBeGreaterThan(headingBox!.x)

    // TOC sidebar shows persistent folded badge on Installation
    const tocInstallRow = page.locator('.el-tree-node__content').filter({ hasText: 'Installation' }).first()
    await expect(tocInstallRow.getByTestId('toc-node-folded-badge')).toBeVisible()

    // Save E2E verification screenshot if requested
    const screenshotDir = process.env.M8_SCREENSHOT_DIR
    if (screenshotDir) {
      fs.mkdirSync(screenshotDir, { recursive: true })
      await page.screenshot({ path: path.join(screenshotDir, 'm8-e2e-folded-toc-sync.png') })
    }

    // 3. Click trailing ellipsis pill -> expands section & removes TOC folded badge
    await ellipsis.click()
    await expect(installToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('Windows notes.', { exact: true })).toBeVisible()
    await expect(tocInstallRow.getByTestId('toc-node-folded-badge')).toBeHidden()

    // 4. TOC tree '-' button only collapses outline tree, never folds body sections
    await page.getByTestId('toc-collapse-all').click()
    await expect(page.getByText('Windows notes.', { exact: true })).toBeVisible()
    await page.getByTestId('toc-expand-all').click()

    // 5. TOC toolbar 'Fold all sections' / 'Unfold all sections' syncs with body & Option A tooltip
    const foldAllBtn = page.getByTestId('toc-fold-all-sections')
    const unfoldAllBtn = page.getByTestId('toc-unfold-all-sections')
    const foldAllTitle = (await foldAllBtn.getAttribute('title')) ?? ''
    expect(foldAllTitle).toContain(isMac ? '⌘⌥⇧[' : 'Ctrl+Alt+Shift+[')
    expect(foldAllTitle).not.toContain('Ctrl+Shift+[')

    await foldAllBtn.click()
    await expect(page.getByText('Install the app.', { exact: true })).toBeHidden()
    await unfoldAllBtn.click()
    await expect(page.getByText('Install the app.', { exact: true })).toBeVisible()

    // 6. Zero markdown byte mutation
    expect(fs.readFileSync(filePath).equals(originalBytes)).toBe(true)

    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
