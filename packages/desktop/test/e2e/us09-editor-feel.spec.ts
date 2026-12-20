import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { readFile } from 'node:fs/promises'
import {
  getMarkdownContent,
  launchWithMarkdown,
  expectNoRendererErrors,
  sendIpcToRenderer
} from './helpers'
import { isInkivayaActive } from './kernelSelectors'

const MUYA_PARAGRAPH = '.editor-component span.mu-paragraph-content'
const INKIVAYA_PARAGRAPH = '.editor-component [data-block-kind="paragraph"]:not(:empty)'

type Point = { x: number; y: number }

const textPoint = async(
  page: Page,
  selector: string,
  textOffset: number,
  edge: 'start' | 'end' | 'middle' = 'middle'
): Promise<Point> =>
  await page.locator(selector).first().evaluate(
    (element, input) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let remaining = input.textOffset
      let node = walker.nextNode()
      while (node) {
        const length = node.textContent?.length ?? 0
        if (remaining < length) break
        remaining -= length
        node = walker.nextNode()
      }
      if (!node) throw new Error('Unable to resolve text offset')

      const length = node.textContent?.length ?? 0
      const start = Math.min(remaining, Math.max(0, length - 1))
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, Math.min(start + 1, length))
      const rect = range.getBoundingClientRect()
      const x =
        input.edge === 'start'
          ? rect.left + 1
          : input.edge === 'end'
            ? rect.right - 1
            : rect.left + rect.width / 2
      return { x, y: rect.top + rect.height / 2 }
    },
    { textOffset, edge }
  )

const selectionSnapshot = async(page: Page): Promise<{
  text: string
  collapsed: boolean
  inFirstParagraph: boolean
}> =>
  await page.evaluate(() => {
    const root = document.querySelector('.editor-component')
    const isInkivaya = root?.getAttribute('data-inkiva-kernel') === 'inkivaya'
    const selector = isInkivaya ? '[data-block-kind="paragraph"]' : 'span.mu-paragraph-content'
    const selection = window.getSelection()
    const anchor =
      selection?.anchorNode?.nodeType === Node.TEXT_NODE
        ? selection.anchorNode.parentElement
        : (selection?.anchorNode as Element | null)
    const paragraph = anchor?.closest(selector) ?? null
    const first = document.querySelector(selector)
    return {
      text: selection?.toString() ?? '',
      collapsed: selection?.isCollapsed ?? true,
      inFirstParagraph: !!paragraph && paragraph === first
    }
  })

test.describe('US09 real editor feel', () => {
  let app: ElectronApplication
  let page: Page
  let filePath: string
  let paragraphSelector = MUYA_PARAGRAPH

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(
      'alpha beta gamma delta epsilon\n\nsecond paragraph stays untouched\n',
      { suppressErrorDialog: true }
    )
    app = launched.app
    page = launched.page
    filePath = launched.filePath
    paragraphSelector = (await isInkivayaActive(page)) ? INKIVAYA_PARAGRAPH : MUYA_PARAGRAPH
    await page.waitForSelector(paragraphSelector, { state: 'visible', timeout: 15000 })
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('hover exposes the I-beam without stealing focus, then click places a live caret', async() => {
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
    const findInput = page.locator('.search-bar .search input')
    await expect(findInput).toBeVisible()
    await findInput.fill('beta')
    await findInput.focus()
    await expect(findInput).toBeFocused()

    const paragraph = page.locator(paragraphSelector).first()
    await paragraph.hover()
    expect(await paragraph.evaluate((el) => getComputedStyle(el).cursor)).toBe('text')
    await expect(findInput).toBeFocused()

    await page.keyboard.press('Escape')
    const point = await textPoint(page, paragraphSelector, 9, 'end')
    await page.mouse.click(point.x, point.y)

    await expect.poll(() => selectionSnapshot(page)).toMatchObject({
      collapsed: true,
      inFirstParagraph: true
    })

    await page.keyboard.type('X')
    await expect.poll(() => getMarkdownContent(page, app)).toContain('betaX')
    await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
    await expect.poll(async() => await readFile(filePath, 'utf8')).toContain('betaX')
    await expectNoRendererErrors(app)
  })

  test('double-click selects a word and drag selection stays in the active document', async() => {
    const paragraphText = await page.locator(paragraphSelector).first().innerText()
    const gammaOffset = paragraphText.indexOf('gamma')
    expect(gammaOffset).toBeGreaterThanOrEqual(0)
    const gamma = await textPoint(page, paragraphSelector, gammaOffset + 2)
    await page.mouse.dblclick(gamma.x, gamma.y)

    await expect.poll(() => selectionSnapshot(page)).toMatchObject({
      collapsed: false,
      inFirstParagraph: true
    })
    expect((await selectionSnapshot(page)).text.trim()).toBe('gamma')

    const currentText = await page.locator(paragraphSelector).first().innerText()
    const betaOffset = currentText.indexOf('beta')
    const deltaOffset = currentText.indexOf('delta')
    const start = await textPoint(page, paragraphSelector, betaOffset, 'start')
    const end = await textPoint(page, paragraphSelector, deltaOffset + 'delta'.length - 1, 'end')
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()

    const dragged = await selectionSnapshot(page)
    expect(dragged.collapsed).toBe(false)
    expect(dragged.inFirstParagraph).toBe(true)
    expect(dragged.text).toContain('beta')
    expect(dragged.text).toContain('gamma')
    expect(dragged.text).toContain('delta')

    expect(await page.locator(paragraphSelector).nth(1).innerText()).toBe('second paragraph stays untouched')
    await expectNoRendererErrors(app)
  })

  test('Shift-click extends the current selection instead of replacing document state', async() => {
    const text = await page.locator(paragraphSelector).first().innerText()
    const betaOffset = text.indexOf('beta')
    const epsilonOffset = text.indexOf('epsilon')
    const anchor = await textPoint(page, paragraphSelector, betaOffset, 'start')
    const extent = await textPoint(page, paragraphSelector, epsilonOffset + 'epsilon'.length - 1, 'end')

    await page.mouse.click(anchor.x, anchor.y)
    await page.keyboard.down('Shift')
    try {
      await page.mouse.click(extent.x, extent.y)
    } finally {
      await page.keyboard.up('Shift')
    }

    const extended = await selectionSnapshot(page)
    expect(extended.collapsed).toBe(false)
    expect(extended.inFirstParagraph).toBe(true)
    expect(extended.text).toContain('beta')
    expect(extended.text).toContain('epsilon')
    expect(await page.locator(paragraphSelector).nth(1).innerText()).toBe('second paragraph stays untouched')
    await expectNoRendererErrors(app)
  })
})
