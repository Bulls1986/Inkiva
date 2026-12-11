import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import fs from 'fs'
import { getMarkdownContent, launchWithMarkdown, setUserPreferences, waitForMenuReady } from './helpers'

// #1861 — rewriting the open file on disk with byte-identical content (e.g. a
// git checkout that left it unchanged) fires a watcher 'change', but must NOT
// mark the tab unsaved or show the "file changed on disk" banner. A genuinely
// different on-disk content must still warn (when autoReloadOnExternalChange is
// off) or silently reload (when autoReloadOnExternalChange is on, BL-029).
//
// This drives the REAL watcher: it writes the actual file and lets the
// main-process chokidar watcher -> loadMarkdownFile -> renderer handler run,
// rather than hand-crafting the IPC payload (which would tautologically match).

const isDirty = (page: Page) =>
  page.evaluate(() => !!document.querySelector('.editor-tabs li.unsaved'))

// macOS uses polling + awaitWriteFinish (stabilityThreshold 1000ms), so a disk
// write surfaces ~1–2s later.
const WATCH_SETTLE = 2500

test.describe('Issue #1861 — content-identical file change', () => {
  test('an identical on-disk rewrite stays clean; a real change warns when autoReloadOnExternalChange is off', async() => {
    const { app, page, filePath } = await launchWithMarkdown('hello\nworld\n')
    await waitForMenuReady(app)
    // Disable automatic external reload to exercise the prompt-only warning path.
    await setUserPreferences(page, { autoSave: false, autoReloadOnExternalChange: false })
    await expect
      .poll(() =>
        app.evaluate(({ Menu }) =>
          !!Menu.getApplicationMenu()?.getMenuItemById('autoSaveMenuItem')?.checked
        )
      )
      .toBe(false)
    await page.waitForTimeout(500)
    expect(await isDirty(page)).toBe(false)
    await expect(page.locator('.editor-notifications')).toHaveCount(0)

    // Identical bytes — the watcher fires, but the tab must stay clean and silent.
    fs.writeFileSync(filePath, 'hello\nworld\n', 'utf-8')
    await page.waitForTimeout(WATCH_SETTLE)
    expect(await isDirty(page)).toBe(false)
    await expect(page.locator('.editor-notifications')).toHaveCount(0)

    // A genuine content change shows the disk-change banner while keeping the clean tab clean.
    fs.writeFileSync(filePath, 'hello\nworld\nchanged\n', 'utf-8')
    await expect(page.locator('.editor-notifications')).toBeVisible({ timeout: 8000 })
    expect(await isDirty(page)).toBe(false)

    await app.close()
  })

  test('an identical on-disk rewrite stays clean; a real change silently reloads by default', async() => {
    const { app, page, filePath } = await launchWithMarkdown('hello\nworld\n')
    await waitForMenuReady(app)
    await page.waitForTimeout(500)
    expect(await isDirty(page)).toBe(false)

    // Identical bytes — no notification and no dirty state.
    fs.writeFileSync(filePath, 'hello\nworld\n', 'utf-8')
    await page.waitForTimeout(WATCH_SETTLE)
    expect(await isDirty(page)).toBe(false)
    await expect(page.locator('.editor-notifications')).toHaveCount(0)

    // A genuine content change silently hot-reloads without marking the tab unsaved.
    fs.writeFileSync(filePath, 'hello\nworld\nchanged\n', 'utf-8')
    await expect
      .poll(() => getMarkdownContent(page, app), { timeout: 8000 })
      .toContain('changed')
    await expect(page.locator('.editor-notifications')).toHaveCount(0)
    expect(await isDirty(page)).toBe(false)

    await app.close()
  })
})
