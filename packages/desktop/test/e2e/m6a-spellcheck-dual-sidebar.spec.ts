import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { clickMenuById, launchWithMarkdown, setUserPreferences, waitForMenuReady } from './helpers'

const resizeViewport = async(
  app: ElectronApplication,
  page: Page,
  width: number,
  height: number
): Promise<void> => {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win =
        BrowserWindow.getAllWindows().find((w) => w.isVisible()) ?? BrowserWindow.getAllWindows()[0]
      if (!win) throw new Error('No editor BrowserWindow found')
      win.setMinimumSize(260, 360)
      win.setContentSize(size.width, size.height)
    },
    { width, height }
  )
  await expect.poll(() => page.evaluate(() => window.innerWidth), { timeout: 5000 }).toBe(width)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        window.dispatchEvent(new Event('resize'))
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
}

test.describe('M6a: Multi-Language Spellcheck Popover & >=1200px Dual Sidebar E2E', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(
      [
        '# 双语技术写作与大纲布局',
        '',
        '## Architecture Overview',
        '',
        'Paragraph with English, Deutsch Rechtschreibung, 中文自动免检, and intentional markdwon.',
        '',
        '## Layout Verification',
        '',
        'More text for heading jump and width assertions.'
      ].join('\n')
    )
    app = launched.app
    page = launched.page
    await waitForMenuReady(app)
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('BL-021: 26px statusbar ABC switch, upward popover z-index, multi-lang selection & offline failure protection', async() => {
    const statusBar = page.locator('[data-testid="editor-statusbar"]')
    await expect(statusBar).toBeVisible()
    const statusBarBox = await statusBar.boundingBox()
    // QA-TEST-01: Windows 125% fractional-DPI scaling can make Chromium's
    // sub-pixel layout report 25.98/26.02 instead of exactly 26; allow ±0.5px.
    expect(statusBarBox?.height).toBeGreaterThanOrEqual(25.5)
    expect(statusBarBox?.height).toBeLessThanOrEqual(26.5)

    const pill = page.locator('[data-testid="statusbar-spellcheck-pill"]')
    await expect(pill).toBeHidden()

    await setUserPreferences(page, { spellcheckerEnabled: true })
    await expect(pill).toBeVisible()
    await expect(pill).toContainText('ABC')

    await pill.click()
    const popover = page.locator('[data-testid="statusbar-spellcheck-popover"]')
    await expect(popover).toBeVisible()

    const popoverGeom = await page.evaluate(() => {
      const pop = document.querySelector('[data-testid="statusbar-spellcheck-popover"]') as HTMLElement | null
      const bar = document.querySelector('[data-testid="editor-statusbar"]') as HTMLElement | null
      if (!pop || !bar) return null
      const popRect = pop.getBoundingClientRect()
      const barRect = bar.getBoundingClientRect()
      return {
        zIndex: Number(getComputedStyle(pop).zIndex),
        bottom: popRect.bottom,
        barTop: barRect.top,
        left: popRect.left,
        right: popRect.right,
        innerWidth: window.innerWidth
      }
    })
    expect(popoverGeom).not.toBeNull()
    expect(popoverGeom?.zIndex).toBe(100)
    expect(popoverGeom?.bottom ?? 9999).toBeLessThanOrEqual((popoverGeom?.barTop ?? 0) + 1)
    expect(popoverGeom?.left ?? -1).toBeGreaterThanOrEqual(0)
    expect(popoverGeom?.right ?? 9999).toBeLessThanOrEqual(popoverGeom?.innerWidth ?? 0)

    const masterSwitch = page.locator('[data-testid="spellcheck-popover-toggle"]')
    await expect(masterSwitch).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('.mu-editor, [spellcheck]').first()).toHaveAttribute('spellcheck', 'true')
    await masterSwitch.click()
    await expect(masterSwitch).toHaveAttribute('aria-checked', 'false')
    await masterSwitch.click()
    await expect(masterSwitch).toHaveAttribute('aria-checked', 'true')

    if (process.platform !== 'darwin') {
      await expect(page.locator('[data-testid="spellcheck-popover-windows"]')).toBeVisible()
      const availableLangs = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return win?.webContents.session.availableSpellCheckerLanguages ?? []
      })
      const secondLang = availableLangs.find((code) => code === 'de-DE') ??
        availableLangs.find((code) => code !== 'en-US' && !/^(?:zh|ja|ko)/i.test(code))
      if (secondLang) {
        const secondRow = page.locator(`[data-testid="spellcheck-lang-${secondLang}"] input[type="checkbox"]`)
        if (await secondRow.count()) {
          await secondRow.check()
          await expect
            .poll(async() =>
              app.evaluate(({ BrowserWindow }) => {
                const win = BrowserWindow.getAllWindows()[0]
                return win?.webContents.session.getSpellCheckerLanguages() ?? []
              })
            )
            .toContain(secondLang)
        }
      }

      // Simulate offline .bdic dictionary download failure via Electron Session event
      const beforeFailLangs = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return win?.webContents.session.getSpellCheckerLanguages() ?? []
      })
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.webContents.session.emit(
          'spellcheck-dictionary-download-failure' as never,
          {} as never,
          'fr-FR'
        )
      })
      await expect(page.locator('[data-testid="spellcheck-download-error"]')).toBeVisible()
      const afterFailLangs = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return win?.webContents.session.getSpellCheckerLanguages() ?? []
      })
      expect(afterFailLangs).toEqual(beforeFailLangs)
    }

    // Narrow <760px overflow guard for statusbar popover
    await resizeViewport(app, page, 700, 760)
    const narrowPop = await popover.boundingBox()
    expect(narrowPop?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect((narrowPop?.x ?? 0) + (narrowPop?.width ?? 0)).toBeLessThanOrEqual(700)

    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
  })

  test('BL-022: dual sidebar at 1440/1200px, auto-collapse at 1199px, v0.7.1 overlay at 590/591px & restore', async() => {
    await resizeViewport(app, page, 1440, 860)

    // Ensure left sidebar is visible & showing TOC, then click pin-to-right button
    const sideBar = page.locator('.side-bar')
    if (!(await sideBar.isVisible())) {
      await clickMenuById(app, 'sideBarMenuItem')
      await expect(sideBar).toBeVisible()
    }
    if ((await page.locator('.side-bar .side-bar-toc').count()) === 0) {
      await clickMenuById(app, 'tocMenuItem')
    }
    const pinBtn = page.locator('[data-testid="toc-pin-right-btn"]')
    await expect(pinBtn).toBeVisible()
    await pinBtn.click()

    const rightOutline = page.locator('[data-testid="right-pinned-outline"]')
    await expect(rightOutline).toBeVisible()
    // Mutual exclusion: left TOC must no longer mount while pinned on right
    await expect(page.locator('[data-testid="toc-pin-right-btn"]')).toHaveCount(0)

    const geo1440 = await page.evaluate(() => {
      const left = document.querySelector('.side-bar') as HTMLElement | null
      const mid = document.querySelector('.editor-middle') as HTMLElement | null
      const right = document.querySelector('[data-testid="right-pinned-outline"]') as HTMLElement | null
      const mu = document.querySelector('.mu-container, .editor-component[data-inkiva-kernel="inkivaya"]') as HTMLElement | null
      return {
        leftW: left ? Math.round(left.getBoundingClientRect().width) : 0,
        midW: mid ? Math.round(mid.getBoundingClientRect().width) : 0,
        rightW: right ? Math.round(right.getBoundingClientRect().width) : 0,
        padLeft: mu ? parseFloat(getComputedStyle(mu).paddingLeft) : -1
      }
    })
    expect(geo1440.rightW).toBeGreaterThanOrEqual(200)
    expect(geo1440.rightW).toBeLessThanOrEqual(260)
    expect(geo1440.midW).toBeGreaterThanOrEqual(840)
    expect(geo1440.padLeft).toBe(50)

    // Clicking heading in right pinned outline scrolls/activates heading
    const secondHeading = rightOutline
      .locator('[data-testid="toc-node-label"]')
      .filter({ hasText: 'Layout Verification' })
    await expect(secondHeading).toBeVisible()
    await secondHeading.click()
    await expect(secondHeading).toHaveClass(/is-active/)

    // 1200px critical state: left capped <= 260px, right visible, mid < 840px, padding narrowed 24..32px, net >= 480px
    await resizeViewport(app, page, 1200, 820)
    await expect(rightOutline).toBeVisible()
    const geo1200 = await page.evaluate(() => {
      const left = document.querySelector('.side-bar') as HTMLElement | null
      const mid = document.querySelector('.editor-middle') as HTMLElement | null
      const right = document.querySelector('[data-testid="right-pinned-outline"]') as HTMLElement | null
      const mu = document.querySelector('.mu-container, .editor-component[data-inkiva-kernel="inkivaya"]') as HTMLElement | null
      const leftW = left ? Math.round(left.getBoundingClientRect().width) : 0
      const midW = mid ? Math.round(mid.getBoundingClientRect().width) : 0
      const rightW = right ? Math.round(right.getBoundingClientRect().width) : 0
      const padLeft = mu ? parseFloat(getComputedStyle(mu).paddingLeft) : -1
      return { leftW, midW, rightW, padLeft, netW: midW - padLeft * 2 }
    })
    expect(geo1200.leftW).toBeLessThanOrEqual(260)
    expect(geo1200.rightW).toBeGreaterThanOrEqual(200)
    expect(geo1200.rightW).toBeLessThanOrEqual(260)
    expect(geo1200.midW).toBeLessThan(840)
    expect(geo1200.padLeft).toBeGreaterThanOrEqual(24)
    expect(geo1200.padLeft).toBeLessThanOrEqual(32)
    expect(geo1200.netW).toBeGreaterThanOrEqual(480)

    // 1199px: right outline auto-collapses to single sidebar
    await resizeViewport(app, page, 1199, 800)
    await expect(rightOutline).toHaveCount(0)

    // 591px: non-overlay single sidebar, ABC pill visible (when enabled); EOL is inside WordGoalPopover
    await resizeViewport(app, page, 591, 760)
    await expect(rightOutline).toHaveCount(0)
    await expect(sideBar).not.toHaveClass(/side-bar--overlay/)
    await expect(page.locator('[data-testid="statusbar-spellcheck-pill"]')).toBeVisible()
    await expect(page.locator('[data-testid="statusbar-eol"]')).toHaveCount(0)

    // 590px: v0.7.1 overlay mode, hidden statusbar spellcheck pill
    await resizeViewport(app, page, 590, 760)
    await expect(rightOutline).toHaveCount(0)
    await expect(sideBar).toHaveClass(/side-bar--overlay/)
    await expect(page.locator('[data-testid="statusbar-spellcheck-pill"]')).toBeHidden()
    await expect(page.locator('[data-testid="statusbar-eol"]')).toHaveCount(0)

    // Resize back to 1440px: remembered pinOutlineRight automatically restores dual sidebar!
    await resizeViewport(app, page, 1440, 860)
    await expect(rightOutline).toBeVisible()

    // Unpin button collapses right outline intentionally
    await page.locator('[data-testid="right-outline-unpin-btn"]').click()
    await expect(rightOutline).toHaveCount(0)
  })
})
