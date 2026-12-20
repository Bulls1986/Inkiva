import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { getMarkdownContent, launchWithMarkdown, sendIpcToRenderer } from './helpers'
import { isInkivayaActive, KERNEL_SELECTORS } from './kernelSelectors'

const selectFirstEditorBlock = async(page: Page): Promise<string> => {
  const target = page.locator(KERNEL_SELECTORS.editorRoot).locator(KERNEL_SELECTORS.paragraphText).first()
  await expect(target).toBeVisible({ timeout: 5000 })
  await target.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+ArrowRight' : 'Shift+End')
  if (await isInkivayaActive(page)) {
    return await page.evaluate(() => {
      const sel = window.getSelection()?.toString() ?? ''
      if (sel) return sel
      const highlights = (globalThis as { CSS?: { highlights?: Map<string, Iterable<AbstractRange>> } }).CSS?.highlights
      const active = highlights?.get('inkivaya-selection')
      if (!active) return ''
      let text = ''
      for (const sr of active) {
        const range = document.createRange()
        range.setStart(sr.startContainer, sr.startOffset)
        range.setEnd(sr.endContainer, sr.endOffset)
        text += range.toString()
      }
      return text
    })
  }
  return await page.evaluate(() => window.getSelection()?.toString() ?? '')
}

test.describe('Command palette', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('Palette\n')
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('IPC opens the palette', async() => {
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    // The el-dialog renders a search input. It may be teleported outside
    // the .command-palette wrapper; locate by the search-wrapper or input.search.
    const searchInput = page.locator('.search-wrapper input.search, input.search').first()
    await expect(searchInput).toBeVisible({ timeout: 5000 })
    await page.keyboard.press('Escape')
  })

  test('does not expose a persistent command/search launcher in the titlebar', async() => {
    await expect(page.locator('[data-testid="command-launcher"]')).toHaveCount(0)
  })

  test('exposes launcher sections and keyboard selection', async() => {
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    const listbox = page.locator('[role="listbox"]')
    const options = page.locator('[data-testid="command-palette-option"]')

    await expect(listbox).toBeVisible({ timeout: 5000 })
    await expect.poll(() => options.count()).toBeGreaterThan(1)
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')

    await page.locator('input.search').first().focus()
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-testid="command-palette-section"]').first()).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('Escape closes the palette', async() => {
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => {
        const inputs = document.querySelectorAll('input.search')
        for (const i of inputs) {
          const r = i.getBoundingClientRect()
          if (r.width > 0 && r.height > 0) return false
        }
        return true
      },
      null,
      { timeout: 5000 }
    )
  })

  test('first palette format command restores the original editor selection', async() => {
    const selected = await selectFirstEditorBlock(page)
    expect(selected).toContain('Palette')

    await sendIpcToRenderer(app, 'mt::show-command-palette')
    const searchInput = page.locator('input.search').first()
    await expect(searchInput).toBeVisible({ timeout: 5000 })
    await searchInput.fill('format.strong')

    const strongCommand = page.locator('#command-palette-option-format-strong')
    await expect(strongCommand).toBeVisible({ timeout: 5000 })
    await searchInput.press('Enter')

    await expect(searchInput).toBeHidden({ timeout: 5000 })
    await expect.poll(() => getMarkdownContent(page, app), { timeout: 8000 })
      .toContain('**Palette**')
  })
})
