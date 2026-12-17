import fs from 'node:fs'
import {
  CODE_RUN_DEFAULT_MAX_OUTPUT_KB,
  CODE_RUN_DEFAULT_TIMEOUT_SECONDS,
  CODE_RUN_MAX_OUTPUT_KB,
  CODE_RUN_MAX_TIMEOUT_SECONDS,
  CODE_RUN_MIN_OUTPUT_KB,
  CODE_RUN_MIN_TIMEOUT_SECONDS,
  type CodeRunExecuteRequest,
  type CodeRunExecuteResult,
  type CodeRunLanguage,
  type CodeRunProbeResponse,
  type CodeRunRuntimeStatus
} from '@shared/types/codeRun'
import {
  type ExternalCliRunner,
  probeCliTool,
  sharedExternalCliRunner
} from '../utils/externalCliRunner'

interface RuntimeDescriptor {
  language: CodeRunLanguage
  commands: readonly string[]
  envVar: string
  args: readonly string[]
}

const RUNTIME_DESCRIPTORS: readonly RuntimeDescriptor[] = [
  {
    language: 'python',
    commands: ['python3', 'python'],
    envVar: 'INKIVA_PYTHON',
    args: ['-u', '-']
  },
  {
    language: 'bash',
    commands: ['bash'],
    envVar: 'INKIVA_BASH',
    args: ['-s']
  },
  {
    language: 'sh',
    commands: ['sh'],
    envVar: 'INKIVA_SH',
    args: ['-s']
  },
  {
    language: 'node',
    commands: ['node'],
    envVar: 'INKIVA_NODE',
    args: ['-']
  }
]

const MIN_TIMEOUT_MS = CODE_RUN_MIN_TIMEOUT_SECONDS * 1000
const MAX_TIMEOUT_MS = CODE_RUN_MAX_TIMEOUT_SECONDS * 1000
const DEFAULT_TIMEOUT_MS = CODE_RUN_DEFAULT_TIMEOUT_SECONDS * 1000
const MIN_OUTPUT_BYTES = CODE_RUN_MIN_OUTPUT_KB * 1024
const MAX_OUTPUT_BYTES = CODE_RUN_MAX_OUTPUT_KB * 1024
const DEFAULT_OUTPUT_BYTES = CODE_RUN_DEFAULT_MAX_OUTPUT_KB * 1024

const activeRuns = new Map<string, AbortController>()

function clampTimeoutMs(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_TIMEOUT_MS
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(raw)))
}

function clampMaxOutputBytes(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_OUTPUT_BYTES
  return Math.min(MAX_OUTPUT_BYTES, Math.max(MIN_OUTPUT_BYTES, Math.round(raw)))
}

function sanitizeCwd(cwd?: string | null): string | undefined {
  if (typeof cwd !== 'string' || !cwd.trim()) return undefined
  try {
    const stat = fs.statSync(cwd)
    return stat.isDirectory() ? cwd : undefined
  } catch {
    return undefined
  }
}

function findDescriptor(language: string): RuntimeDescriptor | undefined {
  return RUNTIME_DESCRIPTORS.find((entry) => entry.language === language)
}

function probeRuntimeDescriptor(
  descriptor: RuntimeDescriptor,
  env: NodeJS.ProcessEnv
): CodeRunRuntimeStatus {
  const pathEnv = env.PATH
  const explicit = env[descriptor.envVar]?.trim() || undefined
  for (const cmd of descriptor.commands) {
    const probe = probeCliTool(cmd, {
      envVar: descriptor.envVar,
      explicitPath: explicit,
      pathEnv
    })
    if (probe.available && probe.executablePath) {
      return {
        language: descriptor.language,
        available: true,
        executablePath: probe.executablePath
      }
    }
  }
  return {
    language: descriptor.language,
    available: false,
    executablePath: null
  }
}

export function probeCodeRunners(
  options: { env?: NodeJS.ProcessEnv } = {}
): CodeRunProbeResponse {
  const env = options.env ?? process.env
  return {
    runtimes: RUNTIME_DESCRIPTORS.map((descriptor) => probeRuntimeDescriptor(descriptor, env))
  }
}

export interface ExecuteCodeBlockDeps {
  isPluginEnabled?: () => boolean
  runner?: ExternalCliRunner
  env?: NodeJS.ProcessEnv
}

export async function executeCodeBlock(
  request: CodeRunExecuteRequest,
  deps: ExecuteCodeBlockDeps = {}
): Promise<CodeRunExecuteResult> {
  const runId = String(request.runId ?? '')
  const tabId = String(request.tabId ?? '')
  const blockId = String(request.blockId ?? '')
  const language = request.language

  if (deps.isPluginEnabled && !deps.isPluginEnabled()) {
    return {
      ok: false,
      runId,
      tabId,
      blockId,
      language,
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      aborted: false,
      truncated: false,
      errorCode: 'disabled',
      message: 'Executable code blocks plugin is disabled'
    }
  }

  const descriptor = findDescriptor(language)
  if (!descriptor) {
    return {
      ok: false,
      runId,
      tabId,
      blockId,
      language,
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      aborted: false,
      truncated: false,
      errorCode: 'unsupported-language',
      message: `Unsupported language: ${String(language)}`
    }
  }

  const env = deps.env ?? process.env
  const runtime = probeRuntimeDescriptor(descriptor, env)
  if (!runtime.available || !runtime.executablePath) {
    return {
      ok: false,
      runId,
      tabId,
      blockId,
      language,
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      aborted: false,
      truncated: false,
      errorCode: 'cli-missing',
      message: `Runtime interpreter for ${language} was not found`
    }
  }

  const timeoutMs = clampTimeoutMs(request.timeoutMs)
  const maxOutputBytes = clampMaxOutputBytes(request.maxOutputBytes)
  const cwd = sanitizeCwd(request.cwd)
  const runner = deps.runner ?? sharedExternalCliRunner
  const controller = new AbortController()
  if (runId) {
    activeRuns.set(runId, controller)
  }

  try {
    const cliResult = await runner.run({
      command: runtime.executablePath,
      args: descriptor.args,
      stdin: String(request.code ?? ''),
      cwd,
      timeoutMs,
      maxStdoutBytes: maxOutputBytes,
      maxStderrBytes: maxOutputBytes,
      truncateStdoutOnLimit: true,
      signal: controller.signal,
      useCache: false
    })

    const timedOut = cliResult.errorCode === 'timeout'
    const aborted = Boolean(cliResult.aborted) || cliResult.errorCode === 'aborted'
    const truncated = Boolean(cliResult.stdoutTruncated || cliResult.stderrTruncated)

    return {
      ok: cliResult.ok,
      runId,
      tabId,
      blockId,
      language,
      stdout: cliResult.stdout,
      stderr: cliResult.stderr,
      exitCode: cliResult.exitCode,
      durationMs: cliResult.durationMs ?? 0,
      timedOut,
      aborted,
      truncated,
      errorCode: cliResult.errorCode,
      message: cliResult.message
    }
  } finally {
    if (runId) {
      activeRuns.delete(runId)
    }
  }
}

export function abortCodeBlockRun(runId: string): boolean {
  const key = String(runId ?? '').trim()
  if (!key) return false
  const controller = activeRuns.get(key)
  if (!controller) return false
  controller.abort()
  return true
}
