import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  expectNoRendererErrors,
  getMarkdownContent,
  launchWithMarkdown,
  setSourceMarkdown
} from './helpers'

const pastePayload = async(page: Page, targetSelector: string, text: string, html = ''): Promise<void> => {
  await page.evaluate(
    ({ selector, plain, rich }) => {
      const target = document.querySelector(selector)
      if (!(target instanceof HTMLElement)) { throw new Error(`Paste target not found: ${selector}`) }

      target.focus()
      const range = document.createRange()
      range.selectNodeContents(target)
      range.collapse(false)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      target.dispatchEvent(new KeyboardEvent('keyup', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true
      }))

      const dataTransfer = new DataTransfer()
      if (plain) dataTransfer.setData('text/plain', plain)
      if (rich) dataTransfer.setData('text/html', rich)
      target.dispatchEvent(new ClipboardEvent('paste', {
        clipboardData: dataTransfer,
        bubbles: true,
        cancelable: true
      }))
    },
    { selector: targetSelector, plain: text, rich: html }
  )
}

const triggerUndo = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('mt::editor-edit-action', 'undo')
  })
}

const isInkivayaKernel = async(page: Page): Promise<boolean> =>
  page.evaluate(
    () => document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') === 'inkivaya'
  )

const readTableCellTexts = async(page: Page): Promise<string[][]> =>
  await page.evaluate(() => {
    const isInkivaya =
      document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') === 'inkivaya'
    const rowSelector = isInkivaya ? 'table.mu-table tr' : '.mu-table-inner tr'
    return [...document.querySelectorAll(rowSelector)].map(row =>
      [...row.querySelectorAll('.mu-table-cell-content')].map(node => {
        const block = (node as unknown as Record<string, unknown>).__MUYA_BLOCK__ as
          | { text?: string }
          | undefined
        if (typeof block?.text === 'string') return block.text
        let out = ''
        const walk = (n: Node): void => {
          if (n.nodeType === Node.TEXT_NODE) {
            out += n.textContent ?? ''
            return
          }
          if (n instanceof HTMLElement) {
            if (n.classList.contains('mu-hide') && n.classList.contains('mu-output-remove')) {
              return
            }
            if (n.classList.contains('mu-math-render')) {
              out += n.getAttribute('data-math-raw') ?? n.textContent ?? ''
              return
            }
            if (n.tagName === 'BR') {
              out += '<br>'
              return
            }
            for (const ch of n.childNodes) walk(ch)
          }
        }
        walk(node)
        return out
      })
    )
  })

test.describe('M6b (BL-023) Excel/TSV/CSV/HTML table paste & $| fidelity', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('', { suppressErrorDialog: true })
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('auto-creates GFM table from Excel quoted multi-line TSV, renders KaTeX $|$ cleanly, and restores in 1 undo step', async() => {
    const isInkivaya = await isInkivayaKernel(page)
    const paraSel = isInkivaya ? '.editor-component' : '.editor-component .mu-paragraph-content'
    const tableSel = isInkivaya ? 'table.mu-table' : '.mu-table-inner'
    await setSourceMarkdown(page, app, '')
    await expect(page.locator(paraSel)).toBeVisible()

    const tsv = '"Line1\nLine2"\t$x|y$\tNotes\r\nAlpha\ta|b\tOK\r\n'
    await pastePayload(page, paraSel, tsv)

    await expect.poll(() => readTableCellTexts(page), { timeout: 5000 }).toEqual([
      ['Line1<br>Line2', '$x|y$', 'Notes'],
      ['Alpha', 'a|b', 'OK']
    ])

    await expect(page.locator(`${tableSel} .mu-math-render .katex`).first()).toBeVisible({ timeout: 5000 })
    await expect(page.locator(`${tableSel} .mu-math-error`)).toHaveCount(0)

    const markdown = await getMarkdownContent(page, app)
    expect(markdown).toContain('Line1<br>Line2')
    expect(markdown).toContain('$x\\|y$')
    expect(markdown).toContain('a\\|b')

    await triggerUndo(app)
    await expect(page.locator(tableSel)).toHaveCount(0, { timeout: 5000 })
    await expectNoRendererErrors(app)
  })

  test('auto-creates GFM table on strict CSV paste but ignores comma prose', async() => {
    const isInkivaya = await isInkivayaKernel(page)
    const paraSel = isInkivaya ? '.editor-component' : '.editor-component .mu-paragraph-content'
    const tableSel = isInkivaya ? 'table.mu-table' : '.mu-table-inner'
    await setSourceMarkdown(page, app, '')
    await pastePayload(page, paraSel, 'Hello, world.')
    await page.waitForTimeout(200)
    await expect(page.locator(tableSel)).toHaveCount(0)

    await setSourceMarkdown(page, app, '')
    const csv = 'Metric,Expr,Status\nProb,"$P(A|B)$",Pass\nNorm,"$||v||$",Pass'
    await pastePayload(page, paraSel, csv)

    await expect.poll(() => readTableCellTexts(page), { timeout: 5000 }).toEqual([
      ['Metric', 'Expr', 'Status'],
      ['Prob', '$P(A|B)$', 'Pass'],
      ['Norm', '$||v||$', 'Pass']
    ])
    await expect(page.locator(`${tableSel} .mu-math-render .katex`)).toHaveCount(2, { timeout: 5000 })
    await expectNoRendererErrors(app)
  })

  test('expands existing table from standalone HTML <table> paste with multi-<p> cells and KaTeX', async() => {
    const isInkivaya = await isInkivayaKernel(page)
    const tableSel = isInkivaya ? 'table.mu-table' : '.mu-table-inner'
    await setSourceMarkdown(page, app, '| A | B |\n| --- | --- |\n| r1c1 |  |\n')
    await expect(page.locator(tableSel)).toHaveCount(1)

    const html = '<table><tr><td><p>P1</p><p>P2</p></td><td>$x|y$</td></tr><tr><td>c|d</td><td>Done</td></tr></table>'
    await pastePayload(page, `${tableSel} tr:nth-child(2) td:nth-child(2) .mu-table-cell-content`, '', html)

    await expect.poll(() => readTableCellTexts(page), { timeout: 5000 }).toEqual([
      ['A', 'B', ''],
      ['r1c1', 'P1<br>P2', '$x|y$'],
      ['', 'c|d', 'Done']
    ])
    await expect(page.locator(`${tableSel} .mu-math-render .katex`)).toHaveCount(1, { timeout: 5000 })
    await triggerUndo(app)
    await expect.poll(() => readTableCellTexts(page), { timeout: 5000 }).toEqual([
      ['A', 'B'],
      ['r1c1', '']
    ])
    await expectNoRendererErrors(app)
  })
})
