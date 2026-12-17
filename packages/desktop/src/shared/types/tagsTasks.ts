import type { BatchReplaceOpenTabUpdate } from './batchReplace'

export const TAGS_TASKS_CHANNELS = {
  scan: 'tags-tasks:scan',
  toggleTask: 'tags-tasks:toggle-task'
} as const

export const TAGS_TASKS_MAX_FILES = 5000
export const TAGS_TASKS_MAX_FILE_BYTES = 5 * 1024 * 1024

export interface TagsTasksOpenTabInput {
  tabId: string
  pathname: string
  markdown: string
  isSaved: boolean
  isEncrypted?: boolean
}

export interface TagOccurrenceItem {
  filePath: string
  relativePath: string
  fileName: string
  line: number
  source: 'inline' | 'frontmatter'
}

export interface TagEntrySummary {
  tag: string
  count: number
  occurrences: TagOccurrenceItem[]
}

export interface TaskItem {
  id: string
  filePath: string
  relativePath: string
  fileName: string
  line: number
  text: string
  checked: boolean
  marker: '-' | '*' | '+'
  indent: string
  dirty?: boolean
}

export interface TagsTasksScanRequest {
  workspaceRoot: string | null
  openTabs?: TagsTasksOpenTabInput[]
}

export interface TagsTasksScanResult {
  workspaceRoot: string | null
  scannedFiles: number
  truncated: boolean
  maxFiles: number
  hasInkivaIgnore: boolean
  tags: TagEntrySummary[]
  tasks: TaskItem[]
}

export interface TaskToggleRequest {
  workspaceRoot: string
  filePath: string
  line: number
  expectedChecked: boolean
  nextChecked: boolean
  openTabs?: TagsTasksOpenTabInput[]
}

export type TaskToggleFailureReason =
  | 'invalid-path'
  | 'outside-workspace'
  | 'not-found'
  | 'line-mismatch'
  | 'read-only'
  | 'dirty-in-other-window'
  | 'encrypted'
  | 'write-failed'

export interface TaskToggleResult {
  ok: boolean
  reason?: TaskToggleFailureReason
  message?: string
  checked?: boolean
  openTabUpdate?: BatchReplaceOpenTabUpdate
}
