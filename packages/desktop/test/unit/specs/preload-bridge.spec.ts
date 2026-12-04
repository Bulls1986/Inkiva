import { describe, expect, it, vi } from 'vitest'
import {
  exposeBridgeApi,
  exposeBridgeEntries,
  type PreloadExposeError
} from '../../../src/preload/exposeBridge'

describe('preload contextBridge per-key isolation', () => {
  it('continues exposing remaining bridges when an earlier key throws', () => {
    const exposed = new Map<string, unknown>()
    const bridge = {
      exposeInMainWorld: vi.fn((key: string, api: unknown) => {
        if (key === 'process') {
          throw new Error('process property already sealed')
        }
        exposed.set(key, api)
      })
    }
    const errors: PreloadExposeError[] = []
    const reportError = vi.fn()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      exposeBridgeEntries(
        bridge,
        [
          ['electron', { marker: 'electron' }],
          ['process', { marker: 'process' }],
          ['rgPath', '/usr/bin/rg'],
          ['fileUtils', { marker: 'fileUtils' }],
          ['path', { sep: '/' }]
        ],
        errors,
        reportError
      )
    } finally {
      errorSpy.mockRestore()
    }

    expect(exposed.get('electron')).toEqual({ marker: 'electron' })
    expect(exposed.has('process')).toBe(false)
    expect(exposed.get('rgPath')).toBe('/usr/bin/rg')
    expect(exposed.get('fileUtils')).toEqual({ marker: 'fileUtils' })
    expect(exposed.get('path')).toEqual({ sep: '/' })

    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      key: 'process',
      message: 'process property already sealed'
    })
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'PreloadExposeError',
        key: 'process',
        message: '[process] process property already sealed'
      })
    )
  })

  it('normalizes non-Error throws and guards failing error reporters', () => {
    const bridge = {
      exposeInMainWorld: vi.fn(() => {
        // eslint-disable-next-line no-throw-literal
        throw 'string-failure'
      })
    }
    const errors: PreloadExposeError[] = []
    const reportError = vi.fn(() => {
      throw new Error('ipc closed')
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      expect(() =>
        exposeBridgeApi(bridge, 'fileUtils', {}, errors, reportError)
      ).not.toThrow()
    } finally {
      errorSpy.mockRestore()
    }

    expect(errors).toEqual([{ key: 'fileUtils', message: 'string-failure' }])
  })

  it('exposes path before mt::boot-info sendSync and isolates remaining preload bridges', async() => {
    vi.resetModules()
    const callOrder: string[] = []
    const exposed = new Map<string, unknown>()
    const send = vi.fn()
    const sendSync = vi.fn((channel: string) => {
      callOrder.push(`sendSync:${channel}`)
      return {
        platform: 'linux',
        arch: 'x64',
        versions: { electron: '45.6.1' },
        env: {},
        paths: { ripgrepBinary: '/tmp/rg', resources: '/tmp/res', cwd: '/tmp' },
        MARKDOWN_INCLUSIONS: ['.md'],
        performance: { enabled: false, traceId: '', mainTimeOriginEpochMs: 0 }
      }
    })
    const exposeInMainWorld = vi.fn((key: string, api: unknown) => {
      callOrder.push(`expose:${key}`)
      if (key === 'process') {
        throw new Error('simulated process conflict')
      }
      exposed.set(key, api)
    })

    vi.doMock('electron', () => ({
      contextBridge: { exposeInMainWorld },
      ipcRenderer: {
        invoke: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
        removeListener: vi.fn(),
        removeAllListeners: vi.fn(),
        send,
        sendSync
      },
      webFrame: { setZoomFactor: vi.fn(), setZoomLevel: vi.fn() },
      webUtils: { getPathForFile: vi.fn() }
    }))

    const setAttribute = vi.fn()
    const hadDocument = 'document' in globalThis
    if (!hadDocument) {
      vi.stubGlobal('document', {
        documentElement: { setAttribute }
      })
    } else {
      document.documentElement?.removeAttribute('data-inkiva-preload-ready')
    }
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await import('../../../src/preload/index')
    } finally {
      errorSpy.mockRestore()
      vi.doUnmock('electron')
      if (!hadDocument) {
        vi.unstubAllGlobals()
      }
    }

    const pathIndex = callOrder.indexOf('expose:path')
    const bootSyncIndex = callOrder.indexOf('sendSync:mt::boot-info')
    const readyExposeIndex = callOrder.indexOf('expose:__inkivaPreloadReady')
    expect(pathIndex).toBeGreaterThanOrEqual(0)
    expect(bootSyncIndex).toBeGreaterThan(pathIndex)
    expect(readyExposeIndex).toBeGreaterThan(bootSyncIndex)

    expect(exposed.has('path')).toBe(true)
    expect(exposed.has('electron')).toBe(true)
    expect(exposed.has('process')).toBe(false)
    expect(exposed.has('fileUtils')).toBe(true)
    expect(exposed.has('fonts')).toBe(true)
    expect(exposed.get('__inkivaPreloadReady')).toBe(true)
    if (!hadDocument) {
      expect(setAttribute).toHaveBeenCalledWith('data-inkiva-preload-ready', '1')
    } else {
      expect(document.documentElement?.getAttribute('data-inkiva-preload-ready')).toBe('1')
    }
    expect(send).toHaveBeenCalledWith('mt::window-preload-ready')
    expect(exposed.get('__inkivaPreloadErrors')).toEqual([
      expect.objectContaining({
        key: 'process',
        message: 'simulated process conflict'
      })
    ])
    expect(send).toHaveBeenCalledWith(
      'mt::handle-renderer-error',
      expect.objectContaining({
        name: 'PreloadExposeError',
        key: 'process',
        message: '[process] simulated process conflict'
      })
    )
  })
})
