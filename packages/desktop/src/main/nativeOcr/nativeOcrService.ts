import fs from 'node:fs/promises'
import path from 'node:path'
import {
  extractLowerExtension,
  isSkippedOcrExtension,
  isSupportedOcrBitmapExtension,
  NATIVE_OCR_DEFAULT_TIMEOUT_MS,
  NATIVE_OCR_MAX_STDOUT_BYTES,
  type NativeOcrCapabilityResult,
  type NativeOcrRecognizeRequest,
  type NativeOcrRecognizeResult,
  type NativeOcrStatus
} from '@shared/types/nativeOcr'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { ExternalCliRunner, EXTERNAL_CLI_STDERR_LIMIT_BYTES } from '../utils/externalCliRunner'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import {
  buildMacVisionOcrSpec,
  buildWindowsWinRtOcrSpec,
  parseNativeOcrOutput,
  probeNativeOcrCapability
} from './platformAdapters'

export interface NativeOcrServiceOptions {
  runner?: ExternalCliRunner
  platform?: NodeJS.Platform
  defaultTimeoutMs?: number
  maxStdoutBytes?: number
}

function emptyFailResult(
  status: NativeOcrStatus,
  message: string,
  startedAt: number,
  targetPath: string | null = null,
  engine: NativeOcrRecognizeResult['engine'] = 'none'
): NativeOcrRecognizeResult {
  return {
    ok: false,
    status,
    engine,
    text: '',
    lines: [],
    confidence: null,
    languageUsed: null,
    targetPath,
    durationMs: Math.max(0, Date.now() - startedAt),
    message
  }
}

async function resolveRealExistingDir(dirPath: string | null | undefined): Promise<string | null> {
  if (!dirPath || typeof dirPath !== 'string' || dirPath.includes('\0')) return null
  try {
    const real = await fs.realpath(dirPath)
    const stat = await fs.stat(real)
    return stat.isDirectory() ? real : null
  } catch {
    return null
  }
}

async function resolveRealDocumentDir(docPath: string | null | undefined): Promise<string | null> {
  if (!docPath || typeof docPath !== 'string' || docPath.includes('\0')) return null
  try {
    const realDoc = await fs.realpath(docPath)
    const stat = await fs.stat(realDoc)
    return stat.isFile() ? path.dirname(realDoc) : stat.isDirectory() ? realDoc : null
  } catch {
    return await resolveRealExistingDir(path.dirname(docPath))
  }
}

export class NativeOcrService {
  private readonly runner: ExternalCliRunner
  private readonly platform: NodeJS.Platform
  private readonly defaultTimeoutMs: number
  private readonly maxStdoutBytes: number

  constructor(options: NativeOcrServiceOptions = {}) {
    this.runner = options.runner ?? new ExternalCliRunner()
    this.platform = options.platform ?? process.platform
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? NATIVE_OCR_DEFAULT_TIMEOUT_MS
    this.maxStdoutBytes = options.maxStdoutBytes ?? NATIVE_OCR_MAX_STDOUT_BYTES
  }

  async checkCapability(): Promise<NativeOcrCapabilityResult> {
    return probeNativeOcrCapability(this.platform)
  }

  private async resolveAllowedRootsAndTarget(
    request: NativeOcrRecognizeRequest
  ): Promise<
    | { ok: true; realTarget: string; fileMtimeMs: number; fileSize: number }
    | { ok: false; status: NativeOcrStatus; message: string }
  > {
    const rawImage = request.imagePath?.trim() ?? ''
    if (!rawImage || rawImage.includes('\0')) {
      return { ok: false, status: 'path-escape', message: 'Invalid image path' }
    }

    const reqExt = extractLowerExtension(rawImage)
    if (isSkippedOcrExtension(reqExt) || !isSupportedOcrBitmapExtension(reqExt)) {
      return {
        ok: false,
        status: 'unsupported-format',
        message: `Unsupported image format for OCR: ${reqExt || 'unknown'}`
      }
    }

    const realWorkspace = await resolveRealExistingDir(request.workspaceRoot)
    const realDocDir = await resolveRealDocumentDir(request.documentPath)

    const allowedRealRoots: string[] = []
    const allowedLexicalRoots: string[] = []
    if (realWorkspace && request.workspaceRoot) {
      allowedRealRoots.push(realWorkspace)
      allowedLexicalRoots.push(realWorkspace, path.resolve(request.workspaceRoot))
    } else if (realDocDir && request.documentPath) {
      const lexicalAssets = path.resolve(path.dirname(request.documentPath), '.assets')
      const assetsDir = await resolveRealExistingDir(path.join(realDocDir, '.assets'))
      if (assetsDir) {
        allowedRealRoots.push(assetsDir)
        allowedLexicalRoots.push(assetsDir, lexicalAssets)
      }
    }

    const firstAllowedRoot = allowedRealRoots[0]
    if (!firstAllowedRoot) {
      return {
        ok: false,
        status: 'path-escape',
        message: 'No authorized workspace or .assets root available for OCR'
      }
    }

    const baseDir = realDocDir ?? firstAllowedRoot
    let decodedImage: string
    try {
      decodedImage = decodeURIComponent(rawImage)
    } catch {
      decodedImage = rawImage
    }

    const candidatePath = path.isAbsolute(decodedImage)
      ? path.resolve(decodedImage)
      : path.resolve(baseDir, decodedImage)

    if (!allowedLexicalRoots.some((root) => isPathWithinRealRoot(root, candidatePath))) {
      return {
        ok: false,
        status: 'path-escape',
        message: 'Requested image escapes authorized workspace or .assets directory'
      }
    }

    let realTarget: string
    let targetStat: Awaited<ReturnType<typeof fs.stat>>
    try {
      const linkStat = await fs.lstat(candidatePath)
      realTarget = await fs.realpath(candidatePath)
      targetStat = await fs.stat(realTarget)
      if (!linkStat.isFile() && !linkStat.isSymbolicLink()) {
        return { ok: false, status: 'path-escape', message: 'Target is not a valid image file' }
      }
    } catch (err: unknown) {
      const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : ''
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return { ok: false, status: 'file-not-found', message: 'Target image file not found' }
      }
      return { ok: false, status: 'path-escape', message: 'Unable to resolve target image path' }
    }

    if (!targetStat.isFile()) {
      return { ok: false, status: 'file-not-found', message: 'Target is not a regular file' }
    }

    if (!allowedRealRoots.some((root) => isPathWithinRealRoot(root, realTarget))) {
      return {
        ok: false,
        status: 'path-escape',
        message: 'Symlinked image points outside authorized workspace or .assets directory'
      }
    }

    const realExt = extractLowerExtension(realTarget)
    if (isSkippedOcrExtension(realExt) || !isSupportedOcrBitmapExtension(realExt)) {
      return {
        ok: false,
        status: 'unsupported-format',
        message: `Unsupported resolved image format: ${realExt || 'unknown'}`
      }
    }

    return {
      ok: true,
      realTarget,
      fileMtimeMs: targetStat.mtimeMs,
      fileSize: targetStat.size
    }
  }

  async recognizeImage(request: NativeOcrRecognizeRequest): Promise<NativeOcrRecognizeResult> {
    const startedAt = Date.now()

    if (
      request.isEncryptedDocument ||
      (request.tabId && documentEncryptionSessions.hasActiveSession(request.tabId)) ||
      documentEncryptionSessions.isEncryptedPath(request.documentPath) ||
      documentEncryptionSessions.isEncryptedPath(request.imagePath)
    ) {
      return emptyFailResult(
        'encrypted-blocked',
        'OCR is blocked for encrypted documents (BL-075)',
        startedAt
      )
    }

    const resolved = await this.resolveAllowedRootsAndTarget(request)
    if (!resolved.ok) {
      return emptyFailResult(resolved.status, resolved.message, startedAt)
    }

    if (this.platform !== 'darwin' && this.platform !== 'win32') {
      return emptyFailResult(
        'unsupported-platform',
        `Native OS OCR is not supported on platform "${this.platform}"`,
        startedAt,
        resolved.realTarget,
        'none'
      )
    }

    const spec =
      this.platform === 'darwin'
        ? buildMacVisionOcrSpec(resolved.realTarget, request.languages)
        : buildWindowsWinRtOcrSpec(resolved.realTarget, request.languages)

    const timeoutMs =
      typeof request.timeoutMs === 'number' &&
      Number.isFinite(request.timeoutMs) &&
      request.timeoutMs >= 10
        ? Math.min(30_000, Math.trunc(request.timeoutMs))
        : this.defaultTimeoutMs

    const runResult = await this.runner.run({
      command: spec.command,
      args: spec.args,
      stdin: spec.stdin,
      env: spec.env,
      timeoutMs,
      maxStdoutBytes: this.maxStdoutBytes,
      maxStderrBytes: EXTERNAL_CLI_STDERR_LIMIT_BYTES,
      useCache: true,
      cacheNamespace: `native-ocr:${this.platform}:${resolved.fileSize}:${resolved.fileMtimeMs}`
    })

    if (!runResult.ok) {
      const mappedStatus: NativeOcrStatus =
        runResult.errorCode === 'timeout'
          ? 'timeout'
          : runResult.errorCode === 'cli-missing'
            ? 'cli-missing'
            : runResult.errorCode === 'output-limit'
              ? 'output-limit'
              : 'failed'
      return emptyFailResult(
        mappedStatus,
        runResult.message || runResult.stderr || 'Native OCR execution failed',
        startedAt,
        resolved.realTarget,
        spec.engine
      )
    }

    const parsed = parseNativeOcrOutput(runResult.stdout)
    return {
      ok: true,
      status: 'ok',
      engine: spec.engine,
      text: parsed.text,
      lines: parsed.lines,
      confidence: parsed.confidence,
      languageUsed: parsed.languageUsed,
      targetPath: resolved.realTarget,
      durationMs: Math.max(0, Date.now() - startedAt),
      cached: runResult.cached
    }
  }
}

export const sharedNativeOcrService = new NativeOcrService()
