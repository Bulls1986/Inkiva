import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  clearRendererErrors,
  clickMenuById,
  expectNoRendererErrors,
  getMarkdownContent,
  launchWithMarkdown,
  setSourceMarkdown
} from './helpers'

const backgroundEnv =
  process.platform === 'darwin' ? { INKIVA_E2E_BACKGROUND: '1' } : undefined

const clickEditorRoot = async(page: Page): Promise<void> => {
  await page.click('.editor-component', { timeout: 5000 })
  await page.waitForTimeout(80)
}

const resetToMarkdown = async(page: Page, app: ElectronApplication, md: string): Promise<void> => {
  await setSourceMarkdown(page, app, md)
  await page.waitForTimeout(120)
  await clickEditorRoot(page)
  await clearRendererErrors(app)
}

test.describe('Plan B Line A regressions (#2, #3, #4)', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('', {
      suppressErrorDialog: true,
      env: backgroundEnv
    })
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('#2 empty code block keeps readable height and selecting Mermaid + clicking code.mu-code types into body and renders SVG', async() => {
    await resetToMarkdown(page, app, '')
    // Insert fenced code block via menu (same command as Alt+Cmd+C)
    await clickMenuById(app, 'codeFencesMenuItem')
    const pre = page.locator('.editor-component pre.mu-code-block').first()
    await expect(pre).toBeVisible({ timeout: 5000 })

    const heights = await page.evaluate(() => {
      const code = document.querySelector('.editor-component pre.mu-code-block > .mu-code') as HTMLElement | null
      const span = document.querySelector('.editor-component pre.mu-code-block > .mu-code > .mu-codeblock-content') as HTMLElement | null
      return {
        codeHeight: code?.getBoundingClientRect().height ?? 0,
        spanHeight: span?.getBoundingClientRect().height ?? 0
      }
    })
    expect(heights.spanHeight).toBeGreaterThanOrEqual(18)
    expect(heights.codeHeight).toBeGreaterThanOrEqual(42)

    // Pick Mermaid via the header language dropdown (path-b)
    const langTrigger = pre.locator('.mu-lang-trigger').first()
    await langTrigger.click()
    const popover = page.locator('.mu-lang-popover:visible').first()
    await expect(popover).toBeVisible({ timeout: 5000 })
    const mermaidOption = popover.locator('button', { hasText: /mermaid/i }).first()
    await expect(mermaidOption).toBeVisible({ timeout: 5000 })
    await mermaidOption.click()
    await page.waitForTimeout(120)

    // Explicitly click code.mu-code empty area and type Mermaid source
    const codeSurface = pre.locator('code.mu-code').first()
    await codeSurface.click()
    await page.keyboard.type('flowchart LR', { delay: 10 })
    await page.keyboard.press('Enter')
    await page.keyboard.type('A-->B', { delay: 10 })
    await page.waitForTimeout(200)

    const md = await getMarkdownContent(page, app)
    expect(md).toContain('```mermaid\nflowchart LR\nA-->B\n```')

    // Leave edit mode so diagram preview renders SVG
    await page.keyboard.press('Escape')
    await clickEditorRoot(page)
    await expect(pre.locator('.mu-diagram-preview svg').first()).toBeVisible({ timeout: 8000 })
    await expectNoRendererErrors(app)
  })

  test('#3 fast-typing "- [ ] task" after a paragraph preserves spaces and renders a task checkbox without corrupting prior paragraph', async() => {
    for (const delay of [0, 16]) {
      await resetToMarkdown(page, app, 'Intro paragraph')
      const para = page.locator('.editor-component [data-block-index]').filter({ hasText: 'Intro paragraph' }).first()
      await para.click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(60)
      await page.keyboard.type('- [ ] task', { delay })
      await page.waitForTimeout(120)

      const md = await getMarkdownContent(page, app)
      expect(md).toContain('Intro paragraph')
      expect(md).not.toMatch(/-\s*\[\s*Intro paragraph/)
      expect(md).toMatch(/-\s+\[\s\]\s+task/)
      const checkbox = page.locator('.editor-component li.mu-task-list-item input[type="checkbox"]').first()
      await expect(checkbox).toBeVisible({ timeout: 5000 })
      await expectNoRendererErrors(app)
    }
  })

  test('#4 calloutTipMenuItem creates collapsible > [!TIP]- and toggles expand/collapse', async() => {
    await resetToMarkdown(page, app, 'Collapsible body text')
    const para = page.locator('.editor-component [data-block-index]').filter({ hasText: 'Collapsible body text' }).first()
    await para.click()
    await page.waitForTimeout(60)
    await clickMenuById(app, 'calloutTipMenuItem')
    await page.waitForTimeout(150)

    const md = await getMarkdownContent(page, app)
    expect(md).toContain('> [!TIP]-')
    expect(md).toContain('> Collapsible body text')

    const callout = page.locator('.editor-component blockquote.mu-callout').first()
    await expect(callout).toBeVisible({ timeout: 5000 })
    const toggle = callout.locator('.mu-callout-toggle').first()
    await expect(toggle).toBeVisible({ timeout: 5000 })
    const beforeExpanded = await toggle.getAttribute('aria-expanded')
    await expect(callout).toHaveClass(/mu-callout-collapsed/)
    await toggle.click()
    await page.waitForTimeout(80)
    const afterExpanded = await toggle.getAttribute('aria-expanded')
    expect(beforeExpanded).toBe('false')
    expect(afterExpanded).toBe('true')
    await expect(callout).not.toHaveClass(/mu-callout-collapsed/)
    await expectNoRendererErrors(app)
  })
})
