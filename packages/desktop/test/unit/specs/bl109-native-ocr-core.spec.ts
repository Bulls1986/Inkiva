import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { Context } from '@inkiva/kernel'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NATIVE_OCR_CHANNELS,
  toPlainNativeOcrRecognizeRequest
} from '@shared/types/nativeOcr'
import type { IpcInvokeChannels } from '@shared/types/ipc'
import {
  createNativeOcrPlugin,
  NATIVE_OCR_SERVICE_NAME,
  type NativeOcrService
} from '@shared/plugins/nativeOcr'
import { ExternalCliRunner, type SpawnImpl } from '../../../src/main/utils/externalCliRunner'
import { NativeOcrService as MainNativeOcrService } from '../../../src/main/nativeOcr/nativeOcrService'
import {
  buildMacVisionOcrSpec,
  buildWindowsWinRtOcrSpec,
  parseNativeOcrOutput
} from '../../../src/main/nativeOcr/platformAdapters'
import { documentEncryptionSessions } from '../../../src/main/encryption/encryptionSessionStore'

function createMockChildSpawn(options: {
  stdout?: string
  stderr?: string
  exitCode?: number
  delayMs?: number
  capture?: Array<{ command: string; args: readonly string[]; shell: unknown; env?: NodeJS.ProcessEnv }>
}): SpawnImpl {
  return (command, args, spawnOpts) => {
    options.capture?.push({
      command,
      args,
      shell: spawnOpts.shell,
      env: spawnOpts.env
    })

    const child = new EventEmitter() as ChildProcess & { killedSignal?: string }
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    child.stdin = stdin
    child.stdout = stdout
    child.stderr = stderr
    child.kill = ((signal?: NodeJS.Signals | number) => {
      child.killedSignal = String(signal ?? 'SIGTERM')
      setTimeout(() => {
        stdout.end()
        stderr.end()
        child.emit('close', null, signal ?? 'SIGTERM')
      }, 5)
      return true
    }) as ChildProcess['kill']

    setTimeout(() => {
      if (child.killedSignal) return
      if (options.stdout) stdout.write(options.stdout)
      if (options.stderr) stderr.write(options.stderr)
      stdout.end()
      stderr.end()
      child.emit('close', options.exitCode ?? 0, null)
    }, options.delayMs ?? 5)

    return child
  }
}

describe('BL-109 Native Offline OCR Core & @inkiva/kernel Plugin', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    documentEncryptionSessions.clearAll()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('blocks ../ path traversal, symlink escape, .gif/.svg formats, and BL-075 encrypted context', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ocr-sec-'))
    tempDirs.push(tmpRoot)
    const wsDir = path.join(tmpRoot, 'workspace')
    const assetsDir = path.join(wsDir, '.assets')
    const outsideDir = path.join(tmpRoot, 'outside')
    fs.mkdirSync(assetsDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })

    const pngPath = path.join(assetsDir, 'sample.png')
    const gifPath = path.join(assetsDir, 'anim.gif')
    const svgPath = path.join(assetsDir, 'vector.svg')
    const outsidePng = path.join(outsideDir, 'secret.png')
    const escapeLink = path.join(assetsDir, 'link-escape.png')

    fs.writeFileSync(pngPath, Buffer.from([137, 80, 78, 71]))
    fs.writeFileSync(gifPath, Buffer.from('GIF89a'))
    fs.writeFileSync(svgPath, '<svg />')
    fs.writeFileSync(outsidePng, Buffer.from([137, 80, 78, 71]))
    fs.symlinkSync(outsidePng, escapeLink)

    const captured: Array<{ command: string; args: readonly string[]; shell: unknown }> = []
    const runner = new ExternalCliRunner({
      spawnImpl: createMockChildSpawn({
        stdout: JSON.stringify({ lines: ['SHOULD NOT RUN'], confidence: 0.9 }),
        capture: captured
      })
    })
    const service = new MainNativeOcrService({ runner, platform: 'darwin' })

    const travRes = await service.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: '../outside/secret.png'
    })
    expect(travRes.ok).toBe(false)
    expect(travRes.status).toBe('path-escape')

    const symRes = await service.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: escapeLink
    })
    expect(symRes.ok).toBe(false)
    expect(symRes.status).toBe('path-escape')

    const gifRes = await service.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: gifPath
    })
    expect(gifRes.ok).toBe(false)
    expect(gifRes.status).toBe('unsupported-format')

    const svgRes = await service.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: svgPath
    })
    expect(svgRes.ok).toBe(false)
    expect(svgRes.status).toBe('unsupported-format')

    const encFlagRes = await service.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: pngPath,
      isEncryptedDocument: true
    })
    expect(encFlagRes.ok).toBe(false)
    expect(encFlagRes.status).toBe('encrypted-blocked')

    documentEncryptionSessions.markEncryptedPath(path.join(wsDir, 'locked.md'))
    const encPathRes = await service.recognizeImage({
      workspaceRoot: wsDir,
      documentPath: path.join(wsDir, 'locked.md'),
      imagePath: pngPath
    })
    expect(encPathRes.ok).toBe(false)
    expect(encPathRes.status).toBe('encrypted-blocked')

    // Zero subprocesses should have been spawned for any blocked call
    expect(captured).toHaveLength(0)
  })

  it('bridges macOS Vision & Windows WinRT with shell: false, timeout killing, and graceful Linux downgrade', async() => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-ocr-plat-'))
    tempDirs.push(tmpRoot)
    const wsDir = path.join(tmpRoot, 'ws')
    fs.mkdirSync(path.join(wsDir, '.assets'), { recursive: true })
    const pngPath = path.join(wsDir, '.assets', 'shot.png')
    fs.writeFileSync(pngPath, Buffer.from([137, 80, 78, 71]))

    // 1. macOS Vision bridge (shell: false, fixed argv, positional imagePath)
    const macCalls: Array<{ command: string; args: readonly string[]; shell: unknown }> = []
    const macRunner = new ExternalCliRunner({
      spawnImpl: createMockChildSpawn({
        stdout: JSON.stringify({ lines: ['Hello Inkiva', 'Offline OCR'], confidence: 0.98 }),
        capture: macCalls
      })
    })
    const macService = new MainNativeOcrService({ runner: macRunner, platform: 'darwin' })
    const macRes = await macService.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: '.assets/shot.png',
      languages: ['en-US', 'zh-Hans']
    })
    expect(macRes.ok).toBe(true)
    expect(macRes.engine).toBe('macos-vision')
    expect(macRes.text).toBe('Hello Inkiva\nOffline OCR')
    expect(macRes.lines).toEqual(['Hello Inkiva', 'Offline OCR'])
    expect(macCalls[0]?.command).toBe('/usr/bin/swift')
    expect(macCalls[0]?.shell).toBe(false)
    expect(macCalls[0]?.args[0]).toBe('-')
    expect(macCalls[0]?.args[1]).toBe(fs.realpathSync(pngPath))

    // 2. Windows WinRT PowerShell -EncodedCommand bridge (shell: false, env var path)
    const winCalls: Array<{
      command: string
      args: readonly string[]
      shell: unknown
      env?: NodeJS.ProcessEnv
    }> = []
    const winRunner = new ExternalCliRunner({
      spawnImpl: createMockChildSpawn({
        stdout: JSON.stringify({ text: 'WinRT Line 1', lines: ['WinRT Line 1'] }),
        capture: winCalls
      })
    })
    const winService = new MainNativeOcrService({ runner: winRunner, platform: 'win32' })
    const winRes = await winService.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: pngPath
    })
    expect(winRes.ok).toBe(true)
    expect(winRes.engine).toBe('windows-ocr')
    expect(winRes.text).toBe('WinRT Line 1')
    expect(winCalls[0]?.command).toBe('powershell.exe')
    expect(winCalls[0]?.shell).toBe(false)
    expect(winCalls[0]?.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand'])
    expect(winCalls[0]?.env?.INKIVA_OCR_IMAGE_PATH).toBe(fs.realpathSync(pngPath))

    // Ensure command builders never interpolate path characters into scripts
    const trickyPath = 'C:\\dir\\a"b\'c$(whoami).png'
    const winSpec = buildWindowsWinRtOcrSpec(trickyPath)
    expect(winSpec.env?.INKIVA_OCR_IMAGE_PATH).toBe(trickyPath)
    const macSpec = buildMacVisionOcrSpec('/tmp/a";rm -rf /.png')
    expect(macSpec.stdin).not.toContain('/tmp/a')
    expect(macSpec.args[1]).toBe('/tmp/a";rm -rf /.png')

    // 3. Timeout kills process cleanly and returns structured timeout status
    const slowRunner = new ExternalCliRunner({
      spawnImpl: createMockChildSpawn({ delayMs: 250 })
    })
    const slowService = new MainNativeOcrService({
      runner: slowRunner,
      platform: 'darwin',
      defaultTimeoutMs: 30
    })
    const timeoutRes = await slowService.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: pngPath,
      timeoutMs: 30
    })
    expect(timeoutRes.ok).toBe(false)
    expect(timeoutRes.status).toBe('timeout')

    // 4. Linux graceful unsupported-platform downgrade
    const linuxService = new MainNativeOcrService({ runner: macRunner, platform: 'linux' })
    const cap = await linuxService.checkCapability()
    expect(cap.available).toBe(false)
    expect(cap.status).toBe('unsupported-platform')
    const linuxRes = await linuxService.recognizeImage({
      workspaceRoot: wsDir,
      imagePath: pngPath
    })
    expect(linuxRes.ok).toBe(false)
    expect(linuxRes.status).toBe('unsupported-platform')
    expect(linuxRes.engine).toBe('none')

    // Plain output parser fallback
    expect(parseNativeOcrOutput('Alpha\nBeta\n')).toEqual({
      text: 'Alpha\nBeta',
      lines: ['Alpha', 'Beta'],
      confidence: null,
      languageUsed: null
    })
  })

  it('registers @inkiva/kernel optional plugin with zero eager probing and enforces IPC trusted window root', async() => {
    const mockBridge = {
      checkCapability: vi.fn().mockResolvedValue({
        available: true,
        platform: 'darwin',
        engine: 'macos-vision',
        executablePath: '/usr/bin/swift',
        status: 'ready'
      }),
      recognizeImage: vi.fn().mockResolvedValue({
        ok: true,
        status: 'ok',
        engine: 'macos-vision',
        text: 'Extracted',
        lines: ['Extracted'],
        confidence: 0.99,
        languageUsed: 'en-US',
        targetPath: '/ws/.assets/a.png',
        durationMs: 12
      })
    }

    const ctx = new Context()
    const pluginHandle = ctx.plugin(
      createNativeOcrPlugin({
        initialConfig: { enabled: true, bridge: mockBridge }
      })
    )

    // Startup/registration must not trigger any capability probe or subprocess
    expect(mockBridge.checkCapability).not.toHaveBeenCalled()
    expect(mockBridge.recognizeImage).not.toHaveBeenCalled()

    const svc = ctx.get<NativeOcrService>(NATIVE_OCR_SERVICE_NAME)
    expect(svc).toBeDefined()
    const res = await svc?.recognizeImage({ imagePath: '.assets/a.png' })
    expect(res?.ok).toBe(true)
    expect(mockBridge.recognizeImage).toHaveBeenCalledTimes(1)
    pluginHandle.dispose()
    ctx.dispose()

    // Disabled plugin stays inert without calling bridge
    const disabledCtx = new Context()
    const disabledSpy = vi.fn()
    disabledCtx.plugin(
      createNativeOcrPlugin({
        initialConfig: {
          enabled: false,
          bridge: { checkCapability: disabledSpy, recognizeImage: disabledSpy }
        }
      })
    )
    const disabledSvc = disabledCtx.get<NativeOcrService>(NATIVE_OCR_SERVICE_NAME)
    const disabledRes = await disabledSvc?.recognizeImage({ imagePath: '.assets/a.png' })
    expect(disabledRes?.ok).toBe(false)
    expect(disabledSpy).not.toHaveBeenCalled()
    disabledCtx.dispose()

    // IPC Contract Closure & structuredClone-safe payload sanitizer + trusted window root
    expect(NATIVE_OCR_CHANNELS.recognizeImage).toBe('mt::native-ocr::recognize-image')
    expect(NATIVE_OCR_CHANNELS.checkCapability).toBe('mt::native-ocr::check-capability')
    type RecognizeArgs = IpcInvokeChannels['mt::native-ocr::recognize-image']['args']
    const args: RecognizeArgs = [
      toPlainNativeOcrRecognizeRequest({
        tabId: 'tab-1',
        documentPath: '/ws/doc.md',
        workspaceRoot: '/ws',
        imagePath: '.assets/a.png',
        languages: ['en-US'],
        isEncryptedDocument: false
      })
    ]
    expect(() => structuredClone(args)).not.toThrow()

    vi.resetModules()
    const handlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
    const recognizeImageMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 'ok',
      engine: 'macos-vision',
      text: 'ok',
      lines: ['ok'],
      confidence: 1,
      languageUsed: null,
      targetPath: '/trusted-ws/.assets/a.png',
      durationMs: 1
    })
    const resolveWindowWorkspaceRootMock = vi.fn().mockReturnValue('/trusted-ws')

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (channel: string, listener: (event: unknown, req: unknown) => Promise<unknown>) => {
          handlers.set(channel, listener)
        }
      }
    }))
    vi.doMock('../../../src/main/ipc/workspaceRead', () => ({
      resolveWindowWorkspaceRoot: resolveWindowWorkspaceRootMock
    }))
    vi.doMock('../../../src/main/nativeOcr/nativeOcrService', () => ({
      sharedNativeOcrService: {
        recognizeImage: recognizeImageMock,
        checkCapability: vi.fn()
      }
    }))

    try {
      const { registerNativeOcrHandlers } = await import('../../../src/main/ipc/nativeOcr')
      registerNativeOcrHandlers()
      const handler = handlers.get(NATIVE_OCR_CHANNELS.recognizeImage)
      expect(handler).toBeTypeOf('function')
      await handler?.(
        { sender: { id: 9 } },
        {
          tabId: 'tab-1',
          workspaceRoot: '/etc/evil-forged',
          imagePath: '.assets/a.png'
        }
      )
      expect(recognizeImageMock).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceRoot: '/trusted-ws',
          imagePath: '.assets/a.png'
        })
      )
      expect(recognizeImageMock.mock.calls[0]?.[0]?.workspaceRoot).not.toBe('/etc/evil-forged')
    } finally {
      vi.doUnmock('electron')
      vi.doUnmock('../../../src/main/ipc/workspaceRead')
      vi.doUnmock('../../../src/main/nativeOcr/nativeOcrService')
      vi.resetModules()
    }
  })
})
