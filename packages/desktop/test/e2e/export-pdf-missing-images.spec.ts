import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  launchElectron,
  sendIpcToRenderer,
  switchLanguage,
  waitForEditor,
  waitForMenuReady
} from './helpers'

// Formal Layer 4 E2E verification for P6/P7 missing-image placeholders (M01-M08).

const makeChunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcInput = Buffer.concat([typeBuf, data])
  let crc = 0xffffffff
  for (let i = 0; i < crcInput.length; i += 1) {
    crc ^= crcInput[i]
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/** Generate a minimal valid RGB PNG with explicit pixel dimensions (M01/M05). */
const createSolidPng = (width: number, height: number): Buffer => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB color type
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowBytes = 1 + width * 3
  const raw = Buffer.alloc(rowBytes * height)
  for (let y = 0; y < height; y += 1) {
    const base = y * rowBytes
    raw[base] = 0 // filter none
    for (let x = 0; x < width; x += 1) {
      raw[base + 1 + x * 3] = 0x2b
      raw[base + 1 + x * 3 + 1] = 0x6c
      raw[base + 1 + x * 3 + 2] = 0xb0
    }
  }
  const idat = zlib.deflateSync(raw)
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const extractPdfReport = async(pdfPath: string): Promise<{
  numPages: number
  text: string
  compactText: string
  hasOutlines: boolean
  firstMediaBox: [number, number, number, number] | null
}> => {
  const bytes = new Uint8Array(fs.readFileSync(pdfPath))
  const rawLatin1 = Buffer.from(bytes).toString('latin1')
  const boxMatch = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(
    rawLatin1
  )
  const firstMediaBox: [number, number, number, number] | null = boxMatch
    ? [Number(boxMatch[1]), Number(boxMatch[2]), Number(boxMatch[3]), Number(boxMatch[4])]
    : null

  const task = getDocument({ data: bytes, verbosity: 0 })
  const doc = await task.promise
  try {
    const outlines = await doc.getOutline()
    const texts: string[] = []
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo)
      const content = await page.getTextContent()
      const line = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
      texts.push(line)
      page.cleanup()
    }
    const text = texts.join('\n')
    return {
      numPages: doc.numPages,
      text,
      compactText: text.normalize('NFKC').replace(/\s+/g, ''),
      hasOutlines: Boolean(outlines && outlines.length > 0) || rawLatin1.includes('/Outlines'),
      firstMediaBox
    }
  } finally {
    await task.destroy()
  }
}

const findPdfAnchorPositions = async(
  pdfPath: string,
  anchors: string[]
): Promise<{ numPages: number, positions: Record<string, { page: number, y: number }> }> => {
  const bytes = new Uint8Array(fs.readFileSync(pdfPath))
  const task = getDocument({ data: bytes, verbosity: 0 })
  const doc = await task.promise
  try {
    const positions: Record<string, { page: number, y: number }> = {}
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue
        const y = +(viewport.height - item.transform[5]).toFixed(2)
        for (const anchor of anchors) {
          if (!positions[anchor] && item.str.includes(anchor)) {
            positions[anchor] = { page: pageNo, y }
          }
        }
      }
      page.cleanup()
    }
    return { numPages: doc.numPages, positions }
  } finally {
    await task.destroy()
  }
}

const measurePdfBoxRects = async(
  pdfPath: string
): Promise<Array<{ width: number, height: number }>> => {
  const bytes = new Uint8Array(fs.readFileSync(pdfPath))
  const task = getDocument({ data: bytes, verbosity: 0 })
  const doc = await task.promise
  try {
    const boxes: Array<{ width: number, height: number }> = []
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
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo)
      const viewport = page.getViewport({ scale: 1 })
      const opList = await page.getOperatorList()
      const ctmStack: Mat2D[] = []
      let ctm: Mat2D = [1, 0, 0, 1, 0, 0]
      const vpMat = viewport.transform as Mat2D
      for (let i = 0; i < opList.fnArray.length; i += 1) {
        const fn = opList.fnArray[i]
        const args = opList.argsArray[i]
        if (fn === OPS.save) ctmStack.push([...ctm])
        else if (fn === OPS.restore) ctm = ctmStack.pop() ?? [1, 0, 0, 1, 0, 0]
        else if (fn === OPS.transform && Array.isArray(args) && args.length === 6) {
          ctm = mulMat(ctm, args as Mat2D)
        } else if (fn === OPS.constructPath && Array.isArray(args)) {
          const minMax = args[2] as number[] | null | undefined
          if (minMax && minMax.length === 4) {
            const total = mulMat(vpMat, ctm)
            const p1 = applyMat(total, minMax[0], minMax[1])
            const p2 = applyMat(total, minMax[2], minMax[3])
            const w = +(Math.abs(p2[0] - p1[0])).toFixed(2)
            const h = +(Math.abs(p2[1] - p1[1])).toFixed(2)
            if (w >= 200 && h >= 25 && h <= 80) {
              boxes.push({ width: w, height: h })
            }
          }
        }
      }
      page.cleanup()
    }
    return boxes
  } finally {
    await task.destroy()
  }
}

const setContentViewport = async(
  app: ElectronApplication,
  width: number,
  height: number
): Promise<void> => {
  await app.evaluate(
    async({ BrowserWindow }, size) => {
      const win =
        BrowserWindow.getAllWindows().find((w) => w.isVisible()) ?? BrowserWindow.getAllWindows()[0]
      if (!win) throw new Error('No window found')
      win.setMinimumSize(260, 360)
      win.setContentSize(size.width, size.height)
    },
    { width, height }
  )
}

const openPdfDialog = async(app: ElectronApplication, page: Page): Promise<void> => {
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (globalThis as { __inkiva_pdf_preview_ready__?: boolean }).__inkiva_pdf_preview_ready__
        ),
      { timeout: 30000 }
    )
    .toBe(true)
  await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
  await expect(page.locator('.print-settings-dialog .el-dialog')).toBeVisible({ timeout: 10000 })
}

const readStatus = async(page: Page): Promise<string> =>
  (await page
    .locator('[data-testid="pdf-preview-status"]')
    .getAttribute('data-status')
    .catch(() => null)) ?? 'unknown'

const generate = async(page: Page): Promise<void> => {
  const btn = page
    .locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]')
    .first()
  await btn.click()
  await expect.poll(() => readStatus(page), { timeout: 60000 }).toBe('ready')
}

const stubSaveDialog = async(
  app: ElectronApplication,
  result: { canceled: boolean, filePath?: string }
): Promise<void> => {
  await app.evaluate(async({ dialog }, res) => {
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => res
  }, result)
}

const hiddenWindowCount = async(app: ElectronApplication): Promise<number> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter((win) => !win.isVisible()).length
  )

const contrastRatio = (fg: [number, number, number], bg: [number, number, number]): number => {
  const rel = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const lum = (rgb: [number, number, number]) =>
    0.2126 * rel(rgb[0]) + 0.7152 * rel(rgb[1]) + 0.0722 * rel(rgb[2])
  const l1 = lum(fg)
  const l2 = lum(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const parseRgbString = (raw: string): [number, number, number, number] => {
  const nums = raw.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 1]
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 1]
}

test.describe.configure({ timeout: 240000 })

test.describe('P6/P7 missing-image placeholders M01-M08', () => {
  test('M01/M04/M05/M08: multi-page Chinese report, dimension priority, restart persistence, layout change & store degradation', async() => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p6p7-m01-'))
    const userDataDir = path.join(rootDir, 'user-data')
    const docsDir = path.join(rootDir, 'workspace-secret-folder')
    const outPdf1 = path.join(rootDir, 'phase1.pdf')
    const outPdf2 = path.join(rootDir, 'phase2.pdf')
    fs.mkdirSync(userDataDir, { recursive: true })
    fs.mkdirSync(docsDir, { recursive: true })

    fs.writeFileSync(path.join(docsDir, 'linked.png'), createSolidPng(180, 90))
    fs.writeFileSync(path.join(docsDir, 'single-width.png'), createSolidPng(300, 150))
    fs.writeFileSync(path.join(docsDir, 'huge-wide.png'), createSolidPng(2200, 550))
    fs.writeFileSync(path.join(docsDir, 'html-bilateral.png'), createSolidPng(240, 120))
    fs.writeFileSync(path.join(docsDir, 'editor-only.png'), createSolidPng(420, 210))
    fs.writeFileSync(path.join(docsDir, 'dup-context.png'), createSolidPng(260, 130))

    const longBody = Array.from(
      { length: 24 },
      (_, i) =>
        `## 第 ${i + 1} 节 实验与归档记录\n\n第 ${i + 1} 段用于验证真实多页中文排版、标题书签生成及缺图占位在跨页正文之间的稳定性。`
    ).join('\n\n')

    const tableRows = Array.from(
      { length: 28 },
      (_, i) => `| 项目 ${i + 1} | 阶段状态 ${i + 1} | 跨页表格检查字段 ${i + 1} |`
    ).join('\n')

    const docPath = path.join(docsDir, 'long-report.md')
    const markdown = [
      '# 长期测试报告：多页图文与缺图恢复',
      '',
      '![编辑器解码后即删除](editor-only.png)',
      '',
      '## 第一部分 图表与外链',
      '',
      '[![外链图](linked.png)](https://example.com/chart-detail)',
      '',
      '<img src="html-bilateral.png" alt="双边声明图表" width="240" height="120">',
      '',
      '<img src="single-width.png" alt="仅声明宽图" width="320">',
      '',
      '<img src="single-no-ratio.png" alt="单边缺比例图" width="320">',
      '',
      '![超宽横图](huge-wide.png)',
      '',
      '重复上下文 ![重名图](dup-context.png) 验证歧义控制。',
      '',
      '重复上下文 ![重名图](dup-context.png) 验证歧义控制。',
      '',
      '![一直缺失的图](never-existed.png)',
      '',
      '## 第二部分 跨页数据表',
      '',
      '| 编号 | 状态 | 说明 |',
      '| --- | --- | --- |',
      tableRows,
      '',
      longBody,
      ''
    ].join('\n')
    fs.writeFileSync(docPath, markdown, 'utf8')

    // Phase 1: launch, wait for editor image decoding, remove editor-only.png BEFORE first PDF export.
    const app1Res = await launchElectron([docPath], { userDataDir, waitForReady: false })
    try {
      await waitForEditor(app1Res.page)
      await waitForMenuReady(app1Res.app)
      await switchLanguage(app1Res.app, 'zh-CN')

      // Wait for editor images (including editor-only.png) to decode into the dimension store before deleting.
      await expect
        .poll(
          () =>
            app1Res.page.evaluate(() => {
              const img = document.querySelector('img[src*="editor-only.png"]') as HTMLImageElement | null
              return Boolean(img && img.complete && img.naturalWidth === 420)
            }),
          { timeout: 20000 }
        )
        .toBe(true)
      const storeJsonPath = path.join(userDataDir, 'pdf-image-dimensions.json')
      await expect
        .poll(() => fs.existsSync(storeJsonPath), { timeout: 20000 })
        .toBe(true)
      await app1Res.page.waitForTimeout(800)

      // Delete editor-only.png and one duplicate BEFORE first PDF preview.
      fs.rmSync(path.join(docsDir, 'editor-only.png'), { force: true })

      await openPdfDialog(app1Res.app, app1Res.page)
      await app1Res.page.getByRole('tab', { name: /页眉|Header/ }).click()
      await expect(app1Res.page.locator('#pane-header .el-select').first()).toBeVisible()

      await generate(app1Res.page)

      // Verify banner reports missing images and marks editor-only as knownSize vs never-existed as compact.
      await expect(app1Res.page.locator('[data-testid="pdf-preview-missing-banner"]')).toBeVisible()
      const items1 = await app1Res.page
        .locator('[data-testid="pdf-missing-image-item"]')
        .evaluateAll((els) =>
          els.map((el) => ({
            text: el.textContent ?? '',
            knownSize: el.getAttribute('data-known-size'),
            layoutKind: el.getAttribute('data-layout-kind')
          }))
        )
      expect(items1.length).toBe(3)
      const editorOnlyItem = items1.find((it) => it.text.includes('editor-only.png'))
      const singleNoRatioItem = items1.find((it) => it.text.includes('single-no-ratio.png'))
      const neverItem = items1.find((it) => it.text.includes('never-existed.png'))
      expect(editorOnlyItem?.knownSize).toBe('true')
      // QA-P2-2: M05 single-side width declaration WITHOUT reliable natural ratio must fall back to compact placeholder.
      expect(singleNoRatioItem?.knownSize).toBe('false')
      expect(neverItem?.knownSize).toBe('false')

      await stubSaveDialog(app1Res.app, { canceled: false, filePath: outPdf1 })
      await app1Res.page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(outPdf1), { timeout: 30000 }).toBe(true)

      const report1 = await extractPdfReport(outPdf1)
      expect(report1.numPages).toBeGreaterThanOrEqual(3)
      expect(report1.hasOutlines).toBe(true)
      expect(report1.compactText).toContain('图片缺失')
      // Privacy check M08: local workspace folder path never leaks into saved PDF.
      expect(report1.text).not.toContain('workspace-secret-folder')
      expect(report1.compactText).not.toContain('workspace-secret-folder')
      expect(await hiddenWindowCount(app1Res.app)).toBe(0)
    } finally {
      await app1Res.app.close()
    }

    // M08 store file inspection after clean quit flush.
    const storeJsonPath = path.join(userDataDir, 'pdf-image-dimensions.json')
    expect(fs.existsSync(storeJsonPath)).toBe(true)
    const rawStore = fs.readFileSync(storeJsonPath, 'utf8')
    expect(rawStore).not.toContain('workspace-secret-folder')
    expect(rawStore).not.toContain('single-width.png')
    expect(rawStore).not.toContain('long-report.md')
    expect(rawStore).not.toContain('https://example.com')

    // Phase 2: delete images that were rendered in Phase 1 PDF, restart with SAME userDataDir, and verify persistence.
    fs.rmSync(path.join(docsDir, 'single-width.png'), { force: true })
    fs.rmSync(path.join(docsDir, 'huge-wide.png'), { force: true })
    fs.rmSync(path.join(docsDir, 'html-bilateral.png'), { force: true })

    const app2Res = await launchElectron([docPath], { userDataDir, waitForReady: false })
    try {
      await waitForEditor(app2Res.page)
      await waitForMenuReady(app2Res.app)
      await switchLanguage(app2Res.app, 'zh-CN')
      await openPdfDialog(app2Res.app, app2Res.page)
      await generate(app2Res.page)

      const items2 = await app2Res.page
        .locator('[data-testid="pdf-missing-image-item"]')
        .evaluateAll((els) =>
          els.map((el) => ({
            text: el.textContent ?? '',
            knownSize: el.getAttribute('data-known-size')
          }))
        )
      // html-bilateral, single-width, huge-wide, editor-only => knownSize=true; never-existed => false
      expect(items2.find((i) => i.text.includes('html-bilateral.png'))?.knownSize).toBe('true')
      expect(items2.find((i) => i.text.includes('single-width.png'))?.knownSize).toBe('true')
      expect(items2.find((i) => i.text.includes('huge-wide.png'))?.knownSize).toBe('true')
      expect(items2.find((i) => i.text.includes('editor-only.png'))?.knownSize).toBe('true')
      expect(items2.find((i) => i.text.includes('never-existed.png'))?.knownSize).toBe('false')

      // Change margins (triggers new layoutSignature recalculation) -> preview refreshes cleanly without overflow.
      await app2Res.page.getByRole('tab', { name: '页面' }).click()
      const leftMargin = app2Res.page.getByRole('spinbutton', { name: /左边距/ })
      await leftMargin.fill('35')
      await leftMargin.blur()
      await expect.poll(() => readStatus(app2Res.page), { timeout: 10000 }).toBe('stale')
      await generate(app2Res.page)

      await stubSaveDialog(app2Res.app, { canceled: false, filePath: outPdf2 })
      await app2Res.page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(outPdf2), { timeout: 30000 }).toBe(true)
      const report2 = await extractPdfReport(outPdf2)
      expect(report2.numPages).toBeGreaterThanOrEqual(3)
    } finally {
      await app2Res.app.close()
    }

    // Phase 3: corrupt/delete dimension store and confirm graceful unknown-size degradation (no crash).
    fs.writeFileSync(storeJsonPath, '{corrupted json', 'utf8')
    const app3Res = await launchElectron([docPath], { userDataDir, waitForReady: false })
    try {
      await waitForEditor(app3Res.page)
      await waitForMenuReady(app3Res.app)
      await switchLanguage(app3Res.app, 'zh-CN')
      await openPdfDialog(app3Res.app, app3Res.page)
      await generate(app3Res.page)
      const items3 = await app3Res.page
        .locator('[data-testid="pdf-missing-image-item"]')
        .evaluateAll((els) =>
          els.map((el) => ({
            text: el.textContent ?? '',
            knownSize: el.getAttribute('data-known-size')
          }))
        )
      // Explicit bilateral declaration still knows its size; undeclared persisted records degrade cleanly to compact.
      expect(items3.find((i) => i.text.includes('html-bilateral.png'))?.knownSize).toBe('true')
      expect(items3.find((i) => i.text.includes('huge-wide.png'))?.knownSize).toBe('false')
    } finally {
      await app3Res.app.close()
      fs.rmSync(rootDir, { recursive: true, force: true })
    }
  })

  test('M02/M06/UI: block vs inline same-file placeholders, secret-safe labels, cancel/failure retry, Light/Dark/Paper WCAG & 760px responsive', async() => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p6p7-m02-'))
    const docDir = path.join(rootDir, 'private-project-dir')
    const outPdf = path.join(rootDir, 'm02-export.pdf')
    const badDirTarget = path.join(rootDir, 'dir-not-writable.pdf')
    fs.mkdirSync(docDir, { recursive: true })
    fs.mkdirSync(badDirTarget, { recursive: true })

    const docPath = path.join(docDir, 'inline-and-block.md')
    const md = [
      '# 缺图外观与保存链路',
      '',
      '![块级缺图](missing-dual.png?token=TOP_SECRET_123)',
      '',
      '行首正文 ![行内缺图](missing-dual.png) 行尾继续，保证不会整段换行留大空白。',
      '',
      '![无效Data图](data:image/png;base64,NOT_VALID_BASE64_PAYLOAD_SECRET)',
      '',
      '![损坏路径图](file:///C:/Users/secret-account/vault/hidden-photo.png)',
      ''
    ].join('\n')
    fs.writeFileSync(docPath, md, 'utf8')

    const { app, page } = await launchElectron([docPath], {
      waitForReady: false,
      electronSwitches: ['--force-device-scale-factor=1']
    })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await setContentViewport(app, 960, 700)
      await openPdfDialog(app, page)
      await generate(page)

      // 4 missing image references (block + inline sharing missing-dual.png, bad data:, missing local file).
      await expect(page.locator('[data-testid="pdf-preview-status"]')).toHaveAttribute(
        'data-missing-count',
        '4'
      )
      await expect(page.locator('[data-testid="pdf-preview-missing-banner"]')).toBeVisible()
      await expect(
        page.locator('[data-testid="pdf-preview-missing-pagination-note"]')
      ).toBeVisible()

      const items = await page
        .locator('[data-testid="pdf-missing-image-item"]')
        .evaluateAll((els) =>
          els.map((el) => ({
            text: el.textContent ?? '',
            layoutKind: el.getAttribute('data-layout-kind'),
            knownSize: el.getAttribute('data-known-size')
          }))
        )
      expect(items.length).toBe(4)
      expect(items.filter((i) => i.layoutKind === 'block').length).toBeGreaterThanOrEqual(2)
      expect(items.filter((i) => i.layoutKind === 'inline').length).toBe(1)

      // Privacy & safety M02/M08: no secret path, no token query, no base64 payload in UI.
      const bannerText = await page.locator('[data-testid="pdf-preview-missing-banner"]').innerText()
      expect(bannerText).not.toContain('TOP_SECRET_123')
      expect(bannerText).not.toContain('secret-account')
      expect(bannerText).not.toContain('NOT_VALID_BASE64_PAYLOAD_SECRET')

      // Check WCAG AA (>= 4.5:1) across Light / Dark / Paper appearances.
      for (const theme of ['light', 'dark', 'paper'] as const) {
        await sendIpcToRenderer(app, 'mt::user-preference', { theme })
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.getAttribute('data-inkiva-appearance'))
          )
          .toBe(theme)

        const colors = await page.evaluate(() => {
          const banner = document.querySelector('.preview-missing-banner') as HTMLElement | null
          const summary = document.querySelector('.preview-missing-summary') as HTMLElement | null
          const dialog = document.querySelector('.print-settings-dialog .el-dialog') as HTMLElement | null
          const footerTitle = document.querySelector(
            '.footer-status-title.is-warning'
          ) as HTMLElement | null
          const footerDetail = document.querySelector(
            '.footer-status-detail'
          ) as HTMLElement | null
          return {
            summaryFg: summary ? getComputedStyle(summary).color : '',
            bannerBg: banner ? getComputedStyle(banner).backgroundColor : '',
            dialogBg: dialog ? getComputedStyle(dialog).backgroundColor : '',
            footerFg: footerTitle ? getComputedStyle(footerTitle).color : '',
            footerDetailFg: footerDetail ? getComputedStyle(footerDetail).color : ''
          }
        })
        const dlgBg = parseRgbString(colors.dialogBg)
        const bBg = parseRgbString(colors.bannerBg)
          // Blend banner alpha over dialog background cleanly.
        const a = bBg[3]
        const effBg: [number, number, number] = [
          Math.round(bBg[0] * a + dlgBg[0] * (1 - a)),
          Math.round(bBg[1] * a + dlgBg[1] * (1 - a)),
          Math.round(bBg[2] * a + dlgBg[2] * (1 - a))
        ]
        const summaryFg = parseRgbString(colors.summaryFg)
        const footerFg = parseRgbString(colors.footerFg)
        const detailFg = parseRgbString(colors.footerDetailFg)
        expect(
          contrastRatio([summaryFg[0], summaryFg[1], summaryFg[2]], effBg),
          `banner contrast in ${theme}`
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrastRatio([footerFg[0], footerFg[1], footerFg[2]], [dlgBg[0], dlgBg[1], dlgBg[2]]),
          `footer warning contrast in ${theme}`
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrastRatio([detailFg[0], detailFg[1], detailFg[2]], [dlgBg[0], dlgBg[1], dlgBg[2]]),
          `footer detail contrast (UI-P1-2) in ${theme}`
        ).toBeGreaterThanOrEqual(4.5)
      }
      await sendIpcToRenderer(app, 'mt::user-preference', { theme: 'light' })

      // UI-P1-1: regular two-column viewports (879x598 & 761x600) with missing banner must NOT clip .preview-controls
      for (const vp of [
        { width: 879, height: 598 },
        { width: 761, height: 600 }
      ]) {
        await setContentViewport(app, vp.width, vp.height)
        await expect
          .poll(async() => {
            const layout = await page.evaluate(() => {
              const dlg = document.querySelector('.print-settings-dialog .el-dialog')
              const previewCol = document.querySelector('.dialog-preview')
              const controls = document.querySelector('.preview-controls')
              if (!dlg || !previewCol || !controls) return null
              const dr = dlg.getBoundingClientRect()
              const pr = previewCol.getBoundingClientRect()
              const cr = controls.getBoundingClientRect()
              return {
                controlsHeight: cr.height,
                fitsPreviewCol: cr.bottom <= pr.bottom + 1,
                fitsDialog: cr.bottom <= dr.bottom + 1,
                fitsViewport: cr.bottom <= window.innerHeight + 1
              }
            })
            return layout
          })
          .toMatchObject({
            fitsPreviewCol: true,
            fitsDialog: true,
            fitsViewport: true
          })
      }

      // Responsive 760px, 390px & 320px check with missing banner visible -> zero overflow & UI-P1-3 narrow wrapping.
      for (const vp of [
        { width: 760, height: 640 },
        { width: 390, height: 780 },
        { width: 320, height: 560 }
      ]) {
        await setContentViewport(app, vp.width, vp.height)
        await expect(page.locator('[data-testid="pdf-jump-settings"]')).toBeVisible()
        await expect
          .poll(async() => {
            const m = await page.evaluate(() => {
              const dlg = document.querySelector('.print-settings-dialog .el-dialog') as HTMLElement | null
              return {
                docOverflow: document.documentElement.scrollWidth > window.innerWidth,
                dlgOverflow: dlg ? dlg.scrollWidth > dlg.clientWidth + 1 : true
              }
            })
            return m.docOverflow || m.dlgOverflow
          })
          .toBe(false)
        if (vp.width <= 390) {
          const itemGeometry = await page.evaluate(() => {
            const item = document.querySelector('.preview-missing-item')
            const name = item?.querySelector('.preview-missing-name')
            const tag = item?.querySelector('.preview-missing-tag')
            if (!item || !name || !tag) return null
            const nr = name.getBoundingClientRect()
            const tr = tag.getBoundingClientRect()
            return {
              nameWidth: nr.width,
              tagWidth: tr.width,
              wrappedOrReadable: nr.width >= 100 && tr.right <= item.getBoundingClientRect().right + 1
            }
          })
          expect(itemGeometry?.wrappedOrReadable, `narrow ${vp.width}px missing-item readability`).toBe(true)
        }
      }
      await setContentViewport(app, 960, 700)

      // Cancel in native save dialog -> zero write, warning kept.
      await stubSaveDialog(app, { canceled: true })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect(page.locator('.print-settings-dialog .el-dialog')).toBeVisible({ timeout: 10000 })
      expect(fs.existsSync(outPdf)).toBe(false)
      await expect(page.locator('[data-testid="pdf-preview-missing-banner"]')).toBeVisible()

      // Write failure -> keeps preview & missing warning, then retry succeeds with exact SHA-256 and toast count.
      await stubSaveDialog(app, { canceled: false, filePath: badDirTarget })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect(page.locator('[data-testid="pdf-preview-error"]')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('[data-testid="pdf-preview-missing-banner"]')).toBeVisible()

      const expectedHash = await page.evaluate(
        () => (window as { __inkiva_pdf_preview_hash__?: string }).__inkiva_pdf_preview_hash__ ?? ''
      )
      expect(expectedHash).toHaveLength(64)

      await stubSaveDialog(app, { canceled: false, filePath: outPdf })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(outPdf), { timeout: 30000 }).toBe(true)

      const actualHash = createHash('sha256').update(fs.readFileSync(outPdf)).digest('hex')
      expect(actualHash).toBe(expectedHash)

      // M06 toast notification shows exact written placeholder count (4).
      await expect(page.locator('.mt-notification')).toContainText('4 处缺图', { timeout: 10000 })

      // Verify privacy inside saved PDF bytes too.
      const pdfReport = await extractPdfReport(outPdf)
      expect(pdfReport.text).not.toContain('TOP_SECRET_123')
      expect(pdfReport.compactText).not.toContain('TOP_SECRET_123')
      expect(pdfReport.text).not.toContain('secret-account')
      expect(pdfReport.compactText).not.toContain('secret-account')
      expect(pdfReport.text).not.toContain('NOT_VALID_BASE64_PAYLOAD_SECRET')
      expect(pdfReport.compactText).not.toContain('NOT_VALID_BASE64_PAYLOAD_SECRET')
      expect(pdfReport.compactText).toContain('行首正文')
      expect(pdfReport.compactText).toContain('行尾继续')

      // QA-P2-3: unknown block placeholder draws a compact ~2-line frame in PDF vector output.
      const blockBoxes = await measurePdfBoxRects(outPdf)
      expect(blockBoxes.some((b) => b.height >= 28 && b.height <= 64)).toBe(true)
    } finally {
      await app.close()
      fs.rmSync(rootDir, { recursive: true, force: true })
    }
  })

  test('M02/M03/M07: HTTP status/timeout/redirect handling, zero network requests on Save, staleness & recovery refresh', async() => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p6p7-m03-'))
    const docDir = path.join(rootDir, 'doc')
    const outPdf = path.join(rootDir, 'offline-saved.pdf')
    fs.mkdirSync(docDir, { recursive: true })

    let serverHits = 0
    let recoverMissing = false
    const slowTimers = new Set<ReturnType<typeof setTimeout>>()

    const server = http.createServer((req, res) => {
      serverHits += 1
      const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      if (reqPath === '/valid.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(PNG_1PX)
        return
      }
      if (reqPath === '/redirect.png') {
        res.writeHead(302, { Location: '/valid.png' })
        res.end()
        return
      }
      if (reqPath === '/missing.png') {
        if (recoverMissing) {
          res.writeHead(200, { 'Content-Type': 'image/png' })
          res.end(PNG_1PX)
          return
        }
        res.writeHead(404)
        res.end('Not found')
        return
      }
      if (reqPath === '/corrupt.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.from('not-a-valid-png-payload'))
        return
      }
      if (reqPath === '/slow.png') {
        const timer = setTimeout(() => {
          slowTimers.delete(timer)
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'image/png' })
            res.end(PNG_1PX)
          }
        }, 4000)
        slowTimers.add(timer)
        return
      }
      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      server.close()
      throw new Error('Failed to bind local HTTP server')
    }
    const baseUrl = `http://127.0.0.1:${address.port}`

    const localRestorablePath = path.join(docDir, 'restorable.png')
    const docPath = path.join(docDir, 'remote.md')
    const md = [
      '# 远程图、超时与离线保存',
      '',
      `![正常远程](${baseUrl}/valid.png)`,
      '',
      `![重定向成功](${baseUrl}/redirect.png)`,
      '',
      `![404缺失](${baseUrl}/missing.png?apiKey=HIDE_ME)`,
      '',
      `![损坏响应](${baseUrl}/corrupt.png)`,
      '',
      `![慢图超时](${baseUrl}/slow.png)`,
      '',
      '![本地可恢复](restorable.png)',
      ''
    ].join('\n')
    fs.writeFileSync(docPath, md, 'utf8')

    const { app, page } = await launchElectron([docPath], {
      waitForReady: false,
      env: { INKIVA_PDF_IMAGE_TIMEOUT_MS: '800' }
    })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await openPdfDialog(app, page)

      // Clear editor-stage hits so we measure PDF-generation + Save hits specifically.
      const beforePreviewHits = serverHits
      const t0 = Date.now()
      await generate(page)
      const elapsedMs = Date.now() - t0
      expect(elapsedMs).toBeLessThan(15000)

      // Wait well past slow.png's 4000ms delayed response to prove late arrival does not mutate preview or count.
      await page.waitForTimeout(4500)
      await expect(page.locator('[data-testid="pdf-preview-status"]')).toHaveAttribute(
        'data-missing-count',
        '4'
      )
      expect(serverHits).toBeGreaterThan(beforePreviewHits)

      const bannerText = await page.locator('[data-testid="pdf-preview-missing-banner"]').innerText()
      expect(bannerText).not.toContain('HIDE_ME')
      expect(bannerText).not.toContain(`127.0.0.1:${address.port}`)

      // Recover remote 404 image -> Refresh preview drops missing count from 4 to 3!
      recoverMissing = true
      await page.locator('[data-testid="pdf-preview-regenerate"]').click()
      await expect.poll(() => readStatus(page), { timeout: 60000 }).toBe('ready')
      await expect(page.locator('[data-testid="pdf-preview-status"]')).toHaveAttribute(
        'data-missing-count',
        '3'
      )

      // Record exact request count before Save, stop accepting/handling remote network changes, then Save:
      // Save MUST make 0 remote requests!
      const hitsBeforeSave = serverHits
      await stubSaveDialog(app, { canceled: false, filePath: outPdf })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(outPdf), { timeout: 30000 }).toBe(true)
      expect(serverHits).toBe(hitsBeforeSave)

      // Local restorable image appears on disk -> reopening dialog and saving becomes stale instead of silent overwrite.
      fs.writeFileSync(localRestorablePath, PNG_1PX)
      await openPdfDialog(app, page)
      await generate(page)
      await expect(page.locator('[data-testid="pdf-preview-status"]')).toHaveAttribute(
        'data-missing-count',
        '2'
      )

      // Modify the newly restored local image -> save must move preview to stale and refuse writing.
      const staleTarget = path.join(rootDir, 'should-not-write.pdf')
      fs.writeFileSync(localRestorablePath, createSolidPng(16, 16))
      await stubSaveDialog(app, { canceled: false, filePath: staleTarget })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => readStatus(page), { timeout: 10000 }).toBe('stale')
      expect(fs.existsSync(staleTarget)).toBe(false)
    } finally {
      for (const timer of slowTimers) clearTimeout(timer)
      await app.close()
      server.closeAllConnections?.()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      fs.rmSync(rootDir, { recursive: true, force: true })
    }
  })

  test('QA-P1-1/QA-P2-1 & Arch-P1-3: known-size placeholder preserves frame & anchor y (<= 0.5pt) vs original image, and tab switch invalidates preview', async() => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-p6p7-geom-'))
    const docDir = path.join(rootDir, 'geom-doc')
    const outOrig = path.join(rootDir, 'original.pdf')
    const outMiss = path.join(rootDir, 'placeholder.pdf')
    fs.mkdirSync(docDir, { recursive: true })

    const imgPath = path.join(docDir, 'probe.png')
    fs.writeFileSync(imgPath, createSolidPng(240, 120))

    const docAPath = path.join(docDir, 'tab-a.md')
    const docBPath = path.join(docDir, 'tab-b.md')
    const filler = Array.from(
      { length: 28 },
      (_, i) => `FILLER_${i + 1}：正文填充段落用于测量已知尺寸缺图占位前后锚点及跨页分页边界。`
    ).join('\n\n')
    const mdA = [
      '# 几何等价性检查',
      '',
      'ANCHOR_BEFORE_ONE：双边声明图片前锚点段落。',
      '',
      '<img src="probe.png" alt="双边声明图表" width="240" height="120">',
      '',
      'ANCHOR_AFTER_ONE：紧邻双边声明图片后的正文锚点段落。',
      '',
      'ANCHOR_BEFORE_TWO：第二张已知尺寸图片前锚点段落。',
      '',
      '<img src="probe.png" alt="第二张双边声明图表" width="240" height="120">',
      '',
      'ANCHOR_AFTER_TWO：紧邻第二张已知尺寸图片后的正文锚点段落。',
      '',
      filler
    ].join('\n')
    const mdB = '# 标签页 B\n\n干净标签页文档用于验证跨标签版本隔离与切换失效。\n'
    fs.writeFileSync(docAPath, mdA, 'utf8')
    fs.writeFileSync(docBPath, mdB, 'utf8')

    const { app, page } = await launchElectron([docAPath], {
      waitForReady: false,
      electronSwitches: ['--force-device-scale-factor=1']
    })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await page.evaluate(
        (target) => window.electron.ipcRenderer.send('mt::open-file', target),
        docBPath
      )
      await expect(page.locator('.tabs-container > li')).toHaveCount(2, { timeout: 10000 })

      // Switch back to Tab A via IPC (same path as menu/shortcut tab switch).
      await sendIpcToRenderer(app, 'mt::switch-tab-by-index', 0)
      await expect(page.locator('.tabs-container > li').nth(0)).toHaveClass(/active/)
      await openPdfDialog(app, page)
      await generate(page)

      await stubSaveDialog(app, { canceled: false, filePath: outOrig })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(outOrig), { timeout: 30000 }).toBe(true)

      // Reopen dialog, remove probe.png, regenerate placeholder PDF.
      fs.rmSync(imgPath, { force: true })
      await openPdfDialog(app, page)
      await generate(page)
      await stubSaveDialog(app, { canceled: false, filePath: outMiss })
      await page.locator('[data-testid="pdf-preview-save"]').click()
      await expect.poll(() => fs.existsSync(outMiss), { timeout: 30000 }).toBe(true)

      const anchors = [
        'ANCHOR_BEFORE_ONE',
        'ANCHOR_AFTER_ONE',
        'ANCHOR_BEFORE_TWO',
        'ANCHOR_AFTER_TWO'
      ]
      const origPos = await findPdfAnchorPositions(outOrig, anchors)
      const missPos = await findPdfAnchorPositions(outMiss, anchors)
      console.log('QA-P1-1-GEOMETRY', JSON.stringify({ origPos, missPos }))

      expect(missPos.numPages).toBe(origPos.numPages)
      for (const anchor of anchors) {
        const o = origPos.positions[anchor]
        const m = missPos.positions[anchor]
        expect(o, `${anchor} present in original`).toBeTruthy()
        expect(m, `${anchor} present in placeholder`).toBeTruthy()
        expect(m.page, `${anchor} page matches`).toBe(o.page)
        expect(Math.abs(o.y - m.y), `${anchor} y delta <= 0.5pt`).toBeLessThanOrEqual(0.5)
      }

      // Arch-P1-3: reopen dialog on Tab A (rev 0), generate preview, switch active tab to Tab B (also rev 0) -> MUST invalidate to stale!
      await openPdfDialog(app, page)
      await generate(page)
      expect(await readStatus(page)).toBe('ready')
      await sendIpcToRenderer(app, 'mt::switch-tab-by-index', 1)
      await expect.poll(() => readStatus(page), { timeout: 10000 }).toBe('stale')
    } finally {
      await app.close()
      fs.rmSync(rootDir, { recursive: true, force: true })
    }
  })
})
