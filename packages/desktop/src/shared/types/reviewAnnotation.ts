export const REVIEW_ANNOTATION_CHANNELS = {
  load: 'mt::review-annotation::load',
  save: 'mt::review-annotation::save',
  reanchor: 'mt::review-annotation::reanchor',
  clear: 'mt::review-annotation::clear',
  buildPrompt: 'mt::review-annotation::build-prompt'
} as const

export const REVIEW_ANNOTATION_QUOTE_MAX_LENGTH = 2000
export const REVIEW_ANNOTATION_CONTEXT_MAX_LENGTH = 80

export type ReviewAnnotationStatus = 'open' | 'resolved'

export type ReviewAnchorState = 'exact' | 'reanchored' | 'fuzzy-reanchored' | 'orphaned'

export interface ReviewAnchorSnapshot {
  /** 1-based inclusive start line in the Markdown document. */
  startLine: number
  /** 1-based inclusive end line in the Markdown document. */
  endLine: number
  /** Quoted text (clamped to 2000 characters on persist). */
  quote: string
  /** Preceding context snippet (clamped to 80 characters on persist). */
  prefixContext?: string
  /** Following context snippet (clamped to 80 characters on persist). */
  suffixContext?: string
  /** Heading hierarchy leading to the anchored section. */
  headingPath?: string[]
}

export interface ReviewAnnotation {
  id: string
  comment: string
  status: ReviewAnnotationStatus
  anchorState: ReviewAnchorState
  anchor: ReviewAnchorSnapshot
  lastKnownStartLine: number
  lastKnownEndLine: number
  createdAt: number
  updatedAt: number
}

export interface ReviewAnnotationDocumentRecord {
  version: 1
  identity: string
  realpathHash: string
  contentSha256: string
  annotations: ReviewAnnotation[]
  updatedAt: number
}

export type ReviewPromptFormat = 'markdown' | 'xml'
export type ReviewPromptLanguage = 'en' | 'zh-CN'

export interface ReviewPromptOptions {
  filePath?: string
  relativePath?: string
  format?: ReviewPromptFormat
  language?: ReviewPromptLanguage
  includeResolved?: boolean
  includeOrphaned?: boolean
}

export interface ReviewPromptBuildResult {
  prompt: string
  includedCount: number
  skippedResolvedCount: number
  orphanedCount: number
  format: ReviewPromptFormat
  language: ReviewPromptLanguage
}
