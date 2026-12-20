import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import {
  clearRendererErrors,
  expectNoRendererErrors,
  getMarkdownContent,
  launchWithMarkdown,
  sendIpcToRenderer
} from './helpers'
import { getSearchHighlightCounts, isInkivayaActive } from './kernelSelectors'
import {
  VIRTUAL_PARAGRAPH_SELECTOR,
  readVirtualSnapshot
} from './virtualizationSelectors'

// Merged from virtualization-editing-operations.spec.ts
test.describe('virtualization: daily editing operations', () => {
  const BLOCK_COUNT = 380

  const buildDocument = (): string =>
    Array.from(
      { length: BLOCK_COUNT },
      (_, index) => `paragraph ${index} virtualization-editing-operation`
    ).join('\n\n') + '\n'

  const readStoreMarkdown = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('#app') as
        | (Element & {
          __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } }
        })
        | null
      const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
        | { _s?: Map<string, { currentFile?: { markdown?: string } | null }> }
        | undefined
      return pinia?._s?.get('editor')?.currentFile?.markdown ?? ''
    })

  const virtualTotalBlocks = async(page: Page): Promise<number> =>
    (await readVirtualSnapshot(page)).totalBlocks

  const expectBoundedVirtualization = async(page: Page): Promise<void> => {
    await expect.poll(() => virtualTotalBlocks(page), { timeout: 8000 }).toBeGreaterThan(300)
    const snapshot = await readVirtualSnapshot(page)
    expect(snapshot.mountedBlocks).toBeGreaterThan(0)
    expect(snapshot.mountedBlocks).toBeLessThan(snapshot.totalBlocks / 2)
  }

  const revealParagraph = async(
    app: ElectronApplication,
    page: Page,
    index: number
  ): Promise<ReturnType<Page['locator']>> => {
    const text = `paragraph ${index} virtualization-editing-operation`
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
    const input = page.locator('.search-bar .search input')
    await expect(input).toBeVisible()
    await input.fill(text)
    await expect(page.locator('.search-result')).toContainText('1 / 1', { timeout: 8000 })
    await expect.poll(async() => (await getSearchHighlightCounts(page)).active, { timeout: 8000 }).toBeGreaterThan(0)
    if (!(await isInkivayaActive(page))) {
      await expect(page.locator('.mu-highlight').first()).toBeVisible({ timeout: 8000 })
    }
    await page.keyboard.press('Escape')

    const paragraph = page.locator(VIRTUAL_PARAGRAPH_SELECTOR).filter({ hasText: text }).first()
    await expect(paragraph).toBeVisible({ timeout: 8000 })
    return paragraph
  }

  test.describe('@virtualization-core virtualization daily editing operations', () => {
    let app: ElectronApplication
    let page: Page
    let filePath: string

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown(buildDocument(), {
        filename: 'virtualization-editing-operations.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      filePath = launched.filePath
      await clearRendererErrors(app)
      await expectBoundedVirtualization(page)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('EDIT-004/EDIT-005: Enter splits a distant virtualized paragraph and accepts immediate typing', async() => {
      const paragraph = await revealParagraph(app, page, 180)
      const inkivaya = await isInkivayaActive(page)
      const beforeTotal = await virtualTotalBlocks(page)
      await paragraph.click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      // Enter is a structural mutation. Wait for that observable model boundary
      // before sending the next real key events; this avoids unrealistically
      // queueing the entire follow-up string in the same Chromium event turn.
      await expect
        .poll(() => virtualTotalBlocks(page), { timeout: 8000 })
        .toBe(inkivaya ? beforeTotal + 1 : BLOCK_COUNT + 1)
      await page.keyboard.type('new paragraph after virtual split', { delay: 10 })

      await expect.poll(() => readStoreMarkdown(page), { timeout: 8000 }).toContain(
        'new paragraph after virtual split'
      )
      await expectBoundedVirtualization(page)
      await expectNoRendererErrors(app)
    })

    test('EDIT-008/EDIT-010/EDIT-011: Backspace and Delete merge adjacent blocks without corrupting virtual block count', async() => {
      const inkivaya = await isInkivayaActive(page)
      const beforeTotal = await virtualTotalBlocks(page)
      const second = page
        .locator(VIRTUAL_PARAGRAPH_SELECTOR)
        .filter({ hasText: /^paragraph 1 virtualization-editing-operation$/ })
        .first()
      await second.click()
      await page.keyboard.press('Home')
      await page.keyboard.press('Backspace')
      await expect
        .poll(() => virtualTotalBlocks(page), { timeout: 8000 })
        .toBe(inkivaya ? beforeTotal - 1 : BLOCK_COUNT - 1)
      let markdown = await readStoreMarkdown(page)
      expect(markdown).toContain('paragraph 0 virtualization-editing-operation')
      expect(markdown).toContain('paragraph 1 virtualization-editing-operation')

      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await expect
        .poll(() => virtualTotalBlocks(page), { timeout: 8000 })
        .toBe(inkivaya ? beforeTotal : BLOCK_COUNT)

      const first = page
        .locator(VIRTUAL_PARAGRAPH_SELECTOR)
        .filter({ hasText: /^paragraph 0 virtualization-editing-operation$/ })
        .first()
      await first.click()
      await page.keyboard.press('End')
      await page.keyboard.press('Delete')
      await expect
        .poll(() => virtualTotalBlocks(page), { timeout: 8000 })
        .toBe(inkivaya ? beforeTotal - 1 : BLOCK_COUNT - 1)
      markdown = await readStoreMarkdown(page)
      expect(markdown).toContain('paragraph 0 virtualization-editing-operation')
      expect(markdown).toContain('paragraph 1 virtualization-editing-operation')
      await expectNoRendererErrors(app)
    })

    test('PASTE-004/PASTE-005/PASTE-008: large multi-paragraph paste grows the logical document while DOM stays bounded', async() => {
      const paragraph = await revealParagraph(app, page, 220)
      await paragraph.click()
      await page.keyboard.press('End')

      const pasted = Array.from(
        { length: 36 },
        (_, index) => `VIRTUAL_PASTE_${index} 中文 mixed 🚀`
      ).join('\n\n')
      await paragraph.evaluate((node, text) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.setData('text/plain', text)
        node.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: dataTransfer,
            bubbles: true,
            cancelable: true
          })
        )
      }, pasted)

      await expect.poll(() => readStoreMarkdown(page), { timeout: 10000 }).toContain(
        'VIRTUAL_PASTE_35 中文 mixed 🚀'
      )
      await expect.poll(() => virtualTotalBlocks(page), { timeout: 10000 }).toBeGreaterThan(
        BLOCK_COUNT + 20
      )
      await expectBoundedVirtualization(page)
      await expectNoRendererErrors(app)
    })

    test('SAVE-001/SAVE-004: save persists the latest revision and the still-unmounted document tail', async() => {
      const first = page
        .locator(VIRTUAL_PARAGRAPH_SELECTOR)
        .filter({ hasText: /^paragraph 0 virtualization-editing-operation$/ })
        .first()
      await first.click()
      await page.keyboard.press('End')
      await page.keyboard.type(' SAVED_LATEST_REVISION', { delay: 0 })
      await expect.poll(() => readStoreMarkdown(page)).toContain('SAVED_LATEST_REVISION')

      await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
      await expect
        .poll(() => fs.readFileSync(filePath, 'utf-8'), { timeout: 10000 })
        .toContain('paragraph 0 virtualization-editing-operation SAVED_LATEST_REVISION')
      const disk = fs.readFileSync(filePath, 'utf-8')
      expect(disk).toContain('paragraph 379 virtualization-editing-operation')
      await expectBoundedVirtualization(page)
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from virtualization-complex-blocks.spec.ts
test.describe('virtualization: complex blocks', () => {
  const FILLERS = 220

  const buildDocument = (): string => {
    const parts: string[] = ['# Virtual complex blocks']
    for (let index = 0; index < FILLERS; index++) {
      parts.push(`before table paragraph ${index}`)
    }
    parts.push(
      'TABLE_NAV_TARGET',
      [
        '| Name | Value |',
        '| --- | --- |',
        '| TABLE_CELL_TARGET | 中文😀 |'
      ].join('\n')
    )
    for (let index = 0; index < FILLERS; index++) {
      parts.push(`between blocks paragraph ${index}`)
    }
    parts.push(
      'CODE_NAV_TARGET',
      '```ts\nconst virtualCode = 1\n```'
    )
    for (let index = 0; index < FILLERS; index++) {
      parts.push(`after code paragraph ${index}`)
    }
    return parts.join('\n\n') + '\n'
  }

  const revealByFind = async(
    app: ElectronApplication,
    page: Page,
    needle: string
  ): Promise<void> => {
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
    const input = page.locator('.search-bar .search input')
    await expect(input).toBeVisible({ timeout: 5000 })
    await input.fill(needle)
    await expect(page.locator('.search-result')).toContainText('1 / 1', { timeout: 8000 })
    await expect.poll(async() => (await getSearchHighlightCounts(page)).active, { timeout: 8000 }).toBeGreaterThan(0)
    if (!(await isInkivayaActive(page))) {
      await expect(page.locator('.mu-highlight').first()).toBeVisible({ timeout: 8000 })
    }
    await page.keyboard.press('Escape')
  }

  const expectBoundedVirtualization = async(page: Page): Promise<void> => {
    const snapshot = await readVirtualSnapshot(page)
    expect(snapshot.enabled).toBe(true)
    expect(snapshot.totalBlocks).toBeGreaterThan(500)
    expect(snapshot.mountedBlocks).toBeGreaterThan(0)
    expect(snapshot.mountedBlocks).toBeLessThan(snapshot.totalBlocks / 2)
  }

  test.describe('@virtualization-core virtualization complex block editing', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown(buildDocument(), {
        filename: 'virtualization-complex-blocks.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)
      await expectBoundedVirtualization(page)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('TABL-004/TABL-012: a distant virtualized table can be edited and undone without full mounting', async() => {
      expect(await page.locator('.editor-component table').count()).toBe(0)

      await revealByFind(app, page, 'TABLE_CELL_TARGET')
      const cell = page.locator('.editor-component td.mu-table-cell').filter({ hasText: 'TABLE_CELL_TARGET' }).first()
      await expect(cell).toBeVisible({ timeout: 8000 })
      await cell.click()
      await page.keyboard.press('End')
      await page.keyboard.insertText('X')

      await expect.poll(() => getMarkdownContent(page, app), { timeout: 8000 }).toContain('TABLE_CELL_TARGETX')
      await expectBoundedVirtualization(page)

      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await expect.poll(() => getMarkdownContent(page, app), { timeout: 8000 }).not.toContain('TABLE_CELL_TARGETX')
      await expect.poll(() => getMarkdownContent(page, app), { timeout: 8000 }).toContain('TABLE_CELL_TARGET')
      await expectNoRendererErrors(app)
    })

    test('CODE-003/CODE-004/CODE-006: a distant fenced code block survives edit, scroll-away, remount and Undo', async() => {
      expect(await page.locator('.editor-component pre.mu-code-block').count()).toBe(0)

      await revealByFind(app, page, 'CODE_NAV_TARGET')
      const code = page.locator('.editor-component pre.mu-code-block .mu-codeblock-content').first()
      await expect(code).toBeVisible({ timeout: 8000 })
      await code.click()
      await page.keyboard.press('End')
      await page.keyboard.insertText(' // edited')

      await expect.poll(() => getMarkdownContent(page, app), { timeout: 8000 }).toContain(
        'const virtualCode = 1 // edited'
      )

      const homeModifier = process.platform === 'darwin' ? 'Meta' : 'Control'
      await page.keyboard.press(`${homeModifier}+Home`)
      const topParagraph = page
        .locator(VIRTUAL_PARAGRAPH_SELECTOR)
        .filter({ hasText: /^before table paragraph 0$/ })
        .first()
      await expect(topParagraph).toBeVisible({ timeout: 8000 })
      await topParagraph.click()
      await expect
        .poll(() => page.locator('.editor-component pre.mu-code-block').count(), { timeout: 8000 })
        .toBe(0)

      await revealByFind(app, page, 'CODE_NAV_TARGET')
      await expect(page.locator('.editor-component pre.mu-code-block .mu-codeblock-content').first())
        .toContainText('const virtualCode = 1 // edited', { timeout: 8000 })
      await expectBoundedVirtualization(page)

      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await expect.poll(() => getMarkdownContent(page, app), { timeout: 8000 }).not.toContain(
        ' // edited'
      )
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from virtualization-selection-history.spec.ts
test.describe('virtualization: selection and history', () => {
  const BLOCK_COUNT = 420

  const buildDocument = (): string =>
    Array.from({ length: BLOCK_COUNT }, (_, index) => `paragraph ${index} daily-edit-regression`).join(
      '\n\n'
    ) + '\n'

  const readStoreMarkdown = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const root = document.querySelector('#app') as
        | (Element & {
          __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } }
        })
        | null
      const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
        | { _s?: Map<string, { currentFile?: { markdown?: string } | null }> }
        | undefined
      return pinia?._s?.get('editor')?.currentFile?.markdown ?? ''
    })

  const scrollToRatio = async(page: Page, ratio: number): Promise<void> => {
    await page.locator('.editor-component').evaluate((node, targetRatio) => {
      const editor = node as HTMLElement
      editor.scrollTop = Math.max(0, (editor.scrollHeight - editor.clientHeight) * targetRatio)
      editor.dispatchEvent(new Event('scroll'))
    }, ratio)
    await expect
      .poll(
        () =>
          page
            .locator('.editor-component')
            .evaluate((node) => (node as HTMLElement).scrollTop),
        { timeout: 5000 }
      )
      .toBeGreaterThan(0)
  }

  const readScrollPosition = (
    page: Page
  ): Promise<{ top: number; max: number }> =>
    page.locator('.editor-component').evaluate((node) => {
      const editor = node as HTMLElement
      return {
        top: editor.scrollTop,
        max: Math.max(0, editor.scrollHeight - editor.clientHeight)
      }
    })

  const pressNativeUndo = async(app: ElectronApplication): Promise<void> => {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win || win.isDestroyed()) throw new Error('No focused editor window found')
      const modifier = process.platform === 'darwin' ? 'meta' : 'control'
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: [modifier] })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: [modifier] })
    })
  }

  test.describe('@virtualization-core virtualization selection + history daily regressions', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown(buildDocument(), {
        filename: 'virtualization-selection-history.md',
        suppressErrorDialog: true,
        waitForEditorTimeout: 30000
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('SEL-012/COMBO-001: mouse drag selection then click elsewhere never throws a renderer/Range error', async() => {
      const paragraphs = page.locator(VIRTUAL_PARAGRAPH_SELECTOR)
      await expect(paragraphs.first()).toBeVisible()
      await expect.poll(() => paragraphs.count()).toBeGreaterThanOrEqual(8)

      const clickAway = await paragraphs.nth(2).boundingBox()
      expect(clickAway).not.toBeNull()
      if (!clickAway) throw new Error('visible paragraph bounds are unavailable')

      // Use Chromium's real pointer-driven word selection. Headless mouse-drag
      // selection across contenteditable spans is not stable across platforms,
      // while double-click creates the same live DOM Range through the browser's
      // native selection path. Cross-block logical selection is covered by
      // virtualization-core.spec.ts.
      await paragraphs.nth(0).dblclick()

      await expect
        .poll(() =>
          page.evaluate(() => {
            const selection = document.getSelection()
            return selection ? selection.toString().length : 0
          })
        )
        .toBeGreaterThan(0)

      await page.mouse.click(clickAway.x + 12, clickAway.y + clickAway.height / 2)
      await expect
        .poll(() =>
          page.evaluate(() => {
            const selection = document.getSelection()
            return selection ? selection.isCollapsed : true
          })
        )
        .toBe(true)

      await page.keyboard.type(' after-click', { delay: 0 })
      await expect.poll(() => readStoreMarkdown(page)).toContain('after-click')
      await expectNoRendererErrors(app)
    })

    test('HIST-001/COMBO-002: edit, scroll away, native Ctrl/Cmd+Z restores content without snapping back to the edit block', async() => {
      const editIndex = 180
      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
      const findInput = page.locator('.search-bar .search input')
      await expect(findInput).toBeVisible()
      await findInput.fill(`paragraph ${editIndex} daily-edit-regression`)
      await expect(page.locator('.search-result')).toContainText('1 / 1', { timeout: 8000 })
      await expect.poll(async() => (await getSearchHighlightCounts(page)).active, { timeout: 8000 }).toBeGreaterThan(0)
      if (!(await isInkivayaActive(page))) {
        const target = page.locator('.mu-highlight').first()
        await expect(target).toBeVisible({ timeout: 8000 })
      }
      await page.keyboard.press('Escape')

      const paragraph = page
        .locator(VIRTUAL_PARAGRAPH_SELECTOR)
        .filter({ hasText: new RegExp(`^paragraph ${editIndex} daily-edit-regression$`) })
        .first()
      await expect(paragraph).toBeVisible()
      await paragraph.click()
      await page.keyboard.press('End')
      await page.keyboard.type(' EDITED', { delay: 0 })
      await expect.poll(() => readStoreMarkdown(page)).toContain(
        `paragraph ${editIndex} daily-edit-regression EDITED`
      )

      // Move the reading viewport far enough that the edited block can leave the
      // retention window. Undo must operate on model history rather than forcing
      // the old DOM block back into view.
      await page.locator('.editor-component').evaluate((node) => {
        const editor = node as HTMLElement
        editor.scrollTop = editor.scrollHeight
        editor.dispatchEvent(new Event('scroll'))
      })
      await expect
        .poll(
          () =>
            page
              .locator(VIRTUAL_PARAGRAPH_SELECTOR)
              .filter({ hasText: /^paragraph 419 daily-edit-regression$/ })
              .count(),
          { timeout: 8000 }
        )
        .toBeGreaterThan(0)
      const beforeUndo = await readScrollPosition(page)
      expect(beforeUndo.max).toBeGreaterThan(0)
      // Virtual height estimates may expand after the bottom window mounts, so a
      // one-shot scrollTop=scrollHeight is not guaranteed to remain at the exact
      // numeric maximum. It must, however, be deep in the document and far from
      // the edited block before Undo is issued.
      expect(beforeUndo.top / beforeUndo.max).toBeGreaterThan(0.85)

      await pressNativeUndo(app)
      await expect.poll(() => readStoreMarkdown(page), { timeout: 5000 }).not.toContain(' EDITED')

      const afterUndo = await readScrollPosition(page)
      expect(Math.abs(afterUndo.top - beforeUndo.top)).toBeLessThanOrEqual(32)
      await expectNoRendererErrors(app)
    })

    test('HIST-003/HIST-004: repeated edits remain undoable and redoable after virtual-window changes', async() => {
      const paragraphs = page.locator(VIRTUAL_PARAGRAPH_SELECTOR)
      const first = paragraphs.filter({ hasText: /^paragraph 0 daily-edit-regression$/ }).first()
      const second = paragraphs.filter({ hasText: /^paragraph 1 daily-edit-regression$/ }).first()

      await first.click()
      await page.keyboard.press('End')
      await page.keyboard.type(' ONE', { delay: 0 })
      await expect.poll(() => readStoreMarkdown(page)).toContain(
        'paragraph 0 daily-edit-regression ONE'
      )

      // Edit a different block so the second mutation is an unambiguous history
      // boundary rather than two text runs Chromium/Muya may coalesce.
      await second.click()
      await page.keyboard.press('End')
      await page.keyboard.type(' TWO', { delay: 0 })
      await expect.poll(() => readStoreMarkdown(page)).toContain(
        'paragraph 1 daily-edit-regression TWO'
      )

      await scrollToRatio(page, 0.6)
      await pressNativeUndo(app)
      await expect.poll(() => readStoreMarkdown(page)).not.toContain(
        'paragraph 1 daily-edit-regression TWO'
      )
      await expect.poll(() => readStoreMarkdown(page)).toContain(
        'paragraph 0 daily-edit-regression ONE'
      )
      await pressNativeUndo(app)
      await expect.poll(() => readStoreMarkdown(page)).not.toContain(
        'paragraph 0 daily-edit-regression ONE'
      )

      // Redo through the product command, so the test does not hard-code the
      // platform-specific redo chord while still exercising restored history.
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        if (!win || win.isDestroyed()) throw new Error('No focused editor window found')
        win.webContents.send('mt::editor-edit-action', 'redo')
      })
      await expect.poll(() => readStoreMarkdown(page)).toContain(
        'paragraph 0 daily-edit-regression ONE'
      )
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        if (!win || win.isDestroyed()) throw new Error('No focused editor window found')
        win.webContents.send('mt::editor-edit-action', 'redo')
      })
      await expect.poll(() => readStoreMarkdown(page)).toContain(
        'paragraph 1 daily-edit-regression TWO'
      )
      await expectNoRendererErrors(app)
    })
  })
})
