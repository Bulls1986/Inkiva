import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, waitForEditor, waitForMenuReady } from './helpers'

// Checklist 122 — integration coverage for the Phase G "G1" blocker: a
// relative-path image (`![](assets/cat.png)`) in a saved document must resolve
// to a DIRNAME-anchored `inkiva-media://local?path=...` URL so Chromium can
// load it off disk with `webSecurity: true`. This spec drives the REAL built
// Electron app: it saves a doc next to a sibling `assets/cat.png`, opens it
// (so the renderer populates `window.DIRNAME` from the document directory),
// and asserts the rendered `<img>` loads cleanly with an anchored local media
// URL pointing to `<docDir>/assets/cat.png`.

// A 1x1 transparent PNG so image loading resolves (the engine swaps the wrapper
// to `.mu-image-success` only when the file actually loads off disk).
const ONE_BY_ONE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const createdDirs: string[] = []

const writeDocWithRelativeImage = (): { docPath: string; docDir: string } => {
  const docDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-e2e-relimg-'))
  createdDirs.push(docDir)
  const assetsDir = path.join(docDir, 'assets')
  fs.mkdirSync(assetsDir, { recursive: true })
  fs.writeFileSync(path.join(assetsDir, 'cat.png'), Buffer.from(ONE_BY_ONE_PNG_BASE64, 'base64'))
  const docPath = path.join(docDir, 'note.md')
  fs.writeFileSync(docPath, '![a cat](assets/cat.png)\n', 'utf-8')
  return { docPath, docDir }
}

const decodeLocalMediaPath = (rawSrc: string): string => {
  const parsed = new URL(rawSrc)
  expect(parsed.protocol).toBe('inkiva-media:')
  expect(parsed.hostname).toBe('local')
  const decoded = parsed.searchParams.get('path')
  expect(decoded).toBeTruthy()
  return (decoded as string).replace(/\\/g, '/')
}

test.describe('Relative-path image resolves to a DIRNAME-anchored inkiva-media:// URL', () => {
  let app: ElectronApplication | null = null
  let page: Page
  let docDir: string

  test.beforeAll(async() => {
    const written = writeDocWithRelativeImage()
    docDir = written.docDir
    const launched = await launchElectron([written.docPath])
    app = launched.app
    page = launched.page
    await waitForEditor(page)
    await waitForMenuReady(app)
  })

  test.afterAll(async() => {
    if (app) await app.close()
    for (const dir of createdDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    }
  })

  test('window.DIRNAME tracks the opened document directory', async() => {
    // The renderer populates window.DIRNAME from the open file's dirname; the
    // engine reads it to anchor relative image paths.
    await expect
      .poll(async() => page.evaluate(() => window.DIRNAME), { timeout: 10000 })
      .toBeTruthy()
    const dirname = await page.evaluate(() => window.DIRNAME)
    expect(dirname.replace(/\\/g, '/')).toBe(docDir.replace(/\\/g, '/'))
  })

  test('renders a loaded <img> whose src is inkiva-media://local?path=<docDir>/assets/cat.png', async() => {
    const imgLocator = page.locator('.editor-component .mu-image-container img')
    await imgLocator.first().waitFor({ state: 'attached', timeout: 10000 })

    // Wait for image load to settle: a successful off-disk load swaps the
    // wrapper to `.mu-image-success` and populates naturalWidth > 0.
    await expect
      .poll(async() => page.locator('.editor-component .mu-inline-image.mu-image-success').count(), {
        timeout: 10000
      })
      .toBeGreaterThanOrEqual(1)

    const loaded = await imgLocator.first().evaluate((el) => {
      const img = el as HTMLImageElement
      return img.complete && img.naturalWidth > 0
    })
    expect(loaded).toBe(true)

    const src = await imgLocator.first().getAttribute('src')
    expect(src).not.toBeNull()
    const value = src as string

    // Must use the read-only inkiva-media://local?path=... protocol under webSecurity: true.
    expect(value.startsWith('inkiva-media://local?path=')).toBe(true)
    expect(value).not.toContain('file://')

    const decodedPath = decodeLocalMediaPath(value)
    expect(decodedPath.endsWith('assets/cat.png')).toBe(true)
    expect(decodedPath).toBe(`${docDir.replace(/\\/g, '/')}/assets/cat.png`)
  })

  test('the anchored inkiva-media:// URL points at a file that exists on disk', async() => {
    const src = await page
      .locator('.editor-component .mu-image-container img')
      .first()
      .getAttribute('src')
    expect(src).not.toBeNull()
    const onDiskPath = decodeLocalMediaPath(src as string)
    expect(fs.existsSync(onDiskPath)).toBe(true)
    expect(onDiskPath).toBe(path.join(docDir, 'assets', 'cat.png').replace(/\\/g, '/'))
  })
})
