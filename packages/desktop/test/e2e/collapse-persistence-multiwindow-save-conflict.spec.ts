import { expect, test, type TestInfo } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  launchElectron,
  setUserPreferences,
  typeIntoEditor,
  waitForEditor
} from './helpers'

/**
 * PR #656 multi-window save conflict E2E spec (real Electron second window).
 *
 * Scope covered here (production IPC + real disk + real two-window flow):
 * - Window A and Window B both load the same original revision before A saves.
 * - Window A saves with receipt (.unsaved cleared) and exact disk byte match.
 * - Window B attempts to save a stale draft -> conflict modal (no Retry button,
 *   zero internal engineering jargon, default focus on "Save As Copy…").
 * - "Later (Keep Unsaved)" keeps B's edits, unsaved indicator, and paused
 *   auto-save banner; waiting past one configured autoSaveDelay writes nothing.
 * - Closing Window B triggers SaveConflictCloseGuardModal (default focus on
 *   "Save As Copy…", cancel keeps Window B open and preserves edits/dirty).
 * - Separate recovery scenarios:
 *     1) Reload via Compare with Disk + secondary discard confirmation -> save succeeds.
 *     2) Close & reopen Electron on the same file -> loads A's bytes -> save succeeds.
 *
 * Explicitly NOT covered by headless Linux CI (Xvfb) in this spec:
 * - Native OS "Save As" dialog UI (dialog.showSaveDialog) incl. encrypted copy save/cancel.
 * - Native OS file manager reveal (shell.showItemInFolder).
 * - Cross-process OS clipboard writes.
 * - Real Electron rendering/focus for AssetsRenameRecoveryModal and
 *   AssetsRenameConcurrentToast (covered by unit specs; separate manual/E2E check needed).
 */
test.describe('multiwindow save conflict protection (PR #656)', () => {
  test.describe.configure({ timeout: 240_000 })

  const ORIGINAL_CONTENT = '# Shared Spec\n\nOriginal baseline paragraph.\n'
  const AUTOSAVE_DELAY_MS = 1200
  const SAVE_SHORTCUT = process.platform === 'darwin' ? 'Meta+S' : 'Control+S'
  const RAW_JARGON_RE =
    /\b(ECONFLICT|EBUSY|EACCES|EPERM|EROFS|ENOSPC|CONFLICT_OTHER_WINDOW|CONFLICT_EXTERNAL|revision)\b/i

  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-mw-conflict-'))
    const file = path.join(dir, 'shared.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, ORIGINAL_CONTENT, 'utf8')
    return { dir, file, userDataDir }
  }

  const readEditorText = async(page: Page): Promise<string> =>
    page.locator('.editor-component').first().innerText()

  const openSecondWindowOnFile = async(
    app: ElectronApplication,
    firstPage: Page,
    file: string
  ): Promise<Page> => {
    const nextWindow = app.waitForEvent('window')
    await firstPage.evaluate(() => window.electron.ipcRenderer.send('app-create-editor-window'))
    const secondPage = await nextWindow
    await secondPage.waitForLoadState('domcontentloaded')
    await waitForEditor(secondPage)
    await secondPage.evaluate(
      (target) => window.electron.ipcRenderer.send('mt::open-file', target),
      file
    )
    await expect
      .poll(async() => (await readEditorText(secondPage)).includes('Original baseline paragraph.'), {
        timeout: 30_000
      })
      .toBe(true)
    return secondPage
  }

  const setWindowSizeByPage = async(
    app: ElectronApplication,
    page: Page,
    width: number,
    height: number
  ): Promise<void> => {
    const windowId = await page.evaluate(() => window.inkiva?.env?.windowId)
    expect(typeof windowId, 'windowId must be exposed for targeted resize').toBe('number')
    await app.evaluate(
      ({ BrowserWindow }, { id, w, h }) => {
        const target = BrowserWindow.fromId(id)
        if (target && !target.isDestroyed()) {
          target.setSize(w, h)
        }
      },
      { id: windowId as number, w: width, h: height }
    )
  }

  const captureSharedScreenshot = async(
    page: Page,
    testInfo: TestInfo,
    filename: string
  ): Promise<void> => {
    const outPath = testInfo.outputPath(filename)
    await page.screenshot({ path: outPath })
    await testInfo.attach(filename, { path: outPath, contentType: 'image/png' })
  }

  const assertNoInternalJargon = (text: string, label: string): void => {
    expect(text, `${label} must not leak internal error codes`).not.toMatch(RAW_JARGON_RE)
    expect(text, `${label} must not leak revision jargon`).not.toContain('修订号')
  }

  const tabItemUnsaved = (page: Page) => page.locator('.tabs-container > li.unsaved')
  const conflictModal = (page: Page) => page.getByTestId('save-conflict-modal')
  const conflictOuterModal = (page: Page) => page.getByTestId('save-failure-recovery-modal')
  const autosaveBanner = (page: Page) => page.getByTestId('autosave-failure-banner')
  const closeGuardModal = (page: Page) => page.getByTestId('close-guard-modal')

  test('blocks stale overwrite across windows, pauses auto-save, guards close, and saves cleanly after reload', async() => {
    const testInfo = test.info()
    const { dir, file, userDataDir } = setup()
    const launched = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    const { app, page: pageA } = launched
    try {
      await waitForEditor(pageA)
      await setUserPreferences(pageA, {
        autoSave: true,
        autoSaveDelay: AUTOSAVE_DELAY_MS,
        language: 'zh-CN',
        theme: 'light'
      })
      await expect
        .poll(async() => (await readEditorText(pageA)).includes('Original baseline paragraph.'), {
          timeout: 20_000
        })
        .toBe(true)

      // Open Window B on the exact same original baseline BEFORE Window A saves.
      const pageB = await openSecondWindowOnFile(app, pageA, file)
      await setUserPreferences(pageB, {
        autoSave: true,
        autoSaveDelay: AUTOSAVE_DELAY_MS,
        language: 'zh-CN',
        theme: 'light'
      })

      // Window A edits and saves -> wait for receipt (.unsaved cleared) and verify disk bytes.
      await typeIntoEditor(pageA, ' WIN_A_SAVED')
      await expect(tabItemUnsaved(pageA)).toHaveCount(1, { timeout: 10_000 })
      await pageA.keyboard.press(SAVE_SHORTCUT)
      await expect(tabItemUnsaved(pageA)).toHaveCount(0, { timeout: 15_000 })
      const diskAfterA = fs.readFileSync(file, 'utf8')
      expect(diskAfterA).toContain('WIN_A_SAVED')

      // Window B edits its stale draft and attempts a manual save -> must conflict.
      await typeIntoEditor(pageB, ' WIN_B_STALE_DRAFT')
      await expect(tabItemUnsaved(pageB)).toHaveCount(1, { timeout: 10_000 })
      await pageB.keyboard.press(SAVE_SHORTCUT)

      await expect(conflictModal(pageB)).toBeVisible({ timeout: 15_000 })
      await expect(conflictOuterModal(pageB).getByTestId('save-failure-retry-btn')).toHaveCount(0)
      await expect(conflictOuterModal(pageB).getByTestId('save-failure-save-as-btn')).toBeFocused({
        timeout: 5_000
      })
      assertNoInternalJargon(
        await conflictOuterModal(pageB).innerText(),
        'save-conflict-modal'
      )
      expect(fs.readFileSync(file, 'utf8')).toBe(diskAfterA)

      // Shared Screenshot 1: B conflict modal (Light, wide, default focus on Save As Copy).
      await captureSharedScreenshot(pageB, testInfo, 'b-conflict-modal-light.png')

      // Shared Screenshot 2: B conflict modal (Dark, wide).
      await setUserPreferences(pageB, { theme: 'dark' })
      await expect
        .poll(() => pageB.evaluate(() => document.body.classList.contains('dark')), {
          timeout: 5_000
        })
        .toBe(true)
      await captureSharedScreenshot(pageB, testInfo, 'b-conflict-modal-dark.png')
      await setUserPreferences(pageB, { theme: 'light' })
      await expect
        .poll(() => pageB.evaluate(() => document.body.classList.contains('dark')), {
          timeout: 5_000
        })
        .toBe(false)

      // Click "Later (Keep Unsaved)" -> banner visible, edits & dirty preserved.
      await conflictOuterModal(pageB).getByTestId('save-failure-cancel-btn').click()
      await expect(conflictModal(pageB)).toBeHidden({ timeout: 5_000 })
      await expect(autosaveBanner(pageB)).toBeVisible({ timeout: 5_000 })
      await expect(autosaveBanner(pageB)).toHaveClass(/is-conflict/)
      await expect(autosaveBanner(pageB).getByTestId('autosave-banner-retry-btn')).toHaveCount(0)
      assertNoInternalJargon(
        await autosaveBanner(pageB).innerText(),
        'autosave-failure-banner'
      )
      await expect(tabItemUnsaved(pageB)).toHaveCount(1)
      expect(await readEditorText(pageB)).toContain('WIN_B_STALE_DRAFT')

      // Shared Screenshot 3: Paused auto-save banner (Light, wide).
      await captureSharedScreenshot(pageB, testInfo, 'b-autosave-paused-banner-light.png')

      // Wait past one full configured auto-save cycle -> zero silent overwrite, no modal reopen.
      await pageB.waitForTimeout(AUTOSAVE_DELAY_MS + 1_000)
      expect(fs.readFileSync(file, 'utf8')).toBe(diskAfterA)
      await expect(conflictModal(pageB)).toBeHidden()
      await expect(autosaveBanner(pageB)).toBeVisible()
      await expect(tabItemUnsaved(pageB)).toHaveCount(1)
      expect(await readEditorText(pageB)).toContain('WIN_B_STALE_DRAFT')

      // Trigger window close on B -> SaveConflictCloseGuardModal blocks silent close.
      await pageB.evaluate(() => {
        window.electron.ipcRenderer.send('mt::win::close')
      })
      await expect(closeGuardModal(pageB)).toBeVisible({ timeout: 10_000 })
      await expect(closeGuardModal(pageB).getByTestId('close-guard-cancel-btn')).toBeVisible()
      await expect(closeGuardModal(pageB).getByTestId('close-guard-compare-btn')).toBeVisible()
      await expect(closeGuardModal(pageB).getByTestId('close-guard-save-copy-btn')).toBeFocused({
        timeout: 5_000
      })
      assertNoInternalJargon(
        await closeGuardModal(pageB).innerText(),
        'close-guard-modal'
      )

      // Shared Screenshot 4: Close guard modal (Dark, wide).
      await setUserPreferences(pageB, { theme: 'dark' })
      await expect
        .poll(() => pageB.evaluate(() => document.body.classList.contains('dark')), {
          timeout: 5_000
        })
        .toBe(true)
      await captureSharedScreenshot(pageB, testInfo, 'b-close-guard-modal-dark.png')

      // Shared Screenshot 5: 550px narrow viewport (Light: paused banner + close guard modal).
      await setUserPreferences(pageB, { theme: 'light' })
      await expect
        .poll(() => pageB.evaluate(() => document.body.classList.contains('dark')), {
          timeout: 5_000
        })
        .toBe(false)
      await setWindowSizeByPage(app, pageB, 550, 720)
      await pageB.waitForTimeout(250)
      await captureSharedScreenshot(pageB, testInfo, 'b-narrow-550-banner-and-close-guard.png')
      await setWindowSizeByPage(app, pageB, 1280, 720)

      // Cancel close guard -> Window B stays open, edits & dirty remain, disk unchanged.
      await closeGuardModal(pageB).getByTestId('close-guard-cancel-btn').click()
      await expect(closeGuardModal(pageB)).toBeHidden({ timeout: 5_000 })
      expect(pageB.isClosed()).toBe(false)
      await expect(tabItemUnsaved(pageB)).toHaveCount(1)
      expect(await readEditorText(pageB)).toContain('WIN_B_STALE_DRAFT')
      expect(fs.readFileSync(file, 'utf8')).toBe(diskAfterA)

      // Scenario 1 (Reload via Compare with Disk + secondary discard confirmation).
      await autosaveBanner(pageB).getByTestId('autosave-banner-compare-btn').click()
      const diffDialog = pageB.getByTestId('history-diff-dialog')
      await expect(diffDialog).toBeVisible({ timeout: 10_000 })
      // Optional Screenshot 6: disk diff dialog before confirming discard.
      await captureSharedScreenshot(pageB, testInfo, 'b-diff-dialog-light.png')

      await diffDialog.getByTestId('history-diff-adopt-disk').click()
      const discardConfirm = pageB.getByTestId('discard-confirm-modal')
      await expect(discardConfirm).toBeVisible({ timeout: 5_000 })
      await expect(discardConfirm.getByTestId('discard-confirm-back-btn')).toBeFocused({
        timeout: 5_000
      })
      await discardConfirm.getByTestId('discard-confirm-proceed-btn').click()

      // After reload: B shows A's content, dirty cleared, conflict banner dismissed.
      await expect
        .poll(async() => (await readEditorText(pageB)).includes('WIN_A_SAVED'), {
          timeout: 15_000
        })
        .toBe(true)
      await expect(tabItemUnsaved(pageB)).toHaveCount(0, { timeout: 10_000 })
      await expect(autosaveBanner(pageB)).toBeHidden({ timeout: 10_000 })

      // B edits again and saves -> receipt clears dirty and disk bytes contain B's new text.
      await typeIntoEditor(pageB, ' WIN_B_AFTER_RELOAD')
      await expect(tabItemUnsaved(pageB)).toHaveCount(1, { timeout: 10_000 })
      await pageB.keyboard.press(SAVE_SHORTCUT)
      await expect(tabItemUnsaved(pageB)).toHaveCount(0, { timeout: 15_000 })
      const diskAfterReloadSave = fs.readFileSync(file, 'utf8')
      expect(diskAfterReloadSave).toContain('WIN_B_AFTER_RELOAD')
    } finally {
      await app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('loads latest disk version after close and relaunch following a conflict and saves cleanly', async() => {
    const { dir, file, userDataDir } = setup()
    const first = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    let diskAfterA: string
    try {
      await waitForEditor(first.page)
      await setUserPreferences(first.page, {
        autoSave: true,
        autoSaveDelay: AUTOSAVE_DELAY_MS,
        language: 'zh-CN',
        theme: 'light'
      })
      const pageB = await openSecondWindowOnFile(first.app, first.page, file)

      await typeIntoEditor(first.page, ' WIN_A_REOPEN_BASE')
      await expect(tabItemUnsaved(first.page)).toHaveCount(1, { timeout: 10_000 })
      await first.page.keyboard.press(SAVE_SHORTCUT)
      await expect(tabItemUnsaved(first.page)).toHaveCount(0, { timeout: 15_000 })
      diskAfterA = fs.readFileSync(file, 'utf8')
      expect(diskAfterA).toContain('WIN_A_REOPEN_BASE')

      await typeIntoEditor(pageB, ' WIN_B_CONFLICT_BEFORE_REOPEN')
      await expect(tabItemUnsaved(pageB)).toHaveCount(1, { timeout: 10_000 })
      await pageB.keyboard.press(SAVE_SHORTCUT)
      await expect(conflictModal(pageB)).toBeVisible({ timeout: 15_000 })
      expect(fs.readFileSync(file, 'utf8')).toBe(diskAfterA)
    } finally {
      await first.app.close()
    }

    // Reopen Electron on the same file -> must load A's bytes cleanly without conflict.
    const reopened = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    try {
      await waitForEditor(reopened.page)
      await expect
        .poll(async() => (await readEditorText(reopened.page)).includes('WIN_A_REOPEN_BASE'), {
          timeout: 20_000
        })
        .toBe(true)
      await expect(tabItemUnsaved(reopened.page)).toHaveCount(0, { timeout: 5_000 })
      await expect(autosaveBanner(reopened.page)).toBeHidden({ timeout: 5_000 })
      expect(fs.readFileSync(file, 'utf8')).toBe(diskAfterA)

      await typeIntoEditor(reopened.page, ' WIN_B_AFTER_REOPEN')
      await expect(tabItemUnsaved(reopened.page)).toHaveCount(1, { timeout: 10_000 })
      await reopened.page.keyboard.press(SAVE_SHORTCUT)
      await expect(tabItemUnsaved(reopened.page)).toHaveCount(0, { timeout: 15_000 })
      expect(fs.readFileSync(file, 'utf8')).toContain('WIN_B_AFTER_REOPEN')
    } finally {
      await reopened.app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
