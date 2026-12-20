import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import {
  clearRendererErrors,
  expectNoRendererErrors,
  getMarkdownContent,
  launchWithMarkdown,
  placeCaretInEditor,
  setSourceMarkdown,
  setUserPreferences,
  typeIntoEditor,
  waitForMenuReady
} from './helpers'

// Merged from issue-1861-filechange.spec.ts
test.describe('editor regression: Issue #1861 filechange', () => {
  // #1861 — rewriting the open file on disk with byte-identical content (e.g. a
  // git checkout that left it unchanged) fires a watcher 'change', but must NOT
  // mark the tab unsaved or show the "file changed on disk" banner. A genuinely
  // different on-disk content must still warn (when autoReloadOnExternalChange is
  // off) or silently reload (when autoReloadOnExternalChange is on, BL-029).
  //
  // This drives the REAL watcher: it writes the actual file and lets the
  // main-process chokidar watcher -> loadMarkdownFile -> renderer handler run,
  // rather than hand-crafting the IPC payload (which would tautologically match).

  const isDirty = (page: Page) =>
    page.evaluate(() => !!document.querySelector('.editor-tabs li.unsaved'))

  // macOS uses polling + awaitWriteFinish (stabilityThreshold 1000ms), so a disk
  // write surfaces ~1–2s later.
  const WATCH_SETTLE = 2500

  test.describe('Issue #1861 — content-identical file change', () => {
    test('an identical on-disk rewrite stays clean; a real change warns when autoReloadOnExternalChange is off', async() => {
      const { app, page, filePath } = await launchWithMarkdown('hello\nworld\n')
      await waitForMenuReady(app)
      // Disable automatic external reload to exercise the prompt-only warning path.
      await setUserPreferences(page, { autoSave: false, autoReloadOnExternalChange: false })
      await expect
        .poll(() =>
          app.evaluate(({ Menu }) =>
            !!Menu.getApplicationMenu()?.getMenuItemById('autoSaveMenuItem')?.checked
          )
        )
        .toBe(false)
      await page.waitForTimeout(500)
      expect(await isDirty(page)).toBe(false)
      await expect(page.locator('.editor-notifications')).toHaveCount(0)

      // Identical bytes — the watcher fires, but the tab must stay clean and silent.
      fs.writeFileSync(filePath, 'hello\nworld\n', 'utf-8')
      await page.waitForTimeout(WATCH_SETTLE)
      expect(await isDirty(page)).toBe(false)
      await expect(page.locator('.editor-notifications')).toHaveCount(0)

      // A genuine content change shows the disk-change banner while keeping the clean tab clean.
      fs.writeFileSync(filePath, 'hello\nworld\nchanged\n', 'utf-8')
      await expect(page.locator('.editor-notifications')).toBeVisible({ timeout: 8000 })
      expect(await isDirty(page)).toBe(false)

      await app.close()
    })

    test('an identical on-disk rewrite stays clean; a real change silently reloads by default', async() => {
      const { app, page, filePath } = await launchWithMarkdown('hello\nworld\n')
      await waitForMenuReady(app)
      await page.waitForTimeout(500)
      expect(await isDirty(page)).toBe(false)

      // Identical bytes — no notification and no dirty state.
      fs.writeFileSync(filePath, 'hello\nworld\n', 'utf-8')
      await page.waitForTimeout(WATCH_SETTLE)
      expect(await isDirty(page)).toBe(false)
      await expect(page.locator('.editor-notifications')).toHaveCount(0)

      // A genuine content change silently hot-reloads without marking the tab unsaved.
      fs.writeFileSync(filePath, 'hello\nworld\nchanged\n', 'utf-8')
      await expect
        .poll(() => getMarkdownContent(page, app), { timeout: 8000 })
        .toContain('changed')
      await expect(page.locator('.editor-notifications')).toHaveCount(0)
      expect(await isDirty(page)).toBe(false)

      await app.close()
    })
  })
})

// Merged from issue-2800.spec.ts
test.describe('editor regression: Issue #2800', () => {
  test.describe('Issue #2800: typing <pre>...</pre> does not crash', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown('# R\n\n', { suppressErrorDialog: true })
      app = launched.app
      page = launched.page
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('typing literal <pre>test</pre> and continuing does not crash', async() => {
      await typeIntoEditor(page, '<pre>test</pre>')
      await page.waitForTimeout(200)
      await page.keyboard.type(' more text', { delay: 10 })
      await page.waitForTimeout(100)
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Home')
      await page.keyboard.press('End')
      await page.keyboard.type(' tail', { delay: 10 })
      await page.waitForTimeout(200)
      await expectNoRendererErrors(app)
    })

    test('typing other inline HTML tags does not crash', async() => {
      // Adjacent inline HTML opens — same partialRender mismatch family.
      await typeIntoEditor(page, '<span>foo</span>')
      await page.waitForTimeout(100)
      await page.keyboard.type(' bar', { delay: 10 })
      await page.keyboard.press('Home')
      await page.keyboard.press('End')
      await page.waitForTimeout(100)
      await expectNoRendererErrors(app)
    })

    test('typing <pre>...</pre> in typewriter mode does not crash', async() => {
      // Issue title mentions "in typewriter mode". Toggle it via menu and
      // re-run the recipe.
      const { clickMenuById, waitForMenuReady } = await import('./helpers')
      await waitForMenuReady(app)
      await clickMenuById(app, 'typewriterModeMenuItem').catch(() => { /* ok if id differs */ })
      await page.waitForTimeout(100)
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
      await typeIntoEditor(page, '<pre>test</pre>')
      await page.waitForTimeout(150)
      await page.keyboard.type(' x', { delay: 10 })
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from issue-4346.spec.ts
test.describe('editor regression: Issue #4346', () => {
  test.describe('Issue #4346: list-block null guards', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown('# Repro\n\n', { suppressErrorDialog: true })
      app = launched.app
      page = launched.page
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('select-all delete inside a single-item list does not crash', async() => {
      await setSourceMarkdown(page, app, '# Doc\n\n- only item\n')
      await page.waitForTimeout(400)
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
      await page.keyboard.press('ControlOrMeta+A')
      await page.waitForTimeout(50)
      await page.keyboard.press('Delete')
      await page.waitForTimeout(200)
      await page.keyboard.type(' ', { delay: 10 })
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('backspace through every list item until list is empty does not crash', async() => {
      await setSourceMarkdown(page, app, '# Doc\n\n- a\n- b\n- c\n')
      await page.waitForTimeout(400)
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
      await page.evaluate(() => {
        const items = document.querySelectorAll('.editor-component ul li span.mu-paragraph-content')
        const last = items[items.length - 1] as HTMLElement | null
        if (!last) return
        const range = document.createRange()
        range.selectNodeContents(last)
        range.collapse(false)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
      })
      await page.waitForTimeout(100)
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Backspace')
        await page.waitForTimeout(20)
      }
      await page.keyboard.type('x', { delay: 10 })
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('task list to bullet list transitions do not crash', async() => {
      await setSourceMarkdown(page, app, '# Doc\n\n- [ ] task one\n- [x] task two\n- regular item\n')
      await page.waitForTimeout(400)
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
      await page.evaluate(() => {
        const items = document.querySelectorAll('.editor-component li span.mu-paragraph-content')
        const last = items[items.length - 1] as HTMLElement | null
        if (!last) return
        const range = document.createRange()
        range.selectNodeContents(last)
        range.collapse(true) // start
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
      })
      await page.waitForTimeout(100)
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press('Backspace')
        await page.waitForTimeout(15)
      }
      await page.keyboard.type('z', { delay: 5 })
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('paste HTML with empty list does not crash', async() => {
      const html = '<p>Before</p><ul></ul><ul><li></li></ul><ol></ol><p>After</p>'
      await page.evaluate((h) => {
        const target = document.querySelector('.editor-component span.mu-paragraph-content') as HTMLElement | null
        if (!target) return
        const range = document.createRange()
        range.selectNodeContents(target)
        range.collapse(false)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
        const dt = new DataTransfer()
        dt.setData('text/html', h)
        dt.setData('text/plain', 'Before After')
        target.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        )
      }, html)
      await page.waitForTimeout(500)
      await page.keyboard.type(' more', { delay: 5 })
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from issue-4356.spec.ts
test.describe('editor regression: Issue #4356', () => {
  const CUSTOM_PROTOCOL_DOC =
    '# Repro\n\n[sambesi://localhost/node/11164](sambesi://localhost/node/11164)\n'

  const ANCHOR_LINK_DOC = '# Top\n\nsome text\n\n[go to top](#top)\n'

  test.describe('Issue #4356: link popover with an unsupported protocol href', () => {
    let app: ElectronApplication
    let page: Page

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('popover offers only unlink and the renderer does not crash', async() => {
      const launched = await launchWithMarkdown(CUSTOM_PROTOCOL_DOC, {
        suppressErrorDialog: true
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)

      const isInkivaya = (await page.locator('[data-inkiva-kernel="inkivaya"]').count()) > 0
      const link = page.locator(isInkivaya ? 'a.mu-link' : 'span.mu-link').first()
      await link.waitFor({ state: 'visible', timeout: 10000 })
      await link.hover()

      const popover = page.locator('.mu-link-tools-container')
      await popover.locator('li.item.unlink').waitFor({ state: 'visible', timeout: 5000 })
      await expect(popover.locator('li.item.jump')).toHaveCount(0)

      await page.waitForTimeout(500)
      await expectNoRendererErrors(app)
    })

    test('anchor links still offer jump and clicking it does not crash', async() => {
      const launched = await launchWithMarkdown(ANCHOR_LINK_DOC, {
        suppressErrorDialog: true
      })
      app = launched.app
      page = launched.page
      await clearRendererErrors(app)

      const isInkivaya = (await page.locator('[data-inkiva-kernel="inkivaya"]').count()) > 0
      const link = page.locator(isInkivaya ? 'a.mu-link' : 'span.mu-link').first()
      await link.waitFor({ state: 'visible', timeout: 10000 })
      await link.hover()

      const jumpButton = page.locator('.mu-link-tools-container li.item.jump')
      await jumpButton.waitFor({ state: 'visible', timeout: 5000 })
      await jumpButton.click()

      // Give a (potential) error time to propagate over IPC.
      await page.waitForTimeout(500)
      await expectNoRendererErrors(app)
    })
  })
})

// Merged from issue-4374.spec.ts
test.describe('editor regression: Issue #4374', () => {
  const placeCaretInSpanContaining = async(page: Page, needle: string) => {
    await page.evaluate((text) => {
      const spans = document.querySelectorAll('.editor-component span.mu-paragraph-content')
      let target: HTMLElement | null = null
      for (const span of spans) {
        if ((span.textContent ?? '').includes(text)) {
          target = span as HTMLElement
          break
        }
      }
      if (!target) return
      const range = document.createRange()
      range.selectNodeContents(target)
      range.collapse(false) // caret at end
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    }, needle)
    await page.waitForTimeout(150)
  }

  test.describe('Issue #4374: enterHandler chopBlockByCursor nextSibling crash', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeEach(async() => {
      const launched = await launchWithMarkdown('# Repro\n\n', { suppressErrorDialog: true })
      app = launched.app
      page = launched.page
      await placeCaretInEditor(page)
      await clearRendererErrors(app)
    })

    test.afterEach(async() => {
      if (app) await app.close()
    })

    test('Enter inside the second paragraph of a loose list item does not crash', async() => {
      const md = '# Doc\n\n- first paragraph\n\n  second paragraph\n\n- another item\n'
      await setSourceMarkdown(page, app, md)
      await page.waitForTimeout(500)
      await placeCaretInSpanContaining(page, 'second paragraph')
      await clearRendererErrors(app)

      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('Enter in the trailing paragraph of a task list item does not crash', async() => {
      const md = '# Doc\n\n- [ ] task line\n\n  trailing paragraph\n'
      await setSourceMarkdown(page, app, md)
      await page.waitForTimeout(500)
      await placeCaretInSpanContaining(page, 'trailing paragraph')
      await clearRendererErrors(app)

      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('Enter in a paragraph after a nested sublist in a loose item does not crash', async() => {
      const md =
        '# Doc\n\n' +
        '- main paragraph\n' +
        '\n' +
        '  - sub one\n' +
        '  - sub two\n' +
        '\n' +
        '  tail paragraph\n'
      await setSourceMarkdown(page, app, md)
      await page.waitForTimeout(500)
      await placeCaretInSpanContaining(page, 'tail paragraph')
      await clearRendererErrors(app)

      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('Enter mid-paragraph in second paragraph of loose list item does not crash', async() => {
      const md = '# Doc\n\n- alpha\n\n  beta gamma delta\n'
      await setSourceMarkdown(page, app, md)
      await page.waitForTimeout(500)
      await placeCaretInSpanContaining(page, 'beta gamma delta')
      await page.keyboard.press('Home')
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
      await clearRendererErrors(app)

      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
    })

    test('Enter at end of a single-paragraph list item still creates a new item', async() => {
      // Sanity check that the historical [p] / [p, sublist] code paths still
      // behave: a single-paragraph normal list item splitting on Enter must
      // continue to yield a new list item, not regress to a paragraph break.
      const md = '# Doc\n\n- one\n- two\n'
      await setSourceMarkdown(page, app, md)
      await page.waitForTimeout(500)

      const liCountBefore = await page.evaluate(
        () => document.querySelectorAll('.editor-component ul > li').length
      )

      await placeCaretInSpanContaining(page, 'one')
      await clearRendererErrors(app)

      await page.keyboard.press('Enter')
      await page.waitForTimeout(200)
      await page.keyboard.type('inserted', { delay: 5 })
      await page.waitForTimeout(200)

      const liCountAfter = await page.evaluate(
        () => document.querySelectorAll('.editor-component ul > li').length
      )
      // Splitting `- one` into `- one` + `- inserted` must yield one more <li>,
      // not collapse to a paragraph break or duplicate the original item.
      expect(liCountAfter).toBe(liCountBefore + 1)
      await expectNoRendererErrors(app)
    })
  })
})
