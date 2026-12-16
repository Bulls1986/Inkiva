import { expect, test } from '@playwright/test'
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, sendIpcToRenderer, setUserPreferences } from './helpers'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test.describe('BL-057: block remote http(s) images and single-tab allow', () => {
  let app: ElectronApplication
  let page: Page
  let server: http.Server
  let tmpDir: string

  test.afterEach(async() => {
    if (app) await app.close()
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }
  })

  test('blocks remote http(s) images with zero outbound requests, allows local images, and supports per-tab allow-once', async() => {
    const requests: string[] = []
    const pngBytes = Buffer.from(TINY_PNG_BASE64, 'base64')

    server = http.createServer((req, res) => {
      requests.push(req.url ?? '')
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.length) })
      res.end(pngBytes)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind local test HTTP server')
    }
    const baseUrl = `http://127.0.0.1:${address.port}`

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl057-e2e-'))
    const localPngPath = path.join(tmpDir, 'local.png')
    await fs.writeFile(localPngPath, pngBytes)

    const mdPath = path.join(tmpDir, 'privacy-test.md')
    const markdown = [
      '# BL-057 Privacy Test',
      '',
      `![remote-md](${baseUrl}/md.png)`,
      '',
      `<img src="${baseUrl}/inline.png" alt="remote-inline" />`,
      '',
      '![local-img](./local.png)',
      ''
    ].join('\n')
    await fs.writeFile(mdPath, markdown, 'utf8')

    const launched = await launchWithMarkdown('# Init\n', { suppressErrorDialog: true })
    app = launched.app
    page = launched.page

    await setUserPreferences(page, { blockRemoteImages: true })

    await page.evaluate((targetPath) => {
      window.electron.ipcRenderer.send('mt::open-file', targetPath, {})
    }, mdPath)

    await expect(page.locator('.editor-wrapper')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('[data-testid="remote-image-placeholder"]')).toHaveCount(2, {
      timeout: 10000
    })
    await expect(page.locator('[data-testid="remote-image-blocked-banner"]')).toBeVisible({
      timeout: 10000
    })

    // Local image must still render normally
    const localImg = page.locator('.editor-wrapper img[src*="local.png"]')
    await expect(localImg).toHaveCount(1, { timeout: 10000 })
    await expect
      .poll(async() => localImg.evaluate((el: HTMLImageElement) => el.naturalWidth), {
        timeout: 10000
      })
      .toBeGreaterThan(0)

    // Zero outbound HTTP requests were sent
    expect(requests).toEqual([])

    // Dismiss banner -> status bar capsule appears -> click capsule to reopen banner
    await page.locator('[data-testid="remote-image-banner-dismiss-btn"]').click()
    await expect(page.locator('[data-testid="remote-image-blocked-banner"]')).toHaveCount(0, {
      timeout: 5000
    })
    const statusPill = page.locator('[data-testid="statusbar-remote-image-pill"]')
    await expect(statusPill).toBeVisible({ timeout: 5000 })
    await statusPill.click()
    await expect(page.locator('[data-testid="remote-image-blocked-banner"]')).toBeVisible({
      timeout: 5000
    })

    // Click "Allow remote images for this session" -> reversible allowed banner appears
    await page.locator('[data-testid="remote-image-allow-once-btn"]').click()

    await expect(page.locator('[data-testid="remote-image-blocked-banner"]')).toHaveCount(0, {
      timeout: 10000
    })
    await expect(page.locator('[data-testid="remote-image-allowed-banner"]')).toBeVisible({
      timeout: 10000
    })
    await expect(page.locator('[data-testid="remote-image-placeholder"]')).toHaveCount(0, {
      timeout: 10000
    })
    await expect
      .poll(() => requests.length, { timeout: 10000 })
      .toBeGreaterThanOrEqual(2)

    // Restore blocking from the reversible allowed banner
    await page.locator('[data-testid="remote-image-restore-block-btn"]').click()
    await expect(page.locator('[data-testid="remote-image-allowed-banner"]')).toHaveCount(0, {
      timeout: 10000
    })
    await expect(page.locator('[data-testid="remote-image-blocked-banner"]')).toBeVisible({
      timeout: 10000
    })
    await expect(page.locator('[data-testid="remote-image-placeholder"]')).toHaveCount(2, {
      timeout: 10000
    })

    // Allow again before testing tab close/reopen
    await page.locator('[data-testid="remote-image-allow-once-btn"]').click()
    await expect(page.locator('[data-testid="remote-image-allowed-banner"]')).toBeVisible({
      timeout: 10000
    })

    // Markdown file on disk must remain untouched
    expect(await fs.readFile(mdPath, 'utf8')).toBe(markdown)

    // Close tab and reopen: blocking must be restored
    const countAfterAllow = requests.length
    await expect(page.locator('.tabs-container > li')).toHaveCount(2, { timeout: 5000 })
    await sendIpcToRenderer(app, 'mt::editor-close-tab')
    await expect(page.locator('.tabs-container > li')).toHaveCount(1, { timeout: 5000 })

    await page.evaluate((targetPath) => {
      window.electron.ipcRenderer.send('mt::open-file', targetPath, {})
    }, mdPath)

    await expect(page.locator('[data-testid="remote-image-placeholder"]')).toHaveCount(2, {
      timeout: 10000
    })
    await expect(page.locator('[data-testid="remote-image-blocked-banner"]')).toBeVisible({
      timeout: 10000
    })
    expect(requests.length).toBe(countAfterAllow)
  })
})
