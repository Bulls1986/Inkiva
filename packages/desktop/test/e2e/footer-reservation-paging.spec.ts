import { expect, test } from '@playwright/test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { launchWithMarkdown, waitForMenuReady } from './helpers'
import {
  LONG_REPORT,
  MEDIUM_REPORT,
  configureExportDialog,
  measurePdf,
  openExportDialog,
  runFooterReservationScenario,
  type Scenario
} from './footerReservationHelpers'

const PAGING_SCENARIOS: Scenario[] = [
  {
    name: 'margin6-f20',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    right: '版本 v1.0.0',
    fontPx: 20,
    marginBottomMm: 6,
    expectFooter: true
  },
  {
    name: 'long-3col',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料 机密等级：内部公开 版本 v1.0.0',
    left: '内部资料 机密等级：内部公开',
    right: '版本 v1.0.0 第 1 页',
    expectFooter: true
  },
  {
    name: 'landscape',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    landscape: true,
    expectFooter: true
  },
  {
    name: 'custom-paper',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    customSize: true,
    expectFooter: true
  },
  {
    name: 'no-footer',
    markdown: LONG_REPORT,
    footerType: 0,
    mainText: '',
    expectFooter: false
  }
]

test.describe.configure({ timeout: 600000 })

for (const scenario of PAGING_SCENARIOS) {
  test('footer reservation: ' + scenario.name, async() => {
    await runFooterReservationScenario(scenario)
  })
}

test('footer reservation: system print (.print-container) overrides printService.css', async() => {
  const launched = await launchWithMarkdown(MEDIUM_REPORT)
  const { app, page } = launched
  const dir = path.dirname(launched.filePath)
  const out = path.join(dir, 'footer-system-print.pdf')
  try {
    await waitForMenuReady(app)
    await app.evaluate(({ BrowserWindow }) => {
      const g = globalThis as unknown as { __inkivaCapturedPrintPdf?: number[] | null }
      g.__inkivaCapturedPrintPdf = null
      const win = BrowserWindow.getAllWindows()[0]
      ;(win.webContents as unknown as { print: unknown }).print = async(
        _opts: unknown,
        onDone?: (success: boolean, reason: string) => void
      ) => {
        try {
          const data = await win.webContents.printToPDF({ printBackground: true })
          g.__inkivaCapturedPrintPdf = Array.from(data)
          onDone?.(true, '')
        } catch (err) {
          onDone?.(false, String(err))
        }
      }
    })

    await openExportDialog(app, page, 'pdf')
    await configureExportDialog(page, {
      name: 'system-print',
      footerType: 1,
      mainText: '打印页脚 SYS-PRINT-FOOTER',
      marginBottomMm: 0,
      theme: 'academic',
      expectFooter: true
    })
    await page.locator('[data-testid="ec-nav-print"]').click()
    await page.locator('[data-testid="ec-print-footer-text"]').waitFor({ state: 'visible', timeout: 10000 })
    await page.locator('[data-testid="ec-print-footer-text"]').fill('打印页脚 SYS-PRINT-FOOTER')

    await page.locator('[data-testid="export-center-primary"]').click()
    await expect
      .poll(
        () =>
          app.evaluate(() => {
            const g = globalThis as unknown as { __inkivaCapturedPrintPdf?: number[] | null }
            return g.__inkivaCapturedPrintPdf ? g.__inkivaCapturedPrintPdf.length : 0
          }),
        { timeout: 90000 }
      )
      .toBeGreaterThan(0)
    const pdfBytes = await app.evaluate(() => {
      const g = globalThis as unknown as { __inkivaCapturedPrintPdf?: number[] | null }
      return g.__inkivaCapturedPrintPdf ?? []
    })
    fs.writeFileSync(out, Buffer.from(pdfBytes))

    const pages = await measurePdf(out, {
      expectFooter: true,
      leftMarginMm: 20,
      rightMarginMm: 20
    })
    const gaps = pages.map((p) => p.gap).filter((g): g is number => g !== null)
    const below1pt = pages.filter((p) => p.gap !== null && p.gap < 1).length
    const bottomOffsetPt =
      pages[0]?.footerTop != null ? +(pages[0].viewportHeight - pages[0].footerTop).toFixed(2) : null

    console.log(
      'SYSTEM-PRINT ' +
        JSON.stringify({
          pages: pages.length,
          minGap: gaps.length ? Math.min(...gaps) : null,
          pagesBelow1pt: below1pt,
          bottomOffsetPt,
          firstBorder: pages[0]?.border
        })
    )

    expect(pages.length).toBeGreaterThan(1)
    expect(gaps.length).toBe(pages.length)
    expect(below1pt).toBe(0)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1)
    // printService.css default is 15mm (42.5pt); overridden floor for 0mm/12px is 7mm (19.8pt).
    expect(bottomOffsetPt ?? 999).toBeLessThan(28)
    expect(pages[0].border.segmentCount).toBeGreaterThan(0)
    expect(pages[0].border.maxGap ?? 999).toBeLessThanOrEqual(0.5)
    expect(pages[0].border.coveredWidth).toBeGreaterThanOrEqual(pages[0].border.expectedWidth * 0.95)
  } finally {
    await app.close()
    fs.rmSync(out, { force: true })
  }
})
