import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  expectNoRendererErrors,
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  showSidebarPanel,
  waitForEditor,
  waitForWorkspaceReady
} from './helpers'

interface WorkspaceFixture {
  root: string
  readmePath: string
  dirtyPath: string
  unopenedPath: string
  readonlyPath: string
  newTargetPath: string
}

const createBatchReplaceFixture = (): WorkspaceFixture => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-m4b-e2e-'))
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true })
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  fs.mkdirSync(path.join(root, '.git'), { recursive: true })

  const readmePath = path.join(root, 'README.md')
  const dirtyPath = path.join(root, 'notes', 'dirty.md')
  const unopenedPath = path.join(root, 'docs', 'unopened.md')
  const readonlyPath = path.join(root, 'docs', 'readonly.md')
  const newTargetPath = path.join(root, 'new-target.md')

  fs.writeFileSync(
    readmePath,
    '# Overview\n\nSee [Old Target](./old-target.md) and another old-target.md mention.\n',
    'utf8'
  )
  fs.writeFileSync(dirtyPath, '# Dirty Note\n\nDraft old-target.md paragraph.\n', 'utf8')
  fs.writeFileSync(unopenedPath, '# Reference\n\nRead [Guide](../old-target.md) now.\n', 'utf8')
  fs.writeFileSync(readonlyPath, '# Locked\n\nLocked old-target.md content.\n', 'utf8')
  fs.writeFileSync(newTargetPath, '# New Target\n', 'utf8')
  fs.writeFileSync(path.join(root, 'old-target.md'), '# Old Target\n', 'utf8')
  fs.writeFileSync(path.join(root, '.git', 'ignored.md'), 'old-target.md inside .git\n', 'utf8')
  fs.writeFileSync(path.join(root, 'notes', 'plain.txt'), 'old-target.md in txt\n', 'utf8')
  fs.chmodSync(readonlyPath, 0o444)

  return {
    root,
    readmePath,
    dirtyPath,
    unopenedPath,
    readonlyPath,
    newTargetPath
  }
}

const openFileInEditor = async(
  page: Page,
  filePath: string
): Promise<void> => {
  await page.evaluate((targetPath) => {
    window.electron.ipcRenderer.send('mt::open-file', targetPath, {})
  }, filePath)
  await expect.poll(
    () =>
      page.evaluate((expectedPath) => {
        const root = document.querySelector('#app') as
          | (Element & {
            __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } }
          })
          | null
        const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
          | { _s?: Map<string, { currentFile?: { pathname?: string } | null }> }
          | undefined
        return pinia?._s?.get('editor')?.currentFile?.pathname ?? null
      }, filePath),
    { timeout: 10000 }
  ).toBe(filePath)
}

const readTabState = async(page: Page, filePath: string) =>
  page.evaluate((targetPath) => {
    const root = document.querySelector('#app') as
      | (Element & {
        __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } }
      })
      | null
    const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
      | {
        _s?: Map<
          string,
          { tabs?: Array<{ pathname?: string; markdown?: string; isSaved?: boolean }> }
        >
      }
      | undefined
    const tabs = pinia?._s?.get('editor')?.tabs ?? []
    const normalized = targetPath.toLowerCase()
    const match = tabs.find((tab) => (tab.pathname ?? '').toLowerCase() === normalized)
    return match ? { markdown: match.markdown ?? '', isSaved: Boolean(match.isSaved) } : null
  }, filePath)

test.describe('M4b cross-file batch replace UI & Option A lifecycle', () => {
  let activeApp: ElectronApplication | undefined

  test.afterEach(async() => {
    if (activeApp) {
      await activeApp.close().catch(() => undefined)
      activeApp = undefined
    }
  })

  test('hides batch-replace toggle arrow when no folder is opened', async() => {
    const { app, page } = await launchWithMarkdown('# Single file\n\nneedle value\n', {
      filename: 'single-file-only.md'
    })
    activeApp = app

    await waitForEditor(page)
    await showSidebarPanel(app, page, 'search')
    await expect(page.getByTestId('sidebar-search-input')).toBeVisible()
    await expect(page.getByTestId('batch-replace-toggle-btn')).toHaveCount(0)
    await expectNoRendererErrors(app)
  })

  test('validates invalid regex live, disables replace button, and preserves Option A dirty/undo, sync-saved, snapshot, backlink & EPERM summary', async() => {
    const fixture = createBatchReplaceFixture()
    const launched = await launchElectron([fixture.root])
    activeApp = launched.app
    const { app, page } = launched

    try {
      await waitForWorkspaceReady(page)

      // Open README.md (clean tab) then notes/dirty.md and edit it in Muya to create an unsaved draft
      await openFileInEditor(page, fixture.readmePath)
      await openFileInEditor(page, fixture.dirtyPath)
      await waitForEditor(page)

      const paragraph = page.locator('.mu-container p.mu-paragraph, .editor-component [data-block-kind="paragraph"]').last()
      await paragraph.click()
      await page.keyboard.press('End')
      await page.keyboard.type(' with unsaved edit')
      await expect.poll(
        async() => await readTabState(page, fixture.dirtyPath),
        { timeout: 5000 }
      ).toMatchObject({
        isSaved: false,
        markdown: expect.stringContaining('with unsaved edit')
      })

      const preReplaceDirtyTab = await readTabState(page, fixture.dirtyPath)
      expect(preReplaceDirtyTab?.markdown).toContain('with unsaved edit')
      const diskDirtyBefore = fs.readFileSync(fixture.dirtyPath, 'utf8')

      await showSidebarPanel(app, page, 'search')
      const expandBtn = page.getByTestId('batch-replace-toggle-btn')
      await expect(expandBtn).toBeVisible()
      await expandBtn.click()

      const searchInput = page.getByTestId('sidebar-search-input')
      const replaceInput = page.getByTestId('batch-replace-input')
      await expect(replaceInput).toBeVisible()

      // Invalid regex disables batch replace button with inline error
      await page.locator('.side-bar-search .is-regex').click()
      await searchInput.fill('/(unclosed')
      await expect(page.getByTestId('batch-replace-error')).toBeVisible()
      await expect(page.getByTestId('batch-replace-apply-btn')).toBeDisabled()

      // Switch back to literal mode and enter valid pattern across folder .md/.markdown files
      await page.locator('.side-bar-search .is-regex').click()
      await searchInput.fill('old-target.md')
      await replaceInput.fill('new-target.md')

      await expect(page.getByTestId('batch-replace-results')).toBeVisible({ timeout: 10000 })
      await expect(page.getByTestId('batch-replace-dirty-badge')).toBeVisible()
      // Excluded .git/ignored.md and notes/plain.txt must never appear
      await expect(page.getByTestId('batch-replace-results')).not.toContainText('ignored.md')
      await expect(page.getByTestId('batch-replace-results')).not.toContainText('plain.txt')

      // Uncheck the second match in README.md to verify per-match checkbox granularity
      const readmeCard = page.getByTestId('batch-replace-file-README.md')
      const readmeMatchCheckboxes = readmeCard.locator('.batch-replace-match-row input[type="checkbox"]')
      await expect(readmeMatchCheckboxes).toHaveCount(2)
      await readmeMatchCheckboxes.nth(1).uncheck()
      await expect(page.getByTestId('batch-replace-apply-btn')).toContainText('4')

      // Open confirmation modal -> verify Option A dirty-tab warning & checked protection snapshot box
      await page.getByTestId('batch-replace-apply-btn').click()
      const modal = page.getByTestId('batch-replace-confirm-modal')
      await expect(modal).toBeVisible()
      await expect(modal.getByTestId('batch-replace-dirty-warning')).toContainText('notes/dirty.md')
      const snapshotCheckbox = modal.getByTestId('batch-replace-snapshot-checkbox')
      await expect(snapshotCheckbox).toBeChecked()

      await modal.getByTestId('batch-replace-confirm-btn').click()
      await expect(modal).toBeHidden({ timeout: 10000 })

      // Partial failure summary bar appears for read-only docs/readonly.md and readonly disk bytes stay intact
      await expect(page.getByTestId('batch-replace-outcome-banner')).toBeVisible({ timeout: 10000 })
      await expect(page.getByTestId('batch-replace-outcome-banner')).toContainText('docs/readonly.md')
      expect(fs.readFileSync(fixture.readonlyPath, 'utf8')).toContain('old-target.md')

      // README.md (background clean open tab): first match replaced on disk + synced in memory with zero dirty/reload popup
      const readmeDiskAfter = fs.readFileSync(fixture.readmePath, 'utf8')
      expect(readmeDiskAfter).toContain('See [Old Target](./new-target.md)')
      expect(readmeDiskAfter).toContain('another old-target.md mention')
      await expect.poll(
        async() => await readTabState(page, fixture.readmePath),
        { timeout: 5000 }
      ).toEqual({
        markdown: readmeDiskAfter,
        isSaved: true
      })
      await expect(page.locator('.el-message-box')).toHaveCount(0)

      // notes/dirty.md (Option A): updated in memory & kept dirty; on-disk file stays untouched
      expect(fs.readFileSync(fixture.dirtyPath, 'utf8')).toBe(diskDirtyBefore)
      await expect.poll(
        async() => await readTabState(page, fixture.dirtyPath),
        { timeout: 5000 }
      ).toMatchObject({
        isSaved: false
      })
      const postReplaceDirtyTab = await readTabState(page, fixture.dirtyPath)
      expect(postReplaceDirtyTab?.markdown).toContain('Draft new-target.md paragraph. with unsaved edit')
      await expect(page.locator('.mu-editor, .editor-component[data-inkiva-editor-root="true"]')).toContainText('new-target.md')

      // Ctrl+Z single-step undo reverts batch replace cleanly back to pre-replace dirty draft
      await expectNoRendererErrors(app)
      await page.locator('.mu-container p.mu-paragraph, .editor-component [data-block-kind="paragraph"]').last().click()
      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await page.waitForTimeout(300)
      await expectNoRendererErrors(app)
      await expect(page.locator('.mu-editor, .editor-component[data-inkiva-editor-root="true"]')).toContainText('old-target.md', { timeout: 5000 })

      // docs/unopened.md updated on disk, [Batch Replace] snapshot created, and MarkdownLinkIndex backlink refreshed
      const realUnopenedPath = fs.realpathSync(fixture.unopenedPath)
      expect(fs.readFileSync(fixture.unopenedPath, 'utf8')).toContain('[Guide](../new-target.md)')
      const snapshots = await page.evaluate(
        (target) => window.documentIntelligence.listSnapshots(target),
        realUnopenedPath
      )
      expect(snapshots.some((item) => (item.label ?? '').includes('[Batch Replace]'))).toBe(true)

      await expect.poll(
        async() => {
          const links = await page.evaluate(
            (target) => window.documentIntelligence.getBacklinks(target),
            fixture.newTargetPath
          )
          return links.map((l) => l.sourcePath.toLowerCase())
        },
        { timeout: 8000 }
      ).toContain(fixture.unopenedPath.toLowerCase())

      await expectNoRendererErrors(app)
    } finally {
      fs.chmodSync(fixture.readonlyPath, 0o666)
      fs.rmSync(fixture.root, { recursive: true, force: true })
    }
  })
})
