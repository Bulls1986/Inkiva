export const GIT_CHANNELS = {
  probeRepo: 'mt::git::probe-repo',
  getStatus: 'mt::git::get-status',
  showHead: 'mt::git::show-head',
  invalidateCache: 'mt::git::invalidate-cache',
  headChanged: 'mt::git::head-changed'
} as const

export type GitFileBadge = 'M' | 'U'

export interface GitRepoInfo {
  isGitRepo: boolean
  repoRoot: string | null
  branch: string | null
}

export interface GitStatusResult extends GitRepoInfo {
  files: Record<string, GitFileBadge>
  truncated?: boolean
}

export type GitHeadContentStatus = 'found' | 'untracked' | 'not-git' | 'error'

export interface GitHeadContentResult {
  ok: boolean
  status: GitHeadContentStatus
  content: string | null
  repoRoot: string | null
  relativePath: string | null
  branch: string | null
  truncated?: boolean
}

export interface GitHeadChangedEvent {
  repoRoot: string
  branch: string | null
}

export type CompareFileErrorCode = 'NOT_FOUND' | 'NOT_A_FILE' | 'FILE_TOO_LARGE' | 'READ_ERROR'

export type CompareFileReadResult =
  | {
    ok: true
    filePath: string
    content: string
    sizeBytes: number
  }
  | {
    ok: false
    filePath: string
    errorCode: CompareFileErrorCode
    message: string
    sizeBytes?: number
    maxBytes?: number
  }

export type ComparePairReadResult =
  | {
    ok: true
    left: Extract<CompareFileReadResult, { ok: true }>
    right: Extract<CompareFileReadResult, { ok: true }>
  }
  | {
    ok: false
    failedSide: 'left' | 'right'
    error: Extract<CompareFileReadResult, { ok: false }>
  }
