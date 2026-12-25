import path from 'path'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import { spawn } from 'child_process'
import fs from 'fs-extra'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import commandExists from 'command-exists'
import { isImageFile } from 'common/filesystem/paths'
import {
  FILE_PATH_PLACEHOLDER,
  expandCliArgs,
  parseCliArgsTemplate
} from '@shared/cliArgs'
import type {
  CustomCliTestRequest,
  PicListMode,
  PicListTestRequest,
  PickExecutableRequest,
  UploaderTestResult
} from '@shared/types/uploader'
import {
  PICLIST_DEFAULT_PORT,
  getDefaultPiclistAppPath,
  probePiclistStatus,
  resolvePiclistAppPath,
  uploadByPicgoApp,
  uploadByPiclistHttp
} from './picgoApp'
import { getActiveDataCenter } from '../dataCenter'

export const CUSTOM_CLI_TIMEOUT_MS = 30_000
export const CUSTOM_CLI_SIGKILL_GRACE_MS = 1_500
export const MAX_CLI_STDERR_BYTES = 16 * 1024
const MAX_CLI_STDOUT_BYTES = 256 * 1024

interface UploaderDataCenterLike {
  getAll(): Promise<Record<string, unknown>>
}

export interface UploaderHandlerDeps {
  getDataCenter?: () => UploaderDataCenterLike | null
}

const authorizedCliExecutables = new Set<string>()

const normalizeExecutableKey = (value: string): string => {
  const trimmed = value.trim()
  if (!trimmed) return ''
  return process.platform === 'win32' ? path.resolve(trimmed).toLowerCase() : trimmed
}

const isAuthorizedCliCommand = (
  candidate: string,
  persistedData: Record<string, unknown> | null
): boolean => {
  const key = normalizeExecutableKey(candidate)
  if (!key) return false
  if (authorizedCliExecutables.has(key)) return true
  if (!persistedData) return false
  const persistedCliCommand =
    typeof persistedData.cliCommand === 'string' ? normalizeExecutableKey(persistedData.cliCommand) : ''
  const persistedCliScript =
    typeof persistedData.cliScript === 'string' ? normalizeExecutableKey(persistedData.cliScript) : ''
  return key === persistedCliCommand || key === persistedCliScript
}

const toTrustedUploaderOptions = (data: Record<string, unknown>): UploaderOptions => {
  const rawUploader = typeof data.currentUploader === 'string' ? data.currentUploader : 'picgoApp'
  const rawArgs = Array.isArray(data.cliArgs)
    ? data.cliArgs.filter((entry): entry is string => typeof entry === 'string')
    : undefined
  return {
    currentUploader: rawUploader,
    cliScript: typeof data.cliScript === 'string' ? data.cliScript : '',
    cliCommand: typeof data.cliCommand === 'string' ? data.cliCommand : undefined,
    cliArgs: rawArgs,
    picgoAppPath: typeof data.picgoAppPath === 'string' ? data.picgoAppPath : undefined,
    piclistMode: data.piclistMode === 'cli' ? 'cli' : 'http',
    piclistPort:
      typeof data.piclistPort === 'number' && Number.isInteger(data.piclistPort)
        ? data.piclistPort
        : undefined,
    piclistAppPath: typeof data.piclistAppPath === 'string' ? data.piclistAppPath : undefined
  }
}

export { expandCliArgs, parseCliArgsTemplate }

const buildPreferredPathEnv = (): string => {
  const extras =
    process.platform === 'darwin'
      ? ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
      : process.platform === 'linux'
        ? ['/usr/local/bin', '/usr/bin', '/bin']
        : []
  const cur = (process.env.PATH || '').split(path.delimiter)
  const merged = [...cur]
  for (const p of extras) if (p && !merged.includes(p)) merged.push(p)
  return merged.filter(Boolean).join(path.delimiter)
}

// Strip ANSI SGR color codes (CSI parameter ... 'm') from picgo output before
// trying to parse it. \x1b is the ESC byte.
const ANSI_SGR_RE = /\x1b\[[0-9;]*m/g // eslint-disable-line no-control-regex

const parsePicgoOutput = (text: unknown): string | null => {
  const raw = String(text || '')
  const cleaned = raw.replace(ANSI_SGR_RE, '')
  try {
    const lines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    for (const line of lines) {
      if (
        (line.startsWith('{') && line.endsWith('}')) ||
        (line.startsWith('[') && line.endsWith(']'))
      ) {
        try {
          const obj = JSON.parse(line) as {
            success?: unknown
            imgUrl?: unknown
            url?: unknown
            result?: unknown
            data?: { url?: unknown }
          }
          if (obj) {
            if (obj.success === true && typeof obj.imgUrl === 'string') return obj.imgUrl
            if (obj.success === true && Array.isArray(obj.result) && obj.result.length > 0) {
              return String(obj.result[obj.result.length - 1])
            }
            if (obj.success === true && typeof obj.url === 'string') return obj.url
            if (typeof obj.url === 'string' && /^https?:\/\//i.test(obj.url)) return obj.url
            if (typeof obj.imgUrl === 'string' && /^https?:\/\//i.test(obj.imgUrl)) return obj.imgUrl
            if (obj.data && typeof obj.data.url === 'string' && /^https?:\/\//i.test(obj.data.url)) {
              return obj.data.url
            }
          }
        } catch {
          /* not JSON */
        }
      }
      const kv = line.match(/(?:success|succeeded|uploaded)\s*:?\s*(https?:\/\/\S+)/i)
      if (kv && kv[1]) return kv[1]
    }
  } catch {
    /* outer parse failed */
  }
  const marker = cleaned.split('[PicGo SUCCESS]:')
  if (marker.length >= 2) {
    const candidate = marker[marker.length - 1].trim()
    if (/^https?:\/\//i.test(candidate)) return candidate
  }
  return null
}

export const extractUploadUrlFromStdout = (stdout: string): string | null => {
  const fromPicgo = parsePicgoOutput(stdout)
  if (fromPicgo) return fromPicgo

  const cleaned = String(stdout || '').replace(ANSI_SGR_RE, '')
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]
    if (/^https?:\/\/\S+$/i.test(line)) return line
    const inlineMatch = line.match(/https?:\/\/[^\s"'<>`]+/i)
    if (inlineMatch?.[0]) return inlineMatch[0]
  }
  return null
}

const resolvePicgoBinary = (): string | null => {
  const candidates =
    process.platform === 'win32'
      ? ['picgo', 'picgo.exe']
      : [
        'picgo',
        '/opt/homebrew/bin/picgo',
        '/usr/local/bin/picgo',
        '/usr/bin/picgo',
        `${process.env.HOME}/.npm-global/bin/picgo`,
        `${process.env.HOME}/.npm/bin/picgo`,
        '/usr/local/lib/node_modules/.bin/picgo'
      ]
  for (const c of candidates) {
    try {
      if (commandExists.sync(c)) return c
      if (c.startsWith('/') && fs.pathExistsSync(c)) return c
    } catch {
      /* not found */
    }
  }
  return null
}

const uploadByPicgo = async(localPath: string): Promise<string> => {
  const cmd = resolvePicgoBinary()
  if (!cmd) throw new Error('PicGo command not found in PATH')
  const result = await runCustomCliProcess(cmd, ['u', localPath])
  if (result.ok && result.url) return result.url
  const detail = result.stderr ? `\n${result.stderr.slice(0, 400)}` : ''
  throw new Error(`PicGo upload error: ${result.error || 'cannot parse output'}${detail}`)
}

export const runCustomCliProcess = (
  executable: string,
  args: string[],
  options: { timeoutMs?: number; maxStderrBytes?: number } = {}
): Promise<UploaderTestResult> => {
  const trimmedExecutable = String(executable || '').trim()
  const timeoutMs = options.timeoutMs ?? CUSTOM_CLI_TIMEOUT_MS
  const maxStderrBytes = options.maxStderrBytes ?? MAX_CLI_STDERR_BYTES
  const startedAt = Date.now()

  if (!trimmedExecutable) {
    return Promise.resolve({
      ok: false,
      durationMs: 0,
      error: 'CLI executable path is required.'
    })
  }

  return new Promise((resolve) => {
    let settled = false
    const stdoutChunks: Buffer[] = []
    let stdoutBytes = 0
    const stderrChunks: Buffer[] = []
    let stderrBytes = 0
    let stderrTruncated = false

    const buildStderr = (): string => {
      return Buffer.concat(stderrChunks).toString('utf8').trim()
    }

    let sigkillTimer: ReturnType<typeof setTimeout> | null = null

    const finalize = (result: Omit<UploaderTestResult, 'durationMs'>): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        ...result,
        durationMs: Math.max(0, Date.now() - startedAt)
      })
    }

    const clearSigkillTimer = (): void => {
      if (sigkillTimer !== null) {
        clearTimeout(sigkillTimer)
        sigkillTimer = null
      }
    }

    let child
    try {
      child = spawn(trimmedExecutable, args, {
        shell: false,
        env: { ...process.env, PATH: buildPreferredPathEnv() }
      })
    } catch (error) {
      finalize({
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      })
      return
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM')
      } catch {
        /* ignore kill error */
      }
      sigkillTimer = setTimeout(() => {
        sigkillTimer = null
        try {
          child.kill('SIGKILL')
        } catch {
          /* ignore force-kill error */
        }
      }, CUSTOM_CLI_SIGKILL_GRACE_MS)
      if (typeof sigkillTimer.unref === 'function') {
        sigkillTimer.unref()
      }
      finalize({
        ok: false,
        timedOut: true,
        error: `CLI upload timed out after ${Math.round(timeoutMs / 1000)}s.`,
        stderr: buildStderr(),
        stderrTruncated
      })
    }, timeoutMs)

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
      if (stdoutBytes >= MAX_CLI_STDOUT_BYTES) return
      const remaining = MAX_CLI_STDOUT_BYTES - stdoutBytes
      const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf
      stdoutChunks.push(slice)
      stdoutBytes += slice.length
    })

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
      if (stderrBytes >= maxStderrBytes) {
        stderrTruncated = true
        return
      }
      const remaining = maxStderrBytes - stderrBytes
      if (buf.length > remaining) {
        stderrChunks.push(buf.subarray(0, remaining))
        stderrBytes = maxStderrBytes
        stderrTruncated = true
      } else {
        stderrChunks.push(buf)
        stderrBytes += buf.length
      }
    })

    child.once('error', (error: Error) => {
      clearSigkillTimer()
      finalize({
        ok: false,
        error: error.message || 'Failed to spawn CLI uploader.',
        stderr: buildStderr(),
        stderrTruncated
      })
    })

    child.once('close', (code: number | null) => {
      clearSigkillTimer()
      const stdout = Buffer.concat(stdoutChunks).toString('utf8')
      const stderr = buildStderr()
      if (code !== 0) {
        finalize({
          ok: false,
          exitCode: code,
          error: `CLI exited with code ${code ?? 'unknown'}.`,
          stderr,
          stderrTruncated
        })
        return
      }

      const url = extractUploadUrlFromStdout(stdout)
      if (!url) {
        finalize({
          ok: false,
          exitCode: 0,
          error: 'CLI succeeded but stdout returned no valid HTTP(S) URL.',
          stderr: stderr || stdout.trim().slice(0, maxStderrBytes),
          stderrTruncated
        })
        return
      }

      finalize({
        ok: true,
        url,
        exitCode: 0
      })
    })
  })
}

const uploadByCli = async(
  executable: string,
  cliArgs: string[] | string | undefined,
  localPath: string
): Promise<string> => {
  const args = expandCliArgs(cliArgs, localPath)
  const result = await runCustomCliProcess(executable, args)
  if (result.ok && result.url) return result.url
  const detail = result.stderr ? `\n${result.stderr.slice(0, 400)}` : ''
  throw new Error(`${result.error || 'Custom CLI upload failed.'}${detail}`)
}

const resolvePiclistCliExecutable = (configuredPath: string = ''): string | null => {
  const trimmed = configuredPath.trim()
  if (trimmed) {
    if (process.platform === 'darwin' && trimmed.toLowerCase().endsWith('.app')) {
      const stem = path.basename(trimmed, '.app') || 'PicList'
      return path.join(trimmed, 'Contents', 'MacOS', stem)
    }
    return trimmed
  }
  const candidates = process.platform === 'win32'
    ? ['piclist', 'piclist.exe']
    : ['piclist']
  for (const candidate of candidates) {
    try {
      if (commandExists.sync(candidate)) return candidate
    } catch {
      /* ignore */
    }
  }
  return resolvePiclistAppPath('') || getDefaultPiclistAppPath() || null
}

const uploadByPiclist = async(
  localPath: string,
  options: { mode?: PicListMode; port?: number; appPath?: string } = {}
): Promise<string> => {
  const mode = options.mode === 'cli' ? 'cli' : 'http'
  if (mode === 'cli') {
    const executable = resolvePiclistCliExecutable(options.appPath)
    if (!executable) {
      throw new Error('PicList CLI executable not found.')
    }
    return uploadByCli(executable, ['upload', FILE_PATH_PLACEHOLDER], localPath)
  }
  return uploadByPiclistHttp(localPath, options.port ?? PICLIST_DEFAULT_PORT, options.appPath ?? '')
}

const writeBinaryToTmp = async(
  data: Uint8Array | number[] | null | undefined,
  suffix: string = ''
): Promise<string> => {
  const buf = data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(data || [])
  const tmpPath = path.join(tmpdir(), `${Date.now()}-${randomUUID()}${suffix}`)
  await fs.writeFile(tmpPath, buf)
  return tmpPath
}

export interface UploaderOptions {
  currentUploader: string
  cliScript: string
  cliCommand?: string
  cliArgs?: string[]
  picgoAppPath?: string
  piclistMode?: PicListMode
  piclistPort?: number
  piclistAppPath?: string
}

const uploadFromPath = async(
  imagePath: string,
  options: UploaderOptions
): Promise<string> => {
  const { currentUploader } = options
  if (currentUploader === 'picgo') return uploadByPicgo(imagePath)
  if (currentUploader === 'picgoApp') return uploadByPicgoApp(imagePath, options.picgoAppPath)
  if (currentUploader === 'piclist') {
    return uploadByPiclist(imagePath, {
      mode: options.piclistMode,
      port: options.piclistPort,
      appPath: options.piclistAppPath
    })
  }
  if (currentUploader === 'cliScript') {
    const executable = (options.cliCommand || '').trim() || (options.cliScript || '').trim()
    return uploadByCli(executable, options.cliArgs, imagePath)
  }
  throw new Error(`Unsupported uploader: ${currentUploader}`)
}

interface BufferImagePayload {
  data: Uint8Array | number[]
  name: string
}

const uploadFromBuffer = async(
  { data, name }: BufferImagePayload,
  options: UploaderOptions
): Promise<string> => {
  const suffix = path.extname(name || '') || ''
  const localPath = await writeBinaryToTmp(data, suffix)
  const cleanup = () =>
    fs.unlink(localPath).catch(() => {
      /* ignore */
    })
  try {
    return await uploadFromPath(localPath, options)
  } finally {
    await cleanup()
  }
}

interface UploadRequest {
  pathname: string
  image: string | BufferImagePayload
  isPath: boolean
  preferences: UploaderOptions
}

const PICGO_TEST_IMAGE = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
))

const runWithTestImage = async<T>(
  name: string,
  fn: (localPath: string) => Promise<T>
): Promise<T> => {
  const suffix = path.extname(name) || '.png'
  const localPath = await writeBinaryToTmp(PICGO_TEST_IMAGE, suffix)
  try {
    return await fn(localPath)
  } finally {
    await fs.unlink(localPath).catch(() => {
      /* ignore */
    })
  }
}

export const registerUploaderHandlers = (deps: UploaderHandlerDeps = {}): void => {
  const resolveDataCenter = (): UploaderDataCenterLike | null =>
    deps.getDataCenter ? deps.getDataCenter() : getActiveDataCenter()

  ipcMain.handle('mt::uploader::upload', async(_event, req: UploadRequest) => {
    const dc = resolveDataCenter()
    if (!dc) {
      throw new Error('Uploader configuration is unavailable in main process.')
    }
    const persisted = await dc.getAll()
    const trustedPreferences = toTrustedUploaderOptions(persisted)
    const { pathname, image, isPath } = req
    if (isPath) {
      const dir = path.dirname(pathname)
      const imagePath = path.resolve(dir, image as string)
      const isImg = isImageFile(imagePath)
      if (!isImg) return image
      return uploadFromPath(imagePath, trustedPreferences)
    }
    return uploadFromBuffer(image as BufferImagePayload, trustedPreferences)
  })

  ipcMain.handle('mt::uploader::test-picgo-app', async(_event, picgoAppPath: string) => {
    return uploadFromBuffer(
      { data: PICGO_TEST_IMAGE, name: 'inkiva-picgo-test.png' },
      { currentUploader: 'picgoApp', cliScript: '', picgoAppPath }
    )
  })

  ipcMain.handle('mt::uploader::test-piclist', async(_event, req: PicListTestRequest): Promise<UploaderTestResult> => {
    const startedAt = Date.now()
    return runWithTestImage('inkiva-piclist-test.png', async(localPath) => {
      if (req?.mode === 'cli') {
        const executable = resolvePiclistCliExecutable(req.appPath)
        if (!executable) {
          return {
            ok: false,
            durationMs: Math.max(0, Date.now() - startedAt),
            error: 'PicList CLI executable not found.'
          }
        }
        return runCustomCliProcess(executable, ['upload', localPath])
      }
      try {
        const url = await uploadByPiclistHttp(localPath, req?.port ?? PICLIST_DEFAULT_PORT, req?.appPath ?? '')
        return {
          ok: true,
          url,
          durationMs: Math.max(0, Date.now() - startedAt)
        }
      } catch (error) {
        return {
          ok: false,
          durationMs: Math.max(0, Date.now() - startedAt),
          error: error instanceof Error ? error.message : String(error)
        }
      }
    })
  })

  ipcMain.handle('mt::uploader::test-custom-cli', async(_event, req: CustomCliTestRequest): Promise<UploaderTestResult> => {
    const candidateCommand = String(req?.cliCommand ?? '').trim()
    const dc = resolveDataCenter()
    const persisted = dc ? await dc.getAll() : null
    if (!isAuthorizedCliCommand(candidateCommand, persisted)) {
      return {
        ok: false,
        durationMs: 0,
        error: 'Custom CLI executable is not authorized. Select it with the file picker or save it in settings first.'
      }
    }
    return runWithTestImage('inkiva-cli-test.png', async(localPath) => {
      const args = expandCliArgs(req?.cliArgs, localPath)
      return runCustomCliProcess(candidateCommand, args)
    })
  })

  ipcMain.handle('mt::uploader::check-piclist', async(_event, req: PicListTestRequest) => {
    return probePiclistStatus(
      req?.mode === 'cli' ? 'cli' : 'http',
      req?.port ?? PICLIST_DEFAULT_PORT,
      req?.appPath ?? ''
    )
  })

  ipcMain.handle('mt::uploader::pick-picgo-app', async(event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return ''

    const isMac = process.platform === 'darwin'
    const { filePaths } = await dialog.showOpenDialog(win, {
      properties: isMac ? ['openFile', 'openDirectory'] : ['openFile'],
      ...(process.platform === 'win32'
        ? { filters: [{ name: 'PicGo', extensions: ['exe'] }] }
        : {})
    })
    const selectedPath = filePaths?.[0] || ''
    const finalPath = isMac && selectedPath.toLowerCase().endsWith('.app')
      ? path.join(selectedPath, 'Contents', 'MacOS', 'PicGo')
      : selectedPath
    if (finalPath) {
      authorizedCliExecutables.add(normalizeExecutableKey(finalPath))
    }
    return finalPath
  })

  ipcMain.handle('mt::uploader::pick-executable', async(event, req?: PickExecutableRequest) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return ''

    const isMac = process.platform === 'darwin'
    const isPiclist = req?.kind === 'piclist'
    const { filePaths } = await dialog.showOpenDialog(win, {
      properties: isMac && isPiclist ? ['openFile', 'openDirectory'] : ['openFile']
    })
    const selectedPath = filePaths?.[0] || ''
    const finalPath = isMac && isPiclist && selectedPath.toLowerCase().endsWith('.app')
      ? path.join(selectedPath, 'Contents', 'MacOS', path.basename(selectedPath, '.app') || 'PicList')
      : selectedPath
    if (finalPath) {
      authorizedCliExecutables.add(normalizeExecutableKey(finalPath))
    }
    return finalPath
  })
}
