import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  clickMenuById,
  closeElectron,
  expectNoRendererErrors,
  getMarkdownContent,
  launchElectron,
  sendIpcToRenderer,
  setSourceMarkdown,
  setUserPreferences,
  waitForEditor,
  waitForMenuReady
} from './helpers'

type ClipboardPayload = { text: string; html: string }

const tempDirs: string[] = []
const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

test.afterAll(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const stubSaveDialog = async(app: ElectronApplication, targetPath: string): Promise<void> => {
  await app.evaluate(async({ dialog }, savePath) => {
    const g = global as unknown as { __m1OrigSaveDialog?: typeof dialog.showSaveDialog }
    if (!g.__m1OrigSaveDialog) {
      g.__m1OrigSaveDialog = dialog.showSaveDialog.bind(dialog)
    }
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
      canceled: false,
      filePath: savePath
    })
  }, targetPath)
}

const restoreSaveDialog = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ dialog }) => {
    const g = global as unknown as { __m1OrigSaveDialog?: typeof dialog.showSaveDialog }
    if (g.__m1OrigSaveDialog) {
      ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = g.__m1OrigSaveDialog
    }
  })
}

const installExportSuccessProbe = async(page: Page): Promise<void> => {
  await page.evaluate(() => {
    const g = window as typeof window & {
      __m1ExportSuccess?: { type: string; filePath: string }
    }
    g.__m1ExportSuccess = undefined
    window.electron.ipcRenderer.on('mt::export-success', (_ev, payload) => {
      g.__m1ExportSuccess = payload as { type: string; filePath: string }
    })
  })
}

const copyFromMenu = async(
  app: ElectronApplication,
  page: Page,
  id: string
): Promise<ClipboardPayload> => {
  await page.evaluate(() => {
    const state = window as typeof window & { __m1CopyCapture?: Promise<ClipboardPayload> }
    state.__m1CopyCapture = new Promise<ClipboardPayload>((resolve, reject) => {
      const onCopy = (event: ClipboardEvent) => {
        const data = event.clipboardData
        if (!data) {
          resolve({ text: '', html: '' })
          return
        }
        const payload: ClipboardPayload = { text: '', html: '' }
        const originalSetData = data.setData.bind(data)
        data.setData = (format: string, value: string): void => {
          if (format === 'text/plain') payload.text = value
          if (format === 'text/html') payload.html = value
          originalSetData(format, value)
        }
        queueMicrotask(() => resolve(payload))
      }
      document.addEventListener('copy', onCopy, { capture: true, once: true })
      window.setTimeout(() => {
        document.removeEventListener('copy', onCopy, true)
        reject(new Error('copy event was not dispatched'))
      }, 8000)
    })
  })

  await clickMenuById(app, id)
  return await page.evaluate(() => {
    const state = window as typeof window & { __m1CopyCapture?: Promise<ClipboardPayload> }
    if (!state.__m1CopyCapture) throw new Error('copy capture was not installed')
    return state.__m1CopyCapture
  })
}

const selectAllInEditor = async(
  app: ElectronApplication,
  page: Page,
  expectedSnippet: string
): Promise<void> => {
  await page.locator('.editor-component span.mu-paragraph-content').first().click()
  await page.evaluate(() => {
    const root = document.querySelector('.editor-component')
    if (root instanceof HTMLElement) {
      root.focus()
      root.dispatchEvent(
        new KeyboardEvent('keyup', {
          key: 'ArrowRight',
          bubbles: true,
          cancelable: true
        })
      )
    }
  })
  await page.waitForTimeout(100)
  // First Select All grows to the active paragraph; second escalates to the whole document.
  await sendIpcToRenderer(app, 'mt::editor-edit-action', 'selectAll')
  await page.waitForTimeout(100)
  await sendIpcToRenderer(app, 'mt::editor-edit-action', 'selectAll')
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ''), { timeout: 5000 })
    .toContain(expectedSnippet)
}

test.describe.configure({ timeout: 180000 })

test.describe('M1 (BL-016a / BL-016b) Self-Contained HTML & Clean Clipboard', () => {
  test('AC-M1-01/02: exports self-contained HTML offline with PNG/SVG/Mermaid/KaTeX, placeholder for missing, intact remote/PlantUML, and oversize warning', async() => {
    const docDir = makeTempDir('inkiva-m1-doc-')
    const pngPath = path.join(docDir, 'diagram.png')
    const svgPath = path.join(docDir, 'vector.svg')
    const docPath = path.join(docDir, 'm1-sample.md')
    const exportPath = path.join(docDir, 'exported-self-contained.html')

    // Valid 1x1 PNG & 24x24 SVG so Chromium reports naturalWidth > 0
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    const svgContent =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#2563eb"/></svg>'
    fs.writeFileSync(pngPath, pngBytes)
    fs.writeFileSync(svgPath, svgContent, 'utf8')

    const md = [
      '# Self-Contained HTML Fixture',
      '',
      '![PNG Diagram](./diagram.png)',
      '',
      '![SVG Vector](./vector.svg)',
      '',
      '![Missing Asset](./missing-asset.png)',
      '',
      '![Remote CDN](https://cdn.example.com/remote-hero.png)',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      '```mermaid',
      'graph TD;',
      '  Start-->Finish;',
      '```',
      '',
      '```plantuml',
      'Alice -> Bob: Hello',
      '```'
    ].join('\n')
    fs.writeFileSync(docPath, md, 'utf8')

    const { app, page } = await launchElectron([docPath], { waitForReady: false })
    try {
      await waitForEditor(page, 20000)
      await waitForMenuReady(app)
      await installExportSuccessProbe(page)
      await stubSaveDialog(app, exportPath)

      // Give Mermaid / KaTeX a moment to render in editor if needed before opening export dialog.
      // On the virtualized Inkivaya kernel, scroll down once so the fenced Mermaid block
      // below the 4 image blocks enters the mounted window.
      await expect
        .poll(async() => {
          const count = await page.locator('.mu-math-block .katex, .mu-diagram-preview svg').count()
          if (count > 0) return count
          await page.evaluate(() => {
            const ed = document.querySelector('.editor-component') as HTMLElement | null
            if (ed && ed.getAttribute('data-inkiva-kernel') === 'inkivaya') {
              ed.scrollTop = ed.scrollHeight
              ed.dispatchEvent(new Event('scroll'))
            }
          })
          return await page.locator('.mu-math-block .katex, .mu-diagram-preview svg').count()
        }, {
          timeout: 15000
        })
        .toBeGreaterThanOrEqual(1)

      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'styledHtml')

      const checkbox = page.getByTestId('html-export-self-contained-checkbox')
      await expect(checkbox).toBeVisible({ timeout: 10000 })
      await expect(checkbox).toBeChecked()

      await expect(page.getByTestId('html-export-size-meter')).toBeVisible({ timeout: 10000 })
      const anomalyDetails = page.getByTestId('html-export-anomalies')
      await expect(anomalyDetails).toBeVisible({ timeout: 10000 })
      const anomalyText = await anomalyDetails.innerText()
      expect(anomalyText).toContain('missing-asset.png')
      expect(anomalyText).toContain('https://cdn.example.com/remote-hero.png')

      const confirmBtn = page.getByTestId('export-center-primary')
      await expect(confirmBtn).toBeEnabled()
      await confirmBtn.click()

      await expect
        .poll(
          () => page.evaluate(() => (window as typeof window & { __m1ExportSuccess?: { filePath: string } }).__m1ExportSuccess),
          { timeout: 60000 }
        )
        .toMatchObject({ type: 'styledHtml', filePath: exportPath })

      await expect.poll(() => fs.existsSync(exportPath), { timeout: 10000 }).toBe(true)
      const htmlDisk = fs.readFileSync(exportPath, 'utf8')
      expect(htmlDisk).toContain('data:image/png;base64,')
      expect(htmlDisk).toContain('data:image/svg+xml;base64,')
      expect(htmlDisk).toContain('data:font/woff2;base64,')
      expect(htmlDisk).toContain('inkiva-missing-image')
      expect(htmlDisk).toContain('https://cdn.example.com/remote-hero.png')
      expect(htmlDisk).toContain('plantuml.com')

      // Load exported file:// HTML in an isolated Electron BrowserWindow with offline route guard
      const windowPromise = app.waitForEvent('window')
      await app.evaluate(({ BrowserWindow }) => {
        const win = new BrowserWindow({ show: false, webPreferences: { javascript: true } })
        void win.loadURL('about:blank')
      })
      const verifyPage = await windowPromise
      const nonLocalRequests: string[] = []
      await verifyPage.route('**', (route) => {
        const url = route.request().url()
        if (url.startsWith('file://') || url.startsWith('data:') || url === 'about:blank') {
          return route.continue()
        }
        nonLocalRequests.push(url)
        return route.abort()
      })

      await verifyPage.goto(pathToFileURL(exportPath).href, { waitUntil: 'load' })

      const domStats = await verifyPage.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('img')).map((img) => ({
          alt: img.alt,
          src: img.getAttribute('src') ?? '',
          complete: img.complete,
          naturalWidth: img.naturalWidth
        }))
        return {
          imgs,
          missingBoxes: document.querySelectorAll('.inkiva-missing-image').length,
          mermaidSvgs: document.querySelectorAll('.mermaid svg').length,
          katexNodes: document.querySelectorAll('.katex').length,
          hasInlineFonts: document.head.innerHTML.includes('data:font/woff2;base64,')
        }
      })

      // Zero font/css/script/local-image requests escape to the network
      const unexpectedNetworkRequests = nonLocalRequests.filter(
        (u) => !u.startsWith('https://cdn.example.com/') && !u.includes('plantuml.com')
      )
      expect(unexpectedNetworkRequests).toEqual([])

      const pngImg = domStats.imgs.find((i) => i.src.startsWith('data:image/png;base64,'))
      const svgImg = domStats.imgs.find((i) => i.src.startsWith('data:image/svg+xml;base64,'))
      expect(pngImg).toBeDefined()
      expect(pngImg?.naturalWidth).toBeGreaterThan(0)
      expect(svgImg).toBeDefined()
      expect(svgImg?.naturalWidth).toBeGreaterThan(0)
      expect(domStats.missingBoxes).toBeGreaterThanOrEqual(1)
      expect(domStats.mermaidSvgs).toBeGreaterThanOrEqual(1)
      expect(domStats.katexNodes).toBeGreaterThanOrEqual(1)
      expect(domStats.hasInlineFonts).toBe(true)

      await verifyPage.close()

      // Non-blocking warning check for >10MB single image & >25MB total
      const big11Path = path.join(docDir, 'huge-11mb.png')
      const big16Path = path.join(docDir, 'huge-16mb.png')
      fs.writeFileSync(big11Path, Buffer.alloc(11 * 1024 * 1024, 1))
      fs.writeFileSync(big16Path, Buffer.alloc(16 * 1024 * 1024, 2))
      await setSourceMarkdown(
        page,
        app,
        '# Large Export\n\n![Huge 1](./huge-11mb.png)\n\n![Huge 2](./huge-16mb.png)\n'
      )
      await sendIpcToRenderer(app, 'mt::show-export-dialog', 'styledHtml')
      await expect(page.getByTestId('html-export-size-warning')).toBeVisible({ timeout: 15000 })
      await expect(page.getByTestId('export-center-primary')).toBeEnabled()
      await page.getByTestId('export-center-cancel').click()

      await expectNoRendererErrors(app)
    } finally {
      await restoreSaveDialog(app).catch(() => {})
      await closeElectron(app)
    }
  })

  test('AC-M1-03/04: Copy As submenu emits theme-free light rich HTML in dark theme, plain text without MD, and cleans pasted HTML with single-step Undo', async() => {
    const initialMd = [
      '# Rich Title',
      '',
      'Intro with **bold** and *italic* and `code`.',
      '',
      '- item one',
      '- item two',
      '',
      '| H1 | H2 |',
      '| --- | --- |',
      '| v1 | v2 |',
      '',
      '```ts',
      'const value = 42;',
      '```'
    ].join('\n')

    const { app, page } = await launchElectron([], { waitForReady: false })
    try {
      await waitForEditor(page, 20000)
      await waitForMenuReady(app)
      await setUserPreferences(page, { theme: 'dark' })
      await setSourceMarkdown(page, app, initialMd)

      // Verify Copy As… submenu items exist in Application Menu
      const menuCheck = await app.evaluate(({ Menu }) => {
        const appMenu = Menu.getApplicationMenu()
        const copyAs = appMenu?.getMenuItemById('copyAsMenuItem')
        return {
          hasSubmenu: !!copyAs?.submenu,
          childIds: copyAs?.submenu?.items.map((item) => item.id) ?? []
        }
      })
      expect(menuCheck.hasSubmenu).toBe(true)
      expect(menuCheck.childIds).toEqual([
        'copyAsPlainTextMenuItem',
        'copyAsMarkdownMenuItem',
        'copyAsRichMenuItem',
        'copyAsHtmlMenuItem'
      ])

      await selectAllInEditor(app, page, 'Rich Title')

      // AC-M1-03: Copy as Clean Rich Text in Dark Theme -> light ground, zero .mu-* or --bg-*
      const richPayload = await copyFromMenu(app, page, 'copyAsRichMenuItem')
      expect(richPayload.html).toContain('background-color:#ffffff')
      expect(richPayload.html).toContain('color:#1f2328')
      expect(richPayload.html).not.toMatch(/\bmu-[\w-]+/)
      expect(richPayload.html).not.toMatch(/--bg-[\w-]+|var\(--/)
      expect(richPayload.text).toContain('# Rich Title')

      // Verify pasting copied clean HTML into a neutral contenteditable stays light-ground
      const contentEditableBg = await page.evaluate((copiedHtml) => {
        const host = document.createElement('div')
        host.setAttribute('contenteditable', 'true')
        host.style.backgroundColor = '#ffffff'
        host.innerHTML = copiedHtml
        document.body.appendChild(host)
        const inner = host.firstElementChild as HTMLElement | null
        const style = inner ? getComputedStyle(inner) : null
        const result = {
          bg: style?.backgroundColor ?? '',
          color: style?.color ?? '',
          hasMuClass: Boolean(host.querySelector('[class*="mu-"]'))
        }
        host.remove()
        return result
      }, richPayload.html)
      expect(contentEditableBg.bg).toBe('rgb(255, 255, 255)')
      expect(contentEditableBg.hasMuClass).toBe(false)

      // Copy as Plain Text: no Markdown syntax, empty text/html
      const plainPayload = await copyFromMenu(app, page, 'copyAsPlainTextMenuItem')
      expect(plainPayload.html).toBe('')
      expect(plainPayload.text).toContain('Rich Title')
      expect(plainPayload.text).not.toContain('# Rich Title')
      expect(plainPayload.text).not.toContain('**bold**')

      // AC-M1-04: External dirty Word / Google Docs HTML paste sanitization + single-step Ctrl+Z undo
      const baselineDoc = 'Start paragraph.\n'
      const paragraphSel = '.editor-component span.mu-paragraph-content, .editor-component [data-block-kind="paragraph"]'
      await setSourceMarkdown(page, app, baselineDoc)
      await page.locator(paragraphSel).first().click()
      await page.evaluate((sel) => {
        const root = document.querySelector('.editor-component')
        const target = document.querySelector(sel) as HTMLElement | null
        if (!(root instanceof HTMLElement) || !target) throw new Error('missing paragraph')
        const focusHost = (root.querySelector('[data-inkiva-editor-root]') as HTMLElement | null) ?? root
        focusHost.focus()
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
        let last: Node | null = null
        let n: Node | null
        while ((n = walker.nextNode())) last = n
        const range = document.createRange()
        if (last) {
          range.setStart(last, (last.nodeValue ?? '').length)
          range.collapse(true)
        } else {
          range.selectNodeContents(target)
          range.collapse(false)
        }
        const selObj = window.getSelection()
        selObj?.removeAllRanges()
        selObj?.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
        focusHost.dispatchEvent(
          new KeyboardEvent('keyup', {
            key: 'ArrowRight',
            bubbles: true,
            cancelable: true
          })
        )
      }, paragraphSel)
      await page.waitForTimeout(150)

      await page.evaluate((sel) => {
        const target = document.querySelector(sel)
        if (!target) throw new Error('missing paragraph target')
        const dt = new DataTransfer()
        dt.setData(
          'text/html',
          '<b id="docs-internal-guid-123" style="font-weight:normal;"><p class="MsoNormal"><span style="color:red">Clean&nbsp;&nbsp;Imported</span></p></b>'
        )
        dt.setData('text/plain', 'Clean Imported')
        target.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        )
      }, paragraphSel)

      await expect
        .poll(() => page.locator('.editor-component').innerText(), { timeout: 5000 })
        .toContain('Clean Imported')
      const editorHtmlAfterPaste = await page.locator('.editor-component').innerHTML()
      expect(editorHtmlAfterPaste).not.toContain('docs-internal-guid')
      expect(editorHtmlAfterPaste).not.toContain('MsoNormal')

      // Single-step Undo restores prior state cleanly
      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await expect
        .poll(() => getMarkdownContent(page, app), { timeout: 5000 })
        .toBe(baselineDoc)

      // Escape hatch: Ctrl/Cmd+Shift+V (or pasteAsPlainText) inserts literal text without Markdown/HTML parsing
      await page.locator(paragraphSel).first().click()
      await page.waitForTimeout(100)
      const literalPlainPayload = '**NOT_BOLD** <span>LITERAL_PLAIN</span>'
      await app.evaluate(async({ clipboard }, value) => {
        await clipboard.clear()
        await clipboard.writeText(value)
      }, literalPlainPayload)
      await expect
        .poll(() => app.evaluate(async({ clipboard }) => await clipboard.readText()), { timeout: 5000 })
        .toBe(literalPlainPayload)
      await sendIpcToRenderer(app, 'mt::cm-paste-as-plain-text')
      await expect
        .poll(() => getMarkdownContent(page, app), { timeout: 5000 })
        .toContain(literalPlainPayload)

      await expectNoRendererErrors(app)
    } finally {
      await closeElectron(app)
    }
  })
})
