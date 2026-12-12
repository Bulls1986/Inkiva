export interface TokenEstimateResult {
  tokens: number
  method: 'heuristic-v1'
  breakdown: {
    cjkChars: number
    asciiWordChars: number
    symbolChars: number
    totalChars: number
    lineCount: number
  }
}

export interface OutlineSection {
  /** Stable slice identifier: `L${startLine}:${slug}` */
  id: string
  level: 1 | 2 | 3 | 4 | 5 | 6
  title: string
  slug: string
  headingPath: string[]
  /** 1-based inclusive heading line */
  startLine: number
  /** 1-based inclusive end line including subsections */
  endLine: number
  /** 1-based inclusive end line of own content before next heading */
  ownContentEndLine: number
  tokenEstimate: number
}

export interface StripOptions {
  stripFrontmatter?: boolean
  stripHtmlComments?: boolean
}

export interface StripResult {
  content: string
  removedFrontmatter: boolean
  removedCommentCount: number
  leadingRemovedLines: number
}

export interface SliceOptions {
  includeSubsections?: boolean
}

export interface SlicedSection {
  id: string
  title: string
  headingPath: string[]
  startLine: number
  endLine: number
  content: string
  tokens: number
}

export interface ContextBundleFileInput {
  relativePath: string
  content: string
  sectionIds?: readonly string[]
}

export interface ContextBundleOptions {
  format?: 'xml' | 'markdown'
  includeDirectoryTree?: boolean
  stripFrontmatter?: boolean
  stripHtmlComments?: boolean
  includeSubsections?: boolean
  maxTokenBudget?: number
}

export interface ContextBundleFileSummary {
  relativePath: string
  tokens: number
  share: number
  ranges: Array<{ startLine: number; endLine: number; title?: string }>
}

export interface ContextBundleResult {
  output: string
  totalTokens: number
  overBudget: boolean
  files: ContextBundleFileSummary[]
}
