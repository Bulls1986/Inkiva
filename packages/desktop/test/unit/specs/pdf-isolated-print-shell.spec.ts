import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  PDF_PRINT_PARTITION,
  buildAuthorImageSettlementPayload,
  buildSettlementEvalScript,
  computePrintViewportSize,
  createPartitionRequestRouter,
  prepareDeferAuthorImagesHtml,
  raceWithPageLifecycle
} from '../../../src/main/pdfPreview/isolatedPrintShell'
import { PdfPreviewService } from '../../../src/main/pdfPreview/pdfPreviewService'

describe('Layer 2: S-02 ~ S-04 isolated print partition, routing, viewport & lifecycle race', () => {
  it('uses dedicated inkiva-pdf-print partition, central webContentsId Map router, protocol/manifest whitelist & cleanup', () => {
    expect(PDF_PRINT_PARTITION).toBe('inkiva-pdf-print')

    let beforeReqHandler: ((d: { webContentsId?: number, url: string }, cb: (r: { cancel: boolean }) => void) => void) | null = null
    let completedHandler: ((d: { webContentsId?: number, url: string, statusCode: number }) => void) | null = null
    const mockSession = {
      webRequest: {
        onBeforeRequest: vi.fn((cb) => { beforeReqHandler = cb }),
        onCompleted: vi.fn((cb) => { completedHandler = cb }),
        onErrorOccurred: vi.fn()
      }
    }

    const router = createPartitionRequestRouter(mockSession)
    expect(mockSession.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1)
    expect(mockSession.webRequest.onCompleted).toHaveBeenCalledTimes(1)

    const reg1 = router.register(101, new Set(['E:/docs/a.png']), 'C:/tmp/shell-1.html')
    const reg2 = router.register(102, new Set(['E:/docs/b.png']), 'C:/tmp/shell-2.html')
    expect(router.activeCount()).toBe(2)

    const verdict = (wcId: number, url: string) => {
      let decision = { cancel: true }
      beforeReqHandler!({ webContentsId: wcId, url }, (r) => { decision = r })
      return decision.cancel
    }

    expect(verdict(101, 'file:///C:/tmp/shell-1.html')).toBe(false)
    expect(verdict(101, 'file:///E:/docs/a.png')).toBe(false)
    expect(verdict(101, 'file:///E:/docs/b.png')).toBe(true)
    expect(verdict(101, 'file:///C:/Windows/win.ini')).toBe(true)
    expect(verdict(101, 'ftp://example.com/a.png')).toBe(true)
    expect(verdict(101, 'https://example.com/img.png')).toBe(false)
    expect(verdict(101, 'data:image/png;base64,AAAA')).toBe(false)

    completedHandler!({ webContentsId: 101, url: 'https://example.com/final.png', statusCode: 200 })
    expect(reg1.observer.records).toHaveLength(1)
    expect(reg2.observer.records).toHaveLength(0)

    reg1.dispose()
    reg2.dispose()
    expect(router.activeCount()).toBe(0)
  })

  it('aligns viewport CSS width to pageOptions (portrait vs landscape vs custom mm)', () => {
    const portraitA4 = computePrintViewportSize({ pageSize: 'A4', isLandscape: false })
    const landscapeA4 = computePrintViewportSize({ pageSize: 'A4', isLandscape: true })
    expect(portraitA4.width).toBeLessThan(portraitA4.height)
    expect(landscapeA4.width).toBeGreaterThan(landscapeA4.height)
    expect(landscapeA4.width).toBe(portraitA4.height)

    const customWide = computePrintViewportSize({
      pageSize: 'custom',
      pageSizeWidth: 300,
      pageSizeHeight: 150,
      isLandscape: false
    })
    expect(customWide.width).toBeGreaterThan(1000)
    expect(customWide.width).toBeGreaterThan(customWide.height)
  })

  it('defers author image src/srcset before blank shell load and applies default 8s/15s/8-concurrency/5s-fonts guardrails', () => {
    const deferred = prepareDeferAuthorImagesHtml(
      '<article class="markdown-body">' +
      '<picture><source srcset="https://a.example/1.png 1x"><img src="https://a.example/2.png" alt="pic"></picture>' +
      '<div class="mermaid"><img src="data:image/png;base64,DIAG"></div>' +
      '</article>'
    )
    expect(deferred).toContain('data-inkiva-src="https://a.example/2.png"')
    expect(deferred).toContain('data-inkiva-srcset="https://a.example/1.png 1x"')
    expect(deferred).not.toMatch(/<img\b[^>]*\ssrc="https:\/\/a\.example/)

    const payload = buildAuthorImageSettlementPayload({ articleHtml: deferred })
    expect(payload.singleTimeoutMs).toBe(8000)
    expect(payload.totalTimeoutMs).toBe(15000)
    expect(payload.maxConcurrency).toBeLessThanOrEqual(8)
    expect(payload.fontsTimeoutMs).toBe(5000)

    const script = buildSettlementEvalScript(payload)
    expect(script).toContain('inkiva-missing-image-box')
    expect(script).toContain('inkiva-missing-image-inline')
  })

  it('raceWithPageLifecycle immediately rejects hung executeJavaScript on closed/destroyed/abort and cleans listeners', async() => {
    const win = new EventEmitter()
    const wc = new EventEmitter()
    const controller = new AbortController()
    const hung = new Promise<string>(() => {})

    const raced = raceWithPageLifecycle(win, wc, controller.signal, hung)
    win.emit('closed')
    await expect(raced).rejects.toMatchObject({ code: 'stale' })
    expect(win.listenerCount('closed')).toBe(0)
    expect(wc.listenerCount('destroyed')).toBe(0)
  })

  it('propagates missingImages from loadHtml and runs zero remote requests during save (offline save allowed)', async() => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const hashFile = vi.fn(async(p: string) => (p.endsWith('local.png') ? 'hash-local' : null))
    const service = new PdfPreviewService({
      createPrintPage: () => ({
        loadHtml: vi.fn(async() => ({
          missingImages: [{ index: 0, alt: 'Remote chart', knownSize: false, layoutKind: 'block' as const }],
          selectedLocalPaths: ['E:/docs/local.png']
        })),
        printToPdf: vi.fn(async() => pdfBytes),
        destroy: vi.fn(async() => {})
      }),
      writeFile: vi.fn(async() => {}),
      showSaveDialog: vi.fn(async() => ({ canceled: false, filePath: 'E:/docs/out.pdf' })),
      hashFile
    })

    const generated = await service.generate({
      documentVersion: 'd1',
      settingsVersion: 's1',
      resourceVersion: 'r1',
      html: '<img src="https://remote.example/404.png"><img src="file:///E:/docs/local.png">',
      resources: [
        { path: 'E:/docs/local.png', hash: 'hash-local' },
        { path: 'E:/docs/unselected-source.png', hash: 'hash-unselected' }
      ]
    })
    expect(generated.missingImageCount).toBe(1)
    expect(generated.missingImages?.[0]).toEqual({
      index: 0,
      alt: 'Remote chart',
      knownSize: false,
      layoutKind: 'block'
    })

    const prep = await service.prepareSave({
      previewId: generated.previewId,
      documentVersion: 'd1',
      settingsVersion: 's1',
      resourceVersion: 'r1',
      defaultPath: 'E:/docs/out.pdf'
    })
    expect(prep.status).toBe('prepared')
    // Only the selected local path is re-hashed on save; unselected <source> is skipped & 0 remote requests occur.
    expect(hashFile).toHaveBeenCalledTimes(1)
    expect(hashFile).toHaveBeenCalledWith('E:/docs/local.png')
    expect(fetchSpy).not.toHaveBeenCalled()

    if (prep.status === 'prepared') {
      const saved = await service.commitSave({
        token: prep.token,
        previewId: generated.previewId,
        currentDocumentVersion: 'd1',
        currentSettingsVersion: 's1'
      })
      expect(saved.status).toBe('saved')
      if (saved.status === 'saved') {
        expect(saved.missingImageCount).toBe(1)
      }
    }
    vi.unstubAllGlobals()
  })
})

describe('Layer 2 regression cover from architecture review', () => {
  it('settleOne does not judge <picture>/srcset loading images as missing before microtask load; script keeps listeners (C-06)', () => {
    const picture = '<picture><source srcset="https://a.example/3x.png 3x"><img src="https://a.example/2x.png" alt="pic"></picture>'
    const srcsetOnly = '<img srcset="https://a.example/only-srcset.png 2x" alt="only">'
    const payload = buildAuthorImageSettlementPayload({ articleHtml: prepareDeferAuthorImagesHtml(picture + srcsetOnly) })
    const script = buildSettlementEvalScript(payload)
    expect(script).toContain('img.complete && img.naturalWidth > 0 && img.naturalHeight > 0')
    expect(script).toContain('pic.querySelectorAll("source")')
    // Restored <source srcset> keeps waiting for load, not immediate failure.
    expect(script).toContain('source.hasAttribute')
  })

  it('normalizes authorized local paths for missing files by realpathing the existing parent (P0/C-04)', async() => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-print-path-'))
    const linkDir = path.join(base, 'var-link')
    const realDir = path.join(base, 'private-var')
    await fs.mkdir(realDir, { recursive: true })
    await fs.symlink(realDir, linkDir, 'dir')

    const shellJs = await import('../../../src/main/pdfPreview/isolatedPrintShell')
    const normalized = shellJs.normalizeAuthorizedLocalPath(path.join(linkDir, 'missing-image.png'))
    const realParent = await fs.realpath(realDir)
    if (process.platform === 'win32' || process.platform === 'darwin') {
      expect(normalized).toBe(path.join(realParent, 'missing-image.png').toLowerCase())
    } else {
      expect(normalized).toBe(path.join(realParent, 'missing-image.png'))
    }
    await fs.rm(base, { recursive: true, force: true })
  })
  it('S-03: passes JSON payload as object and freezes <source> candidates after settlement', () => {
    const deferred = prepareDeferAuthorImagesHtml(
      '<picture><source srcset="https://a.example/1x.png 1x, https://a.example/2x.png 2x"><img src="https://a.example/fallback.png" alt="pic"></picture>'
    )
    const payload = buildAuthorImageSettlementPayload({ articleHtml: deferred })
    const script = buildSettlementEvalScript(payload)
    expect(payload.articleHtml).toContain('data-inkiva-srcset="https://a.example/1x.png 1x, https://a.example/2x.png 2x"')
    expect(script).toContain("removeAttribute('srcset')")
    expect(script).toContain("source.removeAttribute('data-inkiva-srcset')")
  })
})

describe('file URL path decoding (# and ? in local file paths)', () => {
  it('decodes %23 and %3F in shared fileUrlToLocalPath (C-04)', async() => {
    const shared = await import('../../../src/shared/pdf/authorImageHtml')
    expect(shared.fileUrlToLocalPath('file:///E:/docs/a%23b%3Fc.png')).toBe('E:/docs/a#b?c.png')
    expect(shared.fileUrlToLocalPath('file://localhost/E:/docs/plain.png')).toBe('E:/docs/plain.png')
    expect(shared.fileUrlToLocalPath('file://localhost/E:/docs/a%23b%3Fc.png')).toBe('E:/docs/a#b?c.png')
  })

  it('executes settlement script in jsdom for <picture>/srcset and file://localhost paths without false missing-image failure (C-04, C-06)', async() => {
    document.body.innerHTML = '<main id="inkiva-print-root"></main>'
    const articleHtml = prepareDeferAuthorImagesHtml(
      '<article class="markdown-body">' +
      '<picture><source srcset="file://localhost/E:/docs/a%23b%3Fc.png 2x"><img alt="pic"></picture>' +
      '<img srcset="file:///E:/docs/only-srcset.png 2x" alt="only">' +
      '</article>'
    )
    const payload = buildAuthorImageSettlementPayload({
      articleHtml,
      singleTimeoutMs: 500,
      totalTimeoutMs: 1000
    })
    const script = buildSettlementEvalScript(payload)

    // Simulate WHATWG async microtask image selection in jsdom: img.complete is
    // initially true with naturalWidth=0 while srcset restores, then load fires.
    const root = document.getElementById('inkiva-print-root')!
    const origCreateElement = document.createElement.bind(document)
    const observer = new MutationObserver(() => {
      for (const img of Array.from(root.querySelectorAll('img'))) {
        const currentSrc = img.getAttribute('srcset') ||
          img.closest('picture')?.querySelector('source')?.getAttribute('srcset')?.split(' ')[0] || ''
        if (!currentSrc || (img as unknown as { __hooked?: boolean }).__hooked) continue
        ;(img as unknown as { __hooked?: boolean }).__hooked = true
        Object.defineProperty(img, 'complete', { configurable: true, get: () => true })
        Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => 0 })
        Object.defineProperty(img, 'naturalHeight', { configurable: true, get: () => 0 })
        Object.defineProperty(img, 'currentSrc', { configurable: true, get: () => currentSrc.split(' ')[0] })
        setTimeout(() => {
          Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => 320 })
          Object.defineProperty(img, 'naturalHeight', { configurable: true, get: () => 240 })
          img.dispatchEvent(new Event('load'))
        }, 10)
      }
    })
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] })
    void origCreateElement

    try {
      const vm = await import('node:vm')
      const res = await (vm.runInNewContext(script, {
        document,
        Node,
        Event,
        setTimeout,
        clearTimeout,
        Array,
        Date,
        Promise,
        Number,
        String,
        Error
      }) as Promise<{
        missingImages: unknown[]
        selectedLocalPaths: string[]
        resolvedDimensions: Array<{ naturalWidth: number, naturalHeight: number }>
      }>)
      expect(res.missingImages).toEqual([])
      expect(res.selectedLocalPaths).toEqual(['E:/docs/a#b?c.png', 'E:/docs/only-srcset.png'])
      expect(res.resolvedDimensions).toHaveLength(2)
      expect(res.resolvedDimensions[0]).toMatchObject({ naturalWidth: 320, naturalHeight: 240 })

      // S-03 execution-level check: <picture><source> elements removed and <img> frozen to chosen src
      const settledImgs = Array.from(root.querySelectorAll('img'))
      expect(root.querySelector('picture source')).toBeNull()
      expect(settledImgs[0].hasAttribute('srcset')).toBe(false)
      expect(settledImgs[0].hasAttribute('data-inkiva-srcset')).toBe(false)
      expect(settledImgs[0].getAttribute('src')).toBe('file://localhost/E:/docs/a%23b%3Fc.png')
      expect(settledImgs[1].hasAttribute('srcset')).toBe(false)
      expect(settledImgs[1].hasAttribute('data-inkiva-srcset')).toBe(false)
      expect(settledImgs[1].getAttribute('src')).toBe('file:///E:/docs/only-srcset.png')
    } finally {
      observer.disconnect()
      document.body.innerHTML = ''
    }
  })

  it('writes blank shell to disk strictly before registering router so realpath authorizes it (P0 ordering)', async() => {
    const shellMod = await import('../../../src/main/pdfPreview/isolatedPrintShell')
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-shell-order-'))
    const shellPath = path.join(base, 'print-shell.html')
    const router = shellMod.createPartitionRequestRouter({
      webRequest: {
        onBeforeRequest: () => {},
        onCompleted: () => {},
        onErrorOccurred: () => {}
      }
    })
    const order: string[] = []
    let existedAtRegister = false
    try {
      const prepared = await shellMod.prepareAndRegisterPrintShell({
        html: '<article class="markdown-body"><img src="file:///E:/docs/a.png"></article>',
        htmlPath: shellPath,
        webContentsId: 42,
        router: {
          register: (wcId, allowed, sPath) => {
            order.push('register')
            existedAtRegister = Boolean(sPath)
            return router.register(wcId, allowed, sPath)
          }
        },
        mkdir: async(dirPath) => {
          order.push('mkdir')
          await fs.mkdir(dirPath, { recursive: true })
        },
        writeFile: async(filePath, content) => {
          order.push('writeFile')
          await fs.writeFile(filePath, content, 'utf8')
        }
      })
      expect(order).toEqual(['mkdir', 'writeFile', 'register'])
      expect(existedAtRegister).toBe(true)
      const stat = await fs.stat(shellPath)
      expect(stat.isFile()).toBe(true)
      const fileUrl = `file:///${shellPath.replace(/\\/g, '/')}`
      expect(router.isUrlAuthorized(42, fileUrl)).toBe(true)
      prepared.registration.dispose()
    } finally {
      await fs.rm(base, { recursive: true, force: true })
    }
  })

  it('Layer 3 PR-B: sanitizes safe displayName, preserves data-align & responsive aspect-ratio on known-size boxes, and gives fixed 2-line block vs inline placeholders', async() => {
    document.body.innerHTML = '<main id="inkiva-print-root"></main>'
    const articleHtml = prepareDeferAuthorImagesHtml(
      '<article class="markdown-body">' +
      '<p><img src="file:///C:/Users/alice/secret/hero.png?token=abc" alt="Hero diagram" data-align="center" width="1200" height="600"></p>' +
      '<p><img src="https://cdn.example.com/private/chart.png?sig=123" alt=""></p>' +
      '<p>Inline before <img src="data:image/png;base64,INVALID_DATA_SECRET" alt="Inline badge"> inline after.</p>' +
      '</article>'
    )
    const payload = buildAuthorImageSettlementPayload({
      articleHtml,
      singleTimeoutMs: 50,
      totalTimeoutMs: 200,
      missingLabel: 'Missing image'
    })
    const script = buildSettlementEvalScript(payload)
    const root = document.getElementById('inkiva-print-root')!
    const observer = new MutationObserver(() => {
      for (const img of Array.from(root.querySelectorAll('img'))) {
        if ((img as unknown as { __err?: boolean }).__err) continue
        ;(img as unknown as { __err?: boolean }).__err = true
        setTimeout(() => img.dispatchEvent(new Event('error')), 5)
      }
    })
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] })

    try {
      const vm = await import('node:vm')
      const res = await (vm.runInNewContext(script, {
        document,
        Node,
        Event,
        URL,
        setTimeout,
        clearTimeout,
        Array,
        Date,
        Promise,
        Number,
        String,
        Error
      }) as Promise<{
        missingImages: Array<{
          index: number
          alt: string
          displayName?: string
          knownSize: boolean
          layoutKind: 'block' | 'inline'
        }>
      }>)

      expect(res.missingImages).toHaveLength(3)
      // 1. Known-size block box keeps data-align, aspect-ratio scaling, and safe basename displayName
      expect(res.missingImages[0]).toMatchObject({
        index: 0,
        alt: 'Hero diagram',
        displayName: 'hero.png',
        knownSize: true,
        layoutKind: 'block'
      })
      const knownEl = root.querySelectorAll('[data-inkiva-missing-image="true"]')[0] as HTMLElement
      expect(knownEl.getAttribute('data-align')).toBe('center')
      expect(knownEl.style.maxWidth).toBe('100%')
      expect(knownEl.style.aspectRatio).toContain('1200')

      // 2. Unknown-size block placeholder fixes 2-line class without leaking query token or full URL
      expect(res.missingImages[1].displayName).toBe('chart.png')
      expect(JSON.stringify(res.missingImages)).not.toContain('sig=123')
      expect(JSON.stringify(res.missingImages)).not.toContain('C:/Users/alice/secret')
      expect(JSON.stringify(res.missingImages)).not.toContain('INVALID_DATA_SECRET')

      // 3. Invalid inline data:image produces inline tag without exposing base64 payload
      expect(res.missingImages[2]).toMatchObject({
        index: 2,
        knownSize: false,
        layoutKind: 'inline'
      })
      expect(res.missingImages[2].displayName).toBe('Inline badge')
      const styleText = document.getElementById('inkiva-missing-placeholder-style')?.textContent ?? ''
      expect(styleText).toContain('min-height: calc(2.8em')
      expect(styleText).toContain('[data-align=')
    } finally {
      observer.disconnect()
      document.body.innerHTML = ''
    }
  })

  it('Arch-P1-1/Arch-P1-4/QA-P1-1: trims data: URLs, strips authority-only hosts, caches srcset before removal, verifies knownDimensions identity & keeps inline-block baseline', async() => {
    document.body.innerHTML = '<main id="inkiva-print-root"></main>'
    const articleHtml = prepareDeferAuthorImagesHtml(
      '<article class="markdown-body">' +
      '<p><img src="file:///E:/docs/actual.png" alt="Mismatch test"></p>' +
      '<p><img src="   data:image/png;base64,TOP_SECRET_INLINE_DATA" alt=""></p>' +
      '<p><img src="https://internal-host.corp:8443/?token=secret" alt=""></p>' +
      '<p><img srcset="https://cdn.example/picked-first.png 1x, https://cdn.example/second.png 2x" alt=""></p>' +
      '<p><img src="file:///E:/docs/known-inline.png" width="240" height="120" alt="Known box"></p>' +
      '</article>'
    )
    const payload = buildAuthorImageSettlementPayload({
      articleHtml,
      singleTimeoutMs: 40,
      totalTimeoutMs: 200,
      missingLabel: 'Missing image',
      knownDimensions: {
        // Mismatched sourceIdentity at index 0 must NOT apply 500x500 to actual.png
        0: {
          width: 500,
          height: 500,
          sourceIdentity: 'file://e:/docs/other.png',
          rawSrc: 'other.png'
        } as unknown as { width: number, height: number }
      }
    })
    const script = buildSettlementEvalScript(payload)
    const root = document.getElementById('inkiva-print-root')!
    const observer = new MutationObserver(() => {
      for (const img of Array.from(root.querySelectorAll('img'))) {
        if ((img as unknown as { __err?: boolean }).__err) continue
        ;(img as unknown as { __err?: boolean }).__err = true
        setTimeout(() => img.dispatchEvent(new Event('error')), 5)
      }
    })
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] })

    try {
      const vm = await import('node:vm')
      const res = await (vm.runInNewContext(script, {
        document,
        Node,
        Event,
        URL,
        setTimeout,
        clearTimeout,
        Array,
        Date,
        Promise,
        Number,
        String,
        Error
      }) as Promise<{
        missingImages: Array<{
          index: number
          alt: string
          displayName?: string
          knownSize: boolean
          layoutKind: 'block' | 'inline'
        }>
      }>)

      // 0. Mismatched knownDimensions entry degrades safely to unknown compact placeholder
      expect(res.missingImages[0].knownSize).toBe(false)
      // 1. Leading whitespace data: returns '' (no base64 secret, no English 'inline image')
      expect(res.missingImages[1].displayName).toBe('')
      // 2. Authority-only URL does not leak hostname:port
      expect(res.missingImages[2].displayName).toBe('')
      expect(JSON.stringify(res.missingImages)).not.toContain('internal-host.corp')
      // 3. srcset-only img captures first candidate filename cleanly before data-inkiva-srcset removal
      expect(res.missingImages[3].displayName).toBe('picked-first.png')
      // 4. QA-P1-1: known-size default alignment box uses inline-block + baseline (matching replaced <img> line box)
      const styleText = document.getElementById('inkiva-missing-placeholder-style')?.textContent ?? ''
      expect(styleText).toContain('display: inline-block')
      expect(styleText).toContain('vertical-align: baseline')
    } finally {
      observer.disconnect()
      document.body.innerHTML = ''
    }
  })
})
