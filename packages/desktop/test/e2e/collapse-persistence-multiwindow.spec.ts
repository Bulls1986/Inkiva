import { expect, test } from '@playwright/test'
import type { Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, sendIpcToRenderer, waitForEditor } from './helpers'

// Merged from collapse-persistence.spec.ts
test.describe('collapse: persistence across restart (F5/F6)', () => {
  // F5/F6 acceptance: collapse state is restored across a real application quit and
  // relaunch of the same file, and only then. Every case here drives the production
  // IPC + main-process store; nothing is stubbed.

  const DOCUMENT = [
    '# Product guide',
    '',
    '## Installation',
    '',
    'Install the app.',
    '',
    '### Windows',
    '',
    'Windows notes.',
    '',
    '## Configuration',
    '',
    'Configuration notes.',
    ''
  ].join('\n')

  const heading = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h1, .mu-container > h2, .mu-container > h3, .editor-component[data-inkiva-kernel="inkivaya"] > h1, .editor-component[data-inkiva-kernel="inkivaya"] > h2, .editor-component[data-inkiva-kernel="inkivaya"] > h3'
    )
      .filter({ hasText: text })
      .first()

  const toggle = (page: Page, text: string) =>
    heading(page, text).getByTestId('heading-collapse-toggle')

  const isCollapsed = async(page: Page, text: string): Promise<boolean> =>
    (await toggle(page, text).getAttribute('aria-expanded')) === 'false'

  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, DOCUMENT)
    return { dir, file, userDataDir }
  }

  const launchOn = async(file: string, userDataDir: string) =>
    await launchElectron([file], { userDataDir, suppressErrorDialog: true })

  test.describe.configure({ timeout: 180_000 })

  test.describe('cross-session heading collapse', () => {
    test('restores a collapsed section after quitting immediately and relaunching', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
      } finally {
        // Quit right away: the record must already be on disk.
        await first.app.close()
      }

      const second = await launchOn(file, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect
          .poll(() => isCollapsed(second.page, 'Installation'), { timeout: 20_000 })
          .toBe(true)
        expect(await isCollapsed(second.page, 'Configuration')).toBe(false)
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('opens expanded when the same path now holds a different file', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
      } finally {
        await first.app.close()
      }

      // Replace the file at the same path: new inode, so it is a different document.
      fs.rmSync(file)
      fs.writeFileSync(file, DOCUMENT)

      const second = await launchOn(file, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect.poll(() => isCollapsed(second.page, 'Installation'), { timeout: 5_000 }).toBe(false)
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('opens expanded for a copy with identical content', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
      } finally {
        await first.app.close()
      }

      const copy = path.join(dir, 'doc-copy.md')
      fs.copyFileSync(file, copy)

      const second = await launchOn(copy, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect.poll(() => isCollapsed(second.page, 'Installation'), { timeout: 5_000 }).toBe(false)
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('keeps the state across an application save that replaces the file', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)

        // The app's own atomic save replaces the inode.
        await first.page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S')
        await expect
          .poll(async() => (await fs.promises.stat(file)).size, { timeout: 10_000 })
          .toBeGreaterThan(0)
        await first.page.waitForTimeout(1_000)
      } finally {
        await first.app.close()
      }

      const second = await launchOn(file, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect
          .poll(() => isCollapsed(second.page, 'Installation'), { timeout: 20_000 })
          .toBe(true)
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('keeps the state when the file is moved within the same volume', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
      } finally {
        await first.app.close()
      }

      const moved = path.join(dir, 'renamed.md')
      fs.renameSync(file, moved)

      const second = await launchOn(moved, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect
          .poll(() => isCollapsed(second.page, 'Installation'), { timeout: 20_000 })
          .toBe(true)
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('opens normally when the stored state is corrupt', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
      } finally {
        await first.app.close()
      }

      fs.writeFileSync(path.join(userDataDir, 'collapse-state.json'), '{not json')

      const second = await launchOn(file, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect.poll(() => isCollapsed(second.page, 'Installation'), { timeout: 5_000 }).toBe(false)
        await expect(heading(second.page, 'Installation')).toBeVisible()
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

// Merged from collapse-acceptance-d4d5.spec.ts
test.describe('collapse: acceptance D4/D5/D6', () => {
  // Acceptance regressions for PR #291: D4 (an untitled document inheriting the
  // previous document's collapse), D5 (a late restore overwriting a newer user
  // collapse) and D6 (first-save binding). All production paths; the only seam is
  // INKIVA_COLLAPSE_LOAD_DELAY_MS, which holds the store read open.

  const DOCUMENT = [
    '# Product guide',
    '',
    '## Installation',
    '',
    'Install the app.',
    '',
    '## Configuration',
    '',
    'Configuration notes.',
    ''
  ].join('\n')

  const heading = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h1:visible, .mu-container > h2:visible, .mu-container > h3:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h1:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h2:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h3:visible'
    )
      .filter({ hasText: text })
      .first()

  const toggle = (page: Page, text: string) =>
    heading(page, text).getByTestId('heading-collapse-toggle')

  const isCollapsed = async(page: Page, text: string): Promise<boolean> =>
    (await toggle(page, text).getAttribute('aria-expanded', { timeout: 10_000 })) === 'false'

  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-acc-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, DOCUMENT)
    return { dir, file, userDataDir }
  }

  test.describe.configure({ timeout: 240_000 })

  test.describe('PR291 acceptance regressions', () => {
    test('D4: an untitled document does not inherit the previous document collapse', async() => {
      const { dir, file, userDataDir } = setup()
      const launched = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
      const { app, page } = launched
      try {
        await waitForEditor(page)
        await toggle(page, 'Installation').click()
        await expect.poll(() => isCollapsed(page, 'Installation')).toBe(true)

        // New untitled document with the same heading texts and no record at all.
        await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, DOCUMENT)
        await expect.poll(() => heading(page, 'Installation').isVisible(), { timeout: 30_000 }).toBe(true)
        await page.waitForTimeout(1_500)

        const visible = await page
          .locator('.mu-container > h2:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h2:visible')
          .filter({ hasText: 'Installation' })
          .count()
        expect(visible, 'exactly one visible Installation heading').toBe(1)
        expect(
          await isCollapsed(page, 'Installation'),
          'an untitled document must not inherit the previous document collapse'
        ).toBe(false)
      } finally {
        await app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('D5: a late restore does not overwrite a newer user collapse', async() => {
      const { dir, file, userDataDir } = setup()
      // Seed [Installation] collapsed and persisted.
      const seed = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(seed.page)
        await toggle(seed.page, 'Installation').click()
        await expect.poll(() => isCollapsed(seed.page, 'Installation')).toBe(true)
      } finally {
        await seed.app.close()
      }

      // Reopen with the read held open, collapse Configuration meanwhile, then let
      // the old record arrive.
      const delayed = await launchElectron([file], {
        userDataDir,
        suppressErrorDialog: true,
        env: { INKIVA_COLLAPSE_LOAD_DELAY_MS: '4000' }
      })
      try {
        await waitForEditor(delayed.page)
        await toggle(delayed.page, 'Configuration').click()
        await expect.poll(() => isCollapsed(delayed.page, 'Configuration')).toBe(true)

        await delayed.page.waitForTimeout(6_000)
        expect(
          await isCollapsed(delayed.page, 'Configuration'),
          'the user collapse must survive the late restore'
        ).toBe(true)
        // The recorded section still restores.
        expect(await isCollapsed(delayed.page, 'Installation')).toBe(true)
      } finally {
        await delayed.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('D6: an untitled document restores after its first save and a relaunch', async() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-d6-'))
      const userDataDir = path.join(dir, 'userdata')
      fs.mkdirSync(userDataDir)
      const target = path.join(dir, 'saved.md')

      const launched = await launchElectron([], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(launched.page)
        await sendIpcToRenderer(launched.app, 'mt::new-untitled-tab', true, DOCUMENT)
        await expect.poll(() => heading(launched.page, 'Configuration').isVisible(), { timeout: 30_000 })
          .toBe(true)

        await toggle(launched.page, 'Configuration').click()
        await expect.poll(() => isCollapsed(launched.page, 'Configuration')).toBe(true)

        await launched.app.evaluate(async({ dialog }, savePath) => {
          ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
            canceled: false,
            filePath: savePath
          })
        }, target)
        await sendIpcToRenderer(launched.app, 'mt::editor-ask-file-save')
        await expect.poll(() => fs.existsSync(target), { timeout: 30_000 }).toBe(true)
        await launched.page.waitForTimeout(1_500)
      } finally {
        await launched.app.close()
      }

      const reopened = await launchElectron([target], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(reopened.page)
        await expect
          .poll(() => isCollapsed(reopened.page, 'Configuration'), { timeout: 20_000 })
          .toBe(true)
      } finally {
        await reopened.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

// Merged from collapse-regressions.spec.ts
test.describe('collapse: regressions (PR #291)', () => {
  // Regressions for the three defects found in the independent pre-verification of
  // PR #291. All three drive the production path (no stubs).

  const DOCUMENT = [
    '# Product guide',
    '',
    '## Installation',
    '',
    'Install the app.',
    '',
    '### Windows',
    '',
    'Windows notes.',
    '',
    '## Configuration',
    '',
    'Configuration notes.',
    '',
    '## Notes',
    '',
    'First notes.',
    ''
  ].join('\n')

  const heading = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h1:visible, .mu-container > h2:visible, .mu-container > h3:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h1:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h2:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h3:visible'
    )
      .filter({ hasText: text })
      .first()

  const toggle = (page: Page, text: string) =>
    heading(page, text).getByTestId('heading-collapse-toggle')

  const isCollapsed = async(page: Page, text: string): Promise<boolean> =>
    (await toggle(page, text).getAttribute('aria-expanded', { timeout: 10_000 })) === 'false'

  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-reg-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, DOCUMENT)
    return { dir, file, userDataDir }
  }

  const launchOn = async(file: string, userDataDir: string, extra: string[] = []) =>
    await launchElectron([file, ...extra], { userDataDir, suppressErrorDialog: true })

  test.describe.configure({ timeout: 240_000 })

  test.describe('collapse pre-verification regressions', () => {
    test('pruning a stale key must not wipe the restored collapses (D1)', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Installation').click()
        await toggle(first.page, 'Configuration').click()
        await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
        await expect.poll(() => isCollapsed(first.page, 'Configuration')).toBe(true)
      } finally {
        await first.app.close()
      }

      // Rename a NON-collapsed heading: exactly one stale record.
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('### Windows', '### Win32'))

      const second = await launchOn(file, userDataDir)
      try {
        await waitForEditor(second.page)
        await expect.poll(() => isCollapsed(second.page, 'Installation'), { timeout: 20_000 }).toBe(true)
        expect(await isCollapsed(second.page, 'Configuration')).toBe(true)
      } finally {
        await second.app.close()
      }

      // The prune save must not have replaced the restored record with "expanded".
      const third = await launchOn(file, userDataDir)
      try {
        await waitForEditor(third.page)
        await expect.poll(() => isCollapsed(third.page, 'Installation'), { timeout: 20_000 }).toBe(true)
        expect(await isCollapsed(third.page, 'Configuration')).toBe(true)
      } finally {
        await third.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('a document without a record never inherits the previous document state (D2)', async() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-reg-switch-'))
      const userDataDir = path.join(dir, 'userdata')
      fs.mkdirSync(userDataDir)
      const fileA = path.join(dir, 'a.md')
      const fileB = path.join(dir, 'b.md')
      fs.writeFileSync(fileA, DOCUMENT)
      fs.writeFileSync(fileB, '# Other doc\n\n## Installation\n\nB notes.\n\n## Configuration\n\nB notes.\n')
      try {
        // Seed A with a collapsed section (its own record).
        const first = await launchOn(fileA, userDataDir)
        try {
          await waitForEditor(first.page)
          await toggle(first.page, 'Installation').click()
          await expect.poll(() => isCollapsed(first.page, 'Installation')).toBe(true)
        } finally {
          await first.app.close()
        }

        // Open A together with B. The precondition is on A only, so a failure here
        // is reported as a restore failure rather than silently skipping the switch.
        const second = await launchOn(fileA, userDataDir, [fileB])
        try {
          await waitForEditor(second.page)
          const tabB = second.page.locator('[data-testid="document-tabs"] li[role="tab"]')
            .filter({ hasText: 'b.md' })
          await expect.poll(() => tabB.count(), { timeout: 20_000 }).toBe(1)

          // Switch to B directly: B has no record at all, so it must be expanded.
          await tabB.click()
          await expect
            .poll(() => heading(second.page, 'Other doc').isVisible(), { timeout: 20_000 })
            .toBe(true)
          await second.page.waitForTimeout(2_000)
          expect(
            await isCollapsed(second.page, 'Installation').catch(() => false),
            'B must not inherit the collapse state of A'
          ).toBe(false)
          expect(await isCollapsed(second.page, 'Configuration').catch(() => false)).toBe(false)

          // Going back to A keeps A's own state.
          await second.page.locator('[data-testid="document-tabs"] li[role="tab"]')
            .filter({ hasText: 'a.md' })
            .click()
          await expect
            .poll(() => isCollapsed(second.page, 'Installation').catch(() => false), { timeout: 20_000 })
            .toBe(true)
        } finally {
          await second.app.close()
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('an inserted identical heading stays expanded instead of guessing (D3)', async() => {
      const { dir, file, userDataDir } = setup()
      const first = await launchOn(file, userDataDir)
      try {
        await waitForEditor(first.page)
        await toggle(first.page, 'Notes').click()
        await expect.poll(() => isCollapsed(first.page, 'Notes')).toBe(true)
      } finally {
        await first.app.close()
      }

      fs.writeFileSync(
        file,
        fs.readFileSync(file, 'utf8').replace('## Notes', '## Notes\n\nInserted.\n\n## Notes')
      )

      const second = await launchOn(file, userDataDir)
      try {
        await waitForEditor(second.page)
        const notes = second.page
          .locator(
            '.mu-container > h1:visible, .mu-container > h2:visible, .mu-container > h3:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h1:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h2:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h3:visible'
          )
          .filter({ hasText: 'Notes' })
        await expect.poll(() => notes.count(), { timeout: 20_000 }).toBe(2)
        await second.page.waitForTimeout(2_000)
        const states = [
          (await notes.nth(0).getByTestId('heading-collapse-toggle').getAttribute('aria-expanded')) === 'false',
          (await notes.nth(1).getByTestId('heading-collapse-toggle').getAttribute('aria-expanded')) === 'false'
        ]
        expect(states, 'an uncertain heading match must leave both expanded').toEqual([false, false])
      } finally {
        await second.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

// Merged from collapse-multiwindow.spec.ts
test.describe('collapse: multiwindow and untitled save', () => {
  // Two remaining F5/F6 scenarios, both through the production path:
  //  - a second window on the same file in the SAME process (two Electron processes
  //    cannot share one --user-data-dir);
  //  - an untitled document whose first save binds the collapse snapshot to the new
  //    file, then a real relaunch restores it.

  const DOCUMENT = [
    '# Product guide',
    '',
    '## Installation',
    '',
    'Install the app.',
    '',
    '## Configuration',
    '',
    'Configuration notes.',
    ''
  ].join('\n')

  const heading = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h1:visible, .mu-container > h2:visible, .mu-container > h3:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h1:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h2:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h3:visible'
    )
      .filter({ hasText: text })
      .first()

  const toggle = (page: Page, text: string) =>
    heading(page, text).getByTestId('heading-collapse-toggle')

  const isCollapsed = async(page: Page, text: string): Promise<boolean> =>
    (await toggle(page, text).getAttribute('aria-expanded', { timeout: 10_000 })) === 'false'

  const setup = (document = DOCUMENT) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-mw-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, document)
    return { dir, file, userDataDir }
  }

  test.describe.configure({ timeout: 240_000 })

  test.describe('collapse multi-window and first save', () => {
    test('a second window on the same file keeps the store valid and the last write wins', async() => {
      const { dir, file, userDataDir } = setup()
      const launched = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
      const { app, page } = launched
      try {
        await waitForEditor(page)

        // Same pattern as the existing context-isolation spec: ask main for another
        // editor window and wait for Playwright to attach to it.
        const nextWindow = app.waitForEvent('window')
        await page.evaluate(() => window.electron.ipcRenderer.send('app-create-editor-window'))
        const second = await nextWindow
        await second.waitForLoadState('domcontentloaded')
        await waitForEditor(second)

        // Give the second window the same document through the per-window open path.
        await second.evaluate((target) => window.electron.ipcRenderer.send('mt::open-file', target), file)
        await expect.poll(() => heading(second, 'Installation').isVisible(), { timeout: 30_000 })
          .toBe(true)

        await toggle(page, 'Installation').click()
        await expect.poll(() => isCollapsed(page, 'Installation')).toBe(true)
        await page.waitForTimeout(800)

        await toggle(second, 'Configuration').click()
        await expect.poll(() => isCollapsed(second, 'Configuration')).toBe(true)
        await second.waitForTimeout(800)
      } finally {
        await app.close()
      }

      const storePath = path.join(userDataDir, 'collapse-state.json')
      const raw = fs.readFileSync(storePath, 'utf8')
      expect(() => JSON.parse(raw)).not.toThrow()

      const relaunched = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(relaunched.page)
        // The whole-record rule: the later window's write won.
        await expect
          .poll(() => isCollapsed(relaunched.page, 'Configuration'), { timeout: 20_000 })
          .toBe(true)
      } finally {
        await relaunched.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    test('an untitled document binds its collapse state on first save and restores after relaunch', async() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-collapse-untitled-'))
      const userDataDir = path.join(dir, 'userdata')
      fs.mkdirSync(userDataDir)
      const target = path.join(dir, 'saved.md')

      const launched = await launchElectron([], { userDataDir, suppressErrorDialog: true })
      const { app, page } = launched
      try {
        await waitForEditor(page)
        // Create an untitled document with headings through the real new-tab path.
        await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, DOCUMENT)
        await expect.poll(() => heading(page, 'Installation').isVisible(), { timeout: 30_000 }).toBe(true)

        await toggle(page, 'Installation').click()
        await expect.poll(() => isCollapsed(page, 'Installation')).toBe(true)

        // First save: only the native dialog result is fixed.
        await app.evaluate(async({ dialog }, savePath) => {
          ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async() => ({
            canceled: false,
            filePath: savePath
          })
        }, target)
        // Drive the same path the File menu uses (mt::editor-ask-file-save).
        await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
        await expect.poll(() => fs.existsSync(target), { timeout: 30_000 }).toBe(true)
        await page.waitForTimeout(1_000)
      } finally {
        await app.close()
      }

      const relaunched = await launchElectron([target], { userDataDir, suppressErrorDialog: true })
      try {
        await waitForEditor(relaunched.page)
        await expect
          .poll(() => isCollapsed(relaunched.page, 'Installation'), { timeout: 20_000 })
          .toBe(true)
      } finally {
        await relaunched.app.close()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

// Merged from collapse-d7-exit-flush.spec.ts
test.describe('collapse: D7 exit flush', () => {
  // D7: a user collapse made while the stored record is still being read must not
  // be lost by quitting immediately. The deferred write exists so the record is not
  // erased before the restore settles; quitting inside that window used to drop it.

  const DOCUMENT = [
    '# Product guide', '', '## Installation', '', 'Install.', '', '## Configuration', '', 'Configure.', ''
  ].join('\n')

  const heading = (page: Page, text: string) =>
    page.locator(
      '.mu-container > h1:visible, .mu-container > h2:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h1:visible, .editor-component[data-inkiva-kernel="inkivaya"] > h2:visible'
    ).filter({ hasText: text }).first()
  const toggle = (page: Page, text: string) => heading(page, text).getByTestId('heading-collapse-toggle')
  const isCollapsed = async(page: Page, text: string) =>
    (await toggle(page, text).getAttribute('aria-expanded', { timeout: 10_000 })) === 'false'

  test.describe.configure({ timeout: 240_000 })

  test('D7: a collapse made while the record is loading survives an immediate quit', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-d7-'))
    const file = path.join(dir, 'doc.md')
    const userDataDir = path.join(dir, 'userdata')
    fs.mkdirSync(userDataDir)
    fs.writeFileSync(file, DOCUMENT)

    const seed = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    try {
      await waitForEditor(seed.page)
      await toggle(seed.page, 'Installation').click()
      await expect.poll(() => isCollapsed(seed.page, 'Installation')).toBe(true)
    } finally { await seed.app.close() }

    // Reopen with the record read held open, collapse a different heading and quit
    // at once: the deferred write is the only copy of that intent.
    const quick = await launchElectron([file], {
      userDataDir, suppressErrorDialog: true, env: { INKIVA_COLLAPSE_LOAD_DELAY_MS: '6000' }
    })
    try {
      await waitForEditor(quick.page)
      await expect.poll(() => heading(quick.page, 'Configuration').isVisible()).toBe(true)
      await toggle(quick.page, 'Configuration').click()
      await expect.poll(() => isCollapsed(quick.page, 'Configuration')).toBe(true)
    } finally {
      await quick.app.close()
    }

    const reopened = await launchElectron([file], { userDataDir, suppressErrorDialog: true })
    try {
      await waitForEditor(reopened.page)
      await expect
        .poll(() => isCollapsed(reopened.page, 'Configuration'), { timeout: 20_000 })
        .toBe(true)
    } finally {
      await reopened.app.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
