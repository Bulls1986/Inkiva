export const EMBED_CHANNELS = {
  resolve: 'mt::embed-resolve-blocks'
} as const

export interface EmbedOpenTabInput {
  id: string
  pathname: string
  markdown: string
  isSaved: boolean
}

export interface EmbedDirective {
  id: string
  line: number
  rawLine: string
  title: string
  rawDestination: string
  targetPath: string
  fragment: string | null
}

export type EmbedBlockStatus =
  | 'ok'
  | 'missing'
  | 'outside-workspace'
  | 'encrypted-blocked'
  | 'cycle'
  | 'max-depth'
  | 'too-large'

export interface EmbedResolveRequest {
  sourcePath: string | null
  workspaceRoot: string | null
  markdown: string
  maxDepth?: number
  openTabs?: EmbedOpenTabInput[]
}

export interface EmbedResolvedBlock {
  id: string
  line: number
  title: string
  rawDestination: string
  targetPath: string
  fragment: string | null
  resolvedPath: string | null
  status: EmbedBlockStatus
  expandedMarkdown: string
  cycleChain?: string[]
  sourceLine?: number
}

export interface EmbedResolveResult {
  sourcePath: string | null
  blocks: EmbedResolvedBlock[]
  maxDepth: number
}

export interface MarkdownEmbedAPI {
  resolve: (request: EmbedResolveRequest) => Promise<EmbedResolveResult>
}
