import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  showSidebarPanel,
  setSourceMarkdown,
  waitForMenuReady,
  waitForWorkspaceReady
} from './helpers'

const MARKDOWN_KITCHEN_SINK = `# Inkiva visual baseline

The editor should feel calm, readable, and deliberate.

## Writing surface

> A quiet surface keeps attention on the document.

- [x] Light, dark, and paper appearances
- [ ] Responsive application chrome
- [ ] Stable editor interaction surfaces

| Surface | State | Token |
| --- | --- | --- |
| Editor | elevated | \`--surface-editor\` |
| Sidebar | quiet | \`--surface-sidebar\` |

## Code

\`\`\`ts
const appearance = 'paper'
console.log(appearance)
\`\`\`
`

const DIAGRAM_KITCHEN_SINK = `# Diagram visual baseline

The diagram block should use the same quiet editor surface as the rest of the document.

\`\`\`mermaid
flowchart LR
  A[Write] --> B{Review}
  B -->|Ready| C[Publish]
  B -->|Revise| A
\`\`\`
`

const SCREENSHOT_OPTIONS = {
  animations: 'disabled' as const,
  caret: 'hide' as const,
  scale: 'css' as const,
  maxDiffPixelRatio: 0.005
}

const setWindowSize = async(
  app: ElectronApplication,
  width: number,
  height = 720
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

const settleForScreenshot = async(page: Page): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => document.fonts?.ready.then(() => true))
  await page.waitForTimeout(250)
  await page.evaluate(
    () => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    })
  )
}

const capture = async(page: Page, name: string): Promise<void> => {
  await settleForScreenshot(page)
  await expect(page).toHaveScreenshot(`${name}.png`, SCREENSHOT_OPTIONS)
}

const waitForAppearance = async(page: Page, appearance: string): Promise<void> => {
  await expect
    .poll(() => page.locator('html').getAttribute('data-inkiva-appearance'))
    .toBe(appearance)
}

const isInkivayaKernel = async(page: Page): Promise<boolean> =>
  await page.evaluate(
    () =>
      document.querySelector('.editor-component')?.getAttribute('data-inkiva-kernel') ===
      'inkivaya'
  )

const closeCommandPalette = async(page: Page): Promise<void> => {
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => {
      const inputs = document.querySelectorAll('input.search')
      for (const input of inputs) {
        const rect = input.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) return false
      }
      return true
    },
    null,
    { timeout: 5000 }
  )
}

const openPreferences = async(app: ElectronApplication, page: Page): Promise<Page> => {
  const settingsPromise = app.waitForEvent('window')
  await page.evaluate(() => {
    window.electron.ipcRenderer.send('mt::open-setting-window')
  })
  const settingsPage = await settingsPromise
  await settingsPage.waitForLoadState('domcontentloaded')
  await settingsPage.waitForSelector('.pref-container', { state: 'attached', timeout: 15000 })
  await settingsPage.waitForTimeout(500)
  return settingsPage
}

test.describe.serial('UI-14 visual regression baseline', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(MARKDOWN_KITCHEN_SINK)
    app = launched.app
    page = launched.page
    await setWindowSize(app, 1280)
    await waitForMenuReady(app)
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('captures the three approved application appearances', async() => {
    await clickMenuById(app, 'light')
    await waitForAppearance(page, 'light')
    await capture(page, 'light-main-window')

    await clickMenuById(app, 'dark')
    await waitForAppearance(page, 'dark')
    await capture(page, 'dark-main-window')

    await clickMenuById(app, 'paper')
    await waitForAppearance(page, 'paper')
    await capture(page, 'paper-main-window')

    await clickMenuById(app, 'light')
    await waitForAppearance(page, 'light')
  })

  test('captures the compact responsive baselines', async() => {
    // UX-71-02 intentionally updates the <=590px overlay sidebar (elevated above
    // tabs with backdrop) and <260px compact icon-only navigation; regenerate the
    // compact Linux PNG baselines without relaxing screenshot diff tolerances.
    test.info().annotations.push({
      type: 'visual-baseline',
      description: 'UX-71-02 compact responsive sidebar overlay and icon-only nav'
    })
    await clickMenuById(app, 'light')
    await waitForAppearance(page, 'light')

    await setWindowSize(app, 550)
    await capture(page, 'light-main-window-550')

    await setWindowSize(app, 768)
    await capture(page, 'light-main-window-768')

    await setWindowSize(app, 1280)
  })

  test('captures the files sidebar surface', async() => {
    await page.bringToFront()
    await showSidebarPanel(app, page, 'files')
    await capture(page, 'sidebar-files')
  })

  test('captures the workspace search sidebar surface', async() => {
    await showSidebarPanel(app, page, 'search')
    await capture(page, 'sidebar-search')
  })

  test('captures the table of contents sidebar surface', async() => {
    await showSidebarPanel(app, page, 'toc')
    await capture(page, 'sidebar-toc')
  })

  test('captures the preferences surface', async() => {
    // UX-71-04 intentionally removes immediate-effect text noise, switches
    // delayed labels to pills, normalizes range typography, and updates switch
    // track/knob styling; regenerate the Linux baseline without relaxing tolerances.
    test.info().annotations.push({
      type: 'visual-baseline',
      description: 'UX-71-04 preferences polish (pill status, tabular range, solid switch track)'
    })
    const settingsPage = await openPreferences(app, page)
    try {
      await settingsPage.emulateMedia({ reducedMotion: 'reduce' })
      await expect(settingsPage.locator('.pref-setting')).toBeVisible()
      await expect(settingsPage.locator('.pref-setting > h4')).toBeVisible()
      await settingsPage.evaluate(() => document.fonts?.ready.then(() => true))
      await settingsPage.waitForTimeout(250)
      await expect(settingsPage).toHaveScreenshot('preferences.png', SCREENSHOT_OPTIONS)
    } finally {
      await settingsPage.close()
    }
  })

  test('captures the command palette launcher', async() => {
    await page.bringToFront()
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    const search = page.locator('input.search').first()
    await expect(search).toBeVisible({ timeout: 5000 })
    // The unfiltered option order depends on which background commands have
    // registered before paint. A stable real search result is a better visual
    // contract than blessing a particular incidental command-list order.
    await search.fill('Open File')
    await expect(page.locator('#command-palette-option-file-new-tab')).toBeHidden({ timeout: 5000 })
    await expect(
      page
        .locator('#command-palette-option-file-open-file[data-testid="command-palette-option"]')
        .filter({ hasText: /Open File|打开文件/ })
    ).toBeVisible({ timeout: 5000 })
    await capture(page, 'command-palette')
    await closeCommandPalette(page)
  })

  test('captures a floating dialog surface', async() => {
    // Keep the dialog baseline independent from the command-palette and
    // preferences teardown above. Both surfaces are async components, and a
    // fresh renderer makes the visual state deterministic rather than relying
    // on an event bus surviving another overlay's close transition.
    //
    // This baseline covers the PDF export dialog, whose layout was updated in
    // the UI overhaul: paginated preview sits on the left and settings on the
    // right at up to 1120px (with <=760px responsive stack and unified footer)
    // instead of the previous 880px split. Note: dialog-linux.png baseline
    // refresh is gated on Linux CI visual review after P1 fixes.
    test.info().annotations.push({
      type: 'visual-baseline',
      description: 'UX-71-05 pdf export dialog: 28x28 close button, --surface-chrome preview stage, preview-left + settings-right up to 1120px'
    })
    const dialogLaunch = await launchWithMarkdown(MARKDOWN_KITCHEN_SINK)
    try {
      await dialogLaunch.page.bringToFront()
      await setWindowSize(dialogLaunch.app, 1280)
      await waitForMenuReady(dialogLaunch.app)
      await dialogLaunch.page.waitForFunction(
        () =>
          (globalThis as unknown as { __inkiva_pdf_preview_ready__?: boolean })
            .__inkiva_pdf_preview_ready__ === true,
        undefined,
        { timeout: 30000 }
      )
      const dialog = dialogLaunch.page.locator('[data-testid="export-center-modal"]')
      await sendIpcToRenderer(dialogLaunch.app, 'mt::show-export-dialog', 'pdf')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      await expect
        .poll(
          () =>
            dialogLaunch.page
              .locator('[data-testid="pdf-preview-status"]')
              .getAttribute('data-status')
              .catch(() => null),
          { timeout: 30000 }
        )
        .toBe('ready')
      await capture(dialogLaunch.page, 'dialog')
      await dialogLaunch.page.keyboard.press('Escape')
      await expect(dialog).toBeHidden({ timeout: 5000 })
    } finally {
      await dialogLaunch.app.close()
    }
  })

  test('captures a neutral toast surface', async() => {
    await page.bringToFront()
    await sendIpcToRenderer(app, 'mt::show-notification', {
      title: 'Visual baseline',
      message: 'This notification should remain readable long enough to notice.',
      type: 'info',
      time: 30000
    })
    await expect(page.locator('.mt-notification')).toBeVisible({ timeout: 5000 })
    await capture(page, 'toast')
    await page.locator('.mt-notification .close').click()
    await expect(page.locator('.mt-notification')).toBeHidden({ timeout: 5000 })
  })

  test('captures the Markdown kitchen-sink document', async() => {
    await page.bringToFront()
    await capture(page, 'markdown-kitchen-sink')
  })

  test('captures v0.5 table editing and its primary context menu', async() => {
    // PR-I2 removes the stale 1180x600 clamp in inkivayaTableTools.openMenuAt so
    // the context menu anchors at the clicked cell instead of shifting upward
    // over the blockquote callout; refresh the Linux PNG baseline accordingly.
    test.info().annotations.push({
      type: 'visual-baseline',
      description: 'PR-I2 table context menu viewport-accurate positioning'
    })
    // Keep the captured open menu in its own window lifecycle; dismissal is
    // a separate interaction contract and must not contaminate later captures.
    const table = await launchWithMarkdown(MARKDOWN_KITCHEN_SINK)
    try {
      await setWindowSize(table.app, 1280)
      await expect(table.page.locator('table.mu-table, .mu-table-inner').first()).toBeVisible()
      await capture(table.page, 'v05-table-editing')
      await table.page.locator('.mu-table-cell-content').first().click({ button: 'right' })
      const menu = table.page.locator('.mu-table-bar-tools [role="menu"]')
      await expect(menu).toBeVisible()
      await expect(menu.locator('[role="menuitem"]')).toHaveCount(7)
      await capture(table.page, 'v05-table-context-menu')
    } finally {
      await table.app.close()
    }
  })

  test('captures v0.5 Source Mode without changing the document', async() => {
    await page.bringToFront()
    await enterSourceMode(page, app)
    await expect(page.locator('.source-code .cm-editor')).toBeVisible()
    try {
      await capture(page, 'v05-source-mode')
    } finally {
      await exitSourceMode(page, app)
    }
    await expect(page.locator('table.mu-table, .mu-table-inner').first()).toBeVisible()
  })

  test('captures the diagram kitchen-sink document', async() => {
    await page.bringToFront()
    await page.evaluate(() => {
      const editor = document.querySelector('.editor-component') as HTMLElement | null
      editor?.focus()
    })
    await setSourceMarkdown(page, app, DIAGRAM_KITCHEN_SINK)
    await expect(page.locator('.mu-diagram-preview svg').first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.mu-diagram-preview svg').first()).toContainText('Write')
    // Move the pointer off the editor canvas (previous table tests click in the
    // center of the viewport, leaving :hover over figure.mu-diagram-block on
    // shared Xvfb displays) and ensure no focus remains inside the diagram block.
    await page.mouse.move(0, 0)
    await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      if (active?.closest('.mu-diagram-block, .mu-math-block')) {
        active.blur()
      }
    })
    const diagramToolbar = page.locator('.mu-diagram-toolbar')
    if ((await isInkivayaKernel(page)) && (await diagramToolbar.count()) === 0) {
      // inkivayaDiagramTools does not mount a hover .mu-diagram-toolbar yet;
      // keep the assertion strict whenever Muya or a future Inkivaya toolbar renders it.
      await expect(diagramToolbar).toHaveCount(0)
    } else {
      await expect(diagramToolbar.first()).toHaveCSS('opacity', '0')
    }
    await capture(page, 'diagram-kitchen-sink')
  })

  test('captures the empty Welcome surface', async() => {
    // The Welcome surface displays the workspace root (Recent folder).
    // Fix its directory name just like the populated Recent fixture.
    const emptyDirectory = path.join(os.tmpdir(), 'inkiva-v05-visual-baseline-empty')
    fs.rmSync(emptyDirectory, { recursive: true, force: true })
    fs.mkdirSync(emptyDirectory, { recursive: true })
    const empty = await launchElectron([emptyDirectory])
    try {
      await waitForWorkspaceReady(empty.page)
      await waitForMenuReady(empty.app)
      await setWindowSize(empty.app, 1280)
      await expect(empty.page.locator('[data-testid="welcome-surface"]')).toBeVisible({
        timeout: 10000
      })
      await capture(empty.page, 'empty-state')
    } finally {
      await empty.app.close()
      fs.rmSync(emptyDirectory, { recursive: true, force: true })
    }
  })

  test('captures v0.5 Recent Documents with a populated workspace', async() => {
    // The welcome surface renders absolute recent-file paths. A random
    // mkdtemp suffix would make this pixel baseline change on every CI run.
    // Use a dedicated, stable path and clear only our own visual fixture.
    const directory = path.join(os.tmpdir(), 'inkiva-v05-visual-baseline-recent')
    fs.rmSync(directory, { recursive: true, force: true })
    fs.mkdirSync(directory, { recursive: true })
    const recentFile = path.join(directory, 'visual-recent-note.md')
    fs.writeFileSync(recentFile, '# Recent document\n', 'utf8')
    const recent = await launchElectron([directory])
    try {
      await waitForWorkspaceReady(recent.page)
      await waitForMenuReady(recent.app)
      await setWindowSize(recent.app, 1280)
      const didSeed = await recent.page.evaluate((filePath) => {
        const root = document.querySelector('#app') as
          | (Element & { __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } } })
          | null
        const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
          | { _s?: Map<string, Record<string, (...args: unknown[]) => unknown>> }
          | undefined
        const store = pinia?._s?.get('recentDocuments')
        if (!store?.CLEAR || !store?.RECORD_FILE) return false
        store.CLEAR('')
        store.RECORD_FILE(filePath)
        return true
      }, recentFile)
      expect(didSeed).toBe(true)
      const items = recent.page.getByTestId('recent-document-item')
      await expect(items).toHaveCount(1)
      await expect(items.first()).toContainText('visual-recent-note.md')
      await capture(recent.page, 'v05-recent-documents')
    } finally {
      await recent.app.close()
      fs.rmSync(directory, { recursive: true, force: true })
    }
  })

  test('captures v0.5 recovery decision without mutating the disk document', async() => {
    // Recovery renders absolute saved-file paths as well: keep their bytes
    // and directory names reproducible, independent from random temp suffixes.
    const userDataDir = path.join(os.tmpdir(), 'inkiva-v05-visual-baseline-recovery')
    fs.rmSync(userDataDir, { recursive: true, force: true })
    fs.mkdirSync(userDataDir, { recursive: true })
    const documentsDir = path.join(userDataDir, 'documents')
    const editorStatesDir = path.join(userDataDir, 'editorStates')
    fs.mkdirSync(documentsDir, { recursive: true })
    fs.mkdirSync(editorStatesDir, { recursive: true })
    const documentPath = path.join(documentsDir, 'recovery-note.md')
    fs.writeFileSync(documentPath, '# Saved edition\n', 'utf8')
    fs.writeFileSync(path.join(userDataDir, 'preferences.json'), JSON.stringify({
      startUpAction: 'restoreAll'
    }), 'utf8')
    const recoveryStatePath = path.join(editorStatesDir, 'visual_editor_buffer_store.json')
    fs.writeFileSync(recoveryStatePath, JSON.stringify({
      version: 1,
      currentFileId: 'visual-draft',
      tabs: [{
        id: 'visual-draft',
        filename: 'recovery-note.md',
        pathname: documentPath,
        markdown: '# Unsaved edition\n',
        isSaved: false
      }],
      restoreWarnings: []
    }), 'utf8')
    // Recovery Center displays the snapshot file's mtime as "saved at".
    // Pin it to a fixed instant before launch, otherwise every CI run differs.
    const savedAt = new Date('2026-01-01T00:00:00.000Z')
    fs.utimesSync(recoveryStatePath, savedAt, savedAt)
    const recovery = await launchElectron([], { userDataDir, suppressErrorDialog: true })
    try {
      await waitForMenuReady(recovery.app)
      await setWindowSize(recovery.app, 1280)
      await expect(recovery.page.getByTestId('recovery-banner')).toBeVisible()
      await recovery.page.getByRole('button', { name: '查看恢复内容' }).click()
      await expect(recovery.page.getByTestId('recovery-markdown-preview')).toContainText(
        'Unsaved edition'
      )
      // UX-71-01: Recovery Center truncates long paths with ellipsis so the
      // version toggle stays on one line without horizontal overflow.
      await capture(recovery.page, 'v05-recovery-decision')
      expect(fs.readFileSync(documentPath, 'utf8')).toBe('# Saved edition\n')
    } finally {
      await recovery.app.close()
      fs.rmSync(userDataDir, { recursive: true, force: true })
    }
  })
})
