import type { WorkspaceMarkdownFileEntry } from './contracts'

export const WORKSPACE_READ_CHANNELS = {
  listMarkdown: 'mt::workspace-read::list-markdown',
  readFile: 'mt::workspace-read::read-file'
} as const

export interface WorkspaceMarkdownListResult {
  workspaceRoot: string | null
  files: WorkspaceMarkdownFileEntry[]
}

export interface WorkspaceFileReadResult {
  relativePath: string
  content: string
}
