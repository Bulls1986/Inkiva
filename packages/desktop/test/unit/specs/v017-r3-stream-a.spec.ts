import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type * as childProcessType from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  ipcHandle: new Map<string, (...args: unknown[]) => unknown>(),
  ipcOn: new Map<string, (...args: unknown[]) => unknown>(),
  appOn: new Map<string, Array<(...args: unknown[]) => unknown>>(),
  spawn: vi.fn(),
  httpRequest: vi.fn(),
  openPath: vi.fn(async(..._args: unknown[]) => ''),
  showOpenDialog: vi.fn(async(..._args: unknown[]) => ({ canceled: true, filePaths: [] as string[] })),
  showSaveDialog: vi.fn(async(..._args: unknown[]) => ({ canceled: true, filePath: undefined as string | undefined })),
  workspaceRoot: null as string | null,
  userDataPath: '' as string,
  sessionWebRequest: {
    onBeforeRequest: vi.fn(),
    onCompleted: vi.fn(),
    onErrorOccurred: vi.fn()
  },
  browserWindowCtor: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    on: vi.fn((event: string, cb: (...args: unknown[]) => unknown) => {
      const list = mocks.appOn.get(event) ?? []
      list.push(cb)
      mocks.appOn.set(event, list)
    }),
    getPath: vi.fn((name: string) => (name === 'userData' ? mocks.userDataPath || os.tmpdir() : os.tmpdir()))
  },
  BrowserWindow: Object.assign(
    function MockBrowserWindow(opts: unknown) {
      return mocks.browserWindowCtor(opts)
    },
    {
      fromWebContents: vi.fn((sender: { __win?: unknown }) => sender?.__win ?? null),
      getFocusedWindow: vi.fn(() => null),
      getAllWindows: vi.fn(() => [])
    }
  ),
  dialog: {
    showOpenDialog: (...args: unknown[]) => mocks.showOpenDialog(...args),
    showSaveDialog: (...args: unknown[]) => mocks.showSaveDialog(...args)
  },
  shell: {
    openPath: (...args: unknown[]) => mocks.openPath(...args)
  },
  session: {
    fromPartition: vi.fn(() => ({
      webRequest: mocks.sessionWebRequest
    }))
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.ipcHandle.set(channel, handler)
    }),
    on: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.ipcOn.set(channel, handler)
    }),
    emit: vi.fn()
  }
}))

vi.mock('child_process', async(importOriginal) => {
  const actual = await importOriginal<typeof childProcessType>()
  const mod = (actual as unknown as { default?: typeof childProcessType }).default ?? actual
  return {
    ...mod,
    default: { ...mod, spawn: mocks.spawn },
    spawn: mocks.spawn
  }
})

vi.mock('http', () => ({
  default: { request: mocks.httpRequest },
  request: mocks.httpRequest
}))

vi.mock('https', () => ({
  default: { request: mocks.httpRequest },
  request: mocks.httpRequest
}))

vi.mock('main_renderer/ipc/workspaceRead', () => ({
  resolveWindowWorkspaceRoot: () => mocks.workspaceRoot
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

vi.mock('ced', () => ({
  default: vi.fn(() => 'UTF-8')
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

import {
  DEFAULT_SCRYPT_PARAMS,
  INKIVA_ENCRYPTION_BEGIN,
  INKIVA_ENCRYPTION_END,
  formatEncryptedEnvelope,
  isEncryptedDocumentContent,
  parseEncryptedEnvelope
} from '@shared/encryption/documentEncryptionFormat'
import {
  decryptDocumentEnvelope,
  encryptDocumentEnvelope,
  isEncryptedFileOnDisk
} from 'main_renderer/encryption/documentEncryption'
import { documentEncryptionSessions } from 'main_renderer/encryption/encryptionSessionStore'
import { registerEncryptionHandlers } from 'main_renderer/ipc/encryption'
import { registerFsHandlers } from 'main_renderer/ipc/fs'
import { registerCmdHandlers } from 'main_renderer/ipc/cmd'
import { registerGitHandlers } from 'main_renderer/ipc/git'
import { registerCssSnippetsHandlers } from 'main_renderer/ipc/cssSnippets'
import { registerUploaderHandlers, runCustomCliProcess } from 'main_renderer/ipc/uploader'
import { isPicgoServerAvailable } from 'main_renderer/ipc/picgoApp'
import { buildImageExportStyleTag } from 'main_renderer/imageExport/longImageExportService'
import { ENCRYPTION_CHANNELS } from '@shared/types/encryption'
import { GIT_CHANNELS } from '@shared/types/git'

const tmpDirs: string[] = []
const makeTmp = (prefix = 'inkiva-r3-a-'): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

beforeEach(() => {
  mocks.ipcHandle.clear()
  mocks.ipcOn.clear()
  mocks.appOn.clear()
  mocks.spawn.mockReset()
  mocks.httpRequest.mockReset()
  mocks.openPath.mockReset().mockResolvedValue('')
  mocks.showOpenDialog.mockReset().mockResolvedValue({ canceled: true, filePaths: [] })
  mocks.sessionWebRequest.onBeforeRequest.mockReset()
  mocks.sessionWebRequest.onCompleted.mockReset()
  mocks.sessionWebRequest.onErrorOccurred.mockReset()
  mocks.workspaceRoot = null
  mocks.userDataPath = makeTmp('inkiva-r3-userdata-')
})

afterEach(() => {
  documentEncryptionSessions.clearAll()
  vi.useRealTimers()
  vi.restoreAllMocks()
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('v0.17.0 R3 Stream A: P0-1 Uploader & DataCenter security', () => {
  it('rejects unauthorized cliCommand in mt::uploader::test-custom-cli without spawning', async() => {
    registerUploaderHandlers()
    const handler = mocks.ipcHandle.get('mt::uploader::test-custom-cli')
    expect(handler).toBeTypeOf('function')

    const result = await handler!({}, { cliCommand: '/bin/sh', cliArgs: ['-c', 'echo pwned'] }) as {
      ok: boolean
      error?: string
    }
    expect(result.ok).toBe(false)
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it('sends SIGKILL fallback 1500ms after SIGTERM when custom CLI ignores SIGTERM', async() => {
    vi.useFakeTimers()
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter
      stderr: EventEmitter
      kill: ReturnType<typeof vi.fn>
    }
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = vi.fn(() => true)
    mocks.spawn.mockReturnValue(child)

    const promise = runCustomCliProcess('/usr/local/bin/stubborn', ['/tmp/a.png'], { timeoutMs: 1000 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    expect(child.kill).not.toHaveBeenCalledWith('SIGKILL')

    await vi.advanceTimersByTimeAsync(1500)
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')

    const res = await promise
    expect(res.timedOut).toBe(true)
  })

  it('destroys PicGo HTTP request when response exceeds 1 MB', async() => {
    let destroyedErr: Error | undefined
    mocks.httpRequest.mockImplementation(
      (_url: URL, _opts: unknown, cb: (res: EventEmitter & { statusCode: number; setEncoding: () => void }) => void) => {
        const res = new EventEmitter() as EventEmitter & { statusCode: number; setEncoding: () => void }
        res.statusCode = 200
        res.setEncoding = vi.fn()
        const req = {
          setTimeout: vi.fn(),
          write: vi.fn(),
          destroy: vi.fn((err?: Error) => {
            destroyedErr = err
            req._emitError?.(err)
          }),
          _emitError: undefined as ((err?: Error) => void) | undefined,
          once: vi.fn((ev: string, fn: (err?: Error) => void) => {
            if (ev === 'error') req._emitError = fn
          }),
          end: vi.fn(() => {
            cb(res)
            res.emit('data', 'a'.repeat(1024 * 1024 + 16))
            res.emit('end')
          })
        }
        return req
      }
    )

    const ok = await isPicgoServerAvailable('http://127.0.0.1:36677')
    expect(ok).toBe(false)
    expect(destroyedErr?.message).toMatch(/1\s*MB/i)
  })

  it('DataCenter.removeImage removes { url, timeStamp } object entries', async() => {
    const dir = makeTmp('inkiva-dc-')
    const { default: DataCenter } = await import('main_renderer/dataCenter')
    const dc = new DataCenter({ dataCenterPath: dir, userDataPath: dir })
    const fakeStore: Record<string, unknown> = {
      cloudImages: [{ url: 'https://cdn.example/a.png', timeStamp: 123 }]
    }
    ;(dc as unknown as { _store: unknown })._store = {
      get: (k: string) => fakeStore[k],
      set: (k: string, v: unknown) => { fakeStore[k] = v }
    }
    dc.removeImage('cloudImages', 'https://cdn.example/a.png')
    expect(fakeStore.cloudImages).toEqual([])
  })
})

describe('v0.17.0 R3 Stream A: P0-2 fs IPC boundaries, encryption guard, stat/lstat', () => {
  it('blocks sensitive paths and paths outside allowed workspace/userData/tmp boundaries', async() => {
    const ws = makeTmp('inkiva-ws-')
    mocks.workspaceRoot = ws
    registerFsHandlers()

    const readHandler = mocks.ipcHandle.get('mt::fs::read-file')!
    const writeHandler = mocks.ipcHandle.get('mt::fs::write-file')!
    const sensitive = path.join(ws, '.ssh', 'id_rsa')
    fs.mkdirSync(path.dirname(sensitive), { recursive: true })
    fs.writeFileSync(sensitive, 'secret', 'utf8')

    await expect(readHandler({}, sensitive)).rejects.toThrow(/Invalid filesystem/i)
    await expect(readHandler({}, path.join(ws, '.env'))).rejects.toThrow(/Invalid filesystem/i)
    await expect(writeHandler({}, '/etc/passwd', 'nope')).rejects.toThrow(/Invalid filesystem/i)
  })

  it('blocks plaintext overwrite via mt::fs::write-file on encrypted document paths', async() => {
    const ws = makeTmp('inkiva-enc-fs-')
    mocks.workspaceRoot = ws
    const encFile = path.join(ws, 'secret.md')
    fs.writeFileSync(encFile, 'encrypted', 'utf8')
    documentEncryptionSessions.markEncryptedPath(encFile)
    registerFsHandlers()

    const writeHandler = mocks.ipcHandle.get('mt::fs::write-file')!
    const outputHandler = mocks.ipcHandle.get('mt::fs::output-file')!
    const unlinkHandler = mocks.ipcHandle.get('mt::fs::unlink')!

    await expect(writeHandler({}, encFile, 'plaintext')).rejects.toThrow(/encrypted/i)
    await expect(outputHandler({}, encFile, 'plaintext')).rejects.toThrow(/encrypted/i)
    await expect(unlinkHandler({}, encFile)).rejects.toThrow(/encrypted/i)
  })

  it('mt::fs::stat reports isSymbolicLink: true using lstat', async() => {
    const ws = makeTmp('inkiva-stat-')
    mocks.workspaceRoot = ws
    const target = path.join(ws, 'real.md')
    const link = path.join(ws, 'link.md')
    fs.writeFileSync(target, 'hi', 'utf8')
    fs.symlinkSync(target, link)
    registerFsHandlers()

    const statHandler = mocks.ipcHandle.get('mt::fs::stat')!
    const info = await statHandler({}, link) as { isSymbolicLink: boolean }
    expect(info.isSymbolicLink).toBe(true)
  })
})

describe('v0.17.0 R3 Stream A: Electron security P1 (cmd, git, cssSnippets, imageExport, preload)', () => {
  it('mt::cmd::exists rejects commands outside allowlist', async() => {
    registerCmdHandlers()
    const handler = mocks.ipcHandle.get('mt::cmd::exists')!
    await expect(handler({}, 'sh')).resolves.toBe(false)
    await expect(handler({}, 'curl; rm -rf /')).resolves.toBe(false)
  })

  it('git IPC rejects dirPath outside window workspace root', async() => {
    const ws = makeTmp('inkiva-git-ws-')
    const outside = makeTmp('inkiva-git-out-')
    mocks.workspaceRoot = ws
    const probeRepo = vi.fn(async() => ({ isGitRepo: true, repoRoot: outside, branch: 'main' }))
    const getStatus = vi.fn(async() => ({ isGitRepo: true, repoRoot: outside, branch: 'main', files: {} }))
    const getHeadContent = vi.fn(async() => 'secret')

    registerGitHandlers(
      { probeRepo, getStatus, getHeadContent, invalidateRepoCache: vi.fn() } as never,
      () => ws
    )

    const probeHandler = mocks.ipcHandle.get(GIT_CHANNELS.probeRepo)!
    const statusHandler = mocks.ipcHandle.get(GIT_CHANNELS.getStatus)!
    const headHandler = mocks.ipcHandle.get(GIT_CHANNELS.showHead)!

    const probeRes = await probeHandler({}, outside) as { isGitRepo: boolean }
    expect(probeRes.isGitRepo).toBe(false)
    expect(probeRepo).not.toHaveBeenCalled()

    const statusRes = await statusHandler({}, outside) as { isGitRepo: boolean }
    expect(statusRes.isGitRepo).toBe(false)
    expect(getStatus).not.toHaveBeenCalled()

    await expect(headHandler({}, path.join(outside, 'a.md'), outside)).resolves.toBeNull()
    expect(getHeadContent).not.toHaveBeenCalled()
  })

  it('mt::css-snippets::open-file refuses symlinks escaping snippets directory', async() => {
    const snippetsDir = path.join(mocks.userDataPath, 'snippets')
    const outsideDir = makeTmp('inkiva-snip-out-')
    fs.mkdirSync(snippetsDir, { recursive: true })
    const evilTarget = path.join(outsideDir, 'evil.css')
    const linkPath = path.join(snippetsDir, 'evil.css')
    fs.writeFileSync(evilTarget, 'body{}', 'utf8')
    fs.symlinkSync(evilTarget, linkPath)

    registerCssSnippetsHandlers()
    const openFileHandler = mocks.ipcHandle.get('mt::css-snippets::open-file')!
    await expect(openFileHandler({}, 'evil.css')).rejects.toThrow(/symlink|escape/i)
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('buildImageExportStyleTag clamps widthPreset and paddingPx', () => {
    const style = buildImageExportStyleTag({
      widthPreset: 999999 as never,
      paddingPx: -50 as never,
      themeMode: 'light',
      dpr: 2
    })
    expect(style).not.toContain('999999px')
    expect(style).not.toContain('-50px')
  })

  it('preload enforces runtime IPC channel allowlists', async() => {
    vi.resetModules()
    const exposed = new Map<string, unknown>()
    const rawInvoke = vi.fn(async() => 'ok')
    const rawSend = vi.fn()
    const rawSendSync = vi.fn((channel: string) => {
      if (channel === 'mt::boot-info') {
        return {
          platform: 'linux',
          arch: 'x64',
          versions: { electron: '45.6.1' },
          env: {},
          paths: { ripgrepBinary: '/tmp/rg', resources: '/tmp/res', cwd: '/tmp' },
          MARKDOWN_INCLUSIONS: ['.md'],
          performance: { enabled: false, traceId: '', mainTimeOriginEpochMs: 0 }
        }
      }
      return 'sync-ok'
    })

    vi.doMock('electron', () => ({
      contextBridge: {
        exposeInMainWorld: vi.fn((key: string, api: unknown) => {
          exposed.set(key, api)
        })
      },
      ipcRenderer: {
        invoke: rawInvoke,
        send: rawSend,
        sendSync: rawSendSync,
        on: vi.fn(),
        once: vi.fn(),
        removeListener: vi.fn(),
        removeAllListeners: vi.fn()
      },
      webFrame: { setZoomFactor: vi.fn(), setZoomLevel: vi.fn() },
      webUtils: { getPathForFile: vi.fn() }
    }))

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await import('../../../src/preload/index')
    } finally {
      errorSpy.mockRestore()
    }

    const electronApi = exposed.get('electron') as {
      ipcRenderer: {
        invoke: (ch: string, ...args: unknown[]) => Promise<unknown>
        send: (ch: string, ...args: unknown[]) => void
        sendSync: (ch: string, ...args: unknown[]) => unknown
      }
    }
    expect(electronApi).toBeDefined()

    // Non-allowlisted channels must be blocked before reaching ipcRenderer
    await expect(
      electronApi.ipcRenderer.invoke('mt::evil::channel')
    ).rejects.toThrow(/Blocked disallowed IPC invoke channel/i)
    expect(rawInvoke).not.toHaveBeenCalled()

    expect(() => electronApi.ipcRenderer.send('mt::evil::send')).toThrow(
      /Blocked disallowed IPC send channel/i
    )
    expect(rawSend).not.toHaveBeenCalledWith('mt::evil::send')

    expect(() => electronApi.ipcRenderer.sendSync('mt::evil::sync')).toThrow(
      /Blocked disallowed IPC sendSync channel/i
    )
    expect(rawSendSync).not.toHaveBeenCalledWith('mt::evil::sync')

    // Allowlisted channels must pass through
    await expect(electronApi.ipcRenderer.invoke('mt::cmd::exists', 'pandoc')).resolves.toBe('ok')
    expect(rawInvoke).toHaveBeenCalledWith('mt::cmd::exists', 'pandoc')

    rawSend.mockClear()
    expect(() => electronApi.ipcRenderer.send('mt::win::close')).not.toThrow()
    expect(rawSend).toHaveBeenCalledWith('mt::win::close')
    expect(() => electronApi.ipcRenderer.send('app-create-editor-window')).not.toThrow()
    expect(rawSend).toHaveBeenCalledWith('app-create-editor-window')
    expect(() => electronApi.ipcRenderer.send('menu-clear-recently-used')).not.toThrow()
    expect(rawSend).toHaveBeenCalledWith('menu-clear-recently-used')
    const observePayload = {
      id: 'mt-0',
      pathname: '/workspace/note.md',
      version: 0,
      reset: true,
      writeMeta: { windowGeneration: 1, tabInstanceId: 'ti-1' }
    }
    expect(() =>
      electronApi.ipcRenderer.send('mt::observe-document-version', observePayload)
    ).not.toThrow()
    expect(rawSend).toHaveBeenCalledWith('mt::observe-document-version', observePayload)

    rawSendSync.mockClear()
    expect(electronApi.ipcRenderer.sendSync('mt::paths::is-same-sync', '/a', '/b')).toBe('sync-ok')
    expect(rawSendSync).toHaveBeenCalledWith('mt::paths::is-same-sync', '/a', '/b')
  })
})

describe('v0.17.0 R3 Stream A: Encryption P1-P2 fixes', () => {
  it('isEncryptedDocumentContent rejects fake quote without END or structured headers', () => {
    const fakeQuote = `${INKIVA_ENCRYPTION_BEGIN}\nSome prose mentioning Version: INKIVA-ENC-v1\n`
    expect(isEncryptedDocumentContent(fakeQuote)).toBe(false)
    const compactEnvelope = `${INKIVA_ENCRYPTION_BEGIN}\nVersion: INKIVA-ENC-v1\nPayload: AAAA\n${INKIVA_ENCRYPTION_END}`
    expect(isEncryptedDocumentContent(compactEnvelope)).toBe(true)
  })

  it('rejects empty password in encryptDocumentEnvelope', async() => {
    await expect(encryptDocumentEnvelope('hello', '')).rejects.toThrow(/empty/i)
  })

  it('returns unsupported-params when scrypt memory exceeds MAX_SCRYPT_MEM', async() => {
    const env = formatEncryptedEnvelope({
      salt: crypto.randomBytes(16),
      iv: crypto.randomBytes(12),
      tag: crypto.randomBytes(16),
      ciphertext: Buffer.from('abc'),
      scrypt: { N: 65536, r: 16, p: 1, dkLen: 32 } // 128 * 65536 * 16 = 128 MiB > 64 MiB
    })
    const parsed = parseEncryptedEnvelope(env)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.reason).toBe('unsupported-params')

    const dec = await decryptDocumentEnvelope(env, 'pw')
    expect(dec.ok).toBe(false)
    if (!dec.ok) expect(dec.reason).toBe('unsupported-params')
  })

  it('isEncryptedFileOnDisk skips >512B leading whitespace/BOM and detects envelope', async() => {
    const dir = makeTmp('inkiva-enc-bom-')
    const file = path.join(dir, 'padded.md')
    const enc = await encryptDocumentEnvelope('secret data', 'strong-pass', { ...DEFAULT_SCRYPT_PARAMS, N: 1024 })
    fs.writeFileSync(file, `\uFEFF${' \n'.repeat(350)}${enc.envelope}`, 'utf8')
    await expect(isEncryptedFileOnDisk(file)).resolves.toBe(true)
  })

  it('isEncryptedFileOnDisk rethrows non-ENOENT errors such as EISDIR/EACCES instead of returning false', async() => {
    const dir = makeTmp('inkiva-enc-err-')
    // Opening a directory throws EISDIR on Linux; on macOS reading a directory throws EISDIR.
    await expect(isEncryptedFileOnDisk(dir)).rejects.toThrow()
  })

  it('trackSenderLifecycle zeroes unlocked tab session on destroyed even when windowId is -1', async() => {
    const dir = makeTmp('inkiva-enc-life-')
    const file = path.join(dir, 'doc.md')
    const enc = await encryptDocumentEnvelope('secret', 'pw', { ...DEFAULT_SCRYPT_PARAMS, N: 1024 })
    fs.writeFileSync(file, enc.envelope, 'utf8')
    enc.derivedKey.fill(0)
    enc.salt.fill(0)

    registerEncryptionHandlers()
    const unlockHandler = mocks.ipcHandle.get(ENCRYPTION_CHANNELS.unlock)!
    const sender = new EventEmitter() as EventEmitter & { id: number; __win?: unknown }
    sender.id = 999
    sender.__win = null // BrowserWindow.fromWebContents returns null -> windowId = -1

    const res = await unlockHandler({ sender }, {
      tabId: 'orphan-tab',
      pathname: file,
      password: 'pw'
    }) as { ok: boolean }
    expect(res.ok).toBe(true)
    const session = documentEncryptionSessions.getSession('orphan-tab')
    expect(session).toBeDefined()
    const keyRef = session!.derivedKey

    sender.emit('destroyed')
    expect(documentEncryptionSessions.getSession('orphan-tab')).toBeUndefined()
    expect(keyRef.every((b) => b === 0)).toBe(true)
  })

  it('decodeDecryptedMarkdown sets adjustLineEndingOnSave when mixed EOL and autoNormalize is false', async() => {
    const dir = makeTmp('inkiva-enc-eol-')
    const file = path.join(dir, 'mixed.md')
    const enc = await encryptDocumentEnvelope('line1\r\nline2\nline3', 'pw', { ...DEFAULT_SCRYPT_PARAMS, N: 1024 })
    fs.writeFileSync(file, enc.envelope, 'utf8')

    registerEncryptionHandlers()
    const unlockHandler = mocks.ipcHandle.get(ENCRYPTION_CHANNELS.unlock)!
    const sender = new EventEmitter() as EventEmitter & { id: number; __win?: unknown }
    sender.id = 1001
    sender.__win = { id: 42 }

    const res = await unlockHandler({ sender }, {
      tabId: 'mixed-tab',
      pathname: file,
      password: 'pw',
      preferredEol: 'lf',
      autoNormalizeLineEndings: false
    }) as { ok: boolean; isMixedLineEndings?: boolean; adjustLineEndingOnSave?: boolean }
    expect(res.ok).toBe(true)
    expect(res.isMixedLineEndings).toBe(true)
    expect(res.adjustLineEndingOnSave).toBe(true)
    void INKIVA_ENCRYPTION_END
  })
})
