export type MediaResourceType = 'pdf' | 'audio' | 'video' | 'image'

export type MediaAnchorErrorCode =
  | 'EXTERNAL_URL'
  | 'PATH_ESCAPED'
  | 'INVALID_ANCHOR'
  | 'UNSUPPORTED_MEDIA'
  | 'INVALID_PATH'

export type MediaAnchorParseResult =
  | {
    ok: true
    degraded: false
    label: string
    relativePath: string
    normalizedPath: string
    resourceType: MediaResourceType
    pageNumber: number | null
    startSeconds: number | null
    rawHref: string
  }
  | {
    ok: false
    degraded: true
    code: MediaAnchorErrorCode
    reason: string
    rawHref: string
  }

export interface PromptVariableDescriptor {
  name: string
  defaultValue?: string
  firstLine: number
  isBlockRef: boolean
  blockId?: string
}

export interface PromptRenderResult {
  renderedText: string
  substitutedCount: number
  unresolvedVariables: string[]
  estimatedTokens: number
}

export type FormulaErrorCode =
  | 'SYNTAX_ERROR'
  | 'CYCLE_ERROR'
  | 'DIV_ZERO'
  | 'DEPTH_LIMIT_EXCEEDED'
  | 'INVALID_REF'

export type FormulaCellValue =
  | { ok: true; kind: 'number'; value: number; formatted: string }
  | { ok: true; kind: 'text'; value: string; formatted: string }
  | { ok: false; kind: 'error'; code: FormulaErrorCode; error: string }

export interface SpreadsheetEvaluationResult {
  rows: FormulaCellValue[][]
  hasErrors: boolean
  errorCount: number
  cycleCells: string[]
}

export interface AiDocumentChunk {
  index: number
  headingTitle: string | null
  headingPath: string[]
  startLine: number
  endLine: number
  content: string
  estimatedTokens: number
  overBudget: boolean
}

export type AiSliceChunksResult =
  | {
    ok: true
    chunks: AiDocumentChunk[]
    totalTokens: number
    overBudgetCount: number
  }
  | {
    ok: false
    code: 'ENCRYPTED_BLOCKED'
    reason: string
  }

export interface LlmsTxtDocInput {
  relativePath: string
  title?: string
  description?: string
  section?: string
  content: string
  isEncrypted?: boolean
}

export interface LlmsTxtGenerateOptions {
  maxDocs?: number
  includeOptionalSection?: boolean
}

export interface LlmsTxtGenerateResult {
  content: string
  includedCount: number
  skippedEncryptedPaths: string[]
  skippedInvalidPaths: string[]
}
