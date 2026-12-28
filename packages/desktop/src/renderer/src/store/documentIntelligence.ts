import { computed, ref, watch, type WatchStopHandle } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@/i18n'
import type {
  BrokenMarkdownLinkFinding,
  BrokenMarkdownLinksResult,
  LocalHistoryEntry,
  LocalHistorySnapshot,
  MarkdownBacklink,
  WorkspaceLinkIndexResult
} from '@shared/types/documentIntelligence'
import type {
  DocumentIntelligenceCoordinator,
  DocumentIntelligenceDocument,
  DocumentIntelligenceError,
  DocumentIntelligenceState
} from '@/services/documentIntelligence'
import { rendererPerformance } from '@/services/performance/runtime'
import { BackgroundTaskScheduler } from '@/util/backgroundScheduler'
import bus from '@/bus'
import { useEditorStore } from './editor'
import { useLayoutStore } from './layout'
import { useProjectStore } from './project'

export type DiffDialogMode =
  | 'history'
  | 'external-sync'
  | 'readonly-reload'
  | 'dirty-conflict'
  | 'git-head'
  | 'compare-file'

export interface DiffDialogState {
  mode: DiffDialogMode
  documentTitle: string
  formattedDate: string
  reasonLabel: string
  leftTitle?: string
  rightTitle?: string
  leftMarkdown: string
  rightMarkdown: string
  entry?: LocalHistoryEntry
  snapshot?: LocalHistorySnapshot
  requireDiscardConfirm?: boolean
  onAdoptDisk?: () => Promise<void> | void
  onKeepLocal?: () => void
  onSaveAsCopy?: () => Promise<void> | void
  onRestorePrevious?: () => Promise<void> | void
}

const toExpectedDiskContent = (
  markdown: string,
  lineEnding?: 'lf' | 'crlf'
): string => (lineEnding === 'crlf' ? markdown.replace(/\r?\n/g, '\r\n') : markdown)

const toDocument = (
  tab: ReturnType<typeof useEditorStore>['tabs'][number]
): DocumentIntelligenceDocument => ({
  id: tab.id,
  pathname: tab.pathname,
  markdown: tab.markdown,
  isSaved: tab.isSaved,
  ...(tab.encoding?.encoding ? { encoding: tab.encoding.encoding } : {}),
  ...(typeof tab.encoding?.isBom === 'boolean' ? { isBom: tab.encoding.isBom } : {}),
  ...(tab.lineEnding === 'lf' || tab.lineEnding === 'crlf' ? { lineEnding: tab.lineEnding } : {})
})

export const useDocumentIntelligenceStore = defineStore('documentIntelligence', () => {
  const currentDocumentId = ref<string | null>(null)
  const currentPath = ref<string | null>(null)
  const workspaceIndex = ref<WorkspaceLinkIndexResult | null>(null)
  const backlinks = ref<MarkdownBacklink[]>([])
  const brokenLinks = ref<BrokenMarkdownLinksResult | null>(null)
  const diagnosticsLoading = ref(false)
  const diagnosticsError = ref(false)
  const history = ref<LocalHistoryEntry[]>([])
  const loading = ref(false)
  const restoringSnapshotId = ref<string | null>(null)
  const error = ref<DocumentIntelligenceError | null>(null)
  const started = ref(false)
  const activeSubTab = ref<'links' | 'history'>('links')
  const pendingBrokenLinkRepair = ref<BrokenMarkdownLinkFinding | null>(null)
  const diffDialogState = ref<DiffDialogState | null>(null)

  let coordinator: DocumentIntelligenceCoordinator | null = null
  let scheduler: BackgroundTaskScheduler | null = null
  let stopWatchingEditor: WatchStopHandle | null = null
  let stopWatchingProject: WatchStopHandle | null = null
  let stopInteractionListeners: (() => void) | null = null
  let stopWorkspaceEvents: (() => void) | null = null
  let stopOpenLocalHistoryListener: (() => void) | null = null
  let workspaceEventTimer: ReturnType<typeof setTimeout> | null = null
  const pendingWorkspaceFiles = new Set<string>()
  let workspaceDirectoryChanged = false
  let interactionReleaseFrame: number | null = null

  const editorStore = useEditorStore()
  const canRestore = computed(() => {
    const current = editorStore.currentFile
    return !!current?.pathname && restoringSnapshotId.value === null
  })
  const canCreateCheckpoint = computed(() => !!editorStore.currentFile?.pathname)
  const requiresSaveBeforeRestore = computed(() => {
    const current = editorStore.currentFile
    return !!current?.pathname && !current.isSaved
  })

  const applyState = (state: DocumentIntelligenceState): void => {
    currentDocumentId.value = state.currentDocumentId
    currentPath.value = state.currentPath
    workspaceIndex.value = state.workspaceIndex
    backlinks.value = state.backlinks
    brokenLinks.value = state.brokenLinks
    diagnosticsLoading.value = state.diagnosticsLoading
    diagnosticsError.value = state.diagnosticsError
    history.value = state.history
    loading.value = state.loading
    restoringSnapshotId.value = state.restoringSnapshotId
    error.value = state.error
  }

  function START(): void {
    if (started.value) return
    const projectStore = useProjectStore()
    scheduler = new BackgroundTaskScheduler({
      onSlice: (task, durationMs) => {
        rendererPerformance.recordSample('background.taskSlice', 'ms', durationMs, {
          phase: 'editor',
          metadata: {
            priority: task.priority,
            task: task.id
          }
        })
      }
    })
    const markInteractionPending = (): void => {
      coordinator?.setInteractivePending(true)
      if (interactionReleaseFrame !== null) {
        window.cancelAnimationFrame(interactionReleaseFrame)
      }
      interactionReleaseFrame = window.requestAnimationFrame(() => {
        interactionReleaseFrame = null
        coordinator?.setInteractivePending(false)
      })
    }
    const interactionEvents = ['beforeinput', 'input', 'keydown', 'compositionstart']
    for (const eventName of interactionEvents) {
      window.addEventListener(eventName, markInteractionPending, true)
    }
    stopInteractionListeners = () => {
      if (interactionReleaseFrame !== null) {
        window.cancelAnimationFrame(interactionReleaseFrame)
        interactionReleaseFrame = null
      }
      for (const eventName of interactionEvents) {
        window.removeEventListener(eventName, markInteractionPending, true)
      }
    }

    started.value = true

    const handleProjectTreeChange = ({ type, change }: {
      type: string
      change?: unknown
    }): void => {
      if (!projectStore.projectTree?.pathname) return
      if (type === 'addDir' || type === 'unlinkDir') {
        workspaceDirectoryChanged = true
      } else if (type === 'add' || type === 'change' || type === 'unlink') {
        const pathname = (change as { pathname?: unknown } | null)?.pathname
        if (typeof pathname !== 'string') return
        pendingWorkspaceFiles.add(pathname)
        if (pendingWorkspaceFiles.size > 256) workspaceDirectoryChanged = true
      } else {
        return
      }
      if (workspaceEventTimer) clearTimeout(workspaceEventTimer)
      workspaceEventTimer = setTimeout(() => {
        workspaceEventTimer = null
        const root = projectStore.projectTree?.pathname ?? null
        if (!root) return
        const rescan = workspaceDirectoryChanged
        workspaceDirectoryChanged = false
        const files = [...pendingWorkspaceFiles]
        pendingWorkspaceFiles.clear()
        if (rescan) {
          void coordinator?.indexWorkspace(root)
        } else {
          for (const pathname of files) void coordinator?.refreshWorkspaceFile(pathname)
        }
      }, 350)
    }
    bus.on('project-tree-changed', handleProjectTreeChange)
    stopWorkspaceEvents = () => bus.off('project-tree-changed', handleProjectTreeChange)
    const handleOpenLocalHistory = (): void => OPEN_LOCAL_HISTORY()
    bus.on('open-local-history', handleOpenLocalHistory)
    stopOpenLocalHistoryListener = () => bus.off('open-local-history', handleOpenLocalHistory)

    stopWatchingProject = watch(
      () => projectStore.projectTree?.pathname ?? null,
      (rootPath) => {
        if (workspaceEventTimer) clearTimeout(workspaceEventTimer)
        workspaceEventTimer = null
        pendingWorkspaceFiles.clear()
        workspaceDirectoryChanged = false
        void coordinator?.indexWorkspace(rootPath)
      },
      { immediate: true, flush: 'post' }
    )

    stopWatchingEditor = watch(
      () => ({
        currentId: editorStore.currentFile?.id ?? null,
        documents: editorStore.tabs.map(toDocument)
      }),
      ({ currentId, documents }) => coordinator?.updateDocuments(documents, currentId),
      { immediate: true, flush: 'post' }
    )

    // The coordinator module (~23 KB) only matters once the intelligence panel
    // or history features run; the immediate watchers above no-op through the
    // optional chain until it resolves, and the ready callback replays the
    // initial workspace/documents state it missed.
    void import('@/services/documentIntelligence').then(({ DocumentIntelligenceCoordinator }) => {
      if (!started.value) return

      coordinator = new DocumentIntelligenceCoordinator({
        api: window.documentIntelligence,
        scheduler: scheduler ?? undefined,
        onStateChange: applyState
      })
      const root = projectStore.projectTree?.pathname ?? null
      if (root) void coordinator.indexWorkspace(root)
      void coordinator.updateDocuments(editorStore.tabs.map(toDocument), editorStore.currentFile?.id ?? null)
    })
  }

  function STOP(): void {
    if (workspaceEventTimer) clearTimeout(workspaceEventTimer)
    workspaceEventTimer = null
    pendingWorkspaceFiles.clear()
    workspaceDirectoryChanged = false
    stopWorkspaceEvents?.()
    stopWorkspaceEvents = null
    stopOpenLocalHistoryListener?.()
    stopOpenLocalHistoryListener = null
    pendingBrokenLinkRepair.value = null
    stopInteractionListeners?.()
    stopInteractionListeners = null
    stopWatchingEditor?.()
    stopWatchingEditor = null
    stopWatchingProject?.()
    stopWatchingProject = null
    coordinator?.dispose()
    coordinator = null
    scheduler = null
    started.value = false
  }

  async function REFRESH(): Promise<void> {
    await coordinator?.refresh()
  }

  async function GET_SNAPSHOT(id: string): Promise<LocalHistorySnapshot | null> {
    if (coordinator) {
      return (await coordinator.getSnapshot(id)) ?? null
    }
    const targetPath = editorStore.currentFile?.pathname ?? currentPath.value
    if (!targetPath) return null
    return (await window.documentIntelligence?.getSnapshot?.(targetPath, id)) ?? null
  }

  function OPEN_HISTORY_DIFF(
    entry: LocalHistoryEntry,
    snapshot: LocalHistorySnapshot,
    options?: {
      documentTitle?: string
      formattedDate?: string
      reasonLabel?: string
    }
  ): void {
    const current = editorStore.currentFile
    diffDialogState.value = {
      mode: 'history',
      documentTitle: options?.documentTitle || current?.filename || '',
      formattedDate: options?.formattedDate || new Date(entry.createdAt).toLocaleString(),
      reasonLabel: options?.reasonLabel || entry.label || t(`sideBar.documentIntelligence.historyReasons.${entry.reason}`),
      leftMarkdown: snapshot.content,
      rightMarkdown: current?.markdown ?? '',
      entry,
      snapshot
    }
  }

  async function OPEN_EXTERNAL_SYNC_DIFF(snapshotId: string): Promise<boolean> {
    const current = editorStore.currentFile
    if (!current) return false
    const snapshot = await GET_SNAPSHOT(snapshotId)
    if (!snapshot) return false
    const formattedDate = new Date(snapshot.createdAt).toLocaleString()
    const matchedEntry = history.value.find((item) => item.id === snapshotId)
    const entry: LocalHistoryEntry = matchedEntry ?? {
      id: snapshot.id,
      filePath: snapshot.filePath,
      createdAt: snapshot.createdAt,
      reason: snapshot.reason,
      size: snapshot.size,
      lineEnding: snapshot.lineEnding,
      label: snapshot.label
    }
    diffDialogState.value = {
      mode: 'external-sync',
      documentTitle: current.filename,
      formattedDate,
      reasonLabel: entry.label || t(`sideBar.documentIntelligence.historyReasons.${entry.reason}`),
      leftTitle: t('sideBar.documentIntelligence.externalSyncBeforeTitle', { date: formattedDate }),
      rightTitle: t('sideBar.documentIntelligence.externalSyncAfterTitle'),
      leftMarkdown: snapshot.content,
      rightMarkdown: current.markdown,
      entry,
      snapshot
    }
    return true
  }

  function OPEN_READONLY_RELOAD_DIFF(payload: {
    tabId: string
    filePath: string
    documentTitle: string
    previousMarkdown: string
    currentMarkdown: string
    reloadedAt?: number
    onRestorePrevious?: () => Promise<void> | void
  }): void {
    const createdAt = payload.reloadedAt ?? Date.now()
    const formattedDate = new Date(createdAt).toLocaleString()
    const entry: LocalHistoryEntry = {
      id: `readonly-reload-${payload.tabId}-${createdAt}`,
      filePath: payload.filePath,
      createdAt,
      reason: 'external-sync',
      size: payload.previousMarkdown.length
    }
    const snapshot: LocalHistorySnapshot = {
      ...entry,
      content: payload.previousMarkdown
    }
    diffDialogState.value = {
      mode: 'readonly-reload',
      documentTitle: payload.documentTitle,
      formattedDate,
      reasonLabel: t('externalConflict.readonlyReloadTitle'),
      leftTitle: t('sideBar.documentIntelligence.externalSyncBeforeTitle', { date: formattedDate }),
      rightTitle: t('sideBar.documentIntelligence.externalSyncAfterTitle'),
      leftMarkdown: payload.previousMarkdown,
      rightMarkdown: payload.currentMarkdown,
      entry,
      snapshot,
      onRestorePrevious: payload.onRestorePrevious
    }
  }

  function OPEN_DIRTY_CONFLICT_DIFF(payload: {
    tabId: string
    filePath: string
    documentTitle: string
    localMarkdown: string
    diskMarkdown: string
    requireDiscardConfirm?: boolean
    onAdoptDisk: () => Promise<void> | void
    onKeepLocal: () => void
    onSaveAsCopy?: () => Promise<void> | void
  }): void {
    const nowFormatted = new Date().toLocaleString()
    const syntheticEntry: LocalHistoryEntry = {
      id: `dirty-conflict-${payload.tabId}`,
      filePath: payload.filePath,
      createdAt: Date.now(),
      reason: 'before-external-change',
      size: payload.diskMarkdown.length
    }
    const syntheticSnapshot: LocalHistorySnapshot = {
      ...syntheticEntry,
      content: payload.localMarkdown
    }
    diffDialogState.value = {
      mode: 'dirty-conflict',
      documentTitle: payload.documentTitle,
      formattedDate: nowFormatted,
      reasonLabel: t('sideBar.documentIntelligence.historyReasons.before-external-change'),
      leftTitle: t('sideBar.documentIntelligence.dirtyConflictLocalTitle'),
      rightTitle: t('sideBar.documentIntelligence.dirtyConflictDiskTitle'),
      leftMarkdown: payload.localMarkdown,
      rightMarkdown: payload.diskMarkdown,
      entry: syntheticEntry,
      snapshot: syntheticSnapshot,
      requireDiscardConfirm: Boolean(payload.requireDiscardConfirm),
      onAdoptDisk: payload.onAdoptDisk,
      onKeepLocal: payload.onKeepLocal,
      onSaveAsCopy: payload.onSaveAsCopy
    }
  }

  function OPEN_GIT_HEAD_DIFF(payload: {
    filePath: string
    documentTitle: string
    leftTitle: string
    rightTitle: string
    headMarkdown: string
    workingMarkdown: string
  }): void {
    const syntheticEntry: LocalHistoryEntry = {
      id: `git-head-${payload.filePath}`,
      filePath: payload.filePath,
      createdAt: Date.now(),
      reason: 'manual',
      size: payload.headMarkdown.length
    }
    const syntheticSnapshot: LocalHistorySnapshot = {
      ...syntheticEntry,
      content: payload.headMarkdown
    }
    diffDialogState.value = {
      mode: 'git-head',
      documentTitle: payload.documentTitle,
      formattedDate: '',
      reasonLabel: t('git.diff.compareHead'),
      leftTitle: payload.leftTitle,
      rightTitle: payload.rightTitle,
      leftMarkdown: payload.headMarkdown,
      rightMarkdown: payload.workingMarkdown,
      entry: syntheticEntry,
      snapshot: syntheticSnapshot
    }
  }

  function OPEN_COMPARE_DIFF(payload: {
    leftPath: string
    rightPath: string
    documentTitle: string
    leftTitle: string
    rightTitle: string
    leftMarkdown: string
    rightMarkdown: string
  }): void {
    const syntheticEntry: LocalHistoryEntry = {
      id: `compare-file-${payload.leftPath}-${payload.rightPath}`,
      filePath: payload.leftPath,
      createdAt: Date.now(),
      reason: 'manual',
      size: payload.leftMarkdown.length
    }
    const syntheticSnapshot: LocalHistorySnapshot = {
      ...syntheticEntry,
      content: payload.leftMarkdown
    }
    diffDialogState.value = {
      mode: 'compare-file',
      documentTitle: payload.documentTitle,
      formattedDate: '',
      reasonLabel: t('diff.compareWithFileTitle'),
      leftTitle: payload.leftTitle,
      rightTitle: payload.rightTitle,
      leftMarkdown: payload.leftMarkdown,
      rightMarkdown: payload.rightMarkdown,
      entry: syntheticEntry,
      snapshot: syntheticSnapshot
    }
  }

  function CLOSE_DIFF_DIALOG(): void {
    diffDialogState.value = null
  }

  async function OPEN_SNAPSHOT_COPY(id: string): Promise<boolean> {
    const snapshot = await GET_SNAPSHOT(id)
    if (!snapshot) return false
    bus.emit('mt::new-untitled-tab', { selected: true, markdown: snapshot.content })
    return true
  }

  function SET_ACTIVE_SUB_TAB(tab: 'links' | 'history'): void {
    activeSubTab.value = tab
  }

  function OPEN_LOCAL_HISTORY(): void {
    const layoutStore = useLayoutStore()
    activeSubTab.value = 'history'
    layoutStore.SET_LAYOUT({ rightColumn: 'document-intelligence', showSideBar: true })
  }

  function SET_PENDING_BROKEN_LINK_REPAIR(finding: BrokenMarkdownLinkFinding | null): void {
    pendingBrokenLinkRepair.value = finding
  }

  async function CREATE_CHECKPOINT(label: string): Promise<LocalHistoryEntry | null> {
    if (!coordinator) return null
    return await coordinator.createCheckpoint(label)
  }

  async function RENAME_CHECKPOINT(id: string, label: string): Promise<LocalHistoryEntry | null> {
    if (!coordinator) return null
    return await coordinator.renameCheckpoint(id, label)
  }

  async function DELETE_CHECKPOINT(id: string): Promise<boolean> {
    if (!coordinator) return false
    return await coordinator.deleteCheckpoint(id)
  }

  async function RESTORE_SNAPSHOT(id: string): Promise<boolean> {
    const current = editorStore.currentFile
    if (!current?.pathname) {
      await coordinator?.restoreSnapshot(id, { protectUnsaved: true })
      return false
    }

    const expected = {
      id: current.id,
      pathname: current.pathname,
      markdown: current.markdown
    }
    const expectedCurrentContent = toExpectedDiskContent(
      current.markdown,
      current.lineEnding === 'lf' || current.lineEnding === 'crlf' ? current.lineEnding : undefined
    )
    const expectedIsBom =
      typeof current.encoding?.isBom === 'boolean' ? current.encoding.isBom : undefined
    const snapshot: LocalHistorySnapshot | null = coordinator
      ? await coordinator.restoreSnapshot(id, { protectUnsaved: true })
      : ((await window.documentIntelligence?.restoreSnapshot?.({
        id,
        filePath: current.pathname,
        expectedCurrentContent,
        ...(expectedIsBom !== undefined ? { expectedIsBom } : {})
      })) ?? null)
    if (!snapshot) return false

    const latest = editorStore.currentFile
    if (
      !latest ||
      latest.id !== expected.id ||
      latest.pathname !== expected.pathname ||
      latest.markdown !== expected.markdown
    ) {
      return false
    }

    const nextEncoding = {
      encoding: snapshot.encoding ?? 'utf8',
      isBom: Boolean(snapshot.isBom)
    }
    const isMixedLineEndings =
      !snapshot.lineEnding &&
      /\r\n/.test(snapshot.content) &&
      /(^|[^\r])\n/.test(snapshot.content)
    const nextLineEnding: 'lf' | 'crlf' =
      snapshot.lineEnding ?? (!isMixedLineEndings && /\r\n/.test(snapshot.content) ? 'crlf' : 'lf')
    const nextAdjustLineEndingOnSave = nextLineEnding === 'crlf'

    const normalizedMarkdown = snapshot.content.replace(/\r\n/g, '\n')
    editorStore.loadChange({
      pathname: latest.pathname,
      data: {
        markdown: normalizedMarkdown,
        ...(isMixedLineEndings ? { rawMarkdown: snapshot.content } : {}),
        filename: latest.filename,
        encoding: nextEncoding,
        lineEnding: nextLineEnding,
        adjustLineEndingOnSave: nextAdjustLineEndingOnSave,
        isMixedLineEndings,
        trimTrailingNewline: latest.trimTrailingNewline,
        clearDiskBaseline: true
      } as never
    })
    return true
  }

  return {
    currentDocumentId,
    currentPath,
    workspaceIndex,
    backlinks,
    history,
    brokenLinks,
    diagnosticsLoading,
    diagnosticsError,
    loading,
    restoringSnapshotId,
    error,
    started,
    activeSubTab,
    pendingBrokenLinkRepair,
    diffDialogState,
    canRestore,
    canCreateCheckpoint,
    requiresSaveBeforeRestore,
    START,
    STOP,
    REFRESH,
    GET_SNAPSHOT,
    OPEN_HISTORY_DIFF,
    OPEN_EXTERNAL_SYNC_DIFF,
    OPEN_READONLY_RELOAD_DIFF,
    OPEN_DIRTY_CONFLICT_DIFF,
    OPEN_GIT_HEAD_DIFF,
    OPEN_COMPARE_DIFF,
    CLOSE_DIFF_DIALOG,
    OPEN_SNAPSHOT_COPY,
    CREATE_CHECKPOINT,
    RENAME_CHECKPOINT,
    DELETE_CHECKPOINT,
    SET_ACTIVE_SUB_TAB,
    SET_PENDING_BROKEN_LINK_REPAIR,
    OPEN_LOCAL_HISTORY,
    RESTORE_SNAPSHOT
  }
})
