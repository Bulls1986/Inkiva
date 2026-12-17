export const WORKSPACE_INDEX_CHANNELS = {
  scanWorkspace: 'mt::workspace-index::scan',
  updateFrontmatter: 'mt::workspace-index::update-frontmatter',
  listStarredViews: 'mt::workspace-index::list-starred-views',
  saveStarredView: 'mt::workspace-index::save-starred-view',
  deleteStarredView: 'mt::workspace-index::delete-starred-view'
} as const

export interface WorkspaceIndexHeading {
  level: number
  text: string
  line: number
}

export interface WorkspaceIndexEntry {
  relativePath: string
  title: string
  sizeBytes: number
  mtimeMs: number
  frontmatter: Record<string, string>
  frontmatterSupported: boolean
  tags: string[]
  headings: WorkspaceIndexHeading[]
  todoTotal: number
  todoOpen: number
  hasCodeBlocks: boolean
  hasImages: boolean
  outlinks: string[]
}

export interface WorkspaceIndexSnapshot {
  workspaceRoot: string | null
  scannedAt: number
  totalFiles: number
  skippedEncryptedCount: number
  truncated: boolean
  entries: WorkspaceIndexEntry[]
}

export interface WorkspaceIndexScanRequest {
  workspaceRoot?: string | null
  maxFiles?: number
  batchSize?: number
}

export type WorkspaceFrontmatterUpdateReason =
  | 'read-only'
  | 'encrypted-blocked'
  | 'path-escape'
  | 'file-not-found'
  | 'unsupported-frontmatter'
  | 'invalid-key'
  | 'no-changes'

export interface WorkspaceFrontmatterUpdateRequest {
  workspaceRoot?: string | null
  relativePath: string
  key: string
  value: string
  createIfMissing?: boolean
  readOnly?: boolean
}

export interface WorkspaceFrontmatterUpdateResult {
  ok: boolean
  reason?: WorkspaceFrontmatterUpdateReason
  relativePath: string
  changed: boolean
  message?: string
}

export interface WorkspaceTableRow {
  relativePath: string
  title: string
  mtimeMs: number
  todoOpen: number
  todoTotal: number
  tags: string[]
  frontmatter: Record<string, string>
}

export interface WorkspaceKanbanColumn {
  key: string
  items: WorkspaceIndexEntry[]
}

export interface ParsedUniversalQuery {
  requireTodo: boolean
  requireCode: boolean
  requireImages: boolean
  tags: string[]
  frontmatterFilters: Array<{ key: string; value: string }>
  modifiedWithinMs: number | null
  headingQueries: string[]
  keywords: string[]
}

export interface WorkspaceRelationItem {
  relativePath: string
  title: string
}

export interface WorkspaceSharedTagRelation {
  relativePath: string
  title: string
  sharedTags: string[]
}

export interface WorkspaceRelationContext {
  relativePath: string
  backlinks: WorkspaceRelationItem[]
  outlinks: WorkspaceRelationItem[]
  sharedTagDocs: WorkspaceSharedTagRelation[]
  aiContextSummary: string
}

export interface StarredDynamicView {
  id: string
  name: string
  query: string
  sortField?: string
  sortOrder?: 'asc' | 'desc'
  kanbanGroupField?: string
  createdAt: number
  updatedAt: number
}

export interface SaveStarredViewRequest {
  workspaceRoot?: string | null
  view: {
    id?: string
    name: string
    query: string
    sortField?: string
    sortOrder?: 'asc' | 'desc'
    kanbanGroupField?: string
  }
}

export interface SaveStarredViewResult {
  views: StarredDynamicView[]
}

export interface DeleteStarredViewRequest {
  workspaceRoot?: string | null
  viewId: string
}

export interface WorkspaceIndexAPI {
  scanWorkspace(request?: WorkspaceIndexScanRequest): Promise<WorkspaceIndexSnapshot>
  updateFrontmatter(request: WorkspaceFrontmatterUpdateRequest): Promise<WorkspaceFrontmatterUpdateResult>
  listStarredViews(workspaceRoot?: string | null): Promise<StarredDynamicView[]>
  saveStarredView(request: SaveStarredViewRequest): Promise<SaveStarredViewResult>
  deleteStarredView(request: DeleteStarredViewRequest): Promise<boolean>
}

export function toPlainWorkspaceIndexScanRequest(
  request: WorkspaceIndexScanRequest = {}
): WorkspaceIndexScanRequest {
  const plain: WorkspaceIndexScanRequest = {}
  if (typeof request.workspaceRoot === 'string' && request.workspaceRoot.trim()) {
    plain.workspaceRoot = request.workspaceRoot
  } else if (request.workspaceRoot === null) {
    plain.workspaceRoot = null
  }
  if (typeof request.maxFiles === 'number' && Number.isFinite(request.maxFiles)) {
    plain.maxFiles = Math.max(1, Math.trunc(request.maxFiles))
  }
  if (typeof request.batchSize === 'number' && Number.isFinite(request.batchSize)) {
    plain.batchSize = Math.max(1, Math.trunc(request.batchSize))
  }
  return plain
}

export function toPlainWorkspaceFrontmatterUpdateRequest(
  request: WorkspaceFrontmatterUpdateRequest
): WorkspaceFrontmatterUpdateRequest {
  const plain: WorkspaceFrontmatterUpdateRequest = {
    relativePath: String(request?.relativePath ?? ''),
    key: String(request?.key ?? ''),
    value: String(request?.value ?? '')
  }
  if (typeof request?.workspaceRoot === 'string' && request.workspaceRoot.trim()) {
    plain.workspaceRoot = request.workspaceRoot
  } else if (request?.workspaceRoot === null) {
    plain.workspaceRoot = null
  }
  if (typeof request?.createIfMissing === 'boolean') {
    plain.createIfMissing = request.createIfMissing
  }
  if (typeof request?.readOnly === 'boolean') {
    plain.readOnly = request.readOnly
  }
  return plain
}

export function toPlainSaveStarredViewRequest(
  request: SaveStarredViewRequest
): SaveStarredViewRequest {
  const view = request?.view ?? { name: '', query: '' }
  return {
    ...(request?.workspaceRoot ? { workspaceRoot: String(request.workspaceRoot) } : {}),
    view: {
      ...(typeof view.id === 'string' && view.id.trim() ? { id: view.id.trim() } : {}),
      name: String(view.name ?? ''),
      query: String(view.query ?? ''),
      ...(typeof view.sortField === 'string' ? { sortField: view.sortField } : {}),
      ...(view.sortOrder === 'asc' || view.sortOrder === 'desc' ? { sortOrder: view.sortOrder } : {}),
      ...(typeof view.kanbanGroupField === 'string'
        ? { kanbanGroupField: view.kanbanGroupField }
        : {})
    }
  }
}

export function toPlainDeleteStarredViewRequest(
  request: DeleteStarredViewRequest
): DeleteStarredViewRequest {
  return {
    ...(request?.workspaceRoot ? { workspaceRoot: String(request.workspaceRoot) } : {}),
    viewId: String(request?.viewId ?? '')
  }
}
