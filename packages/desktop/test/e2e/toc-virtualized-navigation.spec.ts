import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import {
  enterSourceMode,
  exitSourceMode,
  expectNoRendererErrors,
  launchWithMarkdown,
  sendIpcToRenderer,
  showSidebarPanel,
  waitForEditor
} from './helpers'

// Merged from toc-unified-fold.spec.ts
test.describe('TOC: unified fold', () => {
  const SAMPLE_DOC = [
    '# Core Architecture',
    '',
    'Overview paragraph.',
    '',
    '## Rendering Pipeline',
    '',
    'Pipeline paragraph.',
    '',
    '### State Machine',
    '',
    'State machine paragraph.',
    '',
    '## Leaf With Body',
    '',
    'Leaf body paragraph.',
    '',
    '## Empty Heading',
    '',
    '# Second Top Section',
    '',
    'Second top body.'
  ].join('\n')

  const LONG_VIRTUAL_DOC = Array.from({ length: 160 }, (_, idx) => {
    const n = idx + 1
    return `# Topic ${n}\n\nTopic ${n} body.\n\n## Subtopic ${n}\n\nSubtopic ${n} body.`
  }).join('\n\n')

  const tocRowByText = (page: Page, text: string) =>
    page
      .locator('.side-bar-toc .el-tree-node__content')
      .filter({ has: page.locator('[data-testid="toc-node-label"]', { hasText: text }) })
      .first()

  test('WYSIWYG unified fold: single toggle, +N / ··· pills, leaf folding, search, keyboard, context menu, tab switch & source fallback', async() => {
    test.setTimeout(120_000)
    const launched = await launchWithMarkdown(SAMPLE_DOC, { suppressErrorDialog: true })
    const { app, page } = launched

    try {
      await showSidebarPanel(app, page, 'toc')
      await expect
        .poll(() =>
          page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Second Top Section' }).count()
        )
        .toBeGreaterThan(0)

      // 1. Toolbar only exposes unified Expand all / Collapse all (no old split buttons)
      await expect(page.getByTestId('toc-fold-all-sections')).toHaveCount(0)
      await expect(page.getByTestId('toc-unfold-all-sections')).toHaveCount(0)
      await expect(page.getByTestId('toc-expand-all')).toHaveAttribute('aria-disabled', 'true')

      // 2. Empty heading has no toggle button; foldable leaf heading has toggle button
      await expect(tocRowByText(page, 'Empty Heading').getByTestId('toc-node-toggle')).toHaveCount(0)
      const leafRow = tocRowByText(page, 'Leaf With Body')
      await expect(leafRow.getByTestId('toc-node-toggle')).toHaveCount(1)

      // 3. Collapse parent via TOC left toggle -> hides children in TOC & body in editor + shows +2 pill
      const pipelineRow = tocRowByText(page, 'Rendering Pipeline')
      await pipelineRow.getByTestId('toc-node-toggle').click()
      await expect(pipelineRow.getByTestId('toc-node-folded-pill')).toHaveText('+1')
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'State Machine' })
      ).toBeHidden()
      await expect(page.getByText('Pipeline paragraph.', { exact: true })).toBeHidden()

      // Click +1 pill -> expands in both TOC & editor
      await pipelineRow.getByTestId('toc-node-folded-pill').click()
      await expect(pipelineRow.getByTestId('toc-node-folded-pill')).toHaveCount(0)
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'State Machine' })
      ).toBeVisible()
      await expect(page.getByText('Pipeline paragraph.', { exact: true })).toBeVisible()

      // 4. Collapse leaf heading with body via TOC left toggle -> shows ··· pill & hides leaf body
      await leafRow.getByTestId('toc-node-toggle').click()
      await expect(leafRow.getByTestId('toc-node-folded-pill')).toHaveText('···')
      await expect(page.getByText('Leaf body paragraph.', { exact: true })).toBeHidden()

      // Expand leaf via context menu
      await leafRow.locator('[data-testid="toc-node-label"]').click({ button: 'right' })
      await expect(page.getByTestId('toc-node-context-menu')).toBeVisible()
      await page.getByTestId('toc-context-fold-toggle').click()
      await expect(leafRow.getByTestId('toc-node-folded-pill')).toHaveCount(0)
      await expect(page.getByText('Leaf body paragraph.', { exact: true })).toBeVisible()

      // Context menu on empty heading omits fold toggle but still exposes document-level heading shift actions (BL-135)
      await tocRowByText(page, 'Empty Heading')
        .locator('[data-testid="toc-node-label"]')
        .click({ button: 'right' })
      await expect(page.getByTestId('toc-node-context-menu')).toBeVisible()
      await expect(page.getByTestId('toc-context-fold-toggle')).toHaveCount(0)
      await expect(page.getByTestId('toc-context-promote-headings')).toBeVisible()
      await expect(page.getByTestId('toc-context-demote-headings')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('toc-node-context-menu')).toHaveCount(0)

      // 5. Collapse Core Architecture (4 descendants: Rendering Pipeline, State Machine, Leaf With Body, Empty Heading)
      const coreRow = tocRowByText(page, 'Core Architecture')
      await coreRow.getByTestId('toc-node-toggle').click()
      await expect(coreRow.getByTestId('toc-node-folded-pill')).toHaveText('+4')
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'State Machine' })
      ).toBeHidden()

      // 6. Search temporarily reveals hidden descendant without mutating editor collapse state; clearing search restores
      await page.getByTestId('toc-search').fill('State Machine')
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'State Machine' })
      ).toBeVisible()
      await expect(page.getByText('State machine paragraph.', { exact: true })).toBeHidden()
      await page.getByTestId('toc-search').fill('')
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'State Machine' })
      ).toBeHidden()
      await expect(coreRow.getByTestId('toc-node-folded-pill')).toHaveText('+4')

      // 7. Tab switch persistence: switch away and back preserves both editor & TOC collapsed state
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# Tab Two\n\nBody two.\n')
      await expect(page.locator('.tabs-container > li')).toHaveCount(2)
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'Tab Two' })
      ).toBeVisible()

      await page.locator('.tabs-container > li').first().click()
      await waitForEditor(page)
      await expect(tocRowByText(page, 'Core Architecture').getByTestId('toc-node-folded-pill')).toHaveText('+4')
      await expect(page.getByText('Overview paragraph.', { exact: true })).toBeHidden()

      // 8. Source mode fallback: collapse all in source mode collapses top-level in TOC; exiting source restores WYSIWYG
      await enterSourceMode(page, app)
      await page.getByTestId('toc-collapse-all').click()
      await expect(
        page.locator('[data-testid="toc-node-label"]').filter({ hasText: 'State Machine' })
      ).toBeHidden()
      await exitSourceMode(page, app)
      await waitForEditor(page)
      await expect(tocRowByText(page, 'Core Architecture').getByTestId('toc-node-folded-pill')).toHaveText('+4')
      await expect(page.getByText('Second top body.', { exact: true })).toBeVisible()

      // 9. Keyboard ArrowRight / ArrowLeft on focused tree node drives unified collapse
      const coreTreeItem = page
        .locator('.side-bar-toc .el-tree-node')
        .filter({ has: page.locator('[data-testid="toc-node-label"]', { hasText: 'Core Architecture' }) })
        .first()
      await coreTreeItem.focus()
      await expect(coreTreeItem).toBeFocused()
      await page.keyboard.press('ArrowRight')
      await expect(coreRow.getByTestId('toc-node-folded-pill')).toHaveCount(0)
      await expect(page.getByText('Overview paragraph.', { exact: true })).toBeVisible()
      await page.keyboard.press('ArrowLeft')
      await expect(coreRow.getByTestId('toc-node-folded-pill')).toHaveText('+4')
      await expect(page.getByText('Overview paragraph.', { exact: true })).toBeHidden()

      // Focus hygiene: outer .el-tree-node never draws an outline, and keyboard uses single restrained ring
      const keyboardFocusStyles = await coreTreeItem.evaluate((el) => {
        const nodeStyle = window.getComputedStyle(el)
        const content = el.querySelector(':scope > .el-tree-node__content') as HTMLElement | null
        const contentStyle = content ? window.getComputedStyle(content) : null
        return {
          nodeOutlineStyle: nodeStyle.outlineStyle,
          contentOutlineStyle: contentStyle?.outlineStyle ?? 'none',
          contentBoxShadow: contentStyle?.boxShadow ?? 'none'
        }
      })
      expect(keyboardFocusStyles.nodeOutlineStyle).toBe('none')
      expect(keyboardFocusStyles.contentOutlineStyle).toBe('none')
      expect(keyboardFocusStyles.contentBoxShadow).not.toBe('none')

      // Mouse clicking toggle / pill / row suppresses all focus rings (zero halo)
      await coreRow.getByTestId('toc-node-folded-pill').click()
      await expect(coreRow.getByTestId('toc-node-folded-pill')).toHaveCount(0)
      await coreRow.getByTestId('toc-node-toggle').click()
      await expect(coreRow.getByTestId('toc-node-folded-pill')).toHaveText('+4')

      const pointerFocusStyles = await coreTreeItem.evaluate((el) => {
        const nodeStyle = window.getComputedStyle(el)
        const content = el.querySelector(':scope > .el-tree-node__content') as HTMLElement | null
        const contentStyle = content ? window.getComputedStyle(content) : null
        const toggle = el.querySelector('[data-testid="toc-node-toggle"]') as HTMLElement | null
        const toggleStyle = toggle ? window.getComputedStyle(toggle) : null
        const pill = el.querySelector('[data-testid="toc-node-folded-pill"]') as HTMLElement | null
        const pillStyle = pill ? window.getComputedStyle(pill) : null
        return {
          nodeOutlineStyle: nodeStyle.outlineStyle,
          contentOutlineStyle: contentStyle?.outlineStyle ?? 'none',
          contentBoxShadow: contentStyle?.boxShadow ?? 'none',
          toggleOutlineStyle: toggleStyle?.outlineStyle ?? 'none',
          toggleBoxShadow: toggleStyle?.boxShadow ?? 'none',
          pillOutlineStyle: pillStyle?.outlineStyle ?? 'none',
          pillBoxShadow: pillStyle?.boxShadow ?? 'none'
        }
      })
      expect(pointerFocusStyles).toEqual({
        nodeOutlineStyle: 'none',
        contentOutlineStyle: 'none',
        contentBoxShadow: 'none',
        toggleOutlineStyle: 'none',
        toggleBoxShadow: 'none',
        pillOutlineStyle: 'none',
        pillBoxShadow: 'none'
      })

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })

  test('Virtualized long outline (>300 rows) supports unified toggle, +N / ··· pills, and ArrowLeft/ArrowRight', async() => {
    test.setTimeout(120_000)
    const launched = await launchWithMarkdown(LONG_VIRTUAL_DOC, {
      filename: 'toc-unified-virtual.md',
      waitForEditorTimeout: 60_000,
      suppressErrorDialog: true
    })
    const { app, page } = launched

    try {
      await showSidebarPanel(app, page, 'toc')
      const virtualTree = page.locator('.toc-virtualized-tree[role="tree"]')
      await expect(virtualTree).toBeVisible()

      // Collapse Topic 1 (1 child Subtopic 1) -> +1 pill + body hidden
      const topic1Row = tocRowByText(page, 'Topic 1')
      await topic1Row.getByTestId('toc-node-toggle').click()
      await expect(topic1Row.getByTestId('toc-node-folded-pill')).toHaveText('+1')
      await expect(page.getByText('Topic 1 body.', { exact: true })).toBeHidden()
      await expect(
        virtualTree.locator('[data-testid="toc-node-label"]').filter({ hasText: /^Subtopic 1$/ })
      ).toHaveCount(0)

      // Expand via +1 pill
      await topic1Row.getByTestId('toc-node-folded-pill').click()
      await expect(topic1Row.getByTestId('toc-node-folded-pill')).toHaveCount(0)
      await expect(page.getByText('Topic 1 body.', { exact: true })).toBeVisible()

      // Collapse foldable leaf Subtopic 1 -> ··· pill + body hidden
      const subtopic1Row = tocRowByText(page, 'Subtopic 1')
      await subtopic1Row.getByTestId('toc-node-toggle').click()
      await expect(subtopic1Row.getByTestId('toc-node-folded-pill')).toHaveText('···')
      await expect(page.getByText('Subtopic 1 body.', { exact: true })).toBeHidden()

      // Keyboard ArrowRight expands Subtopic 1, ArrowLeft folds it back
      await subtopic1Row.click()
      await expect(virtualTree).toBeFocused()
      const virtualPointerStyles = await virtualTree.evaluate((el) => {
        const treeStyle = window.getComputedStyle(el)
        const focusedContent = el.querySelector('.el-tree-node[data-focused="true"] > .el-tree-node__content') as HTMLElement | null
        const contentStyle = focusedContent ? window.getComputedStyle(focusedContent) : null
        return {
          treeOutlineStyle: treeStyle.outlineStyle,
          contentOutlineStyle: contentStyle?.outlineStyle ?? 'none',
          contentBoxShadow: contentStyle?.boxShadow ?? 'none'
        }
      })
      expect(virtualPointerStyles).toEqual({
        treeOutlineStyle: 'none',
        contentOutlineStyle: 'none',
        contentBoxShadow: 'none'
      })

      await page.keyboard.press('ArrowRight')
      await expect(subtopic1Row.getByTestId('toc-node-folded-pill')).toHaveCount(0)
      await expect(page.getByText('Subtopic 1 body.', { exact: true })).toBeVisible()

      await page.keyboard.press('ArrowLeft')
      await expect(subtopic1Row.getByTestId('toc-node-folded-pill')).toHaveText('···')
      await expect(page.getByText('Subtopic 1 body.', { exact: true })).toBeHidden()
      const virtualKeyboardStyles = await virtualTree.evaluate((el) => {
        const treeStyle = window.getComputedStyle(el)
        const focusedContent = el.querySelector('.el-tree-node[data-focused="true"] > .el-tree-node__content') as HTMLElement | null
        const contentStyle = focusedContent ? window.getComputedStyle(focusedContent) : null
        return {
          treeOutlineStyle: treeStyle.outlineStyle,
          contentOutlineStyle: contentStyle?.outlineStyle ?? 'none',
          contentBoxShadow: contentStyle?.boxShadow ?? 'none'
        }
      })
      expect(virtualKeyboardStyles.treeOutlineStyle).toBe('none')
      expect(virtualKeyboardStyles.contentOutlineStyle).toBe('none')
      expect(virtualKeyboardStyles.contentBoxShadow).not.toBe('none')

      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })
})

// Merged from toc-virtualized-navigation-stability.spec.ts
test.describe('TOC: virtualized navigation stability', () => {
  const table = (rows: number, prefix: string): string => [
    '| Module | Current status | Observed result | Notes |',
    '| --- | --- | --- | --- |',
    ...Array.from({ length: rows }, (_, i) =>
      `| ${prefix}-${i} | verified | ${i * 17} records | Details with enough wrapping text for realistic geometry changes. |`
    )
  ].join('\n')

  const buildVirtualizedReport = (): string => [
    '# Verification Report',
    '## Executive summary',
    'A document with many tables, headings, and ordinary Markdown paragraphs.',
    '## Statistics and completion conditions',
    ...Array.from({ length: 18 }, (_, i) =>
      `- Condition ${i}: the frozen results are checked against the accepted baseline.`
    ),
    '## Per-module coverage and test outcomes',
    table(70, 'module'),
    '## Failure causes and planned actions',
    table(20, 'cause'),
    '### Basis for each cause group and proposed scope',
    'This is the destination of an explicit jump across large virtualized tables.',
    ...Array.from({ length: 220 }, (_, i) => [
      `### Appendix section ${i + 1}`,
      `Supporting explanation for item ${i + 1}, including extra text that spans normal paragraph lines and changes measured block heights.`,
      table(4, `appendix-${i}`)
    ].join('\n\n'))
  ].join('\n\n') + '\n'

  test('virtualized report TOC jump settles without repeated scroll reversal and highlights the destination', async() => {
    test.setTimeout(120000)
    const { app, page } = await launchWithMarkdown(buildVirtualizedReport(), {
      waitForEditorTimeout: 90000
    })
    try {
      await showSidebarPanel(app, page, 'toc')
      const toc = page.locator('.side-bar-toc')
      const earlier = toc.getByText('Statistics and completion conditions', { exact: true })
      const destination = toc.getByText('Basis for each cause group and proposed scope', { exact: true })
      await expect(earlier).toBeVisible()
      await expect(destination).toBeVisible()
      await expect(
        page.locator(
          '.mu-container[data-virtualization-enabled="true"], .editor-component[data-inkiva-kernel="inkivaya"][data-virtualization-enabled="true"]'
        )
      ).toHaveCount(1)
      await earlier.click()
      await destination.click()

      // The first few paint boundaries may legitimately align the destination.
      // During the following 2 seconds it must stay settled rather than
      // repeatedly correcting to an estimated offscreen block position.
      const trace = await page.evaluate(() => new Promise<Array<{ elapsed: number; top: number }>>((resolve) => {
        const el = document.querySelector('.editor-component') as HTMLElement
        const start = performance.now()
        const samples: Array<{ elapsed: number; top: number }> = []
        const sample = () => {
          const elapsed = performance.now() - start
          samples.push({ elapsed, top: el.scrollTop })
          if (elapsed >= 2800) resolve(samples)
          else requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      }))
      const settled = trace.filter(sample => sample.elapsed >= 800)
      expect(settled.length).toBeGreaterThan(3)
      expect(Math.max(...settled.map(sample => sample.top)) -
        Math.min(...settled.map(sample => sample.top))).toBeLessThanOrEqual(80)

      const headingInViewport = await page.evaluate(() => {
        const editor = document.querySelector('.editor-component') as HTMLElement
        const heading = Array.from(
          document.querySelectorAll(
            '.mu-container h3, .editor-component[data-inkiva-kernel="inkivaya"] h3'
          )
        ).find(node => node.textContent?.includes('Basis for each cause group and proposed scope'))
        if (!heading) return false
        const { top, bottom } = editor.getBoundingClientRect()
        const rect = heading.getBoundingClientRect()
        return rect.top >= top - 2 && rect.top <= bottom
      })
      expect(headingInViewport).toBe(true)
      const headingTopOffset = await page.evaluate(() => {
        const editor = document.querySelector('.editor-component') as HTMLElement
        const heading = Array.from(
          document.querySelectorAll(
            '.mu-container h3, .editor-component[data-inkiva-kernel="inkivaya"] h3'
          )
        ).find(node => node.textContent?.includes('Basis for each cause group and proposed scope'))
        if (!heading) return Number.POSITIVE_INFINITY
        return heading.getBoundingClientRect().top - editor.getBoundingClientRect().top
      })
      expect(Math.abs(headingTopOffset - 8)).toBeLessThanOrEqual(4)
      await expect(destination).toHaveClass(/is-active/)
    } finally {
      await app.close()
    }
  })
})
