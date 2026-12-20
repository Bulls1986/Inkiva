import { expect, test } from '@playwright/test'
import {
  closeElectron,
  enterSourceMode,
  exitSourceMode,
  launchWithMarkdown,
  setUserPreferences,
  waitForEditor
} from './helpers'

const buildOverflowDoc = (): string => {
  const parts: string[] = []
  for (let i = 1; i <= 16; i += 1) {
    parts.push(`# Section ${i}`)
    parts.push(`Paragraph A for section ${i}.`)
    parts.push(`Paragraph B for section ${i}.`)
  }
  parts.push('FINAL_SENTINEL_LINE')
  return `${parts.join('\n\n')}\n`
}

test.describe('TD-013 editorBottomOverscroll bounds (64px default / 45vh enabled)', () => {
  test('keeps the final line visible at max scroll in WYSIWYG, Source, and folded states', async() => {
    const { app, page } = await launchWithMarkdown(buildOverflowDoc())
    try {
      await waitForEditor(page)

      // 1. Default false -> 64px compact padding
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue('--editorBottomOverscrollPadding')
              .trim()
          )
        )
        .toBe('64px')

      const wysiwygDefault = await page.evaluate(() => {
        const container = document.querySelector('.editor-component') as HTMLElement | null
        if (!container) return null
        container.scrollTop = container.scrollHeight
        container.dispatchEvent(new Event('scroll'))
        const isInkivaya = container.getAttribute('data-inkiva-kernel') === 'inkivaya'
        const blocks = Array.from(
          container.querySelectorAll<HTMLElement>(
            isInkivaya
              ? '[data-block-id]'
              : '.mu-container > .mu-virtual-segment > :not(.mu-virtual-render-placeholder), ' +
                '.mu-container > :not(.mu-virtual-segment):not(.mu-virtual-render-placeholder)'
          )
        )
        const last = blocks[blocks.length - 1]
        if (!last) return null
        const cRect = container.getBoundingClientRect()
        const lRect = last.getBoundingClientRect()
        return {
          inViewport: lRect.bottom > cRect.top + 8 && lRect.top < cRect.bottom,
          text: last.textContent?.trim() ?? ''
        }
      })
      expect(wysiwygDefault?.inViewport).toBe(true)
      expect(wysiwygDefault?.text).toContain('FINAL_SENTINEL_LINE')

      // 2. Source mode default false -> last line stays visible at max scroll
      await enterSourceMode(page, app)
      await expect(page.locator('.source-code .cm-line').first()).toBeVisible()
      await expect
        .poll(() =>
          page.evaluate(() => {
            const sc = document.querySelector('.source-code') as HTMLElement | null
            if (!sc) return false
            sc.scrollTop = sc.scrollHeight
            sc.dispatchEvent(new Event('scroll'))
            const lines = Array.from(sc.querySelectorAll<HTMLElement>('.cm-line'))
            const last = lines.filter((line) => line.textContent?.trim()).at(-1)
            if (!last) return false
            const cRect = sc.getBoundingClientRect()
            const lRect = last.getBoundingClientRect()
            return lRect.bottom > cRect.top + 8 && lRect.top < cRect.bottom
          })
        )
        .toBe(true)
      await exitSourceMode(page, app)

      // 3. Folded trailing section -> collapsed heading stays visible at max scroll
      const collapseBtns = page.locator('.mu-heading-collapse-btn')
      const btnCount = await collapseBtns.count()
      if (btnCount > 0) {
        await collapseBtns.last().click()
      }
      const foldedBottomVisible = await page.evaluate(() => {
        const container = document.querySelector('.editor-component') as HTMLElement | null
        if (!container) return false
        container.scrollTop = container.scrollHeight
        container.dispatchEvent(new Event('scroll'))
        const isInkivaya = container.getAttribute('data-inkiva-kernel') === 'inkivaya'
        const visibleBlocks = Array.from(
          container.querySelectorAll<HTMLElement>(
            isInkivaya
              ? '[data-block-id]'
              : '.mu-container > .mu-virtual-segment > :not(.mu-virtual-render-placeholder), ' +
                '.mu-container > :not(.mu-virtual-segment):not(.mu-virtual-render-placeholder)'
          )
        ).filter((node) => {
          const rect = node.getBoundingClientRect()
          return rect.height > 0
        })
        const lastVisible = visibleBlocks[visibleBlocks.length - 1]
        if (!lastVisible) return false
        const cRect = container.getBoundingClientRect()
        const lRect = lastVisible.getBoundingClientRect()
        return lRect.bottom > cRect.top + 8 && lRect.top < cRect.bottom
      })
      expect(foldedBottomVisible).toBe(true)

      // 4. Enabled true -> 45vh capped overscroll (never full-screen blank)
      await setUserPreferences(page, { editorBottomOverscroll: true })
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue('--editorBottomOverscrollPadding')
              .trim()
          )
        )
        .toBe('45vh')

      const wysiwygEnabled = await page.evaluate(() => {
        const container = document.querySelector('.editor-component') as HTMLElement | null
        if (!container) return false
        container.scrollTop = container.scrollHeight
        container.dispatchEvent(new Event('scroll'))
        const isInkivaya = container.getAttribute('data-inkiva-kernel') === 'inkivaya'
        const visibleBlocks = Array.from(
          container.querySelectorAll<HTMLElement>(
            isInkivaya
              ? '[data-block-id]'
              : '.mu-container > .mu-virtual-segment > :not(.mu-virtual-render-placeholder), ' +
                '.mu-container > :not(.mu-virtual-segment):not(.mu-virtual-render-placeholder)'
          )
        ).filter((node) => node.getBoundingClientRect().height > 0)
        const last = visibleBlocks[visibleBlocks.length - 1]
        if (!last) return false
        const cRect = container.getBoundingClientRect()
        const lRect = last.getBoundingClientRect()
        return lRect.bottom > cRect.top + 8 && lRect.top < cRect.bottom
      })
      expect(wysiwygEnabled).toBe(true)

      await enterSourceMode(page, app)
      await expect(page.locator('.source-code .cm-line').first()).toBeVisible()
      await expect
        .poll(() =>
          page.evaluate(() => {
            const sc = document.querySelector('.source-code') as HTMLElement | null
            if (!sc) return false
            sc.scrollTop = sc.scrollHeight
            sc.dispatchEvent(new Event('scroll'))
            const lines = Array.from(sc.querySelectorAll<HTMLElement>('.cm-line'))
            const last = lines.filter((line) => line.textContent?.trim()).at(-1)
            if (!last) return false
            const cRect = sc.getBoundingClientRect()
            const lRect = last.getBoundingClientRect()
            return lRect.bottom > cRect.top + 8 && lRect.top < cRect.bottom
          })
        )
        .toBe(true)
    } finally {
      await closeElectron(app)
    }
  })
})
