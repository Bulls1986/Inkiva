import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const MAX_CLI_STDIN_BYTES = 10 * 1024 * 1024 // 10 MB

/**
 * Return true only when the given fd is a pipe/FIFO or regular file,
 * skipping character devices (such as /dev/null in GUI launches) or invalid fds.
 */
export function isReadableStdinFd(fd: number = 0): boolean {
  try {
    const stat = fs.fstatSync(fd)
    return stat.isFIFO() || stat.isFile()
  } catch {
    return false
  }
}

export type StdinReadErrorCode = 'TOO_LARGE' | 'BINARY_CONTENT' | 'INVALID_UTF8'

export interface StdinReadResult {
  hasData: boolean
  content: string
  errorCode?: StdinReadErrorCode
}

export interface ReadCliStdinOptions {
  explicitDash?: boolean
  maxBytes?: number
  idleTimeoutMs?: number
}

export type TextValidationResult =
  | { ok: true; content: string }
  | { ok: false; errorCode: StdinReadErrorCode }

const STDIN_TEMP_DIR_NAME = 'inkiva-cli-stdin'

/**
 * Validate CLI text payload against binary NUL bytes and UTF-8 byte ceiling.
 */
export function validateCliTextContent(
  input: string | Buffer,
  maxBytes: number = MAX_CLI_STDIN_BYTES
): TextValidationResult {
  if (typeof input === 'string') {
    if (input.includes('\0')) {
      return { ok: false, errorCode: 'BINARY_CONTENT' }
    }
    if (Buffer.byteLength(input, 'utf8') > maxBytes) {
      return { ok: false, errorCode: 'TOO_LARGE' }
    }
    return { ok: true, content: input }
  }

  if (input.includes(0)) {
    return { ok: false, errorCode: 'BINARY_CONTENT' }
  }
  if (input.byteLength > maxBytes) {
    return { ok: false, errorCode: 'TOO_LARGE' }
  }
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(input)
    return { ok: true, content }
  } catch {
    return { ok: false, errorCode: 'INVALID_UTF8' }
  }
}

/**
 * Read UTF-8 text from a CLI input stream without blocking GUI launches on empty/devnull streams.
 */
export function readCliStdin(
  stream: NodeJS.ReadableStream,
  options: ReadCliStdinOptions = {}
): Promise<StdinReadResult> {
  const explicitDash = Boolean(options.explicitDash)
  const maxBytes = options.maxBytes ?? MAX_CLI_STDIN_BYTES
  const idleTimeoutMs = options.idleTimeoutMs ?? 50

  return new Promise<StdinReadResult>((resolve) => {
    const chunks: Buffer[] = []
    let totalBytes = 0
    let settled = false
    let receivedAnyByte = false
    let idleTimer: NodeJS.Timeout | null = null

    const destroyStream = (): void => {
      const destroyable = stream as NodeJS.ReadableStream & { destroy?: () => void }
      if (typeof destroyable.destroy === 'function') {
        destroyable.destroy()
      }
    }

    const cleanup = (): void => {
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
      stream.removeListener('data', onData)
      stream.removeListener('end', onEnd)
      stream.removeListener('close', onClose)
      stream.removeListener('error', onError)
      ;(stream as { pause?: () => void }).pause?.()
    }

    const finish = (result: StdinReadResult): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }

    const onData = (chunk: Buffer | string): void => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      if (buf.byteLength === 0) return

      if (!receivedAnyByte) {
        receivedAnyByte = true
        if (idleTimer) {
          clearTimeout(idleTimer)
          idleTimer = null
        }
      }

      if (buf.includes(0)) {
        destroyStream()
        finish({ hasData: false, content: '', errorCode: 'BINARY_CONTENT' })
        return
      }

      totalBytes += buf.byteLength
      if (totalBytes > maxBytes) {
        destroyStream()
        finish({ hasData: false, content: '', errorCode: 'TOO_LARGE' })
        return
      }

      chunks.push(buf)
    }

    const finalizeChunks = (): void => {
      if (totalBytes === 0) {
        finish({ hasData: false, content: '' })
        return
      }
      const combined = Buffer.concat(chunks, totalBytes)
      const validated = validateCliTextContent(combined, maxBytes)
      if (!validated.ok) {
        finish({ hasData: false, content: '', errorCode: validated.errorCode })
        return
      }
      finish({ hasData: true, content: validated.content })
    }

    const onEnd = (): void => finalizeChunks()
    const onClose = (): void => finalizeChunks()
    const onError = (): void => finish({ hasData: false, content: '' })

    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('close', onClose)
    stream.on('error', onError)

    if (!explicitDash && idleTimeoutMs >= 0) {
      idleTimer = setTimeout(() => {
        if (!receivedAnyByte) {
          finish({ hasData: false, content: '' })
        }
      }, idleTimeoutMs)
    }
  })
}

export function formatStdinErrorMessage(errorCode: StdinReadErrorCode): string {
  switch (errorCode) {
    case 'TOO_LARGE':
      return `Input exceeds maximum allowed size of ${MAX_CLI_STDIN_BYTES} bytes (10 MB).`
    case 'BINARY_CONTENT':
      return 'Refusing to open binary content containing NUL bytes.'
    case 'INVALID_UTF8':
      return 'Input is not valid UTF-8 text.'
  }
}

function getStdinTempDir(tempRoot?: string): string {
  return path.join(tempRoot ?? os.tmpdir(), STDIN_TEMP_DIR_NAME)
}

/**
 * Persist validated stdin content to a private temp file for single-instance handoff.
 */
export function writeStdinTempFile(content: string, tempRoot?: string): string {
  const dir = getStdinTempDir(tempRoot)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(dir, 0o700)
    } catch {
      // Ignore chmod failures on filesystems that don't support POSIX modes.
    }
  }
  const filePath = path.join(dir, `stdin-${process.pid}-${crypto.randomBytes(6).toString('hex')}.md`)
  fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 })
  return filePath
}

/**
 * Read and immediately delete a handoff temp file, verifying it resides in the private temp directory.
 */
export function consumeStdinTempFile(tempPath: string, tempRoot?: string): string | null {
  const expectedDir = path.resolve(getStdinTempDir(tempRoot))
  const resolved = path.resolve(tempPath)
  if (!resolved.startsWith(expectedDir + path.sep)) {
    return null
  }
  try {
    return fs.readFileSync(resolved, 'utf8')
  } catch {
    return null
  } finally {
    try {
      fs.unlinkSync(resolved)
    } catch {
      // Best-effort cleanup
    }
  }
}
