import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import parseArgs from '../../../src/main/cli/parser'
import { buildWindowsShimContent } from '../../../src/main/cli/installer'
import {
  MAX_CLI_STDIN_BYTES,
  consumeStdinTempFile,
  isReadableStdinFd,
  readCliStdin,
  validateCliTextContent,
  writeStdinTempFile
} from '../../../src/main/cli/stdinInput'
import {
  MainWaitSessionManager,
  createWaitSocketPath,
  startCliWaitServer
} from '../../../src/main/cli/waitSession'

const tempPathsToCleanup: string[] = []

afterEach(() => {
  while (tempPathsToCleanup.length > 0) {
    const target = tempPathsToCleanup.pop()!
    fs.rmSync(target, { recursive: true, force: true })
  }
})

describe('BL-042 CLI parser', () => {
  it('parses -w/--wait, --from-clipboard, and - alongside path:line:col', () => {
    const parsedShort = parseArgs(['-w', 'docs/spec.md:42:5', '-'])
    expect(parsedShort['--wait']).toBe(true)
    expect(parsedShort._).toEqual(['docs/spec.md:42:5', '-'])

    const parsedLong = parseArgs(['--wait', '--from-clipboard', 'README.md:10'])
    expect(parsedLong['--wait']).toBe(true)
    expect(parsedLong['--from-clipboard']).toBe(true)
    expect(parsedLong._).toEqual(['README.md:10'])
  })
})

describe('BL-042 stdinInput', () => {
  it('reads normal UTF-8 chunks from stream', async() => {
    const stream = new PassThrough()
    const promise = readCliStdin(stream, { explicitDash: true })
    stream.write('# Title\n')
    stream.write('你好 Inkiva\n')
    stream.end()

    const result = await promise
    expect(result).toEqual({
      hasData: true,
      content: '# Title\n你好 Inkiva\n'
    })
  })

  it('does not block on empty stream / immediate EOF', async() => {
    const implicitStream = new PassThrough()
    const implicitPromise = readCliStdin(implicitStream, { explicitDash: false, idleTimeoutMs: 50 })
    implicitStream.end()
    expect(await implicitPromise).toEqual({ hasData: false, content: '' })

    const explicitStream = new PassThrough()
    const explicitPromise = readCliStdin(explicitStream, { explicitDash: true })
    explicitStream.end()
    expect(await explicitPromise).toEqual({ hasData: false, content: '' })
  })

  it('rejects oversized stream with TOO_LARGE and destroys stream', async() => {
    const stream = new PassThrough()
    let destroyed = false
    const origDestroy = stream.destroy.bind(stream)
    stream.destroy = ((err?: Error) => {
      destroyed = true
      return origDestroy(err)
    }) as typeof stream.destroy

    const promise = readCliStdin(stream, { explicitDash: true, maxBytes: 16 })
    stream.write('1234567890')
    stream.write('1234567890')

    const result = await promise
    expect(result).toEqual({
      hasData: false,
      content: '',
      errorCode: 'TOO_LARGE'
    })
    expect(destroyed).toBe(true)
  })

  it('rejects stream containing NUL bytes with BINARY_CONTENT', async() => {
    const stream = new PassThrough()
    const promise = readCliStdin(stream, { explicitDash: true })
    stream.write(Buffer.from([0x41, 0x00, 0x42]))

    const result = await promise
    expect(result).toEqual({
      hasData: false,
      content: '',
      errorCode: 'BINARY_CONTENT'
    })
  })

  it('rejects invalid UTF-8 bytes with INVALID_UTF8', async() => {
    const stream = new PassThrough()
    const promise = readCliStdin(stream, { explicitDash: true })
    stream.write(Buffer.from([0xff, 0xfe, 0xfd]))
    stream.end()

    const result = await promise
    expect(result).toEqual({
      hasData: false,
      content: '',
      errorCode: 'INVALID_UTF8'
    })
  })

  it('validates text content against MAX_CLI_STDIN_BYTES and NUL bytes', () => {
    expect(MAX_CLI_STDIN_BYTES).toBe(10 * 1024 * 1024)
    expect(validateCliTextContent('hello\0world')).toEqual({
      ok: false,
      errorCode: 'BINARY_CONTENT'
    })
    expect(validateCliTextContent('a'.repeat(17), 16)).toEqual({
      ok: false,
      errorCode: 'TOO_LARGE'
    })
    expect(validateCliTextContent('# Valid')).toEqual({
      ok: true,
      content: '# Valid'
    })
  })

  it('writes stdin temp file with private permissions and unlinks on consume', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl042-stdin-'))
    tempPathsToCleanup.push(tmpRoot)

    const filePath = writeStdinTempFile('# Draft from stdin\n', tmpRoot)
    expect(fs.existsSync(filePath)).toBe(true)

    const content = consumeStdinTempFile(filePath, tmpRoot)
    expect(content).toBe('# Draft from stdin\n')
    expect(fs.existsSync(filePath)).toBe(false)
  })

  it('pauses stream after idle timeout and detects readable stdin fds', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl042-fd-'))
    tempPathsToCleanup.push(tmpRoot)
    const sampleFile = path.join(tmpRoot, 'sample.md')
    fs.writeFileSync(sampleFile, 'hello', 'utf8')
    const fd = fs.openSync(sampleFile, 'r')
    try {
      expect(isReadableStdinFd(fd)).toBe(true)
    } finally {
      fs.closeSync(fd)
    }
    expect(isReadableStdinFd(-1)).toBe(false)
    if (process.platform !== 'win32' && fs.existsSync('/dev/null')) {
      const nullFd = fs.openSync('/dev/null', 'r')
      try {
        expect(isReadableStdinFd(nullFd)).toBe(false)
      } finally {
        fs.closeSync(nullFd)
      }
    }
  })

  it('calls pause() on stream cleanup when implicit stdin hits idle timeout', async() => {
    const stream = new PassThrough()
    let paused = false
    const origPause = stream.pause.bind(stream)
    stream.pause = (() => {
      paused = true
      return origPause()
    }) as typeof stream.pause

    const result = await readCliStdin(stream, { explicitDash: false, idleTimeoutMs: 10 })
    expect(result).toEqual({ hasData: false, content: '' })
    expect(paused).toBe(true)
  })
})

describe('BL-042 waitSession', () => {
  it('completes with exitCode 0 when all tracked file targets close', async() => {
    const socketPath = createWaitSocketPath(process.pid)
    if (process.platform !== 'win32') tempPathsToCleanup.push(socketPath)

    const waitHandle = await startCliWaitServer(socketPath, { handshakeTimeoutMs: 2000 })
    const manager = new MainWaitSessionManager()

    const connected = manager.registerSession({
      waitSocketPath: socketPath,
      fileKeys: ['/tmp/a.md', '/tmp/b.md']
    })
    expect(connected).toBe(true)

    // Closing first file must NOT release the waiter
    manager.markFileClosed('/tmp/a.md')
    let settled = false
    void waitHandle.waitPromise.then(() => {
      settled = true
    })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(settled).toBe(false)

    // Closing second file releases with exitCode 0
    manager.markFileClosed('/tmp/b.md')
    const completion = await waitHandle.waitPromise
    expect(completion.exitCode).toBe(0)
    expect(completion.reason).toBe('tab-closed')
    if (process.platform !== 'win32') {
      expect(fs.existsSync(socketPath)).toBe(false)
    }
  })

  it('resolves cleanly with exitCode 0 when main instance disconnects unexpectedly', async() => {
    const socketPath = createWaitSocketPath(process.pid)
    if (process.platform !== 'win32') tempPathsToCleanup.push(socketPath)

    const waitHandle = await startCliWaitServer(socketPath, { handshakeTimeoutMs: 2000 })
    const client = net.connect(socketPath)
    await new Promise<void>((resolve) => client.once('connect', resolve))
    client.destroy()

    const completion = await waitHandle.waitPromise
    expect(completion.exitCode).toBe(0)
    expect(completion.reason).toBe('app-quit')
  })

  it('returns non-zero exitCode when main instance handshake times out', async() => {
    const socketPath = createWaitSocketPath(process.pid)
    if (process.platform !== 'win32') tempPathsToCleanup.push(socketPath)

    const waitHandle = await startCliWaitServer(socketPath, { handshakeTimeoutMs: 50 })
    const completion = await waitHandle.waitPromise
    expect(completion.exitCode).toBe(1)
    expect(completion.reason).toBe('error')
  })
})

describe('BL-042 Windows shim', () => {
  it('runs synchronously and propagates %ERRORLEVEL% for --wait, -w, -, and --from-clipboard', () => {
    const shim = buildWindowsShimContent('C:\\Program Files\\Inkiva\\Inkiva.exe', '0.12.0')
    expect(shim).toContain('-w')
    expect(shim).toContain('--wait')
    expect(shim).toContain('--from-clipboard')
    expect(shim).toContain('exit /b %ERRORLEVEL%')
    expect(shim).toContain('start "" "C:\\Program Files\\Inkiva\\Inkiva.exe" %*')
  })
})
