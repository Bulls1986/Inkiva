import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  StarredDynamicView,
  WorkspaceIndexEntry,
  WorkspaceKanbanColumn,
  WorkspaceRelationContext,
  WorkspaceTableRow
} from '@shared/types/workspaceIndex'
import type {
  BatchRefactorExecuteResult,
  BatchRefactorRule,
  CreateTodayNoteResult,
  ExportMocPageResult,
  ExportPortableBundleResult,
  GanttTaskInput,
  GanttTimelineModel,
  JsonCanvasDocument,
  PortableBundleFormat,
  WorkspaceBatchFrontmatterUpdateResult,
  WorkspaceSwitchRecordSummary,
  WorkspaceViewMode
} from '@shared/types/workspaceExt'
import {
  buildWorkspaceKanbanColumns,
  buildWorkspaceRelationIndex,
  buildWorkspaceTableRows,
  extractWorkspaceRelationsFromIndex,
  filterWorkspaceIndexEntries
} from '@shared/workspaceIndex/queryAndViews'
import { buildGanttTimeline } from '@shared/workspaceExt/ganttTimeline'
import { useEditorStore } from './editor'
import { useLayoutStore } from './layout'

export interface TimelineDateGroup {
  dateIso: string
  entries: WorkspaceIndexEntry[]
}

const DEFAULT_KANBAN_PRESETS = ['draft', 'review', 'in-progress', 'done'] as const
const MEMORY_DEBOUNCE_MS = 450

function joinWorkspaceAbsolutePath(root: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (window.path?.join) {
    return window.path.join(root, ...cleanRel.split('/'))
  }
  const cleanRoot = root.replace(/[\\/]+$/, '')
  return `${cleanRoot}/${cleanRel}`
}

function normalizeForCompare(targetPath: string): string {
  const norm = targetPath.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-z]:\//i.test(norm) || /^[a-z]:$/i.test(norm) ? norm.toLowerCase() : norm
}

function isPathInsideWorkspace(root: string | null, absPath: string | null | undefined): boolean {
  if (!root || !absPath) return false
  const normRoot = normalizeForCompare(root)
  const normPath = normalizeForCompare(absPath)
  return normPath.startsWith(`${normRoot}/`)
}

function remapPathByRenames(
  pathname: string,
  renames: ReadonlyArray<{ fromPath: string; toPath: string }>
): string | null {
  let current = pathname
  let changed = false
  for (const r of renames) {
    const normCurrent = current.replace(/\\/g, '/')
    const cmpCurrent = normalizeForCompare(current)
    const normFrom = r.fromPath.replace(/\\/g, '/').replace(/\/+$/, '')
    const cmpFrom = normalizeForCompare(r.fromPath)
    if (cmpCurrent === cmpFrom) {
      current = r.toPath
      changed = true
    } else if (cmpCurrent.startsWith(`${cmpFrom}/`)) {
      const relSuffix = normCurrent.slice(normFrom.length)
      const cleanTo = r.toPath.replace(/\\/g, '/').replace(/\/+$/, '')
      current = `${cleanTo}${relSuffix}`
      changed = true
    }
  }
  if (!changed || current.replace(/\\/g, '/') === pathname.replace(/\\/g, '/')) {
    return null
  }
  return current
}

function toRelativeWorkspacePath(root: string | null, absPath: string | null | undefined): string | null {
  if (!root || !absPath) return null
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const normPath = absPath.replace(/\\/g, '/')
  if (normPath === normRoot) return null
  const prefix = `${normRoot}/`
  if (normPath.startsWith(prefix)) {
    return normPath.slice(prefix.length)
  }
  const lowerRoot = prefix.toLowerCase()
  if (normPath.toLowerCase().startsWith(lowerRoot)) {
    return normPath.slice(prefix.length)
  }
  return null
}

function formatDateIso(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return new Date().toISOString().slice(0, 10)
  return new Date(ms).toISOString().slice(0, 10)
}

function parseGanttTaskFromEntry(entry: WorkspaceIndexEntry): GanttTaskInput | null {
  const fm = entry.frontmatter ?? {}
  const start = fm.start ?? fm.date ?? null
  const due = fm.due ?? fm.end ?? null
  if (!start && !due) return null
  const rawDeps = fm.dependsOn ?? ''
  let dependsOn: string[] = []
  if (rawDeps.startsWith('[') && rawDeps.endsWith(']')) {
    dependsOn = rawDeps
      .slice(1, -1)
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
  } else if (rawDeps) {
    dependsOn = rawDeps
      .split(',')
      .map((s) => s.trim().replace(/^['"]|["']$/g, ''))
      .filter(Boolean)
  }
  return {
    id: entry.relativePath,
    title: entry.title,
    start,
    due,
    status: fm.status ?? (entry.todoTotal > 0 && entry.todoOpen === 0 ? 'done' : 'todo'),
    dependsOn,
    filePath: entry.relativePath
  }
}

export const useViewMorphStore = defineStore('viewMorph', () => {
  const workspaceRoot = ref<string | null>(null)
  const entries = ref<WorkspaceIndexEntry[]>([])
  const totalFiles = ref(0)
  const skippedEncryptedCount = ref(0)
  const truncated = ref(false)
  const scanning = ref(false)
  const scanError = ref<string | null>(null)

  const filterQuery = ref('')
  const viewMode = ref<WorkspaceViewMode>('tree')
  const sortField = ref('mtimeMs')
  const sortOrder = ref<'asc' | 'desc'>('desc')
  const kanbanGroupField = ref('status')

  const starredViews = ref<StarredDynamicView[]>([])
  const activeStarredViewId = ref<string | null>(null)
  const selectedRelativePaths = ref<string[]>([])

  const canvasFiles = ref<string[]>([])
  const activeCanvasPath = ref<string | null>(null)
  const activeCanvasDoc = ref<JsonCanvasDocument>({ nodes: [], edges: [] })
  const activeCanvasReadOnly = ref(false)

  const recentWorkspaces = ref<WorkspaceSwitchRecordSummary[]>([])
  const batchRefactorOpen = ref(false)
  const batchRefactorPreset = ref<'custom' | 'notion'>('custom')
  const lastBatchRefactorSnapshotId = ref<string | null>(null)
  const lastBatchRefactorModifiedCount = ref(0)
  const portableBundleOpen = ref(false)
  const workspaceSwitcherOpen = ref(false)
  const relationVeinExpanded = ref(false)

  let scanSerial = 0
  let memorySaveTimer: ReturnType<typeof setTimeout> | null = null

  const isMainCanvasMode = computed(
    () =>
      viewMode.value === 'table' ||
      viewMode.value === 'kanban' ||
      viewMode.value === 'gantt' ||
      viewMode.value === 'canvas'
  )

  const filteredEntries = computed<WorkspaceIndexEntry[]>(() => {
    const q = filterQuery.value.trim()
    if (!q) return entries.value
    return filterWorkspaceIndexEntries(entries.value, q)
  })

  const tableRows = computed<WorkspaceTableRow[]>(() =>
    buildWorkspaceTableRows(filteredEntries.value, {
      sortField: sortField.value,
      sortOrder: sortOrder.value
    })
  )

  const kanbanColumns = computed<WorkspaceKanbanColumn[]>(() =>
    buildWorkspaceKanbanColumns(
      filteredEntries.value,
      kanbanGroupField.value,
      kanbanGroupField.value === 'status' ? DEFAULT_KANBAN_PRESETS : []
    )
  )

  const timelineGroups = computed<TimelineDateGroup[]>(() => {
    const byDate = new Map<string, WorkspaceIndexEntry[]>()
    for (const entry of filteredEntries.value) {
      const fmDate = entry.frontmatter?.date?.trim()
      const dateIso = fmDate && /^\d{4}-\d{2}-\d{2}$/.test(fmDate)
        ? fmDate
        : formatDateIso(entry.mtimeMs)
      const list = byDate.get(dateIso)
      if (list) list.push(entry)
      else byDate.set(dateIso, [entry])
    }
    return Array.from(byDate.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([dateIso, items]) => ({
        dateIso,
        entries: [...items].sort((x, y) => y.mtimeMs - x.mtimeMs)
      }))
  })

  const ganttModel = computed<GanttTimelineModel>(() => {
    const tasks: GanttTaskInput[] = []
    for (const entry of filteredEntries.value) {
      const task = parseGanttTaskFromEntry(entry)
      if (task) tasks.push(task)
    }
    return buildGanttTimeline(tasks)
  })

  const activeRelativePath = computed<string | null>(() => {
    const editorStore = useEditorStore()
    return toRelativeWorkspacePath(workspaceRoot.value, editorStore.currentFile?.pathname)
  })

  const isCurrentFileReadOnly = computed<boolean>(() => {
    const editorStore = useEditorStore()
    return Boolean(editorStore.currentFile?.isReadOnly)
  })

  const isEntryReadOnly = (relativePath: string): boolean => {
    if (!workspaceRoot.value) return true
    const editorStore = useEditorStore()
    const abs = joinWorkspaceAbsolutePath(workspaceRoot.value, relativePath)
    const tab = editorStore.tabs.find((t) => t.pathname && window.fileUtils?.isSamePathSync?.(t.pathname, abs))
    return Boolean(tab?.isReadOnly)
  }

  const relationIndex = computed(() => buildWorkspaceRelationIndex(entries.value))

  const relationContext = computed<WorkspaceRelationContext | null>(() => {
    if (!activeRelativePath.value || entries.value.length === 0) return null
    return extractWorkspaceRelationsFromIndex(relationIndex.value, activeRelativePath.value)
  })

  const currentQueryIsStarred = computed<boolean>(() => {
    const q = filterQuery.value.trim()
    if (!q) return false
    return starredViews.value.some((v) => v.query.trim() === q)
  })

  const clearMemoryTimer = () => {
    if (memorySaveTimer !== null) {
      clearTimeout(memorySaveTimer)
      memorySaveTimer = null
    }
  }

  const persistWorkspaceMemoryNow = async(): Promise<void> => {
    clearMemoryTimer()
    const root = workspaceRoot.value
    if (!root || !window.workspaceExt?.recordWorkspaceMemory) return
    const editorStore = useEditorStore()
    const layoutStore = useLayoutStore()
    const openTabs = editorStore.tabs
      .map((t) => toRelativeWorkspacePath(root, t.pathname))
      .filter((p): p is string => Boolean(p))
    await window.workspaceExt
      .recordWorkspaceMemory({
        workspaceRoot: root,
        snapshot: {
          title: window.path?.basename?.(root) || root,
          openTabs,
          activeTabPath: activeRelativePath.value,
          filterQuery: filterQuery.value,
          viewMode: viewMode.value,
          sidebarCollapsed: !layoutStore.showSideBar
        }
      })
      .catch(() => undefined)
  }

  const schedulePersistMemory = () => {
    if (!workspaceRoot.value) return
    clearMemoryTimer()
    memorySaveTimer = setTimeout(() => {
      memorySaveTimer = null
      void persistWorkspaceMemoryNow()
    }, MEMORY_DEBOUNCE_MS)
  }

  const refreshIndex = async(): Promise<void> => {
    const root = workspaceRoot.value
    if (!root || !window.workspaceIndex?.scanWorkspace) {
      entries.value = []
      totalFiles.value = 0
      skippedEncryptedCount.value = 0
      truncated.value = false
      return
    }
    scanSerial += 1
    const serial = scanSerial
    scanning.value = true
    scanError.value = null
    try {
      const snap = await window.workspaceIndex.scanWorkspace({ workspaceRoot: root })
      if (serial !== scanSerial) return
      entries.value = snap.entries ?? []
      totalFiles.value = snap.totalFiles ?? entries.value.length
      skippedEncryptedCount.value = snap.skippedEncryptedCount ?? 0
      truncated.value = Boolean(snap.truncated)
    } catch (err) {
      if (serial === scanSerial) {
        scanError.value = err instanceof Error ? err.message : 'Scan failed'
      }
    } finally {
      if (serial === scanSerial) {
        scanning.value = false
      }
    }
  }

  const loadStarredViews = async(): Promise<void> => {
    if (!workspaceRoot.value || !window.workspaceIndex?.listStarredViews) {
      starredViews.value = []
      return
    }
    try {
      starredViews.value = await window.workspaceIndex.listStarredViews(workspaceRoot.value)
    } catch {
      starredViews.value = []
    }
  }

  const refreshCanvasList = async(): Promise<void> => {
    if (!workspaceRoot.value || !window.workspaceExt?.listCanvasFiles) {
      canvasFiles.value = []
      return
    }
    try {
      canvasFiles.value = await window.workspaceExt.listCanvasFiles()
      if (!activeCanvasPath.value && canvasFiles.value.length > 0) {
        await openCanvasFile(canvasFiles.value[0])
      }
    } catch {
      canvasFiles.value = []
    }
  }

  const hydrateForWorkspace = async(nextRoot: string | null): Promise<void> => {
    clearMemoryTimer()
    scanSerial += 1
    const changedRoot = !nextRoot || workspaceRoot.value !== nextRoot
    workspaceRoot.value = nextRoot
    selectedRelativePaths.value = []
    activeStarredViewId.value = null
    activeCanvasPath.value = null
    activeCanvasDoc.value = { nodes: [], edges: [] }
    if (changedRoot) {
      lastBatchRefactorSnapshotId.value = null
      lastBatchRefactorModifiedCount.value = 0
    }

    if (!nextRoot) {
      entries.value = []
      totalFiles.value = 0
      skippedEncryptedCount.value = 0
      truncated.value = false
      starredViews.value = []
      canvasFiles.value = []
      filterQuery.value = ''
      viewMode.value = 'tree'
      return
    }

    const memory = await window.workspaceExt?.loadWorkspaceMemory?.(nextRoot).catch(() => null)
    if (workspaceRoot.value !== nextRoot) return
    if (memory) {
      filterQuery.value = memory.filterQuery ?? ''
      viewMode.value = memory.viewMode ?? 'tree'
    } else {
      filterQuery.value = ''
      viewMode.value = 'tree'
    }

    await Promise.all([refreshIndex(), loadStarredViews()])
    if (viewMode.value === 'canvas') {
      await refreshCanvasList()
    }
    schedulePersistMemory()
  }

  const setFilterQuery = (nextQuery: string): void => {
    filterQuery.value = nextQuery
    activeStarredViewId.value = null
    schedulePersistMemory()
  }

  const setViewMode = (mode: WorkspaceViewMode): void => {
    viewMode.value = mode
    if (mode === 'canvas') {
      void refreshCanvasList()
    }
    if (mode !== 'tree' && entries.value.length === 0 && workspaceRoot.value && !scanning.value) {
      void refreshIndex()
    }
    schedulePersistMemory()
  }

  const returnToEditor = (): void => {
    setViewMode('tree')
  }

  const toggleSort = (field: string): void => {
    if (sortField.value === field) {
      sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortField.value = field
      sortOrder.value = field === 'mtimeMs' ? 'desc' : 'asc'
    }
  }

  const togglePinCurrentFilter = async(): Promise<void> => {
    const root = workspaceRoot.value
    const q = filterQuery.value.trim()
    if (!root || !q || !window.workspaceIndex) return

    const existing = starredViews.value.find((v) => v.query.trim() === q)
    if (existing) {
      await window.workspaceIndex.deleteStarredView({ workspaceRoot: root, viewId: existing.id })
      starredViews.value = starredViews.value.filter((v) => v.id !== existing.id)
      if (activeStarredViewId.value === existing.id) activeStarredViewId.value = null
      return
    }

    const res = await window.workspaceIndex.saveStarredView({
      workspaceRoot: root,
      view: {
        name: q,
        query: q,
        sortField: sortField.value,
        sortOrder: sortOrder.value,
        kanbanGroupField: kanbanGroupField.value
      }
    })
    starredViews.value = res.views ?? []
    const added = starredViews.value.find((v) => v.query.trim() === q)
    activeStarredViewId.value = added?.id ?? null
  }

  const applyStarredView = (view: StarredDynamicView): void => {
    filterQuery.value = view.query
    activeStarredViewId.value = view.id
    if (view.sortField) sortField.value = view.sortField
    if (view.sortOrder) sortOrder.value = view.sortOrder
    if (view.kanbanGroupField) kanbanGroupField.value = view.kanbanGroupField
    schedulePersistMemory()
  }

  const removeStarredView = async(viewId: string): Promise<void> => {
    if (!workspaceRoot.value || !window.workspaceIndex?.deleteStarredView) return
    const ok = await window.workspaceIndex.deleteStarredView({
      workspaceRoot: workspaceRoot.value,
      viewId
    })
    if (ok) {
      starredViews.value = starredViews.value.filter((v) => v.id !== viewId)
      if (activeStarredViewId.value === viewId) activeStarredViewId.value = null
    }
  }

  const toggleSelectRow = (relativePath: string): void => {
    if (selectedRelativePaths.value.includes(relativePath)) {
      selectedRelativePaths.value = selectedRelativePaths.value.filter((p) => p !== relativePath)
    } else {
      selectedRelativePaths.value = [...selectedRelativePaths.value, relativePath]
    }
  }

  const toggleSelectAllRows = (): void => {
    const visible = tableRows.value.map((r) => r.relativePath)
    if (visible.length === 0) {
      selectedRelativePaths.value = []
      return
    }
    const allSelected = visible.every((p) => selectedRelativePaths.value.includes(p))
    selectedRelativePaths.value = allSelected ? [] : visible
  }

  const clearSelection = (): void => {
    selectedRelativePaths.value = []
  }

  const updateDocumentFrontmatter = async(
    relativePath: string,
    key: string,
    value: string
  ): Promise<{ ok: boolean; reason?: string }> => {
    if (!workspaceRoot.value || !window.workspaceIndex?.updateFrontmatter) {
      return { ok: false, reason: 'unavailable' }
    }
    const readOnly = isEntryReadOnly(relativePath)
    if (readOnly) {
      return { ok: false, reason: 'read-only' }
    }
    const res = await window.workspaceIndex.updateFrontmatter({
      workspaceRoot: workspaceRoot.value,
      relativePath,
      key,
      value,
      createIfMissing: true,
      readOnly
    })
    if (res.ok && res.changed) {
      await refreshIndex()
    }
    return res
  }

  const batchUpdateSelectedFrontmatter = async(payload: {
    mode: 'set-field' | 'add-tag' | 'remove-tag'
    key?: string
    value?: string
    tag?: string
  }): Promise<WorkspaceBatchFrontmatterUpdateResult> => {
    if (!window.workspaceExt?.batchUpdateFrontmatter) {
      return {
        ok: false,
        modifiedFiles: [],
        skippedEncryption: [],
        skippedReadOnly: [],
        failedFiles: [],
        message: 'Workspace extension IPC unavailable'
      }
    }
    const res = await window.workspaceExt.batchUpdateFrontmatter({
      relativePaths: [...selectedRelativePaths.value],
      ...payload,
      readOnly: isCurrentFileReadOnly.value
    })
    if (res.modifiedFiles.length > 0) {
      await refreshIndex()
    }
    return res
  }

  const generateMocFromFiltered = async(fileName?: string): Promise<ExportMocPageResult> => {
    if (!window.workspaceExt?.exportMocPage) {
      return { ok: false, linkCount: 0, errorCode: 'IO_ERROR', message: 'Unavailable' }
    }
    const targetPaths =
      selectedRelativePaths.value.length > 0
        ? selectedRelativePaths.value
        : filteredEntries.value.map((e) => e.relativePath)
    const res = await window.workspaceExt.exportMocPage({
      relativePaths: targetPaths,
      fileName,
      filterQuery: filterQuery.value,
      readOnly: isCurrentFileReadOnly.value
    })
    if (res.ok) {
      await refreshIndex()
    }
    return res
  }

  const createTodayNoteAndOpen = async(): Promise<CreateTodayNoteResult> => {
    if (!window.workspaceExt?.createTodayNote) {
      return { ok: false, created: false, errorCode: 'IO_ERROR', message: 'Unavailable' }
    }
    const res = await window.workspaceExt.createTodayNote({
      readOnly: isCurrentFileReadOnly.value
    })
    if (res.ok && res.filePath) {
      await refreshIndex()
      window.electron?.ipcRenderer?.send?.('mt::open-file', res.filePath, {})
    }
    return res
  }

  const openDocumentByRelativePath = (relativePath: string): void => {
    if (!workspaceRoot.value) return
    const abs = joinWorkspaceAbsolutePath(workspaceRoot.value, relativePath)
    const editorStore = useEditorStore()
    const existingTab = editorStore.tabs.find(
      (t) => t.pathname && window.fileUtils?.isSamePathSync?.(t.pathname, abs)
    )
    if (existingTab) {
      editorStore.UPDATE_CURRENT_FILE(existingTab)
    } else {
      window.electron?.ipcRenderer?.send?.('mt::open-file', abs, {})
    }
  }

  const exportPortableBundle = async(
    format: PortableBundleFormat
  ): Promise<ExportPortableBundleResult> => {
    if (!window.workspaceExt?.exportPortableBundle) {
      return {
        ok: false,
        format,
        docCount: 0,
        assetCount: 0,
        skippedRemoteCount: 0,
        skippedEncryptedCount: 0,
        missingLinks: [],
        errorCode: 'IO_ERROR',
        message: 'Unavailable'
      }
    }
    const relativePaths =
      selectedRelativePaths.value.length > 0
        ? selectedRelativePaths.value
        : filteredEntries.value.map((e) => e.relativePath)
    return window.workspaceExt.exportPortableBundle({
      relativePaths,
      format,
      bundleName: window.path?.basename?.(workspaceRoot.value ?? '') || 'inkiva-bundle'
    })
  }

  const openCanvasFile = async(relativePath: string): Promise<boolean> => {
    if (!window.workspaceExt?.readCanvasFile) return false
    const res = await window.workspaceExt.readCanvasFile({ relativePath })
    if (!res.ok || !res.document) return false
    activeCanvasPath.value = res.relativePath
    activeCanvasDoc.value = res.document
    activeCanvasReadOnly.value = Boolean(res.readOnly)
    return true
  }

  const saveActiveCanvas = async(nextDoc: JsonCanvasDocument): Promise<boolean> => {
    if (!activeCanvasPath.value || !window.workspaceExt?.writeCanvasFile) return false
    if (activeCanvasReadOnly.value || isCurrentFileReadOnly.value) return false
    const res = await window.workspaceExt.writeCanvasFile({
      relativePath: activeCanvasPath.value,
      document: nextDoc,
      readOnly: activeCanvasReadOnly.value || isCurrentFileReadOnly.value
    })
    if (res.ok) {
      activeCanvasDoc.value = nextDoc
      await refreshCanvasList()
      return true
    }
    return false
  }

  const createCanvasFile = async(name: string): Promise<boolean> => {
    const clean = name.trim().replace(/\.canvas$/i, '')
    if (!clean || !window.workspaceExt?.writeCanvasFile) return false
    const relPath = `${clean}.canvas`
    const initialDoc: JsonCanvasDocument = {
      nodes: filteredEntries.value.slice(0, 6).map((entry, idx) => ({
        id: `node-${idx + 1}`,
        type: 'file',
        file: entry.relativePath,
        x: 40 + (idx % 3) * 260,
        y: 40 + Math.floor(idx / 3) * 150,
        width: 220,
        height: 110
      })),
      edges: []
    }
    const res = await window.workspaceExt.writeCanvasFile({
      relativePath: relPath,
      document: initialDoc
    })
    if (res.ok) {
      await refreshCanvasList()
      activeCanvasPath.value = relPath
      activeCanvasDoc.value = initialDoc
      activeCanvasReadOnly.value = false
      return true
    }
    return false
  }

  const openBatchRefactor = (preset: 'custom' | 'notion' = 'custom'): void => {
    batchRefactorPreset.value = preset
    batchRefactorOpen.value = true
  }

  const previewRefactor = async(rules: BatchRefactorRule[]): Promise<BatchRefactorExecuteResult> => {
    if (!window.workspaceExt?.previewBatchRefactor) {
      return {
        ok: false,
        snapshotId: null,
        modifiedFiles: [],
        skippedEncryption: [],
        skippedReadOnly: [],
        skippedSymlinks: [],
        previews: [],
        errorCode: 'IO_ERROR',
        message: 'Unavailable'
      }
    }
    return window.workspaceExt.previewBatchRefactor({ rules })
  }

  const findDirtyWorkspaceTabs = () => {
    if (!workspaceRoot.value) return []
    const editorStore = useEditorStore()
    return editorStore.tabs.filter(
      (tab) => !tab.isSaved && isPathInsideWorkspace(workspaceRoot.value, tab.pathname)
    )
  }

  const syncOpenTabsAfterRefactor = async(
    renames: ReadonlyArray<{ fromPath: string; toPath: string }>,
    changedFiles: readonly string[]
  ): Promise<void> => {
    const editorStore = useEditorStore()
    const changedKeys = new Set(changedFiles.map((f) => normalizeForCompare(f)))
    const readFileFn = window.fileUtils?.readFile
    for (const tab of editorStore.tabs) {
      if (!tab.isSaved || !tab.pathname) continue
      const nextPath = renames.length > 0 ? remapPathByRenames(tab.pathname, renames) : null
      if (nextPath) {
        tab.pathname = nextPath
        const nextBase = nextPath.replace(/\\/g, '/').split('/').pop()
        if (nextBase) tab.filename = nextBase
      }
      const needsReload =
        Boolean(nextPath) || changedKeys.has(normalizeForCompare(tab.pathname))
      if (needsReload && typeof readFileFn === 'function') {
        try {
          const raw = await readFileFn(tab.pathname, 'utf8')
          const content =
            typeof raw === 'string'
              ? raw
              : raw instanceof Uint8Array
                ? new TextDecoder().decode(raw)
                : null
          if (content !== null) {
            tab.markdown = content
          }
        } catch {
          // Best-effort reload when file reader is mocked/unavailable
        }
      }
    }
  }

  const executeRefactor = async(rules: BatchRefactorRule[]): Promise<BatchRefactorExecuteResult> => {
    if (!window.workspaceExt?.executeBatchRefactor) {
      return {
        ok: false,
        snapshotId: null,
        modifiedFiles: [],
        skippedEncryption: [],
        skippedReadOnly: [],
        skippedSymlinks: [],
        previews: [],
        errorCode: 'IO_ERROR',
        message: 'Unavailable'
      }
    }
    const dirtyTabs = findDirtyWorkspaceTabs()
    if (dirtyTabs.length > 0) {
      return {
        ok: false,
        snapshotId: null,
        modifiedFiles: [],
        skippedEncryption: [],
        skippedReadOnly: [],
        skippedSymlinks: [],
        previews: [],
        errorCode: 'IO_ERROR',
        message: `Please save ${dirtyTabs.length} unsaved tab(s) in this workspace before running batch refactor.`
      }
    }
    const res = await window.workspaceExt.executeBatchRefactor({ rules })
    if (res.snapshotId) {
      lastBatchRefactorSnapshotId.value = res.snapshotId
      lastBatchRefactorModifiedCount.value = res.modifiedFiles.length
    }
    const hasRenames = (res.renamedPaths?.length ?? 0) > 0
    if (res.ok && (res.modifiedFiles.length > 0 || hasRenames)) {
      await syncOpenTabsAfterRefactor(res.renamedPaths ?? [], res.modifiedFiles)
      await refreshIndex()
    }
    return res
  }

  const rollbackRefactor = async(snapshotId: string) => {
    if (!window.workspaceExt?.rollbackBatchRefactor) return { ok: false, snapshotId, restoredFiles: [] }
    const dirtyTabs = findDirtyWorkspaceTabs()
    if (dirtyTabs.length > 0) {
      return {
        ok: false,
        snapshotId,
        restoredFiles: [],
        errorCode: 'IO_ERROR' as const,
        message: `Please save ${dirtyTabs.length} unsaved tab(s) in this workspace before undoing batch refactor.`
      }
    }
    const res = await window.workspaceExt.rollbackBatchRefactor({ snapshotId })
    if (res.ok) {
      if (lastBatchRefactorSnapshotId.value === snapshotId) {
        lastBatchRefactorSnapshotId.value = null
        lastBatchRefactorModifiedCount.value = 0
      }
      // batchRefactorService.rollbackBatchRefactor pushes original manifest entries
      // (fromPath = old path, toPath = new path) after renaming toPath -> fromPath.
      const reversedRenames = (res.restoredRenames ?? []).map((r) => ({
        fromPath: r.toPath,
        toPath: r.fromPath
      }))
      await syncOpenTabsAfterRefactor(reversedRenames, res.restoredFiles)
      await refreshIndex()
    }
    return res
  }

  const loadRecentWorkspacesList = async(): Promise<void> => {
    if (!window.workspaceExt?.listRecentWorkspaces) {
      recentWorkspaces.value = []
      return
    }
    try {
      recentWorkspaces.value = await window.workspaceExt.listRecentWorkspaces()
    } catch {
      recentWorkspaces.value = []
    }
  }

  const toggleWorkspaceBookmark = async(record: WorkspaceSwitchRecordSummary): Promise<void> => {
    if (!window.workspaceExt?.recordWorkspaceMemory) return
    await window.workspaceExt.recordWorkspaceMemory({
      workspaceRoot: record.realPath,
      snapshot: { pinned: !record.pinned }
    })
    await loadRecentWorkspacesList()
  }

  const openWorkspaceSwitcher = async(): Promise<void> => {
    await loadRecentWorkspacesList()
    workspaceSwitcherOpen.value = true
  }

  const switchToWorkspace = (targetPath: string, inNewWindow = false): void => {
    workspaceSwitcherOpen.value = false
    if (!window.electron?.commands?.openFolderByWindowId) return
    if (inNewWindow) {
      window.electron.commands.openFolderByWindowId(-1, targetPath)
      return
    }
    const windowId = window.inkiva?.env?.windowId
    if (typeof windowId === 'number') {
      window.electron.commands.openFolderByWindowId(windowId, targetPath)
    }
  }

  return {
    workspaceRoot,
    entries,
    totalFiles,
    skippedEncryptedCount,
    truncated,
    scanning,
    scanError,
    filterQuery,
    viewMode,
    sortField,
    sortOrder,
    kanbanGroupField,
    starredViews,
    activeStarredViewId,
    selectedRelativePaths,
    canvasFiles,
    activeCanvasPath,
    activeCanvasDoc,
    activeCanvasReadOnly,
    recentWorkspaces,
    batchRefactorOpen,
    batchRefactorPreset,
    lastBatchRefactorSnapshotId,
    lastBatchRefactorModifiedCount,
    portableBundleOpen,
    workspaceSwitcherOpen,
    relationVeinExpanded,
    isMainCanvasMode,
    filteredEntries,
    tableRows,
    kanbanColumns,
    timelineGroups,
    ganttModel,
    activeRelativePath,
    isCurrentFileReadOnly,
    relationContext,
    currentQueryIsStarred,
    hydrateForWorkspace,
    refreshIndex,
    setFilterQuery,
    setViewMode,
    returnToEditor,
    toggleSort,
    togglePinCurrentFilter,
    applyStarredView,
    removeStarredView,
    toggleSelectRow,
    toggleSelectAllRows,
    clearSelection,
    updateDocumentFrontmatter,
    batchUpdateSelectedFrontmatter,
    generateMocFromFiltered,
    createTodayNoteAndOpen,
    openDocumentByRelativePath,
    exportPortableBundle,
    refreshCanvasList,
    openCanvasFile,
    saveActiveCanvas,
    createCanvasFile,
    openBatchRefactor,
    previewRefactor,
    executeRefactor,
    rollbackRefactor,
    loadRecentWorkspacesList,
    toggleWorkspaceBookmark,
    openWorkspaceSwitcher,
    switchToWorkspace,
    persistWorkspaceMemoryNow
  }
})
