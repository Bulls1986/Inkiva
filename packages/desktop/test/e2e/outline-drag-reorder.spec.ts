import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, sendIpcToRenderer, showSidebarPanel, waitForEditor } from './helpers'

const DOC = [
  '# Alpha',
  '',
  'Alpha body',
  '',
  '## Alpha Sub',
  '',
  'Alpha sub body',
  '',
  '# Beta',
  '',
  'Beta body'
].join('\n')

const getTocLabels = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.side-bar-toc .el-tree-node__label')).map(
      (el) => (el.textContent || '').trim()
    )
  )

const getEditorHeadingTexts = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.mu-container h1, .mu-container h2, .editor-component[data-inkiva-kernel="inkivaya"] h1, .editor-component[data-inkiva-kernel="inkivaya"] h2'
      )
    ).map((el) => {
      const clone = el.cloneNode(true) as HTMLElement
      clone.querySelectorAll('button, [aria-hidden="true"]').forEach((btn) => btn.remove())
      return (clone.textContent || '').replace(/^#+\s*/, '').trim()
    })
  )

test.describe('BL-003b Outline drag-and-drop section reorder', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(DOC)
    app = launched.app
    page = launched.page
    await waitForEditor(page)
    await showSidebarPanel(app, page, 'toc')
    await page.waitForSelector('.side-bar-toc .el-tree', { state: 'visible', timeout: 10000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.side-bar-toc .el-tree-node__content.is-draggable').length >= 3,
      null,
      { timeout: 10000 }
    )
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('reorders section atomically with mouse drag and supports single-step undo/redo', async() => {
    expect(await getTocLabels(page)).toEqual(['Alpha', 'Alpha Sub', 'Beta'])

    const alphaBox = await page
      .locator('.side-bar-toc .el-tree-node__content', { hasText: /^Alpha$/ })
      .first()
      .boundingBox()
    const betaBox = await page
      .locator('.side-bar-toc .el-tree-node__content', { hasText: /^Beta$/ })
      .first()
      .boundingBox()

    if (!alphaBox || !betaBox) {
      throw new Error('Expected Alpha and Beta outline rows to have bounding boxes')
    }

    // Drag Alpha onto the bottom half (after) of Beta
    await page.mouse.move(alphaBox.x + alphaBox.width / 2, alphaBox.y + alphaBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(betaBox.x + betaBox.width / 2, betaBox.y + betaBox.height * 0.8, {
      steps: 8
    })

    await expect(
      page.locator('.side-bar-toc .el-tree-node__content.is-drop-after', { hasText: /^Beta$/ })
    ).toBeVisible()

    await page.mouse.up()

    await expect.poll(() => getTocLabels(page)).toEqual(['Beta', 'Alpha', 'Alpha Sub'])
    await expect.poll(() => getEditorHeadingTexts(page)).toEqual(['Beta', 'Alpha', 'Alpha Sub'])

    // Run single-step Undo / Redo via renderer IPC
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
    await expect.poll(() => getTocLabels(page)).toEqual(['Alpha', 'Alpha Sub', 'Beta'])
    await expect.poll(() => getEditorHeadingTexts(page)).toEqual(['Alpha', 'Alpha Sub', 'Beta'])

    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'redo')
    await expect.poll(() => getTocLabels(page)).toEqual(['Beta', 'Alpha', 'Alpha Sub'])
  })

  test('blocks drop onto own descendant and cancels cleanly on Escape', async() => {
    const beforeLabels = await getTocLabels(page)
    const alphaBox = await page
      .locator('.side-bar-toc .el-tree-node__content', { hasText: /^Alpha$/ })
      .first()
      .boundingBox()
    const subBox = await page
      .locator('.side-bar-toc .el-tree-node__content', { hasText: /^Alpha Sub$/ })
      .first()
      .boundingBox()

    if (!alphaBox || !subBox) {
      throw new Error('Expected Alpha and Alpha Sub outline rows to have bounding boxes')
    }

    await page.mouse.move(alphaBox.x + alphaBox.width / 2, alphaBox.y + alphaBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(subBox.x + subBox.width / 2, subBox.y + subBox.height / 2, {
      steps: 6
    })

    await expect(page.locator('.side-bar-toc .el-tree-node__content.is-drop-invalid')).toBeVisible()
    await expect(page.locator('.side-bar-toc .el-tree-node__content.is-drop-before')).toHaveCount(0)
    await expect(page.locator('.side-bar-toc .el-tree-node__content.is-drop-after')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await getTocLabels(page)).toEqual(beforeLabels)
  })

  test('disables drag handles while outline search filter is active', async() => {
    const searchInput = page.locator('[data-testid="toc-search"]')
    await searchInput.fill('Beta')
    await expect(page.locator('.side-bar-toc .el-tree-node__content.is-draggable')).toHaveCount(0)

    await searchInput.fill('')
    await expect(page.locator('.side-bar-toc .el-tree-node__content.is-draggable')).toHaveCount(3)
  })

  test('reorders section via Alt+ArrowDown and Alt+ArrowUp with focus follow', async() => {
    const beforeLabels = await getTocLabels(page)
    const firstHeading = beforeLabels[0]
    const expectedAfterDown =
      firstHeading === 'Alpha'
        ? ['Beta', 'Alpha', 'Alpha Sub']
        : ['Alpha', 'Alpha Sub', 'Beta']

    const firstNode = page
      .locator('.side-bar-toc .el-tree-node')
      .filter({
        has: page.locator('> .el-tree-node__content .el-tree-node__label', {
          hasText: new RegExp(`^${firstHeading}$`)
        })
      })
      .first()
    await firstNode.focus()

    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(() => getTocLabels(page)).toEqual(expectedAfterDown)
    await expect.poll(() => getEditorHeadingTexts(page)).toEqual(expectedAfterDown)

    // Focus should follow the moved heading so immediate Alt+ArrowUp moves it back
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(() => getTocLabels(page)).toEqual(beforeLabels)
  })
})
