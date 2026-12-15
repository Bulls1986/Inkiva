import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import {
  expectNoRendererErrors,
  launchWithMarkdown,
  showSidebarPanel,
  waitForEditor
} from './helpers'

const buildNonVirtualizedDoc = (): string => {
  const lines = ['# Short Document', '']
  for (let i = 1; i <= 20; i += 1) {
    lines.push(`## Section ${String(i).padStart(2, '0')}`, '', `Paragraph A for section ${i}.`, '', `Paragraph B for section ${i}.`, '')
  }
  lines.push('## Target Bottom', '')
  for (let p = 1; p <= 20; p += 1) {
    lines.push(`Target bottom paragraph ${p}.`, '')
  }
  lines.push('## Tail End', '', 'Final tail paragraph.', '')
  return lines.join('\n')
}

const buildVirtualizedDoc = (): string => {
  const lines = ['# Long Document', '']
  for (let i = 1; i <= 240; i += 1) {
    const id = String(i).padStart(4, '0')
    lines.push(`## Section ${id}`, '', `First body paragraph of section ${id}.`, '', `Second body paragraph of section ${id}.`, '')
  }
  return lines.join('\n')
}

const headingLocator = (page: Page, text: string) =>
  page.locator('.mu-container > h2, .mu-container > .mu-virtual-segment > h2')
    .filter({ hasText: text })
    .first()

const getScrollTop = async(page: Page): Promise<number> =>
  await page.evaluate(() => {
    const container = document.querySelector('.mu-container')?.parentElement as HTMLElement | null
    return container?.scrollTop ?? 0
  })

test.describe.configure({ timeout: 240_000 })

test.describe('heading collapse and expand viewport position stability', () => {
  test('restores non-virtualized heading viewport position after collapse near bottom and expand via ellipsis and shortcut', async() => {
    const launched = await launchWithMarkdown(buildNonVirtualizedDoc(), { suppressErrorDialog: true })
    const { app, page } = launched

    try {
      await waitForEditor(page)

      const target = headingLocator(page, 'Target Bottom')
      // Scroll so Target Bottom is in the upper-middle of the viewport while
      // collapsing its 20 paragraphs shrinks scrollHeight enough to clamp scrollTop.
      await page.evaluate(() => {
        const container = document.querySelector('.mu-container')?.parentElement as HTMLElement | null
        const h2 = Array.from(document.querySelectorAll('.mu-container > h2'))
          .find(el => el.textContent?.includes('Target Bottom')) as HTMLElement | null
        if (!container || !h2) return
        const targetOffset = h2.getBoundingClientRect().top - container.getBoundingClientRect().top
        container.scrollTop = Math.max(0, container.scrollTop + targetOffset - 120)
      })
      await page.waitForTimeout(300)

      await expect(target).toBeVisible()
      const beforeBox = await target.boundingBox()
      const beforeScrollTop = await getScrollTop(page)
      expect(beforeBox).not.toBeNull()
      expect(beforeScrollTop).toBeGreaterThan(0)

      // 1. Collapse via toggle button, then expand via ellipsis button.
      const toggle = target.getByTestId('heading-collapse-toggle')
      await target.hover()
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')

      const ellipsis = target.getByTestId('heading-collapse-ellipsis')
      await expect(ellipsis).toBeVisible()
      await ellipsis.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(300)

      const afterEllipsisBox = await target.boundingBox()
      const afterEllipsisScrollTop = await getScrollTop(page)
      expect(afterEllipsisBox).not.toBeNull()
      expect(Math.abs(afterEllipsisBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
      expect(Math.abs(afterEllipsisScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

      // 2. Collapse & expand via keyboard (Enter on focused toggle) while caret is inside section body.
      await page.locator('.mu-container p').filter({ hasText: 'Target bottom paragraph 2.' }).first().click()
      await toggle.focus()
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')

      await toggle.focus()
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(300)

      const afterShortcutBox = await target.boundingBox()
      const afterShortcutScrollTop = await getScrollTop(page)
      expect(afterShortcutBox).not.toBeNull()
      expect(Math.abs(afterShortcutBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
      expect(Math.abs(afterShortcutScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })

  test('keeps virtualized long-document heading viewport position stable across collapse and expand', async() => {
    const launched = await launchWithMarkdown(buildVirtualizedDoc(), { suppressErrorDialog: true })
    const { app, page } = launched

    try {
      await waitForEditor(page)
      await showSidebarPanel(app, page, 'toc')

      const tocTarget = page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Section 0120' }).first()
      await expect(tocTarget).toBeVisible({ timeout: 15_000 })
      await tocTarget.click()
      await page.waitForTimeout(800)

      const target = headingLocator(page, 'Section 0120')
      await expect(target).toBeVisible({ timeout: 15_000 })

      const beforeBox = await target.boundingBox()
      const beforeScrollTop = await getScrollTop(page)
      expect(beforeBox).not.toBeNull()
      expect(beforeScrollTop).toBeGreaterThan(0)

      // Collapse via toggle button, then expand via toggle button.
      const toggle = target.getByTestId('heading-collapse-toggle')
      await target.hover()
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await page.waitForTimeout(400)

      const collapsedBox = await target.boundingBox()
      expect(collapsedBox).not.toBeNull()
      expect(Math.abs(collapsedBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)

      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(500)

      const afterToggleBox = await target.boundingBox()
      const afterToggleScrollTop = await getScrollTop(page)
      expect(afterToggleBox).not.toBeNull()
      expect(Math.abs(afterToggleBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
      expect(Math.abs(afterToggleScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

      // Also verify expanding via ellipsis button preserves position.
      await target.hover()
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await page.waitForTimeout(300)

      const ellipsis = target.getByTestId('heading-collapse-ellipsis')
      await expect(ellipsis).toBeVisible()
      await ellipsis.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(500)

      const afterEllipsisBox = await target.boundingBox()
      const afterEllipsisScrollTop = await getScrollTop(page)
      expect(afterEllipsisBox).not.toBeNull()
      expect(Math.abs(afterEllipsisBox!.y - beforeBox!.y)).toBeLessThanOrEqual(2)
      expect(Math.abs(afterEllipsisScrollTop - beforeScrollTop)).toBeLessThanOrEqual(2)

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })
})
