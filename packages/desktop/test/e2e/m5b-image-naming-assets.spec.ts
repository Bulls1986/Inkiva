import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchElectron, launchWithMarkdown, waitForEditor } from './helpers'

const ONE_BY_ONE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const HASH8_TOKEN = '$' + '{hash8}'
const EXPECTED_DEFAULT_TEMPLATE = 'image-$' + '{timestamp}'

const openSettingsImageTab = async(
  app: ElectronApplication,
  page: Page
): Promise<Page> => {
  const settingsPromise = app.waitForEvent('window')
  await page.evaluate(() => {
    window.electron.ipcRenderer.send('mt::open-setting-window')
  })
  const settingsPage = await settingsPromise
  await settingsPage.waitForSelector('.pref-container', { state: 'attached', timeout: 15000 })
  await settingsPage
    .locator('.pref-sidebar .item')
    .filter({ hasText: /图片|Image/ })
    .click()
  await settingsPage.locator('[data-testid="image-naming-settings"]').waitFor({
    state: 'visible',
    timeout: 10000
  })
  return settingsPage
}

test.describe('M5b: Paste image naming rules & .assets rename linkage guard', () => {
  test('Settings -> Image naming controls configure template/chips, update live preview, and collide safely (-2)', async() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-e2e-m5b-naming-'))
    let app: ElectronApplication | null = null

    try {
      const launched = await launchWithMarkdown('# Release Guide\n\nBody.\n')
      app = launched.app
      const { page } = launched

      const settingsPage = await openSettingsImageTab(app, page)
      const templateInput = settingsPage.locator('[data-testid="image-naming-template-input"]')
      const livePreview = settingsPage.locator('[data-testid="image-naming-live-preview"]')

      await expect(templateInput).toHaveValue(EXPECTED_DEFAULT_TEMPLATE)
      await expect(livePreview).toContainText('image-')
      await expect(livePreview).toContainText('.png')

      // Click hash8 chip & verify template and sanitized live preview update
      await settingsPage.locator(`[data-testid="image-naming-chip-${HASH8_TOKEN}"]`).click()
      await expect(templateInput).toHaveValue(`${EXPECTED_DEFAULT_TEMPLATE}-${HASH8_TOKEN}`)
      await expect(livePreview).toContainText('a4f9c21e.png')

      // Fill malicious traversal + illegal characters and verify sanitization in live preview
      await templateInput.fill('../../bad<img?:name|test')
      await expect(livePreview).not.toContainText('..')
      await expect(livePreview).not.toContainText('/')
      await expect(livePreview).not.toContainText('\\')
      await expect(livePreview).toContainText('.png')

      await settingsPage.close()

      // Verify exclusive wx image save collision handling (-2, -3) & bounding via preload bridge
      const assetsDir = path.join(root, 'doc.assets')
      const saved = await page.evaluate(
        async({ outputDir, pngB64 }) => {
          const binary = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0))
          const first = await window.fileUtils.saveImageUnique({
            outputDir,
            baseName: '../../shot:1',
            ext: '.png',
            data: binary
          })
          const second = await window.fileUtils.saveImageUnique({
            outputDir,
            baseName: '../../shot:1',
            ext: '.png',
            data: binary
          })
          return { first, second }
        },
        { outputDir: assetsDir, pngB64: ONE_BY_ONE_PNG_BASE64 }
      )

      expect(saved.first.fileName).toBe('shot-1.png')
      expect(saved.second.fileName).toBe('shot-1-2.png')
      expect(fs.realpathSync(path.dirname(path.resolve(saved.first.filePath)))).toBe(
        fs.realpathSync(path.resolve(assetsDir))
      )
      expect(fs.existsSync(saved.first.filePath)).toBe(true)
      expect(fs.existsSync(saved.second.filePath)).toBe(true)
    } finally {
      if (app) await app.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('Exclusive .assets rename renames companion folder, rewrites doc image links, and renders loaded image', async() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-e2e-m5b-exclusive-'))
    const docBefore = path.join(root, 'guide.md')
    const docAfter = path.join(root, 'release-guide.md')
    const assetsBefore = path.join(root, 'guide.assets')
    const assetsAfter = path.join(root, 'release-guide.assets')
    fs.mkdirSync(assetsBefore, { recursive: true })
    fs.writeFileSync(
      path.join(assetsBefore, 'diagram.png'),
      Buffer.from(ONE_BY_ONE_PNG_BASE64, 'base64')
    )
    fs.writeFileSync(docBefore, '# Guide\n\n![diagram](./guide.assets/diagram.png)\n', 'utf8')

    let app: ElectronApplication | null = null
    try {
      const launched = await launchElectron([root, docBefore])
      app = launched.app
      const { page } = launched
      await waitForEditor(page)

      // Trigger active tab rename via Pinia editor store
      await page.evaluate(() => {
        const rootEl = document.querySelector('#app') as Element & {
          __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } }
        }
        const pinia = rootEl.__vue_app__?.config?.globalProperties?.$pinia as {
          _s?: Map<string, { RENAME: (name: string) => void }>
        }
        void pinia?._s?.get('editor')?.RENAME('release-guide.md')
      })

      const dialog = page.locator('[data-testid="assets-rename-dialog"]')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      const toggle = page.locator('[data-testid="assets-rename-toggle"]')
      await expect(toggle).toBeEnabled()
      await expect(toggle).toBeChecked()

      await page.locator('[data-testid="assets-rename-confirm"]').click()
      await expect(dialog).toBeHidden({ timeout: 10000 })

      await expect.poll(() => fs.existsSync(assetsAfter), { timeout: 10000 }).toBe(true)
      await expect.poll(() => fs.existsSync(docAfter), { timeout: 10000 }).toBe(true)
      await expect
        .poll(() => fs.readFileSync(docAfter, 'utf8'), { timeout: 10000 })
        .toContain('./release-guide.assets/diagram.png')
      expect(fs.existsSync(assetsBefore)).toBe(false)
      expect(fs.existsSync(docBefore)).toBe(false)

      // Image in the active tab must load cleanly after path rewrite
      await expect
        .poll(async() => page.locator('.editor-component .mu-inline-image.mu-image-success').count(), {
          timeout: 10000
        })
        .toBeGreaterThanOrEqual(1)
    } finally {
      if (app) await app.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('Shared .assets rename locks companion directory toggle, lists referencing docs, and leaves shared .assets untouched', async() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-e2e-m5b-shared-'))
    const docA = path.join(root, 'shared-doc.md')
    const docAfter = path.join(root, 'renamed-doc.md')
    const docB = path.join(root, 'overview.md')
    const assetsDir = path.join(root, 'shared-doc.assets')
    fs.mkdirSync(assetsDir, { recursive: true })
    fs.writeFileSync(
      path.join(assetsDir, 'pic.png'),
      Buffer.from(ONE_BY_ONE_PNG_BASE64, 'base64')
    )
    fs.writeFileSync(docA, '![pic](./shared-doc.assets/pic.png)\n', 'utf8')
    fs.writeFileSync(docB, '![also](./shared-doc.assets/pic.png)\n', 'utf8')

    let app: ElectronApplication | null = null
    try {
      const launched = await launchElectron([root, docA])
      app = launched.app
      const { page } = launched
      await waitForEditor(page)

      await page.evaluate(() => {
        const rootEl = document.querySelector('#app') as Element & {
          __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } }
        }
        const pinia = rootEl.__vue_app__?.config?.globalProperties?.$pinia as {
          _s?: Map<string, { RENAME: (name: string) => void }>
        }
        void pinia?._s?.get('editor')?.RENAME('renamed-doc.md')
      })

      const dialog = page.locator('[data-testid="assets-rename-dialog"]')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      const toggle = page.locator('[data-testid="assets-rename-toggle"]')
      await expect(toggle).toBeDisabled()
      await expect(toggle).not.toBeChecked()
      await expect(page.locator('[data-testid="assets-rename-shared-list"]')).toContainText('overview.md')

      await page.locator('[data-testid="assets-rename-confirm"]').click()
      await expect(dialog).toBeHidden({ timeout: 10000 })

      await expect.poll(() => fs.existsSync(docAfter), { timeout: 10000 }).toBe(true)
      expect(fs.existsSync(assetsDir)).toBe(true)
      expect(fs.existsSync(path.join(root, 'renamed-doc.assets'))).toBe(false)
      expect(fs.readFileSync(docAfter, 'utf8')).toContain('./shared-doc.assets/pic.png')
    } finally {
      if (app) await app.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
