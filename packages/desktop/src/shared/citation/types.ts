export interface CitationEntry {
  key: string
  type: string
  title: string
  authors: string[]
  authorSummary: string
  year: string
  venue: string
  doi?: string
  url?: string
  formattedCitation: string
}

export type CitationSourceOrigin = 'frontmatter' | 'global' | 'none'

export interface CitationLibrarySnapshot {
  sourcePath: string | null
  cslPath: string | null
  sourceOrigin: CitationSourceOrigin
  entries: CitationEntry[]
  error?: string
}
