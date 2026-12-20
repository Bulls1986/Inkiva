import { expect, test } from '@playwright/test'
import * as fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  expectNoRendererErrors,
  getMarkdownContent,
  launchElectron,
  launchWithMarkdown,
  sendIpcToRenderer,
  showSidebarPanel,
  waitForEditor,
  waitForMenuReady
} from './helpers'

// Merged from v06-backlink-navigation.spec.ts
test.describe('V06: backlink navigation', () => {
  test('V06-05: unopened workspace backlinks show in the existing sidebar and open their source', async() => {
    const { app, page, filePath } = await launchWithMarkdown('# Target\n', {
      suppressErrorDialog: true
    })
    const root = path.dirname(filePath)
    const sourcePath = path.join(root, 'backlink-source.md')
    const destination = './' + path.basename(filePath)
    const sourceMarkdown = '[first](' + destination + ') and [second](' + destination + ')'
    fs.writeFileSync(sourcePath, sourceMarkdown)

    try {
      const scan = await page.evaluate(
        (workspace) => window.documentIntelligence.indexWorkspace(workspace), root
      )
      expect(scan.complete).toBe(true)
      const indexed = await page.evaluate(
        (target) => window.documentIntelligence.getBacklinks(target), filePath
      )
      expect(indexed.map(({ label, column }) => ({ label, column }))).toEqual([
        { label: 'first', column: 0 },
        { label: 'second', column: sourceMarkdown.indexOf('[second]') }
      ])

      await sendIpcToRenderer(app, 'mt::open-local-history')
      const panel = page.locator('.document-intelligence')
      await expect(panel).toBeVisible()
      await panel.getByTestId('document-intelligence-tab-links').click()
      await panel.locator('.document-intelligence__header button').click()

      const references = panel.locator('.document-intelligence__section').first()
        .locator('.document-intelligence__item')
      await expect(references).toHaveCount(2)
      await expect(references.nth(1)).toContainText('second')
      await references.nth(1).click()

      const isInkivaya = (await page.locator('[data-inkiva-kernel="inkivaya"]').count()) > 0
      await expect(page.locator(isInkivaya ? 'a.mu-link' : 'span.mu-link')).toHaveCount(2)
      await expectNoRendererErrors(app)
    } finally {
      await app.close()
      fs.rmSync(sourcePath, { force: true })
    }
  })
})

// Merged from v06-broken-link-repair.spec.ts
test.describe('V06: broken link repair', () => {
  test('V06-07 / LINK-AC13: locate broken source, cancel without changes, repair one link, one Undo', async() => {
    const root = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'inkiva-v06-07-'))
    const source = path.join(root, 'guide.md')
    const before = '[valid](./valid.md) and [broken](./missing.md)'
    await fsPromises.writeFile(source, before)
    await fsPromises.writeFile(path.join(root, 'valid.md'), '# Valid')
    const { app, page } = await launchElectron([source], { waitForReady: false })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await app.evaluate(({ BrowserWindow }, pathname) => {
        BrowserWindow.getAllWindows()[0].webContents.send('mt::open-directory', pathname)
      }, root)
      await expect.poll(() => page.evaluate(() =>
        window.documentIntelligence.getBrokenMarkdownLinks()
      )).toMatchObject({ complete: true, stale: false })
      await sendIpcToRenderer(app, 'mt::open-local-history')
      const panel = page.locator('.document-intelligence')
      await expect(panel).toBeVisible()
      await panel.getByTestId('document-intelligence-tab-links').click()
      const brokenRow = panel.getByTestId('broken-link-row')
      await expect(brokenRow).toHaveCount(1)
      await expect(brokenRow).toContainText('missing.md')
      await brokenRow.getByTestId('broken-link-locate').click()
      const isInkivaya = (await page.locator('[data-inkiva-kernel="inkivaya"]').count()) > 0
      await expect(page.locator(isInkivaya ? 'a.mu-link' : 'span.mu-link')).toHaveCount(2)
      await brokenRow.getByTestId('broken-link-repair').click()
      await expect(page.locator('.ag-link-completion-dialog')).toBeVisible()
      const input = page.locator('.ag-link-completion-input')
      await expect(input).toHaveValue('./missing.md')
      await input.press('Escape')
      await input.press('Escape')
      await expect(page.locator('.ag-link-completion-dialog')).not.toBeVisible()
      expect((await getMarkdownContent(page, app)).trim()).toBe(before)

      await brokenRow.getByTestId('broken-link-repair').click()
      await expect(page.locator('.ag-link-completion-dialog')).toBeVisible()
      await input.fill('./valid.md')
      await page.locator('.ag-link-completion-dialog .el-dialog__footer .el-button--primary').click()
      await expect.poll(async() => (await getMarkdownContent(page, app)).trim())
        .toBe('[valid](./valid.md) and [broken](./valid.md)')
      await expect(brokenRow).toHaveCount(0)
      await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
      await expect.poll(async() => (await getMarkdownContent(page, app)).trim()).toBe(before)
      await expect(brokenRow).toHaveCount(1)
    } finally {
      await app.close()
      await fsPromises.rm(root, { recursive: true, force: true })
    }
  })
})

// Merged from v06-outline-keyboard.spec.ts (shares one Electron launch for read-only outline tests)
test.describe.serial('V06: outline keyboard', () => {
  const HEADING_COUNT = 340
  const DOCUMENT = Array.from({ length: HEADING_COUNT }, (_, index) =>
    `# Topic ${index + 1}\n\nParagraph ${index + 1}\n`
  ).join('\n')

  let app: Awaited<ReturnType<typeof launchWithMarkdown>>['app']
  let page: Awaited<ReturnType<typeof launchWithMarkdown>>['page']

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(DOCUMENT, {
      filename: 'outline-large-keyboard.md',
      waitForEditorTimeout: 60000
    })
    app = launched.app
    page = launched.page
    await waitForEditor(page)
    await showSidebarPanel(app, page, 'toc')
    await expect(page.locator('.toc-virtualized-tree[role="tree"]')).toBeVisible()
  })

  test.afterAll(async() => {
    await app?.close()
  })

  test.beforeEach(async() => {
    const outline = page.locator('.toc-virtualized-tree[role="tree"]')
    await outline.focus()
    await page.keyboard.press('Home')
    await page.locator('.editor-component').evaluate((el) => { el.scrollTop = 0 })
    await page.locator('[data-testid="toc-collapse-all"]').focus()
  })

  test('V06-09: large outline keyboard focus, deep reveal and explicit navigation', async() => {
    const outline = page.locator('.toc-virtualized-tree[role="tree"]')
    // The stable tree owns DOM focus across virtual window remounts;
    // aria-activedescendant identifies the one logical heading in its window.
    const currentItem = () => page.locator('.toc-virtualized-tree [role="treeitem"][data-focused="true"]')
    const editorScroll = page.locator('.editor-component')
    const before = await editorScroll.evaluate((el) => el.scrollTop)

    // Actual keyboard entry must expose exactly one Tab stop, not rely on
    // Playwright's programmatic focus of an otherwise unreachable item.
    await page.locator('[data-testid="toc-collapse-all"]').focus()
    await page.keyboard.press('Tab')
    await expect(outline).toBeFocused()
    await expect(currentItem()).toHaveAttribute('aria-label', 'Topic 1')
    await page.keyboard.press('ArrowDown')
    await expect(currentItem()).toContainText('Topic 2')
    expect(await editorScroll.evaluate((el) => el.scrollTop)).toBe(before)

    await page.keyboard.press('End')
    await expect(currentItem()).toContainText(`Topic ${HEADING_COUNT}`)
    await expect(currentItem()).toBeInViewport()
    await expect(outline).toBeFocused()
    expect(await outline.getAttribute('aria-activedescendant'))
      .toBe(await currentItem().getAttribute('id'))
    expect(await editorScroll.evaluate((el) => el.scrollTop)).toBe(before)

    await page.keyboard.press('Home')
    await expect(currentItem()).toContainText('Topic 1')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await expect.poll(() => editorScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(before)
  })

  test('BL-013: clicking an outline item then pressing End focuses the real last item and keeps keyboard navigation', async() => {
    const outline = page.locator('.toc-virtualized-tree[role="tree"]')
    const currentItem = () => page.locator('.toc-virtualized-tree [role="treeitem"][data-focused="true"]')

    // Click an outline row directly (no Tab entry) like a real user, then press End.
    await page.locator('.toc-virtualized-tree .el-tree-node__content').first().click()
    await expect(outline).toBeFocused()
    await expect(currentItem()).toContainText('Topic 1')

    await page.keyboard.press('End')
    await expect(outline).toBeFocused()
    await expect(currentItem()).toContainText(`Topic ${HEADING_COUNT}`)
    await expect(currentItem()).toBeInViewport()
    expect(await outline.getAttribute('aria-activedescendant'))
      .toBe(await currentItem().getAttribute('id'))

    // Keyboard navigation must continue smoothly from the last item.
    await page.keyboard.press('ArrowUp')
    await expect(currentItem()).toContainText(`Topic ${HEADING_COUNT - 1}`)

    const editorScroll = page.locator('.editor-component')
    const beforeEnter = await editorScroll.evaluate((el) => el.scrollTop)
    await page.keyboard.press('Enter')
    await expect.poll(() => editorScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(beforeEnter)
  })
})

// Merged from v06-rename-repair.spec.ts
test.describe('V06: rename repair', () => {
  test('V06-08 / LINK-AC14-15: real moved-file link repair through the main service retains recovery', async() => {
    const root = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'inkiva-v06-08-e2e-'))
    const notes = path.join(root, 'notes')
    const archive = path.join(root, 'archive')
    const fromPath = path.join(notes, 'current.md')
    const toPath = path.join(archive, 'current.md')
    const before = '[Guide](./guide.md) and [Web](https://example.com/)'
    const after = '[Guide](../notes/guide.md) and [Web](https://example.com/)'
    await fsPromises.mkdir(notes)
    await fsPromises.mkdir(archive)
    await fsPromises.writeFile(path.join(notes, 'guide.md'), '# Guide')
    await fsPromises.writeFile(fromPath, before)
    const { app, page } = await launchElectron([fromPath])
    try {
      await waitForEditor(page)
      await fsPromises.rename(fromPath, toPath)

      const plan = await page.evaluate(async(input) =>
        window.documentIntelligence.prepareRenameRepair({
          ...input,
          includeResources: true,
          documents: [{ pathname: input.fromPath, markdown: input.markdown }]
        }),
      { fromPath, toPath, markdown: before })

      expect(plan.changes).toHaveLength(1)
      expect(plan.linkCount).toBe(1)
      const keep = await page.evaluate(async(planInput) =>
        window.documentIntelligence.applyRenameRepair({ plan: planInput, decision: 'keep' }),
      plan)
      expect(keep).toEqual({ decision: 'keep', updatedPaths: [] })
      expect(await fsPromises.readFile(toPath, 'utf8')).toBe(before)

      const cancel = await page.evaluate(async(planInput) =>
        window.documentIntelligence.applyRenameRepair({ plan: planInput, decision: 'cancel' }),
      plan)
      expect(cancel).toEqual({ decision: 'cancel', updatedPaths: [] })
      expect(await fsPromises.readFile(toPath, 'utf8')).toBe(before)

      const updated = await page.evaluate(async(planInput) =>
        window.documentIntelligence.applyRenameRepair({ plan: planInput, decision: 'update' }),
      plan)
      expect(updated.decision).toBe('update')
      expect(updated.outcome).toBeUndefined()
      await expect.poll(() => fsPromises.readFile(toPath, 'utf8')).toBe(after)

      const snapshots = await page.evaluate(async(filePath) =>
        window.documentIntelligence.listSnapshots(filePath), toPath)
      expect(snapshots.length).toBeGreaterThan(0)
      const recovered = await page.evaluate(async({ filePath, id }) =>
        window.documentIntelligence.getSnapshot(filePath, id), {
        filePath: toPath,
        id: snapshots[0]!.id
      })
      expect(recovered?.content).toBe(before)
    } finally {
      await app.close()
      await fsPromises.rm(root, { recursive: true, force: true })
    }
  })
})
