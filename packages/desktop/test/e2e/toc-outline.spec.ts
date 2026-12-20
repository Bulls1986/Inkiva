import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, placeCaretInEditor, showSidebarPanel, waitForEditor } from './helpers'

// Merged from toc-panel-content.spec.ts
test.describe('TOC: panel content', () => {
  // Item 240 — TOC/outline panel CONTENT + live update.
  //
  // layout-toggles.spec.ts only asserts the `tocMenuItem` toggle does not throw,
  // and the TOC scroll suite only asserts that clicking a node scrolls the editor.
  // Neither asserts the rendered tree *content*: that the el-tree node labels and
  // their nesting match the document's heading hierarchy, nor that the tree
  // updates LIVE when a heading is renamed / added.
  //
  // Flow under test: editing the editor -> engine `json-change` ->
  // editor.vue LISTEN_FOR_CONTENT_CHANGE({ toc: editor.getTOC() }) ->
  // store UPDATE_TOC -> listToTree -> toc.vue `el-tree` re-render.

  // Initial document with a nested heading hierarchy:
  //   # A
  //     ## B
  //       ### B1
  //     ## C
  const INITIAL_DOC = '# A\n\n## B\n\n### B1\n\n## C\n'

  // Read the rendered ToC tree as an ordered list of { label, depth }. The
  // el-tree renders nested nodes inside `.el-tree-node__children` (role="group");
  // a node's nesting depth is therefore 1 + the number of `.el-tree-node__children`
  // ancestors it has (top-level headings -> depth 1). This mirrors the engine's
  // heading `lvl` collapsed to relative nesting by `listToTree`.
  const readTocTree = (page: Page): Promise<Array<{ label: string; depth: number }>> =>
    page.evaluate(() => {
      const nodes = Array.from(
        document.querySelectorAll('.side-bar-toc .el-tree .el-tree-node')
      ) as HTMLElement[]
      return nodes.map((node) => {
        const labelEl = node.querySelector(':scope > .el-tree-node__content .el-tree-node__label')
        const label = (labelEl?.textContent || '').trim()
        let depth = 1
        let parent = node.parentElement
        while (parent) {
          if (parent.classList.contains('el-tree-node__children')) depth++
          parent = parent.parentElement
        }
        return { label, depth }
      })
    })

  const readTocLabels = async(page: Page): Promise<string[]> =>
    (await readTocTree(page)).map((n) => n.label)

  test.describe('TOC panel content + live update', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(INITIAL_DOC)
      app = launched.app
      page = launched.page
      await waitForEditor(page)
      // Switch the sidebar right-column to the ToC (el-tree).
      await showSidebarPanel(app, page, 'toc')
      await page.waitForSelector('.side-bar-toc .el-tree', { state: 'visible', timeout: 10000 })
      // The tree is seeded from `editor.getTOC()` on mount. Wait until every
      // initial heading has rendered a node before asserting.
      await page.waitForFunction(
        () => document.querySelectorAll('.side-bar-toc .el-tree-node__label').length >= 4,
        null,
        { timeout: 10000 }
      )
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('el-tree labels match the document headings in order', async() => {
      const labels = await readTocLabels(page)
      expect(labels).toEqual(['A', 'B', 'B1', 'C'])
    })

    test('el-tree nesting depth matches the heading hierarchy', async() => {
      const tree = await readTocTree(page)
      // # A -> depth 1; ## B -> depth 2 (child of A); ### B1 -> depth 3
      // (child of B); ## C -> depth 2 (sibling of B, child of A).
      expect(tree).toEqual([
        { label: 'A', depth: 1 },
        { label: 'B', depth: 2 },
        { label: 'B1', depth: 3 },
        { label: 'C', depth: 2 }
      ])
    })

    test('renaming a heading updates its tree label live', async() => {
      // Place the caret at the end of the "B1" heading and append " Renamed".
      await page.evaluate(() => {
        const headings = Array.from(
          document.querySelectorAll(
            '.mu-container h1, .mu-container h2, .mu-container h3, .editor-component h1[data-block-kind="heading"], .editor-component h2[data-block-kind="heading"], .editor-component h3[data-block-kind="heading"]'
          )
        ) as HTMLElement[]
        const normalize = (s: string) => s.replace(/^[#\s]+/, '').trim()
        const target = headings.find((h) => normalize(h.textContent || '') === 'B1')
        if (!target) throw new Error('B1 heading not found in editor')
        const range = document.createRange()
        const textNodes: Text[] = []
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
        let current: Node | null
        while ((current = walker.nextNode())) textNodes.push(current as Text)
        if (textNodes.length > 0) {
          const last = textNodes[textNodes.length - 1]
          range.setStart(last, last.data.length)
          range.collapse(true)
        } else {
          range.selectNodeContents(target)
          range.collapse(false)
        }
        const sel = window.getSelection()
        if (!sel) throw new Error('no selection')
        sel.removeAllRanges()
        sel.addRange(range)
        ;(target as HTMLElement).focus?.()
        const root = document.querySelector('.editor-component') as HTMLElement | null
        root?.dispatchEvent(
          new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true, cancelable: true })
        )
      })
      await page.keyboard.type(' Renamed', { delay: 0 })

      // json-change -> UPDATE_TOC -> el-tree re-render. Poll until reflected.
      await expect
        .poll(() => readTocLabels(page), { timeout: 8000 })
        .toEqual(['A', 'B', 'B1 Renamed', 'C'])

      // Nesting must be unchanged by the rename.
      const tree = await readTocTree(page)
      expect(tree).toEqual([
        { label: 'A', depth: 1 },
        { label: 'B', depth: 2 },
        { label: 'B1 Renamed', depth: 3 },
        { label: 'C', depth: 2 }
      ])
    })

    test('adding a new heading adds a tree node live', async() => {
      // Click directly on the last heading ("C") so the engine sets it as the
      // active content block, move the caret to the end, then split with Enter
      // and type a new ATX heading. Clicking the real DOM node (rather than a
      // synthetic range) is what makes muya commit `activeContentBlock`, so the
      // subsequent Enter creates a fresh block instead of editing inside "C".
      const cContent = page
        .locator('.mu-container h2 .mu-atxheading-content, .editor-component h2[data-block-kind="heading"]')
        .filter({ hasText: 'C' })
        .last()
      await cContent.click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.type('## D ', { delay: 20 })

      // The new heading appears as a fourth top-level subtree under A
      // (level-2 sibling of B and C).
      await expect
        .poll(() => readTocLabels(page), { timeout: 8000 })
        .toEqual(['A', 'B', 'B1 Renamed', 'C', 'D'])

      const tree = await readTocTree(page)
      expect(tree).toEqual([
        { label: 'A', depth: 1 },
        { label: 'B', depth: 2 },
        { label: 'B1 Renamed', depth: 3 },
        { label: 'C', depth: 2 },
        { label: 'D', depth: 2 }
      ])
    })
  })
})

// Merged from toc-outline-enhancement.spec.ts
test.describe('TOC: outline enhancement', () => {
  const DOCUMENT = [
    '# Product guide',
    '',
    '## Installation',
    '',
    'Install the app.',
    '',
    '### Windows',
    '',
    'Windows notes.',
    '',
    '## Configuration',
    '',
    'Configuration notes.',
    '',
    '### Advanced configuration',
    '',
    'Advanced notes.',
    '',
    '## Troubleshooting',
    '',
    'Troubleshooting notes.',
    ''
  ].join('\n')

  const visibleLabels = (page: Page): Promise<string[]> =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="toc-node-label"]'))
        .filter((element) => (element as HTMLElement).offsetParent !== null)
        .map((element) => (element.textContent || '').trim())
    )

  test.describe('TOC outline navigation enhancements', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(DOCUMENT)
      app = launched.app
      page = launched.page
      await waitForEditor(page)
      await showSidebarPanel(app, page, 'toc')
      await page.waitForSelector('.side-bar-toc [data-testid="toc-search"]', { state: 'visible' })
      await expect
        .poll(() => visibleLabels(page), { timeout: 10000 })
        .toEqual([
          'Product guide',
          'Installation',
          'Windows',
          'Configuration',
          'Advanced configuration',
          'Troubleshooting'
        ])
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('tracks the heading at the current scroll position', async() => {
      const activeLabel = page.locator('[data-testid="toc-node-label"].is-active')
      await expect(activeLabel).toHaveText('Product guide')

      await page.evaluate(() => {
        const editor = document.querySelector('.editor-component') as HTMLElement | null
        if (editor) editor.scrollTop = editor.scrollHeight
      })

      await expect
        .poll(async() => (await activeLabel.textContent())?.trim(), { timeout: 8000 })
        .toBe('Troubleshooting')
    })

    test('search retains ancestors and filters unrelated headings', async() => {
      await page.locator('[data-testid="toc-search"]').fill('advanced')
      await expect
        .poll(() => visibleLabels(page), { timeout: 5000 })
        .toEqual(['Product guide', 'Configuration', 'Advanced configuration'])

      await page.locator('[data-testid="toc-search"]').fill('')
      await expect.poll(() => visibleLabels(page), { timeout: 5000 }).toHaveLength(6)
    })

    test('expand all and collapse all preserve the complete outline', async() => {
      await page.locator('[data-testid="toc-collapse-all"]').click()
      await expect
        .poll(() => visibleLabels(page), { timeout: 5000 })
        .toEqual(['Product guide'])

      await page.locator('[data-testid="toc-expand-all"]').click()
      await expect.poll(() => visibleLabels(page), { timeout: 5000 }).toHaveLength(6)
    })

    test('keeps a heading runtime anchor stable after its title changes', async() => {
      const heading = page
        .locator('.mu-container > h2, .editor-component h2[data-block-kind="heading"]')
        .filter({ hasText: 'Configuration' })
        .first()
      const before = await heading.getAttribute('data-inkiva-toc-slug')
      expect(before).toBeTruthy()

      const inner = heading.locator('.mu-atxheading-content')
      if ((await inner.count()) > 0) {
        await inner.click()
      } else {
        await heading.click()
      }
      await page.keyboard.press('End')
      await page.keyboard.type(' updated', { delay: 0 })

      await expect
        .poll(() => visibleLabels(page), { timeout: 8000 })
        .toContain('Configuration updated')
      const renamedHeading = page
        .locator('.mu-container > h2, .editor-component h2[data-block-kind="heading"]')
        .filter({ hasText: 'Configuration updated' })
        .first()
      await expect
        .poll(() => renamedHeading.getAttribute('data-inkiva-toc-slug'), { timeout: 5000 })
        .toBe(before)
    })
  })

  type TocMetrics = {
    scheduledRefreshes: number
    refreshCalls: number
  }

  const readTocMetrics = (page: Page): Promise<TocMetrics> =>
    page.evaluate(() => {
      const state = (globalThis as typeof globalThis & { __inkiva_e2e_toc_metrics__?: TocMetrics })
        .__inkiva_e2e_toc_metrics__
      return state ?? { scheduledRefreshes: 0, refreshCalls: 0 }
    })

  const resetTocMetrics = (page: Page): Promise<void> =>
    page.evaluate(() => {
      const state = (globalThis as typeof globalThis & { __inkiva_e2e_toc_metrics__?: TocMetrics })
        .__inkiva_e2e_toc_metrics__
      if (state) {
        state.scheduledRefreshes = 0
        state.refreshCalls = 0
      }
    })

  const LARGE_DOCUMENT =
    Array.from(
      { length: 10000 },
      (_, index) => `Paragraph ${index} remains outside the outline refresh path.`
    ).join('\n\n') + '\n'

  test.describe('TOC large-document performance smoke', () => {
    test('typing in 10k paragraphs does not schedule a TOC refresh', async() => {
      test.setTimeout(120000)
      const { app, page } = await launchWithMarkdown(LARGE_DOCUMENT, {
        waitForEditorTimeout: 120000
      })

      try {
        await resetTocMetrics(page)
        await placeCaretInEditor(page)
        await page.keyboard.type('x', { delay: 0 })
        await page.waitForTimeout(250)

        expect(await readTocMetrics(page)).toEqual({
          scheduledRefreshes: 0,
          refreshCalls: 0
        })
      } finally {
        await app.close()
      }
    })
  })
})

// Merged from toc-scroll.spec.ts
test.describe('TOC: scroll', () => {
  // Build a long document with many top-level headings so the editor content
  // overflows its scroll container. Each heading title is unique so the sidebar
  // TOC (an el-tree) renders an unambiguous label we can click. Filler paragraphs
  // between headings push later headings far down the scroll, so revealing a deep
  // heading requires a real (non-zero) scroll.
  const HEADING_COUNT = 20
  const buildLongDoc = (): string => {
    const parts: string[] = []
    for (let i = 1; i <= HEADING_COUNT; i++) {
      parts.push(`# Heading Number ${i}`)
      // Several filler paragraphs so each section is taller than the viewport.
      for (let p = 0; p < 6; p++) {
        parts.push(`Filler paragraph ${p} under heading ${i}. Lorem ipsum dolor sit amet, consectetur adipiscing elit.`)
      }
    }
    return parts.join('\n\n') + '\n'
  }

  // Read the live editor scroll container's scrollTop. The scroll container is
  // muya's root element (`.mu-editor`, which also carries `.editor-component`),
  // NOT `.mu-container` (the inner scrollPage that holds the headings).
  const getScrollTop = (page: Page): Promise<number> =>
    page.evaluate(() => {
      const el = document.querySelector('.editor-component') as HTMLElement | null
      return el ? el.scrollTop : -1
    })

  // Returns the index (in document order, among `.mu-container > hN`) of the
  // top-level heading whose text matches `text`, or -1. The live ATX heading
  // renders its `# ` syntax marker as part of `textContent`, so we strip leading
  // `#`/whitespace before comparing against the clean TOC label text.
  const headingIndexByText = (page: Page, text: string): Promise<number> =>
    page.evaluate((needle) => {
      const sel =
        '.mu-container > h1, .mu-container > h2, .mu-container > h3, .mu-container > h4, .mu-container > h5, .mu-container > h6, .editor-component h1[data-block-kind="heading"], .editor-component h2[data-block-kind="heading"], .editor-component h3[data-block-kind="heading"], .editor-component h4[data-block-kind="heading"], .editor-component h5[data-block-kind="heading"], .editor-component h6[data-block-kind="heading"]'
      const headings = Array.from(document.querySelectorAll(sel))
      const normalize = (s: string) => s.replace(/^[#\s]+/, '').trim()
      return headings.findIndex((h) => normalize(h.textContent || '') === needle)
    }, text)

  // Is the heading at `index` (in the top-level heading list) within the
  // scroll container's visible viewport? Compares the heading rect against the
  // container rect rather than the window, so it stays correct regardless of
  // sidebar/tab-bar chrome height.
  const isHeadingInViewport = (page: Page, index: number): Promise<boolean> =>
    page.evaluate((idx) => {
      const container = document.querySelector('.editor-component') as HTMLElement | null
      if (!container) return false
      const sel =
        '.mu-container > h1, .mu-container > h2, .mu-container > h3, .mu-container > h4, .mu-container > h5, .mu-container > h6, .editor-component h1[data-block-kind="heading"], .editor-component h2[data-block-kind="heading"], .editor-component h3[data-block-kind="heading"], .editor-component h4[data-block-kind="heading"], .editor-component h5[data-block-kind="heading"], .editor-component h6[data-block-kind="heading"]'
      const headings = Array.from(document.querySelectorAll(sel))
      const target = headings[idx] as HTMLElement | undefined
      if (!target) return false
      const cRect = container.getBoundingClientRect()
      const hRect = target.getBoundingClientRect()
      return hRect.top >= cRect.top - 1 && hRect.top <= cRect.bottom
    }, index)

  // The outline navigation contract places the requested heading on the first
  // visible content line, not merely somewhere inside the viewport.
  const isHeadingAtFirstLine = (page: Page, index: number): Promise<boolean> =>
    page.evaluate((idx) => {
      const container = document.querySelector('.editor-component') as HTMLElement | null
      if (!container) return false
      const sel =
        '.mu-container > h1, .mu-container > h2, .mu-container > h3, .mu-container > h4, .mu-container > h5, .mu-container > h6, .editor-component h1[data-block-kind="heading"], .editor-component h2[data-block-kind="heading"], .editor-component h3[data-block-kind="heading"], .editor-component h4[data-block-kind="heading"], .editor-component h5[data-block-kind="heading"], .editor-component h6[data-block-kind="heading"]'
      const headings = Array.from(document.querySelectorAll(sel))
      const target = headings[idx] as HTMLElement | undefined
      if (!target) return false
      const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top
      return Math.abs(offset - 8) <= 4
    }, index)

  // Locate a TOC tree node label by its EXACT text. Exact matching avoids the
  // substring trap where "Heading Number 1" also matches "Heading Number 18".
  const tocLabel = (page: Page, text: string) =>
    page.locator('.side-bar-toc').getByText(text, { exact: true })

  test.describe('TOC sidebar click scrolls the live editor', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(buildLongDoc())
      app = launched.app
      page = launched.page
      await waitForEditor(page)
      // Open the sidebar and switch its right column to the ToC (el-tree).
      await showSidebarPanel(app, page, 'toc')
      await page.waitForSelector('.side-bar-toc .el-tree', { state: 'visible', timeout: 10000 })
      // The TOC is seeded from `editor.getTOC()` on mount / json-change. Wait
      // until every heading has rendered a tree node before clicking.
      await page.waitForFunction(
        (count) => document.querySelectorAll('.side-bar-toc .el-tree-node__label').length >= count,
        HEADING_COUNT,
        { timeout: 10000 }
      )
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    const isInkivaya = (page: Page): Promise<boolean> =>
      page.evaluate(() =>
        document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') === 'inkivaya'
      )

    test('clicking a deep outline entry scrolls the editor to that heading', async() => {
      const targetText = 'Heading Number 18'
      const inkivaya = await isInkivaya(page)
      let targetIndex = await headingIndexByText(page, targetText)
      if (!inkivaya) {
        expect(targetIndex).toBeGreaterThanOrEqual(0)
      }

      // Start near the top so the click must scroll DOWN to reveal heading 18.
      await page.evaluate(() => {
        const el = document.querySelector('.editor-component') as HTMLElement | null
        if (el) el.scrollTop = 0
      })
      await expect.poll(() => getScrollTop(page)).toBe(0)
      if (targetIndex >= 0) {
        expect(await isHeadingInViewport(page, targetIndex)).toBe(false)
      }

      // Click the matching el-tree node label (the real user path: this fires the
      // `scroll-to-header` bus event with the heading's slug).
      const label = tocLabel(page, targetText)
      await label.click()

      // The scroll is animated (~300ms). Poll until it settles above 0.
      await expect.poll(() => getScrollTop(page), { timeout: 8000 }).toBeGreaterThan(0)
      // Under virtualized Inkivaya, materialize and resolve targetIndex after scroll.
      if (inkivaya) {
        await expect
          .poll(() => headingIndexByText(page, targetText), { timeout: 8000 })
          .toBeGreaterThanOrEqual(0)
        targetIndex = await headingIndexByText(page, targetText)
      }
      // And the target heading must be in the viewport.
      await expect
        .poll(() => isHeadingInViewport(page, targetIndex), { timeout: 8000 })
        .toBe(true)
      await expect
        .poll(() => isHeadingAtFirstLine(page, targetIndex), { timeout: 8000 })
        .toBe(true)
    })

    test('clicking an earlier heading scrolls back up toward it', async() => {
      // After the previous test the editor is scrolled down near heading 18.
      const fromTop = await getScrollTop(page)
      expect(fromTop).toBeGreaterThan(0)

      const targetText = 'Heading Number 3'
      const inkivaya = await isInkivaya(page)
      let targetIndex = await headingIndexByText(page, targetText)
      if (!inkivaya) {
        expect(targetIndex).toBeGreaterThanOrEqual(0)
      }

      const label = tocLabel(page, targetText)
      await label.click()

      // Scrolling up to heading 3 must reduce scrollTop substantially.
      await expect
        .poll(() => getScrollTop(page), { timeout: 8000 })
        .toBeLessThan(fromTop)
      if (inkivaya) {
        await expect
          .poll(() => headingIndexByText(page, targetText), { timeout: 8000 })
          .toBeGreaterThanOrEqual(0)
        targetIndex = await headingIndexByText(page, targetText)
      }
      await expect
        .poll(() => isHeadingInViewport(page, targetIndex), { timeout: 8000 })
        .toBe(true)
      await expect
        .poll(() => isHeadingAtFirstLine(page, targetIndex), { timeout: 8000 })
        .toBe(true)
    })

    test('clicking the same heading twice is idempotent (stays at that heading)', async() => {
      const targetText = 'Heading Number 12'
      const inkivaya = await isInkivaya(page)
      let targetIndex = await headingIndexByText(page, targetText)
      if (!inkivaya) {
        expect(targetIndex).toBeGreaterThanOrEqual(0)
      }

      const label = tocLabel(page, targetText)
      await label.click()
      if (inkivaya) {
        await expect
          .poll(() => headingIndexByText(page, targetText), { timeout: 8000 })
          .toBeGreaterThanOrEqual(0)
        targetIndex = await headingIndexByText(page, targetText)
      }
      await expect
        .poll(() => isHeadingInViewport(page, targetIndex), { timeout: 8000 })
        .toBe(true)
      await expect
        .poll(() => isHeadingAtFirstLine(page, targetIndex), { timeout: 8000 })
        .toBe(true)
      if (inkivaya) {
        // Wait for virtual spacer measurement to settle after the first click
        // before capturing the baseline scrollTop for the idempotency check.
        await page.waitForTimeout(300)
      }
      const firstScroll = await getScrollTop(page)

      // Click again — should land on (essentially) the same scroll position.
      await label.click()
      await page.waitForTimeout(500)
      await expect
        .poll(() => isHeadingInViewport(page, targetIndex), { timeout: 8000 })
        .toBe(true)
      await expect
        .poll(() => isHeadingAtFirstLine(page, targetIndex), { timeout: 8000 })
        .toBe(true)
      const secondScroll = await getScrollTop(page)
      expect(Math.abs(secondScroll - firstScroll)).toBeLessThanOrEqual(5)
    })
  })

  test('clicking the final heading in a short document keeps it visible without overscrolling into blank space', async() => {
    const shortDocument = [
      '# Workstation architecture',
      '## MVP 顺序',
      '1. 先完成 spec 渲染 Dashboard 和一个站点 adapter。',
      '2. 固化 adapter 动作契约和 skill。',
      '3. 增加 DAG 引擎与触发器。',
      '4. 最后再做代码级 widget 和插件分发。',
      '## 已知要补的缺口',
      'DSH 已具备双端插件、工具注册表、槽位化 UI、右栏 Tab 和单工具卡片。',
      '真正需要补齐的是 DAG 引擎与画布、站点适配 SDK、spec 到 UI 的渲染器。',
      '安全边界需要覆盖读、写、提交和支付等不同级别的授权。'
    ].join('\n\n') + '\n'
    const { app: shortApp, page: shortPage } = await launchWithMarkdown(shortDocument)
    try {
      await waitForEditor(shortPage)
      await showSidebarPanel(shortApp, shortPage, 'toc')
      const targetText = '已知要补的缺口'
      const targetIndex = await headingIndexByText(shortPage, targetText)
      expect(targetIndex).toBeGreaterThanOrEqual(0)
      await expect(tocLabel(shortPage, targetText)).toBeVisible()
      await tocLabel(shortPage, targetText).click()
      await expect
        .poll(async() => {
          const liveIdx = await headingIndexByText(shortPage, targetText)
          return liveIdx >= 0 && await isHeadingInViewport(shortPage, liveIdx)
        }, { timeout: 8000 })
        .toBe(true)
      await expect(tocLabel(shortPage, targetText)).toHaveClass(/is-active/)
      const lastBlockVisible = await shortPage.evaluate(() => {
        const container = document.querySelector('.editor-component') as HTMLElement | null
        const blocks = Array.from(
          document.querySelectorAll('.mu-container > *, .editor-component [data-block-index]')
        )
        const lastBlock = blocks[blocks.length - 1] as HTMLElement | undefined
        if (!container || !lastBlock) return false
        const cRect = container.getBoundingClientRect()
        const bRect = lastBlock.getBoundingClientRect()
        return bRect.bottom > cRect.top && bRect.top < cRect.bottom
      })
      expect(lastBlockVisible).toBe(true)
    } finally {
      await shortApp.close()
    }
  })
})

// Merged from toc-collapse-state-3028.spec.ts
test.describe('TOC: collapse state (#3028)', () => {
  // #3028 — collapsing a heading in the TOC must survive a document edit.
  //
  // The TOC el-tree was bound with `:default-expand-all` and reseeded from a
  // fresh `listToTree(toc)` on every `json-change`, so any edit re-expanded the
  // whole tree and discarded the user's collapse state.
  //
  //   # A
  //     ## B
  //       ### B1
  //     ## C
  const INITIAL_DOC = '# A\n\n## B\n\n### B1\n\n## C\n'

  // Labels of TOC nodes that are actually visible (a collapsed parent hides its
  // children via `display:none`, so they drop out of this list).
  const readVisibleTocLabels = (page: Page): Promise<string[]> =>
    page.evaluate(() => {
      const nodes = Array.from(
        document.querySelectorAll('.side-bar-toc .el-tree .el-tree-node')
      ) as HTMLElement[]
      return nodes
        .filter((n) => n.offsetParent !== null)
        .map((n) => {
          const labelEl = n.querySelector(':scope > .el-tree-node__content .el-tree-node__label')
          return (labelEl?.textContent || '').trim()
        })
    })

  const collapseNode = (page: Page, label: string): Promise<void> =>
    page.evaluate((lbl) => {
      const nodes = Array.from(
        document.querySelectorAll('.side-bar-toc .el-tree .el-tree-node')
      ) as HTMLElement[]
      const node = nodes.find((n) => {
        const l = n.querySelector(':scope > .el-tree-node__content .el-tree-node__label')
        return (l?.textContent || '').trim() === lbl
      })
      if (!node) throw new Error(`TOC node "${lbl}" not found`)
      const icon = node.querySelector(
        ':scope > .el-tree-node__content [data-testid="toc-node-toggle"]'
      ) as HTMLElement | null
      if (!icon) throw new Error(`TOC node "${lbl}" has no expand icon`)
      icon.click()
    }, label)

  test.describe('TOC collapse state survives edits (#3028)', () => {
    let app: ElectronApplication
    let page: Page

    test.beforeAll(async() => {
      const launched = await launchWithMarkdown(INITIAL_DOC)
      app = launched.app
      page = launched.page
      await waitForEditor(page)
      await showSidebarPanel(app, page, 'toc')
      await page.waitForSelector('.side-bar-toc .el-tree', { state: 'visible', timeout: 10000 })
      await page.waitForFunction(
        () => document.querySelectorAll('.side-bar-toc .el-tree-node__label').length >= 4,
        null,
        { timeout: 10000 }
      )
    })

    test.afterAll(async() => {
      if (app) await app.close()
    })

    test('a collapsed heading stays collapsed after a content edit', async() => {
      // Everything expanded initially.
      await expect.poll(() => readVisibleTocLabels(page), { timeout: 8000 })
        .toEqual(['A', 'B', 'B1', 'C'])

      // Collapse "B": its child "B1" disappears.
      await collapseNode(page, 'B')
      await expect.poll(() => readVisibleTocLabels(page), { timeout: 5000 })
        .toEqual(['A', 'B', 'C'])

      // Edit a different heading ("C" -> "C2"), triggering UPDATE_TOC.
      const cContent = page
        .locator('.mu-container h2 .mu-atxheading-content, .editor-component h2[data-block-kind="heading"]')
        .filter({ hasText: 'C' })
        .last()
      await cContent.click()
      await page.keyboard.press('End')
      await page.keyboard.type('2', { delay: 20 })

      // After the live TOC update, "B" must still be collapsed (B1 hidden).
      await expect.poll(() => readVisibleTocLabels(page), { timeout: 8000 })
        .toEqual(['A', 'B', 'C2'])
    })
  })
})
