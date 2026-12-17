import { computed, ref, watch, type WatchStopHandle } from 'vue'
import { defineStore } from 'pinia'
import type { Disposer } from '@shared/types/contracts'
import type { GitFileBadge, GitHeadContentStatus } from '@shared/types/git'
import { DiffWorkerClient } from '@/services/diff/diffWorkerClient'
import {
  buildGitGutterSummaryFromDiff,
  revertGitHunk,
  toGutterDecorations,
  type GitGutterHunk,
  type GitGutterSummary
} from '@/services/git/gitGutterDiff'
import { sharedReadOnlyDecorations } from '@/services/editor/readOnlyDecorations'
import bus from '@/bus'
import { useEditorStore } from './editor'
import { useProjectStore } from './project'
import { useDocumentIntelligenceStore } from './documentIntelligence'
import { t } from '@/i18n'

const STATUS_DEBOUNCE_MS = 500
const DIFF_DEBOUNCE_MS = 400
const GIT_GUTTER_PROVIDER_ID = 'bl060-git-gutter'

interface HeadBaselineEntry {
  status: GitHeadContentStatus
  content: string | null
  relativePath: string | null
}

const EMPTY_SUMMARY: GitGutterSummary = {
  hunks: [],
  addedLines: 0,
  removedLines: 0,
  addedHunks: 0,
  modifiedHunks: 0,
  deletedHunks: 0
}

export const useGitStore = defineStore('git', () => {
  const isGitRepo = ref(false)
  const repoRoot = ref<string | null>(null)
  const branch = ref<string | null>(null)
  const statusByPath = ref<Record<string, GitFileBadge>>({})
  const activeDocumentId = ref<string | null>(null)
  const activeFilePath = ref<string | null>(null)
  const activeHeadStatus = ref<GitHeadContentStatus>('not-git')
  const activeHeadContent = ref<string | null>(null)
  const activeRelativePath = ref<string | null>(null)
  const activeSummary = ref<GitGutterSummary>(EMPTY_SUMMARY)
  const selectedHunkId = ref<string | null>(null)

  const headBaselineCache = new Map<string, HeadBaselineEntry>()
  let started = false
  let editableReached = false
  let statusTimer: ReturnType<typeof setTimeout> | null = null
  let diffTimer: ReturnType<typeof setTimeout> | null = null
  let diffWorker: DiffWorkerClient | null = null
  let providerDisposer: Disposer | null = null
  let headChangedUnsubscribe: (() => void) | null = null
  let stopWatchingProject: WatchStopHandle | null = null
  let stopWatchingCurrentFile: WatchStopHandle | null = null
  let stopTreeListener: (() => void) | null = null
  let stopSavedListener: (() => void) | null = null
  let statusRequestSerial = 0
  let headRequestSerial = 0
  let diffRequestSerial = 0

  const editorStore = useEditorStore()
  const projectStore = useProjectStore()
  const documentIntelligenceStore = useDocumentIntelligenceStore()

  const activeHunks = computed<GitGutterHunk[]>(() => activeSummary.value.hunks)
  const selectedHunk = computed<GitGutterHunk | null>(
    () => activeSummary.value.hunks.find((h) => h.id === selectedHunkId.value) ?? null
  )
  const hasActiveHeadBaseline = computed(
    () =>
      isGitRepo.value &&
      activeHeadStatus.value === 'found' &&
      activeHeadContent.value !== null
  )

  const clearActiveDiff = (): void => {
    const docId = activeDocumentId.value
    activeSummary.value = EMPTY_SUMMARY
    selectedHunkId.value = null
    if (docId) {
      sharedReadOnlyDecorations.clearDecorations(GIT_GUTTER_PROVIDER_ID, docId)
    }
  }

  const resetRepoState = (): void => {
    isGitRepo.value = false
    repoRoot.value = null
    branch.value = null
    statusByPath.value = {}
    headBaselineCache.clear()
    activeHeadStatus.value = 'not-git'
    activeHeadContent.value = null
    activeRelativePath.value = null
    clearActiveDiff()
  }

  const getProbeDirectory = (): string | null => {
    const projectRoot = projectStore.projectTree?.pathname
    if (projectRoot) return projectRoot
    const currentPath = editorStore.currentFile?.pathname
    if (currentPath && window.path?.dirname) {
      return window.path.dirname(currentPath)
    }
    return null
  }

  const getFileBadge = (pathname: string | null | undefined): GitFileBadge | null => {
    if (!pathname || !isGitRepo.value) return null
    const normalized = window.path?.normalize ? window.path.normalize(pathname) : pathname
    return statusByPath.value[pathname] ?? statusByPath.value[normalized] ?? null
  }

  const ensureProviderRegistered = (): void => {
    if (providerDisposer) return
    providerDisposer = sharedReadOnlyDecorations.registerProvider({
      id: GIT_GUTTER_PROVIDER_ID,
      lane: 'git'
    })
  }

  const runDiffNow = async(
    docId: string,
    headMarkdown: string,
    workingMarkdown: string
  ): Promise<void> => {
    const serial = ++diffRequestSerial
    if (!diffWorker) {
      diffWorker = new DiffWorkerClient()
    }
    const result = await diffWorker.compute(headMarkdown, workingMarkdown)
    if (
      !started ||
      serial !== diffRequestSerial ||
      activeDocumentId.value !== docId ||
      !hasActiveHeadBaseline.value
    ) {
      return
    }
    if (!result) return

    const summary = buildGitGutterSummaryFromDiff(result)
    activeSummary.value = summary
    if (selectedHunkId.value && !summary.hunks.some((h) => h.id === selectedHunkId.value)) {
      selectedHunkId.value = null
    }
    ensureProviderRegistered()
    sharedReadOnlyDecorations.setDecorations(
      GIT_GUTTER_PROVIDER_ID,
      docId,
      toGutterDecorations(summary.hunks)
    )
  }

  const scheduleDiff = (immediate = false): void => {
    if (diffTimer) {
      clearTimeout(diffTimer)
      diffTimer = null
    }
    const current = editorStore.currentFile
    if (!started || !editableReached || !current?.id || !hasActiveHeadBaseline.value) {
      clearActiveDiff()
      return
    }
    const docId = current.id
    const headMd = activeHeadContent.value!
    const workingMd = current.markdown ?? ''
    if (immediate) {
      void runDiffNow(docId, headMd, workingMd)
      return
    }
    diffTimer = setTimeout(() => {
      diffTimer = null
      const latest = editorStore.currentFile
      if (!latest || latest.id !== docId || activeHeadContent.value === null) return
      void runDiffNow(docId, activeHeadContent.value, latest.markdown ?? '')
    }, DIFF_DEBOUNCE_MS)
  }

  const refreshActiveFileHead = async(forceReload = false): Promise<void> => {
    const gitApi = window.git
    const current = editorStore.currentFile
    const targetPath = current?.pathname || null
    activeDocumentId.value = current?.id ?? null
    activeFilePath.value = targetPath

    if (!started || !editableReached || !gitApi || !targetPath || !isGitRepo.value) {
      activeHeadStatus.value = isGitRepo.value ? 'untracked' : 'not-git'
      activeHeadContent.value = null
      activeRelativePath.value = null
      clearActiveDiff()
      return
    }

    if (!forceReload) {
      const cached = headBaselineCache.get(targetPath)
      if (cached) {
        activeHeadStatus.value = cached.status
        activeHeadContent.value = cached.content
        activeRelativePath.value = cached.relativePath
        if (cached.status === 'found' && cached.content !== null) {
          scheduleDiff(true)
        } else {
          clearActiveDiff()
        }
        return
      }
    }

    const serial = ++headRequestSerial
    try {
      const probeDir = getProbeDirectory()
      const res = await gitApi.showHead(targetPath, probeDir)
      if (!started || serial !== headRequestSerial || activeFilePath.value !== targetPath) {
        return
      }
      const entry: HeadBaselineEntry = {
        status: res.status,
        content: res.content,
        relativePath: res.relativePath
      }
      if (res.status === 'found' || res.status === 'untracked') {
        headBaselineCache.set(targetPath, entry)
      }
      activeHeadStatus.value = res.status
      activeHeadContent.value = res.content
      activeRelativePath.value = res.relativePath
      if (res.branch !== null) {
        branch.value = res.branch
      }
      if (res.status === 'found' && res.content !== null) {
        scheduleDiff(true)
      } else {
        clearActiveDiff()
      }
    } catch {
      if (serial === headRequestSerial) {
        activeHeadStatus.value = 'error'
        activeHeadContent.value = null
        clearActiveDiff()
      }
    }
  }

  const refreshRepoAndStatusNow = async(invalidate = false): Promise<void> => {
    const gitApi = window.git
    const dir = getProbeDirectory()
    if (!started || !editableReached || !gitApi || !dir) {
      if (!dir) resetRepoState()
      return
    }

    const serial = ++statusRequestSerial
    try {
      if (invalidate) {
        await gitApi.invalidateCache(dir)
        headBaselineCache.clear()
      }
      const result = await gitApi.getStatus(dir)
      if (!started || serial !== statusRequestSerial) return

      isGitRepo.value = result.isGitRepo
      repoRoot.value = result.repoRoot
      branch.value = result.branch
      statusByPath.value = result.files ?? {}

      if (result.isGitRepo) {
        ensureProviderRegistered()
        await refreshActiveFileHead(invalidate)
      } else {
        activeHeadStatus.value = 'not-git'
        activeHeadContent.value = null
        activeRelativePath.value = null
        clearActiveDiff()
      }
    } catch {
      if (serial === statusRequestSerial) {
        resetRepoState()
      }
    }
  }

  const scheduleStatusRefresh = (invalidate = false): void => {
    if (!started || !editableReached) return
    if (statusTimer) {
      clearTimeout(statusTimer)
      statusTimer = null
    }
    statusTimer = setTimeout(() => {
      statusTimer = null
      void refreshRepoAndStatusNow(invalidate)
    }, STATUS_DEBOUNCE_MS)
  }

  function MARK_EDITOR_EDITABLE(): void {
    if (editableReached) return
    editableReached = true
    if (started) {
      void refreshRepoAndStatusNow(false)
    }
  }

  function SELECT_HUNK(hunkId: string | null): void {
    selectedHunkId.value = hunkId
  }

  function REVERT_HUNK(hunkId: string): boolean {
    const current = editorStore.currentFile
    if (!current || current.isReadOnly) return false
    const hunk = activeSummary.value.hunks.find((item) => item.id === hunkId)
    if (!hunk) return false

    const nextMarkdown = revertGitHunk(current.markdown ?? '', hunk)
    if (nextMarkdown === (current.markdown ?? '')) return false

    // Apply only to the live editor buffer; never invoke any Git write command.
    bus.emit('git:revert-hunk-markdown', {
      documentId: current.id,
      markdown: nextMarkdown
    })
    selectedHunkId.value = null
    return true
  }

  async function OPEN_VS_HEAD_DIFF(): Promise<boolean> {
    const current = editorStore.currentFile
    if (!current?.pathname || !isGitRepo.value) return false
    if (activeHeadStatus.value !== 'found' || activeHeadContent.value === null) {
      await refreshActiveFileHead(true)
    }
    if (activeHeadStatus.value !== 'found' || activeHeadContent.value === null) {
      return false
    }
    const relOrName = activeRelativePath.value || current.filename
    const branchLabel = branch.value ? `HEAD (${branch.value})` : 'HEAD'
    documentIntelligenceStore.OPEN_GIT_HEAD_DIFF({
      filePath: current.pathname,
      documentTitle: current.filename,
      leftTitle: `${branchLabel} · ${relOrName}`,
      rightTitle: `${t('git.workingTree')} · ${current.filename}`,
      headMarkdown: activeHeadContent.value,
      workingMarkdown: current.markdown ?? ''
    })
    selectedHunkId.value = null
    return true
  }

  function START(): void {
    if (started) return
    started = true

    if (window.git?.onHeadChanged) {
      headChangedUnsubscribe = window.git.onHeadChanged((event) => {
        if (!started || !editableReached) return
        if (!repoRoot.value || event.repoRoot === repoRoot.value) {
          branch.value = event.branch
          headBaselineCache.clear()
          scheduleStatusRefresh(false)
        }
      })
    }

    const handleProjectChanged = (): void => {
      scheduleStatusRefresh(false)
    }
    bus.on('project-tree-changed', handleProjectChanged)
    stopTreeListener = () => bus.off('project-tree-changed', handleProjectChanged)

    const handleFileSaved = (): void => {
      scheduleStatusRefresh(false)
    }
    stopSavedListener = window.electron?.ipcRenderer?.on?.('mt::file-saved', handleFileSaved) ?? null

    stopWatchingProject = watch(
      () => projectStore.projectTree?.pathname ?? null,
      () => {
        headBaselineCache.clear()
        if (editableReached) {
          void refreshRepoAndStatusNow(true)
        }
      },
      { flush: 'post' }
    )

    stopWatchingCurrentFile = watch(
      () => [
        editorStore.currentFile?.id ?? null,
        editorStore.currentFile?.pathname ?? null,
        editorStore.currentFile?.markdown ?? ''
      ] as const,
      ([docId, pathname], [prevDocId, prevPathname]) => {
        if (!editableReached) return
        if (docId !== prevDocId || pathname !== prevPathname) {
          if (!isGitRepo.value && pathname) {
            void refreshRepoAndStatusNow(false)
          } else {
            void refreshActiveFileHead(false)
          }
          return
        }
        if (hasActiveHeadBaseline.value) {
          scheduleDiff(false)
        }
      },
      { flush: 'post' }
    )

    if (editableReached) {
      void refreshRepoAndStatusNow(false)
    }
  }

  function STOP(): void {
    if (statusTimer) clearTimeout(statusTimer)
    if (diffTimer) clearTimeout(diffTimer)
    statusTimer = null
    diffTimer = null
    headChangedUnsubscribe?.()
    headChangedUnsubscribe = null
    stopTreeListener?.()
    stopTreeListener = null
    stopSavedListener?.()
    stopSavedListener = null
    stopWatchingProject?.()
    stopWatchingProject = null
    stopWatchingCurrentFile?.()
    stopWatchingCurrentFile = null
    providerDisposer?.()
    providerDisposer = null
    diffWorker?.dispose()
    diffWorker = null
    started = false
    editableReached = false
    resetRepoState()
  }

  return {
    isGitRepo,
    repoRoot,
    branch,
    statusByPath,
    activeDocumentId,
    activeFilePath,
    activeHeadStatus,
    activeHeadContent,
    activeRelativePath,
    activeSummary,
    activeHunks,
    selectedHunkId,
    selectedHunk,
    hasActiveHeadBaseline,
    getFileBadge,
    MARK_EDITOR_EDITABLE,
    SELECT_HUNK,
    REVERT_HUNK,
    OPEN_VS_HEAD_DIFF,
    refreshRepoAndStatusNow,
    refreshActiveFileHead,
    START,
    STOP
  }
})
