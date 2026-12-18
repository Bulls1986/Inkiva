import { extractLocalTargetPaths } from '@shared/preflight/preflightEngine'
import { optimizeMarkdownTokenDiet } from '@shared/preflight/tokenDiet'
import {
  isExifStrippableExtension,
  stripAbsolutePathsFromMarkdown
} from '@shared/preflightExt/imageExifStripper'
import {
  toPlainCreateCleanCopyRequest,
  toPlainLocalHookRunRequest,
  toPlainStripImageExifRequest,
  type InkivaRcConfig,
  type InkivaRcLoadResult,
  type LocalHookRunResult,
  type LocalHookTrigger,
  type PreflightExtAPI,
  type TrustedHookDirEntry
} from '@shared/types/preflightExt'
import type { TokenDietResult } from '@shared/types/preflight'

const IMAGE_TARGET_EXT_RE = /\.(png|jpe?g|gif|svg|webp|bmp|tiff?)(?:[?#].*)?$/i

export type PreflightExtBridge = Partial<PreflightExtAPI>

export interface ExifBatchStripSummary {
  totalImages: number
  strippableCount: number
  strippedFiles: number
  skippedCount: number
  failedCount: number
  removedBytesTotal: number
  removedChunksTotal: number
  blockedReason?: 'read-only' | 'encrypted' | 'bridge-unavailable'
}

export interface InkivaRcStatusSummary {
  status: 'none' | 'loaded' | 'error'
  found: boolean
  config: InkivaRcConfig | null
  warnings: string[]
  errorCode?: InkivaRcLoadResult['errorCode']
  message?: string
  glossaryTermsCount: number
  sensitivePatternsCount: number
  hasCompression: boolean
}

export interface HookConfirmationPreview {
  hookId: string
  trigger: LocalHookTrigger
  executable: string
  args: string[]
  commandLine: string
  commandDigest: string
  workspaceRoot: string | null
  documentPath: string | null
  workspaceTrusted: boolean
}

export interface HookExecutionOutcome {
  ok: boolean
  cancelled: boolean
  trustError?: string
  result?: LocalHookRunResult
}

function getDefaultBridge(): PreflightExtBridge | undefined {
  return (globalThis as { window?: { preflightExt?: PreflightExtBridge } }).window?.preflightExt
}

export function buildCleanCopyOutputPath(documentPath: string | null | undefined): string {
  const raw = (documentPath ?? '').trim()
  if (!raw) return 'document.clean.md'
  if (/\.(md|markdown)$/i.test(raw)) {
    return raw.replace(/\.(md|markdown)$/i, '.clean.$1')
  }
  return `${raw}.clean.md`
}

export function computeCommandDigest(executable: string, args: readonly string[]): string {
  const payload = `${executable.trim()}\0${args.map((arg) => String(arg)).join('\0')}`
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5 ^ 0x9e3779b9
  for (let i = 0; i < payload.length; i += 1) {
    const code = payload.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code + i
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

export function collectLocalBitmapStats(markdown: string): {
  totalImages: number
  strippableTargets: string[]
  skippedCount: number
} {
  const targets = extractLocalTargetPaths(markdown).filter((target) => IMAGE_TARGET_EXT_RE.test(target))
  const strippableTargets: string[] = []
  let skippedCount = 0

  for (const target of targets) {
    const info = isExifStrippableExtension(target)
    if (info.strippable) {
      strippableTargets.push(target)
    } else {
      skippedCount += 1
    }
  }

  return {
    totalImages: targets.length,
    strippableTargets,
    skippedCount
  }
}

export async function stripLocalImagesExif(params: {
  markdown: string
  documentPath?: string | null
  isReadOnly?: boolean
  isEncryptedDocument?: boolean
  bridge?: PreflightExtBridge
}): Promise<ExifBatchStripSummary> {
  if (params.isReadOnly) {
    return {
      totalImages: 0,
      strippableCount: 0,
      strippedFiles: 0,
      skippedCount: 0,
      failedCount: 0,
      removedBytesTotal: 0,
      removedChunksTotal: 0,
      blockedReason: 'read-only'
    }
  }
  if (params.isEncryptedDocument) {
    return {
      totalImages: 0,
      strippableCount: 0,
      strippedFiles: 0,
      skippedCount: 0,
      failedCount: 0,
      removedBytesTotal: 0,
      removedChunksTotal: 0,
      blockedReason: 'encrypted'
    }
  }

  const bridge = params.bridge ?? getDefaultBridge()
  const stats = collectLocalBitmapStats(params.markdown)
  if (!bridge?.stripImageExif) {
    return {
      totalImages: stats.totalImages,
      strippableCount: stats.strippableTargets.length,
      strippedFiles: 0,
      skippedCount: stats.skippedCount,
      failedCount: 0,
      removedBytesTotal: 0,
      removedChunksTotal: 0,
      blockedReason: 'bridge-unavailable'
    }
  }

  let strippedFiles = 0
  let skippedCount = stats.skippedCount
  let failedCount = 0
  let removedBytesTotal = 0
  let removedChunksTotal = 0

  for (const targetPath of stats.strippableTargets) {
    try {
      const res = await bridge.stripImageExif(
        toPlainStripImageExifRequest({
          targetPath,
          documentPath: params.documentPath ?? null,
          readOnly: Boolean(params.isReadOnly)
        })
      )
      if (res.ok && !res.skipped) {
        strippedFiles += 1
        removedChunksTotal += Math.max(0, res.removedCount ?? 0)
        removedBytesTotal += Math.max(0, (res.originalBytes ?? 0) - (res.strippedBytes ?? 0))
      } else if (res.skipped) {
        skippedCount += 1
      } else {
        failedCount += 1
      }
    } catch {
      failedCount += 1
    }
  }

  return {
    totalImages: stats.totalImages,
    strippableCount: stats.strippableTargets.length,
    strippedFiles,
    skippedCount,
    failedCount,
    removedBytesTotal,
    removedChunksTotal
  }
}

export function buildSanitizedClipboardCopy(
  markdown: string,
  options: { isEncryptedDocument?: boolean } = {}
): { ok: boolean; markdown: string; diet: TokenDietResult | null } {
  if (options.isEncryptedDocument) {
    return { ok: false, markdown: '', diet: null }
  }
  const diet = optimizeMarkdownTokenDiet(markdown)
  const sanitized = stripAbsolutePathsFromMarkdown(diet.optimizedMarkdown)
  return {
    ok: true,
    markdown: sanitized.markdown,
    diet
  }
}

export async function exportSanitizedCleanCopy(params: {
  markdown: string
  documentPath?: string | null
  outputPath?: string
  isReadOnly?: boolean
  isEncryptedDocument?: boolean
  bridge?: PreflightExtBridge
}): Promise<{
  ok: boolean
  outputPath: string | null
  redactedCount: number
  diet: TokenDietResult
  errorCode?: string
  message?: string
}> {
  const diet = optimizeMarkdownTokenDiet(params.markdown)
  if (params.isReadOnly) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      diet,
      errorCode: 'READ_ONLY_BLOCKED'
    }
  }
  if (params.isEncryptedDocument) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      diet,
      errorCode: 'ENCRYPTION_BLOCKED'
    }
  }
  const bridge = params.bridge ?? getDefaultBridge()
  if (!bridge?.createCleanCopy) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      diet,
      errorCode: 'BRIDGE_UNAVAILABLE'
    }
  }

  const resolvedOutput = (params.outputPath ?? '').trim() || buildCleanCopyOutputPath(params.documentPath)
  const res = await bridge.createCleanCopy(
    toPlainCreateCleanCopyRequest({
      markdown: diet.optimizedMarkdown,
      outputPath: resolvedOutput,
      documentPath: params.documentPath ?? null,
      readOnly: Boolean(params.isReadOnly)
    })
  )

  return {
    ok: res.ok,
    outputPath: res.outputPath,
    redactedCount: res.redactedCount ?? 0,
    diet,
    errorCode: res.errorCode,
    message: res.message
  }
}

export async function loadInkivaRcStatus(
  bridgeArg?: PreflightExtBridge
): Promise<InkivaRcStatusSummary> {
  const bridge = bridgeArg ?? getDefaultBridge()
  if (!bridge?.loadProjectRules) {
    return {
      status: 'none',
      found: false,
      config: null,
      warnings: [],
      glossaryTermsCount: 0,
      sensitivePatternsCount: 0,
      hasCompression: false
    }
  }

  const res = await bridge.loadProjectRules()
  if (!res.found) {
    return {
      status: 'none',
      found: false,
      config: null,
      warnings: res.warnings ?? [],
      glossaryTermsCount: 0,
      sensitivePatternsCount: 0,
      hasCompression: false
    }
  }
  if (!res.ok || !res.config) {
    return {
      status: 'error',
      found: true,
      config: null,
      warnings: res.warnings ?? [],
      errorCode: res.errorCode,
      message: res.message,
      glossaryTermsCount: 0,
      sensitivePatternsCount: 0,
      hasCompression: false
    }
  }

  return {
    status: 'loaded',
    found: true,
    config: res.config,
    warnings: res.warnings ?? [],
    glossaryTermsCount: res.config.glossary?.terms?.length ?? 0,
    sensitivePatternsCount: res.config.sensitive?.extraPatterns?.length ?? 0,
    hasCompression: Boolean(res.config.imageCompression?.enabled)
  }
}

function normalizeComparablePath(input: string | null | undefined): string {
  return (input ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
}

export async function prepareHookConfirmation(params: {
  hookId: string
  trigger: LocalHookTrigger
  executable: string
  args: string[]
  workspaceRoot: string | null
  documentPath?: string | null
  bridge?: PreflightExtBridge
}): Promise<HookConfirmationPreview> {
  const bridge = params.bridge ?? getDefaultBridge()
  let trustedDirs: TrustedHookDirEntry[] = []
  if (bridge?.listTrustedHookDirs) {
    try {
      trustedDirs = await bridge.listTrustedHookDirs()
    } catch {
      trustedDirs = []
    }
  }

  const normalizedRoot = normalizeComparablePath(params.workspaceRoot)
  const workspaceTrusted = Boolean(
    normalizedRoot &&
    trustedDirs.some((entry) => normalizeComparablePath(entry.realPath) === normalizedRoot)
  )

  const trimmedExec = params.executable.trim()
  const safeArgs = params.args.map((arg) => String(arg))
  const commandLine = [trimmedExec, ...safeArgs].filter(Boolean).join(' ')

  return {
    hookId: params.hookId,
    trigger: params.trigger,
    executable: trimmedExec,
    args: safeArgs,
    commandLine,
    commandDigest: computeCommandDigest(trimmedExec, safeArgs),
    workspaceRoot: params.workspaceRoot ?? null,
    documentPath: params.documentPath ?? null,
    workspaceTrusted
  }
}

export async function executeConfirmedHook(
  preview: HookConfirmationPreview,
  options: { confirmed: boolean; bridge?: PreflightExtBridge }
): Promise<HookExecutionOutcome> {
  if (!options.confirmed) {
    return { ok: false, cancelled: true }
  }

  const bridge = options.bridge ?? getDefaultBridge()
  if (!bridge?.runLocalHook) {
    return {
      ok: false,
      cancelled: false,
      trustError: 'Local hook bridge unavailable'
    }
  }

  if (!preview.workspaceTrusted) {
    if (!bridge.trustHookDir) {
      return {
        ok: false,
        cancelled: false,
        trustError: 'Trust authorization bridge unavailable'
      }
    }
    const trustRes = await bridge.trustHookDir()
    if (!trustRes?.ok) {
      return {
        ok: false,
        cancelled: false,
        trustError: trustRes?.error ?? 'Workspace trust was rejected'
      }
    }
  }

  const result = await bridge.runLocalHook(
    toPlainLocalHookRunRequest({
      hookId: preview.hookId,
      trigger: preview.trigger,
      executable: preview.executable,
      args: preview.args,
      documentPath: preview.documentPath
    })
  )

  return {
    ok: Boolean(result.ok),
    cancelled: false,
    result
  }
}
