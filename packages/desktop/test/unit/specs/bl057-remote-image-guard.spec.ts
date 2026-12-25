import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import schemaJson from '../../../src/main/preferences/schema.json'
import staticPrefJson from '../../../static/preference.json'
import enLocale from '../../../static/locales/en.json'
import zhLocale from '../../../static/locales/zh-CN.json'
import { writeSelfContainedHtmlFile } from '../../../src/main/htmlExport/selfContainedHtml'
import { createPartitionRequestRouter } from '../../../src/main/pdfPreview/isolatedPrintShell'
import {
  createRemoteImageGuard,
  shouldBlockRemoteImageRequest
} from '../../../src/main/remoteImageGuard'
import { countRemoteImagesInMarkdown } from '../../../src/renderer/src/components/exportSettings/htmlInspect'
import { createSplitSecondaryPaneController } from '../../../src/renderer/src/components/editorWithTabs/splitSecondaryPaneController'
import type { EditorHostOptions, EditorHostPort } from '../../../src/renderer/src/editor/EditorHostPort'

vi.mock('@/i18n', () => ({
  t: (key: string) => key
}))

vi.mock('@/bus', () => ({
  default: { emit: vi.fn(), on: vi.fn(), off: vi.fn() }
}))

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn() }
}))

vi.mock('@/pages/app.vue', () => ({
  default: { name: 'AppStub' }
}))

vi.mock('@/pages/preference.vue', () => ({
  default: { name: 'PreferenceStub' }
}))

describe('BL-057: remoteImageGuard, isolatedPrintShell, split controller & store behavior', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(globalThis as unknown as { window?: Record<string, unknown> }).window = {
      electron: {
        process: { platform: 'linux', env: {} },
        ipcRenderer: { send: vi.fn(), on: vi.fn(), invoke: vi.fn(async() => true) }
      },
      path: {
        sep: '/',
        normalize: (v: string) => v.replace(/\\/g, '/'),
        basename: (v: string) => v.split(/[\\/]/).at(-1) ?? v,
        dirname: (v: string) => {
          const i = v.lastIndexOf('/')
          return i > 0 ? v.slice(0, i) : '/'
        },
        join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
        relative: (from: string, to: string) => to.replace(from, '').replace(/^\//, '')
      },
      fileUtils: {
        isSamePathSync: (a: string, b: string) => a === b,
        isChildOfDirectory: (dir: string, file: string) => file.startsWith(`${dir}/`)
      }
    }
  })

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

    expect(
      shouldBlockRemoteImageRequest({
        url: 'blob:file:///1234',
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

  it('registers blockRemoteImages default=false in schema, static defaults, and locales without standalone privacy route', async() => {
    const schema = schemaJson as Record<string, { description?: string; type?: string; default?: unknown }>
    const staticPref = staticPrefJson as Record<string, unknown>

    expect(schema.blockRemoteImages?.description).toMatch(/^General--/)
    expect(schema.blockRemoteImages?.type).toBe('boolean')
    expect(schema.blockRemoteImages?.default).toBe(false)
    expect(staticPref.blockRemoteImages).toBe(false)

    expect(enLocale.preferences?.general?.privacy?.blockRemoteImages).toBeTruthy()
    expect(zhLocale.preferences?.general?.privacy?.blockRemoteImages).toBeTruthy()
    expect(enLocale.editor?.remoteImagesBlocked?.allowOnce).toBeTruthy()
    expect(zhLocale.editor?.remoteImagesBlocked?.allowOnce).toBeTruthy()
    expect(enLocale.editor?.remoteImagesBlocked?.restoreBlock).toBeTruthy()
    expect(zhLocale.editor?.remoteImagesBlocked?.restoreBlock).toBeTruthy()
    expect(enLocale.statusBar?.remoteImagesBlockedPill).toBeTruthy()
    expect(zhLocale.statusBar?.remoteImagesBlockedPill).toBeTruthy()
    expect(enLocale.exportSettings?.remoteImagesBlocked?.continueWithPlaceholders).toBeTruthy()
    expect(zhLocale.exportSettings?.remoteImagesBlocked?.continueWithPlaceholders).toBeTruthy()

    const { getCategory } = await import('@/prefComponents/sideBar/config')
    const { default: buildRoutes } = await import('@/router/index')
    const categories = getCategory()
    expect(categories.some((c) => c.label === 'general')).toBe(true)
    expect(categories.some((c) => c.label === 'privacy')).toBe(false)

    const prefRoute = buildRoutes('settings').find((r) => r.path === '/preference')
    expect(prefRoute?.children?.some((child) => child.name === 'general')).toBe(true)
    expect(prefRoute?.children?.some((child) => child.name === 'privacy')).toBe(false)
  })

  it('forwards remote image blocking callbacks and cache invalidation in splitSecondaryPaneController', async() => {
    let mountedOptions: EditorHostOptions | null = null
    const invalidateImageCache = vi.fn()
    const destroy = vi.fn()
    const onRemoteImageBlocked = vi.fn()
    const isRemoteImageBlockedForTab = vi.fn((_tabId: string, src: string) =>
      src.startsWith('https://')
    )

    const fakePort = {
      kernel: 'inkivaya',
      mount: (_container: HTMLElement, _md: string, opts: EditorHostOptions) => {
        mountedOptions = opts
      },
      captureSnapshot: () => ({
        docVersion: 1,
        toUtf8Chunks: function * () {},
        toMarkdownString: () => '# Split',
        release: () => {}
      }),
      setContent: () => {},
      replaceContent: () => {},
      setOptions: () => {},
      focus: () => {},
      on: () => () => {},
      invalidateImageCache,
      destroy
    } as unknown as EditorHostPort & { invalidateImageCache: () => void }

    const controller = createSplitSecondaryPaneController({
      kernel: 'inkivaya',
      getFile: () => ({ id: 'tab-split-1', markdown: '# Split', isReadOnly: false }),
      getMountOptions: () => ({ readOnly: false }),
      getLanguage: () => 'markdown',
      onContentChange: vi.fn(),
      isRemoteImageBlockedForTab,
      onRemoteImageBlocked,
      createInkivayaHost: async() => fakePort
    })

    await controller.mount(document.createElement('div'))
    expect(mountedOptions).not.toBeNull()
    const opts = mountedOptions! as unknown as {
      shouldBlockRemoteImage: (src: string) => boolean
      onRemoteImageBlocked: (payload: unknown) => void
    }
    expect(opts.shouldBlockRemoteImage('https://tracker.example/x.png')).toBe(true)
    expect(isRemoteImageBlockedForTab).toHaveBeenCalledWith('tab-split-1', 'https://tracker.example/x.png')
    expect(opts.shouldBlockRemoteImage('file:///local.png')).toBe(false)

    opts.onRemoteImageBlocked({ src: 'https://tracker.example/x.png', alt: 'Track' })
    expect(onRemoteImageBlocked).toHaveBeenCalledWith('tab-split-1', {
      src: 'https://tracker.example/x.png',
      alt: 'Track',
      host: 'https://tracker.example/x.png'
    })
    // Invalid payloads without string src are ignored
    opts.onRemoteImageBlocked({ alt: 'missing-src' })
    expect(onRemoteImageBlocked).toHaveBeenCalledTimes(1)

    controller.invalidateImageCache()
    expect(invalidateImageCache).toHaveBeenCalledTimes(1)
    controller.destroy()
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  it('tracks per-tab remote image blocking state in editorStore with tab isolation', async() => {
    const { useEditorStore } = await import('@/store/editor')
    const { usePreferencesStore } = await import('@/store/preferences')
    const prefs = usePreferencesStore()
    const editor = useEditorStore()

    prefs.blockRemoteImages = true
    expect(editor.isRemoteImageBlockedForTab('tab-1', 'https://a.example/img.png')).toBe(true)
    expect(editor.isRemoteImageBlockedForTab('tab-1', 'file:///local/img.png')).toBe(false)

    editor.recordBlockedRemoteImage('tab-1', {
      src: 'https://a.example/img.png',
      alt: 'A',
      host: 'a.example'
    })
    expect(editor.isRemoteImageBlockedForTab('tab-2', 'https://a.example/img.png')).toBe(true)

    prefs.blockRemoteImages = false
    expect(editor.isRemoteImageBlockedForTab('tab-1', 'https://a.example/img.png')).toBe(false)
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
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-bl057-html-'))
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

      const written = await readFile(outFile, 'utf8')
      expect(written).not.toContain('<img ')
      expect(written).toContain('inkiva-blocked-remote-image')
      expect(written).not.toContain('srcset="https://cdn.example.com/hero.webp')
      expect(result.anomalies.some((a) => a.kind === 'remote')).toBe(true)
    } finally {
      await rm(tmpDir, { recursive: true, force: true })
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
    expect(countRemoteImagesInMarkdown('')).toBe(0)
  })
})
