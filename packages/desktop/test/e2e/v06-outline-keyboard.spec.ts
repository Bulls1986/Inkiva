import { expect, test } from '@playwright/test'
import { launchWithMarkdown, showSidebarPanel, waitForEditor } from './helpers'

const HEADING_COUNT = 340
const DOCUMENT = Array.from({ length: HEADING_COUNT }, (_, index) =>
  `# Topic ${index + 1}\n\nParagraph ${index + 1}\n`
).join('\n')

test('V06-09: large outline keyboard focus, deep reveal and explicit navigation', async() => {
  const { app, page } = await launchWithMarkdown(DOCUMENT, {
    filename: 'outline-large-keyboard.md',
    waitForEditorTimeout: 60000
  })
  try {
    await waitForEditor(page)
    await showSidebarPanel(app, page, 'toc')
    const outline = page.locator('.toc-virtualized-tree[role="tree"]')
    await expect(outline).toBeVisible()
    // The stable tree owns DOM focus across virtual window remounts;
    // aria-activedescendant identifies the one logical heading in its window.
    const currentItem = () => page.locator('.toc-virtualized-tree [role="treeitem"][data-focused="true"]')
    const editorScroll = page.locator('.editor-component')
    const before = await editorScroll.evaluate((el) => el.scrollTop)

    // Actual keyboard entry must expose exactly one Tab stop, not rely on
    // Playwright's programmatic focus of an otherwise unreachable item.
    await page.locator('[data-testid="toc-collapse-all"]').focus()
    await page.keyboard.press('Tab')
    await expect(outline).toBeFocused()
    await expect(currentItem()).toHaveAttribute('aria-label', 'Topic 1')
    await page.keyboard.press('ArrowDown')
    await expect(currentItem()).toContainText('Topic 2')
    expect(await editorScroll.evaluate((el) => el.scrollTop)).toBe(before)

    await page.keyboard.press('End')
    await expect(currentItem()).toContainText(`Topic ${HEADING_COUNT}`)
    await expect(currentItem()).toBeInViewport()
    await expect(outline).toBeFocused()
    expect(await outline.getAttribute('aria-activedescendant'))
      .toBe(await currentItem().getAttribute('id'))
    expect(await editorScroll.evaluate((el) => el.scrollTop)).toBe(before)

    await page.keyboard.press('Home')
    await expect(currentItem()).toContainText('Topic 1')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await expect.poll(() => editorScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(before)
  } finally {
    await app.close()
  }
})

test('BL-013: clicking an outline item then pressing End focuses the real last item and keeps keyboard navigation', async() => {
  const { app, page } = await launchWithMarkdown(DOCUMENT, {
    filename: 'outline-click-end-key.md',
    waitForEditorTimeout: 60000
  })
  try {
    await waitForEditor(page)
    await showSidebarPanel(app, page, 'toc')
    const outline = page.locator('.toc-virtualized-tree[role="tree"]')
    await expect(outline).toBeVisible()
    const currentItem = () => page.locator('.toc-virtualized-tree [role="treeitem"][data-focused="true"]')

    // Click an outline row directly (no Tab entry) like a real user, then press End.
    await page.locator('.toc-virtualized-tree .el-tree-node__content').first().click()
    await expect(outline).toBeFocused()
    await expect(currentItem()).toContainText('Topic 1')

    await page.keyboard.press('End')
    await expect(outline).toBeFocused()
    await expect(currentItem()).toContainText(`Topic ${HEADING_COUNT}`)
    await expect(currentItem()).toBeInViewport()
    expect(await outline.getAttribute('aria-activedescendant'))
      .toBe(await currentItem().getAttribute('id'))

    // Keyboard navigation must continue smoothly from the last item.
    await page.keyboard.press('ArrowUp')
    await expect(currentItem()).toContainText(`Topic ${HEADING_COUNT - 1}`)

    const editorScroll = page.locator('.editor-component')
    const beforeEnter = await editorScroll.evaluate((el) => el.scrollTop)
    await page.keyboard.press('Enter')
    await expect.poll(() => editorScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(beforeEnter)
  } finally {
    await app.close()
  }
})
