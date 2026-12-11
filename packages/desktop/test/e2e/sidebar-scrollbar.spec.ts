import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as path from 'node:path'
import { launchWithMarkdown, waitForMenuReady } from './helpers'

// Real rendered window, real scrollable content (120 sections so the outline
// overflows). Two independent signals, because a native Chromium scrollbar does
// not appear in elementFromPoint as its own node:
//   1. geometry: the 5px resize handle must not overlap the scrollbar gutter of
//      any scrollable sidebar panel;
//   2. interaction: a click on the scrollbar track must scroll the panel (and
//      must not resize the sidebar). On the defect it lands on the drag handle.

const LONG = [
  '# 侧栏滚动条与分割手柄交界',
  '',
  ...Array.from({ length: 120 }, (_, i) =>
    '## 章节 ' + (i + 1) + '\n\n' + '用于制造纵向滚动的正文内容。'.repeat(4) + '\n'
  )
].join('\n')

const outDir = path.join(process.cwd(), 'test-results', 'sidebar-scrollbar')

interface PanelInfo {
  cls: string
  rect: { t: number, b: number, l: number, r: number }
  scrollbarW: number
  scrollH: number
  clientH: number
  scrollTop: number
}

const geometry = async(page: Page) => page.evaluate(() => {
  const sidebar = document.querySelector('.side-bar') as HTMLElement | null
  const drag = document.querySelector('.drag-bar') as HTMLElement | null
  const panels: PanelInfo[] = []
  if (sidebar) {
    for (const el of Array.from(sidebar.querySelectorAll('*'))) {
      const e = el as HTMLElement
      const cs = getComputedStyle(e)
      if (!(cs.overflowY === 'auto' || cs.overflowY === 'scroll')) continue
      if (e.scrollHeight <= e.clientHeight + 2) continue
      const r = e.getBoundingClientRect()
      const scrollbarW = Math.max(0, e.offsetWidth - e.clientWidth - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0))
      panels.push({
        cls: (e.className || '').toString().slice(0, 60),
        rect: { t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), l: +r.left.toFixed(1), r: +r.right.toFixed(1) },
        scrollbarW: +scrollbarW.toFixed(1),
        scrollH: e.scrollHeight,
        clientH: e.clientHeight,
        scrollTop: e.scrollTop
      })
    }
  }
  const dr = drag ? drag.getBoundingClientRect() : null
  return {
    panels,
    drag: dr ? { t: +dr.top.toFixed(1), b: +dr.bottom.toFixed(1), l: +dr.left.toFixed(1), r: +dr.right.toFixed(1) } : null,
    sidebarWidth: sidebar ? +sidebar.getBoundingClientRect().width.toFixed(1) : 0
  }
})

const scrollTopOf = async(page: Page, cls: string) => page.evaluate((selector) => {
  const el = document.querySelector('.side-bar .' + selector.split(' ')[0]) as HTMLElement | null
  return el ? el.scrollTop : -1
}, cls)

const setWindow = async(app: ElectronApplication, page: Page, width: number, height: number, zoom: number) => {
  await app.evaluate(async({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible()) || BrowserWindow.getAllWindows()[0]
    win.setSize(size.width, size.height)
  }, { width, height })
  await app.evaluate(async({ BrowserWindow }, factor) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible()) || BrowserWindow.getAllWindows()[0]
    win.webContents.setZoomFactor(factor)
  }, zoom)
  await page.waitForTimeout(600)
}

test.describe.configure({ timeout: 240000 })

test('sidebar scrollbars stay clear of the resize handle at every size and zoom', async() => {
  const { app, page } = await launchWithMarkdown(LONG)
  try {
    await waitForMenuReady(app)
    await page.waitForTimeout(1200)

    for (const scenario of [
      { name: '1200x800', w: 1200, h: 800, zoom: 1 },
      { name: '900x600', w: 900, h: 600, zoom: 1 },
      { name: '1200x800-125', w: 1200, h: 800, zoom: 1.25 },
      { name: '1200x800-200', w: 1200, h: 800, zoom: 2 }
    ]) {
      await setWindow(app, page, scenario.w, scenario.h, scenario.zoom)
      const info = await geometry(page)
      await page.screenshot({ path: path.join(outDir, 'scrollbar-' + scenario.name + '.png') })
      console.log('GEOMETRY ' + JSON.stringify({ scenario: scenario.name, ...info }))

      expect(info.panels.length, scenario.name + ': outline must overflow').toBeGreaterThan(0)
      expect(info.drag, scenario.name + ': resize handle present').not.toBeNull()
      const drag = info.drag
      if (!drag) throw new Error(scenario.name + ': resize handle missing')

      for (const panel of info.panels) {
        // The scrollbar gutter ends at the panel's right edge; the resize handle
        // must begin there, never on top of it.
        expect(
          panel.rect.r,
          scenario.name + ': scrollbar of ' + panel.cls + ' runs under the handle'
        ).toBeLessThanOrEqual(drag.l + 0.5)
      }

      // Real interaction: clicking the track must scroll, not resize.
      const panel = info.panels[0]
      // Deterministic start: the thumb must be at the top for the click point to
      // be *below* it on the track.
      await page.evaluate((cls) => {
        const el = document.querySelector('.side-bar .' + cls.split(' ')[0]) as HTMLElement | null
        if (el) el.scrollTop = 0
      }, panel.cls)
      await page.waitForTimeout(150)
      const sidebarBefore = info.sidebarWidth
      const x = panel.rect.r - panel.scrollbarW / 2
      // Click the track *below* the thumb (the thumb sits at the top at scrollTop 0).
      const thumbRatio = Math.min(1, panel.clientH / panel.scrollH)
      const thumbBottom = panel.rect.t + (panel.rect.b - panel.rect.t) * thumbRatio
      // Guardrail: verify multi-point gradient across the track (upper, mid, lower)
      // so a localized overlay (e.g. floating editor controls) cannot be masked by
      // sampling only one surviving midpoint.
      const trackStart = Math.min(panel.rect.b - 20, thumbBottom + 40)
      const trackEnd = panel.rect.b - 20
      const samplePoints = scenario.zoom >= 2
        ? [
          { label: 'upper', y: trackStart },
          { label: 'mid', y: Math.min(trackEnd, Math.max(trackStart, panel.rect.t + (panel.rect.b - panel.rect.t) * 0.65)) },
          { label: 'lower', y: trackEnd }
        ]
        : [{ label: 'track', y: trackStart }]

      for (const sample of samplePoints) {
        await page.evaluate((cls) => {
          const el = document.querySelector('.side-bar .' + cls.split(' ')[0]) as HTMLElement | null
          if (el) el.scrollTop = 0
        }, panel.cls)
        await page.waitForTimeout(150)
        const sampleBefore = await scrollTopOf(page, panel.cls)
        const y = sample.y
        // Guardrail: verify (x, y) lies strictly inside the scrollbar gutter geometry
        // and resolves to the scroll container (::-webkit-scrollbar is not a separate DOM node).
        expect(x, `${scenario.name} (${sample.label}): click x must stay inside scrollbar gutter`).toBeGreaterThanOrEqual(panel.rect.r - panel.scrollbarW)
        expect(x, `${scenario.name} (${sample.label}): click x must stay clear of resize handle`).toBeLessThan(drag.l)
        expect(y, `${scenario.name} (${sample.label}): click y must stay below thumb`).toBeGreaterThan(thumbBottom)
        expect(y, `${scenario.name} (${sample.label}): click y must stay above panel bottom`).toBeLessThan(panel.rect.b)
        const hitPanel = await page.evaluate(({ cx, cy, cls }) => {
          const el = document.elementFromPoint(cx, cy)
          const expectedCls = cls.split(' ')[0]
          return el ? { matchesPanel: el.classList.contains(expectedCls), cls: el.className } : null
        }, { cx: x, cy: y, cls: panel.cls })
        expect(hitPanel?.matchesPanel, `${scenario.name} (${sample.label}): click point must resolve to scroll container, got ${hitPanel?.cls}`).toBe(true)
        await page.mouse.click(x, y)
        await page.waitForTimeout(300)
        const after = await scrollTopOf(page, panel.cls)
        const infoAfter = await geometry(page)
        console.log('CLICK ' + JSON.stringify({ scenario: scenario.name, sample: sample.label, x, y, before: sampleBefore, after, sidebarBefore, sidebarAfter: infoAfter.sidebarWidth }))
        expect(after, `${scenario.name} (${sample.label}): clicking the scrollbar track scrolls ${panel.cls}`).not.toBe(sampleBefore)
        expect(infoAfter.sidebarWidth, `${scenario.name} (${sample.label}): track click must not resize the sidebar`).toBe(sidebarBefore)
      }
    }

    // The 5px handle must still resize the sidebar.
    await setWindow(app, page, 1200, 800, 1)
    const before = await geometry(page)
    const resizeDrag = before.drag
    if (!resizeDrag) throw new Error('1200x800: resize handle missing')
    const handleX = resizeDrag.l + (resizeDrag.r - resizeDrag.l) / 2
    const handleY = (resizeDrag.t + resizeDrag.b) / 2
    await page.mouse.move(handleX, handleY)
    await page.mouse.down()
    await page.mouse.move(handleX + 60, handleY, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    const after = await geometry(page)
    console.log('RESIZE ' + JSON.stringify({ before: before.sidebarWidth, after: after.sidebarWidth }))
    expect(after.sidebarWidth).toBeGreaterThan(before.sidebarWidth + 20)
    await page.screenshot({ path: path.join(outDir, 'sidebar-after-resize.png') })
  } finally {
    await app.close()
  }
})
