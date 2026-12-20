import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeSelfContainedHtmlFile } from '../../../src/main/htmlExport/selfContainedHtml'
import { createPartitionRequestRouter } from '../../../src/main/pdfPreview/isolatedPrintShell'
import {
  createRemoteImageGuard,
  shouldBlockRemoteImageRequest
} from '../../../src/main/remoteImageGuard'
import { countRemoteImagesInMarkdown } from '../../../src/renderer/src/components/exportSettings/htmlInspect'

const desktopRoot = path.resolve(__dirname, '../../..')

describe('BL-057: remoteImageGuard & isolatedPrintShell network blocking', () => {
  it('blocks http(s) image requests when blockRemoteImages is true and allows local/data/blob protocols', () => {
    expect(
      shouldBlockRemoteImageRequest({
        url: 'https://example.com/banner.png',
        resourceType: 'image',
        blockRemoteImages: true,
        isTemporarilyAllowed: false
      })
    ).toBe(true)

    expect(
      shouldBlockRemoteImageRequest({
        url: 'http://127.0.0.1:43210/spy.png',
        resourceType: 'image',
        pageUrl: 'file:///app/index.html',
        blockRemoteImages: true,
        isTemporarilyAllowed: false
      })
    ).toBe(true)

    expect(
      shouldBlockRemoteImageRequest({
        url: 'file:///Users/test/image.png',
        resourceType: 'image',
        blockRemoteImages: true,
        isTemporarilyAllowed: false
      })
    ).toBe(false)

    expect(
      shouldBlockRemoteImageRequest({
        url: 'data:image/png;base64,iVBORw0KGgo=',
        resourceType: 'image',
        blockRemoteImages: true,
        isTemporarilyAllowed: false
      })
    ).toBe(false)
  })

  it('enforces per-tab temporary allow isolation and restores blocking on tab switch or close', () => {
    let blockPref = true
    let capturedBeforeRequest:
      | ((details: { webContentsId?: number, url: string, resourceType?: string }, cb: (res: { cancel: boolean }) => void) => void)
      | null = null

    const guard = createRemoteImageGuard({
      getBlockRemoteImages: () => blockPref,
      getPageUrl: () => 'file:///app/index.html'
    })

    guard.attachToSession({
      webRequest: {
        onBeforeRequest: (cb) => {
          capturedBeforeRequest = cb
        }
      }
    })

    const probe = (webContentsId: number, url: string): boolean => {
      let cancelled = false
      capturedBeforeRequest?.({ webContentsId, url, resourceType: 'image' }, (res) => {
        cancelled = res.cancel
      })
      return cancelled
    }

    guard.setActiveTab(10, 'tab-a')
    expect(probe(10, 'https://example.com/a.png')).toBe(true)

    // Allow only tab-a
    guard.setTabAllowed(10, 'tab-a', true)
    expect(probe(10, 'https://example.com/a.png')).toBe(false)

    // Switching to tab-b restores blocking
    guard.setActiveTab(10, 'tab-b')
    expect(probe(10, 'https://example.com/b.png')).toBe(true)

    // Closing tab-a and reopening (same or new id) restores blocking
    guard.setActiveTab(10, 'tab-a')
    expect(probe(10, 'https://example.com/a.png')).toBe(false)
    guard.revokeTab(10, 'tab-a')
    expect(probe(10, 'https://example.com/a.png')).toBe(true)

    // When preference is off, requests are allowed
    blockPref = false
    expect(probe(10, 'https://example.com/a.png')).toBe(false)
  })

  it('blocks http(s) requests in isolatedPrintShell when blockRemoteImages is true', () => {
    let onBeforeRequestCb:
      | ((details: { webContentsId?: number, url: string }, cb: (res: { cancel: boolean }) => void) => void)
      | null = null

    const router = createPartitionRequestRouter({
      webRequest: {
        onBeforeRequest: (cb) => {
          onBeforeRequestCb = cb
        },
        onCompleted: () => {},
        onErrorOccurred: () => {}
      }
    })

    const reg = router.register(42, new Set(['/tmp/local.png']), '/tmp/shell.html', {
      blockRemoteImages: true
    })

    expect(router.isUrlAuthorized(42, 'https://example.com/remote.png')).toBe(false)
    expect(router.isUrlAuthorized(42, 'file:///tmp/local.png')).toBe(true)

    let cancelled = false
    const handler = onBeforeRequestCb as
      | ((details: { webContentsId?: number, url: string }, cb: (res: { cancel: boolean }) => void) => void)
      | null
    handler?.({ webContentsId: 42, url: 'https://example.com/remote.png' }, (res) => {
      cancelled = res.cancel
    })
    expect(cancelled).toBe(true)
    reg.dispose()
  })

  it('does not block non-image resource types or when blockRemoteImages is false', () => {
    expect(
      shouldBlockRemoteImageRequest({
        url: 'https://example.com/app.js',
        resourceType: 'script',
        blockRemoteImages: true,
        isTemporarilyAllowed: false
      })
    ).toBe(false)

    expect(
      shouldBlockRemoteImageRequest({
        url: 'https://example.com/banner.png',
        resourceType: 'image',
        blockRemoteImages: false,
        isTemporarilyAllowed: false
      })
    ).toBe(false)

    expect(
      shouldBlockRemoteImageRequest({
        url: 'https://example.com/banner.png',
        resourceType: 'image',
        blockRemoteImages: true,
        isTemporarilyAllowed: true
      })
    ).toBe(false)
  })

  it('registers blockRemoteImages default=false in preference schema and static defaults', () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'src/main/preferences/schema.json'), 'utf8')
    )
    const staticPref = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'static/preference.json'), 'utf8')
    )

    expect(schema.blockRemoteImages?.description).toMatch(/^General--/)
    expect(schema.blockRemoteImages?.type).toBe('boolean')
    expect(schema.blockRemoteImages?.default).toBe(false)
    expect(staticPref.blockRemoteImages).toBe(false)

    const en = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'static/locales/en.json'), 'utf8')
    )
    const zh = JSON.parse(
      fs.readFileSync(path.join(desktopRoot, 'static/locales/zh-CN.json'), 'utf8')
    )
    expect(en.preferences?.general?.privacy?.blockRemoteImages).toBeTruthy()
    expect(zh.preferences?.general?.privacy?.blockRemoteImages).toBeTruthy()
    expect(en.editor?.remoteImagesBlocked?.allowOnce).toBeTruthy()
    expect(zh.editor?.remoteImagesBlocked?.allowOnce).toBeTruthy()
    expect(en.editor?.remoteImagesBlocked?.restoreBlock).toBeTruthy()
    expect(zh.editor?.remoteImagesBlocked?.restoreBlock).toBeTruthy()
    expect(en.statusBar?.remoteImagesBlockedPill).toBeTruthy()
    expect(zh.statusBar?.remoteImagesBlockedPill).toBeTruthy()
    expect(en.exportSettings?.remoteImagesBlocked?.continueWithPlaceholders).toBeTruthy()
    expect(zh.exportSettings?.remoteImagesBlocked?.continueWithPlaceholders).toBeTruthy()
  })

  it('wires general privacy preference, reversible top banner, statusbar pill, and export prompt controls', () => {
    const generalPref = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/prefComponents/general/index.vue'),
      'utf8'
    )
    const sideBarConfig = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/prefComponents/sideBar/config.ts'),
      'utf8'
    )
    const routerIndex = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/router/index.ts'),
      'utf8'
    )
    const editorWithTabs = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/index.vue'),
      'utf8'
    )
    const statusBar = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/statusBar/EditorStatusBar.vue'),
      'utf8'
    )
    const exportSettings = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/exportSettings/index.vue'),
      'utf8'
    )

    expect(generalPref).toContain('pref-block-remote-images-toggle')
    expect(sideBarConfig).not.toContain("label: 'privacy'")
    expect(routerIndex).not.toContain("name: 'privacy'")
    expect(editorWithTabs).toContain('remote-image-blocked-banner')
    expect(editorWithTabs).toContain('remote-image-allow-once-btn')
    expect(editorWithTabs).toContain('remote-image-allowed-banner')
    expect(editorWithTabs).toContain('remote-image-restore-block-btn')
    expect(editorWithTabs).toContain('remote-image-banner-dismiss-btn')
    expect(statusBar).toContain('statusbar-remote-image-pill')
    expect(exportSettings).toContain('pdf-remote-image-warning')
    expect(exportSettings).toContain('remote-image-continue-btn')
    expect(exportSettings).toContain('remote-image-action-btn')
    expect(exportSettings).toContain('.remote-warn-btn')
    expect(exportSettings).toContain('countRemoteImagesInMarkdown')

    const splitPane = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/SplitSecondaryEditorPane.vue'),
      'utf8'
    )
    const splitController = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/components/editorWithTabs/splitSecondaryPaneController.ts'),
      'utf8'
    )
    const muyaAdapter = fs.readFileSync(
      path.join(desktopRoot, 'src/renderer/src/editor/MuyaHostAdapter.ts'),
      'utf8'
    )
    expect(splitPane).toContain('isRemoteImageBlockedForTab')
    expect(splitPane).toContain('recordBlockedRemoteImage')
    expect(splitPane).toContain('invalidateImageCache')
    expect(splitController).toContain('shouldBlockRemoteImage')
    expect(splitController).toContain('onRemoteImageBlocked')
    expect(muyaAdapter).toContain('shouldBlockRemoteImage')
    expect(muyaAdapter).toContain('remote-image-blocked')
  })

  it('short-circuits remoteImageGuard onBeforeRequest when disabled or non-image resourceType', () => {
    const getPageUrl = vi.fn(() => 'file:///app/index.html')
    const guard = createRemoteImageGuard({
      getBlockRemoteImages: () => false,
      getPageUrl
    })

    expect(
      guard.shouldCancelRequest({
        webContentsId: 1,
        url: 'https://example.com/a.png',
        resourceType: 'image'
      })
    ).toBe(false)
    expect(getPageUrl).not.toHaveBeenCalled()

    const enabledGuard = createRemoteImageGuard({
      getBlockRemoteImages: () => true,
      getPageUrl
    })
    expect(
      enabledGuard.shouldCancelRequest({
        webContentsId: 1,
        url: 'https://example.com/a.js',
        resourceType: 'script'
      })
    ).toBe(false)
    expect(getPageUrl).not.toHaveBeenCalled()
  })

  it('replaces remote <img> tags and strips remote srcset in selfContainedHtml when blockRemoteImages is true', async() => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl057-html-'))
    const outFile = path.join(tmpDir, 'out.html')
    try {
      const result = await writeSelfContainedHtmlFile({
        filePath: outFile,
        selfContained: true,
        blockRemoteImages: true,
        html:
          '<html><body>' +
          '<p><img src="https://tracker.example.com/pixel.png" alt="Tracking"></p>' +
          '<picture><source srcset="https://cdn.example.com/hero.webp 1x"></picture>' +
          '</body></html>'
      })

      const written = fs.readFileSync(outFile, 'utf8')
      expect(written).not.toContain('<img ')
      expect(written).toContain('inkiva-blocked-remote-image')
      expect(written).not.toContain('srcset="https://cdn.example.com/hero.webp')
      expect(result.anomalies.some((a) => a.kind === 'remote')).toBe(true)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('counts remote images in markdown source including reference and html img blocks', () => {
    const md = [
      '![inline](https://a.example.com/1.png)',
      '',
      '![ref][r1]',
      '',
      '<p><img src="https://b.example.com/2.png" alt="html"></p>',
      '',
      '![local](./local.png)',
      '',
      '[r1]: https://c.example.com/3.png'
    ].join('\n')

    expect(countRemoteImagesInMarkdown(md)).toBe(3)
  })
})
