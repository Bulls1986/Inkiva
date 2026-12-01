import { EventEmitter } from 'node:events'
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
