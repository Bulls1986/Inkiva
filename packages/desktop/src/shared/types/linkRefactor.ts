export const LINK_REFACTOR_CHANNELS = {
  inspect: 'mt::link-refactor-inspect',
  apply: 'mt::link-refactor-apply'
} as const

export type LinkRefactorPathKind = 'file' | 'directory'

export type LinkRefactorOccurrenceKind = 'link' | 'image' | 'html-link' | 'html-image'

export interface LinkRefactorOpenTabInput {
  id: string
  pathname: string
  markdown: string
  isSaved: boolean
}

export interface LinkRefactorInspectRequest {
  workspaceRoot: string
  fromPath: string
  toPath: string
  pathKind: LinkRefactorPathKind
  openTabs?: LinkRefactorOpenTabInput[]
}

export interface LinkRefactorOccurrence {
  line: number
  kind: LinkRefactorOccurrenceKind
  rawDestination: string
  nextDestination: string
  rawTargetPath: string
  nextTargetPath: string
}

export interface LinkRefactorFilePlan {
  filePath: string
  relativePath: string
  matchCount: number
  occurrences: LinkRefactorOccurrence[]
  selectedByDefault: boolean
  isDirtyOpenTab: boolean
}

export interface LinkRefactorInspectResult {
  workspaceRoot: string | null
  fromPath: string
  toPath: string
  pathKind: LinkRefactorPathKind
  files: LinkRefactorFilePlan[]
  totalFiles: number
  totalLinks: number
  truncated: boolean
}

export interface LinkRefactorApplyRequest {
  workspaceRoot: string
  fromPath: string
  toPath: string
  pathKind: LinkRefactorPathKind
  selectedFilePaths: string[]
  openTabs?: LinkRefactorOpenTabInput[]
}

export interface LinkRefactorUpdatedFile {
  filePath: string
  relativePath: string
  updatedCount: number
  updatedMarkdown: string
  writtenToDisk: boolean
}

export interface LinkRefactorApplyResult {
  updatedFiles: LinkRefactorUpdatedFile[]
  skippedFiles: string[]
  totalUpdatedFiles: number
  totalUpdatedLinks: number
  snapshotCount: number
}

export interface LinkRefactorAPI {
  inspect: (request: LinkRefactorInspectRequest) => Promise<LinkRefactorInspectResult>
  apply: (request: LinkRefactorApplyRequest) => Promise<LinkRefactorApplyResult>
}
