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

export interface BatchRefactorPreviewEntry {
  filePath: string
  changed: boolean
  changeCount: number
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
}

export interface BatchRefactorExecuteResult {
  ok: boolean
  snapshotId: string | null
  modifiedFiles: string[]
  skippedEncryption: string[]
  skippedReadOnly: string[]
  skippedSymlinks: string[]
  previews: BatchRefactorPreviewEntry[]
  errorCode?: 'INVALID_WORKSPACE' | 'SNAPSHOT_FAILED' | 'IO_ERROR'
  message?: string
}

export interface BatchRefactorRollbackResult {
  ok: boolean
  snapshotId: string
  restoredFiles: string[]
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
