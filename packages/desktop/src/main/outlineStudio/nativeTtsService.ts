import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import {
  clampTtsRateWpm,
  OUTLINE_TTS_MAX_TEXT_CHARS,
  type OutlineTtsCapabilityResult,
  type OutlineTtsEngine,
  type OutlineTtsSpeakRequest,
  type OutlineTtsSpeakResult
} from '@shared/types/outlineStudio'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { probeCliTool } from '../utils/externalCliRunner'

const TTS_DEFAULT_TIMEOUT_MS = 120_000
const TTS_KILL_GRACE_MS = 2_000
const TTS_MAX_STDERR_BYTES = 16 * 1024

export type TtsSpawnImpl = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => ChildProcess

export interface NativeTtsCommandSpec {
  engine: OutlineTtsEngine
  command: string
  args: string[]
  stdin: string
}

/**
 * macOS `/usr/bin/say`: rate is clamped integer whitelist; speech text is sent
 * exclusively via stdin so flags like `-f` or shell metacharacters cannot inject.
 */
export function buildMacSaySpec(text: string, rateWpm?: number): NativeTtsCommandSpec {
  const rate = clampTtsRateWpm(rateWpm)
  return {
    engine: 'macos-say',
    command: '/usr/bin/say',
    args: ['-r', String(rate)],
    stdin: text
  }
}

/**
 * Windows Win32 SAPI SpeechSynthesizer via PowerShell `-EncodedCommand` reading
 * stdin (`[Console]::In.ReadToEnd()`), with zero text interpolation.
 */
export function buildWindowsSpeechSpec(text: string, rateWpm?: number): NativeTtsCommandSpec {
  const clampedWpm = clampTtsRateWpm(rateWpm)
  const sapiRate = Math.max(-10, Math.min(10, Math.round((clampedWpm - 180) / 20)))
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Speech',
    '$text = [Console]::In.ReadToEnd()',
    'if (-not [string]::IsNullOrWhiteSpace($text)) {',
    '  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    `  $synth.Rate = ${sapiRate}`,
    '  $synth.Speak($text)',
    '  $synth.Dispose()',
    '}'
  ].join('\n')
  const encodedCommand = Buffer.from(script, 'utf16le').toString('base64')
  return {
    engine: 'windows-sapi',
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand],
    stdin: text
  }
}

export class NativeTtsService {
  private readonly platform: NodeJS.Platform
  private readonly spawnImpl: TtsSpawnImpl
  private activeChild: ChildProcess | null = null
  private stopRequested = false

  constructor(options: { platform?: NodeJS.Platform; spawnImpl?: TtsSpawnImpl } = {}) {
    this.platform = options.platform ?? process.platform
    this.spawnImpl = options.spawnImpl ?? ((cmd, args, opts) => spawn(cmd, args, opts))
  }

  async checkCapability(): Promise<OutlineTtsCapabilityResult> {
    if (this.platform === 'darwin') {
      const probe = probeCliTool('say', { explicitPath: '/usr/bin/say', platform: 'darwin' })
      return {
        available: probe.available,
        platform: this.platform,
        engine: 'macos-say',
        executablePath: probe.executablePath,
        status: probe.available ? 'ready' : 'cli-missing'
      }
    }
    if (this.platform === 'win32') {
      const probe = probeCliTool('powershell.exe', { platform: 'win32' })
      return {
        available: probe.available,
        platform: this.platform,
        engine: 'windows-sapi',
        executablePath: probe.executablePath,
        status: probe.available ? 'ready' : 'cli-missing'
      }
    }
    return {
      available: false,
      platform: this.platform,
      engine: 'none',
      executablePath: null,
      status: 'unsupported-platform'
    }
  }

  stop(): boolean {
    const child = this.activeChild
    if (!child) return false
    this.stopRequested = true
    try {
      child.kill('SIGTERM')
    } catch {
      // Ignore already-exited child
    }
    setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Ignore already-exited child
      }
    }, TTS_KILL_GRACE_MS)
    return true
  }

  async speak(request: OutlineTtsSpeakRequest): Promise<OutlineTtsSpeakResult> {
    const startedAt = Date.now()

    if (
      request.isEncryptedDocument ||
      (request.tabId && documentEncryptionSessions.hasActiveSession(request.tabId)) ||
      documentEncryptionSessions.isEncryptedPath(request.documentPath)
    ) {
      return {
        ok: false,
        status: 'encrypted-blocked',
        engine: 'none',
        durationMs: Math.max(0, Date.now() - startedAt),
        message: 'Native TTS is blocked for encrypted documents (BL-075)'
      }
    }

    const text = typeof request.text === 'string' ? request.text.trim() : ''
    if (!text) {
      return {
        ok: false,
        status: 'empty-text',
        engine: 'none',
        durationMs: 0,
        message: 'No text provided for speech synthesis'
      }
    }
    if (text.length > OUTLINE_TTS_MAX_TEXT_CHARS) {
      return {
        ok: false,
        status: 'text-too-long',
        engine: 'none',
        durationMs: 0,
        message: `TTS text exceeds limit of ${OUTLINE_TTS_MAX_TEXT_CHARS} characters`
      }
    }

    if (this.platform !== 'darwin' && this.platform !== 'win32') {
      return {
        ok: false,
        status: 'unsupported-platform',
        engine: 'none',
        durationMs: Math.max(0, Date.now() - startedAt),
        message: `Native OS TTS is not supported on platform "${this.platform}"`
      }
    }

    if (this.activeChild) {
      this.stop()
    }

    const spec =
      this.platform === 'darwin'
        ? buildMacSaySpec(text, request.rateWpm)
        : buildWindowsSpeechSpec(text, request.rateWpm)
    const timeoutMs =
      typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs) && request.timeoutMs >= 10
        ? Math.trunc(request.timeoutMs)
        : TTS_DEFAULT_TIMEOUT_MS

    this.stopRequested = false

    return await new Promise<OutlineTtsSpeakResult>((resolve) => {
      let settled = false
      let timedOut = false
      let stderrBytes = 0
      const stderrChunks: Buffer[] = []
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null
      let killTimer: ReturnType<typeof setTimeout> | null = null

      let child: ChildProcess
      try {
        child = this.spawnImpl(spec.command, [...spec.args], {
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe']
        })
      } catch (err: unknown) {
        const errno = err as NodeJS.ErrnoException
        resolve({
          ok: false,
          status: errno.code === 'ENOENT' ? 'cli-missing' : 'failed',
          engine: spec.engine,
          durationMs: Math.max(0, Date.now() - startedAt),
          message: errno.message || 'Failed to spawn native TTS process'
        })
        return
      }

      this.activeChild = child

      const cleanup = (): void => {
        if (this.activeChild === child) {
          this.activeChild = null
        }
        if (timeoutTimer !== null) {
          clearTimeout(timeoutTimer)
          timeoutTimer = null
        }
        if (killTimer !== null) {
          clearTimeout(killTimer)
          killTimer = null
        }
      }

      const finish = (res: OutlineTtsSpeakResult): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve(res)
      }

      timeoutTimer = setTimeout(() => {
        timedOut = true
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
        killTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {
            // ignore
          }
        }, TTS_KILL_GRACE_MS)
      }, timeoutMs)

      child.stderr?.on('data', (chunk: Buffer | string) => {
        if (stderrBytes >= TTS_MAX_STDERR_BYTES) return
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        stderrChunks.push(buf.subarray(0, TTS_MAX_STDERR_BYTES - stderrBytes))
        stderrBytes += buf.length
      })

      child.on('error', (err) => {
        const errno = err as NodeJS.ErrnoException
        finish({
          ok: false,
          status: errno.code === 'ENOENT' ? 'cli-missing' : 'failed',
          engine: spec.engine,
          durationMs: Math.max(0, Date.now() - startedAt),
          message: errno.message || 'TTS child error'
        })
      })

      child.on('close', (code) => {
        const durationMs = Math.max(0, Date.now() - startedAt)
        const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
        if (this.stopRequested) {
          finish({ ok: false, status: 'stopped', engine: spec.engine, durationMs })
          return
        }
        if (timedOut) {
          finish({ ok: false, status: 'timeout', engine: spec.engine, durationMs })
          return
        }
        if (code === 0) {
          finish({ ok: true, status: 'ok', engine: spec.engine, durationMs })
          return
        }
        finish({
          ok: false,
          status: 'failed',
          engine: spec.engine,
          durationMs,
          message: stderr || `TTS exited with code ${String(code)}`
        })
      })

      try {
        child.stdin?.end(spec.stdin, 'utf8')
      } catch {
        // Ignore broken pipe if child exited fast
      }
    })
  }
}

export const sharedNativeTtsService = new NativeTtsService()
