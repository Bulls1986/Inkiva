import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  launchElectron,
  launchWithMarkdown,
  waitForEditor,
  waitForMenuReady,
  sendIpcToRenderer,
  switchLanguage
} from './helpers'
import { compactPdfText } from '../../src/renderer/src/services/pageNumberLayoutCheck'

// P5 acceptance, read out of the saved PDF itself (text + geometry through
// PDF.js in this process):
//  - a menu-launched export starts with page numbers off and writes no line;
//  - with page numbers on, every page carries its own number and the real total,
//    and the number, the footer and the body stay on separate lines;
//  - a layout that cannot hold them apart keeps the PREVIOUS preview on screen,
//    shows a warning, cannot be saved and writes nothing — including when there
//    is no previous preview at all;
//  - correcting the settings and regenerating recovers;
//  - "Export Again" carries the page-number setting that was just saved and
//    still requires a freshly generated preview.

const projectRoot = path.resolve(__dirname, '../..')
const FOOTER_TEXT = '内部资料'

const ZH_REPORT = [
  '# 第一章 长文写作与本地文件',
  '',
  ...Array.from({ length: 14 }, (_, index) =>
    '这是第一章第' + (index + 1) + '段示例正文，用来填充分页并观察页脚与页码之间的真实间距。' +
      '作者在离线环境中维护普通 Markdown 文件，分页结果取决于纸张、边距与字体。'
  ),
  '',
  '# 第二章 交付前的逐页核对',
  '',
  ...Array.from({ length: 14 }, (_, index) =>
    '这是第二章第' + (index + 1) + '段示例正文，用来占满下一页并检查页码是否连续。' +
      '中文字体、标点与行距都参与分页计算。'
  ),
  '',
  '# 第三章 交付与归档',
  '',
  ...Array.from({ length: 14 }, (_, index) =>
    '这是第三章第' + (index + 1) + '段示例正文，用来占满末页，让最后一页也有页码。'
  ),
  ''
].join('\n')

const LONG_REPORT = Array.from({ length: 60 }, (_, chapter) =>
  [
    '## 第 ' + (chapter + 1) + ' 节 长文检查',
    '',
    ...Array.from({ length: 12 }, (_, index) =>
      '第' + (chapter + 1) + '节第' + (index + 1) + '段正文，用于生成长文档并测量版面检查的开销。' +
        '正文包含中文标点、数字 12345 与英文 words，分页随纸张和边距变化。'
    ),
    ''
  ].join('\n')
).join('\n')

const NUMBER_ROW_RE = /(\d+)\s*\/\s*(\d+)/
const FOOTER_MARKS = [
  FOOTER_TEXT,
  'Inkiva 0.7.0',
  'P5-DUAL-LEFT',
  'P5-DUAL-CENTER',
  'P5-DUAL-RIGHT',
  'P5-SYS-PRINT-FOOTER'
]

const normalizeCompactText = (value: string): string => compactPdfText(value)
const NORMALIZED_FOOTER_MARKS = FOOTER_MARKS.map((mark) => normalizeCompactText(mark))

interface Row { anchorTop: number, anchorBottom: number, top: number, bottom: number, x: number, text: string }

interface PageReport {
  index: number
  widthPt: number
  heightPt: number
  numberText: string | null
  current: number | null
  total: number | null
  numberTop: number | null
  numberBottom: number | null
  footerTop: number | null
  footerBottom: number | null
  footerText: string | null
  bodyBottom: number | null
  compactText: string
}

const readPdf = async(file: string): Promise<PageReport[]> => {
  const pdfjs = await import(
    pathToFileURL(path.join(projectRoot, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href
  )
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    useSystemFonts: true,
    isEvalSupported: false
  }).promise
  const pages: PageReport[] = []
  for (let index = 1; index <= doc.numPages; index += 1) {
    const page = await doc.getPage(index)
    const viewport = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    const items: Array<{ str: string, x: number, top: number, bottom: number }> = content.items
      .filter((item: { str?: string }) => !!item.str && item.str.trim() !== '')
      .map((item: { str: string, transform: number[], height?: number }) => ({
        str: item.str,
        x: item.transform[4] ?? 0,
        top: viewport.height - (item.transform[5] + (item.height || 0)),
        bottom: viewport.height - item.transform[5]
      }))
    items.sort((a, b) => a.top - b.top || a.x - b.x)
    const rows: Row[] = []
    for (const item of items) {
      let row = rows.find(
        (candidate) =>
          Math.abs(candidate.anchorTop - item.top) <= 2 ||
          Math.abs(candidate.anchorBottom - item.bottom) <= 2
      )
      if (!row) {
        row = {
          anchorTop: item.top,
          anchorBottom: item.bottom,
          top: item.top,
          bottom: item.bottom,
          x: item.x,
          text: ''
        }
        rows.push(row)
      }
      row.text += item.str
      row.top = Math.min(row.top, item.top)
      row.bottom = Math.max(row.bottom, item.bottom)
    }
    const bandStart = viewport.height * 0.92
    const numberRows = rows.filter(
      (row) =>
        row.top > bandStart &&
        normalizeCompactText(row.text).length <= 40 &&
        NUMBER_ROW_RE.test(normalizeCompactText(row.text))
    )
    const footerRows = rows.filter((row) => {
      const compact = normalizeCompactText(row.text)
      return NORMALIZED_FOOTER_MARKS.some((mark) => compact.includes(mark))
    })
    const used = new Set([...numberRows, ...footerRows])
    const bodyRows = rows.filter((row) => !used.has(row))
    const box = (input: Row[]) => input.length
      ? {
        top: Math.min(...input.map((row) => row.top)),
        bottom: Math.max(...input.map((row) => row.bottom))
      }
      : null
    const numberBox = box(numberRows)
    const footerBox = box(footerRows)
    const bodyBox = box(bodyRows)
    const match = numberRows.length
      ? NUMBER_ROW_RE.exec(normalizeCompactText(numberRows[0].text))
      : null
    pages.push({
      index,
      widthPt: viewport.width,
      heightPt: viewport.height,
      numberText: numberRows.length ? numberRows.map((row) => row.text.trim()).join(' | ') : null,
      current: match ? Number(match[1]) : null,
      total: match ? Number(match[2]) : null,
      numberTop: numberBox ? numberBox.top : null,
      numberBottom: numberBox ? numberBox.bottom : null,
      footerTop: footerBox ? footerBox.top : null,
      footerBottom: footerBox ? footerBox.bottom : null,
      footerText: footerRows.length ? footerRows.map((row) => row.text.trim()).join(' | ') : null,
      bodyBottom: bodyBox ? bodyBox.bottom : null,
      compactText: normalizeCompactText(rows.map((row) => row.text).join(''))
    })
  }
  if (typeof doc.destroy === 'function') await doc.destroy()
  return pages
}

const readStatus = async(page: Page): Promise<string> =>
  (await page
    .locator('[data-testid="pdf-preview-status"]')
    .getAttribute('data-status', { timeout: 2000 })
    .catch(() => null)) ?? 'unknown'

const readPageIndicator = async(page: Page): Promise<string> =>
  (await page.locator('.preview-page-indicator').textContent().catch(() => '')) ?? ''

const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
  await app.evaluate(async({ dialog }, savePath) => {
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
      canceled: false,
      filePath: savePath
    })
  }, targetPath)
}

const waitForExportReady = async(page: Page): Promise<void> => {
  await page.waitForFunction(
    () =>
      (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
        .__inkiva_pdf_preview_ready__ === true,
    undefined,
    { timeout: 30000 }
  )
}

const openFromMenu = async(app: ElectronApplication, page: Page): Promise<void> => {
  await waitForExportReady(page)
  await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
  await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
    state: 'visible',
    timeout: 15000
  })
}

const openHeaderFooterTab = async(page: Page): Promise<void> => {
  await page.getByRole('tab', { name: /Header . Footer|页眉和页脚/ }).click()
}

const setFooterType = async(page: Page, index: 0 | 1 | 2): Promise<void> => {
  await expect(page.locator('.el-select-dropdown:visible')).toHaveCount(0)
  await page.locator('.pref-select-item', { hasText: /Footer type|页脚类型/ })
    .locator('.el-select')
    .click()
  const dropdown = page.locator('.el-select-dropdown:visible').last()
  await dropdown.waitFor({ state: 'visible', timeout: 10000 })
  await dropdown.locator('.el-select-dropdown__item').nth(index).click()
  await expect(page.locator('.el-select-dropdown:visible')).toHaveCount(0)
}

const setSingleCellFooter = async(page: Page, text: string): Promise<void> => {
  await openHeaderFooterTab(page)
  await setFooterType(page, 1)
  const input = page.locator('.pref-text-box-item', { hasText: /Main footer text|主页脚文本/ })
    .locator('input')
  await input.fill(text)
  await input.blur()
}

/** Drive the header/footer font size slider to its maximum (20 px). */
const setMaxFooterFont = async(page: Page): Promise<void> => {
  await page.locator('.pref-switch-item', { hasText: /Customize style|自定义样式/ })
    .locator('.el-switch')
    .click()
  // Pointer clicks on the track are ignored by this slider; the knob responds to
  // the keyboard, so focus it and jump to the maximum.
  await page.locator('.el-slider__button').first().click({ force: true })
  await page.keyboard.press('End')
  await page.waitForTimeout(200)
  const label = await page.locator('.pref-range-item', { hasText: /Font size|字体大小/ }).innerText()
  expect(label.replace(/\s+/g, ' ')).toContain('20')
}

const setBottomMargin = async(page: Page, millimetres: number): Promise<void> => {
  await page.getByRole('tab', { name: /Page|页面/ }).click()
  const bottomMargin = page.locator('.margin-field', { hasText: /Bottom margin|下边距/i }).locator('input')
  await bottomMargin.fill(String(millimetres))
  await bottomMargin.blur()
}

const pageNumberSwitch = (page: Page) =>
  page.locator('.pref-switch-item', { hasText: /Show page numbers|显示页码/ }).locator('.el-switch')

const layoutWarning = (page: Page) => page.locator('[data-testid="pdf-preview-layout-warning"]')
const saveButton = (page: Page) => page.locator('[data-testid="pdf-preview-save"]')

const generate = async(page: Page): Promise<number> => {
  const started = Date.now()
  await page.evaluate(() => {
    const g = globalThis as typeof globalThis & {
      __p5GenObserver?: MutationObserver
      __p5GenDone?: boolean
    }
    g.__p5GenObserver?.disconnect()
    g.__p5GenDone = false
    const statusEl = document.querySelector('[data-testid="pdf-preview-status"]')
    if (!statusEl) {
      throw new Error('Missing [data-testid="pdf-preview-status"] element')
    }
    let sawGenerating = statusEl.getAttribute('data-status') === 'generating'
    const checkStatus = () => {
      const current = statusEl.getAttribute('data-status')
      if (current === 'generating') {
        sawGenerating = true
      } else if (sawGenerating && (current === 'ready' || current === 'failed' || current === 'stale')) {
        g.__p5GenDone = true
        g.__p5GenObserver?.disconnect()
      }
    }
    const observer = new MutationObserver(checkStatus)
    observer.observe(statusEl, { attributes: true, attributeFilter: ['data-status'] })
    g.__p5GenObserver = observer
  })
  await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]')
    .first()
    .click()
  await expect
    .poll(
      () => page.evaluate(() => (globalThis as { __p5GenDone?: boolean }).__p5GenDone === true),
      { timeout: 120000 }
    )
    .toBe(true)
  return Date.now() - started
}

const saveAndWait = async(page: Page, target: string): Promise<void> => {
  await saveButton(page).click()
  await expect.poll(() => fs.existsSync(target), { timeout: 30000 }).toBe(true)
}

test.describe.configure({ timeout: 300000 })

test.describe('P5 page numbers in the saved PDF', () => {
  test('off by default: no number line, footer and layout unchanged', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-off-'))
    const out = path.join(dir, 'off.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await expect(pageNumberSwitch(page)).not.toHaveClass(/is-checked/)
      await generate(page)
      await saveAndWait(page, out)

      const pages = await readPdf(out)
      expect(pages.length).toBeGreaterThanOrEqual(3)
      for (const report of pages) {
        expect(report.numberText, 'page ' + report.index + ' has no page number').toBeNull()
        expect(report.footerTop, 'page ' + report.index + ' keeps its footer').not.toBeNull()
      }
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('on: numbered from the first page to the last, three separate lines', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-on-'))
    const out = path.join(dir, 'on.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await generate(page)
      await pageNumberSwitch(page).click()
      await expect.poll(async() => readStatus(page), { timeout: 10000 }).toBe('stale')
      await expect(saveButton(page)).toBeDisabled()

      await generate(page)
      await saveAndWait(page, out)

      const pages = await readPdf(out)
      const total = pages.length
      expect(total).toBeGreaterThanOrEqual(3)
      for (const report of pages) {
        expect(report.current, 'page ' + report.index + ' current').toBe(report.index)
        expect(report.total, 'page ' + report.index + ' total').toBe(total)
        const fromEdge = report.heightPt - (report.numberBottom as number)
        expect(fromEdge).toBeGreaterThan(12)
        expect(fromEdge).toBeLessThan(22)
        expect(report.numberTop as number).toBeGreaterThan(report.footerBottom as number)
        expect(report.footerTop as number).toBeGreaterThan(report.bodyBottom as number)
      }
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('10 mm with footer + page number is blocked (Mode 1-B physical band); 14 mm and 16 mm save cleanly', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-margins-'))
    try {
      await waitForMenuReady(app)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await pageNumberSwitch(page).click()

      // In Mode 1-B both the @page footer (12px CJK line box) and Chromium's
      // fixed 9px footerTemplate (~6.03 mm from paper bottom) share the bottom
      // margin band, so 10 mm must be blocked instead of overlapping.
      const blockedOut = path.join(dir, 'margin-10.pdf')
      await stubSaveDialog(app, blockedOut)
      await setBottomMargin(page, 10)
      await openHeaderFooterTab(page)
      await generate(page)
      await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
      await expect(saveButton(page)).toBeDisabled()
      expect(fs.existsSync(blockedOut)).toBe(false)

      const measured: Record<string, unknown> = {}
      for (const margin of [14, 16]) {
        const out = path.join(dir, 'margin-' + margin + '.pdf')
        await stubSaveDialog(app, out)
        await setBottomMargin(page, margin)
        await openHeaderFooterTab(page)
        await generate(page)
        await expect(layoutWarning(page)).toHaveCount(0)
        await saveAndWait(page, out)
        const pages = await readPdf(out)
        measured[margin] = {
          numberTop: pages[0].numberTop,
          footerBottom: pages[0].footerBottom,
          footerTop: pages[0].footerTop,
          bodyBottom: pages[0].bodyBottom,
          gapNumberToFooter: (pages[0].numberTop as number) - (pages[0].footerBottom as number),
          gapFooterToBody: (pages[0].footerTop as number) - (pages[0].bodyBottom as number),
          fromEdge: pages[0].heightPt - (pages[0].numberBottom as number)
        }
        // Reopen for the next margin: a saved dialog closes.
        await openFromMenu(app, page)
      }
      console.log('P5-MARGINS ' + JSON.stringify(measured))
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a blocked layout keeps the previous preview, warns, and recovers', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-blocked-'))
    const out = path.join(dir, 'blocked.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await pageNumberSwitch(page).click()
      await generate(page)
      const readyIndicator = await readPageIndicator(page)
      expect(readyIndicator).not.toBe('')

      // 5 mm: the band collapses into the footer line.
      await setBottomMargin(page, 5)
      await openHeaderFooterTab(page)
      await generate(page)

      await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
      await expect(layoutWarning(page)).toHaveAttribute('data-problem', /number-touches-text|footer-overlaps-body|missing-number/)
      expect(await readStatus(page)).toBe('stale')
      // The old preview is still the one on screen.
      expect(await readPageIndicator(page)).toBe(readyIndicator)
      await expect(saveButton(page)).toBeDisabled()
      expect(fs.existsSync(out)).toBe(false)

      // Fixing the margin and regenerating recovers.
      await setBottomMargin(page, 20)
      await openHeaderFooterTab(page)
      await generate(page)
      await expect(layoutWarning(page)).toHaveCount(0)
      expect(await readStatus(page)).toBe('ready')
      await saveAndWait(page, out)
      const pages = await readPdf(out)
      expect(pages[0].current).toBe(1)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a blocked first generation has no preview to keep and still cannot save', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-first-'))
    const out = path.join(dir, 'first.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await setBottomMargin(page, 5)
      await openHeaderFooterTab(page)
      await pageNumberSwitch(page).click()
      await generate(page)

      await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
      // Opening the dialog schedules an initial auto-preview; if it finished before the user
      // turned on page numbers with a 5 mm margin, that prior preview is retained as 'stale',
      // otherwise the blocked first generation settles to 'failed'. Saving is blocked in both.
      expect(['failed', 'stale']).toContain(await readStatus(page))
      await expect(saveButton(page)).toBeDisabled()
      expect(fs.existsSync(out)).toBe(false)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('page numbers work without any footer', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-nofooter-'))
    const out = path.join(dir, 'nofooter.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await openHeaderFooterTab(page)
      await pageNumberSwitch(page).click()
      await generate(page)
      await expect(layoutWarning(page)).toHaveCount(0)
      await saveAndWait(page, out)
      const pages = await readPdf(out)
      expect(pages[0].current).toBe(1)
      expect(pages[0].total).toBe(pages.length)
      for (const report of pages) {
        expect(report.numberTop as number).toBeGreaterThan(report.bodyBottom as number)
      }
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a 20 px footer in CSS @page margin box stays clear of body and page number and saves cleanly', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-font20-'))
    const out = path.join(dir, 'font20.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await setMaxFooterFont(page)
      await pageNumberSwitch(page).click()
      await generate(page)

      await expect(layoutWarning(page)).toHaveCount(0)
      await saveAndWait(page, out)
      const pages = await readPdf(out)
      expect(pages.length).toBeGreaterThanOrEqual(3)
      for (const report of pages) {
        expect(report.footerTop).not.toBeNull()
        expect(report.bodyBottom).not.toBeNull()
        expect(report.numberTop).not.toBeNull()
        expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
        expect((report.numberTop as number) - (report.footerBottom as number)).toBeGreaterThanOrEqual(1)
      }
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('landscape paper keeps the number inside the margin', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-landscape-'))
    const out = path.join(dir, 'landscape.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await page.getByRole('tab', { name: /Page|页面/ }).click()
      await page.getByRole('radio', { name: /Landscape|横向/i }).click()
      await setSingleCellFooter(page, FOOTER_TEXT)
      await pageNumberSwitch(page).click()
      await generate(page)
      await saveAndWait(page, out)

      const pages = await readPdf(out)
      expect(pages[0].widthPt).toBeGreaterThan(pages[0].heightPt)
      expect(pages[0].current).toBe(1)
      expect(pages[0].total).toBe(pages.length)
      expect(pages[0].numberTop as number).toBeGreaterThan(pages[0].footerBottom as number)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('menu export starts with page numbers off; Export Again carries the saved setting', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-again-'))
    const out = path.join(dir, 'again.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await pageNumberSwitch(page).click()
      await generate(page)
      await saveAndWait(page, out)

      await openFromMenu(app, page)
      await openHeaderFooterTab(page)
      await expect(pageNumberSwitch(page)).not.toHaveClass(/is-checked/)
      await page.locator('[data-testid="pdf-preview-cancel"]').click()

      await sendIpcToRenderer(app, 'mt::export-again')
      await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({
        state: 'visible',
        timeout: 15000
      })
      await openHeaderFooterTab(page)
      await expect(pageNumberSwitch(page)).toHaveClass(/is-checked/)
      await expect(saveButton(page)).toBeDisabled()

      await generate(page)
      await saveAndWait(page, out)
      const pages = await readPdf(out)
      expect(pages[0].current).toBe(1)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  // With CSS @page footer margin boxes (P5 Mode 1-B), a real 50-page Chinese
  // document keeps body, user footer, and 9px page number cleanly separated on
  // every page and saves without triggering footer-overlaps-body.
  test('a real 50-page document: CSS @page footer prevents body overlap and saves with page numbers', async() => {
    const { app, page } = await launchWithMarkdown(LONG_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-50p-'))
    const out = path.join(dir, 'long.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await pageNumberSwitch(page).click()
      const elapsed = await generate(page)

      await expect(layoutWarning(page)).toHaveCount(0)
      await saveAndWait(page, out)
      const pages = await readPdf(out)
      const overlapping = pages.filter(
        (report) => report.footerTop !== null && report.bodyBottom !== null &&
          (report.footerTop as number) - (report.bodyBottom as number) < 1
      )
      console.log('P5-50P-GEOMETRY ' + JSON.stringify({
        generateAndCheckMs: elapsed,
        pages: pages.length,
        pagesWithBodyIntoFooter: overlapping.length,
        minBodyToFooterPt: Math.min(...pages.map((report) => (report.footerTop as number) - (report.bodyBottom as number)))
      }))
      expect(pages.length).toBeGreaterThanOrEqual(25)
      expect(overlapping.length).toBe(0)
      expect(pages[0].current).toBe(1)
      expect(pages[0].total).toBe(pages.length)
      expect(pages[pages.length - 1].current).toBe(pages.length)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('two-layer integration: 3-column styled footer + page numbers pass at 20 mm and block at 5 mm', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-dual-'))
    const okOut = path.join(dir, 'dual-20mm.pdf')
    const blockedOut = path.join(dir, 'dual-5mm.pdf')
    try {
      await waitForMenuReady(app)
      await stubSaveDialog(app, okOut)
      await openFromMenu(app, page)

      await openHeaderFooterTab(page)
      await setFooterType(page, 2)
      const leftInput = page.locator('.pref-text-box-item', { hasText: /Left footer text|左页脚文本/ }).locator('input')
      await leftInput.fill('P5-DUAL-LEFT')
      await leftInput.blur()
      const centerInput = page.locator('.pref-text-box-item', { hasText: /Main footer text|主页脚文本/ }).locator('input')
      await centerInput.fill('P5-DUAL-CENTER')
      await centerInput.blur()
      const rightInput = page.locator('.pref-text-box-item', { hasText: /Right footer text|右页脚文本/ }).locator('input')
      await rightInput.fill('P5-DUAL-RIGHT')
      await rightInput.blur()
      await pageNumberSwitch(page).click()

      await generate(page)
      await expect(layoutWarning(page)).toHaveCount(0)
      await saveAndWait(page, okOut)

      const pages = await readPdf(okOut)
      expect(pages.length).toBeGreaterThanOrEqual(3)
      const dualMetrics = pages.map((report) => ({
        page: report.index,
        gapFooterToBody: +((report.footerTop as number) - (report.bodyBottom as number)).toFixed(2),
        gapNumberToFooter: +((report.numberTop as number) - (report.footerBottom as number)).toFixed(2)
      }))
      console.log('P5-DUAL-LAYER ' + JSON.stringify(dualMetrics))
      for (const report of pages) {
        const compactFooter = normalizeCompactText(report.footerText ?? '')
        expect(compactFooter).toContain('P5-DUAL-LEFT')
        expect(compactFooter).toContain('P5-DUAL-CENTER')
        expect(compactFooter).toContain('P5-DUAL-RIGHT')
        expect(report.current).toBe(report.index)
        expect(report.total).toBe(pages.length)
        expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
        expect((report.numberTop as number) - (report.footerBottom as number)).toBeGreaterThanOrEqual(1)
      }

      // Narrow 5 mm must still be blocked when pageNumbers is on (no silent bottom-margin lift).
      await stubSaveDialog(app, blockedOut)
      await openFromMenu(app, page)
      await openHeaderFooterTab(page)
      await setFooterType(page, 2)
      await page.locator('.pref-text-box-item', { hasText: /Left footer text|左页脚文本/ }).locator('input').fill('P5-DUAL-LEFT')
      await page.locator('.pref-text-box-item', { hasText: /Main footer text|主页脚文本/ }).locator('input').fill('P5-DUAL-CENTER')
      await page.locator('.pref-text-box-item', { hasText: /Right footer text|右页脚文本/ }).locator('input').fill('P5-DUAL-RIGHT')
      await setBottomMargin(page, 5)
      await openHeaderFooterTab(page)
      await pageNumberSwitch(page).click()
      await generate(page)

      await expect(layoutWarning(page)).toBeVisible({ timeout: 10000 })
      await expect(saveButton(page)).toBeDisabled()
      expect(fs.existsSync(blockedOut)).toBe(false)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('system print path hides P5 switch and renders @page footer without interference', async() => {
    const { app, page } = await launchWithMarkdown(ZH_REPORT)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-print-'))
    const out = path.join(dir, 'print.pdf')
    const errFile = path.join(dir, 'print.error')
    try {
      await waitForMenuReady(app)
      await waitForExportReady(page)
      await app.evaluate(
        ({ BrowserWindow }, { pdfPath, errorPath }) => {
          const fsMain = (
            process as unknown as { getBuiltinModule?: (id: string) => typeof fs }
          ).getBuiltinModule?.('node:fs')
          if (!fsMain) throw new Error('process.getBuiltinModule("node:fs") unavailable')
          const win = BrowserWindow.getAllWindows()[0]
          win.webContents.once('render-process-gone', (_e, details) => {
            fsMain.writeFileSync(errorPath, `render-process-gone: ${details.reason}`, 'utf8')
          })
          ;(win.webContents as unknown as { print: unknown }).print = async(
            _opts: unknown,
            onDone?: (success: boolean, reason: string) => void
          ) => {
            try {
              const data = await win.webContents.printToPDF({ printBackground: true })
              const tmpPath = `${pdfPath}.tmp`
              fsMain.writeFileSync(tmpPath, data)
              fsMain.renameSync(tmpPath, pdfPath)
              onDone?.(true, '')
            } catch (err) {
              fsMain.writeFileSync(errorPath, String(err), 'utf8')
              onDone?.(false, String(err))
            }
          }
        },
        { pdfPath: out, errorPath: errFile }
      )

      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'print')
      await page.locator('.print-settings-dialog .button-controlls .button-primary').waitFor({
        state: 'visible',
        timeout: 15000
      })
      await setSingleCellFooter(page, 'P5-SYS-PRINT-FOOTER')
      await expect(pageNumberSwitch(page)).toHaveCount(0)

      await page.locator('.print-settings-dialog .button-controlls .button-primary').click()
      await expect
        .poll(() => fs.existsSync(out) || fs.existsSync(errFile), { timeout: 90000 })
        .toBe(true)
      if (fs.existsSync(errFile)) {
        throw new Error(fs.readFileSync(errFile, 'utf8'))
      }

      const pages = await readPdf(out)
      expect(pages.length).toBeGreaterThanOrEqual(3)
      for (const report of pages) {
        expect(report.numberText).toBeNull()
        expect(normalizeCompactText(report.footerText ?? '')).toContain('P5-SYS-PRINT-FOOTER')
        expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
      }
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('combined P5 + P6/P7: missing-image placeholders and automatic page numbers work together', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p5-missing-'))
    const vaultDir = path.join(dir, 'private-combined-vault')
    fs.mkdirSync(vaultDir, { recursive: true })
    const docPath = path.join(vaultDir, 'missing-with-numbers.md')
    const out = path.join(dir, 'missing-with-numbers.pdf')
    const combinedMd = [
      '# 缺图占位与自动页码联调',
      '',
      '![缺失示意图](missing-combined-diagram.png?token=SECRET_COMBINED_TOKEN)',
      '',
      ZH_REPORT
    ].join('\n')
    fs.writeFileSync(docPath, combinedMd, 'utf8')

    const { app, page } = await launchElectron([docPath], { waitForReady: false })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await stubSaveDialog(app, out)
      await openFromMenu(app, page)
      await setSingleCellFooter(page, FOOTER_TEXT)
      await pageNumberSwitch(page).click()
      await generate(page)

      await expect(page.locator('[data-testid="pdf-preview-status"]')).toHaveAttribute(
        'data-missing-count',
        '1'
      )
      await expect(page.locator('[data-testid="pdf-preview-missing-banner"]')).toBeVisible()
      await expect(layoutWarning(page)).toHaveCount(0)
      await expect(saveButton(page)).toBeEnabled()

      await saveAndWait(page, out)
      const pages = await readPdf(out)
      expect(pages.length).toBeGreaterThanOrEqual(3)
      const allCompact = pages.map((report) => report.compactText).join('')
      expect(allCompact).toContain('图片缺失')
      expect(allCompact).not.toContain('private-combined-vault')
      expect(allCompact).not.toContain('SECRET_COMBINED_TOKEN')

      for (const report of pages) {
        expect(report.current).toBe(report.index)
        expect(report.total).toBe(pages.length)
        expect(normalizeCompactText(report.footerText ?? '')).toContain(FOOTER_TEXT)
        expect((report.footerTop as number) - (report.bodyBottom as number)).toBeGreaterThanOrEqual(1)
        expect((report.numberTop as number) - (report.footerBottom as number)).toBeGreaterThanOrEqual(1)
      }
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
