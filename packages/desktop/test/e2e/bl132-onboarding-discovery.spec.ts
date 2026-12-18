import { expect, test } from '@playwright/test'
import {
  launchWithMarkdown,
  waitForMenuReady
} from './helpers'

test.describe('BL-132 Batch 2 Subtraction: unmounted onboarding overlays & shortcut -> keybindings preferences', () => {
  test('never mounts ContextualHintCapsule, WhatsNewModal, SandboxStickyBar, or ShortcutCheatsheetModal, and routes CmdOrCtrl+Shift+/ to Settings > keybindings', async() => {
    const launched = await launchWithMarkdown(
      '# BL-132 Batch 2 Doc\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n'
    )

    try {
      const { app, page } = launched
      await waitForMenuReady(app)

      await page.waitForTimeout(1100)
      await expect(page.locator('[data-testid="contextual-hint-capsule"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="statusbar-whats-new-capsule"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="whats-new-modal"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="sandbox-sticky-bar"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="relation-vein-bar"]')).toHaveCount(0)

      // Pressing CmdOrCtrl+Shift+/ opens the Preferences window directly on keybindings (no ShortcutCheatsheetModal)
      const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
      await page.keyboard.press(`${modifier}+Shift+/`)
      await expect(page.locator('[data-testid="shortcut-cheatsheet-modal"]')).toHaveCount(0)

      await expect
        .poll(() => app.windows().some((w) => w.url().includes('#/preference')), {
          timeout: 10000
        })
        .toBe(true)
      const settingsPage = app.windows().find((w) => w.url().includes('#/preference'))
      expect(settingsPage).toBeDefined()
      await expect
        .poll(() => settingsPage!.url(), { timeout: 10000 })
        .toContain('/preference/keybindings')
    } finally {
      await launched.app.close()
    }
  })
})
