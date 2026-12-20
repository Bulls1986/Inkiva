import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  closeElectron,
  focusEditorAtTextBoundary,
  getMarkdownContent,
  launchWithMarkdown,
  placeCaretAtTextBoundary,
  sendIpcToRenderer,
  waitForEditor
} from './helpers'

const settle = async(page: Page): Promise<void> => {
  await page.waitForTimeout(220)
}

const readMarkdown = async(page: Page, app: ElectronApplication): Promise<string> => {
  await settle(page)
  return getMarkdownContent(page, app)
}

const readStoreMarkdown = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const root = document.querySelector('#app') as
      | (Element & { __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } } })
      | null
    const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
      | { _s?: Map<string, { currentFile?: { markdown?: string } | null }> }
      | undefined
    return pinia?._s?.get('editor')?.currentFile?.markdown ?? ''
  })

const selectRenderedContents = async(page: Page, selector: string): Promise<void> => {
  const selected = await page.evaluate((targetSelector) => {
    const root = document.querySelector('.editor-component')
    const target = document.querySelector(targetSelector)
    if (!(root instanceof HTMLElement) || !(target instanceof HTMLElement)) return false
    root.focus()

    const range = document.createRange()
    const textNodes: Text[] = []
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
    let current: Node | null
    while ((current = walker.nextNode())) textNodes.push(current as Text)
    if (textNodes.length > 0) {
      const first = textNodes[0]
      const last = textNodes[textNodes.length - 1]
      range.setStart(first, 0)
      range.setEnd(last, last.data.length)
    } else {
      range.selectNodeContents(target)
    }
    const selection = document.getSelection()
    if (!selection) return false
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    root.dispatchEvent(new KeyboardEvent('keyup', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowRight'
    }))
    return true
  }, selector)
  expect(selected).toBe(true)
  await settle(page)
}

const launchAutoPairDocument = async(markdown: string) => await launchWithMarkdown(markdown)

test.describe('Typora-style Markdown auto pairing', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeEach(async() => {
    const launched = await launchAutoPairDocument('seed\n')
    app = launched.app
    page = launched.page
    await waitForEditor(page)
  })

  test.afterEach(async() => {
    if (app) await closeElectron(app)
  })

  test('pairs brackets and quotes and absorbs a manually typed closer', async() => {
    await placeCaretAtTextBoundary(page)
    await page.keyboard.type('(', { delay: 30 })
    await page.keyboard.type('abc', { delay: 30 })
    await page.keyboard.type(')', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown).toContain('seed(abc)')

    await placeCaretAtTextBoundary(page)
    await page.keyboard.type('"', { delay: 30 })
    const quoted = await readMarkdown(page, app)
    expect(quoted).toContain('seed(abc)""')
  })

  for (const [marker, expected] of [
    ['*', 'seed**'],
    ['_', 'seed__'],
    ['~', 'seed~~'],
    ['$', 'seed$$'],
  ] as const) {
    test(`pairs Markdown marker ${marker}`, async() => {
      await placeCaretAtTextBoundary(page)
      await page.keyboard.type(' ', { delay: 30 })
      await page.keyboard.type(marker, { delay: 30 })

      const markdown = await readMarkdown(page, app)
      expect(markdown).toContain(`seed ${expected.slice('seed'.length)}`)
    })
  }

  test('does not pair superscript markers while the extension is disabled', async() => {
    await placeCaretAtTextBoundary(page)
    await page.keyboard.type(' ', { delay: 30 })
    await page.keyboard.type('^', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown).toContain('seed ^')
    expect(markdown).not.toContain('seed ^^')
  })

  test('wraps selected text with a Markdown marker and keeps the selection inside', async() => {
    await focusEditorAtTextBoundary(page)
    await page.keyboard.type('*', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown).toContain('*seed*')
  })

  test('deletes an empty auto-paired bracket as one unit', async() => {
    await placeCaretAtTextBoundary(page)
    await page.keyboard.type('(', { delay: 30 })
    await page.keyboard.press('Backspace')

    const markdown = await readMarkdown(page, app)
    expect(markdown).not.toContain('()')
  })

  test('does not pair an escaped Markdown marker', async() => {
    await placeCaretAtTextBoundary(page)
    await page.keyboard.type('\\*', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown).toContain('\\*')
    expect(markdown).not.toContain('\\**')
  })

  test('does not auto-pair Markdown markers inside a fenced code block', async() => {
    const launched = await launchAutoPairDocument('```js\nseed\n```\n')
    await closeElectron(app)
    app = launched.app
    page = launched.page
    await waitForEditor(page)

    const code = page.locator('.mu-codeblock-content').first()
    await expect(code).toBeVisible({ timeout: 5000 })
    await code.click()
    await page.keyboard.press('End')
    await page.keyboard.type('*', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown).toContain('seed*')
    expect(markdown).not.toContain('seed**')
  })

  test('preserves the link destination when wrapping its rendered label', async() => {
    const launched = await launchAutoPairDocument('[seed](https://example.com)\n')
    await closeElectron(app)
    app = launched.app
    page = launched.page
    await waitForEditor(page)

    await selectRenderedContents(page, '.mu-link')
    await page.keyboard.type('*', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown).toContain('[*seed*](https://example.com)')
  })

  test('keeps table structure while pairing in a table cell', async() => {
    const launched = await launchAutoPairDocument('| head |\n| --- |\n| seed |\n')
    await closeElectron(app)
    app = launched.app
    page = launched.page
    await waitForEditor(page)

    const cell = page.locator('.mu-table-cell-content').last()
    await expect(cell).toBeVisible({ timeout: 5000 })
    await cell.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' ', { delay: 30 })
    await page.keyboard.type('*', { delay: 30 })

    const markdown = await readMarkdown(page, app)
    expect(markdown.split('\n').filter((line) => line.trim().startsWith('|'))).toHaveLength(3)
    expect(markdown).toContain('seed **')
  })

  test('command readiness does not steal IME composition and re-enables commands after compositionend', async() => {
    const isInkivaya = await page.evaluate(
      () => document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') === 'inkivaya'
    )
    const paraSelector = isInkivaya ? '.editor-component [data-block-kind="paragraph"]' : '.editor-component span.mu-paragraph-content'
    await selectRenderedContents(page, isInkivaya ? '[data-block-kind="paragraph"]' : '.mu-paragraph-content')

    await page.evaluate((sel) => {
      const node = document.querySelector(sel)
      if (!(node instanceof HTMLElement)) throw new Error('Editor paragraph was not found')
      node.dispatchEvent(new CompositionEvent('compositionstart', {
        bubbles: true,
        cancelable: true,
        data: ''
      }))
    }, paraSelector)

    await sendIpcToRenderer(app, 'mt::editor-format-action', { type: 'strong' })
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    expect(await readStoreMarkdown(page)).toBe('seed\n')

    await page.evaluate((sel) => {
      const node = document.querySelector(sel)
      if (!(node instanceof HTMLElement)) throw new Error('Editor paragraph was not found')
      node.dispatchEvent(new CompositionEvent('compositionend', {
        bubbles: true,
        cancelable: true,
        data: ''
      }))
    }, paraSelector)

    // A real IME commit is allowed to collapse/move the browser selection.
    // Re-select the visible text and prove readiness is immediately available
    // again after compositionend; the command must no longer be rejected.
    await selectRenderedContents(page, isInkivaya ? '[data-block-kind="paragraph"]' : '.mu-paragraph-content')
    await sendIpcToRenderer(app, 'mt::editor-format-action', { type: 'strong' })
    await expect.poll(() => readStoreMarkdown(page), { timeout: 5000 }).toContain('**seed**')
  })
  test('does not pair markers during IME composition and commits CJK text afterward', async() => {
    await placeCaretAtTextBoundary(page)
    const isInkivaya = await page.evaluate(
      () => document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') === 'inkivaya'
    )
    const paraSelector = isInkivaya ? '.editor-component [data-block-kind="paragraph"]' : '.editor-component span.mu-paragraph-content'

    const before = 'seed'
    await page.evaluate((sel) => {
      const node = document.querySelector(sel)
      if (!(node instanceof HTMLElement)) throw new Error('Editor paragraph was not found')

      const original = (node.textContent ?? '').replace(/\u200B/g, '')
      node.dispatchEvent(new CompositionEvent('compositionstart', {
        bubbles: true,
        cancelable: true,
        data: ''
      }))
      node.textContent = `${original}*`
      node.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        data: '*',
        inputType: 'insertCompositionText',
        isComposing: true
      }))
    }, paraSelector)

    const during = await readStoreMarkdown(page)
    expect(during).toBe(`${before}\n`)

    await page.evaluate((sel) => {
      const node = document.querySelector(sel)
      if (!(node instanceof HTMLElement)) throw new Error('Editor paragraph was not found')

      const original = (node.textContent ?? '').replace(/\u200B/g, '').replace(/\*$/, '')
      const finalText = `${original}你`
      node.textContent = finalText
      const textNode = node.lastChild
      if (textNode) {
        const range = document.createRange()
        range.setStart(textNode, finalText.length)
        range.collapse(true)
        const selection = document.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      node.dispatchEvent(new CompositionEvent('compositionend', {
        bubbles: true,
        cancelable: true,
        data: '你'
      }))
    }, paraSelector)

    await expect.poll(() => readStoreMarkdown(page)).toBe(`${before}你\n`)
  })
})
