import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown } from './helpers'

test.describe('active document tab visual state', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('# Active tab\n\nA quiet tab state.\n')
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('renders the active tab on the editor surface with a 2px accent indicator', async() => {
    const activeTab = page.locator('[data-testid="document-tabs"] li.active')
    await expect(activeTab).toBeVisible()

    const readMetrics = () => activeTab.evaluate((element) => {
      const style = getComputedStyle(element)
      const tail = getComputedStyle(element, '::after')
      const probe = document.createElement('div')
      probe.style.background = 'var(--surface-editor)'
      probe.style.color = 'var(--color-accent)'
      document.body.appendChild(probe)
      const probeStyle = getComputedStyle(probe)
      const editorSurface = probeStyle.backgroundColor
      const accentColor = probeStyle.color
      probe.remove()
      return {
        backgroundColor: style.backgroundColor,
        color: style.color,
        editorSurface,
        accentColor,
        tailBackgroundColor: tail.backgroundColor,
        tailBottom: tail.bottom,
        tailHeight: tail.height,
        tailBorderRadius: tail.borderRadius,
        tailOpacity: tail.opacity,
        tailPointerEvents: tail.pointerEvents
      }
    })

    // Wait for the 120ms background/color transition to settle before sampling computed styles.
    await expect.poll(async() => {
      const m = await readMetrics()
      return m.backgroundColor === m.editorSurface && m.tailOpacity === '1'
    }).toBe(true)

    const metrics = await readMetrics()
    expect(metrics.backgroundColor).toBe(metrics.editorSurface)
    expect(metrics.color).toBe(metrics.accentColor)
    expect(metrics.tailBackgroundColor).toBe(metrics.accentColor)
    expect(metrics.tailBottom).toBe('0px')
    expect(metrics.tailHeight).toBe('2px')
    expect(metrics.tailBorderRadius).toBe('1px')
    expect(metrics.tailOpacity).toBe('1')
    expect(metrics.tailPointerEvents).toBe('none')
  })
})
