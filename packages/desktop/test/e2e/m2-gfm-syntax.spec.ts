import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  expectNoRendererErrors,
  launchWithMarkdown,
  sendIpcToRenderer,
  setUserPreferences,
  waitForEditor,
  waitForMenuReady
} from './helpers'

test.describe.configure({ timeout: 120_000 })

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
  await app.evaluate(async({ dialog }, savePath) => {
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
      canceled: false,
      filePath: savePath
    })
  }, targetPath)
}

test.describe('M2 GFM Alerts, Callouts, Frontmatter Folding & Footnotes', () => {
  test('AC-M2-01 & AC-M2-02: renders 5 GitHub Alerts across 3 themes, toggles Collapsible Callouts, and exports HTML & PDF cleanly', async() => {
    const md = [
      '# M2 Alerts & Callouts',
      '',
      '> [!note]',
      '> Blue note body.',
      '',
      '> [!TiP]',
      '> Green tip body.',
      '',
      '> [!IMPORTANT]',
      '> Purple important body.',
      '',
      '> [!warning]',
      '> Amber warning body.',
      '',
      '> [!CAUTION]',
      '> Red caution body.',
      '',
      '> [!TIP]+ Expanded Callout',
      '> Default open body.',
      '',
      '> [!WARNING]- Collapsed Callout',
      '> Default collapsed body.'
    ].join('\n')

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m2-export-'))
    const htmlOut = path.join(outDir, 'alerts-callouts.html')
    const pdfOut = path.join(outDir, 'alerts-callouts.pdf')
    const { app, page } = await launchWithMarkdown(md, { suppressErrorDialog: true })

    try {
      await waitForEditor(page)
      await waitForMenuReady(app)

      const isInkivaya = (await page.locator('[data-inkiva-kernel="inkivaya"]').count()) > 0
      const rootSel = isInkivaya ? '[data-inkiva-kernel="inkivaya"]' : '.mu-container'

      for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) {
        const alertLoc = page.locator(`${rootSel} blockquote.mu-alert.mu-alert-${kind}`).first()
        await expect(alertLoc).toBeVisible()
        await expect(alertLoc.locator('svg.markdown-alert-icon')).toBeVisible()
      }

      // Check --color-important tokens across Light -> Paper -> Dark
      await clickMenuById(app, 'light')
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--color-important').trim().toUpperCase()
          )
        )
        .toBe('#6B46C1')

      await clickMenuById(app, 'paper')
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--color-important').trim().toUpperCase()
          )
        )
        .toBe('#6445A8')

      await clickMenuById(app, 'dark')
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--color-important').trim().toUpperCase()
          )
        )
        .toBe('#B899F0')

      await clickMenuById(app, 'light')

      // Collapsible Callouts toggle in DOM without dirtying the tab
      const collapsedCallout = page.locator(
        `${rootSel} blockquote.mu-alert.mu-callout[data-callout-fold="collapsed"]`
      )
      await expect(collapsedCallout).toHaveClass(/mu-callout-collapsed/)
      await expect(collapsedCallout.getByText('Default collapsed body.')).toBeHidden()
      await collapsedCallout.locator('.mu-callout-toggle').click()
      await expect(collapsedCallout).not.toHaveClass(/mu-callout-collapsed/)
      await expect(collapsedCallout.getByText('Default collapsed body.')).toBeVisible()
      await collapsedCallout.locator('.mu-callout-toggle').click()
      await expect(collapsedCallout).toHaveClass(/mu-callout-collapsed/)

      // Export styled HTML (preserves + open / - closed <details>)
      await stubSaveDialog(app, htmlOut)
      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'styledHtml')
      const dialog = page.locator('[data-testid="export-center-modal"]')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect.poll(() => fs.existsSync(htmlOut), { timeout: 30000 }).toBe(true)

      const html = fs.readFileSync(htmlOut, 'utf8')
      expect(html).toContain('markdown-alert-important')
      expect(html).toContain('--color-important')
      expect(html).toContain('break-inside: avoid')
      expect(html).toContain('<svg')
      expect(html).toMatch(/<details[^>]*data-callout-fold="open"[^>]*open/)
      expect(html).toMatch(/<details[^>]*data-callout-fold="collapsed"(?![^>]*\bopen\b)/)

      await stubSaveDialog(app, pdfOut)
      await page.waitForFunction(
        () =>
          (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
            .__inkiva_pdf_preview_ready__ === true,
        undefined,
        { timeout: 30000 }
      )
      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
      await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().waitFor({ state: 'visible', timeout: 10000 })
      await page.locator('[data-testid="pdf-preview-generate"], [data-testid="pdf-preview-regenerate"]').first().click()
      await expect
        .poll(
          () => page.locator('[data-testid="pdf-preview-status"]').getAttribute('data-status').catch(() => null),
          { timeout: 60000 }
        )
        .toBe('ready')
      await page.locator('[data-testid="export-center-primary"]').click()
      await expect.poll(() => fs.existsSync(pdfOut) && fs.statSync(pdfOut).size > 0, { timeout: 30000 }).toBe(true)

      const pdfBytes = fs.readFileSync(pdfOut)
      expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
      const capturedPrintHtml = await page.evaluate(
        () => (globalThis as unknown as { __inkiva_pdf_preview_html__?: string }).__inkiva_pdf_preview_html__ ?? ''
      )
      expect(capturedPrintHtml).toMatch(/<details[^>]*data-callout-fold="collapsed"[^>]*open/)

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
      fs.rmSync(outDir, { recursive: true, force: true })
    }
  })

  test('AC-M2-03: collapses valid YAML frontmatter in DOM without byte mutation and updates wordCount in WYSIWYG & Source mode', async() => {
    const md = [
      '---',
      'title: Inkiva M2 Verification Spec',
      'tags: [gfm, frontmatter]',
      'draft: false',
      '---',
      '',
      'One two three four.'
    ].join('\n')

    const { app, page, filePath } = await launchWithMarkdown(md, { suppressErrorDialog: true })
    const initialSha = sha256(fs.readFileSync(filePath, 'utf8'))

    try {
      await waitForEditor(page)
      await waitForMenuReady(app)

      const fmBar = page.locator('[data-testid="frontmatter-property-bar"]')
      await expect(fmBar).toBeVisible()
      await expect(page.locator('pre.mu-frontmatter')).toBeHidden()
      await expect(page.locator('[data-testid="frontmatter-expanded-body"]')).toBeHidden()

      const toggleBtn = fmBar.locator('[data-testid="frontmatter-summary-toggle"]')
      await toggleBtn.click()
      await expect(page.locator('[data-testid="frontmatter-expanded-body"]')).toBeVisible()
      await toggleBtn.click()
      await expect(page.locator('[data-testid="frontmatter-expanded-body"]')).toBeHidden()

      // Verify zero source file mutation after DOM folding/unfolding
      expect(sha256(fs.readFileSync(filePath, 'utf8'))).toBe(initialSha)

      // wordCountExcludeFrontmatter defaults true: "One two three four." => 4 words
      const wordCountBadge = page.locator('[data-testid="statusbar-word-count"]')
      await expect(wordCountBadge).toBeVisible()
      await expect(wordCountBadge).toContainText('4')

      // Toggling wordCountExcludeFrontmatter = false includes frontmatter words in WYSIWYG
      await setUserPreferences(page, { wordCountExcludeFrontmatter: false })
      await expect.poll(async() => (await wordCountBadge.textContent()) ?? '').not.toContain('4 ')
      const withFmText = (await wordCountBadge.textContent()) ?? ''
      const withFmCount = Number(/\d+/.exec(withFmText)?.[0] ?? '0')
      expect(withFmCount).toBeGreaterThan(4)

      // Same preference toggle updates Source mode live as well
      await enterSourceMode(page, app)
      await setUserPreferences(page, { wordCountExcludeFrontmatter: true })
      await expect(wordCountBadge).toContainText('4')
      await setUserPreferences(page, { wordCountExcludeFrontmatter: false })
      await expect.poll(async() => Number(/\d+/.exec((await wordCountBadge.textContent()) ?? '')?.[0] ?? '0')).toBeGreaterThan(4)
      await exitSourceMode(page, app)

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })

  test('AC-M2-03 & AC-M2-04: invalid YAML never collapses, Footnote hover card jumps to bottom, and numeric renumbering preserves named footnotes + single-step undo', async() => {
    const md = [
      '---',
      'title: [broken',
      '\tbad: tab',
      '---',
      '',
      'Lead ref[^9], named[^rfc-2119], second[^2], code literal `[^99]`.',
      '',
      '```md',
      'Keep [^9] inside code',
      '```',
      '',
      '[^2]: Second definition.',
      '',
      '[^9]: First appeared definition.',
      '',
      '[^rfc-2119]: Named RFC stays intact.'
    ].join('\n')

    const { app, page } = await launchWithMarkdown(md, { suppressErrorDialog: true })

    try {
      await waitForEditor(page)
      await waitForMenuReady(app)

      // Invalid YAML inside frontmatter must never collapse or crash
      const fm = page.locator('pre.mu-frontmatter')
      if ((await fm.count()) > 0) {
        await expect(fm).not.toHaveClass(/mu-frontmatter-collapsed/)
      }

      // Footnotes enabled by default -> sup identifiers exist
      const ref9 = page.locator('sup#noteref-9.mu-inline-footnote-identifier').first()
      await expect(ref9).toBeVisible()
      await ref9.hover()

      const cardWrapper = page.locator('.mu-float-wrapper.mu-footnote-tool-container')
      const card = cardWrapper.locator('.mu-footnote-tool')
      await expect(card).toBeVisible()
      await expect(cardWrapper).toHaveCSS('opacity', '1')
      await expect(card).toContainText('First appeared definition.')
      const jumpBtn = card.locator('a.btn')
      await expect(jumpBtn).toBeVisible()
      await jumpBtn.hover()
      await jumpBtn.click()

      // Jumped to footnote definition; backlink ↩︎ exists and is clickable
      const def9 = page.locator('figure.mu-footnote').filter({ hasText: 'First appeared definition.' })
      await expect(def9).toBeVisible()
      await def9.locator('i.mu-footnote-backlink').click()

      // Renumber numeric footnotes via Edit menu command
      await clickMenuById(app, 'renumberFootnotesMenuItem')

      await expect
        .poll(() => page.locator('sup#noteref-1.mu-inline-footnote-identifier').count())
        .toBeGreaterThan(0)
      await expect(page.locator('sup#noteref-rfc-2119.mu-inline-footnote-identifier')).toBeVisible()
      const isInkivaya = (await page.locator('[data-inkiva-kernel="inkivaya"]').count()) > 0
      const rootSel = isInkivaya ? '[data-inkiva-kernel="inkivaya"]' : '.mu-container'
      await expect(page.locator(rootSel)).toContainText('Keep [^9] inside code')

      // Single-step Undo restores original [^9] & [^2]
      await clickMenuById(app, 'editUndoMenuItem').catch(async() => {
        await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      })
      await expect
        .poll(() => page.locator('sup#noteref-9.mu-inline-footnote-identifier').count())
        .toBeGreaterThan(0)

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })
})
