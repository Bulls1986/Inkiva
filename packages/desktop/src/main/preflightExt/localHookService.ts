import fs from 'node:fs/promises'
import path from 'node:path'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type { LocalHookRunRequest, LocalHookRunResult } from '@shared/types/preflightExt'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  EXTERNAL_CLI_DEFAULT_TIMEOUT_MS,
  EXTERNAL_CLI_STDERR_LIMIT_BYTES,
  ExternalCliRunner,
  type ExternalCliRunResult
} from '../utils/externalCliRunner'
import { getHookTrustStore, type HookTrustStore } from './hookTrustStore'

const HOOK_MAX_STDOUT_BYTES = 256 * 1024
const SHELL_METACHAR_RE = /[;&|`$<>()\n\r]/

export interface MainLocalHookRunRequest extends LocalHookRunRequest {
  workspaceRoot: string | null
  signal?: AbortSignal
}

export interface LocalHookServiceOptions {
  trustStore?: HookTrustStore
  runner?: ExternalCliRunner
}

function mapErrorCode(res: ExternalCliRunResult): LocalHookRunResult['errorCode'] {
  if (res.errorCode === 'timeout') return 'TIMEOUT'
  if (res.errorCode === 'cli-missing') return 'CLI_MISSING'
  if (res.errorCode === 'permission') return 'PERMISSION'
  if (res.errorCode === 'nonzero-exit') return 'NONZERO_EXIT'
  return 'UNKNOWN'
}

export class LocalHookService {
  private readonly customTrustStore?: HookTrustStore
  private readonly runner: ExternalCliRunner

  constructor(options: LocalHookServiceOptions = {}) {
    this.customTrustStore = options.trustStore
    this.runner = options.runner ?? new ExternalCliRunner()
  }

  private getTrustStore(): HookTrustStore {
    return this.customTrustStore ?? getHookTrustStore()
  }

  private async isDocumentEncrypted(documentPath?: string | null): Promise<boolean> {
    if (!documentPath) return false
    if (documentEncryptionSessions.isEncryptedPath(documentPath)) return true
    try {
      const realDoc = await fs.realpath(documentPath)
      if (documentEncryptionSessions.isEncryptedPath(realDoc)) return true
      const raw = await fs.readFile(realDoc, 'utf8')
      return isEncryptedDocumentContent(raw)
    } catch {
      return false
    }
  }

  async listTrustedDirs() {
    return await this.getTrustStore().listTrustedWorkspaces()
  }

  async trustDir(dirPath: string | null) {
    return await this.getTrustStore().trustWorkspace(dirPath)
  }

  async revokeDir(dirPath: string | null) {
    return await this.getTrustStore().revokeWorkspace(dirPath)
  }

  async runHook(request: MainLocalHookRunRequest): Promise<LocalHookRunResult> {
    if (!request.workspaceRoot) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs: 0,
        errorCode: 'UNTRUSTED_WORKSPACE',
        message: 'Workspace root is required to execute local hooks'
      }
    }

    if (await this.isDocumentEncrypted(request.documentPath)) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs: 0,
        errorCode: 'ENCRYPTION_BLOCKED',
        message: 'Local automation hooks are blocked for encrypted BL-075 documents'
      }
    }

    const trusted = await this.getTrustStore().isWorkspaceTrusted(request.workspaceRoot)
    if (!trusted) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs: 0,
        errorCode: 'UNTRUSTED_WORKSPACE',
        message: 'Workspace directory must be explicitly trusted before running local hooks'
      }
    }

    const executable = typeof request.executable === 'string' ? request.executable.trim() : ''
    if (!executable || executable.includes('\0') || SHELL_METACHAR_RE.test(executable)) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs: 0,
        errorCode: 'INVALID_COMMAND',
        message: 'Hook executable must be a single binary path or command name without shell syntax'
      }
    }

    const args = Array.isArray(request.args) ? request.args.map((arg) => String(arg)) : []
    const cwd = path.resolve(request.workspaceRoot)
    const timeoutMs =
      typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
        ? Math.min(EXTERNAL_CLI_DEFAULT_TIMEOUT_MS, Math.trunc(request.timeoutMs))
        : EXTERNAL_CLI_DEFAULT_TIMEOUT_MS

    const runResult = await this.runner.run({
      command: executable,
      args,
      cwd,
      timeoutMs,
      maxStdoutBytes: HOOK_MAX_STDOUT_BYTES,
      maxStderrBytes: EXTERNAL_CLI_STDERR_LIMIT_BYTES,
      truncateStdoutOnLimit: true,
      useCache: false,
      signal: request.signal
    })

    if (!runResult.ok) {
      return {
        ok: false,
        stdout: runResult.stdout,
        stderr: runResult.stderr,
        exitCode: runResult.exitCode,
        durationMs: runResult.durationMs ?? 0,
        stdoutTruncated: runResult.stdoutTruncated,
        stderrTruncated: runResult.stderrTruncated,
        errorCode: mapErrorCode(runResult),
        message: runResult.message
      }
    }

    return {
      ok: true,
      stdout: runResult.stdout,
      stderr: runResult.stderr,
      exitCode: runResult.exitCode,
      durationMs: runResult.durationMs ?? 0,
      stdoutTruncated: runResult.stdoutTruncated,
      stderrTruncated: runResult.stderrTruncated
    }
  }
}

export const sharedLocalHookService = new LocalHookService()
