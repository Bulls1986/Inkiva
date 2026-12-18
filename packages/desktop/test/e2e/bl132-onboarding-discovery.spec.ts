import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import {
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  waitForMenuReady
} from './helpers'

const setWindowSize = async(
  app: ElectronApplication,
  width: number,
  height = 800
): Promise<void> => {
  await app.evaluate(
    ({ BrowserWindow }, [windowWidth, windowHeight]) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) throw new Error('No BrowserWindow found')
      win.setSize(windowWidth, windowHeight)
    },
    [width, height] as const
  )

  await expect.poll(() => app.windows()[0]?.evaluate(() => window.innerWidth)).toBe(width)
}

test.describe('BL-132 Progressive Feature Discovery & Onboarding UI', () => {
  test('AC-BL132-01: welcome scenario starters & 5-stage in-memory sandbox write 0 bytes to disk', async() => {
    const emptyDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl132-sandbox-'))
    const launched = await launchElectron([emptyDirectory])

    try {
      await waitForMenuReady(launched.app)
      const { page } = launched

      await expect(page.locator('[data-testid="welcome-surface"]')).toBeVisible()
      await expect(page.locator('[data-testid="welcome-scenario-card"]')).toHaveCount(4)

      // Toggle scenario starter collapse
      await page.locator('[data-testid="welcome-scenario-toggle"]').click()
      await expect(page.locator('[data-testid="welcome-scenario-card"]')).toHaveCount(0)
      await page.locator('[data-testid="welcome-scenario-toggle"]').click()
      await expect(page.locator('[data-testid="welcome-scenario-card"]')).toHaveCount(4)

      // Enter 60s pure-memory sandbox
      await page.locator('[data-testid="welcome-sandbox-cta"]').click()
      const stickyBar = page.locator('[data-testid="sandbox-sticky-bar"]')
      await expect(stickyBar).toBeVisible()
      const barBox = await stickyBar.boundingBox()
      expect(barBox?.height).toBe(32)
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('0/5')

      // Complete Stage 1..5 in memory
      await page.locator('[data-testid="sandbox-stage1-accept"]').click()
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('1/5')

      await page.locator('[data-testid="sandbox-rail-stage-2"]').click()
      await page.locator('[data-testid="sandbox-stage2-input"]').fill('240')
      await expect(page.locator('[data-testid="sandbox-stage2-sum"]')).toHaveText('420')
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('2/5')

      await page.locator('[data-testid="sandbox-rail-stage-3"]').click()
      await page.locator('[data-testid="sandbox-stage3-move-card"]').click()
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('3/5')

      await page.locator('[data-testid="sandbox-rail-stage-4"]').click()
      await page.locator('[data-testid="sandbox-stage4-reorder"]').click()
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('4/5')

      await page.locator('[data-testid="sandbox-rail-stage-5"]').click()
      await page.locator('[data-testid="sandbox-stage5-redact"]').click()
      await expect(page.locator('[data-testid="sandbox-stage5-preview"]')).toContainText('REDACTED')
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('5/5')
      await expect(page.locator('[data-testid="sandbox-complete-capsule"]')).toBeVisible()

      // Reset & exit sandbox; verify 0 files created on disk
      await page.locator('[data-testid="sandbox-reset-btn"]').click()
      await expect(page.locator('[data-testid="sandbox-progress-badge"]')).toContainText('0/5')
      await page.locator('[data-testid="sandbox-exit-btn"]').click()
      await expect(stickyBar).toHaveCount(0)
      await expect(page.locator('[data-testid="welcome-surface"]')).toBeVisible()
      expect(fs.readdirSync(emptyDirectory)).toEqual([])
    } finally {
      await launched.app.close()
      fs.rmSync(emptyDirectory, { recursive: true, force: true })
    }
  })

  test('AC-BL132-02..05: contextual limiter, bilingual intent palette, cheatsheet, What\'s New & 32px slot mutex', async() => {
    const launched = await launchWithMarkdown(
      '# BL-132 E2E Doc\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n'
    )

    try {
      const { app, page } = launched
      await waitForMenuReady(app)

      // Initial load of a document that already contains a 4-line table must not fire contextual hint
      await page.waitForTimeout(1100)
      await expect(page.locator('[data-testid="contextual-hint-capsule"]')).toHaveCount(0)

      // AC-BL132-03: Bilingual natural-intent Top-3 hits in Command Palette + non-matching 0-intent query safety
      await sendIpcToRenderer(app, 'mt::show-command-palette')
      const searchInput = page.locator('input.search').first()
      await expect(searchInput).toBeVisible()
      await expect(page.locator('[data-testid="command-palette-engine-filter"]')).toBeVisible()

      await searchInput.fill('format.strong')
      await expect(page.locator('#command-palette-option-format-strong')).toBeVisible({ timeout: 5000 })

      const intentPairs: ReadonlyArray<[string, RegExp]> = [
        ['打码', /lightbox|打码|马赛克/i],
        ['AI 改了啥', /review|审阅|语义/i],
        ['转看板', /kanban|看板/i],
        ['公式', /formula|公式/i],
        ['迁入 Obsidian', /migration|迁入|obsidian/i],
        ['redact', /lightbox|redact|打码/i],
        ['semantic diff', /semantic|语义/i],
        ['kanban', /kanban|看板/i],
        ['formula', /formula|公式/i],
        ['tts', /tts|朗读/i]
      ]
      for (const [query, expected] of intentPairs) {
        await searchInput.fill(query)
        await expect.poll(async() => {
          return await page.locator('[data-testid="command-palette-option"]').evaluateAll((els) =>
            els.slice(0, 3).map((el) => el.textContent ?? '').join(' | ')
          )
        }, { timeout: 5000 }).toMatch(expected)
      }
      await expect(page.locator('[data-testid="command-palette-engine-badge"]').first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(searchInput).toBeHidden()

      // AC-BL132-04a: Shortcut cheatsheet 5 columns, narrow viewport fit & Esc instant dismiss
      await setWindowSize(app, 550, 720)
      await sendIpcToRenderer(app, 'mt::open-shortcut-cheatsheet')
      const cheatsheet = page.locator('[data-testid="shortcut-cheatsheet-modal"]')
      await expect(cheatsheet).toBeVisible()
      for (const engine of [1, 2, 3, 4, 5]) {
        await expect(page.locator(`[data-testid="cheatsheet-col-e${engine}"]`)).toBeVisible()
      }
      const cardBox = await cheatsheet.locator('.om-card').boundingBox()
      expect(cardBox).not.toBeNull()
      expect((cardBox?.width ?? 9999)).toBeLessThanOrEqual(550)
      await page.keyboard.press('Escape')
      await expect(cheatsheet).toHaveCount(0)
      await setWindowSize(app, 1200, 800)

      // AC-BL132-04b: Upgrade What's New never blocks open document; gentle capsule only
      await sendIpcToRenderer(app, 'mt::user-preference', { whatsNewLastSeenVersion: '0.13.0' })
      await expect(page.locator('[data-testid="whats-new-modal"]')).toHaveCount(0)
      const capsule = page.locator('[data-testid="statusbar-whats-new-capsule"]')
      await expect(capsule).toBeVisible()
      await capsule.click()
      await expect(page.locator('[data-testid="whats-new-modal"]')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-testid="whats-new-modal"]')).toHaveCount(0)
      await expect(capsule).toHaveCount(0)

      // AC-BL132-02: Contextual hint limiter (cooldown >= 3 min, <= 2/session, dismiss & reset)
      const limiterChecks = await page.evaluate(async() => {
        const root = document.querySelector('#app') as
          | (Element & { __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } } })
          | null
        const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
          | { _s?: Map<string, Record<string, (...args: unknown[]) => unknown>> }
          | undefined
        const store = pinia?._s?.get('onboardingDiscovery')
        if (!store) return null
        const t0 = 1_700_000_000_000
        const first = store.triggerHint('hint-ai-hot-reload', t0)
        const tooSoon = store.triggerHint('hint-table-formula', t0 + 30_000)
        const second = store.triggerHint('hint-table-formula', t0 + 185_000)
        const overCap = store.triggerHint('hint-workspace-views', t0 + 400_000)
        await store.dismissActiveHint()
        await store.setContextualHintsEnabled(false)
        const blockedWhenDisabled = store.triggerHint('hint-image-redact-ocr', t0 + 900_000)
        await store.resetAllOnboardingGuides()
        const allowedAfterReset = store.triggerHint('hint-image-redact-ocr', t0 + 1_200_000)
        return { first, tooSoon, second, overCap, blockedWhenDisabled, allowedAfterReset }
      })
      expect(limiterChecks).toEqual({
        first: true,
        tooSoon: false,
        second: true,
        overCap: false,
        blockedWhenDisabled: false,
        allowedAfterReset: true
      })
      await expect(page.locator('[data-testid="contextual-hint-capsule"]')).toBeVisible()
      await page.locator('[data-testid="contextual-hint-dismiss"]').click()
      await expect(page.locator('[data-testid="contextual-hint-capsule"]')).toHaveCount(0)

      // AC-BL132-05: 32px top sticky bar mutual exclusion (InlineReviewBar vs SandboxStickyBar)
      await page.evaluate(() => {
        const root = document.querySelector('#app') as
          | (Element & { __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } } })
          | null
        const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
          | { _s?: Map<string, Record<string, (...args: unknown[]) => unknown>> }
          | undefined
        pinia?._s?.get('inlineReview')?.openReviewBar({ currentMarkdown: '# Draft' })
      })
      await expect(page.locator('[data-testid="inline-review-bar"]')).toBeVisible()

      await sendIpcToRenderer(app, 'mt::open-onboarding-sandbox')
      await expect(page.locator('[data-testid="sandbox-sticky-bar"]')).toBeVisible()
      await expect(page.locator('[data-testid="inline-review-bar"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="view-morph-sticky-bar"]')).toHaveCount(0)

      await page.locator('[data-testid="sandbox-exit-btn"]').click()
      await expect(page.locator('[data-testid="sandbox-sticky-bar"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="inline-review-bar"]')).toBeVisible()
      await expect(page.locator('.editor-component')).toBeVisible()
    } finally {
      await launched.app.close()
    }
  })

  test('BL-132c: rapid in-tab edits within 900ms after crossing threshold do not swallow contextual hint', async() => {
    const launched = await launchWithMarkdown('# Rapid Edit Doc\n\nHello\n')

    try {
      const { app, page } = launched
      await waitForMenuReady(app)

      await expect(page.locator('[data-testid="contextual-hint-capsule"]')).toHaveCount(0)
      await page.locator('.editor-component .mu-content').first().click()
      await page.keyboard.press('Enter')
      await page.keyboard.type('See [[Wiki Note]]')
      await page.waitForTimeout(200)
      await page.keyboard.type(' continued')
      await expect(page.locator('[data-testid="contextual-hint-capsule"]')).toBeVisible({ timeout: 3000 })
    } finally {
      await launched.app.close()
    }
  })
})
