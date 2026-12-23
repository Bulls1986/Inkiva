import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  closeElectron,
  expectNoRendererErrors,
  launchWithMarkdown,
  setUserPreferences,
  showSidebarPanel,
  waitForMenuReady
} from './helpers'

const openSettingsCategory = async(
  app: ElectronApplication,
  page: Page,
  category: RegExp
): Promise<Page> => {
  const settingsPromise = app.waitForEvent('window')
  await page.evaluate(() => {
    window.electron.ipcRenderer.send('mt::open-setting-window')
  })
  const settingsPage = await settingsPromise
  await settingsPage.waitForSelector('.pref-container', { state: 'attached', timeout: 15000 })
  await settingsPage.locator('.pref-sidebar .item').filter({ hasText: category }).click()
  return settingsPage
}

test.describe('v0.7.1 PR-2 UX acceptance checks', () => {
  test('UX-71-03: Dark accent readability, solid primary button separation, and 3-theme task checkbox contrast', async() => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ux71-03-e2e-'))
    let launched: Awaited<ReturnType<typeof launchWithMarkdown>> | null = null
    try {
      launched = await launchWithMarkdown('# Theme Token Check\n\n- [ ] Task item one\n- [x] Done item\n', {
        userDataDir,
        suppressErrorDialog: true
      })
      const { app, page } = launched
      await waitForMenuReady(app)

      await setUserPreferences(page, { theme: 'dark' })
      await expect
        .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-inkiva-appearance')))
        .toBe('dark')

      const darkTokens = await page.evaluate(() => {
        const s = getComputedStyle(document.documentElement)
        const checkbox = document.querySelector(
          'li.mu-task-list-item > input[type="checkbox"]:not(.mu-checkbox-checked), li.mu-task-list-item > span.mu-task-list-checkbox:not(.mu-checkbox-checked)'
        )
        const cbStyle = checkbox ? getComputedStyle(checkbox) : null
        return {
          accent: s.getPropertyValue('--color-accent').trim().toLowerCase(),
          accentSolid: s.getPropertyValue('--color-accent-solid').trim().toLowerCase(),
          checkboxBorderToken: s.getPropertyValue('--checkbox-border').trim().toLowerCase(),
          checkboxBorderWidth: cbStyle?.borderTopWidth ?? '',
          checkboxBorderColor: cbStyle?.borderTopColor ?? ''
        }
      })

      const readTaskCheckboxBorderColor = () =>
        page.evaluate(() => {
          const checkbox = document.querySelector(
            'li.mu-task-list-item > input[type="checkbox"]:not(.mu-checkbox-checked), li.mu-task-list-item > span.mu-task-list-checkbox:not(.mu-checkbox-checked)'
          )
          return checkbox ? getComputedStyle(checkbox).borderTopColor : ''
        })

      expect(darkTokens.accent).toBe('#4c9aff')
      expect(darkTokens.accentSolid).toBe('#2563eb')
      expect(darkTokens.checkboxBorderToken).toBe('#7f8996')
      expect(Number.parseFloat(darkTokens.checkboxBorderWidth)).toBeGreaterThanOrEqual(1)
      // Allow the checkbox border-color transition (--motion-fast, 120ms) to settle on slower CI runners.
      await expect.poll(readTaskCheckboxBorderColor).toBe('rgb(110, 119, 132)')

      await setUserPreferences(page, { theme: 'paper' })
      await expect
        .poll(() =>
          page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--checkbox-border').trim().toLowerCase())
        )
        .toBe('#7a8187')
      await expect.poll(readTaskCheckboxBorderColor).toBe('rgb(122, 129, 135)')

      await setUserPreferences(page, { theme: 'light' })
      await expect
        .poll(() =>
          page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--checkbox-border').trim().toLowerCase())
        )
        .toBe('#7b8794')
      await expect.poll(readTaskCheckboxBorderColor).toBe('rgb(140, 149, 159)')

      await expectNoRendererErrors(app)
    } finally {
      if (launched) await closeElectron(launched.app)
      fs.rmSync(userDataDir, { recursive: true, force: true })
    }
  })

  test('UX-71-04: Preferences removes immediate noise, shows pills for restart/reopen, normalizes range typography, and drops dead preferHeadingStyle', async() => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ux71-04-e2e-'))
    let launched: Awaited<ReturnType<typeof launchWithMarkdown>> | null = null
    try {
      launched = await launchWithMarkdown('# Preferences Polish\n', {
        userDataDir,
        suppressErrorDialog: true
      })
      const { app, page } = launched
      await waitForMenuReady(app)

      const settingsPage = await openSettingsCategory(app, page, /通用|General/)
      const generalText = await settingsPage.locator('.pref-container').innerText()
      expect(generalText).not.toMatch(/立即生效|Applies immediately/i)
      await expect(settingsPage.locator('.pref-status-pill.is-app-restart').first()).toBeVisible()

      await settingsPage.locator('.pref-sidebar .item').filter({ hasText: /编辑器|Editor/ }).click()
      await expect(settingsPage.locator('.pref-editor')).toBeVisible({ timeout: 5000 })
      const editorText = await settingsPage.locator('.pref-container').innerText()
      expect(editorText).not.toMatch(/立即生效|Applies immediately/i)
      const rangeValue = settingsPage.locator('.pref-range-item .value').first()
      await expect(rangeValue).toBeVisible({ timeout: 5000 })
      const rangeValueFontStyle = await rangeValue.evaluate((el) => getComputedStyle(el).fontStyle)
      expect(rangeValueFontStyle).toBe('normal')

      const switchStyle = await settingsPage
        .locator('.pref-switch-item .el-switch__core')
        .first()
        .evaluate((el) => {
          const s = getComputedStyle(el)
          return { width: s.width, height: s.height }
        })
      expect(switchStyle.width).toBe('36px')
      expect(switchStyle.height).toBe('20px')

      const readOffSwitchColors = async(appearance: 'light' | 'dark' | 'paper') => {
        await setUserPreferences(settingsPage, { theme: appearance })
        await expect
          .poll(() =>
            settingsPage.evaluate(() => document.documentElement.getAttribute('data-inkiva-appearance'))
          )
          .toBe(appearance)
        const offCore = settingsPage.locator('.pref-switch-item .el-switch:not(.is-checked) .el-switch__core').first()
        const offKnob = settingsPage.locator('.pref-switch-item .el-switch:not(.is-checked) .el-switch__action').first()
        await expect(offCore).toBeVisible({ timeout: 5000 })
        return {
          track: offCore,
          knob: offKnob
        }
      }

      const lightSwitch = await readOffSwitchColors('light')
      await expect
        .poll(() => lightSwitch.track.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe('rgb(196, 204, 212)')
      await expect
        .poll(() => lightSwitch.knob.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe('rgb(255, 255, 255)')

      const darkSwitch = await readOffSwitchColors('dark')
      await expect
        .poll(() => darkSwitch.track.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe('rgb(69, 76, 86)')
      await expect
        .poll(() => darkSwitch.knob.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe('rgb(232, 235, 240)')

      const paperSwitch = await readOffSwitchColors('paper')
      await expect
        .poll(() => paperSwitch.track.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe('rgb(194, 198, 193)')
      await expect
        .poll(() => paperSwitch.knob.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe('rgb(255, 255, 255)')

      await setUserPreferences(settingsPage, { theme: 'light' })

      await settingsPage.locator('.pref-sidebar .item').filter({ hasText: /Markdown/ }).click()
      await expect(settingsPage.locator('.pref-markdown')).toBeVisible({ timeout: 5000 })
      const mdText = await settingsPage.locator('.pref-markdown').innerText()
      expect(mdText).not.toMatch(/立即生效|Applies immediately/i)
      expect(mdText).not.toMatch(/首选标题样式|Preferred heading style|杂项|Misc/i)

      await expectNoRendererErrors(app)
    } finally {
      if (launched) await closeElectron(launched.app)
      fs.rmSync(userDataDir, { recursive: true, force: true })
    }
  })

  test('UX-71-02: Overlay sidebar stays above tabs and closes on backdrop or Esc; >=220px 3-tab sidebar keeps icon + text visible at 768px', async() => {
    let launched: Awaited<ReturnType<typeof launchWithMarkdown>> | null = null
    try {
      launched = await launchWithMarkdown('# Sidebar Narrow Window\n\nBody text.\n', {
        suppressErrorDialog: true
      })
      const { app, page } = launched
      await waitForMenuReady(app)
      await showSidebarPanel(app, page, 'files')

      // 1) At 768px (sidebar clamped to 240px >= 220px), 3-tab sidebar keeps labels visible.
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        if (!win) throw new Error('No editor BrowserWindow found')
        win.setSize(768, 800)
      })
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(768)
      await expect(page.locator('.side-bar')).not.toHaveClass(/side-bar--compact-nav/)

      const labelDisplay = await page
        .locator('.side-bar .sidebar-nav-button > span')
        .first()
        .evaluate((el) => getComputedStyle(el).display)
      expect(labelDisplay).not.toBe('none')

      // 2) Overlay mode at 550px stays above document tabs and closes via backdrop click and Escape.
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        if (!win) throw new Error('No editor BrowserWindow found')
        win.setSize(550, 800)
      })
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(550)
      await expect(page.locator('.side-bar')).toHaveClass(/side-bar--overlay/)
      await expect(page.getByTestId('sidebar-overlay-backdrop')).toBeVisible()

      const zIndices = await page.evaluate(() => {
        const sb = document.querySelector('.side-bar--overlay')
        const bd = document.querySelector('.sidebar-overlay-backdrop')
        const tabs = document.querySelector('.tabs-container')
        return {
          sidebar: sb ? Number(getComputedStyle(sb).zIndex) : 0,
          backdrop: bd ? Number(getComputedStyle(bd).zIndex) : 0,
          tabs: tabs ? Number(getComputedStyle(tabs).zIndex) : 0
        }
      })
      expect(zIndices.sidebar).toBeGreaterThan(zIndices.backdrop)
      expect(zIndices.backdrop).toBeGreaterThan(zIndices.tabs)

      await page.getByTestId('sidebar-overlay-backdrop').click({ position: { x: 400, y: 200 } })
      await expect(page.locator('.side-bar')).toBeHidden()

      await showSidebarPanel(app, page, 'files')
      await expect(page.locator('.side-bar')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('.side-bar')).toBeHidden()

      await expectNoRendererErrors(app)
    } finally {
      if (launched) await closeElectron(launched.app)
    }
  })
})
