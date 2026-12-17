export const AUTHORSHIP_CHANNELS = {
  load: 'authorship:load',
  save: 'authorship:save',
  saveSync: 'authorship:save-sync',
  clear: 'authorship:clear',
  exportReport: 'authorship:export-report'
} as const

export type AuthorshipSource = 'human' | 'paste' | 'ai'

export interface AuthorshipSegment {
  id: string
  source: AuthorshipSource
  /** 1-based inclusive start line */
  startLine: number
  /** 1-based inclusive end line */
  endLine: number
  charCount: number
  lineHashes: string[]
  updatedAt: number
  note?: string
}

export interface AuthorshipSummary {
  hasTrackedEdits: boolean
  totalChars: number
  humanChars: number
  pasteChars: number
  aiChars: number
  humanPct: number
  pastePct: number
  aiPct: number
  segmentCount: number
}

export interface AuthorshipSidecarRecord {
  segments: AuthorshipSegment[]
  companionEnabled?: boolean
  updatedAt: number
}

export interface AuthorshipSaveInput {
  segments: AuthorshipSegment[]
  companionEnabled?: boolean
}

export interface AuthorshipLoadOptions {
  companionEnabled?: boolean
}

export interface AuthorshipClearOptions {
  companionEnabled?: boolean
}

export type AuthorshipReportFormat = 'json' | 'markdown'

export interface AuthorshipExportReportRequest {
  filePath: string | null
  markdown: string
  segments: AuthorshipSegment[]
  format: AuthorshipReportFormat
  saveToFile?: boolean
}

export interface AuthorshipExportReportResult {
  ok: boolean
  canceled?: boolean
  format: AuthorshipReportFormat
  savedPath?: string
  content: string
  error?: string
}
