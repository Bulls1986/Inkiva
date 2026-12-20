import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  focusEditor,
  launchWithMarkdown,
  sendIpcToRenderer,
  setUserPreferences,
  showSidebarPanel,
  waitForEditor,
  waitForMenuReady
} from './helpers'

// Merged from source-math.spec.ts
test.describe('source mode: math', () => {
  // Regression test for https://github.com/marktext/marktext/issues/4121
  // Underscores inside inline math (`$...$`) and block math (`$$...$$`) must
  // not be highlighted as Markdown emphasis in the source view: in math mode
  // they are subscript operators, not italic delimiters.
  const FIXTURE = [
    '$\\text{F}_\\text{A} = \\text{F}_\\text{B}$ vs. $F_A = F_B$',
    '',
    '$$',
    '\\sum_{i=1}^{n} a_{i} = b_{i}',
    '$$',
    '',
    'I owe $5 and you owe $10 only.',
    ''
  ].join('\n')

  interface CMInstance {
    lastLine(): number
    getLine(n: number): string
    getTokenAt(pos: { line: number; ch: number }, precise?: boolean): unknown
  }

  const readSourceState = async(page: Page) => {
    await page.waitForFunction(
      () => {
        const root = document.querySelector('.source-code .cm-editor') as
          | (Element & { cm6Adapter?: CMInstance })
          | null
        if (!root || !root.cm6Adapter) return false
        const cm = root.cm6Adapter
        const last = cm.lastLine()
        cm.getTokenAt({ line: last, ch: cm.getLine(last).length }, true)
        return true
      },
      null,
      { timeout: 5000 }
    )

    return page.evaluate(() => {
      const emTexts = Array.from(document.querySelectorAll('.source-code .cm-editor .tok-emphasis')).map(
        (s) => s.textContent
      )
      const mathInline = document.querySelectorAll('.source-code .cm-editor .cm-math-inline').length
      const mathBlock = document.querySelectorAll('.source-code .cm-editor .cm-math-block').length
      return { emTexts, mathInline, mathBlock }
    })
  }

  test.describe('Source view: math tokenization (#4121)', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(FIXTURE)
      app = launched.app
      page = launched.page
      await enterSourceMode(page, app)
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('underscores inside $...$ are not styled as Markdown emphasis', async() => {
      const { emTexts, mathInline } = await readSourceState(page)
      // There is no Markdown emphasis (`_word_` or `*word*`) outside math in the
      // fixture, so any `.cm-em` span proves the bug.
      expect(emTexts).toEqual([])
      // And the inline-math regions must actually be classified as math.
      expect(mathInline).toBeGreaterThan(0)
    })

    test('underscores inside $$...$$ block math are not styled as emphasis', async() => {
      const { mathBlock } = await readSourceState(page)
      expect(mathBlock).toBeGreaterThan(0)
    })

    test('a lone $ followed by no closing $ does not enter math mode', async() => {
      // The fixture's last paragraph has `$5 ... $10 only.` (no third $),
      // so any `$` after the second one must not start an unbounded math span.
      const lastLineHasMath = await page.evaluate(() => {
        const root = document.querySelector('.source-code .cm-editor')
        if (!root) return false
        const spans = root.querySelectorAll('.cm-math-inline, .cm-math-block')
        for (const span of spans) {
          if (span.textContent && span.textContent.includes('only')) return true
        }
        return false
      })
      expect(lastLineHasMath).toBe(false)
    })
  })
})

// Merged from source-mode-menu-disabled-3531.spec.ts
test.describe('source mode: menu disabled (#3531)', () => {
  // #3531 — Paragraph and Format menu commands act on the hidden WYSIWYG engine,
  // so they must be greyed out in source-code mode and re-enabled on return.

  const readEnabled = (app: ElectronApplication) =>
    app.evaluate(({ Menu }) => {
      const m = Menu.getApplicationMenu()
      const get = (id: string) => {
        const i = m?.getMenuItemById(id)
        return i ? i.enabled : null
      }
      return {
        table: get('tableMenuItem'),
        heading1: get('heading1MenuItem'),
        strong: get('strongMenuItem'),
        emphasis: get('emphasisMenuItem')
      }
    })

  test.describe('paragraph/format menus disabled in source mode (#3531)', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown('# Doc\n\nhello world\n', { suppressErrorDialog: true })
      app = launched.app
      page = launched.page
      await focusEditor(page)
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('menus are enabled in WYSIWYG, disabled in source mode, restored on exit', async() => {
      await expect.poll(() => readEnabled(app)).toEqual({
        table: true, heading1: true, strong: true, emphasis: true
      })

      await enterSourceMode(page, app)
      await expect.poll(() => readEnabled(app)).toEqual({
        table: false, heading1: false, strong: false, emphasis: false
      })

      await exitSourceMode(page, app)
      await expect.poll(() => readEnabled(app)).toEqual({
        table: true, heading1: true, strong: true, emphasis: true
      })
    })
  })

  test.describe('menus reflect cursor context after exiting source mode (#3531)', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown('```js\nconst x = 1\n```\n\n# Heading\n', {
        suppressErrorDialog: true
      })
      app = launched.app
      page = launched.page
      await focusEditor(page)
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('a cursor in a code block keeps Format items disabled after a source-mode round-trip', async() => {
      // Put the caret inside the fenced code block; its context disables the Format menu.
      await page.locator('.editor-component pre.mu-code-block .mu-codeblock-content, .editor-component [data-block-kind="code"]').first().click()
      await expect.poll(() => readEnabled(app).then((s) => s.strong)).toBe(false)

      await enterSourceMode(page, app)
      await expect.poll(() => readEnabled(app).then((s) => s.strong)).toBe(false)

      await exitSourceMode(page, app)
      // The fix: the menu is re-applied for the code-block cursor, NOT blanket-enabled.
      await expect.poll(() => readEnabled(app).then((s) => s.strong)).toBe(false)
    })
  })
})

// Merged from source-mode-table-wizard-3531.spec.ts
test.describe('source mode: table wizard (#3531)', () => {
  // #3531 — the paragraph edit commands (e.g. the "Insert Table" wizard) still
  // fired in source-code mode, where they operate on the hidden WYSIWYG engine
  // instead of the visible CodeMirror source. Like undo/redo/selectAll, these
  // must be blocked while in source mode.

  const TABLE_DIALOG = '.ag-insert-table-dialog'

  test.describe('paragraph edit commands are suppressed in source mode (#3531)', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown('# Doc\n\nsome text\n', {
        suppressErrorDialog: true
      })
      app = launched.app
      page = launched.page
      await focusEditor(page)
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('the Insert Table wizard does not open while in source-code mode', async() => {
      await enterSourceMode(page, app)

      // Fire the "insert table" paragraph action (menu / shortcut path).
      await sendIpcToRenderer(app, 'mt::editor-paragraph-action', { type: 'table' })
      await page.waitForTimeout(400)

      // The table wizard dialog must NOT appear in source mode.
      await expect(page.locator(TABLE_DIALOG)).toHaveCount(0)

      await exitSourceMode(page, app)

      // Sanity: in WYSIWYG mode the same action DOES open the wizard.
      await focusEditor(page)
      await sendIpcToRenderer(app, 'mt::editor-paragraph-action', { type: 'table' })
      await expect(page.locator(TABLE_DIALOG)).toBeVisible({ timeout: 5000 })
    })
  })
})

// Merged from source-toc-scroll.spec.ts
test.describe('source mode: TOC scroll', () => {
  // marktext #3580: clicking a TOC entry in SOURCE CODE mode must scroll the
  // editor to that heading and place it near the TOP of the viewport. The editor
  // runs CodeMirror with viewportMargin: Infinity, so the OUTER `.source-code`
  // container is the scrollable element — neither cm.scrollTo nor cm.scrollIntoView
  // moves it.
  const HEADING_COUNT = 20
  const buildLongDoc = (): string => {
    const parts: string[] = []
    for (let i = 1; i <= HEADING_COUNT; i++) {
      parts.push(`# Heading Number ${i}`)
      for (let p = 0; p < 6; p++) parts.push(`Filler paragraph ${p} under heading ${i}. Lorem ipsum dolor.`)
    }
    return parts.join('\n\n') + '\n'
  }

  const srcScrollTop = (page: Page): Promise<number> =>
    page.evaluate(() => {
      const el = document.querySelector('.source-code') as HTMLElement | null
      return el ? Math.round(el.scrollTop) : -1
    })

  // Distance of the `# Heading Number N` source line from the top of the
  // `.source-code` viewport (CodeMirror renders all lines, so the line is in the DOM).
  const headingLineTopInViewport = (page: Page, text: string): Promise<number | null> =>
    page.evaluate((needle) => {
      const container = document.querySelector('.source-code') as HTMLElement | null
      const lines = Array.from(document.querySelectorAll('.source-code .cm-line'))
      const target = lines.find((l) => (l.textContent || '').includes(needle)) as HTMLElement | undefined
      if (!container || !target) return null
      return Math.round(target.getBoundingClientRect().top - container.getBoundingClientRect().top)
    }, `# ${text}`)

  test.describe('Source Code mode: TOC click scrolls to the heading at the top', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(buildLongDoc())
      app = launched.app
      page = launched.page
      await waitForEditor(page)
      await enterSourceMode(page, app)
      await showSidebarPanel(app, page, 'toc')
      await page.waitForSelector('.side-bar-toc .el-tree', { state: 'visible', timeout: 10000 })
      await page.waitForFunction(
        (c) => document.querySelectorAll('.side-bar-toc .el-tree-node__label').length >= c,
        HEADING_COUNT,
        { timeout: 10000 }
      )
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('clicking a deep heading scrolls down and lands it near the top', async() => {
      await page.evaluate(() => {
        const el = document.querySelector('.source-code') as HTMLElement | null
        if (el) el.scrollTop = 0
      })
      await expect.poll(() => srcScrollTop(page)).toBe(0)

      await page.locator('.side-bar-toc').getByText('Heading Number 18', { exact: true }).click()

      // animated scroll down
      await expect.poll(() => srcScrollTop(page), { timeout: 8000 }).toBeGreaterThan(0)
      // heading sits near the TOP of the viewport (not the bottom)
      await expect
        .poll(() => headingLineTopInViewport(page, 'Heading Number 18'), { timeout: 8000 })
        .toBeLessThan(150)
      expect(await headingLineTopInViewport(page, 'Heading Number 18')).toBeGreaterThan(-5)
    })

    test('clicking an earlier heading scrolls back up to it at the top', async() => {
      const fromTop = await srcScrollTop(page)
      expect(fromTop).toBeGreaterThan(0)
      await page.locator('.side-bar-toc').getByText('Heading Number 3', { exact: true }).click()
      await expect.poll(() => srcScrollTop(page), { timeout: 8000 }).toBeLessThan(fromTop)
      await expect
        .poll(() => headingLineTopInViewport(page, 'Heading Number 3'), { timeout: 8000 })
        .toBeLessThan(150)
    })
  })
})

// Merged from issue-781-source-undo.spec.ts
test.describe('source mode: Issue #781 undo/redo', () => {
  // Issue #781 — Undo/redo while in Source Code mode must act on the CodeMirror
  // editor, not the hidden WYSIWYG (muya) engine. The Edit › Undo menu item and
  // Cmd/Ctrl+Z both route through `mt::editor-edit-action` → bus `undo`. Before the
  // fix only editor.vue subscribed and called muya.undo() (invisible in source
  // mode), so undo did nothing. sourceCode.vue now also subscribes and runs
  // CodeMirror's `undo`/`redo` command, and editor.vue's handler bails out while
  // source mode is active.

  const cmValue = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const cm = (
        document.querySelector('.source-code .cm-editor') as Element & {
          cm6Adapter: { getValue(): string }
        }
      ).cm6Adapter
      return cm.getValue()
    })

  const typeInCm = (page: Page, text: string): Promise<void> =>
    page.evaluate((t) => {
      const cm = (
        document.querySelector('.source-code .cm-editor') as Element & {
          cm6Adapter: {
            focus(): void
            setCursor(p: { line: number; ch: number }): void
            replaceSelection(text: string): void
          }
        }
      ).cm6Adapter
      cm.focus()
      cm.setCursor({ line: 0, ch: 'saved baseline'.length })
      cm.replaceSelection(t)
    }, text)

  const undo = (app: Parameters<typeof sendIpcToRenderer>[0]): Promise<void> =>
    sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
  const redo = (app: Parameters<typeof sendIpcToRenderer>[0]): Promise<void> =>
    sendIpcToRenderer(app, 'mt::editor-edit-action', 'redo')

  test.describe('Issue #781 — undo/redo in source code mode', () => {
    test('undo reverts a source-mode edit; redo re-applies it', async() => {
      const { app, page } = await launchWithMarkdown('saved baseline\n')
      try {
        await waitForMenuReady(app)
        // This is an in-memory undo/redo fixture. Keep external persistence out
        // of the 5-second assertion window now that autoSave defaults to true.
        await setUserPreferences(page, { autoSave: false })
        await expect
          .poll(() =>
            app.evaluate(({ Menu }) =>
              !!Menu.getApplicationMenu()?.getMenuItemById('autoSaveMenuItem')?.checked
            )
          )
          .toBe(false)

        await enterSourceMode(page, app)
        const baseline = await cmValue(page)

        // A single CodeMirror edit (one undo step).
        await typeInCm(page, ' SRCKEY')
        await expect.poll(() => cmValue(page)).toContain('saved baseline SRCKEY')

        // Undo through the same IPC the Edit › Undo menu uses — must hit CodeMirror.
        await undo(app)
        await expect.poll(() => cmValue(page)).toBe(baseline)

        // Redo restores the edit.
        await redo(app)
        await expect.poll(() => cmValue(page)).toContain('saved baseline SRCKEY')
      } finally {
        await app.close()
      }
    })
  })
})

// Merged from issue-2372-source-selection-color.spec.ts
test.describe('source mode: Issue #2372 selection color', () => {
  // #2372 — in source-code mode the dark themes (railscasts) rendered the
  // selection at #272935, almost identical to the #2b2b2b editor background, so a
  // selection was effectively invisible. The selection should use the same
  // visible colour as the WYSIWYG editor (--selection-color). Drives the real
  // built app: switch to the "dark" theme, enter source mode, select all, and
  // read the rendered selection background.

  test.describe('#2372 source-mode selection colour', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown('# Selection\n\nalpha bravo charlie\n\ndelta echo foxtrot\n')
      app = launched.app
      page = launched.page
      await clickMenuById(app, 'dark')
      await page.waitForFunction(() => document.documentElement.getAttribute('data-inkiva-appearance') === 'dark', null, { timeout: 5000 })
      await enterSourceMode(page, app)
      await page.waitForFunction(() => !!document.querySelector('.source-code .cm-editor'), null, {
        timeout: 5000
      })
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('selection background is the visible editor selection colour, not near-background', async() => {
      // Select all via the real CodeMirror instance so it renders .CodeMirror-selected.
      await page.evaluate(() => {
        const cm = (document.querySelector('.source-code .cm-editor') as Element & { cm6Adapter?: { focus: () => void; execCommand: (c: string) => void } }).cm6Adapter
        cm!.focus()
        cm!.execCommand('selectAll')
      })
      await page.waitForSelector('.source-code .cm-selectionBackground', { state: 'attached', timeout: 5000 })

      const { selBg, selectionColor } = await page.evaluate(() => {
        const sel = document.querySelector('.source-code .cm-selectionBackground') as HTMLElement
        // Resolve --selection-color (what the WYSIWYG editor uses) to its computed
        // rgb form so we can compare against the rendered selection background.
        const probe = document.createElement('div')
        probe.style.background = 'var(--selection-color)'
        document.body.appendChild(probe)
        const selectionColor = getComputedStyle(probe).backgroundColor
        probe.remove()
        return { selBg: getComputedStyle(sel).backgroundColor, selectionColor }
      })

      // Source-mode selection now matches the editor's --selection-color
      // (consistent with WYSIWYG mode), and is no longer the near-invisible
      // railscasts colour rgb(39, 41, 53) (#272935).
      expect(selBg).toBe(selectionColor)
      expect(selBg).not.toBe('rgb(39, 41, 53)')
    })
  })
})
