export type JsonCanvasSide = 'top' | 'right' | 'bottom' | 'left'
export type JsonCanvasEnd = 'none' | 'arrow'
export type JsonCanvasNodeType = 'text' | 'file' | 'link' | 'group'

export interface JsonCanvasNodeBase {
  id: string
  type: JsonCanvasNodeType
  x: number
  y: number
  width: number
  height: number
  color?: string
}

export interface JsonCanvasTextNode extends JsonCanvasNodeBase {
  type: 'text'
  text: string
}

export interface JsonCanvasFileNode extends JsonCanvasNodeBase {
  type: 'file'
  file: string
  subpath?: string
}

export interface JsonCanvasLinkNode extends JsonCanvasNodeBase {
  type: 'link'
  url: string
}

export interface JsonCanvasGroupNode extends JsonCanvasNodeBase {
  type: 'group'
  label?: string
  background?: string
  backgroundStyle?: 'cover' | 'ratio' | 'repeat'
}

export type JsonCanvasNode =
  | JsonCanvasTextNode
  | JsonCanvasFileNode
  | JsonCanvasLinkNode
  | JsonCanvasGroupNode

export interface JsonCanvasEdge {
  id: string
  fromNode: string
  toNode: string
  fromSide?: JsonCanvasSide
  toSide?: JsonCanvasSide
  fromEnd?: JsonCanvasEnd
  toEnd?: JsonCanvasEnd
  color?: string
  label?: string
}

export interface JsonCanvasDocument {
  nodes: JsonCanvasNode[]
  edges: JsonCanvasEdge[]
}

export interface JsonCanvasParseResult {
  ok: boolean
  document: JsonCanvasDocument | null
  errorCode?: 'INVALID_JSON' | 'PROTOTYPE_POLLUTION' | 'PATH_ESCAPE' | 'INVALID_SCHEMA' | 'SIZE_LIMIT'
  message?: string
}

export interface GanttTaskInput {
  id: string
  title: string
  start?: string | null
  due?: string | null
  end?: string | null
  status?: string | null
  dependsOn?: string[]
  filePath?: string | null
}

export interface GanttTaskBar {
  id: string
  title: string
  startIso: string
  endIso: string
  status: string
  startOffsetDays: number
  durationDays: number
  overdue: boolean
  dependsOn: string[]
  conflictReasons: Array<'inverted-dates' | 'dependency-overlap' | 'missing-dependency'>
}

export interface GanttConflict {
  taskId: string
  relatedTaskId?: string
  reason: 'inverted-dates' | 'dependency-overlap' | 'missing-dependency'
  message: string
}

export interface GanttTimelineModel {
  minStartIso: string
  maxEndIso: string
  totalDays: number
  bars: GanttTaskBar[]
  conflicts: GanttConflict[]
}

export interface GanttRenderOptions {
  width?: number
  rowHeight?: number
  labelWidth?: number
  padding?: number
}

export type BatchRefactorRule =
  | {
    kind: 'wikilink-to-markdown'
  }
  | {
    kind: 'frontmatter-rename-key'
    fromKey: string
    toKey: string
  }
  | {
    kind: 'replace-link-prefix'
    fromPrefix: string
    toPrefix: string
  }
  | {
    kind: 'notion-strip-hex-id'
  }
  | {
    kind: 'fix-double-encoded-links'
  }
  | {
    kind: 'repair-broken-image-links'
  }

export interface BatchRefactorRenameEntry {
  fromPath: string
  toPath: string
  kind: 'file' | 'directory'
}

export interface BatchRefactorBrokenImageLink {
  filePath: string
  destination: string
}

export interface BatchRefactorPreviewEntry {
  filePath: string
  changed: boolean
  changeCount: number
  renameTo?: string
  diagnostics?: string[]
}

export interface BatchRefactorSnapshotManifest {
  snapshotId: string
  workspaceRoot: string
  createdAt: number
  files: Array<{
    filePath: string
    backupRelPath: string
    mode: number
  }>
  renames?: BatchRefactorRenameEntry[]
}

export interface BatchRefactorExecuteResult {
  ok: boolean
  snapshotId: string | null
  modifiedFiles: string[]
  renamedPaths?: BatchRefactorRenameEntry[]
  brokenImageLinks?: BatchRefactorBrokenImageLink[]
  skippedEncryption: string[]
  skippedReadOnly: string[]
  skippedSymlinks: string[]
  previews: BatchRefactorPreviewEntry[]
  truncated?: boolean
  errorCode?: 'INVALID_WORKSPACE' | 'SNAPSHOT_FAILED' | 'IO_ERROR'
  message?: string
}

export interface BatchRefactorRollbackResult {
  ok: boolean
  snapshotId: string
  restoredFiles: string[]
  restoredRenames?: BatchRefactorRenameEntry[]
  errorCode?: 'INVALID_WORKSPACE' | 'SNAPSHOT_NOT_FOUND' | 'OUTSIDE_WORKSPACE' | 'IO_ERROR'
  message?: string
}

export type WorkspaceViewMode = 'tree' | 'table' | 'kanban' | 'timeline' | 'gantt' | 'canvas'

export interface WorkspaceMemorySnapshotInput {
  title?: string
  pinned?: boolean
  openTabs?: string[]
  activeTabPath?: string | null
  filterQuery?: string
  viewMode?: WorkspaceViewMode
  cursorLine?: number | null
  sidebarCollapsed?: boolean
}

export interface WorkspaceSwitchRecordSummary {
  realPath: string
  title: string
  pinned: boolean
  openTabs: string[]
  activeTabPath: string | null
  filterQuery: string
  viewMode: WorkspaceViewMode
  cursorLine: number | null
  sidebarCollapsed: boolean
  updatedAt: number
}

export const WORKSPACE_EXT_CHANNELS = {
  batchUpdateFrontmatter: 'mt::workspace-ext::batch-update-frontmatter',
  exportMocPage: 'mt::workspace-ext::export-moc-page',
  createTodayNote: 'mt::workspace-ext::create-today-note',
  exportPortableBundle: 'mt::workspace-ext::export-portable-bundle',
  listCanvasFiles: 'mt::workspace-ext::list-canvas-files',
  readCanvasFile: 'mt::workspace-ext::read-canvas-file',
  writeCanvasFile: 'mt::workspace-ext::write-canvas-file',
  previewBatchRefactor: 'mt::workspace-ext::preview-batch-refactor',
  executeBatchRefactor: 'mt::workspace-ext::execute-batch-refactor',
  rollbackBatchRefactor: 'mt::workspace-ext::rollback-batch-refactor',
  listRecentWorkspaces: 'mt::workspace-ext::list-recent-workspaces',
  recordWorkspaceMemory: 'mt::workspace-ext::record-workspace-memory',
  loadWorkspaceMemory: 'mt::workspace-ext::load-workspace-memory',
  removeWorkspaceMemory: 'mt::workspace-ext::remove-workspace-memory'
} as const

export interface WorkspaceBatchFrontmatterUpdateRequest {
  relativePaths: string[]
  mode: 'set-field' | 'add-tag' | 'remove-tag'
  key?: string
  value?: string
  tag?: string
  readOnly?: boolean
}

export interface WorkspaceBatchFrontmatterUpdateResult {
  ok: boolean
  modifiedFiles: string[]
  skippedEncryption: string[]
  skippedReadOnly: string[]
  failedFiles: Array<{ relativePath: string; reason: string }>
  message?: string
}

export interface ExportMocPageRequest {
  relativePaths: string[]
  fileName?: string
  title?: string
  filterQuery?: string
  readOnly?: boolean
}

export interface ExportMocPageResult {
  ok: boolean
  relativePath?: string
  filePath?: string
  linkCount: number
  errorCode?: 'INVALID_WORKSPACE' | 'READ_ONLY' | 'PATH_ESCAPE' | 'ENCRYPTED_BLOCKED' | 'IO_ERROR'
  message?: string
}

export interface CreateTodayNoteRequest {
  dateIso?: string
  readOnly?: boolean
}

export interface CreateTodayNoteResult {
  ok: boolean
  relativePath?: string
  filePath?: string
  created: boolean
  errorCode?: 'INVALID_WORKSPACE' | 'READ_ONLY' | 'IO_ERROR'
  message?: string
}

export type PortableBundleFormat = 'zip' | 'directory'

export interface ExportPortableBundleRequest {
  relativePaths: string[]
  format: PortableBundleFormat
  bundleName?: string
}

export interface ExportPortableBundleResult {
  ok: boolean
  canceled?: boolean
  outputPath?: string
  format: PortableBundleFormat
  docCount: number
  assetCount: number
  skippedRemoteCount: number
  skippedEncryptedCount: number
  missingLinks: string[]
  errorCode?: 'INVALID_WORKSPACE' | 'PATH_ESCAPE' | 'LIMIT_EXCEEDED' | 'IO_ERROR'
  message?: string
}

export interface ReadCanvasFileRequest {
  relativePath: string
}

export interface ReadCanvasFileResult {
  ok: boolean
  relativePath: string
  document: JsonCanvasDocument | null
  readOnly?: boolean
  errorCode?: 'INVALID_WORKSPACE' | 'PATH_ESCAPE' | 'FILE_NOT_FOUND' | 'PARSE_ERROR' | 'IO_ERROR'
  message?: string
}

export interface WriteCanvasFileRequest {
  relativePath: string
  document: JsonCanvasDocument
  readOnly?: boolean
}

export interface WriteCanvasFileResult {
  ok: boolean
  relativePath: string
  errorCode?: 'INVALID_WORKSPACE' | 'PATH_ESCAPE' | 'READ_ONLY' | 'INVALID_SCHEMA' | 'IO_ERROR'
  message?: string
}

export interface BatchRefactorRequest {
  rules: BatchRefactorRule[]
  readOnlyPaths?: string[]
}

export interface BatchRefactorRollbackRequest {
  snapshotId: string
}

export interface WorkspaceMemoryRecordRequest {
  workspaceRoot?: string | null
  snapshot: WorkspaceMemorySnapshotInput
}

export interface WorkspaceExtAPI {
  batchUpdateFrontmatter(
    request: WorkspaceBatchFrontmatterUpdateRequest
  ): Promise<WorkspaceBatchFrontmatterUpdateResult>
  exportMocPage(request: ExportMocPageRequest): Promise<ExportMocPageResult>
  createTodayNote(request?: CreateTodayNoteRequest): Promise<CreateTodayNoteResult>
  exportPortableBundle(
    request: ExportPortableBundleRequest
  ): Promise<ExportPortableBundleResult>
  listCanvasFiles(): Promise<string[]>
  readCanvasFile(request: ReadCanvasFileRequest): Promise<ReadCanvasFileResult>
  writeCanvasFile(request: WriteCanvasFileRequest): Promise<WriteCanvasFileResult>
  previewBatchRefactor(request: BatchRefactorRequest): Promise<BatchRefactorExecuteResult>
  executeBatchRefactor(request: BatchRefactorRequest): Promise<BatchRefactorExecuteResult>
  rollbackBatchRefactor(
    request: BatchRefactorRollbackRequest
  ): Promise<BatchRefactorRollbackResult>
  listRecentWorkspaces(): Promise<WorkspaceSwitchRecordSummary[]>
  recordWorkspaceMemory(
    request: WorkspaceMemoryRecordRequest
  ): Promise<WorkspaceSwitchRecordSummary | null>
  loadWorkspaceMemory(workspaceRoot?: string | null): Promise<WorkspaceSwitchRecordSummary | null>
  removeWorkspaceMemory(workspaceRoot?: string | null): Promise<boolean>
}

export function toPlainBatchFrontmatterUpdateRequest(
  request: WorkspaceBatchFrontmatterUpdateRequest
): WorkspaceBatchFrontmatterUpdateRequest {
  return {
    relativePaths: Array.isArray(request?.relativePaths)
      ? request.relativePaths.map((p) => String(p))
      : [],
    mode:
      request?.mode === 'add-tag' || request?.mode === 'remove-tag'
        ? request.mode
        : 'set-field',
    ...(typeof request?.key === 'string' ? { key: request.key } : {}),
    ...(typeof request?.value === 'string' ? { value: request.value } : {}),
    ...(typeof request?.tag === 'string' ? { tag: request.tag } : {}),
    ...(typeof request?.readOnly === 'boolean' ? { readOnly: request.readOnly } : {})
  }
}

export function toPlainExportMocPageRequest(
  request: ExportMocPageRequest
): ExportMocPageRequest {
  return {
    relativePaths: Array.isArray(request?.relativePaths)
      ? request.relativePaths.map((p) => String(p))
      : [],
    ...(typeof request?.fileName === 'string' ? { fileName: request.fileName } : {}),
    ...(typeof request?.title === 'string' ? { title: request.title } : {}),
    ...(typeof request?.filterQuery === 'string' ? { filterQuery: request.filterQuery } : {}),
    ...(typeof request?.readOnly === 'boolean' ? { readOnly: request.readOnly } : {})
  }
}

export function toPlainCreateTodayNoteRequest(
  request: CreateTodayNoteRequest = {}
): CreateTodayNoteRequest {
  return {
    ...(typeof request?.dateIso === 'string' ? { dateIso: request.dateIso } : {}),
    ...(typeof request?.readOnly === 'boolean' ? { readOnly: request.readOnly } : {})
  }
}

export function toPlainExportPortableBundleRequest(
  request: ExportPortableBundleRequest
): ExportPortableBundleRequest {
  return {
    relativePaths: Array.isArray(request?.relativePaths)
      ? request.relativePaths.map((p) => String(p))
      : [],
    format: request?.format === 'directory' ? 'directory' : 'zip',
    ...(typeof request?.bundleName === 'string' ? { bundleName: request.bundleName } : {})
  }
}

export function toPlainWriteCanvasFileRequest(
  request: WriteCanvasFileRequest
): WriteCanvasFileRequest {
  const nodes: JsonCanvasNode[] = Array.isArray(request?.document?.nodes)
    ? request.document.nodes.map((node) => {
      const base = {
        id: String(node.id),
        x: Number(node.x) || 0,
        y: Number(node.y) || 0,
        width: Math.max(0, Number(node.width) || 0),
        height: Math.max(0, Number(node.height) || 0),
        ...(typeof node.color === 'string' ? { color: node.color } : {})
      }
      if (node.type === 'file') {
        return {
          ...base,
          type: 'file',
          file: String(node.file),
          ...(typeof node.subpath === 'string' ? { subpath: node.subpath } : {})
        }
      }
      if (node.type === 'link') {
        return {
          ...base,
          type: 'link',
          url: String(node.url)
        }
      }
      if (node.type === 'group') {
        return {
          ...base,
          type: 'group',
          ...(typeof node.label === 'string' ? { label: node.label } : {}),
          ...(typeof node.background === 'string' ? { background: node.background } : {}),
          ...(node.backgroundStyle === 'cover' ||
            node.backgroundStyle === 'ratio' ||
            node.backgroundStyle === 'repeat'
            ? { backgroundStyle: node.backgroundStyle }
            : {})
        }
      }
      return {
        ...base,
        type: 'text',
        text: String((node as JsonCanvasTextNode).text ?? '')
      }
    })
    : []

  const edges: JsonCanvasEdge[] = Array.isArray(request?.document?.edges)
    ? request.document.edges.map((edge) => ({
      id: String(edge.id),
      fromNode: String(edge.fromNode),
      toNode: String(edge.toNode),
      ...(edge.fromSide ? { fromSide: edge.fromSide } : {}),
      ...(edge.toSide ? { toSide: edge.toSide } : {}),
      ...(edge.fromEnd ? { fromEnd: edge.fromEnd } : {}),
      ...(edge.toEnd ? { toEnd: edge.toEnd } : {}),
      ...(typeof edge.color === 'string' ? { color: edge.color } : {}),
      ...(typeof edge.label === 'string' ? { label: edge.label } : {})
    }))
    : []

  return {
    relativePath: String(request?.relativePath ?? ''),
    document: { nodes, edges },
    ...(typeof request?.readOnly === 'boolean' ? { readOnly: request.readOnly } : {})
  }
}

export function toPlainBatchRefactorRequest(
  request: BatchRefactorRequest
): BatchRefactorRequest {
  const rules: BatchRefactorRule[] = Array.isArray(request?.rules)
    ? request.rules.map((r) => {
      if (r.kind === 'frontmatter-rename-key') {
        return {
          kind: 'frontmatter-rename-key',
          fromKey: String(r.fromKey ?? ''),
          toKey: String(r.toKey ?? '')
        }
      }
      if (r.kind === 'replace-link-prefix') {
        return {
          kind: 'replace-link-prefix',
          fromPrefix: String(r.fromPrefix ?? ''),
          toPrefix: String(r.toPrefix ?? '')
        }
      }
      if (r.kind === 'notion-strip-hex-id') {
        return { kind: 'notion-strip-hex-id' }
      }
      if (r.kind === 'fix-double-encoded-links') {
        return { kind: 'fix-double-encoded-links' }
      }
      if (r.kind === 'repair-broken-image-links') {
        return { kind: 'repair-broken-image-links' }
      }
      return { kind: 'wikilink-to-markdown' }
    })
    : []

  return {
    rules,
    ...(Array.isArray(request?.readOnlyPaths)
      ? { readOnlyPaths: request.readOnlyPaths.map((p) => String(p)) }
      : {})
  }
}

export function toPlainWorkspaceMemoryRecordRequest(
  request: WorkspaceMemoryRecordRequest
): WorkspaceMemoryRecordRequest {
  const snap = request?.snapshot ?? {}
  return {
    ...(typeof request?.workspaceRoot === 'string'
      ? { workspaceRoot: request.workspaceRoot }
      : request?.workspaceRoot === null
        ? { workspaceRoot: null }
        : {}),
    snapshot: {
      ...(typeof snap.title === 'string' ? { title: snap.title } : {}),
      ...(typeof snap.pinned === 'boolean' ? { pinned: snap.pinned } : {}),
      ...(Array.isArray(snap.openTabs)
        ? { openTabs: snap.openTabs.map((t) => String(t)) }
        : {}),
      ...(typeof snap.activeTabPath === 'string'
        ? { activeTabPath: snap.activeTabPath }
        : snap.activeTabPath === null
          ? { activeTabPath: null }
          : {}),
      ...(typeof snap.filterQuery === 'string' ? { filterQuery: snap.filterQuery } : {}),
      ...(snap.viewMode ? { viewMode: snap.viewMode } : {}),
      ...(typeof snap.cursorLine === 'number' || snap.cursorLine === null
        ? { cursorLine: snap.cursorLine }
        : {}),
      ...(typeof snap.sidebarCollapsed === 'boolean'
        ? { sidebarCollapsed: snap.sidebarCollapsed }
        : {})
    }
  }
}
