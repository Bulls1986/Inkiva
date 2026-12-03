import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchWithMarkdown, waitForMenuReady, sendIpcToRenderer } from './helpers'

// Formal E2E geometry & cascade suite for @page PDF/print footers:
// - Measures real exported PDFs with pdfjs-dist (never hardcodes page counts)
// - Enforces body-to-footer gap >= 1pt across 50+ page Chinese docs
// - Verifies dynamic bottom-margin floor for small margins (0mm, 6mm)
// - Verifies full-width border-top continuity (gap <= 0.5pt) for 1-cell and 3-cell
// - Verifies system print (.print-container) @page cascade override of printService.css

const projectRoot = path.resolve(__dirname, '../..')

const buildReport = (chapters: number): string =>
  Array.from({ length: chapters }, (_, chapter) =>
    [
      '## 第 ' + (chapter + 1) + ' 节 长文检查',
      '',
      ...Array.from({ length: 12 }, (_, index) =>
        '第' +
          (chapter + 1) +
          '节第' +
          (index + 1) +
          '段正文，用于生成长文档并测量版面边界与页脚预留空间。' +
          '正文包含中文标点、数字 12345 与英文 words，分页随纸张与边距变化。'
      ),
      ''
    ].join('\n')
  ).join('\n')

const LONG_REPORT = buildReport(75)
const MEDIUM_REPORT = buildReport(18)

interface BorderMetrics {
  segmentCount: number
  spanStart: number | null
  spanEnd: number | null
  coveredWidth: number
  maxGap: number | null
  expectedWidth: number
}

interface PageGeometry {
  pageNumber: number
  viewportWidth: number
  viewportHeight: number
  gap: number | null
  footerTop: number | null
  footerBottom: number | null
  bodyBottom: number | null
  lastText: string | null
  border: BorderMetrics
}

const FOOTER_MARKERS = [
  '内部资料',
  '机密等级',
  '内部公开',
  '版本',
  'v1.0.0',
  '打印页脚',
  '左栏唯一',
  'LEFT-ONLY-FOOTER',
  'SYS-PRINT-FOOTER'
]

type Mat2D = [number, number, number, number, number, number]

const mulMat = (m1: Mat2D, m2: Mat2D): Mat2D => [
  m1[0] * m2[0] + m1[2] * m2[1],
  m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3],
  m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
  m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
]

const applyMat = (m: Mat2D, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5]
]

const unionIntervals = (
  intervals: Array<[number, number]>
): { coveredWidth: number, spanStart: number | null, spanEnd: number | null, maxGap: number | null } => {
  if (intervals.length === 0) {
    return { coveredWidth: 0, spanStart: null, spanEnd: null, maxGap: null }
  }
  const sorted = intervals
    .map(([a, b]): [number, number] => [Math.min(a, b), Math.max(a, b)])
    .sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = [sorted[0]]
  for (let i = 1; i < sorted.length; i += 1) {
    const [curStart, curEnd] = sorted[i]
    const prev = merged[merged.length - 1]
    if (curStart <= prev[1] + 0.05) {
      prev[1] = Math.max(prev[1], curEnd)
    } else {
      merged.push([curStart, curEnd])
    }
  }
  let maxGap = 0
  for (let i = 1; i < merged.length; i += 1) {
    maxGap = Math.max(maxGap, merged[i][0] - merged[i - 1][1])
  }
  const coveredWidth = merged.reduce((sum, [s, e]) => sum + (e - s), 0)
  return {
    coveredWidth: +coveredWidth.toFixed(2),
    spanStart: +merged[0][0].toFixed(2),
    spanEnd: +merged[merged.length - 1][1].toFixed(2),
    maxGap: +maxGap.toFixed(2)
  }
}

const measurePdf = async(
  file: string,
  opts: { expectFooter: boolean, leftMarginMm?: number, rightMarginMm?: number }
): Promise<PageGeometry[]> => {
  const pdfjs = await import(
    pathToFileURL(path.join(projectRoot, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href
  )
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    useSystemFonts: true,
    isEvalSupported: false
  }).promise
  const OPS = pdfjs.OPS
  const mmToPt = (mm: number): number => (mm * 72) / 25.4
  const pages: PageGeometry[] = []
  const isFooterMarker = (str: string): boolean => FOOTER_MARKERS.some((m) => str.includes(m))

  for (let index = 1; index <= doc.numPages; index += 1) {
    const page = await doc.getPage(index)
    const viewport = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    interface MeasuredTextItem {
      str: string
      x: number
      top: number
      bottom: number
    }
    const items: MeasuredTextItem[] = content.items
      .filter((item: { str?: string }) => !!item.str && item.str.trim() !== '')
      .map((item: { str: string, transform: number[], height?: number }) => {
        const bottom = viewport.height - item.transform[5]
        const h = item.height || 10
        return {
          str: item.str,
          x: item.transform[4] ?? 0,
          top: bottom - h,
          bottom
        }
      })

    // Aggregate text items that share a line baseline (|top_a - top_b| <= 2 or
    // |bottom_a - bottom_b| <= 2) so Linux font fallback splitting CJK/ASCII runs
    // on the same footer line still matches at line granularity without leaking
    // split glyphs into body measurements.
    const sortedByTop = [...items].sort((a, b) => a.top - b.top || a.x - b.x)
    interface TextLine {
      anchorTop: number
      anchorBottom: number
      items: MeasuredTextItem[]
      textNoSpace: string
      textSpaced: string
    }
    const lines: TextLine[] = []
    for (const item of sortedByTop) {
      const target = lines.find(
        (line) =>
          Math.abs(item.top - line.anchorTop) <= 2 ||
          Math.abs(item.bottom - line.anchorBottom) <= 2
      )
      if (target) {
        target.items.push(item)
      } else {
        lines.push({
          anchorTop: item.top,
          anchorBottom: item.bottom,
          items: [item],
          textNoSpace: '',
          textSpaced: ''
        })
      }
    }
    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x)
      line.textNoSpace = line.items.map((i) => i.str).join('')
      line.textSpaced = line.items.map((i) => i.str).join(' ')
    }

    const footerLines = opts.expectFooter
      ? lines.filter((line) => isFooterMarker(line.textNoSpace) || isFooterMarker(line.textSpaced))
      : []
    const footerLineSet = new Set(footerLines)
    const footer = footerLines.flatMap((line) => line.items)
    const footerTop = footer.length ? Math.min(...footer.map((i: { top: number }) => i.top)) : null
    const footerBottom = footer.length
      ? Math.max(...footer.map((i: { bottom: number }) => i.bottom))
      : null

    const body = lines
      .filter((line) => !footerLineSet.has(line))
      .flatMap((line) => line.items)
      .filter((item: { str: string, top: number, bottom: number }) => {
        if (isFooterMarker(item.str)) return false
        if (
          footerTop !== null &&
          footerBottom !== null &&
          item.top >= footerTop - 1 &&
          item.bottom <= footerBottom + 1
        ) {
          return false
        }
        return true
      })

    const bodyBottom = body.length
      ? Math.max(...body.map((i: { bottom: number }) => i.bottom))
      : null
    const last = body.length
      ? body.reduce((a, b) => (a.bottom > b.bottom ? a : b))
      : null

    const opList = await page.getOperatorList()
    const ctmStack: Mat2D[] = []
    let ctm: Mat2D = [1, 0, 0, 1, 0, 0]
    const viewportMat = viewport.transform as Mat2D
    const borderSegments: Array<[number, number]> = []

    const paintOps = new Set<number>([
      OPS.stroke,
      OPS.closeStroke,
      OPS.fill,
      OPS.eoFill,
      OPS.fillStroke,
      OPS.eoFillStroke,
      OPS.closeFillStroke,
      OPS.closeEOFillStroke
    ])

    for (let k = 0; k < opList.fnArray.length; k += 1) {
      const fn = opList.fnArray[k]
      const args = opList.argsArray[k]
      if (fn === OPS.save) {
        ctmStack.push([...ctm])
      } else if (fn === OPS.restore) {
        ctm = ctmStack.pop() ?? [1, 0, 0, 1, 0, 0]
      } else if (fn === OPS.transform && Array.isArray(args) && args.length === 6) {
        ctm = mulMat(ctm, args as Mat2D)
      } else if (fn === OPS.constructPath && Array.isArray(args)) {
        const subOp = args[0] as number
        const minMax = args[2] as number[] | null | undefined
        if (paintOps.has(fn === OPS.constructPath ? subOp : fn) && minMax && minMax.length === 4 && footerTop !== null) {
          const totalMat = mulMat(viewportMat, ctm)
          const p1 = applyMat(totalMat, minMax[0], minMax[1])
          const p2 = applyMat(totalMat, minMax[2], minMax[3])
          const vx1 = Math.min(p1[0], p2[0])
          const vx2 = Math.max(p1[0], p2[0])
          const vy1 = Math.min(p1[1], p2[1])
          const vy2 = Math.max(p1[1], p2[1])
          const segWidth = vx2 - vx1
          const segHeight = vy2 - vy1
          if (segHeight <= 4 && segWidth >= 20 && vy1 >= footerTop - 12 && vy2 <= footerTop + 4) {
            borderSegments.push([vx1, vx2])
          }
        }
      }
    }

    const union = unionIntervals(borderSegments)
    const leftMarginPt = mmToPt(opts.leftMarginMm ?? 15)
    const rightMarginPt = mmToPt(opts.rightMarginMm ?? 15)
    const expectedWidth = +(viewport.width - leftMarginPt - rightMarginPt).toFixed(2)

    pages.push({
      pageNumber: index,
      viewportWidth: +viewport.width.toFixed(2),
      viewportHeight: +viewport.height.toFixed(2),
      gap: footerTop !== null && bodyBottom !== null ? +(footerTop - bodyBottom).toFixed(2) : null,
      footerTop: footerTop !== null ? +footerTop.toFixed(2) : null,
      footerBottom: footerBottom !== null ? +footerBottom.toFixed(2) : null,
      bodyBottom: bodyBottom !== null ? +bodyBottom.toFixed(2) : null,
      lastText: last ? last.str.slice(0, 16) : null,
      border: {
        segmentCount: borderSegments.length,
        spanStart: union.spanStart,
        spanEnd: union.spanEnd,
        coveredWidth: union.coveredWidth,
        maxGap: union.maxGap,
        expectedWidth
      }
    })
  }

  if (typeof doc.destroy === 'function') await doc.destroy()
  return pages
}

interface Scenario {
  name: string
  markdown: string
  footerType: number
  mainText: string
  left?: string
  right?: string
  fontPx?: number
  marginBottomMm?: number
  theme?: 'academic' | 'default' | 'liber'
  headerFooterStyled?: boolean
  landscape?: boolean
  customSize?: boolean
  expectFooter: boolean
  expectBorder?: boolean
}

const SCENARIOS: Scenario[] = [
  {
    name: 'f12-3col',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    right: '第 1 页',
    expectFooter: true,
    expectBorder: false
  },
  {
    name: 'f20-3col',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    right: '第 1 页',
    fontPx: 20,
    expectFooter: true
  },
  {
    name: 'single-short-academic-border',
    markdown: LONG_REPORT,
    footerType: 1,
    mainText: '内部资料',
    theme: 'academic',
    expectFooter: true,
    expectBorder: true
  },
  {
    name: 'three-col-left-only-border',
    markdown: MEDIUM_REPORT,
    footerType: 2,
    mainText: '',
    left: '左栏唯一 LEFT-ONLY-FOOTER',
    right: '',
    headerFooterStyled: true,
    expectFooter: true,
    expectBorder: true
  },
  {
    name: 'margin0-f12',
    markdown: LONG_REPORT,
    footerType: 1,
    mainText: '内部资料',
    marginBottomMm: 0,
    headerFooterStyled: true,
    expectFooter: true,
    expectBorder: true
  },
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

const openExportDialog = async(
  app: ElectronApplication,
  page: Page,
  kind: 'pdf' | 'print'
): Promise<void> => {
  await page.waitForFunction(
    () =>
      (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
        .__inkiva_pdf_preview_ready__ === true,
    undefined,
    { timeout: 30000 }
  )
  await sendIpcToRenderer(app, 'mt::show-export-dialog', kind)
  if (kind === 'pdf') {
    await page.locator('[data-testid="pdf-preview-generate"]').waitFor({ state: 'visible', timeout: 15000 })
  } else {
    await page.locator('.print-settings-dialog .button-controlls .button-primary').waitFor({ state: 'visible', timeout: 15000 })
  }
}

const selectDropdownOption = async(
  page: Page,
  triggerLocator: ReturnType<Page['locator']>,
  optionFilter: { text?: RegExp, index?: number }
): Promise<void> => {
  await expect(page.locator('.el-select-dropdown:visible')).toHaveCount(0)
  await triggerLocator.click()
  const dropdown = page.locator('.el-select-dropdown:visible').last()
  await dropdown.waitFor({ state: 'visible', timeout: 10000 })
  if (optionFilter.text) {
    await dropdown.locator('.el-select-dropdown__item', { hasText: optionFilter.text }).click()
  } else if (optionFilter.index !== undefined) {
    await dropdown.locator('.el-select-dropdown__item').nth(optionFilter.index).click()
  }
  await expect(page.locator('.el-select-dropdown:visible')).toHaveCount(0)
}

const configureExportDialog = async(page: Page, scenario: Omit<Scenario, 'markdown'>) => {
  if (scenario.theme && scenario.theme !== 'default') {
    await page.getByRole('tab', { name: /Theme|主题/i }).click()
    const optionPattern = scenario.theme === 'academic' ? /Academic|学术/i : /Liber/i
    await selectDropdownOption(
      page,
      page.locator('.pref-select-item', { hasText: /Theme|主题/ }).locator('.el-select'),
      { text: optionPattern }
    )
  }

  if (scenario.landscape || scenario.customSize || scenario.marginBottomMm !== undefined) {
    await page.getByRole('tab', { name: /Page|页面/i }).click()
    if (scenario.landscape) {
      await page.locator('.orientation-segmented .segmented-option', { hasText: /Landscape|横向/i }).click()
    }
    if (scenario.customSize) {
      await selectDropdownOption(
        page,
        page.locator('.page-size-select .el-select'),
        { text: /Custom|自定义/i }
      )
      await page.locator('#export-pdf-page-width').fill('180')
      await page.locator('#export-pdf-page-height').fill('240')
      await page.locator('#export-pdf-page-height').blur()
    }
    if (scenario.marginBottomMm !== undefined) {
      const bottomInput = page.locator('#export-pdf-margin-bottom')
      await bottomInput.fill(String(scenario.marginBottomMm))
      await bottomInput.blur()
    }
  }

  await page.getByRole('tab', { name: /Header . Footer|页眉和页脚/i }).click()
  if (scenario.footerType !== 0) {
    await selectDropdownOption(
      page,
      page.locator('.pref-select-item', { hasText: /Footer type|页脚类型/ }).locator('.el-select'),
      { index: scenario.footerType }
    )
    if (scenario.footerType === 2) {
      const leftInput = page.locator('.pref-text-box-item', { hasText: /Left footer text|左页脚文本/ }).locator('input')
      await leftInput.fill(scenario.left ?? '')
      await leftInput.blur()
    }
    const centerInput = page.locator('.pref-text-box-item', { hasText: /Main footer text|主页脚文本/ }).locator('input')
    await centerInput.fill(scenario.mainText)
    await centerInput.blur()
    if (scenario.footerType === 2) {
      const rightInput = page.locator('.pref-text-box-item', { hasText: /Right footer text|右页脚文本/ }).locator('input')
      await rightInput.fill(scenario.right ?? '')
      await rightInput.blur()
    }
  }

  if (scenario.fontPx || scenario.headerFooterStyled !== undefined) {
    await page.locator('.pref-switch-item', { hasText: /Customize style|自定义样式/ }).locator('.el-switch').click()
    if (scenario.headerFooterStyled === false) {
      await page.locator('.pref-switch-item', { hasText: /Allow styled text|允许样式文本/ }).locator('.el-switch').click()
    }
    if (scenario.fontPx === 20) {
      await page.locator('.pref-range-item', { hasText: /Font size|字体大小/ }).locator('.el-slider__button').click({ force: true })
      await page.keyboard.press('End')
      await page.waitForTimeout(150)
    }
  }
}

test.describe.configure({ timeout: 600000 })

for (const scenario of SCENARIOS) {
  test('footer reservation: ' + scenario.name, async() => {
    const launched = await launchWithMarkdown(scenario.markdown)
    const { app, page } = launched
    const dir = path.dirname(launched.filePath)
    const out = path.join(dir, 'footer-' + scenario.name + '.pdf')
    try {
      await waitForMenuReady(app)
      await app.evaluate(async({ dialog }, savePath) => {
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
          canceled: false,
          filePath: savePath
        })
      }, out)
      await openExportDialog(app, page, 'pdf')
      await configureExportDialog(page, scenario)

      await page.locator('[data-testid="pdf-preview-generate"]').click()
      await expect
        .poll(
          () => page.locator('[data-testid="pdf-preview-status"]').getAttribute('data-status'),
          { timeout: 240000 }
        )
        .toBe('ready')
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(out), { timeout: 90000 }).toBe(true)

      const pages = await measurePdf(out, {
        expectFooter: scenario.expectFooter,
        leftMarginMm: 15,
        rightMarginMm: 15
      })
      const gaps = pages.map((p) => p.gap).filter((g): g is number => g !== null)
      const nullPages = pages
        .filter((p) => p.gap === null)
        .map((p) => ({
          pageNumber: p.pageNumber,
          footerTop: p.footerTop,
          bodyBottom: p.bodyBottom,
          lastText: p.lastText
        }))
      const below1pt = pages.filter((p) => p.gap !== null && p.gap < 1).length
      const firstBorder = pages[0]?.border

      console.log(
        'FOOTER-RESERVATION ' +
          JSON.stringify({
            scenario: scenario.name,
            pages: pages.length,
            minGap: gaps.length ? Math.min(...gaps) : null,
            pagesBelow1pt: below1pt,
            nullPages: scenario.expectFooter && nullPages.length ? nullPages : undefined,
            firstViewport: pages[0] ? `${pages[0].viewportWidth}x${pages[0].viewportHeight}` : null,
            firstBorder
          })
      )

      if (scenario.name === 'f12-3col') {
        expect(pages.length, 'long Chinese fixture should exceed 45 pages').toBeGreaterThanOrEqual(45)
      }
      if (scenario.landscape && pages[0]) {
        expect(pages[0].viewportWidth).toBeGreaterThan(pages[0].viewportHeight)
      }
      if (scenario.expectFooter) {
        const footerCount = pages.filter((p) => p.footerTop !== null).length
        const bodyCount = pages.filter((p) => p.bodyBottom !== null).length
        expect(footerCount, scenario.name + ': the footer must appear on every page').toBe(pages.length)
        expect(
          pages.slice(0, -1).every((p) => p.bodyBottom !== null),
          scenario.name + ': non-trailing pages must have body text'
        ).toBe(true)
        expect(gaps.length, scenario.name + ': every page with body text must have a measured gap').toBe(bodyCount)
        expect(below1pt, scenario.name + ': body text must stay at least 1pt above the footer').toBe(0)
        expect(Math.min(...gaps), scenario.name + ': minimum body-to-footer gap').toBeGreaterThanOrEqual(1)
        for (const p of pages) {
          expect(p.footerBottom ?? 0, scenario.name + ': footer must not clip past page bottom').toBeLessThanOrEqual(
            p.viewportHeight - 1
          )
        }
      } else {
        expect(gaps.length, 'no-footer export must not contain footer text').toBe(0)
      }

      if (scenario.expectBorder === true) {
        for (const p of pages) {
          expect(p.border.segmentCount, `${scenario.name} p${p.pageNumber}: border segment missing`).toBeGreaterThan(0)
          expect(p.border.maxGap ?? 999, `${scenario.name} p${p.pageNumber}: border gap`).toBeLessThanOrEqual(0.5)
          expect(
            p.border.coveredWidth,
            `${scenario.name} p${p.pageNumber}: border must span printable width`
          ).toBeGreaterThanOrEqual(p.border.expectedWidth * 0.95)
        }
      } else if (scenario.expectBorder === false) {
        for (const p of pages) {
          expect(p.border.segmentCount, `${scenario.name} p${p.pageNumber}: unexpected footer border`).toBe(0)
        }
      }
    } finally {
      await app.close()
      fs.rmSync(out, { force: true })
    }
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

    await openExportDialog(app, page, 'print')
    await configureExportDialog(page, {
      name: 'system-print',
      footerType: 1,
      mainText: '打印页脚 SYS-PRINT-FOOTER',
      marginBottomMm: 0,
      theme: 'academic',
      expectFooter: true
    })

    await page.locator('.print-settings-dialog .button-controlls .button-primary').click()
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
      leftMarginMm: 15,
      rightMarginMm: 15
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
