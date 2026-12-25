import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { getRecoveredCopy, type RecoveredCopy } from '@shared/recoveredCopy'
import {
  SESSION_V2_CHANNELS,
  type DraftCommitInput,
  type DraftCommitResult,
  type DraftDrainResult,
  type SessionManifestInput,
  type SessionManifestV2,
  type SessionTabEntry
} from '@shared/types/ipc'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'
import { useEditorStore } from './editor'
import { useLayoutStore } from './layout'
import { usePreferencesStore } from './preferences'
import { useProjectStore } from './project'

const MANIFEST_DEBOUNCE_MS = 250
const DRAFT_SAVE_DEBOUNCE_MS = 1000
const DEFAULT_DRAIN_BUDGET_MS = 1500

let manifestTimer: ReturnType<typeof setTimeout> | null = null
const draftTimersByTabId = new Map<string, ReturnType<typeof setTimeout>>()
const draftGenerationByTabId = new Map<string, number>()
const restoredUnmodifiedDraftIds = new Set<string>()
const inFlightDraftSavesByTabId = new Map<string, Promise<DraftCommitResult | null>>()

const toPlainValue = <T>(value: T): T => {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

const clearManifestTimer = (): void => {
  if (manifestTimer === null) return
  clearTimeout(manifestTimer)
  manifestTimer = null
}

const clearDraftTimer = (documentId: string): void => {
  const timer = draftTimersByTabId.get(documentId)
  if (timer === undefined) return
  clearTimeout(timer)
  draftTimersByTabId.delete(documentId)
}

const clearAllDraftTimers = (keepIds?: ReadonlySet<string>): void => {
  for (const [docId, timer] of draftTimersByTabId.entries()) {
    if (keepIds?.has(docId)) continue
    clearTimeout(timer)
    draftTimersByTabId.delete(docId)
  }
}

const getIpcInvoke = () => window.electron?.ipcRenderer?.invoke

export const resetSessionV2StateForTests = (): void => {
  clearManifestTimer()
  clearAllDraftTimers()
  draftGenerationByTabId.clear()
  restoredUnmodifiedDraftIds.clear()
  inFlightDraftSavesByTabId.clear()
}

export const getDraftGenerationForTab = (documentId: string): number =>
  draftGenerationByTabId.get(documentId) ?? 0

export const seedRestoredDraftMetadata = (
  tabs: ReadonlyArray<{ id: string; draftGeneration?: number; draftRevision?: number }>
): void => {
  for (const tab of tabs) {
    if (!tab?.id) continue
    if (typeof tab.draftGeneration === 'number' && Number.isInteger(tab.draftGeneration) && tab.draftGeneration >= 0) {
      // Fresh main process DraftStore slots start at generation 0 / revision 0.
      // Bump local generation past the persisted on-disk generation so any new
      // edit or save invalidates the pre-restart draft cleanly.
      draftGenerationByTabId.set(tab.id, tab.draftGeneration + 1)
      if (typeof tab.draftRevision === 'number' && tab.draftRevision > 0) {
        restoredUnmodifiedDraftIds.add(tab.id)
      }
    } else if (typeof tab.draftRevision === 'number' && tab.draftRevision > 0) {
      draftGenerationByTabId.set(tab.id, 1)
      restoredUnmodifiedDraftIds.add(tab.id)
    }
  }
}

/**
 * Build the lightweight V2 session manifest payload.
 * Document bodies (`markdown`), edit history (`history`), and block trees (`blocks`)
 * are strictly excluded.
 */
export const createSessionManifestPayload = (): SessionManifestInput | null => {
  const editorStore = useEditorStore()
  const projectStore = useProjectStore()
  const layoutStore = useLayoutStore()
  const preferencesStore = usePreferencesStore()
  if (!editorStore) return null

  const pinnedSet = new Set(editorStore.pinnedTabIds ?? [])
  const currentId = editorStore.currentFile?.id ?? null

  const tabs: SessionTabEntry[] = (editorStore.tabs ?? []).map((tab) => {
    const isEncrypted = Boolean(tab.isEncrypted)
    const liveSourceCodeMode =
      tab.id === currentId
        ? preferencesStore.sourceCode
        : tab.sourceCodeMode
    const entry: SessionTabEntry = {
      id: tab.id,
      pathname: tab.pathname ?? ''
    }
    if (pinnedSet.has(tab.id)) entry.pinned = true
    if (typeof tab.filename === 'string' && tab.filename.length > 0) {
      entry.filename = tab.filename
    }
    if (typeof liveSourceCodeMode === 'boolean') {
      entry.sourceCodeMode = liveSourceCodeMode
    }
    if (typeof tab.isReadOnly === 'boolean') {
      entry.isReadOnly = tab.isReadOnly
    }
    if (
      tab.readOnlySource === 'none' ||
      tab.readOnlySource === 'user' ||
      tab.readOnlySource === 'os-readonly'
    ) {
      entry.readOnlySource = tab.readOnlySource
    }
    if (!isEncrypted && typeof tab.scrollTop === 'number' && Number.isFinite(tab.scrollTop)) {
      entry.scrollTop = tab.scrollTop
    }
    if (!isEncrypted && tab.cursor !== undefined && tab.cursor !== null) {
      entry.cursor = toPlainValue(tab.cursor)
    }
    if (!isEncrypted && tab.muyaIndexCursor !== undefined && tab.muyaIndexCursor !== null) {
      entry.muyaIndexCursor = toPlainValue(tab.muyaIndexCursor)
    }
    if (!isEncrypted && !entry.pathname) {
      const recoveredCopy = getRecoveredCopy(tab.recoveredCopy)
      if (recoveredCopy) entry.recoveredCopy = recoveredCopy
    }
    return entry
  })

  const retainedDraftIds = [
    ...new Set(
      [
        ...(editorStore.retainedRecoveryTabs ?? []).map((tab) => tab.id),
        ...(editorStore.pendingUntitledRecoveries ?? []).map((tab) => tab.id)
      ].filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  ]

  const projectState = projectStore?.CREATE_BUFFERED_STATE?.() ?? null
  const layoutState = layoutStore?.CREATE_BUFFERED_STATE?.() ?? null

  return {
    activeId: currentId,
    tabs,
    retainedDraftIds,
    project: projectState ? (toPlainValue(projectState) as unknown as Record<string, unknown>) : null,
    layout: layoutState ? (toPlainValue(layoutState) as unknown as Record<string, unknown>) : null
  }
}

export const cancelPendingManifestCommit = (): void => {
  clearManifestTimer()
}

/**
 * Immediately commit the lightweight session manifest to
 * `editorStates/v2/sessions/<windowId>.json`. Never writes any document draft.
 */
export const commitSessionManifest = (): Promise<SessionManifestV2 | null> => {
  clearManifestTimer()
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return Promise.resolve(null)

  const payload = createSessionManifestPayload()
  if (!payload) return Promise.resolve(null)

  return Promise.resolve(invoke(SESSION_V2_CHANNELS.commitManifest, payload)).catch((err: unknown) => {
    console.error('Failed to commit V2 session manifest', err)
    return null
  }) as Promise<SessionManifestV2 | null>
}

/**
 * Schedule a short-debounced manifest commit for high-frequency metadata updates
 * (scrollTop, active TOC heading, sidebar resize). Never touches document drafts.
 */
export const scheduleSessionManifestCommit = (): void => {
  clearManifestTimer()
  manifestTimer = setTimeout(() => {
    manifestTimer = null
    void commitSessionManifest()
  }, MANIFEST_DEBOUNCE_MS)
}

/**
 * Immediately persist a single document's draft to
 * `editorStates/v2/drafts/<windowId>/<documentId>.json`.
 * Never touches the session manifest or any other document's draft.
 */
export const saveDraftForTab = (
  documentId: string,
  options?: { mustPersist?: boolean }
): Promise<DraftCommitResult | null> => {
  clearDraftTimer(documentId)
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function' || !documentId) return Promise.resolve(null)

  const editorStore = useEditorStore()
  const tab =
    editorStore.tabs.find((candidate) => candidate.id === documentId) ??
    editorStore.pendingUntitledRecoveries.find((candidate) => candidate.id === documentId)
  if (!tab) return Promise.resolve(null)

  const revision = documentRevisionSnapshots.currentRevision(documentId)
  const generation = draftGenerationByTabId.get(documentId) ?? 0
  const markdown =
    documentRevisionSnapshots.readMarkdown(documentId, revision) ??
    (typeof tab.markdown === 'string' ? tab.markdown : '')

  // Encrypted or locked documents must never send plaintext into recovery IPC.
  if (tab.isEncrypted || tab.isLocked || isEncryptedDocumentContent(markdown)) {
    return Promise.resolve({
      status: 'skipped-encrypted',
      generation,
      revision
    })
  }

  restoredUnmodifiedDraftIds.delete(documentId)

  const pathname = tab.pathname ?? ''
  const recoveredCopy = !pathname ? getRecoveredCopy(tab.recoveredCopy) : undefined
  const input: DraftCommitInput = {
    documentId,
    generation,
    revision,
    pathname,
    markdown,
    encoding: toPlainValue(tab.encoding ?? 'utf8'),
    lineEnding: tab.lineEnding ?? 'lf',
    updatedAt: Date.now(),
    ...(typeof tab.filename === 'string' && tab.filename.length > 0
      ? { filename: tab.filename }
      : {}),
    ...(typeof tab.adjustLineEndingOnSave === 'boolean'
      ? { adjustLineEndingOnSave: tab.adjustLineEndingOnSave }
      : {}),
    ...(typeof tab.trimTrailingNewline === 'number'
      ? { trimTrailingNewline: tab.trimTrailingNewline }
      : {}),
    isSaved: !recoveredCopy && Boolean(tab.isSaved),
    ...(recoveredCopy ? { recoveredCopy } : {})
  }

  const requestPromise = Promise.resolve(
    invoke(SESSION_V2_CHANNELS.saveDraft, input, options) as Promise<DraftCommitResult | null>
  ).then(
    (result) => {
      if (result?.status === 'committed') {
        editorStore.MARK_RECOVERY_PERSISTED({ [documentId]: revision })
      } else if (result === null) {
        editorStore.MARK_RECOVERY_FAILED(
          { [documentId]: revision },
          new Error('Recovery storage did not confirm the draft write.')
        )
      }
      return result
    },
    (error: unknown) => {
      editorStore.MARK_RECOVERY_FAILED({ [documentId]: revision }, error)
      throw error
    }
  )

  inFlightDraftSavesByTabId.set(documentId, requestPromise)
  const cleanupInFlight = (): void => {
    if (inFlightDraftSavesByTabId.get(documentId) === requestPromise) {
      inFlightDraftSavesByTabId.delete(documentId)
    }
  }
  requestPromise.then(cleanupInFlight, cleanupInFlight)

  return requestPromise
}

/**
 * Debounce an asynchronous draft write for a single document.
 * Editing document A cancels/replaces only A's timer and never touches the
 * session manifest or any other document.
 */
export const scheduleDraftSave = (documentId: string): void => {
  if (!documentId) return
  clearDraftTimer(documentId)
  draftTimersByTabId.set(
    documentId,
    setTimeout(() => {
      draftTimersByTabId.delete(documentId)
      void saveDraftForTab(documentId).catch((err) => {
        console.error(`Failed to persist V2 draft for ${documentId}`, err)
      })
    }, DRAFT_SAVE_DEBOUNCE_MS)
  )
}

/**
 * Persist a draft payload directly without requiring the document to already
 * exist in `editorStore.tabs` (used when restoring an untitled recovery draft
 * before switching the manifest reference).
 */
export const saveDraftSnapshot = async(
  draft: {
    id: string
    pathname?: string
    filename?: string
    markdown: string
    encoding?: unknown
    lineEnding?: string
    adjustLineEndingOnSave?: boolean
    trimTrailingNewline?: number
    isSaved?: boolean
    recoveredCopy?: RecoveredCopy
    isEncrypted?: boolean
    isLocked?: boolean
  },
  options?: { mustPersist?: boolean }
): Promise<DraftCommitResult | null> => {
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function' || !draft.id) return null

  const generation = draftGenerationByTabId.get(draft.id) ?? 0
  const revision = documentRevisionSnapshots.currentRevision(draft.id)
  if (draft.isEncrypted || draft.isLocked || isEncryptedDocumentContent(draft.markdown)) {
    return {
      status: 'skipped-encrypted',
      generation,
      revision
    }
  }

  const pathname = draft.pathname ?? ''
  const recoveredCopy = !pathname ? getRecoveredCopy(draft.recoveredCopy) : undefined
  const input: DraftCommitInput = {
    documentId: draft.id,
    generation,
    revision,
    pathname,
    markdown: draft.markdown,
    encoding: toPlainValue((draft.encoding ?? 'utf8') as DraftCommitInput['encoding']),
    lineEnding: draft.lineEnding ?? 'lf',
    updatedAt: Date.now(),
    ...(typeof draft.filename === 'string' && draft.filename.length > 0
      ? { filename: draft.filename }
      : {}),
    ...(typeof draft.adjustLineEndingOnSave === 'boolean'
      ? { adjustLineEndingOnSave: draft.adjustLineEndingOnSave }
      : {}),
    ...(typeof draft.trimTrailingNewline === 'number'
      ? { trimTrailingNewline: draft.trimTrailingNewline }
      : {}),
    isSaved: !recoveredCopy && Boolean(draft.isSaved),
    ...(recoveredCopy ? { recoveredCopy } : {})
  }

  return Promise.resolve(
    invoke(SESSION_V2_CHANNELS.saveDraft, input, options) as Promise<DraftCommitResult | null>
  )
}

/**
 * Cancel pending/in-flight draft writes for a document (used when closing a saved tab).
 */
export const cancelDraftForTab = (
  documentId: string,
  expectedGeneration?: number
): void => {
  if (!documentId) return
  clearDraftTimer(documentId)
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return
  const generation = expectedGeneration ?? draftGenerationByTabId.get(documentId) ?? 0
  void Promise.resolve(
    invoke(SESSION_V2_CHANNELS.cancelDraft, documentId, generation)
  ).catch((err) => {
    console.error(`Failed to cancel V2 draft for ${documentId}`, err)
  })
}

/**
 * Purge any pre-existing plaintext draft once a document is encrypted or locked
 * as encrypted, checking generation under the main-process commit lock.
 */
export const clearEncryptedDraftForTab = async(
  documentId: string,
  expectedGeneration?: number
): Promise<boolean> => {
  if (!documentId) return false
  clearDraftTimer(documentId)
  restoredUnmodifiedDraftIds.delete(documentId)
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return false
  const generation = expectedGeneration ?? draftGenerationByTabId.get(documentId) ?? 0
  try {
    return Boolean(
      await Promise.resolve(
        invoke(SESSION_V2_CHANNELS.clearEncryptedDraft, documentId, generation)
      )
    )
  } catch (err) {
    console.error(`Failed to clear encrypted V2 draft for ${documentId}`, err)
    return false
  }
}

/**
 * Discard a document's draft under the main-process commit lock and record the
 * authoritative new generation so late old-cycle writes cannot resurrect it.
 */
export const discardDraftForTab = async(documentId: string): Promise<number | null> => {
  if (!documentId) return null
  clearDraftTimer(documentId)
  restoredUnmodifiedDraftIds.delete(documentId)
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return null

  const nextGeneration = (await invoke(SESSION_V2_CHANNELS.discardDraft, documentId)) as number | null
  if (typeof nextGeneration === 'number' && Number.isInteger(nextGeneration)) {
    draftGenerationByTabId.set(documentId, nextGeneration)
  }
  return nextGeneration
}

/**
 * Advance a reopened document's generation so late writes from the prior open
 * cycle cannot overwrite the reopened tab.
 */
export const reopenDraftForTab = async(documentId: string): Promise<number | null> => {
  if (!documentId) return null
  clearDraftTimer(documentId)
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return null

  const nextGeneration = (await invoke(SESSION_V2_CHANNELS.reopenDraft, documentId)) as number | null
  if (typeof nextGeneration === 'number' && Number.isInteger(nextGeneration)) {
    draftGenerationByTabId.set(documentId, nextGeneration)
  }
  return nextGeneration
}

/**
 * Invalidate a document's persisted draft after a successful disk save,
 * preserving any newer edit whose revision exceeds `savedRevision`.
 */
export const invalidateSavedDraftForTab = async(
  documentId: string,
  savedRevision: number,
  expectedGeneration?: number
): Promise<boolean> => {
  if (!documentId) return false
  const currentRevision = documentRevisionSnapshots.currentRevision(documentId)
  if (savedRevision >= currentRevision) {
    clearDraftTimer(documentId)
  }
  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return false

  if (restoredUnmodifiedDraftIds.has(documentId) && savedRevision >= currentRevision) {
    restoredUnmodifiedDraftIds.delete(documentId)
    // Bump main's in-memory generation away from the pre-restart draft file so
    // `invalidateSavedDraft` removes the old-generation draft even when savedRev < oldRev.
    await reopenDraftForTab(documentId).catch(() => null)
  }

  const generation = expectedGeneration ?? draftGenerationByTabId.get(documentId) ?? 0
  return Boolean(
    await Promise.resolve(
      invoke(SESSION_V2_CHANNELS.invalidateSavedDraft, documentId, savedRevision, generation)
    )
  )
}

const raceWithDeadline = async<T>(
  promise: Promise<T>,
  deadline: number
): Promise<{ timedOut: boolean; value?: T }> => {
  const remaining = Math.max(0, deadline - Date.now())
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false, value })),
      new Promise<{ timedOut: boolean }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), remaining)
      })
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Drain V2 session persistence before window close or app quit:
 * 1. Stops non-required debounced writes.
 * 2. Immediately commits the latest lightweight manifest.
 * 3. If `persistDirtyDrafts` is true, persists required dirty drafts in parallel.
 * 4. Calls `mt::session-v2::drain` within `budgetMs`.
 *
 * Never falls back to writing a whole-window V1 `update-buffer-state` snapshot.
 */
export const drainSessionV2 = async(options?: {
  budgetMs?: number
  requiredDocumentIds?: string[]
  persistDirtyDrafts?: boolean
}): Promise<boolean> => {
  const budgetMs = options?.budgetMs ?? DEFAULT_DRAIN_BUDGET_MS
  const persistDirtyDrafts = Boolean(options?.persistDirtyDrafts)
  const deadline = Date.now() + Math.max(0, budgetMs)

  const editorStore = useEditorStore()
  const requiredIds = new Set<string>(
    options?.requiredDocumentIds ??
      (persistDirtyDrafts
        ? editorStore.tabs
          .filter((tab) => !tab.isSaved && !tab.isEncrypted && !tab.isLocked)
          .map((tab) => tab.id)
        : [])
  )

  clearManifestTimer()
  clearAllDraftTimers(persistDirtyDrafts ? requiredIds : undefined)

  const manifestOutcome = await raceWithDeadline(commitSessionManifest(), deadline)
  if (manifestOutcome.timedOut || !manifestOutcome.value) {
    return false
  }

  let draftsOk = true
  if (persistDirtyDrafts && requiredIds.size > 0) {
    const savePromises = [...requiredIds].map((docId) =>
      saveDraftForTab(docId, { mustPersist: true }).catch((err) => {
        console.error(`Failed to drain V2 draft for ${docId}`, err)
        return null
      })
    )
    const draftsOutcome = await raceWithDeadline(Promise.all(savePromises), deadline)
    if (draftsOutcome.timedOut || !draftsOutcome.value) {
      draftsOk = false
    } else {
      draftsOk = draftsOutcome.value.every(
        (res) => res !== null && res.status === 'committed'
      )
    }
  }

  const invoke = getIpcInvoke()
  if (typeof invoke !== 'function') return draftsOk

  const remainingBudget = Math.max(0, deadline - Date.now())
  const drainOutcome = await raceWithDeadline(
    invoke(SESSION_V2_CHANNELS.drain, {
      budgetMs: remainingBudget,
      requiredDocumentIds: [...requiredIds]
    }) as Promise<DraftDrainResult | null>,
    deadline
  )
  if (drainOutcome.timedOut) return false
  const drainResult = drainOutcome.value
  if (!drainResult) return draftsOk

  const hasUnresolvedItems =
    (drainResult.timedOutIds?.length ?? 0) > 0 ||
    (drainResult.failedIds?.length ?? 0) > 0 ||
    (drainResult.pendingIds?.length ?? 0) > 0 ||
    (drainResult.skippedEncryptedIds?.length ?? 0) > 0

  return (
    draftsOk &&
    drainResult.manifestCommitted === true &&
    drainResult.completed !== false &&
    !hasUnresolvedItems
  )
}
