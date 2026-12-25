import { EventEmitter } from 'events'
import fs from 'fs'
import type * as childProcessType from 'child_process'
import type * as fsExtraType from 'fs-extra'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const FILE_PATH = '$' + '{filePath}'

const { httpRequestMock, spawnMock, execMock, fsExistsMock, ipcHandleMock } = vi.hoisted(() => ({
  httpRequestMock: vi.fn(),
  spawnMock: vi.fn(),
  execMock: vi.fn(),
  fsExistsMock: vi.fn((_p: string) => false),
  ipcHandleMock: vi.fn()
}))

vi.mock('http', () => ({ default: { request: httpRequestMock } }))
vi.mock('https', () => ({ default: { request: vi.fn() } }))
vi.mock('child_process', async(importOriginal) => {
  const actual = await importOriginal<typeof childProcessType>()
  const mod = (actual as unknown as { default?: typeof childProcessType }).default ?? actual
  return {
    ...mod,
    default: { ...mod, spawn: spawnMock, exec: execMock },
    spawn: spawnMock,
    exec: execMock
  }
})
vi.mock('fs-extra', async(importOriginal) => {
  const actual = await importOriginal<typeof fsExtraType>()
  const mod = (actual as unknown as { default?: typeof fsExtraType }).default ?? actual
  return {
    ...mod,
    default: {
      ...mod,
      pathExistsSync: fsExistsMock
    },
    pathExistsSync: fsExistsMock
  }
})
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: {
    handle: ipcHandleMock,
    on: vi.fn(),
    emit: vi.fn()
  }
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

vi.mock('electron-store', () => ({
  default: class MockElectronStore {
    private data: Record<string, unknown> = {}
    get(key: string) {
      return this.data[key]
    }

    set(key: string | Record<string, unknown>, value?: unknown) {
      if (typeof key === 'string') this.data[key] = value
      else Object.assign(this.data, key)
    }

    get store() {
      return this.data
    }

    set store(next: Record<string, unknown>) {
      this.data = { ...next }
    }
  }
}))

interface FakeChildProcess extends EventEmitter {
  stdout: EventEmitter
  stderr: EventEmitter
  kill: ReturnType<typeof vi.fn>
}

const createFakeChild = (): FakeChildProcess => {
  const child = new EventEmitter() as FakeChildProcess
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kill = vi.fn(() => true)
  return child
}

interface FakeHttpResponse extends EventEmitter {
  statusCode: number
  setEncoding: ReturnType<typeof vi.fn>
}

const createHttpResponse = (statusCode: number): FakeHttpResponse => {
  const res = new EventEmitter() as FakeHttpResponse
  res.statusCode = statusCode
  res.setEncoding = vi.fn()
  return res
}

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

describe('BL-068 PicList & Custom CLI uploader backend', () => {
  beforeEach(() => {
    httpRequestMock.mockReset()
    spawnMock.mockReset()
    execMock.mockReset()
    fsExistsMock.mockReset()
    fsExistsMock.mockReturnValue(false)
    ipcHandleMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('provides platform defaults and builds local HTTP URLs for PicList', async() => {
    const picgoApp = await import('main_renderer/ipc/picgoApp')
    expect(picgoApp.getDefaultPiclistAppPath('win32')).toBe('C:\\Program Files\\PicList\\PicList.exe')
    expect(picgoApp.getDefaultPiclistAppPath('darwin')).toBe('/Applications/PicList.app/Contents/MacOS/PicList')
    expect(picgoApp.buildLocalPiclistServerUrl(36677)).toBe('http://127.0.0.1:36677')
    expect(picgoApp.buildLocalPiclistServerUrl(36688)).toBe('http://127.0.0.1:36688')
    expect(() => picgoApp.buildLocalPiclistServerUrl(0)).toThrow()
    expect(() => picgoApp.buildLocalPiclistServerUrl(70000)).toThrow()
  })

  it('uploads via PicList HTTP server on custom local port using shared picgoApp channel', async() => {
    const requestedUrls: string[] = []
    httpRequestMock.mockImplementation(
      (
        url: URL,
        _options: { method: string },
        cb: (res: FakeHttpResponse) => void
      ) => {
        requestedUrls.push(url.toString())
        const isHeartbeat = url.pathname === '/heartbeat'
        return {
          setTimeout: vi.fn(),
          destroy: vi.fn(),
          once: vi.fn(),
          write: vi.fn(),
          end: vi.fn(() => {
            const res = createHttpResponse(200)
            cb(res)
            res.emit(
              'data',
              isHeartbeat ? 'ok' : JSON.stringify({ success: true, result: ['https://cdn.piclist.dev/a.png'] })
            )
            res.emit('end')
          })
        }
      }
    )

    const picgoApp = await import('main_renderer/ipc/picgoApp')
    const url = await picgoApp.uploadByPiclistHttp('/tmp/shot.png', 36699, '')

    expect(url).toBe('https://cdn.piclist.dev/a.png')
    expect(requestedUrls).toEqual([
      'http://127.0.0.1:36699/heartbeat',
      'http://127.0.0.1:36699/upload'
    ])
  })

  it('expands filePath placeholder or appends local path when absent', async() => {
    const uploader = await import('main_renderer/ipc/uploader')

    expect(uploader.parseCliArgsTemplate(`upload --bucket "my blog" ${FILE_PATH}`)).toEqual([
      'upload',
      '--bucket',
      'my blog',
      FILE_PATH
    ])
    expect(uploader.expandCliArgs(['upload', FILE_PATH], '/tmp/a b.png')).toEqual([
      'upload',
      '/tmp/a b.png'
    ])
    expect(uploader.expandCliArgs([`--file=${FILE_PATH}`, '--json'], '/tmp/img.png')).toEqual([
      '--file=/tmp/img.png',
      '--json'
    ])
    expect(uploader.expandCliArgs(['upload', '--quiet'], '/tmp/img.png')).toEqual([
      'upload',
      '--quiet',
      '/tmp/img.png'
    ])
    expect(uploader.expandCliArgs([], '/tmp/img.png')).toEqual(['/tmp/img.png'])
  })

  it('spawns custom CLI strictly with shell: false and parses stdout URL', async() => {
    spawnMock.mockImplementation(() => {
      const child = createFakeChild()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('uploading...\nhttps://cdn.inkiva.dev/test.webp\n'))
        child.emit('close', 0)
      })
      return child
    })

    const uploader = await import('main_renderer/ipc/uploader')
    const result = await uploader.runCustomCliProcess('/opt/homebrew/bin/picgo', ['upload', '/tmp/a.png'])

    expect(spawnMock).toHaveBeenCalledTimes(1)
    const [cmd, args, opts] = spawnMock.mock.calls[0]
    expect(cmd).toBe('/opt/homebrew/bin/picgo')
    expect(args).toEqual(['upload', '/tmp/a.png'])
    expect(opts.shell).toBe(false)
    expect(result).toEqual(expect.objectContaining({
      ok: true,
      url: 'https://cdn.inkiva.dev/test.webp',
      exitCode: 0
    }))
  })

  it('truncates stderr to 16 KB and reports failure when exit is non-zero or stdout lacks URL', async() => {
    const oversizedStderr = Buffer.alloc(20 * 1024, 'x')
    spawnMock.mockImplementation(() => {
      const child = createFakeChild()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('no url here\n'))
        child.stderr.emit('data', oversizedStderr)
        child.emit('close', 1)
      })
      return child
    })

    const uploader = await import('main_renderer/ipc/uploader')
    const result = await uploader.runCustomCliProcess('/usr/local/bin/my-upload', ['/tmp/a.png'])

    expect(result.ok).toBe(false)
    expect(result.exitCode).toBe(1)
    expect(result.stderrTruncated).toBe(true)
    expect(Buffer.byteLength(result.stderr || '', 'utf8')).toBeLessThanOrEqual(16 * 1024)

    spawnMock.mockImplementationOnce(() => {
      const child = createFakeChild()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('uploaded ok without link\n'))
        child.emit('close', 0)
      })
      return child
    })

    const noUrlResult = await uploader.runCustomCliProcess('/usr/local/bin/my-upload', ['/tmp/a.png'])
    expect(noUrlResult.ok).toBe(false)
    expect(noUrlResult.error).toContain('no valid HTTP(S) URL')
  })

  it('aborts custom CLI with timeout error after 30s', async() => {
    vi.useFakeTimers()
    let spawnedChild: FakeChildProcess | null = null
    spawnMock.mockImplementation(() => {
      spawnedChild = createFakeChild()
      return spawnedChild
    })

    const uploader = await import('main_renderer/ipc/uploader')
    const promise = uploader.runCustomCliProcess('/usr/local/bin/slow-cli', ['/tmp/a.png'])

    await vi.advanceTimersByTimeAsync(30_000)
    const result = await promise

    expect(spawnedChild!.kill).toHaveBeenCalledWith('SIGTERM')
    expect(result.ok).toBe(false)
    expect(result.timedOut).toBe(true)
  })

  it('handles test-custom-cli and test-piclist IPCs using PICGO_TEST_IMAGE and cleans up temp files', async() => {
    const tempFiles: string[] = []
    spawnMock.mockImplementation((_cmd: string, args: string[]) => {
      const fileArg = args[args.length - 1]
      tempFiles.push(fileArg)
      expect(fs.existsSync(fileArg)).toBe(true)
      const child = createFakeChild()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('https://img.inkiva.dev/uploads/ok.png\n'))
        child.emit('close', 0)
      })
      return child
    })

    const uploader = await import('main_renderer/ipc/uploader')
    uploader.registerUploaderHandlers({
      getDataCenter: () => ({
        getAll: async() => ({
          currentUploader: 'cliScript',
          cliCommand: '/usr/local/bin/custom-cli',
          cliArgs: ['upload', FILE_PATH]
        })
      })
    })

    const customTestCall = ipcHandleMock.mock.calls.find(([channel]) => channel === 'mt::uploader::test-custom-cli')
    const piclistTestCall = ipcHandleMock.mock.calls.find(([channel]) => channel === 'mt::uploader::test-piclist')
    expect(customTestCall).toBeDefined()
    expect(piclistTestCall).toBeDefined()

    const customHandler = customTestCall![1] as (_e: unknown, req: { cliCommand: string; cliArgs: string[] }) => Promise<{
      ok: boolean
      url?: string
    }>
    const piclistHandler = piclistTestCall![1] as (_e: unknown, req: { mode: 'http' | 'cli'; port: number; appPath: string }) => Promise<{
      ok: boolean
      url?: string
    }>

    const customRes = await customHandler({}, {
      cliCommand: '/usr/local/bin/custom-cli',
      cliArgs: ['upload', FILE_PATH]
    })
    expect(customRes.ok).toBe(true)
    expect(customRes.url).toBe('https://img.inkiva.dev/uploads/ok.png')

    const piclistCliRes = await piclistHandler({}, {
      mode: 'cli',
      port: 36677,
      appPath: '/Applications/PicList.app'
    })
    expect(piclistCliRes.ok).toBe(true)
    const expectedPiclistExecutable = process.platform === 'darwin'
      ? '/Applications/PicList.app/Contents/MacOS/PicList'
      : '/Applications/PicList.app'
    expect(spawnMock.mock.calls[1][0]).toBe(expectedPiclistExecutable)
    expect(spawnMock.mock.calls[1][2].shell).toBe(false)

    for (const tmp of tempFiles) {
      expect(fs.existsSync(tmp)).toBe(false)
    }
  })

  it('keeps legacy cliScript upload compatible when cliCommand is omitted', async() => {
    const tmpDir = fs.mkdtempSync('/tmp/inkiva-bl068-legacy-')
    const imgPath = resolve(tmpDir, 'pic.png')
    fs.writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

    spawnMock.mockImplementation(() => {
      const child = createFakeChild()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('https://legacy.example/a.png\n'))
        child.emit('close', 0)
      })
      return child
    })

    try {
      const uploader = await import('main_renderer/ipc/uploader')
      uploader.registerUploaderHandlers({
        getDataCenter: () => ({
          getAll: async() => ({
            currentUploader: 'cliScript',
            cliScript: '/usr/local/bin/legacy-upload.sh'
          })
        })
      })
      const uploadCall = ipcHandleMock.mock.calls.find(([channel]) => channel === 'mt::uploader::upload')
      expect(uploadCall).toBeDefined()
      const handler = uploadCall?.[1] as (_e: unknown, req: unknown) => Promise<string>

      const url = await handler({}, {
        pathname: resolve(tmpDir, 'a.md'),
        image: imgPath,
        isPath: true,
        preferences: {
          currentUploader: 'cliScript',
          cliScript: '/usr/local/bin/legacy-upload.sh'
        }
      })

      expect(url).toBe('https://legacy.example/a.png')
      expect(spawnMock).toHaveBeenCalledWith(
        '/usr/local/bin/legacy-upload.sh',
        [imgPath],
        expect.objectContaining({ shell: false })
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('spawns picgo CLI with shell: false and never invokes exec for filenames with shell metacharacters', async() => {
    const tmpDir = fs.mkdtempSync(resolve('/tmp', 'inkiva-picgo-safe-'))
    const imgPath = resolve(tmpDir, 'photo$(echo pwn)`id`.png')
    fs.writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

    execMock.mockImplementation((_cmd: string, _opts: unknown, cb: (err: Error | null) => void) => {
      cb(new Error('exec must not be used for picgo uploads'))
    })
    fsExistsMock.mockImplementation((p: string) => p === '/usr/local/bin/picgo')
    spawnMock.mockImplementation(() => {
      const child = createFakeChild()
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('[PicGo SUCCESS]: https://cdn.example/safe.png\n'))
        child.emit('close', 0)
      })
      return child
    })

    try {
      const uploader = await import('main_renderer/ipc/uploader')
      uploader.registerUploaderHandlers({
        getDataCenter: () => ({
          getAll: async() => ({
            currentUploader: 'picgo',
            cliScript: ''
          })
        })
      })
      const uploadCall = ipcHandleMock.mock.calls.find(([channel]) => channel === 'mt::uploader::upload')
      expect(uploadCall).toBeDefined()
      const handler = uploadCall?.[1] as (_e: unknown, req: unknown) => Promise<string>

      const url = await handler({}, {
        pathname: resolve(tmpDir, 'doc.md'),
        image: imgPath,
        isPath: true,
        preferences: {
          currentUploader: 'picgo',
          cliScript: ''
        }
      })

      expect(url).toBe('https://cdn.example/safe.png')
      expect(execMock).not.toHaveBeenCalled()
      expect(spawnMock).toHaveBeenCalledWith(
        expect.any(String),
        ['u', imgPath],
        expect.objectContaining({ shell: false })
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('BL-068 renderer uploader prefs, UI and 10-locale contracts', () => {
  it('forwards piclist and custom cli preferences cleanly via uploadImage', async() => {
    const uploadImageFn = vi.fn((_payload?: unknown) => Promise.resolve('https://cdn.example/up.png'))
    const win = window as unknown as { uploader?: { uploadImage: typeof uploadImageFn } }
    win.uploader = { uploadImage: uploadImageFn }

    const { uploadImage } = await import('@/util/fileSystem')

    await uploadImage('/tmp/doc.md', '/tmp/pic.png', {
      currentUploader: 'piclist',
      piclistMode: 'http',
      piclistPort: 36789,
      piclistAppPath: '/Applications/PicList.app/Contents/MacOS/PicList'
    })
    const firstCall = uploadImageFn.mock.calls[0]?.[0] as { preferences: unknown }
    expect(firstCall.preferences).toEqual({
      currentUploader: 'piclist',
      cliScript: '',
      piclistMode: 'http',
      piclistPort: 36789,
      piclistAppPath: '/Applications/PicList.app/Contents/MacOS/PicList'
    })

    await uploadImage('/tmp/doc.md', '/tmp/pic.png', {
      currentUploader: 'cliScript',
      cliCommand: '/opt/homebrew/bin/picgo',
      cliArgs: ['upload', FILE_PATH]
    })
    const secondCall = uploadImageFn.mock.calls[1]?.[0] as { preferences: unknown }
    expect(secondCall.preferences).toEqual({
      currentUploader: 'cliScript',
      cliScript: '',
      cliCommand: '/opt/homebrew/bin/picgo',
      cliArgs: ['upload', FILE_PATH]
    })
  })

  it('registers piclist service after picgoApp and renders BL-068 controls in uploader UI', () => {
    const servicesSrc = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/prefComponents/image/components/uploader/services.ts'),
      'utf8'
    )
    expect(servicesSrc).toContain("'piclist'")
    expect(servicesSrc).toMatch(/picgoApp[\s\S]*picgo:[\s\S]*piclist:[\s\S]*cliScript:/)

    const vueSrc = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/prefComponents/image/components/uploader/index.vue'),
      'utf8'
    )
    expect(vueSrc).toContain('uploader-piclist-panel')
    expect(vueSrc).toContain('uploader-custom-cli-panel')
    expect(vueSrc).toContain('custom-cli-filepath-chip')
    expect(vueSrc).toContain('custom-cli-security-hint')
    expect(vueSrc).toContain('custom-cli-test-upload-btn')
    expect(vueSrc).toContain('custom-cli-copy-stderr-btn')
    expect(vueSrc).toContain('piclist-test-upload-btn')
    expect(vueSrc).toContain('piclist-port-input')
  })

  it('ships complete BL-068 keys across all 10 locales without nested vue-i18n placeholders', () => {
    const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'tr', 'zh-CN', 'zh-TW']
    for (const lang of locales) {
      const json = JSON.parse(
        readFileSync(resolve(desktopRoot, `static/locales/${lang}.json`), 'utf8')
      ) as { preferences: { image: { uploader: Record<string, unknown> } } }
      const u = json.preferences.image.uploader as {
        browse?: string
        testUpload?: string
        copyStderr?: string
        services?: Record<string, string>
        piclist?: Record<string, string>
        customCli?: Record<string, string>
      }
      expect(u.browse).toBeTruthy()
      expect(u.testUpload).toBeTruthy()
      expect(u.copyStderr).toBeTruthy()
      expect(u.services?.piclist).toBeTruthy()
      expect(u.services?.cliScript).toBeTruthy()
      expect(u.piclist?.modeLabel).toBeTruthy()
      expect(u.piclist?.portLabel).toBeTruthy()
      expect(u.customCli?.executableLabel).toBeTruthy()
      expect(u.customCli?.argsLabel).toBeTruthy()
      expect(u.customCli?.securityHint).toBeTruthy()
      expect(JSON.stringify(u)).not.toContain(FILE_PATH)
    }
  })
})
