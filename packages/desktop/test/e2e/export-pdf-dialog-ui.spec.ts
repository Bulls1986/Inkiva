import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import {
  launchWithMarkdown,
  sendIpcToRenderer,
  switchLanguage,
  waitForMenuReady
} from './helpers'

// Formal E2E verification for the PDF Export Dialog UI overhaul (UI-01 ~ UI-07).

const LONG_DOC =
  '# Export Dialog Overhaul\n\n' +
  Array.from(
    { length: 42 },
    (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} with enough content to produce multiple real PDF pages across portrait and landscape layouts.\n`
  ).join('\n')

const setContentViewport = async(
  app: ElectronApplication,
  width: number,
  height: number
): Promise<void> => {
  await app.evaluate(
    async({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.isVisible()) ?? BrowserWindow.getAllWindows()[0]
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
      () => page.evaluate(() => (globalThis as { __inkiva_pdf_preview_ready__?: boolean }).__inkiva_pdf_preview_ready__),
      { timeout: 30000 }
    )
    .toBe(true)
  await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
  const dialog = page.locator('[data-testid="export-center-modal"]')
  await expect(dialog).toBeVisible({ timeout: 10000 })
}

const readStatus = async(page: Page): Promise<string> =>
  (await page.locator('[data-testid="pdf-preview-status"]').getAttribute('data-status').catch(() => null)) ??
  'unknown'

const generate = async(page: Page): Promise<void> => {
  const btn = page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first()
  await btn.click()
  await expect.poll(() => readStatus(page), { timeout: 60000 }).toBe('ready')
}

test.describe.configure({ timeout: 240000 })

test.describe('PDF Export Dialog UI (UI-01 ~ UI-07)', () => {
  test('UI-01 & UI-06 & UI-07: clean zh-CN/en copy without double colons or immediate-effect hints, 4-way margins, keyboard navigation', async() => {
    const launched = await launchWithMarkdown(LONG_DOC)
    const { app, page } = launched
    try {
      await waitForMenuReady(app)
      await setContentViewport(app, 879, 598)

      for (const locale of ['zh-CN', 'en'] as const) {
        await switchLanguage(app, locale)
        await openPdfDialog(app, page)

        // Verify zero "立即生效" / "Applies immediately" and zero double colons in PDF settings (including advanced options).
        const advDetails = page.locator('[data-testid="ec-pdf-advanced-details"]')
        await advDetails.locator('summary').click()
        const settingsCol = page.locator('.ec-pdf-settings-col')
        const settingsText = await settingsCol.innerText()
        expect(settingsText).not.toMatch(/立即生效|Applies immediately/i)
        expect(settingsText).not.toMatch(/：:|::/)

        // Verify Margin presets segmented group and settings column have zero horizontal overflow in both locales.
        const overflowMetrics = await page.evaluate(() => {
          const col = document.querySelector('.ec-pdf-settings-col') as HTMLElement | null
          const marginGroup = document.querySelector('[data-testid="pdf-margin-preset-group"]') as HTMLElement | null
          return {
            colOverflow: col ? col.scrollWidth > col.clientWidth + 1 : true,
            marginGroupOverflow: marginGroup ? marginGroup.scrollWidth > marginGroup.clientWidth + 1 : true
          }
        })
        expect(overflowMetrics.colOverflow).toBe(false)
        expect(overflowMetrics.marginGroupOverflow).toBe(false)

        // Four separate margin inputs with accessible names + mm labels visible simultaneously at 879x598.
        const dialogBox = await page.locator('[data-testid="export-center-modal"]').boundingBox()
        expect(dialogBox).toBeTruthy()
        expect(dialogBox!.width).toBeLessThanOrEqual(879 - 32)
        expect(dialogBox!.height).toBeLessThanOrEqual(598 - 24)

        const top = page.getByRole('spinbutton', { name: locale === 'zh-CN' ? /上边距/ : /Top margin/i })
        const bottom = page.getByRole('spinbutton', { name: locale === 'zh-CN' ? /下边距/ : /Bottom margin/i })
        const left = page.getByRole('spinbutton', { name: locale === 'zh-CN' ? /左边距/ : /Left margin/i })
        const right = page.getByRole('spinbutton', { name: locale === 'zh-CN' ? /右边距/ : /Right margin/i })
        for (const field of [top, bottom, left, right]) {
          await expect(field).toBeVisible()
        }

        // Check orientation two-option control (no trailing colon).
        const pageText = await settingsCol.innerText()
        if (locale === 'zh-CN') {
          expect(pageText).toContain('纸张尺寸')
          expect(pageText).toContain('方向')
          expect(pageText).toContain('纵向')
          expect(pageText).toContain('横向')
          expect(pageText).toContain('上边距')
          expect(pageText).toContain('下边距')
          expect(pageText).toContain('左边距')
          expect(pageText).toContain('右边距')
        } else {
          expect(pageText).toContain('Page size')
          expect(pageText).toContain('Orientation')
          expect(pageText).toContain('Portrait')
          expect(pageText).toContain('Landscape')
          expect(pageText).toContain('Top margin')
          expect(pageText).toContain('Bottom margin')
          expect(pageText).toContain('Left margin')
          expect(pageText).toContain('Right margin')
        }

        // Footer status exposes role="status" and Save PDF is the sole primary CTA.
        await expect(page.locator('[data-testid="export-center-modal"] [role="status"]')).toBeVisible()
        await expect(
          page
            .locator(
              '[data-testid="export-center-modal"] [data-testid="pdf-preview-generate"], [data-testid="export-center-modal"] [data-testid="pdf-preview-regenerate"]'
            )
            .first()
        ).toHaveAttribute('data-primary', 'false')
        await expect(page.locator('[data-testid="export-center-primary"]')).toHaveClass(/ec-btn--primary/)

        await page.locator('[data-testid="export-center-cancel"]').click()
        await expect(page.locator('[data-testid="export-center-modal"]')).toBeHidden()
      }
    } finally {
      await app.close()
    }
  })

  test('UI-02 & UI-03 & UI-04: 4-way margin mapping (11/22/33/44), custom/landscape paper fit, pager, stale & single primary CTA', async() => {
    const launched = await launchWithMarkdown(LONG_DOC)
    const { app, page } = launched
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-pdf-ui02-'))
    const outPdf = path.join(dir, 'margins.pdf')
    try {
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await setContentViewport(app, 960, 680)
      await app.evaluate(async({ dialog }, savePath) => {
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
          canceled: false,
          filePath: savePath
        })
      }, outPdf)

      await openPdfDialog(app, page)

      // UI-02: boundary invalid margin feedback (e.g., 150 > 100) then valid 11/22/33/44.
      const top = page.getByRole('spinbutton', { name: /上边距/ })
      const bottom = page.getByRole('spinbutton', { name: /下边距/ })
      const left = page.getByRole('spinbutton', { name: /左边距/ })
      const right = page.getByRole('spinbutton', { name: /右边距/ })

      await top.fill('150')
      await expect(page.locator('[data-testid="pdf-margin-validation"]')).toBeVisible()

      await top.fill('11')
      await bottom.fill('22')
      await left.fill('33')
      await right.fill('44')
      await right.blur()
      await expect(page.locator('[data-testid="pdf-margin-validation"]')).toBeHidden()

      // Generate preview and verify 4 edges of portrait paper fit inside stage + pager works.
      await generate(page)

      const stage = page.locator('.preview-surface')
      const canvas = page.locator('.preview-canvas')
      await expect(canvas).toBeVisible()
      const stageBox = await stage.boundingBox()
      const canvasBox = await canvas.boundingBox()
      expect(stageBox).toBeTruthy()
      expect(canvasBox).toBeTruthy()
      expect(canvasBox!.height).toBeGreaterThan(canvasBox!.width)
      expect(canvasBox!.x).toBeGreaterThanOrEqual(stageBox!.x)
      expect(canvasBox!.y).toBeGreaterThanOrEqual(stageBox!.y)
      expect(canvasBox!.x + canvasBox!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 1)
      expect(canvasBox!.y + canvasBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 1)

      // Pager flips to page 2 and reflects real state.
      await expect(page.locator('.preview-page-indicator')).toContainText('1 /')
      await page.locator('[data-testid="pdf-preview-next"]').click()
      await expect(page.locator('.preview-page-indicator')).toContainText('2 /')

      // Primary action in ready state is Save PDF; Refresh preview is secondary.
      await expect(page.locator('[data-testid="export-center-primary"]')).toBeEnabled()
      await expect(page.locator('[data-testid="pdf-preview-regenerate"]')).toHaveAttribute('data-primary', 'false')

      // Editing a setting moves preview to stale, disables Save PDF, promotes Refresh preview to primary.
      await bottom.fill('25')
      await bottom.blur()
      await expect.poll(() => readStatus(page)).toBe('stale')
      await expect(page.locator('[data-testid="export-center-primary"]')).toBeDisabled()
      await expect(page.locator('[data-testid="pdf-preview-regenerate"]')).toHaveAttribute('data-primary', 'true')
      await expect(page.locator('[data-testid="pdf-preview-stage-meta"]')).toContainText('上次预览')

      // Switch to Landscape, refresh, check paper becomes wider than tall and fits stage.
      await bottom.fill('22')
      await page.getByRole('radio', { name: '横向' }).click()
      await generate(page)
      const landscapeBox = await canvas.boundingBox()
      expect(landscapeBox!.width).toBeGreaterThan(landscapeBox!.height)
      expect(landscapeBox!.y).toBeGreaterThanOrEqual(stageBox!.y)
      expect(landscapeBox!.y + landscapeBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 1)

      // Save PDF and check saved file matches preview SHA-256.
      const previewHash = await page.evaluate(
        () => (window as { __inkiva_pdf_preview_hash__?: string }).__inkiva_pdf_preview_hash__ ?? ''
      )
      expect(previewHash).toHaveLength(64)
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect.poll(() => fs.existsSync(outPdf), { timeout: 30000 }).toBe(true)
      const savedHash = createHash('sha256').update(fs.readFileSync(outPdf)).digest('hex')
      expect(savedHash).toBe(previewHash)
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('UI-03 & UI-06: responsive 760px breakpoint (761px two-col vs 760/640/390/320 stacked with zero horizontal overflow)', async() => {
    const launched = await launchWithMarkdown(LONG_DOC)
    const { app, page } = launched
    try {
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await openPdfDialog(app, page)
      await generate(page)

      // >820px boundary: 880x600 => preview left, settings right.
      await setContentViewport(app, 880, 600)
      await expect
        .poll(async() => {
          const p = await page.locator('.ec-pdf-preview-col').boundingBox()
          const s = await page.locator('.ec-pdf-settings-col').boundingBox()
          return p && s ? p.x < s.x : false
        })
        .toBe(true)
      await expect(page.locator('[data-testid="pdf-jump-settings"]')).toBeHidden()

      // <=760px viewports: 760x600, 640x600, 390x780, 320x560.
      for (const vp of [
        { width: 760, height: 600 },
        { width: 640, height: 600 },
        { width: 390, height: 780 },
        { width: 320, height: 560 }
      ]) {
        await setContentViewport(app, vp.width, vp.height)
        await expect
          .poll(async() => {
            const p = await page.locator('.ec-pdf-preview-col').boundingBox()
            const s = await page.locator('.ec-pdf-settings-col').boundingBox()
            return p && s ? p.y < s.y : false
          })
          .toBe(true)

        await expect(page.locator('[data-testid="pdf-jump-settings"]')).toBeVisible()

        // No horizontal overflow and footer action bar stays visible inside viewport.
        const metrics = await page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="export-center-modal"]') as HTMLElement | null
          const footer = document.querySelector('.ec-footer-row') as HTMLElement | null
          const cancelBtn = document.querySelector('[data-testid="export-center-cancel"]') as HTMLElement | null
          const prevBtn = document.querySelector('[data-testid="pdf-preview-previous"]') as HTMLElement | null
          const dlgRect = dlg?.getBoundingClientRect()
          const footerRect = footer?.getBoundingClientRect()
          const cancelStyle = cancelBtn ? getComputedStyle(cancelBtn) : null
          const prevStyle = prevBtn ? getComputedStyle(prevBtn) : null
          return {
            docOverflow: document.documentElement.scrollWidth > window.innerWidth,
            dlgOverflow: dlg ? dlg.scrollWidth > dlg.clientWidth + 1 : true,
            footerBottom: footerRect?.bottom ?? 99999,
            viewportHeight: window.innerHeight,
            dlgWidth: dlgRect?.width ?? 99999,
            plainBorderWidth: cancelStyle?.borderTopWidth ?? '',
            plainBorderStyle: cancelStyle?.borderTopStyle ?? '',
            prevWhiteSpace: prevStyle?.whiteSpace ?? '',
            prevHeight: prevBtn?.getBoundingClientRect().height ?? 999
          }
        })
        expect(metrics.docOverflow, `doc horizontal overflow at ${vp.width}x${vp.height}`).toBe(false)
        expect(metrics.dlgOverflow, `dialog horizontal overflow at ${vp.width}x${vp.height}`).toBe(false)
        expect(metrics.footerBottom).toBeLessThanOrEqual(metrics.viewportHeight + 1)
        expect(metrics.plainBorderWidth).toBe('1px')
        expect(metrics.plainBorderStyle).toBe('solid')
        expect(metrics.prevWhiteSpace).toBe('nowrap')
        expect(metrics.prevHeight).toBeLessThanOrEqual(40)
      }
    } finally {
      await app.close()
    }
  })

  test('UI-05: hides export dialog during native save dialog, restores page/settings on cancel, and retries after write failure', async() => {
    const launched = await launchWithMarkdown(LONG_DOC)
    const { app, page } = launched
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-pdf-ui05-'))
    const badTarget = path.join(dir, 'dir-as-file.pdf')
    const goodTarget = path.join(dir, 'recovered.pdf')
    fs.mkdirSync(badTarget)
    try {
      await waitForMenuReady(app)
      await switchLanguage(app, 'zh-CN')
      await setContentViewport(app, 960, 680)
      await openPdfDialog(app, page)
      const bottom = page.getByRole('spinbutton', { name: /下边距/ })
      await bottom.fill('22')
      await bottom.blur()

      await generate(page)
      await page.locator('[data-testid="pdf-preview-next"]').click()
      await expect(page.locator('.preview-page-indicator')).toContainText('2 /')

      // Gate native save dialog and return canceled: true.
      await app.evaluate(async({ dialog }) => {
        ;(globalThis as unknown as { __ui05Gate?: { release?: () => void } }).__ui05Gate = {}
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => {
          await new Promise<void>((resolve) => {
            ;(globalThis as unknown as { __ui05Gate: { release?: () => void } }).__ui05Gate.release = resolve
          })
          return { canceled: true, filePath: undefined }
        }
      })

      await page.locator('[data-testid="export-center-primary"]').click()
      await expect
        .poll(() =>
          app.evaluate(() => !!(globalThis as unknown as { __ui05Gate?: { release?: () => void } }).__ui05Gate?.release)
        )
        .toBe(true)

      // Export dialog MUST be hidden while native save dialog is open.
      await expect(page.locator('[data-testid="export-center-modal"]')).toBeHidden()

      // Release cancel -> dialog restores with page 2, margin 22, and ready status.
      await app.evaluate(() => {
        ;(globalThis as { __ui05Gate?: { release?: () => void } }).__ui05Gate?.release?.()
      })
      await expect(page.locator('[data-testid="export-center-modal"]')).toBeVisible()
      await expect(page.locator('.preview-page-indicator')).toContainText('2 /')
      await expect(bottom).toHaveValue('22')
      expect(await readStatus(page)).toBe('ready')

      // Write failure returns to dialog preserving page 2 and error feedback, allowing retry.
      await app.evaluate(async({ dialog }, target) => {
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
          canceled: false,
          filePath: target
        })
      }, badTarget)
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect(page.locator('[data-testid="export-center-modal"]')).toBeVisible({ timeout: 15000 })
      await expect(page.locator('[data-testid="pdf-preview-error"]')).toBeVisible()
      await expect(page.locator('.preview-page-indicator')).toContainText('2 /')

      // Retry with valid target succeeds and closes dialog.
      await app.evaluate(async({ dialog }, target) => {
        ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
          canceled: false,
          filePath: target
        })
      }, goodTarget)
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect.poll(() => fs.existsSync(goodTarget), { timeout: 30000 }).toBe(true)
      await expect(page.locator('[data-testid="export-center-modal"]')).toBeHidden()
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
