import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const EXTERNAL_CLI_STDERR_LIMIT_BYTES = 16 * 1024
export const EXTERNAL_CLI_STDOUT_LIMIT_BYTES = 8 * 1024 * 1024
export const EXTERNAL_CLI_DEFAULT_TIMEOUT_MS = 15_000
const EXTERNAL_CLI_KILL_GRACE_MS = 2_000

export type CliProbeSource = 'explicit' | 'env' | 'path' | 'missing'

export interface CliProbeResult {
  available: boolean
  executablePath: string | null
  source: CliProbeSource
}

export interface ProbeCliOptions {
  envVar?: string
  explicitPath?: string
  pathEnv?: string
  platform?: NodeJS.Platform
}

export type ExternalCliErrorCode =
  | 'cli-missing'
  | 'timeout'
  | 'aborted'
  | 'nonzero-exit'
  | 'permission'
  | 'output-limit'
  | 'unknown'

export interface ExternalCliRunOptions {
  command: string
  args: readonly string[]
  stdin?: string
  cwd?: string
  timeoutMs?: number
  maxStdoutBytes?: number
  maxStderrBytes?: number
  truncateStdoutOnLimit?: boolean
  signal?: AbortSignal
  useCache?: boolean
  cacheNamespace?: string
  env?: NodeJS.ProcessEnv
}

export interface ExternalCliRunResult {
  ok: boolean
  stdout: string
  stderr: string
  stderrTruncated: boolean
  stdoutTruncated?: boolean
  exitCode: number | null
  cached: boolean
  aborted?: boolean
  durationMs?: number
  errorCode?: ExternalCliErrorCode
  message?: string
}

export type SpawnImpl = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => ChildProcess

function isExecutableFileSync(filePath: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return false
    if (platform === 'win32') return true
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function probeCliTool(
  commandName: string,
  options: ProbeCliOptions = {}
): CliProbeResult {
  const platform = options.platform ?? process.platform

  const explicit = options.explicitPath?.trim()
  if (explicit && isExecutableFileSync(explicit, platform)) {
    return {
      available: true,
      executablePath: explicit,
      source: 'explicit'
    }
  }

  if (options.envVar) {
    const envValue = process.env[options.envVar]?.trim()
    if (envValue && isExecutableFileSync(envValue, platform)) {
      return {
        available: true,
        executablePath: envValue,
        source: 'env'
      }
    }
  }

  const pathValue = options.pathEnv ?? process.env.PATH
  if (!pathValue) {
    return { available: false, executablePath: null, source: 'missing' }
  }

  const extensions =
    platform === 'win32'
      ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : ['']

  for (const dir of pathValue.split(path.delimiter)) {
    const cleanDir = dir.replace(/^"|"$/g, '').trim()
    if (!cleanDir) continue
    for (const ext of extensions) {
      const hasExt = ext && commandName.toLowerCase().endsWith(ext.toLowerCase())
      const candidate = path.join(cleanDir, hasExt ? commandName : `${commandName}${ext}`)
      if (isExecutableFileSync(candidate, platform)) {
        return {
          available: true,
          executablePath: candidate,
          source: 'path'
        }
      }
    }
  }

  return {
    available: false,
    executablePath: null,
    source: 'missing'
  }
}

function appendBoundedBuffer(
  chunks: Buffer[],
  currentBytes: number,
  incoming: Buffer,
  limitBytes: number
): { nextBytes: number; truncated: boolean } {
  if (currentBytes >= limitBytes) {
    return { nextBytes: currentBytes, truncated: true }
  }
  const remaining = limitBytes - currentBytes
  if (incoming.length <= remaining) {
    chunks.push(incoming)
    return { nextBytes: currentBytes + incoming.length, truncated: false }
  }
  chunks.push(incoming.subarray(0, remaining))
  return { nextBytes: limitBytes, truncated: true }
}

function mapSpawnError(err: NodeJS.ErrnoException): ExternalCliErrorCode {
  if (err.code === 'ENOENT') return 'cli-missing'
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  return 'unknown'
}

export class ExternalCliRunner {
  private readonly spawnImpl: SpawnImpl
  private readonly maxCacheEntries: number
  private readonly cache = new Map<string, ExternalCliRunResult>()

  constructor(options: { spawnImpl?: SpawnImpl; maxCacheEntries?: number } = {}) {
    this.spawnImpl = options.spawnImpl ?? ((cmd, args, opts) => spawn(cmd, args, opts))
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? 64)
  }

  clearCache(): void {
    this.cache.clear()
  }

  private buildCacheKey(options: ExternalCliRunOptions): string {
    const hash = createHash('sha256')
      .update(options.cacheNamespace ?? '')
      .update('\0')
      .update(options.command)
      .update('\0')
      .update(options.args.join('\0'))
      .update('\0')
      .update(options.stdin ?? '')
    if (options.env) {
      const sortedKeys = Object.keys(options.env).sort()
      for (const k of sortedKeys) {
        if (k.startsWith('INKIVA_')) {
          hash.update('\0').update(k).update('=').update(options.env[k] ?? '')
        }
      }
    }
    return hash.digest('hex')
  }

  private readCache(key: string): ExternalCliRunResult | undefined {
    const entry = this.cache.get(key)
    if (!entry) return undefined
    // Promote LRU recency on hit
    this.cache.delete(key)
    this.cache.set(key, entry)
    return { ...entry, cached: true }
  }

  private writeCache(key: string, result: ExternalCliRunResult): void {
    if (!result.ok) return
    if (this.cache.size >= this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) {
        this.cache.delete(oldest)
      }
    }
    this.cache.set(key, { ...result, cached: false })
  }

  async run(options: ExternalCliRunOptions): Promise<ExternalCliRunResult> {
    if (options.signal?.aborted) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        stderrTruncated: false,
        stdoutTruncated: false,
        exitCode: null,
        cached: false,
        aborted: true,
        durationMs: 0,
        errorCode: 'aborted',
        message: 'Process aborted'
      }
    }

    const useCache = options.useCache !== false
    const cacheKey = useCache ? this.buildCacheKey(options) : ''
    if (useCache) {
      const hit = this.readCache(cacheKey)
      if (hit) return hit
    }

    const timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : EXTERNAL_CLI_DEFAULT_TIMEOUT_MS
    const maxStdoutBytes =
      typeof options.maxStdoutBytes === 'number' && options.maxStdoutBytes > 0
        ? options.maxStdoutBytes
        : EXTERNAL_CLI_STDOUT_LIMIT_BYTES
    const maxStderrBytes =
      typeof options.maxStderrBytes === 'number' && options.maxStderrBytes > 0
        ? options.maxStderrBytes
        : EXTERNAL_CLI_STDERR_LIMIT_BYTES
    const startedAt = Date.now()

    const result = await new Promise<ExternalCliRunResult>((resolve) => {
      let settled = false
      let timedOut = false
      let aborted = false
      let stdoutExceeded = false
      let stderrTruncated = false
      let stdoutBytes = 0
      let stderrBytes = 0
      const stdoutChunks: Buffer[] = []
      const stderrChunks: Buffer[] = []

      let child: ChildProcess
      try {
        child = this.spawnImpl(options.command, [...options.args], {
          shell: false,
          cwd: options.cwd,
          ...(options.env ? { env: options.env } : {}),
          stdio: ['pipe', 'pipe', 'pipe']
        })
      } catch (err) {
        const errno = err as NodeJS.ErrnoException
        resolve({
          ok: false,
          stdout: '',
          stderr: '',
          stderrTruncated: false,
          stdoutTruncated: false,
          exitCode: null,
          cached: false,
          aborted: false,
          durationMs: Math.max(0, Date.now() - startedAt),
          errorCode: mapSpawnError(errno),
          message: errno.message || 'Failed to spawn external CLI'
        })
        return
      }

      let timeoutTimer: ReturnType<typeof setTimeout> | null = null
      let killTimer: ReturnType<typeof setTimeout> | null = null

      const clearTimers = (): void => {
        if (timeoutTimer !== null) {
          clearTimeout(timeoutTimer)
          timeoutTimer = null
        }
        if (killTimer !== null) {
          clearTimeout(killTimer)
          killTimer = null
        }
      }

      const terminateChild = (): void => {
        try {
          child.kill('SIGTERM')
        } catch {
          // Ignore kill errors if process already exited.
        }
        if (killTimer === null) {
          killTimer = setTimeout(() => {
            try {
              child.kill('SIGKILL')
            } catch {
              // Ignore kill errors if process already exited.
            }
          }, EXTERNAL_CLI_KILL_GRACE_MS)
        }
      }

      const onAbort = (): void => {
        aborted = true
        terminateChild()
      }

      if (options.signal) {
        options.signal.addEventListener('abort', onAbort, { once: true })
      }

      const finish = (outcome: ExternalCliRunResult): void => {
        if (settled) return
        settled = true
        clearTimers()
        if (options.signal) {
          options.signal.removeEventListener('abort', onAbort)
        }
        resolve(outcome)
      }

      timeoutTimer = setTimeout(() => {
        timedOut = true
        terminateChild()
      }, timeoutMs)

      child.stdout?.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        const next = appendBoundedBuffer(
          stdoutChunks,
          stdoutBytes,
          buf,
          maxStdoutBytes
        )
        stdoutBytes = next.nextBytes
        if (next.truncated) {
          stdoutExceeded = true
          terminateChild()
        }
      })

      child.stderr?.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        const next = appendBoundedBuffer(
          stderrChunks,
          stderrBytes,
          buf,
          maxStderrBytes
        )
        stderrBytes = next.nextBytes
        if (next.truncated) {
          stderrTruncated = true
        }
      })

      child.on('error', (err) => {
        const errno = err as NodeJS.ErrnoException
        finish({
          ok: false,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          stderrTruncated,
          stdoutTruncated: stdoutExceeded,
          exitCode: null,
          cached: false,
          aborted,
          durationMs: Math.max(0, Date.now() - startedAt),
          errorCode: mapSpawnError(errno),
          message: errno.message || 'External CLI process error'
        })
      })

      child.on('close', (code) => {
        const stdout = Buffer.concat(stdoutChunks).toString('utf8')
        const stderr = Buffer.concat(stderrChunks).toString('utf8')
        const durationMs = Math.max(0, Date.now() - startedAt)

        if (aborted) {
          finish({
            ok: false,
            stdout,
            stderr,
            stderrTruncated,
            stdoutTruncated: stdoutExceeded,
            exitCode: code,
            cached: false,
            aborted: true,
            durationMs,
            errorCode: 'aborted',
            message: 'Process aborted by user'
          })
          return
        }

        if (timedOut) {
          finish({
            ok: false,
            stdout,
            stderr,
            stderrTruncated,
            stdoutTruncated: stdoutExceeded,
            exitCode: code,
            cached: false,
            aborted: false,
            durationMs,
            errorCode: 'timeout',
            message: `Process timed out after ${timeoutMs} ms`
          })
          return
        }

        if (stdoutExceeded) {
          finish({
            ok: false,
            stdout: options.truncateStdoutOnLimit ? stdout : '',
            stderr,
            stderrTruncated,
            stdoutTruncated: true,
            exitCode: code,
            cached: false,
            aborted: false,
            durationMs,
            errorCode: 'output-limit',
            message: 'External CLI output exceeded limit'
          })
          return
        }

        if (code !== 0) {
          finish({
            ok: false,
            stdout,
            stderr,
            stderrTruncated,
            stdoutTruncated: false,
            exitCode: code,
            cached: false,
            aborted: false,
            durationMs,
            errorCode: 'nonzero-exit',
            message: stderr.trim() || `Process exited with code ${String(code)}`
          })
          return
        }

        finish({
          ok: true,
          stdout,
          stderr,
          stderrTruncated,
          stdoutTruncated: false,
          exitCode: 0,
          cached: false,
          aborted: false,
          durationMs
        })
      })

      if (child.stdin) {
        if (typeof child.stdin.on === 'function') {
          child.stdin.on('error', () => {
            // Ignore EPIPE if child closed stdin early.
          })
        }
        if (options.stdin !== undefined) {
          child.stdin.write(options.stdin)
        }
        child.stdin.end()
      }
    })

    if (useCache && result.ok) {
      this.writeCache(cacheKey, result)
    }

    return result
  }
}

export const sharedExternalCliRunner = new ExternalCliRunner()
