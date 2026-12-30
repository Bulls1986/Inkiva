import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  clearRendererErrors,
  clickMenuById,
  expectNoRendererErrors,
  getMarkdownContent,
  launchWithMarkdown,
  setSourceMarkdown
} from './helpers'

const backgroundEnv =
  process.platform === 'darwin' ? { INKIVA_E2E_BACKGROUND: '1' } : undefined

const clickEditorRoot = async(page: Page): Promise<void> => {
  await page.click('.editor-component', { timeout: 5000 })
  await page.waitForTimeout(80)
}

const resetToMarkdown = async(page: Page, app: ElectronApplication, md: string): Promise<void> => {
  await setSourceMarkdown(page, app, md)
  await page.waitForTimeout(120)
  await clickEditorRoot(page)
  await clearRendererErrors(app)
}

const insertDefaultTable = async(page: Page, app: ElectronApplication): Promise<void> => {
  await clickMenuById(app, 'tableMenuItem')
  const dialog = page.locator('.ag-insert-table-dialog:visible').first()
  await expect(dialog).toBeVisible({ timeout: 5000 })
  await dialog.locator('button.el-button--primary').click()
  await expect(page.locator('.el-overlay-dialog.is-closing')).toHaveCount(0, { timeout: 5000 })
  await expect(page.locator('.el-overlay:visible')).toHaveCount(0, { timeout: 5000 })
  await expect(page.locator('.editor-component table').first()).toBeVisible({ timeout: 5000 })
  await page.waitForTimeout(150)
}

test.describe('Live review 6 P1 regressions', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('', {
      suppressErrorDialog: true,
      env: backgroundEnv
    })
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('#1 short document keeps top heading and intro visible after inserting a second table or converting to blockquote', async() => {
    const seed = '# Top Heading\n\nIntro paragraph.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nSecond paragraph.'
    await resetToMarkdown(page, app, seed)

    const targetPara = page.locator('.editor-component [data-block-index]').filter({ hasText: 'Second paragraph.' }).first()
    await targetPara.click()
    await page.waitForTimeout(80)
    await insertDefaultTable(page, app)

    const checkTopVisible = async(): Promise<{ scrollTop: number; h1Height: number; pHeight: number; topSpacer: string }> =>
      await page.evaluate(() => {
        const container = document.querySelector('.editor-component') as HTMLElement | null
        const h1 = container?.querySelector('h1') as HTMLElement | null
        const intro = Array.from(container?.querySelectorAll('p') ?? []).find((p) =>
          p.textContent?.includes('Intro paragraph.')
        ) as HTMLElement | undefined
        const spacer = container?.querySelector('[data-inkiva-spacer="top"]') as HTMLElement | null
        return {
          scrollTop: container?.scrollTop ?? -1,
          h1Height: h1?.getBoundingClientRect().height ?? 0,
          pHeight: intro?.getBoundingClientRect().height ?? 0,
          topSpacer: spacer?.style.height ?? '0px'
        }
      })

    const afterSecondTable = await checkTopVisible()
    expect(afterSecondTable.scrollTop).toBe(0)
    expect(afterSecondTable.h1Height).toBeGreaterThan(0)
    expect(afterSecondTable.pHeight).toBeGreaterThan(0)
    expect(afterSecondTable.topSpacer).toBe('0px')

    // Now convert a later paragraph to blockquote in a short document
    await resetToMarkdown(page, app, '# Top Heading\n\nIntro paragraph.\n\nAlpha\n\nBeta\n\nGamma\n\nQuote me')
    const quoteTarget = page.locator('.editor-component [data-block-index]').filter({ hasText: 'Quote me' }).first()
    await quoteTarget.click()
    await page.waitForTimeout(80)
    await clickMenuById(app, 'quoteBlockMenuItem')
    await page.waitForTimeout(150)

    const afterQuote = await checkTopVisible()
    expect(afterQuote.scrollTop).toBe(0)
    expect(afterQuote.h1Height).toBeGreaterThan(0)
    expect(afterQuote.pHeight).toBeGreaterThan(0)
    expect(afterQuote.topSpacer).toBe('0px')
    await expectNoRendererErrors(app)
  })

  test('#2 empty table rows keep full single-line height and long text wraps cleanly', async() => {
    await resetToMarkdown(page, app, '')
    await insertDefaultTable(page, app)

    const measureRowHeights = async(): Promise<number[]> =>
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('.editor-component table.mu-table tr')).map((tr) =>
          Math.round(tr.getBoundingClientRect().height * 10) / 10
        )
      )

    const emptyHeights = await measureRowHeights()
    expect(emptyHeights.length).toBeGreaterThanOrEqual(4)
    for (const h of emptyHeights) {
      expect(h).toBeGreaterThanOrEqual(34)
    }

    // Type single-line text into row 2 col 1 and verify empty rows stay within <= 2px
    const row2Cell1 = page.locator('.editor-component table.mu-table tr').nth(1).locator('td,th').first()
    await row2Cell1.click()
    await page.waitForTimeout(60)
    await page.keyboard.type('Hello', { delay: 15 })
    await page.waitForTimeout(100)

    const singleLineHeights = await measureRowHeights()
    const filledSingleHeight = singleLineHeights[1]
    const emptyTailHeight = singleLineHeights[singleLineHeights.length - 1]
    expect(emptyTailHeight).toBeGreaterThanOrEqual(34)
    expect(Math.abs(filledSingleHeight - emptyTailHeight)).toBeLessThanOrEqual(2)

    // Type long text that wraps across multiple lines
    const row3Cell1 = page.locator('.editor-component table.mu-table tr').nth(2).locator('td,th').first()
    await row3Cell1.click()
    await page.waitForTimeout(60)
    await page.keyboard.type(
      'Long wrapping content that spans multiple lines inside a narrow markdown table cell without overlapping rows',
      { delay: 5 }
    )
    await page.waitForTimeout(120)
    const wrappedHeights = await measureRowHeights()
    expect(wrappedHeights[2]).toBeGreaterThan(filledSingleHeight)

    // Verify empty cells stay block with min-height while non-empty cells stay
    // inline at natural text width (preserving auto-layout columns and right-click center).
    await resetToMarkdown(
      page,
      app,
      '| Surface | State | Token |\n| --- | --- | --- |\n| Editor | elevated | `--surface-editor` |\n| Sidebar | quiet | `--surface-sidebar` |\n|  |  |  |\n'
    )
    const columnCheck = await page.evaluate(() => {
      const cells = Array.from(
        document.querySelectorAll('.editor-component table.mu-table tr:first-child td, .editor-component table.mu-table tr:first-child th')
      ) as HTMLElement[]
      const content = cells[0]?.querySelector('.mu-table-cell-content') as HTMLElement | null
      const emptyContent = document.querySelector('.editor-component table.mu-table tr:last-child td .mu-table-cell-content') as HTMLElement | null
      const emptyRow = emptyContent?.closest('tr') as HTMLElement | null
      return {
        widths: cells.map((c) => Math.round(c.getBoundingClientRect().width)),
        contentDisplay: content ? getComputedStyle(content).display : null,
        contentWidth: content ? Math.round(content.getBoundingClientRect().width) : 0,
        cellWidth: cells[0] ? Math.round(cells[0].getBoundingClientRect().width) : 0,
        emptyDisplay: emptyContent ? getComputedStyle(emptyContent).display : null,
        emptyMinWidth: emptyContent ? getComputedStyle(emptyContent).minWidth : null,
        emptyRowHeight: emptyRow ? Math.round(emptyRow.getBoundingClientRect().height * 10) / 10 : 0
      }
    })
    expect(columnCheck.contentDisplay).toBe('inline')
    expect(columnCheck.contentWidth).toBeLessThan(columnCheck.cellWidth * 0.6)
    expect(columnCheck.emptyDisplay).toBe('block')
    expect(columnCheck.emptyMinWidth).toBe('0px')
    expect(columnCheck.emptyRowHeight).toBeGreaterThanOrEqual(34)
    expect(columnCheck.widths.length).toBe(3)
    expect(columnCheck.widths[2]).toBeGreaterThan(columnCheck.widths[0] * 1.4)
    await expectNoRendererErrors(app)
  })

  test('#3 insert-table dialog centers form items symmetrically and table floating toolbar never obscures Cancel', async() => {
    await resetToMarkdown(page, app, '| H1 | H2 |\n| - | - |\n| A | B |\n')
    const tableBox = await page.locator('.editor-component table.mu-table').first().boundingBox()
    expect(tableBox).not.toBeNull()
    if (tableBox) {
      await page.mouse.move(tableBox.x + 24, tableBox.y + 4)
      await page.waitForTimeout(120)
    }

    const toolbarVisibleBefore = await page.evaluate(() => {
      const tb = document.querySelector('.mu-table-column-tools-container') as HTMLElement | null
      return tb ? getComputedStyle(tb).opacity === '1' : false
    })
    expect(toolbarVisibleBefore).toBe(true)

    await clickMenuById(app, 'tableMenuItem')
    const dialog = page.locator('.ag-insert-table-dialog:visible').first()
    await expect(dialog).toBeVisible({ timeout: 5000 })
    await page.waitForTimeout(200)

    const layout = await page.evaluate(() => {
      const dlg = document.querySelector('.ag-insert-table-dialog') as HTMLElement | null
      const overlay = dlg?.closest('.el-overlay') as HTMLElement | null
      const items = Array.from(dlg?.querySelectorAll('.el-form--inline .el-form-item') ?? []) as HTMLElement[]
      const cancelBtn = dlg?.querySelector('.dialog-footer button:not(.el-button--primary)') as HTMLElement | null
      const tb = document.querySelector('.mu-table-column-tools-container') as HTMLElement | null
      if (!dlg || items.length < 2 || !cancelBtn) return null
      const dlgRect = dlg.getBoundingClientRect()
      const firstRect = items[0].getBoundingClientRect()
      const lastRect = items[items.length - 1].getBoundingClientRect()
      const cancelRect = cancelBtn.getBoundingClientRect()
      const cx = cancelRect.left + cancelRect.width / 2
      const cy = cancelRect.top + cancelRect.height / 2
      const hit = document.elementFromPoint(cx, cy)
      const hitInsideCancel = Boolean(hit && (hit === cancelBtn || cancelBtn.contains(hit)))
      const tbZ = tb ? Number.parseInt(getComputedStyle(tb).zIndex, 10) : 0
      const overlayZ = overlay ? Number.parseInt(getComputedStyle(overlay).zIndex, 10) : 0
      const tbOpacity = tb ? getComputedStyle(tb).opacity : '0'
      return {
        leftGap: firstRect.left - dlgRect.left,
        rightGap: dlgRect.right - lastRect.right,
        hitInsideCancel,
        tbZ,
        overlayZ,
        tbOpacity
      }
    })

    expect(layout).not.toBeNull()
    if (layout) {
      expect(layout.leftGap).toBeGreaterThanOrEqual(24)
      expect(layout.rightGap).toBeGreaterThanOrEqual(24)
      expect(Math.abs(layout.leftGap - layout.rightGap)).toBeLessThanOrEqual(4)
      expect(layout.hitInsideCancel).toBe(true)
      expect(layout.tbZ).toBeLessThan(layout.overlayZ)
      expect(layout.tbOpacity).toBe('0')
    }

    await dialog.locator('.dialog-footer button:not(.el-button--primary)').click()
    await expect(page.locator('.el-overlay:visible')).toHaveCount(0, { timeout: 5000 })
    await expectNoRendererErrors(app)
  })

  test('#4 nested list exits cleanly after pressing Enter on empty nested item and types outside list', async() => {
    await resetToMarkdown(page, app, '')
    await page.keyboard.type('- parent', { delay: 20 })
    await page.waitForTimeout(80)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    await page.keyboard.press('Tab')
    await page.waitForTimeout(100)
    await page.keyboard.type('child', { delay: 20 })
    await page.waitForTimeout(80)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    await page.keyboard.type('outside', { delay: 20 })
    await page.waitForTimeout(150)

    const md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('- parent\n  - child\noutside')

    const domCheck = await page.evaluate(() => {
      const container = document.querySelector('.editor-component')
      const lastP = Array.from(container?.querySelectorAll('p') ?? []).find((p) =>
        p.textContent?.includes('outside')
      )
      const listItems = Array.from(container?.querySelectorAll('[data-block-kind="list-item"]') ?? []).map((el) =>
        (el.textContent ?? '').trim()
      )
      return {
        outsideInList: Boolean(lastP?.closest('ul, ol, [data-block-kind="list-item"]')),
        hasOutsideParagraph: Boolean(lastP),
        listItems
      }
    })
    expect(domCheck.hasOutsideParagraph).toBe(true)
    expect(domCheck.outsideInList).toBe(false)
    expect(domCheck.listItems.some((t) => t.includes('outside'))).toBe(false)
    expect(domCheck.listItems.some((t) => t.includes('child'))).toBe(true)
    await expectNoRendererErrors(app)
  })
})
