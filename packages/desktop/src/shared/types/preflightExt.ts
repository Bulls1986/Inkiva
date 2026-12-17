export const PREFLIGHT_EXT_CHANNELS = {
  convertClipboardHtml: 'mt::preflight-ext::convert-clipboard-html',
  importNotebook: 'mt::preflight-ext::import-notebook',
  stripImageExif: 'mt::preflight-ext::strip-image-exif',
  createCleanCopy: 'mt::preflight-ext::create-clean-copy',
  loadProjectRules: 'mt::preflight-ext::load-project-rules',
  listTrustedHookDirs: 'mt::preflight-ext::list-trusted-hook-dirs',
  trustHookDir: 'mt::preflight-ext::trust-hook-dir',
  revokeHookDir: 'mt::preflight-ext::revoke-hook-dir',
  runLocalHook: 'mt::preflight-ext::run-local-hook'
} as const

export interface ClipboardHtmlConvertRequest {
  html: string
}

export interface ClipboardHtmlConvertResult {
  markdown: string
  strippedElements: number
  strippedTrackingParams: number
}

export interface NotebookImportRequest {
  targetPath: string
}

export interface NotebookConvertResult {
  ok: boolean
  markdown: string
  language: string
  cellCount: number
  truncatedOutputs: number
  errorCode?: 'size-limit' | 'invalid-json' | 'outside-workspace' | 'encryption-blocked' | 'read-error'
  message?: string
}

export type ExifSkipReason = 'animated-or-vector' | 'unsupported-format' | 'invalid-signature'

export interface ExifStripResult {
  ok: boolean
  skipped: boolean
  skipReason?: ExifSkipReason
  bytes: Uint8Array
  removedCount: number
  originalBytes: number
  strippedBytes: number
  message?: string
}

export interface StripImageExifRequest {
  targetPath: string
  documentPath?: string | null
  readOnly?: boolean
}

export interface StripImageExifResponse {
  ok: boolean
  skipped: boolean
  skipReason?: ExifSkipReason
  removedCount: number
  originalBytes: number
  strippedBytes: number
  errorCode?: 'OUTSIDE_WORKSPACE' | 'READ_ONLY_BLOCKED' | 'ENCRYPTION_BLOCKED' | 'IO_ERROR'
  message?: string
}

export interface CreateCleanCopyRequest {
  markdown: string
  outputPath: string
  documentPath?: string | null
  readOnly?: boolean
}

export interface CreateCleanCopyResponse {
  ok: boolean
  outputPath: string | null
  redactedCount: number
  errorCode?: 'OUTSIDE_WORKSPACE' | 'READ_ONLY_BLOCKED' | 'ENCRYPTION_BLOCKED' | 'IO_ERROR'
  message?: string
}

export interface InkivaRcGlossaryTerm {
  preferred: string
  aliases: string[]
}

export interface InkivaRcConfig {
  version: number
  imageCompression?: {
    enabled?: boolean
    quality?: number
    maxWidth?: number
  }
  imageNaming?: string
  glossary?: {
    terms: InkivaRcGlossaryTerm[]
  }
  sensitive?: {
    extraPatterns: string[]
  }
  preflight?: {
    blockOnError?: boolean
    enabledRules?: string[]
    disabledRules?: string[]
  }
  exportPreset?: string
}

export interface InkivaRcLoadResult {
  ok: boolean
  found: boolean
  config: InkivaRcConfig | null
  warnings: string[]
  errorCode?: 'size-limit' | 'symlink-escape' | 'invalid-json' | 'forbidden-security-key' | 'invalid-schema' | 'io-error'
  message?: string
}

export type LocalHookTrigger = 'onAfterExport' | 'manual'

export interface LocalHookRunRequest {
  hookId: string
  trigger: LocalHookTrigger
  executable: string
  args: string[]
  documentPath?: string | null
  timeoutMs?: number
}

export interface LocalHookRunResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number | null
  durationMs: number
  stdoutTruncated?: boolean
  stderrTruncated?: boolean
  errorCode?:
    | 'HOOKS_DISABLED'
    | 'UNTRUSTED_WORKSPACE'
    | 'ENCRYPTION_BLOCKED'
    | 'INVALID_COMMAND'
    | 'TIMEOUT'
    | 'CLI_MISSING'
    | 'PERMISSION'
    | 'NONZERO_EXIT'
    | 'UNKNOWN'
  message?: string
}

export interface TrustedHookDirEntry {
  realPath: string
  trustedAt: number
}

export interface PreflightExtAPI {
  convertClipboardHtml: (request: ClipboardHtmlConvertRequest) => Promise<ClipboardHtmlConvertResult>
  importNotebook: (request: NotebookImportRequest) => Promise<NotebookConvertResult>
  stripImageExif: (request: StripImageExifRequest) => Promise<StripImageExifResponse>
  createCleanCopy: (request: CreateCleanCopyRequest) => Promise<CreateCleanCopyResponse>
  loadProjectRules: () => Promise<InkivaRcLoadResult>
  listTrustedHookDirs: () => Promise<TrustedHookDirEntry[]>
  trustHookDir: () => Promise<{ ok: boolean; entry?: TrustedHookDirEntry; error?: string }>
  revokeHookDir: (dirPath?: string | null) => Promise<boolean>
  runLocalHook: (request: LocalHookRunRequest) => Promise<LocalHookRunResult>
}

export function toPlainClipboardHtmlConvertRequest(
  raw: ClipboardHtmlConvertRequest
): ClipboardHtmlConvertRequest {
  return {
    html: typeof raw?.html === 'string' ? raw.html : ''
  }
}

export function toPlainNotebookImportRequest(
  raw: NotebookImportRequest
): NotebookImportRequest {
  return {
    targetPath: typeof raw?.targetPath === 'string' ? raw.targetPath : ''
  }
}

export function toPlainStripImageExifRequest(
  raw: StripImageExifRequest
): StripImageExifRequest {
  return {
    targetPath: typeof raw?.targetPath === 'string' ? raw.targetPath : '',
    ...(typeof raw?.documentPath === 'string' ? { documentPath: raw.documentPath } : { documentPath: null }),
    ...(typeof raw?.readOnly === 'boolean' ? { readOnly: raw.readOnly } : {})
  }
}

export function toPlainCreateCleanCopyRequest(
  raw: CreateCleanCopyRequest
): CreateCleanCopyRequest {
  return {
    markdown: typeof raw?.markdown === 'string' ? raw.markdown : '',
    outputPath: typeof raw?.outputPath === 'string' ? raw.outputPath : '',
    ...(typeof raw?.documentPath === 'string' ? { documentPath: raw.documentPath } : { documentPath: null }),
    ...(typeof raw?.readOnly === 'boolean' ? { readOnly: raw.readOnly } : {})
  }
}

export function toPlainLocalHookRunRequest(raw: LocalHookRunRequest): LocalHookRunRequest {
  return {
    hookId: typeof raw?.hookId === 'string' ? raw.hookId : '',
    trigger: raw?.trigger === 'onAfterExport' ? 'onAfterExport' : 'manual',
    executable: typeof raw?.executable === 'string' ? raw.executable : '',
    args: Array.isArray(raw?.args) ? raw.args.map((arg) => String(arg)) : [],
    ...(typeof raw?.documentPath === 'string' ? { documentPath: raw.documentPath } : { documentPath: null }),
    ...(typeof raw?.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs)
      ? { timeoutMs: Math.trunc(raw.timeoutMs) }
      : {})
  }
}
