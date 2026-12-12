export const CSS_SNIPPET_MAX_BYTES = 128 * 1024
export const CSS_SNIPPET_MAX_COUNT = 32

export type CssSnippetSource = 'user' | 'typora'

export interface CssSnippetItem {
  id: string
  name: string
  fileName: string
  filePath: string
  enabled: boolean
  source: CssSnippetSource
  css: string
  sanitizedCss: string
  ignoredRuleCount: number
  parseError?: string
  updatedAt: number
}

export interface CssSnippetSaveInput {
  id?: string
  name: string
  css: string
  enabled?: boolean
  source?: CssSnippetSource
}

export interface CssSnippetSanitizeResult {
  ok: boolean
  sanitizedCss: string
  ignoredRuleCount: number
  parseError?: string
}

export interface CssSnippetImportResult {
  canceled?: boolean
  item?: CssSnippetItem
  error?: string
}
