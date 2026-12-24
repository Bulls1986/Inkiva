import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  buildImageExportHtml,
  buildTileFilePath,
  captureLongPng,
  computeCaptureTileSlices,
  computeImageExportMetrics,
  estimateLongPngDimensions,
  type IsolatedCaptureWindow
} from '../../../src/main/imageExport/longImageExportService'
import { MAX_SAFE_CAPTURE_HEIGHT_PX, WARN_TALL_DOCUMENT_HEIGHT_PX } from '@shared/types/imageExport'

describe('BL-047 long PNG export service', () => {
  it('injects width, padding, and theme palette CSS into exported HTML', () => {
    const html = '<!doctype html><html><head><title>Doc</title></head><body><p>Hello</p></body></html>'
    const darkStyled = buildImageExportHtml(html, {
      widthPreset: 430,
      paddingPx: 40,
      themeMode: 'dark'
    })
    expect(darkStyled).toContain('width: 430px !important;')
    expect(darkStyled).toContain('padding: 40px !important;')
    expect(darkStyled).toContain('background: #181a1f !important;')

    const paperStyled = buildImageExportHtml('<p>Body only</p>', {
      widthPreset: 860,
      paddingPx: 24,
      themeMode: 'paper'
    })
    expect(paperStyled).toContain('width: 860px !important;')
    expect(paperStyled).toContain('background: #f7f3e8 !important;')
  })

  it('computes 2x physical dimensions and tall-document warning thresholds', () => {
    const normal = computeImageExportMetrics(3200, {
      widthPreset: 860,
      paddingPx: 24,
      themeMode: 'light',
      dpr: 2
    })
    expect(normal).toEqual({
      widthPx: 860,
      heightPx: 3200,
      physicalWidthPx: 1720,
      physicalHeightPx: 6400,
      exceedsWarnThreshold: false,
      exceedsMaxTextureLimit: false
    })

    const tall = computeImageExportMetrics(WARN_TALL_DOCUMENT_HEIGHT_PX + 1, {
      widthPreset: 430,
      paddingPx: 40,
      themeMode: 'dark',
      dpr: 1
    })
    expect(tall.exceedsWarnThreshold).toBe(true)
    expect(tall.exceedsMaxTextureLimit).toBe(false)

    const ultraTall = computeImageExportMetrics(MAX_SAFE_CAPTURE_HEIGHT_PX / 2 + 500, {
      widthPreset: 860,
      paddingPx: 24,
      themeMode: 'light',
      dpr: 2
    })
    expect(ultraTall.exceedsWarnThreshold).toBe(false)
    expect(ultraTall.exceedsMaxTextureLimit).toBe(true)
  })

  it('splits ultra-tall documents into safe slices <= MAX_SAFE_CAPTURE_HEIGHT_PX', () => {
    expect(computeCaptureTileSlices(8000, 16000)).toEqual([{ y: 0, height: 8000 }])
    expect(computeCaptureTileSlices(35000, 16000)).toEqual([
      { y: 0, height: 16000 },
      { y: 16000, height: 16000 },
      { y: 32000, height: 3000 }
    ])
    expect(buildTileFilePath('/tmp/out.png', 0, 2)).toBe('/tmp/out.png')
    expect(buildTileFilePath('/tmp/out.png', 1, 2)).toBe(path.join('/tmp', 'out-part2.png'))
  })

  it('captures PNG via Page.captureScreenshot and always detaches debugger & destroys window', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-png-test-'))
    const outPath = path.join(tmpDir, 'export.png')
    const pngBase64 = Buffer.from('fake-png-bytes').toString('base64')

    const calls: string[] = []
    const mockWin: IsolatedCaptureWindow = {
      loadFile: vi.fn(async() => {
        calls.push('loadFile')
      }),
      executeJavaScript: vi.fn(async(code: string) => {
        if (code.includes('scrollHeight')) return 2400
        return true
      }) as unknown as IsolatedCaptureWindow['executeJavaScript'],
      attachDebugger: vi.fn(() => calls.push('attachDebugger')),
      detachDebugger: vi.fn(() => calls.push('detachDebugger')),
      sendDebuggerCommand: vi.fn(async(method: string, params?: Record<string, unknown>) => {
        calls.push(method)
        if (method === 'Page.captureScreenshot') {
          expect(params).toMatchObject({
            format: 'png',
            captureBeyondViewport: true,
            fromSurface: true,
            clip: {
              x: 0,
              y: 0,
              width: 860,
              height: 2400,
              scale: 1
            }
          })
          return { data: pngBase64 }
        }
        return {}
      }) as unknown as IsolatedCaptureWindow['sendDebuggerCommand'],
      destroy: vi.fn(() => calls.push('destroy'))
    }

    try {
      const result = await captureLongPng(
        {
          createCaptureWindow: () => mockWin,
          writeSelfContainedHtml: async({ filePath, html }) => {
            await fs.writeFile(filePath, html, 'utf8')
            return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
          },
          tempDir: tmpDir
        },
        {
          html: '<html><head></head><body><h1>Hello</h1></body></html>',
          filePath: outPath,
          options: { widthPreset: 860, paddingPx: 24, themeMode: 'light', dpr: 2 }
        }
      )

      expect(result).toMatchObject({
        filePath: outPath,
        widthPx: 860,
        heightPx: 2400,
        tiled: false,
        tileCount: 1
      })
      expect(await fs.readFile(outPath, 'utf8')).toBe('fake-png-bytes')
      expect(calls).toContain('attachDebugger')
      expect(calls).toContain('Page.captureScreenshot')
      expect(calls).toContain('detachDebugger')
      expect(calls).toContain('destroy')

      const estimate = await estimateLongPngDimensions(
        {
          createCaptureWindow: () => mockWin,
          writeSelfContainedHtml: async({ filePath, html }) => {
            await fs.writeFile(filePath, html, 'utf8')
            return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
          },
          tempDir: tmpDir
        },
        {
          html: '<p>Test</p>',
          options: { widthPreset: 430, paddingPx: 40, themeMode: 'dark', dpr: 2 }
        }
      )
      expect(estimate.widthPx).toBe(430)
      expect(estimate.heightPx).toBe(2400)
      expect(estimate.physicalWidthPx).toBe(860)
      expect(estimate.physicalHeightPx).toBe(4800)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('detaches debugger and destroys window even when capture throws', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-png-err-'))
    const mockWin: IsolatedCaptureWindow = {
      loadFile: vi.fn(async() => {}),
      executeJavaScript: vi.fn(async() => 1000) as unknown as IsolatedCaptureWindow['executeJavaScript'],
      attachDebugger: vi.fn(),
      detachDebugger: vi.fn(),
      sendDebuggerCommand: vi.fn(async(method: string) => {
        if (method === 'Page.captureScreenshot') {
          throw new Error('CDP failed')
        }
        return {}
      }) as unknown as IsolatedCaptureWindow['sendDebuggerCommand'],
      destroy: vi.fn()
    }

    try {
      await expect(
        captureLongPng(
          {
            createCaptureWindow: () => mockWin,
            writeSelfContainedHtml: async({ filePath, html }) => {
              await fs.writeFile(filePath, html, 'utf8')
              return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
            },
            tempDir: tmpDir
          },
          {
            html: '<p>Fail</p>',
            filePath: path.join(tmpDir, 'fail.png'),
            options: { widthPreset: 860, paddingPx: 24, themeMode: 'light' }
          }
        )
      ).rejects.toThrow('CDP failed')

      expect(mockWin.detachDebugger).toHaveBeenCalledTimes(1)
      expect(mockWin.destroy).toHaveBeenCalledTimes(1)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('splits 10,000 CSS px at dpr=2 into slices <= 16,000 physical px each', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-png-dpr2-'))
    const outPath = path.join(tmpDir, 'tall.png')
    const pngBase64 = Buffer.from('tile-png').toString('base64')
    const capturedClips: Array<{ x: number; y: number; width: number; height: number; scale: number }> = []

    const mockWin: IsolatedCaptureWindow = {
      loadFile: vi.fn(async() => {}),
      executeJavaScript: vi.fn(async(code: string) => {
        if (code.includes('scrollHeight')) return 10000
        return true
      }) as unknown as IsolatedCaptureWindow['executeJavaScript'],
      attachDebugger: vi.fn(),
      detachDebugger: vi.fn(),
      sendDebuggerCommand: vi.fn(async(method: string, params?: Record<string, unknown>) => {
        if (method === 'Page.captureScreenshot' && params?.clip) {
          capturedClips.push(params.clip as typeof capturedClips[number])
          return { data: pngBase64 }
        }
        return {}
      }) as unknown as IsolatedCaptureWindow['sendDebuggerCommand'],
      destroy: vi.fn()
    }

    try {
      const result = await captureLongPng(
        {
          createCaptureWindow: () => mockWin,
          writeSelfContainedHtml: async({ filePath, html }) => {
            await fs.writeFile(filePath, html, 'utf8')
            return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
          },
          tempDir: tmpDir
        },
        {
          html: '<p>Very tall</p>',
          filePath: outPath,
          options: { widthPreset: 860, paddingPx: 24, themeMode: 'light', dpr: 2 }
        }
      )

      expect(result.tiled).toBe(true)
      expect(result.tileCount).toBe(2)
      expect(capturedClips).toEqual([
        { x: 0, y: 0, width: 860, height: 8000, scale: 1 },
        { x: 0, y: 8000, width: 860, height: 2000, scale: 1 }
      ])
      for (const clip of capturedClips) {
        expect(clip.height * 2).toBeLessThanOrEqual(MAX_SAFE_CAPTURE_HEIGHT_PX)
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('times out hanging loadFile and captureScreenshot calls and cleans up window and temp HTML (R5-6-3)', async() => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inkiva-bl047-timeout-'))
    let lastHtmlPath = ''
    const destroyLoad = vi.fn()
    const hangingLoadWin: IsolatedCaptureWindow = {
      loadFile: vi.fn(() => new Promise<void>(() => {})),
      executeJavaScript: vi.fn(async() => 400) as unknown as IsolatedCaptureWindow['executeJavaScript'],
      attachDebugger: vi.fn(),
      detachDebugger: vi.fn(),
      sendDebuggerCommand: vi.fn(async() => ({})) as unknown as IsolatedCaptureWindow['sendDebuggerCommand'],
      destroy: destroyLoad
    }

    const destroyCap = vi.fn()
    const hangingCapWin: IsolatedCaptureWindow = {
      loadFile: vi.fn(async() => {}),
      executeJavaScript: vi.fn(async() => 400) as unknown as IsolatedCaptureWindow['executeJavaScript'],
      attachDebugger: vi.fn(),
      detachDebugger: vi.fn(),
      sendDebuggerCommand: vi.fn(async(method: string) => {
        if (method === 'Page.captureScreenshot') {
          return await new Promise<never>(() => {})
        }
        return {}
      }) as unknown as IsolatedCaptureWindow['sendDebuggerCommand'],
      destroy: destroyCap
    }

    try {
      await expect(
        captureLongPng(
          {
            createCaptureWindow: () => hangingLoadWin,
            writeSelfContainedHtml: async({ filePath, html }) => {
              lastHtmlPath = filePath
              await fs.writeFile(filePath, html, 'utf8')
              return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
            },
            tempDir: tmpDir,
            loadTimeoutMs: 40,
            captureTimeoutMs: 40
          } as Parameters<typeof captureLongPng>[0],
          {
            html: '<p>hang load</p>',
            filePath: path.join(tmpDir, 'load.png'),
            options: { widthPreset: 860, paddingPx: 24, themeMode: 'light', dpr: 2 }
          }
        )
      ).rejects.toThrow(/timed out/i)
      expect(destroyLoad).toHaveBeenCalledTimes(1)
      await expect(fs.access(lastHtmlPath)).rejects.toThrow()

      await expect(
        captureLongPng(
          {
            createCaptureWindow: () => hangingCapWin,
            writeSelfContainedHtml: async({ filePath, html }) => {
              lastHtmlPath = filePath
              await fs.writeFile(filePath, html, 'utf8')
              return { filePath, embeddedLocalCount: 0, missingCount: 0, anomalies: [] }
            },
            tempDir: tmpDir,
            loadTimeoutMs: 40,
            captureTimeoutMs: 40
          } as Parameters<typeof captureLongPng>[0],
          {
            html: '<p>hang capture</p>',
            filePath: path.join(tmpDir, 'cap.png'),
            options: { widthPreset: 860, paddingPx: 24, themeMode: 'light', dpr: 2 }
          }
        )
      ).rejects.toThrow(/timed out/i)
      expect(destroyCap).toHaveBeenCalledTimes(1)
      await expect(fs.access(lastHtmlPath)).rejects.toThrow()
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
