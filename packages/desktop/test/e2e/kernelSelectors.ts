import type { Locator, Page } from 'playwright'

export type E2EKernelKind = 'muya' | 'inkivaya'

export const getEnvKernel = (): E2EKernelKind =>
  process.env.INKIVA_KERNEL === 'inkivaya' ? 'inkivaya' : 'muya'

export const KERNEL_SELECTORS = {
  editorRoot: '.editor-component',
  container: '.mu-container, [data-inkiva-kernel="inkivaya"]',
  paragraph: 'p.mu-paragraph, [data-block-kind="paragraph"]',
  paragraphText: 'span.mu-paragraph-content, [data-block-kind="paragraph"]',
  heading: 'h1, h2, h3, h4, h5, h6, [data-block-kind="heading"]',
  headingContent: '.mu-atxheading-content, [data-block-kind="heading"]',
  blockquote: 'blockquote, [data-block-kind="blockquote"]',
  codeBlock: 'pre, .mu-code-block, [data-block-kind="code"]',
  listItem: 'li, [data-block-kind="list-item"]',
  table: 'table, [data-block-kind="table"]',
  thematicBreak: 'hr, figure[data-role="HR"], [data-block-kind="thematic-break"]',
  mathBlock: '.mu-math-block, figure.mu-math-block, [data-block-kind="math-block"]',
  searchActiveHighlight: '.mu-highlight',
  searchMatchHighlight: '.mu-selection',
  headingByLevel: (level: 1 | 2 | 3 | 4 | 5 | 6): string =>
    `h${level}:not([data-block-kind]), [data-block-kind="heading"][data-heading-level="${level}"]`
} as const

export const getActiveKernel = async(page: Page): Promise<E2EKernelKind> =>
  await page.evaluate(() => {
    const root = document.querySelector('.editor-component[data-inkiva-kernel], [data-inkiva-kernel]')
    return root?.getAttribute('data-inkiva-kernel') === 'inkivaya' ? 'inkivaya' : 'muya'
  })

export const isInkivayaActive = async(page: Page): Promise<boolean> =>
  (await getActiveKernel(page)) === 'inkivaya'

export const editorParagraphs = (page: Page): Locator =>
  page.locator(KERNEL_SELECTORS.editorRoot).locator(KERNEL_SELECTORS.paragraphText)

export const editorHeadings = (page: Page, level?: 1 | 2 | 3 | 4 | 5 | 6): Locator =>
  page
    .locator(KERNEL_SELECTORS.editorRoot)
    .locator(level ? KERNEL_SELECTORS.headingByLevel(level) : KERNEL_SELECTORS.heading)

export const readEditorHeadings = async(
  page: Page
): Promise<Array<{ level: number; text: string }>> =>
  await page.evaluate(() => {
    const root = document.querySelector('.editor-component')
    if (!root) return []
    const isInkivaya = root.getAttribute('data-inkiva-kernel') === 'inkivaya'
    const selector = isInkivaya
      ? '[data-block-kind="heading"]'
      : '.mu-container h1, .mu-container h2, .mu-container h3, .mu-container h4, .mu-container h5, .mu-container h6'
    return Array.from(root.querySelectorAll(selector)).map((el) => {
      const attrLevel = Number.parseInt(
        el.getAttribute('data-heading-level') ?? el.getAttribute('aria-level') ?? '',
        10
      )
      const tagLevel = /^H([1-6])$/.exec(el.tagName)
      const level = Number.isFinite(attrLevel)
        ? attrLevel
        : tagLevel
          ? Number.parseInt(tagLevel[1], 10)
          : 1
      const raw = (el.textContent ?? '').replace(/^#+\s*/, '').trim()
      return { level, text: raw }
    })
  })

export const getSearchHighlightCounts = async(
  page: Page
): Promise<{ active: number; match: number }> =>
  await page.evaluate(() => {
    const root = document.querySelector('.editor-component[data-inkiva-kernel], [data-inkiva-kernel]')
    if (root?.getAttribute('data-inkiva-kernel') === 'inkivaya') {
      const highlights = (globalThis as { CSS?: { highlights?: Map<string, { size: number }> } }).CSS?.highlights
      return {
        active: highlights?.get('inkivaya-search-active')?.size ?? 0,
        match: highlights?.get('inkivaya-search-match')?.size ?? 0
      }
    }
    return {
      active: document.querySelectorAll('.mu-highlight').length,
      match: document.querySelectorAll('.mu-selection').length
    }
  })

export const readEditorBlockText = async(page: Page): Promise<string> =>
  await page.evaluate(() => document.querySelector('.editor-component')?.textContent ?? '')
