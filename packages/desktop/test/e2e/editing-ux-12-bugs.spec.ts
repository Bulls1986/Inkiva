import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  clearRendererErrors,
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  expectNoRendererErrors,
  getMarkdownContent,
  launchElectron,
  launchWithMarkdown,
  setSourceMarkdown,
  showSidebarPanel,
  waitForEditor,
  waitForMenuReady
} from './helpers'

// ---------------------------------------------------------------------------
// CI-required regression gate for the 12 macOS WYSIWYG editing UX defects
// reported in Inkiva-编写体验缺陷记录.md (v0.17.4).
//
// Core rule: every test starts from an empty (or explicitly seeded) document,
// drives REAL keyboard typing / menu actions, waits for async selectionchange
// to settle, continues typing, and verifies DOM blocks + caret/selection +
// serialized Markdown (+ save & reopen where applicable).
// ---------------------------------------------------------------------------

const ONE_BY_ONE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const backgroundEnv =
  process.platform === 'darwin' ? { INKIVA_E2E_BACKGROUND: '1' } : undefined

const clickEditorRoot = async(page: Page): Promise<void> => {
  await page.click('.editor-component', { timeout: 5000 })
  await page.waitForTimeout(80)
}

const resetToEmpty = async(page: Page, app: ElectronApplication): Promise<void> => {
  await setSourceMarkdown(page, app, '')
  await page.waitForTimeout(100)
  await clickEditorRoot(page)
  await clearRendererErrors(app)
}

const selectAllInEditor = async(page: Page, app: ElectronApplication): Promise<void> => {
  await clickMenuById(app, 'selectAllMenuItem').catch(async() => {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.press(`${mod}+a`)
  })
  await page.waitForTimeout(100)
}

const clickFormatClearMenuItem = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const menu = Menu.getApplicationMenu()
    if (!menu) throw new Error('Application menu is not built yet')
    const formatMenu = menu.getMenuItemById('formatMenuItem')
    const items = formatMenu?.submenu?.items ?? []
    const clearItem = items[items.length - 1]
    if (!clearItem) throw new Error('Clear format menu item not found')
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    clearItem.click(undefined, win, win ? win.webContents : undefined)
  })
}

const getFormatMenuChecked = async(app: ElectronApplication, id: string): Promise<boolean> =>
  await app.evaluate(({ Menu }, menuId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(menuId)
    if (!item) throw new Error(`Menu item not found: ${menuId}`)
    return Boolean(item.checked)
  }, id)

const triggerUndo = async(page: Page, app: ElectronApplication): Promise<void> => {
  const handled = await app.evaluate(({ Menu, BrowserWindow }) => {
    const menu = Menu.getApplicationMenu()
    const item = menu?.getMenuItemById('undoMenuItem')
    if (!item) return false
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    item.click(undefined, win, win ? win.webContents : undefined)
    return true
  })
  if (!handled) {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.press(`${mod}+z`)
  }
  await page.waitForTimeout(120)
}

const triggerSave = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const menu = Menu.getApplicationMenu()
    if (!menu) throw new Error('Application menu is not built yet')
    const fileMenu = menu.getMenuItemById('fileMenu')
    const saveItem = fileMenu?.submenu?.items.find((item) => {
      const acc = (item.accelerator ?? '').toLowerCase()
      return (acc === 'command+s' || acc === 'ctrl+s' || acc === 'cmdorctrl+s')
    })
    if (!saveItem) throw new Error('Save menu item not found')
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    saveItem.click(undefined, win, win ? win.webContents : undefined)
  })
}

const getActiveBlockIndex = async(page: Page): Promise<number> =>
  await page.evaluate(() => {
    const sel = window.getSelection()
    let node: Node | null = sel?.anchorNode ?? null
    while (node && node !== document.body) {
      if (node instanceof HTMLElement && node.hasAttribute('data-block-index')) {
        return Number(node.getAttribute('data-block-index'))
      }
      node = node.parentNode
    }
    return -1
  })

const getActiveBlockRectY = async(page: Page): Promise<{ top: number; height: number } | null> =>
  await page.evaluate(() => {
    const sel = window.getSelection()
    let node: Node | null = sel?.anchorNode ?? null
    while (node && node !== document.body) {
      if (node instanceof HTMLElement && node.hasAttribute('data-block-index')) {
        const rect = node.getBoundingClientRect()
        return { top: rect.top, height: rect.height }
      }
      node = node.parentNode
    }
    return null
  })

const getTocText = async(app: ElectronApplication, page: Page): Promise<string> => {
  await showSidebarPanel(app, page, 'toc')
  return await page.locator('.side-bar .right-column .side-bar-toc').innerText()
}

test.describe('Editing UX 12-bug regression gate', () => {
  let app: ElectronApplication
  let page: Page
  let baseFilePath: string
  const tempDirs: string[] = []

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('', {
      suppressErrorDialog: true,
      env: backgroundEnv
    })
    app = launched.app
    page = launched.page
    baseFilePath = launched.filePath
  })

  test.afterAll(async() => {
    if (app) await app.close()
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    }
  })

  test.beforeEach(async() => {
    await resetToEmpty(page, app)
  })

  test('#1 first paragraph single Enter creates a second block, moves caret down, and survives save+reopen', async() => {
    await page.keyboard.type('a', { delay: 25 })
    await page.waitForTimeout(100)
    const firstBlockRect = await getActiveBlockRectY(page)

    await page.keyboard.press('Enter')
    // Wait past async selectionchange round-trip before typing next line.
    await page.waitForTimeout(350)

    const blockCountAfterEnter = await page.locator('.editor-component [data-block-index]').count()
    expect(blockCountAfterEnter).toBeGreaterThanOrEqual(2)
    const blockIdxAfterEnter = await getActiveBlockIndex(page)
    expect(blockIdxAfterEnter).toBeGreaterThanOrEqual(1)
    const secondBlockEl = page.locator('.editor-component [data-block-index="1"]')
    await expect(secondBlockEl).toBeVisible()
    const secondBlockRect = await secondBlockEl.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, height: r.height }
    })
    expect(secondBlockRect.height).toBeGreaterThan(0)
    expect(firstBlockRect).not.toBeNull()
    if (firstBlockRect) {
      expect(secondBlockRect.top).toBeGreaterThan(firstBlockRect.top)
    }

    await page.keyboard.type('x', { delay: 25 })
    await page.waitForTimeout(150)

    const md = await getMarkdownContent(page, app)
    expect(md.replace(/\r\n/g, '\n').trimEnd()).toBe('a\nx')

    // Persist to disk and reopen in a fresh isolated app instance.
    await triggerSave(app)
    await expect.poll(() => fs.readFileSync(baseFilePath, 'utf-8').replace(/\r\n/g, '\n').trimEnd(), {
      timeout: 5000
    }).toBe('a\nx')

    const reopened = await launchElectron([baseFilePath], {
      suppressErrorDialog: true,
      waitForReady: false,
      env: backgroundEnv
    })
    try {
      await waitForEditor(reopened.page)
      await waitForMenuReady(reopened.app)
      const reopenedMd = await getMarkdownContent(reopened.page, reopened.app)
      expect(reopenedMd.replace(/\r\n/g, '\n').trimEnd()).toBe('a\nx')
    } finally {
      await reopened.app.close()
    }
    await expectNoRendererErrors(app)
  })

  test('#1 first headings H1–H6 single Enter moves into new paragraph without polluting heading or outline', async() => {
    for (let level = 1; level <= 6; level++) {
      await resetToEmpty(page, app)
      const title = `TitleH${level}`
      await page.keyboard.type(title, { delay: 15 })
      await page.waitForTimeout(80)
      await clickMenuById(app, `heading${level}MenuItem`)
      await page.waitForTimeout(100)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(350)
      await page.keyboard.type('body', { delay: 15 })
      await page.waitForTimeout(120)

      const md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
      expect(md).toBe(`${'#'.repeat(level)} ${title}\nbody`)

      const headingEl = page.locator(`.editor-component h${level}`).first()
      await expect(headingEl).toContainText(title)
      await expect(headingEl).not.toContainText('body')
    }

    // Blank document heading preset (⌘1 / heading1MenuItem) creates heading immediately.
    await resetToEmpty(page, app)
    await clickMenuById(app, 'heading1MenuItem')
    await page.waitForTimeout(100)
    await page.keyboard.type('PresetTitle', { delay: 20 })
    await page.waitForTimeout(150)

    const presetMd = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(presetMd).toBe('# PresetTitle')
    await expect(page.locator('.editor-component h1').first()).toContainText('PresetTitle')
    await expect.poll(() => getTocText(app, page), { timeout: 5000 }).toContain('PresetTitle')
    await expectNoRendererErrors(app)
  })

  test('#2 code fence inserts caret inside fence and clicking below after source toggle preserves closing fence', async() => {
    // Empty paragraph insertion
    await clickMenuById(app, 'codeFencesMenuItem')
    await page.waitForTimeout(120)
    await page.keyboard.type('x', { delay: 20 })
    await page.waitForTimeout(120)

    let md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).toMatch(/```[\s\S]*\nx\n```/)
    expect(md).not.toContain('```x')

    // After source round-trip, click blank area below block -> ArrowDown -> type "after"
    await enterSourceMode(page, app)
    await exitSourceMode(page, app)
    await page.waitForTimeout(120)

    const box = await page.locator('.editor-component').boundingBox()
    expect(box).not.toBeNull()
    if (box) {
      await page.mouse.click(box.x + 80, box.y + box.height - 20)
    }
    await page.waitForTimeout(100)
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(100)
    await page.keyboard.type('after', { delay: 20 })
    await page.waitForTimeout(150)

    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).not.toContain('```after')
    expect(md).toMatch(/```\n+after/)
    await expectNoRendererErrors(app)
  })

  test('#3 math block keeps caret inside $$ for both existing text and empty paragraph', async() => {
    // Existing text "x" converted to math block
    await page.keyboard.type('x', { delay: 20 })
    await page.waitForTimeout(80)
    await clickMenuById(app, 'mathBlockMenuItem')
    await page.waitForTimeout(120)
    await page.keyboard.type('y', { delay: 20 })
    await page.waitForTimeout(120)

    let md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).toContain('$$\nxy\n$$')
    expect(md).not.toContain('$$y')
    await expect(page.locator('.editor-component .katex-error')).toHaveCount(0)

    // Empty paragraph math block insertion
    await resetToEmpty(page, app)
    await clickMenuById(app, 'mathBlockMenuItem')
    await page.waitForTimeout(120)
    await page.keyboard.type('z^2', { delay: 20 })
    await page.waitForTimeout(120)

    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).toContain('$$\nz^2\n$$')
    await expect(page.locator('.editor-component .katex-error')).toHaveCount(0)
    await expectNoRendererErrors(app)
  })

  test('#4 table end supports ArrowDown, empty-row Enter, and click-below exits without adding 4th column', async() => {
    const insertDefaultTable = async(): Promise<void> => {
      await clickMenuById(app, 'tableMenuItem')
      const dialog = page.locator('.el-dialog:visible').first()
      await expect(dialog).toBeVisible({ timeout: 5000 })
      await dialog.locator('button.el-button--primary').click()
      await expect(page.locator('.el-overlay-dialog.is-closing')).toHaveCount(0, { timeout: 5000 })
      await expect(page.locator('.el-overlay:visible')).toHaveCount(0, { timeout: 5000 })
      await expect(page.locator('.editor-component table').first()).toBeVisible({ timeout: 5000 })
      await page.waitForTimeout(120)
    }

    const assertTableHasThreeCols = async(): Promise<void> => {
      const colCounts = await page.evaluate(() => {
        const table = document.querySelector('.editor-component table')
        if (!table) return []
        return Array.from(table.querySelectorAll('tr')).map(
          (tr) => tr.querySelectorAll('th,td').length
        )
      })
      expect(colCounts.length).toBeGreaterThanOrEqual(2)
      for (const count of colCounts) {
        expect(count).toBe(3)
      }
    }

    // Path A: last row last cell -> ArrowDown -> type "afterDown"
    await insertDefaultTable()
    const lastCellA = page.locator('.editor-component table tr').last().locator('td,th').last()
    await lastCellA.click()
    await page.waitForTimeout(80)
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(100)
    await page.keyboard.type('afterDown', { delay: 20 })
    await page.waitForTimeout(150)
    await assertTableHasThreeCols()
    let md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).toMatch(/\|\s*\n+afterDown/)

    // Path B: empty last row -> Enter -> type "afterEnter"
    await resetToEmpty(page, app)
    await insertDefaultTable()
    const lastCellB = page.locator('.editor-component table tr').last().locator('td,th').last()
    await lastCellB.click()
    await page.waitForTimeout(80)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(120)
    await page.keyboard.type('afterEnter', { delay: 20 })
    await page.waitForTimeout(150)
    await assertTableHasThreeCols()
    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).toMatch(/\|\s*\n+afterEnter/)

    // Path C: click blank area below table -> type "afterClick"
    await resetToEmpty(page, app)
    await insertDefaultTable()
    const tableBox = await page.locator('.editor-component table').first().boundingBox()
    expect(tableBox).not.toBeNull()
    if (tableBox) {
      await page.mouse.click(tableBox.x + 60, tableBox.y + tableBox.height + 40)
    }
    await page.waitForTimeout(100)
    await page.keyboard.type('afterClick', { delay: 20 })
    await page.waitForTimeout(150)
    await assertTableHasThreeCols()
    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(md).toMatch(/\|\s*\n+afterClick/)
    await expectNoRendererErrors(app)
  })

  test('#5 typing "- [ ] Task" key-by-key renders task checkbox without extra bracket', async() => {
    for (const ch of ['-', ' ', '[', ' ', ']', ' ']) {
      await page.keyboard.type(ch, { delay: 30 })
      await page.waitForTimeout(40)
    }
    await page.keyboard.type('Task', { delay: 25 })
    await page.waitForTimeout(150)

    const md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('- [ ] Task')
    expect(md).not.toContain('[] ]')
    await expect(page.locator('.editor-component input[type="checkbox"]').first()).toBeVisible()
    await expectNoRendererErrors(app)
  })

  test('#6 empty-caret bold preset toggles cleanly and ArrowRight exits inline formatting boundaries', async() => {
    // Empty position preset: toggle on -> type text -> wrapped
    await clickMenuById(app, 'strongMenuItem')
    await page.waitForTimeout(100)
    await page.keyboard.type('boldtext', { delay: 20 })
    await page.waitForTimeout(120)
    let md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('**boldtext**')

    // Empty position preset: toggle on then off with no text leaves no dirty markers
    await resetToEmpty(page, app)
    await clickMenuById(app, 'strongMenuItem')
    await page.waitForTimeout(80)
    await clickMenuById(app, 'strongMenuItem')
    await page.waitForTimeout(100)
    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('')

    // Bold selection -> ArrowRight once -> continue typing plain text
    await resetToEmpty(page, app)
    await page.keyboard.type('bold', { delay: 20 })
    await selectAllInEditor(page, app)
    await clickMenuById(app, 'strongMenuItem')
    await page.waitForTimeout(100)
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(80)
    await page.keyboard.type('plain', { delay: 20 })
    await page.waitForTimeout(120)
    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('**bold**plain')

    // Inline code selection -> ArrowRight once -> continue typing plain text
    await resetToEmpty(page, app)
    await page.keyboard.type('code', { delay: 20 })
    await selectAllInEditor(page, app)
    await clickMenuById(app, 'inlineCodeMenuItem')
    await page.waitForTimeout(100)
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(80)
    await page.keyboard.type('plain', { delay: 20 })
    await page.waitForTimeout(120)
    md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('`code`plain')
    await expectNoRendererErrors(app)
  })

  test('#7 horizontal line after paragraph inserts blank separator (no Setext H2) and puts caret below', async() => {
    await page.keyboard.type('Before', { delay: 20 })
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    await clickMenuById(app, 'horizontalLineMenuItem')
    await page.waitForTimeout(150)
    await page.keyboard.type('X', { delay: 20 })
    await page.waitForTimeout(150)

    const md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
    expect(md).toBe('Before\n\n---\n\nX')
    await expect(page.locator('.editor-component h2')).toHaveCount(0)
    await expect(page.locator('.editor-component [data-block-kind="thematic-break"]')).toHaveCount(1)
    await expectNoRendererErrors(app)
  })

  test('#8 saved doc copies image to ./assets/ without empty ![]() and unsaved relocate handles photo(1).png', async() => {
    const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-e2e-imgsrc-'))
    tempDirs.push(extDir)
    const savedPic = path.join(extDir, 'sample.png')
    const parenPic = path.join(extDir, 'photo(1).png')
    fs.writeFileSync(savedPic, Buffer.from(ONE_BY_ONE_PNG_BASE64, 'base64'))
    fs.writeFileSync(parenPic, Buffer.from(ONE_BY_ONE_PNG_BASE64, 'base64'))

    // Path A: saved doc -> ⌘⇧I (imageMenuItem) -> browse local -> guide modal copy-to-assets -> confirm -> OK
    await app.evaluate(({ dialog }, pickedPath) => {
      dialog.showOpenDialog = async() => ({ canceled: false, filePaths: [pickedPath] })
    }, savedPic)

    await clickMenuById(app, 'imageMenuItem')
    await page.waitForSelector('.mu-image-selector', { state: 'attached', timeout: 5000 })
    await page.locator('.mu-image-selector button', { hasText: '浏览本地' }).click()

    const guideModal = page.locator('[data-testid="image-storage-guide-modal"]')
    await expect(guideModal).toBeVisible({ timeout: 5000 })
    // Clicking inside the guide modal must NOT destroy the image selector float.
    await page.locator('[data-testid="img-guide-confirm"]').click()
    await expect(guideModal).toBeHidden({ timeout: 5000 })

    const srcInput = page.locator('.mu-image-selector input.src')
    await expect(srcInput).toBeAttached({ timeout: 5000 })
    await expect.poll(() => srcInput.inputValue(), { timeout: 5000 }).toContain('./assets/')
    await page.locator('.mu-image-selector button.role-button.primary').click()
    await page.waitForTimeout(200)

    const savedMd = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n')
    expect(savedMd).not.toContain('![]()')
    expect(savedMd).toMatch(/!\[.*\]\(\.\/assets\/[^)]+\)/)

    const loadedImg = page.locator('.editor-component img').first()
    await expect(loadedImg).toBeAttached({ timeout: 5000 })
    await expect.poll(() => loadedImg.evaluate((el) => {
      const img = el as HTMLImageElement
      return img.complete && img.naturalWidth > 0
    }), { timeout: 5000 }).toBe(true)

    // Path B: unsaved doc with missing image -> relocate to external photo(1).png
    const unsaved = await launchElectron([], {
      suppressErrorDialog: true,
      waitForReady: false,
      env: backgroundEnv
    })
    try {
      await waitForEditor(unsaved.page)
      await waitForMenuReady(unsaved.app)
      await unsaved.app.evaluate(({ dialog }, pickedPath) => {
        dialog.showOpenDialog = async() => ({ canceled: false, filePaths: [pickedPath] })
      }, parenPic)

      await setSourceMarkdown(unsaved.page, unsaved.app, '![Broken](missing.png)\n')
      await unsaved.page.waitForTimeout(300)

      const relocateBtn = unsaved.page.locator('[data-missing-action="relocate"]').first()
      await expect(relocateBtn).toBeVisible({ timeout: 5000 })
      await relocateBtn.click()
      await unsaved.page.waitForTimeout(300)

      const relocatedMd = (await getMarkdownContent(unsaved.page, unsaved.app)).replace(/\r\n/g, '\n')
      expect(relocatedMd).toContain('<')
      expect(relocatedMd).toContain('photo(1).png>')

      const relocatedImg = unsaved.page.locator('.editor-component img').first()
      await expect(relocatedImg).toBeAttached({ timeout: 5000 })
      await expect.poll(() => relocatedImg.evaluate((el) => {
        const img = el as HTMLImageElement
        return img.complete && img.naturalWidth > 0
      }), { timeout: 5000 }).toBe(true)
      await expect(unsaved.page.locator('[data-testid="missing-image-card"]')).toHaveCount(0)
    } finally {
      await unsaved.app.close()
    }
    await expectNoRendererErrors(app)
  })

  test('#9–#12 format menu/shortcuts apply underline, sup, sub, highlight, inline math, clear format with synced checkmarks and undo', async() => {
    const cases: Array<{
      id: string
      input: string
      expected: string
    }> = [
      { id: 'underlineMenuItem', input: 'underline', expected: '<u>underline</u>' },
      { id: 'superscriptMenuItem', input: 'strike', expected: '<sup>strike</sup>' },
      { id: 'subscriptMenuItem', input: 'strike', expected: '<sub>strike</sub>' },
      { id: 'highlightMenuItem', input: 'strike', expected: '==strike==' },
      { id: 'inlineMathMenuItem', input: 'x^2', expected: '$x^2$' }
    ]

    for (const item of cases) {
      await resetToEmpty(page, app)
      await page.keyboard.type(item.input, { delay: 15 })
      await selectAllInEditor(page, app)
      await clickMenuById(app, item.id)
      await page.waitForTimeout(150)

      const md = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
      expect(md, `${item.id} markdown`).toBe(item.expected)
      expect(await getFormatMenuChecked(app, item.id), `${item.id} checked after apply`).toBe(true)

      await triggerUndo(page, app)
      const undoneMd = (await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()
      expect(undoneMd, `${item.id} markdown after undo`).toBe(item.input)
      expect(await getFormatMenuChecked(app, item.id), `${item.id} checked after undo`).toBe(false)
    }

    // #12 Clear format on both inner selection and full selection (including **)
    await resetToEmpty(page, app)
    await page.keyboard.type('Bold', { delay: 15 })
    await selectAllInEditor(page, app)
    await clickMenuById(app, 'strongMenuItem')
    await page.waitForTimeout(120)
    expect((await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()).toBe('**Bold**')
    expect(await getFormatMenuChecked(app, 'strongMenuItem')).toBe(true)

    // Keep inner word selected and invoke Format -> Clear Format
    await clickFormatClearMenuItem(app)
    await page.waitForTimeout(150)
    expect((await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()).toBe('Bold')
    expect(await getFormatMenuChecked(app, 'strongMenuItem')).toBe(false)

    // Re-apply bold, select full text including markers (⌘A), then clear format
    await triggerUndo(page, app)
    await page.waitForTimeout(100)
    await selectAllInEditor(page, app)
    await clickFormatClearMenuItem(app)
    await page.waitForTimeout(150)
    expect((await getMarkdownContent(page, app)).replace(/\r\n/g, '\n').trimEnd()).toBe('Bold')
    expect(await getFormatMenuChecked(app, 'strongMenuItem')).toBe(false)

    await expectNoRendererErrors(app)
  })
})
