import bus from '../bus'
import { getUniqueId, deepClone } from '../util'
import listToTree, { type ListItem, type TreeNode } from '../util/listToTree'
import {
  createDocumentState,
  getOptionsFromState,
  getBlankFileState,
  defaultFileState
} from './help'
import notice from '../services/notification'
import {
  FileEncodingCommand,
  LineEndingCommand,
  QuickOpenCommand,
  TrailingNewlineCommand
} from '../commands'
import { isPlainTextDocumentPath } from '@shared/plainTextFiles'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { getRecoveredCopy, type RecoveredCopy } from '@shared/recoveredCopy'
import type { DraftCommitResult } from '@shared/types/ipc'
import { defineStore } from 'pinia'
import { confirmWithElMessageBox } from '../services/elementFeedback'
import { hasVisibleModalDialog } from '@/components/common/inputGuards'
import { h, markRaw } from 'vue'
import { usePreferencesStore } from './preferences'
import { useProjectStore } from './project'
import { useDocumentIntelligenceStore } from './documentIntelligence'
import { useRecentDocumentsStore } from './recentDocuments'
import { codeExecutionOutputs } from '../services/editor/codeExecutionOutputs'
import { DEFAULT_RIGHT_COLUMN, DEFAULT_SIDE_BAR_WIDTH, useLayoutStore } from './layout'
import { useMainStore } from '.'
import { t } from '../i18n'
import { documentRevisionSnapshots } from '../services/documentRevisionSnapshot'
import { imageInsertionCoordinator } from '../services/imageInsertionCoordinator'
import {
  cancelDraftForTab,
  clearEncryptedDraftForTab,
  commitSessionManifest,
  discardDraftForTab,
  drainSessionV2,
  getDraftGenerationForTab,
  invalidateSavedDraftForTab,
  reopenDraftForTab,
  saveDraftForTab,
  saveDraftSnapshot,
  scheduleDraftSave,
  scheduleSessionManifestCommit,
  seedRestoredDraftMetadata
} from './bufferedState'
import { AutosaveQueue, type AutosaveRequest } from './autosaveQueue'
import {
  evictLastPersistedViewState,
  extractLineColumnFromTab,
  pushNavigationLocation
} from '../services/navigation/viewStatePersistence'
import {
  createDocumentDurability,
  markDocumentDirty,
  markFileSaveFailed,
  markFileSaved,
  markRecoveryFailed,
  markRecoveryProtected,
  type DocumentDurabilityState
} from './documentDurability'
import {
  getTabIdsToCloseRight,
  insertTabByPosition,
  MAX_CLOSED_TABS,
  pushClosedTab,
  shouldRecordClosedTab
} from './tabsWorkflow'
import { buildTabLifecycle, type TabLifecycle } from './tabLifecycle'
import {
  ExternalReloadCoordinator,
  normalizeLineEndingsToLf
} from './externalReloadCoordinator'
import {
  deriveSaveStatus,
  isEncryptedExternalChange,
  type DerivedSaveStatus,
  type ExternalReloadRecord,
  type UnsavedCloseModalState
} from './saveStatus'

let activeReloadCoordinator: ExternalReloadCoordinator<FileChangePayload> | null = null
let readOnlyBlockedHintTimer: ReturnType<typeof setTimeout> | null = null
let externalSyncNoticeTimer: ReturnType<typeof setTimeout> | null = null
let readOnlyAndReloadBusRegistered = false
import type {
  IFileState,
  FileNotification,
  LineEnding,
  MarkdownDocument,
  PageOptions,
  TabOptions,
  UnsavedFile,
  WriteScopeMeta
} from '@shared/types/files'
import type { RenameRepairPathKind } from '@shared/types/documentIntelligence'
import type { AssetsRenameExecuteResult, AssetsRenameOpenTabInput } from '@shared/types/assetsRename'
import type { LinkRefactorUpdatedFile } from '@shared/types/linkRefactor'
import type {
  BatchReplaceOpenTabInput,
  BatchReplaceOpenTabUpdate
} from '@shared/types/batchReplace'
import { isLinkNavigationOriginCurrent } from '@shared/linkNavigationOrigin'
import { getExplicitEditorInteractionRevision } from '@/services/editorInteraction'
import { runAssetsGuardedRename } from '@/services/assetsRenameDialog'
import {
  openAssetsRenameRecoveryModal,
  shouldShowAssetsRenameRecoveryModal,
  showAssetsRenameConcurrentToast
} from '@/services/assetsRenameRecovery'
import type {
  EncryptionActionResult,
  EncryptDocumentResult,
  UnlockDocumentResult
} from '@shared/types/encryption'
import {
  isSaveConflictCode,
  normalizeSaveFailureDetail,
  resolveOpenedReadOnlyState,
  resolveReloadedReadOnlyState,
  type SaveFailureRecord,
  type TabReadOnlyReason
} from '../util/saveRecovery'

// ----------------------------------------------------------------------------
// Local helper types
// ----------------------------------------------------------------------------

interface TocItem extends ListItem {
  slug?: string
  githubSlug?: string
  content?: string
  lvl: number | null
}

type TocTreeNode = TreeNode<TocItem>

interface TocSlugIndexEntry {
  source: TocItem[]
  slugs: Set<string>
}

const tocSlugIndexes = new WeakMap<object, TocSlugIndexEntry>()

const getTocSlugIndex = (owner: object, toc: TocItem[]): Set<string> => {
  const cached = tocSlugIndexes.get(owner)
  if (cached?.source === toc) return cached.slugs

  const slugs = new Set<string>()
  for (const item of toc) {
    if (typeof item.slug === 'string' && item.slug.length > 0) slugs.add(item.slug)
  }
  tocSlugIndexes.set(owner, { source: toc, slugs })
  return slugs
}

export const isSameTocSnapshot = (left: TocItem[], right: TocItem[]): boolean => {
  if (left === right) return true
  if (left.length !== right.length) return false

  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]
    const b = right[index]
    if (
      a?.slug !== b?.slug ||
      a?.githubSlug !== b?.githubSlug ||
      a?.content !== b?.content ||
      a?.lvl !== b?.lvl ||
      a?.blockIndex !== b?.blockIndex
    ) {
      return false
    }
  }

  return true
}

interface RestoreWarning {
  tabId?: string | null
  pathname?: string
  msg: string
  showConfirm?: boolean
  style?: string
  exclusiveType?: string
}

interface PushTabNotificationPayload {
  tabId: string
  msg: string
  showConfirm?: boolean
  style?: string
  exclusiveType?: string
  action?: FileNotification['action']
  actions?: FileNotification['actions']
}

interface FileChangePayload {
  pathname: string
  data: {
    isMixedLineEndings?: boolean
    lineEnding?: LineEnding | string
    adjustLineEndingOnSave?: boolean
    trimTrailingNewline?: number
    encoding?: IFileState['encoding']
    markdown: string
    /**
     * Exact pre-normalization disk text for mixed-EOL restores so an unedited
     * re-save writes byte-for-byte identical mixed line endings without
     * mutating the editor's internal LF-normalized model.
     */
    rawMarkdown?: string
    filename: string
    isFileReadOnly?: boolean
    readOnlySource?: 'none' | 'os-readonly'
    readOnlyReason?: TabReadOnlyReason
    isEncrypted?: boolean
    isLocked?: boolean
  }
}

interface FormatLinkClickPayload {
  // muya's getLinkInfo yields `href: null` when the rendered link carries no
  // usable href (e.g. an unsupported protocol stripped by sanitizeHyperlink).
  data: { href: string | null; [key: string]: unknown }
  dirname: string
}

interface ExportPayload {
  type: string
  content?: string
  pageOptions?: PageOptions
  reuseLastPath?: boolean
  selfContained?: boolean
  blockRemoteImages?: boolean
}

interface AutoSavePayload {
  id: string
  revision: number
  filename: string
  pathname: string
  markdown: string
  options: ReturnType<typeof getOptionsFromState>
}

interface ContentChangePayload {
  id: string
  markdown: string
  revision?: number
  wordCount?: IFileState['wordCount']
  cursor?: unknown
  muyaIndexCursor?: unknown
  history?: IFileState['history']
  toc?: TocItem[]
  blocks?: unknown
  preserveTrailingNewlines?: boolean
  skipAutoSave?: boolean
}

interface AffiliationEntry {
  type: string
  functionType?: string
  listType?: string
  listItemType?: string
  isLooseListItem?: boolean
  [key: string]: unknown
}

interface SelectionChange {
  start: {
    key: string
    offset: number
    block?: { text?: string; functionType?: string }
    type?: string
  }
  end: { key: string; offset: number; block?: { functionType?: string }; type?: string }
  affiliation?: AffiliationEntry[]
  hasFrontMatter?: boolean
}

interface SelectionFormat {
  type: string
  [key: string]: unknown
}

interface ProjectStoreLike {
  projectTree: { pathname?: string } | null
}

// ----------------------------------------------------------------------------
// State shape
// ----------------------------------------------------------------------------

export interface EditorState {
  currentFile: IFileState | null
  tabs: IFileState[]
  pendingUntitledRecoveries: UntitledRecoveryDraft[]
  tabIdToIndex: Record<string, number>
  durabilityByTabId: Record<string, DocumentDurabilityState>
  tabLifecycle: Record<string, TabLifecycle>
  tabActivationOrder: string[]
  pinnedTabIds: string[]
  closedTabs: ClosedTabState[]
  retainedRecoveryTabs: ClosedTabState[]
  listToc: TocItem[]
  toc: TocTreeNode[]
  activeTocSlug: string | null
  headingCollapseBySlug: Record<string, { collapsed: boolean; collapsible: boolean }>
  batchReplaceProtectedTabIds: Record<string, number>
  readOnlyBlockedHintTabId: string | null
  saveFailureByTabId: Record<string, SaveFailureRecord>
  autosavePausedByTabId: Record<string, boolean>
  savingByTabId: Record<string, boolean>
  lastSavedAtByTabId: Record<string, number>
  unlinkedTabIds: Record<string, boolean>
  lastExternalReloadByTabId: Record<string, ExternalReloadRecord>
  unsavedCloseModalState: UnsavedCloseModalState | null
  activeSaveFailureModalTabId: string | null
  saveFailureModalFocusTick: number
  activeCloseGuardTabId: string | null
  saveFailureModalQueue: string[]
  temporarilyAllowedRemoteImageTabs: Record<string, boolean>
  blockedRemoteImagesByTab: Record<string, Array<{ src: string; alt?: string; host: string }>>
  dismissedRemoteImageBannerByTab: Record<string, boolean>
  externalSyncNotice: {
    tabId: string
    pathname: string
    filename: string
    snapshotId: string | null
    baselineMarkdown?: string
    reloadedAt?: number
  } | null
}

export type UntitledRecoveryDraft = BufferedTabState & {
  originalIndex: number
}

export type ClosedTabState = Pick<
  IFileState,
  | 'id'
  | 'filename'
  | 'pathname'
  | 'markdown'
  | 'isSaved'
  | 'encoding'
  | 'lineEnding'
  | 'adjustLineEndingOnSave'
  | 'trimTrailingNewline'
  | 'cursor'
  | 'scrollTop'
> & {
  pinned: boolean
  recoveredCopy?: RecoveredCopy
  isEncrypted?: boolean
  isLocked?: boolean
}

const MAX_RETAINED_RECOVERY_TABS = 10

const cloneEditorValue = <T>(value: T): T => {
  if (value == null) return value
  try {
    return deepClone(value)
  } catch {
    return value
  }
}

const CLOSE_FLUSH_TIMEOUT_MS = 2000

interface CloseGuardSnapshot {
  windowGeneration: number | null
  revisions: Map<string, number>
}

const sendCloseWindow = (hotExitPreserve = false): void => {
  const payload: { hotExitPreserve?: boolean; windowGeneration?: number } = {}
  if (hotExitPreserve) payload.hotExitPreserve = true
  if (activeWindowGeneration !== null) payload.windowGeneration = activeWindowGeneration
  if (Object.keys(payload).length > 0) {
    window.electron.ipcRenderer.send('mt::close-window', payload)
  } else {
    window.electron.ipcRenderer.send('mt::close-window')
  }
}

const sendCloseWindowAborted = (): void => {
  window.electron?.ipcRenderer?.send?.('mt::close-window-aborted')
}

const captureCloseGuardSnapshot = (tabs: readonly IFileState[]): CloseGuardSnapshot => ({
  windowGeneration: activeWindowGeneration,
  revisions: new Map(tabs.map((tab) => [tab.id, getDocumentRevision(tab.id)]))
})

const hasCloseGuardChanged = (
  tabs: readonly IFileState[],
  snapshot: CloseGuardSnapshot,
  options?: { allowUnsaved?: boolean }
): boolean => {
  if (activeWindowGeneration !== snapshot.windowGeneration) return true
  for (const tab of tabs) {
    const prevRev = snapshot.revisions.get(tab.id)
    if (prevRev === undefined || getDocumentRevision(tab.id) !== prevRev) {
      return true
    }
    if (!options?.allowUnsaved && !tab.isSaved) {
      return true
    }
  }
  return false
}

const STALE_REOPEN_RETRY_MS = 5000
const staleReopenAttemptedAt = new Map<string, number>()

const isSameEditorPath = (a?: string, b?: string): boolean => {
  if (!a || !b) return false
  const fileUtils =
    typeof window !== 'undefined'
      ? (window as { fileUtils?: { isSamePathSync?: (x?: string, y?: string) => boolean } }).fileUtils
      : undefined
  if (typeof fileUtils?.isSamePathSync === 'function') {
    return fileUtils.isSamePathSync(a, b)
  }
  return a === b
}

const pruneExpiredStaleReopens = (now: number): void => {
  for (const [entryPath, ts] of staleReopenAttemptedAt.entries()) {
    if (now - ts >= STALE_REOPEN_RETRY_MS) {
      staleReopenAttemptedAt.delete(entryPath)
    }
  }
}

const hasRecentStaleReopen = (filePath: string, now: number): boolean => {
  pruneExpiredStaleReopens(now)
  for (const entryPath of staleReopenAttemptedAt.keys()) {
    if (isSameEditorPath(entryPath, filePath)) return true
  }
  return false
}

const clearStaleReopen = (filePath: string): void => {
  for (const entryPath of staleReopenAttemptedAt.keys()) {
    if (isSameEditorPath(entryPath, filePath)) {
      staleReopenAttemptedAt.delete(entryPath)
    }
  }
}

const flushBufferedStateBeforeClose = async(
  getTabs: () => readonly IFileState[]
): Promise<void> => {
  const snapshot = captureCloseGuardSnapshot(getTabs())
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let committed = false
  try {
    const flushPromise = drainSessionV2({
      budgetMs: 1500,
      requiredDocumentIds: [],
      persistDirtyDrafts: false
    })
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error(`Timed out flushing buffered state after ${CLOSE_FLUSH_TIMEOUT_MS}ms`))
      }, CLOSE_FLUSH_TIMEOUT_MS)
    })
    committed = (await Promise.race([flushPromise, timeoutPromise])) === true
  } catch (err) {
    console.error('Failed to update buffered state before closing', err)
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId)
    }
    if (hasCloseGuardChanged(getTabs(), snapshot)) {
      if (activeWindowGeneration === snapshot.windowGeneration) {
        void commitSessionManifest()
      }
      sendCloseWindowAborted()
    } else if (committed) {
      sendCloseWindow()
    } else {
      sendCloseWindowAborted()
    }
  }
}

const nextDocumentRevision = (id: string): number =>
  documentRevisionSnapshots.advanceContentRevision(id)

const getDocumentRevision = (id: string): number => documentRevisionSnapshots.currentRevision(id)

const preservedMixedEolByTabId = new Map<
  string,
  { revision: number; lfMarkdown: string; rawMarkdown: string }
>()

let activeWindowGeneration: number | null = null
let activeWindowInstanceId = ''
let tabInstanceSeq = 0
let writeRequestSeq = 0
let writeOpSeq = 0
const tabWriteIdentityById = new Map<string, { windowGeneration: number; tabInstanceId: string }>()
const issuedWriteRequestIdsByTab = new Map<string, Set<string>>()
const lastCommittedPathOpByTab = new Map<string, { opSeq: number; requestId?: string }>()
const lastSaveFailureByTab = new Map<string, { opSeq?: number; requestSeq?: number; revision: number }>()
const tabBaseFileVersionById = new Map<string, number>()

const recordObservedBaseFileVersion = (
  tabId: string,
  pathname: string | undefined,
  version: number | undefined,
  reset: boolean,
  diskDigest?: string
): void => {
  if (!tabId || !pathname) {
    return
  }
  const hasValidVersion =
    typeof version === 'number' && Number.isSafeInteger(version) && version >= 0
  const hasValidDigest = typeof diskDigest === 'string' && /^[0-9a-f]{64}$/i.test(diskDigest)
  if (!hasValidVersion && !hasValidDigest && !reset) {
    return
  }
  if (hasValidVersion && (reset || !tabBaseFileVersionById.has(tabId))) {
    tabBaseFileVersionById.set(tabId, version)
  }
  const identity = ensureTabWriteIdentity(tabId)
  if (identity) {
    window.electron.ipcRenderer.send('mt::observe-document-version', {
      id: tabId,
      pathname,
      ...(hasValidVersion ? { version } : {}),
      reset,
      ...(hasValidDigest ? { diskDigest } : {}),
      writeMeta: {
        windowGeneration: identity.windowGeneration,
        tabInstanceId: identity.tabInstanceId
      }
    })
  }
}

const parseWriteRequestSeq = (requestId: string | undefined): number | undefined => {
  if (!requestId) return undefined
  const match = /-(\d+)$/.exec(requestId)
  if (!match) return undefined
  const seq = Number(match[1])
  return Number.isSafeInteger(seq) && seq > 0 ? seq : undefined
}

const recordCommittedPathOpSeq = (
  tabId: string,
  opSeq: number | undefined,
  requestId?: string
): void => {
  if (!tabId || typeof opSeq !== 'number' || !Number.isSafeInteger(opSeq) || opSeq <= 0) return
  const prev = lastCommittedPathOpByTab.get(tabId)
  if (!prev || opSeq > prev.opSeq) {
    lastCommittedPathOpByTab.set(tabId, { opSeq, ...(requestId ? { requestId } : {}) })
  }
}

const isPathOpSeqStale = (
  tabId: string,
  opSeq: number | undefined,
  options?: {
    rejectEqual?: boolean
    rejectMissingWhenCommitted?: boolean
    allowSameRequestId?: string
  }
): boolean => {
  const committed = lastCommittedPathOpByTab.get(tabId)
  const committedSeq = committed?.opSeq ?? 0
  if (typeof opSeq === 'number' && Number.isSafeInteger(opSeq) && opSeq > 0) {
    if (opSeq < committedSeq) return true
    if (opSeq === committedSeq) {
      if (
        options?.allowSameRequestId &&
        committed?.requestId &&
        committed.requestId === options.allowSameRequestId
      ) {
        return false
      }
      return Boolean(options?.rejectEqual)
    }
    return false
  }
  return options?.rejectMissingWhenCommitted === true && committedSeq > 0
}

const isBasePathOpSeqStale = (tabId: string, writeMeta?: WriteScopeMeta): boolean => {
  const committedSeq = lastCommittedPathOpByTab.get(tabId)?.opSeq ?? 0
  if (committedSeq === 0) return false
  if (typeof writeMeta?.opSeq === 'number' && Number.isSafeInteger(writeMeta.opSeq) && writeMeta.opSeq > 0) {
    return writeMeta.opSeq < committedSeq
  }
  if (typeof writeMeta?.basePathOpSeq === 'number' && Number.isSafeInteger(writeMeta.basePathOpSeq)) {
    return writeMeta.basePathOpSeq < committedSeq
  }
  return true
}

const isReceiptOlderThanSaveFailure = (
  tabId: string,
  revision: number,
  writeMeta: WriteScopeMeta | undefined,
  activeFailure: unknown
): boolean => {
  if (!activeFailure) return false
  const failure = lastSaveFailureByTab.get(tabId)
  if (!failure) return false
  if (revision > failure.revision) return false
  if (
    typeof writeMeta?.opSeq === 'number' &&
    Number.isSafeInteger(writeMeta.opSeq) &&
    writeMeta.opSeq > 0 &&
    typeof failure.opSeq === 'number' &&
    failure.opSeq > 0
  ) {
    return writeMeta.opSeq < failure.opSeq
  }
  const incomingReqSeq = parseWriteRequestSeq(writeMeta?.requestId)
  if (incomingReqSeq !== undefined && failure.requestSeq !== undefined) {
    return incomingReqSeq < failure.requestSeq
  }
  return false
}

const recordIssuedWriteRequestId = (tabId: string, requestId: string): void => {
  if (!tabId || !requestId) return
  let issued = issuedWriteRequestIdsByTab.get(tabId)
  if (!issued) {
    issued = new Set<string>()
    issuedWriteRequestIdsByTab.set(tabId, issued)
  }
  issued.add(requestId)
}

const consumeIssuedWriteRequestId = (tabId: string, requestId: string | undefined): void => {
  if (!tabId || !requestId) return
  const issued = issuedWriteRequestIdsByTab.get(tabId)
  if (!issued) return
  issued.delete(requestId)
  if (issued.size === 0) {
    issuedWriteRequestIdsByTab.delete(tabId)
  }
}

interface PendingCloseTx {
  requestId: string
  windowGeneration: number | null
  tabs: Map<string, { tabInstanceId?: string; revision: number }>
}

let pendingCloseWindowTx: PendingCloseTx | null = null
let pendingCloseTabsTx: PendingCloseTx | null = null

const releasePendingCloseTx = (tx: PendingCloseTx | null): void => {
  if (!tx) return
  for (const tabId of tx.tabs.keys()) {
    consumeIssuedWriteRequestId(tabId, tx.requestId)
  }
}

export const getDocumentWriteTrackerStats = () => {
  let issuedWriteRequestIdsCount = 0
  for (const issued of issuedWriteRequestIdsByTab.values()) {
    issuedWriteRequestIdsCount += issued.size
  }
  return {
    tabIdentityCount: tabWriteIdentityById.size,
    issuedWriteRequestIdsCount,
    lastCommittedPathOpCount: lastCommittedPathOpByTab.size,
    hasPendingCloseWindowTx: pendingCloseWindowTx !== null,
    hasPendingCloseTabsTx: pendingCloseTabsTx !== null
  }
}

const setActiveWindowWriteGeneration = (
  generation: number,
  windowInstanceId?: string
): void => {
  activeWindowGeneration = generation
  activeWindowInstanceId =
    typeof windowInstanceId === 'string' && windowInstanceId
      ? windowInstanceId
      : `w-g${generation}`
  writeOpSeq = 0
  tabWriteIdentityById.clear()
  issuedWriteRequestIdsByTab.clear()
  lastCommittedPathOpByTab.clear()
  lastSaveFailureByTab.clear()
  tabBaseFileVersionById.clear()
  pendingCloseWindowTx = null
  pendingCloseTabsTx = null
}

const ensureTabWriteIdentity = (
  tabId: string
): { windowGeneration: number; tabInstanceId: string } | undefined => {
  if (!tabId) return undefined
  const existing = tabWriteIdentityById.get(tabId)
  if (existing) return existing
  if (activeWindowGeneration === null) return undefined
  const created = {
    windowGeneration: activeWindowGeneration,
    tabInstanceId: `${activeWindowInstanceId || `w-g${activeWindowGeneration}`}-t${++tabInstanceSeq}`
  }
  tabWriteIdentityById.set(tabId, created)
  return created
}

const takeTabWriteIdentity = (
  tabId: string
): { windowGeneration: number; tabInstanceId: string } | undefined => {
  const identity = ensureTabWriteIdentity(tabId)
  tabWriteIdentityById.delete(tabId)
  issuedWriteRequestIdsByTab.delete(tabId)
  lastCommittedPathOpByTab.delete(tabId)
  lastSaveFailureByTab.delete(tabId)
  tabBaseFileVersionById.delete(tabId)
  return identity
}

const nextWriteRequestId = (tabId: string, prefix: string): string =>
  `${prefix}-${activeWindowGeneration ?? 0}-${tabId}-${++writeRequestSeq}`

const buildTabWriteMeta = (
  tabId: string,
  prefix: string,
  options?: { includeOpSeq?: boolean }
): WriteScopeMeta | undefined => {
  const identity = ensureTabWriteIdentity(tabId)
  if (!identity) return undefined
  const requestId = nextWriteRequestId(tabId, prefix)
  recordIssuedWriteRequestId(tabId, requestId)
  const baseFileVersion = tabBaseFileVersionById.get(tabId)
  return {
    windowGeneration: identity.windowGeneration,
    tabInstanceId: identity.tabInstanceId,
    requestId,
    ...(options?.includeOpSeq
      ? { opSeq: ++writeOpSeq }
      : { basePathOpSeq: lastCommittedPathOpByTab.get(tabId)?.opSeq ?? 0 }),
    ...(baseFileVersion !== undefined ? { baseFileVersion } : {})
  }
}

const isReceiptCurrentForTab = (
  tabId: string,
  writeMeta?: WriteScopeMeta,
  options?: { allowUnboundWhenLegacy?: boolean }
): boolean => {
  if (activeWindowGeneration !== null) {
    if (!writeMeta || typeof writeMeta.windowGeneration !== 'number') {
      return false
    }
    if (writeMeta.windowGeneration !== activeWindowGeneration) {
      return false
    }
  } else if (
    writeMeta?.windowGeneration !== undefined &&
    typeof writeMeta.windowGeneration !== 'number'
  ) {
    return false
  }

  const bound = tabWriteIdentityById.get(tabId)
  if (bound) {
    if (activeWindowGeneration !== null && (!writeMeta?.tabInstanceId || writeMeta.tabInstanceId !== bound.tabInstanceId)) {
      return false
    }
    if (writeMeta?.tabInstanceId !== undefined && writeMeta.tabInstanceId !== bound.tabInstanceId) {
      return false
    }
  } else if (activeWindowGeneration !== null && writeMeta?.tabInstanceId !== undefined) {
    // Receipt targets a closed or unknown tab instance.
    return false
  }

  if (options?.allowUnboundWhenLegacy === false && !writeMeta) {
    return false
  }
  return true
}

const restoreEditorFocusAfterSaveCancel = (
  tabId: string,
  writeMeta: WriteScopeMeta | undefined,
  isActiveTab: () => boolean,
  hasActiveSaveFailureModal: () => boolean
): void => {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return
  }
  const canRestore = (checkWindowFocus: boolean): boolean => {
    if (!isReceiptCurrentForTab(tabId, writeMeta)) return false
    if (!isActiveTab()) return false
    if (hasActiveSaveFailureModal()) return false
    if (hasVisibleModalDialog()) return false
    if (
      checkWindowFocus &&
      (typeof document === 'undefined' || typeof document.hasFocus !== 'function' || !document.hasFocus())
    ) {
      return false
    }
    return true
  }
  if (!canRestore(false)) {
    return
  }
  window.requestAnimationFrame(() => {
    if (!canRestore(true)) {
      return
    }
    bus.emit('editor-focus')
  })
}

const isRequestIdCurrentForInFlight = (
  tabId: string,
  inFlight: AutosaveRequest | null,
  writeMeta?: WriteScopeMeta
): boolean => {
  if (activeWindowGeneration !== null) {
    if (typeof writeMeta?.requestId !== 'string' || !writeMeta.requestId) {
      return false
    }
  }
  if (inFlight?.requestId !== undefined) {
    return typeof writeMeta?.requestId === 'string' && writeMeta.requestId === inFlight.requestId
  }
  if (activeWindowGeneration !== null && writeMeta?.requestId) {
    return issuedWriteRequestIdsByTab.get(tabId)?.has(writeMeta.requestId) === true
  }
  return true
}

const isCloseMetaCurrent = (
  closeMeta: WriteScopeMeta | undefined,
  pending: PendingCloseTx | null
): boolean => {
  if (activeWindowGeneration !== null) {
    if (!closeMeta || typeof closeMeta.windowGeneration !== 'number') {
      return false
    }
    if (closeMeta.windowGeneration !== activeWindowGeneration) {
      return false
    }
  }
  if (pending) {
    if (pending.windowGeneration !== null && closeMeta?.windowGeneration !== pending.windowGeneration) {
      return false
    }
    if (closeMeta?.requestId !== undefined && closeMeta.requestId !== pending.requestId) {
      return false
    }
    if (activeWindowGeneration !== null && !closeMeta?.requestId) {
      return false
    }
  }
  return true
}

const stampUnsavedFilesForTx = (
  unsavedFiles: UnsavedFile[],
  prefix: 'close-win' | 'close-tabs'
): { requestId: string; files: UnsavedFile[]; tx: PendingCloseTx } => {
  const requestId = `${prefix}-${activeWindowGeneration ?? 0}-${++writeRequestSeq}`
  const tabs = new Map<string, { tabInstanceId?: string; revision: number }>()
  const files = unsavedFiles.map((file) => {
    const identity = ensureTabWriteIdentity(file.id)
    const revision = file.revision ?? getDocumentRevision(file.id)
    tabs.set(file.id, {
      tabInstanceId: identity?.tabInstanceId,
      revision
    })
    if (identity) {
      recordIssuedWriteRequestId(file.id, requestId)
    }
    return {
      ...file,
      revision,
      ...(identity
        ? {
          writeMeta: {
            windowGeneration: identity.windowGeneration,
            tabInstanceId: identity.tabInstanceId,
            requestId,
            opSeq: ++writeOpSeq
          }
        }
        : {})
    }
  })
  return {
    requestId,
    files,
    tx: {
      requestId,
      windowGeneration: activeWindowGeneration,
      tabs
    }
  }
}

const sendCloseWindowConfirm = (unsavedFiles: UnsavedFile[]): void => {
  releasePendingCloseTx(pendingCloseWindowTx)
  const { requestId, files, tx } = stampUnsavedFilesForTx(unsavedFiles, 'close-win')
  pendingCloseWindowTx = tx
  if (activeWindowGeneration !== null) {
    window.electron.ipcRenderer.send('mt::close-window-confirm', files, requestId)
  } else {
    window.electron.ipcRenderer.send('mt::close-window-confirm', files)
  }
}

const sendSaveAndCloseTabs = (unsavedFiles: UnsavedFile[]): void => {
  releasePendingCloseTx(pendingCloseTabsTx)
  const { requestId, files, tx } = stampUnsavedFilesForTx(unsavedFiles, 'close-tabs')
  pendingCloseTabsTx = tx
  if (activeWindowGeneration !== null) {
    window.electron.ipcRenderer.send('mt::save-and-close-tabs', files, requestId)
  } else {
    window.electron.ipcRenderer.send('mt::save-and-close-tabs', files)
  }
}

const resolveSaveMarkdown = (tabId: string, fallback: string, revision?: number): string => {
  const preserved = preservedMixedEolByTabId.get(tabId)
  if (
    preserved &&
    preserved.lfMarkdown === fallback &&
    (revision === undefined || revision === preserved.revision)
  ) {
    return preserved.rawMarkdown
  }
  return fallback
}

const snapshotMarkdownForFile = (file: IFileState): string => {
  const revision = getDocumentRevision(file.id)
  const markdown = documentRevisionSnapshots.readMarkdown(file.id, revision) ?? file.markdown
  return resolveSaveMarkdown(file.id, markdown, revision)
}

const autosaveQueue = new AutosaveQueue({
  onDiscard: (request: AutosaveRequest) => {
    consumeIssuedWriteRequestId(request.id, request.requestId)
  },
  send: (request: AutosaveRequest) => {
    const writeMeta =
      request.windowGeneration !== undefined ||
      request.tabInstanceId !== undefined ||
      request.requestId !== undefined ||
      request.basePathOpSeq !== undefined
        ? {
          windowGeneration: request.windowGeneration,
          tabInstanceId: request.tabInstanceId,
          requestId: request.requestId,
          ...(request.basePathOpSeq !== undefined ? { basePathOpSeq: request.basePathOpSeq } : {})
        }
        : undefined
    if (writeMeta) {
      window.electron.ipcRenderer.send(
        'mt::response-file-save',
        request.id,
        request.filename,
        request.pathname,
        request.markdown,
        deepClone(request.options),
        request.defaultPath ?? '',
        request.revision,
        writeMeta
      )
      return
    }
    window.electron.ipcRenderer.send(
      'mt::response-file-save',
      request.id,
      request.filename,
      request.pathname,
      request.markdown,
      deepClone(request.options),
      request.defaultPath ?? '',
      request.revision
    )
  }
})

export const useEditorStore = defineStore('editor', {
  state: (): EditorState => ({
    currentFile: null,
    tabs: [],
    pendingUntitledRecoveries: [],
    tabIdToIndex: {},
    durabilityByTabId: {},
    tabLifecycle: {},
    tabActivationOrder: [],
    pinnedTabIds: [],
    closedTabs: [],
    retainedRecoveryTabs: [],
    listToc: markRaw([]), // Used for equal check and for searching for the correct github-slug to jump to
    toc: markRaw([]),
    activeTocSlug: null,
    headingCollapseBySlug: {},
    batchReplaceProtectedTabIds: {},
    readOnlyBlockedHintTabId: null,
    saveFailureByTabId: {},
    autosavePausedByTabId: {},
    savingByTabId: {},
    lastSavedAtByTabId: {},
    unlinkedTabIds: {},
    lastExternalReloadByTabId: {},
    unsavedCloseModalState: null,
    activeSaveFailureModalTabId: null,
    saveFailureModalFocusTick: 0,
    activeCloseGuardTabId: null,
    saveFailureModalQueue: [],
    temporarilyAllowedRemoteImageTabs: {},
    blockedRemoteImagesByTab: {},
    dismissedRemoteImageBannerByTab: {},
    externalSyncNotice: null
  }),

  actions: {
    updateTabIdToIndex(): void {
      this.tabIdToIndex = this.tabs.reduce<Record<string, number>>((map, tab, index) => {
        map[tab.id] = index
        return map
      }, {})
    },

    SYNC_TAB_LIFECYCLE(): void {
      const snapshot = buildTabLifecycle({
        tabIds: this.tabs.map((tab) => tab.id),
        activeId: this.currentFile?.id ?? null,
        activationOrder: this.tabActivationOrder
      })
      this.tabActivationOrder = snapshot.activationOrder
      this.tabLifecycle = snapshot.byId
      const liveIds = new Set(this.tabs.map((tab) => tab.id))
      for (const [id, lifecycle] of Object.entries(snapshot.byId)) {
        documentRevisionSnapshots.setLifecycle(id, lifecycle)
      }
      documentRevisionSnapshots.prune(liveIds)
    },

    _recordClosedTab(file: IFileState): void {
      if (!shouldRecordClosedTab(file)) return
      const closedTab: ClosedTabState = {
        id: file.id,
        filename: file.filename,
        pathname: file.pathname,
        markdown: file.isEncrypted ? '' : file.markdown,
        isSaved: file.isEncrypted ? true : file.isSaved,
        encoding: cloneEditorValue(file.encoding),
        lineEnding: file.lineEnding,
        adjustLineEndingOnSave: file.adjustLineEndingOnSave,
        trimTrailingNewline: file.trimTrailingNewline,
        cursor: file.isEncrypted ? null : cloneEditorValue(file.cursor),
        scrollTop: file.isEncrypted ? 0 : file.scrollTop,
        pinned: this.pinnedTabIds.includes(file.id),
        ...(file.isEncrypted ? { isEncrypted: true, isLocked: true } : {})
      }
      this.closedTabs = pushClosedTab(this.closedTabs, closedTab, MAX_CLOSED_TABS)
      this._syncClosedTabsMenuState()
    },

    _syncClosedTabsMenuState(): void {
      if (typeof window !== 'undefined' && typeof window.electron?.ipcRenderer?.send === 'function') {
        window.electron.ipcRenderer.send('mt::window-closed-tabs-state', this.closedTabs.length > 0)
      }
    },

    _retainRecoveryTab(file: IFileState): void {
      if (file.isEncrypted) return
      const retained: ClosedTabState = {
        id: file.id,
        filename: file.filename,
        pathname: file.pathname,
        markdown: snapshotMarkdownForFile(file),
        isSaved: false,
        encoding: cloneEditorValue(file.encoding),
        lineEnding: file.lineEnding,
        adjustLineEndingOnSave: file.adjustLineEndingOnSave,
        trimTrailingNewline: file.trimTrailingNewline,
        cursor: cloneEditorValue(file.cursor),
        scrollTop: file.scrollTop,
        pinned: this.pinnedTabIds.includes(file.id),
        ...(file.recoveredCopy ? { recoveredCopy: cloneEditorValue(file.recoveredCopy) } : {})
      }
      this.retainedRecoveryTabs = [
        retained,
        ...this.retainedRecoveryTabs.filter((tab) => tab.id !== retained.id)
      ].slice(0, MAX_RETAINED_RECOVERY_TABS)
    },

    CREATE_BUFFERED_STATE(): ReturnType<typeof createBufferedEditorState> {
      // Source mode is a live window surface, but US05 persists it per document.
      // Capture the active tab's current surface at the persistence boundary so
      // exiting immediately after a mode toggle cannot write a stale tab value.
      if (this.currentFile) {
        this.currentFile.sourceCodeMode = usePreferencesStore().sourceCode
      }

      // US03 may temporarily keep protected untitled recoveries outside the
      // visible tab array. Reinsert them into their original positions before
      // serializing so crash recovery preserves the authoritative session order.
      const tabs = this.tabs.map(createBufferedTabState)
      const pending = [...this.pendingUntitledRecoveries].sort(
        (left, right) => left.originalIndex - right.originalIndex
      )
      for (const recovery of pending) {
        const { originalIndex, ...tab } = recovery
        tabs.splice(Math.min(originalIndex, tabs.length), 0, tab)
      }
      return createBufferedEditorState({ ...this.$state, tabs })
    },

    GET_DOCUMENT_REVISIONS(): Record<string, number> {
      return this.tabs.reduce<Record<string, number>>((revisions, tab) => {
        revisions[tab.id] = getDocumentRevision(tab.id)
        return revisions
      }, {})
    },

    ENSURE_DOCUMENT_DURABILITY(id: string): DocumentDurabilityState {
      const existing = this.durabilityByTabId[id]
      if (existing) return existing
      const tab = this.tabs.find((candidate) => candidate.id === id)
      const created = createDocumentDurability(getDocumentRevision(id), tab?.isSaved === true)
      this.durabilityByTabId[id] = created
      return created
    },

    MARK_RECOVERY_PERSISTED(revisions: Record<string, number>): void {
      for (const [id, revision] of Object.entries(revisions)) {
        if (!(id in this.tabIdToIndex)) continue
        this.durabilityByTabId[id] = markRecoveryProtected(
          this.ENSURE_DOCUMENT_DURABILITY(id),
          revision
        )
      }
    },

    MARK_RECOVERY_FAILED(revisions: Record<string, number>, error: unknown): void {
      for (const [id, revision] of Object.entries(revisions)) {
        if (!(id in this.tabIdToIndex)) continue
        const previous = this.ENSURE_DOCUMENT_DURABILITY(id)
        const next = markRecoveryFailed(previous, revision, error)
        this.durabilityByTabId[id] = next
        if (next.recoveryError && next.recoveryError !== previous.recoveryError) {
          this.pushTabNotification({
            tabId: id,
            msg: t('store.editor.errorWhileProtectingDraft', { msg: next.recoveryError }),
            style: 'crit',
            exclusiveType: 'recovery_write_failure'
          })
        }
      }
    },

    RESTORE_BUFFERED_STATE(state: unknown): void {
      const rawState = state as { editor?: unknown; project?: unknown; layout?: unknown } | null
      const editorInput = rawState?.editor ?? state
      const rawBaseVersionByOldId = new Map<string, number>()
      const rawDraftMetaByOldId = new Map<string, { draftGeneration?: number; draftRevision?: number }>()
      const rawTabs = (editorInput as { tabs?: unknown } | null)?.tabs
      if (Array.isArray(rawTabs)) {
        for (const rawTab of rawTabs) {
          const r = rawTab as {
            id?: unknown
            baseFileVersion?: unknown
            draftGeneration?: unknown
            draftRevision?: unknown
          }
          const id = r?.id
          const ver = r?.baseFileVersion
          if (typeof id === 'string' && typeof ver === 'number' && Number.isSafeInteger(ver) && ver >= 0) {
            rawBaseVersionByOldId.set(id, ver)
          }
          if (typeof id === 'string' && id.length > 0) {
            const meta: { draftGeneration?: number; draftRevision?: number } = {}
            if (typeof r?.draftGeneration === 'number' && Number.isInteger(r.draftGeneration) && r.draftGeneration >= 0) {
              meta.draftGeneration = r.draftGeneration
            }
            if (typeof r?.draftRevision === 'number' && Number.isInteger(r.draftRevision) && r.draftRevision >= 0) {
              meta.draftRevision = r.draftRevision
            }
            if (meta.draftGeneration !== undefined || meta.draftRevision !== undefined) {
              rawDraftMetaByOldId.set(id, meta)
            }
          }
        }
      }
      const bufferedEditorState = createBufferedEditorState(editorInput)
      if (!bufferedEditorState) {
        console.error('RESTORE_BUFFERED_STATE: Invalid editor buffer state.')
        return
      }

      const preferencesStore = usePreferencesStore()
      const rawHotExit =
        (editorInput as { hotExitAutoRestore?: unknown } | null)?.hotExitAutoRestore ??
        (rawState as { hotExitAutoRestore?: unknown } | null)?.hotExitAutoRestore
      const hotExitAutoRestore =
        typeof rawHotExit === 'boolean' ? rawHotExit : preferencesStore.hotExitEnabled === true

      // US-02 owns how recovery candidates are surfaced. Feed US-01 retained
      // drafts into the same classification path instead of restoring them
      // through a parallel tab path. A snapshot taken just before retain-close
      // may contain the same document in both collections, so de-duplicate by id.
      const openTabIds = new Set(bufferedEditorState.tabs.map((tab) => tab.id))
      const restoredById = new Map(bufferedEditorState.tabs.map((tab) => [tab.id, tab]))
      for (const retained of bufferedEditorState.retainedRecoveryTabs) {
        if (!restoredById.has(retained.id)) restoredById.set(retained.id, retained)
      }

      const pendingUntitledRecoveries: UntitledRecoveryDraft[] = []
      const visibleBufferedTabs: BufferedTabState[] = []
      ;[...restoredById.values()].forEach((tab, originalIndex) => {
        if (tab.isEncrypted) {
          visibleBufferedTabs.push({
            ...tab,
            markdown: '',
            isSaved: true,
            cursor: null,
            muyaIndexCursor: null
          })
          return
        }
        const isRetainedOnly = !openTabIds.has(tab.id)
        const isRecoveredCopy = !tab.pathname && Boolean(getRecoveredCopy(tab.recoveredCopy))
        if (!tab.pathname && !tab.isSaved && !isRecoveredCopy && (isRetainedOnly || !hotExitAutoRestore)) {
          pendingUntitledRecoveries.push({ ...tab, originalIndex })
        } else {
          visibleBufferedTabs.push(tab)
        }
      })

      const oldIdToNewId: Record<string, string> = {}
      const usedTabIds = new Set<string>()
      const restoredDraftMeta: Array<{ id: string; draftGeneration?: number; draftRevision?: number }> = []
      const tabs: IFileState[] = visibleBufferedTabs.map((tab) => {
        // Preserve stable document UUID across restarts when valid and unique.
        const stableId =
          typeof tab.id === 'string' && tab.id.length > 0 && !usedTabIds.has(tab.id)
            ? tab.id
            : undefined
        const fileState = createDocumentState(
          tab as unknown as Record<string, unknown>,
          stableId
        )
        usedTabIds.add(fileState.id)
        const draftMeta = rawDraftMetaByOldId.get(tab.id)
        if (draftMeta) {
          restoredDraftMeta.push({ id: fileState.id, ...draftMeta })
        }
        if (fileState.isEncrypted) {
          fileState.isLocked = true
          fileState.markdown = ''
          fileState.isSaved = true
        }
        if (!preferencesStore.restoreLayoutState) {
          // Outline expansion belongs to the restored window layout. Preserve
          // document-owned mode and viewport state, but start outline layout
          // from its default state when blank-layout startup is requested.
          fileState.tocCollapsedKeys = []
        }
        oldIdToNewId[tab.id] = fileState.id
        return fileState
      })
      if (restoredDraftMeta.length > 0) {
        seedRestoredDraftMetadata(restoredDraftMeta)
      }

      const currentFileId = bufferedEditorState.currentFileId
        ? oldIdToNewId[bufferedEditorState.currentFileId]
        : undefined
      const currentFile: IFileState | null =
        (currentFileId ? tabs.find((tab) => tab.id === currentFileId) : undefined) ?? tabs[0] ?? null

      const projectStore = useProjectStore()
      const layoutStore = useLayoutStore()

      projectStore.RESTORE_BUFFERED_STATE(rawState?.project)
      if (preferencesStore.restoreLayoutState) {
        layoutStore.RESTORE_BUFFERED_STATE(rawState?.layout)
      }
      this.$patch((s) => {
        s.tabs = tabs
        s.pendingUntitledRecoveries = pendingUntitledRecoveries
        s.currentFile = currentFile
        s.tabIdToIndex = {}
        s.durabilityByTabId = tabs.reduce<Record<string, DocumentDurabilityState>>(
          (states, tab) => {
            const initial = createDocumentDurability(0, tab.isSaved)
            states[tab.id] = tab.isSaved ? initial : markRecoveryProtected(initial, 0)
            return states
          },
          {}
        )
        s.tabLifecycle = {}
        s.tabActivationOrder = []
        const pinnedFromTabFlags = bufferedEditorState.pinnedTabIds
          .map((oldId) => oldIdToNewId[oldId] ?? oldId)
          .filter((id) => tabs.some((candidate) => candidate.id === id))
        const pinnedFromPathnames = bufferedEditorState.pinnedPathnames.reduce<string[]>(
          (ids, pathname) => {
            if (!pathname) return ids
            const tab = tabs.find(
              (candidate) =>
                candidate.pathname && window.fileUtils.isSamePathSync(candidate.pathname, pathname)
            )
            if (tab) ids.push(tab.id)
            return ids
          },
          []
        )
        s.pinnedTabIds = [...new Set([...pinnedFromTabFlags, ...pinnedFromPathnames])]
        s.closedTabs = []
        s.retainedRecoveryTabs = []
        s.listToc = markRaw([])
        s.toc = markRaw([])
        s.activeTocSlug = currentFile?.viewportAnchorSlug ?? null
      })

      this.updateTabIdToIndex()
      this.SYNC_TAB_LIFECYCLE()
      for (const [oldId, newId] of Object.entries(oldIdToNewId)) {
        const baseVer = rawBaseVersionByOldId.get(oldId)
        const restoredTab = tabs.find((candidate) => candidate.id === newId)
        if (baseVer !== undefined && restoredTab?.pathname) {
          recordObservedBaseFileVersion(newId, restoredTab.pathname, baseVer, false)
        }
      }
      window.DIRNAME = currentFile?.pathname ? window.path.dirname(currentFile.pathname) : ''
      this.UPDATE_LINE_ENDING_MENU()
      this.UPDATE_ENCRYPTION_MENU()
      this._syncClosedTabsMenuState()
      if (currentFile) {
        const restoredSourceMode = isPlainTextDocumentPath(currentFile.pathname)
          ? true
          : typeof currentFile.sourceCodeMode === 'boolean'
            ? currentFile.sourceCodeMode
            : preferencesStore.sourceCodeModeEnabled
        currentFile.sourceCodeMode = restoredSourceMode
        preferencesStore.SET_MODE({ type: 'sourceCode', checked: restoredSourceMode })
        preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: restoredSourceMode })
      }
      const recentDocumentsStore = useRecentDocumentsStore()
      tabs.forEach((tab) => {
        if (tab.pathname) recentDocumentsStore.RECORD_FILE(tab.pathname)
      })

      for (const warning of bufferedEditorState.restoreWarnings) {
        if (warning.exclusiveType === 'draft_corrupted') {
          console.warn('Ignored legacy draft_corrupted restore warning:', warning.msg)
          continue
        }
        const restoredTabId = warning.tabId ? oldIdToNewId[warning.tabId] : null
        const tab = restoredTabId
          ? this.tabs.find((t) => t.id === restoredTabId)
          : this.tabs.find((t) =>
            window.fileUtils.isSamePathSync(t.pathname, warning.pathname ?? '')
          )

        if (!tab) continue

        this.pushTabNotification({
          tabId: tab.id,
          msg: warning.msg,
          showConfirm: warning.showConfirm,
          style: warning.style,
          exclusiveType: warning.exclusiveType
        })
      }
    },

    async RESTORE_UNTITLED_RECOVERY(recoveryId: string): Promise<string | null> {
      const recoveryIndex = this.pendingUntitledRecoveries.findIndex((item) => item.id === recoveryId)
      if (recoveryIndex === -1) return null

      const recovery = this.pendingUntitledRecoveries[recoveryIndex]
      if (!recovery) return null
      const filename = getBlankFileState(
        this.tabs,
        recovery.encoding.encoding,
        String(recovery.lineEnding),
        recovery.markdown
      ).filename
      const restored = createDocumentState({
        ...recovery,
        id: undefined,
        filename,
        pathname: '',
        isSaved: false
      })

      // B3: Persist the new draft FIRST with mustPersist before removing the
      // original recovery reference or committing the updated manifest.
      try {
        const persisted = await saveDraftSnapshot(restored, { mustPersist: true })
        if (persisted?.status !== 'committed') {
          return null
        }
      } catch (err) {
        console.error('Failed to persist restored untitled recovery draft', err)
        return null
      }

      const currentIndex = this.pendingUntitledRecoveries.findIndex((item) => item.id === recoveryId)
      if (currentIndex === -1) {
        void discardDraftForTab(restored.id).catch(() => null)
        return null
      }

      documentRevisionSnapshots.seedMarkdown(restored.id, 0, restored.markdown)
      this.pendingUntitledRecoveries.splice(currentIndex, 1)
      this.UPDATE_CURRENT_FILE(restored)
      bus.emit('file-loaded', {
        id: restored.id,
        markdown: restored.markdown,
        cursor: restored.cursor,
        contentAlreadyLoaded: true
      })
      await commitSessionManifest()
      return restored.id
    },

    async DISCARD_UNTITLED_RECOVERY(recoveryId: string): Promise<boolean> {
      const recoveryIndex = this.pendingUntitledRecoveries.findIndex((item) => item.id === recoveryId)
      if (recoveryIndex === -1) return false

      this.pendingUntitledRecoveries.splice(recoveryIndex, 1)
      await discardDraftForTab(recoveryId).catch(() => null)
      await commitSessionManifest()
      return true
    },

    async OPEN_RECOVERED_COPY(rawDraft: Record<string, unknown>): Promise<boolean> {
      const recoveredCopy = getRecoveredCopy(rawDraft.recoveredCopy)
      if (!recoveredCopy) return false

      const existing = this.tabs.find((tab) =>
        tab.recoveredCopy &&
        window.fileUtils.isSamePathSync(tab.recoveredCopy.pathname, recoveredCopy.pathname) &&
        tab.recoveredCopy.ordinal === recoveredCopy.ordinal
      )
      if (existing) {
        this.UPDATE_CURRENT_FILE(existing)
        return true
      }

      const restored = createDocumentState({
        ...rawDraft,
        pathname: '',
        isSaved: false,
        recoveredCopy
      })
      const persisted = await saveDraftSnapshot(restored, { mustPersist: true })
      if (persisted?.status !== 'committed') {
        void discardDraftForTab(restored.id).catch(() => null)
        return false
      }

      documentRevisionSnapshots.seedMarkdown(restored.id, 0, restored.markdown)
      this.UPDATE_CURRENT_FILE(restored)
      bus.emit('file-loaded', {
        id: restored.id,
        markdown: restored.markdown,
        cursor: restored.cursor,
        contentAlreadyLoaded: true
      })
      const manifestCommitted = await commitSessionManifest()
      if (!manifestCommitted) {
        this.FORCE_CLOSE_TAB(restored, true, { notifyMain: false })
        void discardDraftForTab(restored.id).catch(() => null)
        return false
      }
      return true
    },

    SWITCH_TO_RECOVERED_COPY_ORIGINAL(pathname: string): void {
      if (!pathname) return
      const existing = this.tabs.find((tab) =>
        tab.pathname && window.fileUtils.isSamePathSync(tab.pathname, pathname)
      )
      if (existing) {
        this.UPDATE_CURRENT_FILE(existing)
      } else {
        window.electron.ipcRenderer.send('mt::open-file', pathname, {})
      }
    },

    /**
     * Copies the specified heading's github-slug to the clipboard.
     * @param key The heading-id to copy.
     */
    copyGithubSlug(key: string): void {
      const item = this.listToc.find((i) => i.slug === key)

      if (item) {
        window.electron.clipboard.writeText(`#${item.githubSlug}`)
        notice.notify({
          title: t('store.editor.anchorLinkCopied'),
          type: 'primary',
          time: 2000,
          showConfirm: false
        })
      } else {
        console.warn(t('store.editor.tocItemNotFound', { key }))
      }
    },

    /**
     * Update scroll position for the currentFile
     */
    updateScrollPosition(id: string, scrollTop: number): void {
      if (!(id in this.tabIdToIndex)) {
        console.warn('updateScrollPosition: Cannot find tab index for id:', id)
        return
      }

      const tab = this.tabs[this.tabIdToIndex[id]]
      if (tab) {
        tab.scrollTop = scrollTop
      }
      scheduleSessionManifestCommit()
    },

    /**
     * Push a tab specific notification on stack that never disappears.
     */
    pushTabNotification(data: PushTabNotificationPayload): void {
      const defaultAction: FileNotification['action'] = () => {}
      const { tabId, msg } = data
      const action = data.action || defaultAction
      const showConfirm = data.showConfirm || false
      const style = data.style || 'info'
      // Whether only one notification should exist.
      const exclusiveType = data.exclusiveType || ''

      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab) {
        console.error(t('store.editor.tabNotFound'))
        return
      }

      const { notifications } = tab

      // Remove the old notification if only one should exist.
      if (exclusiveType) {
        const index = notifications.findIndex((n) => n.exclusiveType === exclusiveType)
        if (index >= 0) {
          // Reorder current notification
          notifications.splice(index, 1)
        }
      }

      // Push new notification on stack.
      notifications.push({
        msg,
        showConfirm,
        style,
        exclusiveType,
        action,
        ...(data.actions ? { actions: data.actions } : {})
      })
    },

    loadChange(change: FileChangePayload): void {
      const { tabs, currentFile } = this
      const { data, pathname } = change
      const {
        isMixedLineEndings,
        lineEnding,
        adjustLineEndingOnSave,
        trimTrailingNewline,
        encoding,
        markdown,
        filename
      } = data
      // Create a new document and update few entires later.
      const newFileState = createDocumentState({
        markdown,
        filename,
        pathname,
        encoding,
        lineEnding,
        adjustLineEndingOnSave,
        trimTrailingNewline
      })

      const tab = tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
      if (!tab) {
        // The tab may be closed in the meanwhile.
        console.error('loadChange: Cannot find tab in tab list.')
        notice.notify({
          title: t('store.editor.errorLoadingTabTitle'),
          message: t('store.editor.errorLoadingTabMessage'),
          type: 'error',
          time: 20000,
          showConfirm: false
        })
        return
      }

      // Backup few entries that we need to restore later.
      const oldId = tab.id
      const oldNotifications = tab.notifications
      // Preserve scroll & presentation locks across external reload so the editor stays put.
      const oldScrollTop = tab.scrollTop
      const oldIsReadOnly = Boolean(tab.isReadOnly)
      const oldReadOnlySource = tab.readOnlySource
      const oldReadOnlyReason = tab.readOnlyReason
      const oldSourceCodeMode = tab.sourceCodeMode
      const oldViewportAnchorSlug = tab.viewportAnchorSlug
      const oldScrollRatio = tab.scrollRatio
      let oldHistory: IFileState['history'] | null = null
      const histIndex = tab.history.index
      if (histIndex >= 0 && tab.history.stack.length >= 1) {
        const entry = tab.history.stack[histIndex]
        if (entry) {
          // Allow to restore the old document.
          oldHistory = {
            stack: [entry],
            index: 0
          }
        }

        // Free reference from array
        tab.history.index--
        tab.history.stack.pop()
      }

      if (data.isEncrypted && tab.isEncrypted && !tab.isLocked) {
        this._applyReloadedReadOnly(
          tab,
          {
            isReadOnly: oldIsReadOnly,
            readOnlySource: oldReadOnlySource,
            readOnlyReason: oldReadOnlyReason
          },
          data
        )
        return
      }

      // Update file content and restore some entries.
      Object.assign(tab, newFileState)
      tab.id = oldId
      tab.notifications = oldNotifications
      tab.scrollTop = oldScrollTop
      this._applyReloadedReadOnly(
        tab,
        {
          isReadOnly: oldIsReadOnly,
          readOnlySource: oldReadOnlySource,
          readOnlyReason: oldReadOnlyReason
        },
        data
      )
      tab.sourceCodeMode = oldSourceCodeMode
      tab.viewportAnchorSlug = oldViewportAnchorSlug
      tab.scrollRatio = oldScrollRatio
      // Disk reload replaces the authoritative content even when CodeMirror
      // suppresses its local change event. Give the new on-disk text a fresh
      // content revision immediately so no old derived snapshot can survive.
      tab.isMixedLineEndings = Boolean(isMixedLineEndings)
      preservedMixedEolByTabId.delete(oldId)
      const reloadRevision = nextDocumentRevision(oldId)
      documentRevisionSnapshots.seedMarkdown(oldId, reloadRevision, markdown)
      if (
        isMixedLineEndings &&
        typeof data.rawMarkdown === 'string' &&
        data.rawMarkdown.replace(/\r\n/g, '\n') === markdown
      ) {
        preservedMixedEolByTabId.set(oldId, {
          revision: reloadRevision,
          lfMarkdown: markdown,
          rawMarkdown: data.rawMarkdown
        })
      }
      const changeBaseFileVersion = (data as { baseFileVersion?: number }).baseFileVersion
      const changeDiskDigest = (data as { diskDigest?: string }).diskDigest
      const clearDiskBaseline = Boolean((data as { clearDiskBaseline?: boolean }).clearDiskBaseline)
      if (typeof changeBaseFileVersion === 'number' || typeof changeDiskDigest === 'string' || clearDiskBaseline) {
        recordObservedBaseFileVersion(oldId, pathname, changeBaseFileVersion, true, changeDiskDigest)
      }
      if (oldHistory) {
        tab.history = oldHistory
      }

      if (isMixedLineEndings && typeof lineEnding === 'string') {
        this.pushTabNotification({
          tabId: tab.id,
          msg: t('store.editor.mixedLineEndingsNormalized', {
            name: filename,
            lineEnding: lineEnding.toUpperCase()
          }),
          showConfirm: false,
          style: 'info',
          exclusiveType: ''
        })
      }

      // Reload the editor if the tab is currently opened.
      if (currentFile && window.fileUtils.isSamePathSync(pathname, currentFile.pathname)) {
        // save current state first
        this.currentFile = tab
        const { id, cursor, history, scrollTop } = tab // Should not use blocks history as this is loaded from disk
        bus.emit('file-changed', {
          id,
          markdown,
          // Never pass a non-null muyaIndexCursor on external reload so Source
          // mode restores scrollTargets instead of jumping to a stale offset.
          muyaIndexCursor: null,
          cursor,
          renderCursor: true,
          history,
          scrollTop,
          // External disk reload: the engine handler records the new content as a
          // single invertible undo boundary (replaceContent) instead of clearing
          // history (setContent), so the first undo restores the pre-reload doc.
          isReload: true
        })
      }
      void commitSessionManifest()
      if (tab.isSaved && pathname) {
        void invalidateSavedDraftForTab(tab.id, getDocumentRevision(tab.id))
      }
    },

    FORMAT_LINK_CLICK({ data, dirname }: FormatLinkClickPayload): void {
      // Check if the link starts with a #, that is a local anchor link.
      if (data.href && data.href[0] === '#') {
        const anchorSlug = data.href.substring(1)
        if (!anchorSlug) return

        // Find the block with the anchor slug from the TOC
        for (const item of this.listToc) {
          if (item.githubSlug === anchorSlug) {
            // Scroll to the corresponding element that matches this github-slug
            this.UPDATE_ACTIVE_TOC(item.slug ?? null)
            bus.emit('scroll-to-header', item.slug)
            return
          }
        }

        // Fall back to a non-heading target: a custom `<a id="...">` (or any
        // element with a matching id / validated data-anchor-id) rendered in the document.
        let anchorElement: HTMLElement | null = document.getElementById(anchorSlug)
        if (!anchorElement) {
          const candidates = document.querySelectorAll('[data-anchor-id]')
          for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i]
            if (candidate instanceof HTMLElement && candidate.getAttribute('data-anchor-id') === anchorSlug) {
              anchorElement = candidate
              break
            }
          }
        }
        if (anchorElement) {
          bus.emit('scroll-to-anchor-element', anchorElement)
        } else if (this.currentFile?.id) {
          bus.emit('navigate-document-fragment', {
            pathname: this.currentFile.pathname ?? '',
            documentId: this.currentFile.id,
            fragment: anchorSlug
          })
        }

        return
      }

      window.electron.ipcRenderer.send('mt::format-link-click', {
        data,
        dirname,
        sourceDocumentId: this.currentFile?.id,
        sourceRevision: this.currentFile ? getDocumentRevision(this.currentFile.id) : undefined,
        sourceInteractionRevision: getExplicitEditorInteractionRevision()
      })
    },

    LISTEN_SCREEN_SHOT(): void {
      window.electron.ipcRenderer.on('mt::screenshot-captured', (_, filePath) => {
        bus.emit('screenshot-captured', filePath)
      })
    },

    // image path auto complement
    ASK_FOR_IMAGE_AUTO_PATH(src: string): Promise<string[]> {
      if (!this.currentFile) return Promise.resolve([])
      const { pathname } = this.currentFile
      if (pathname) {
        let rs: (value: string[]) => void = () => {}
        const promise = new Promise<string[]>((resolve) => {
          rs = resolve
        })
        const id = getUniqueId()
        // Dynamic IPC channel — not part of the static IpcMainEventChannels contract.
        ;(
          window.electron.ipcRenderer.once as (
            channel: string,
            listener: (event: unknown, files: string[]) => void
          ) => void
        )(`mt::response-of-image-path-${id}`, (_: unknown, files: string[]) => {
          rs(files)
        })
        window.electron.ipcRenderer.send('mt::ask-for-image-auto-path', {
          pathname,
          src,
          id
        })
        return promise
      } else {
        return Promise.resolve([])
      }
    },

    SEARCH(value: IFileState['searchMatches']): void {
      if (!this.currentFile) return
      this.currentFile.searchMatches = deepClone(value) // deep clone to trigger state changes
    },

    SHOW_IMAGE_DELETION_URL(deletionUrl: string): void {
      notice
        .notify({
          title: t('store.editor.imageDeletionUrlTitle'),
          message: t('store.editor.imageDeletionUrlMessage', { url: deletionUrl }),
          showConfirm: true,
          time: 20000
        })
        .then(() => {
          window.electron.clipboard.writeText(deletionUrl)
        })
    },

    UPDATE_ENCRYPTION_MENU(): void {
      if (typeof window === 'undefined' || typeof window.electron?.ipcRenderer?.send !== 'function') {
        return
      }
      const { windowId } = window.inkiva?.env ?? { windowId: -1 }
      const tab = this.currentFile
      window.electron.ipcRenderer.send('mt::update-encryption-menu', windowId, {
        hasDocument: Boolean(tab),
        isEncrypted: Boolean(tab?.isEncrypted),
        isLocked: Boolean(tab?.isLocked)
      })
    },

    async ENCRYPT_TAB(tabId: string, password: string): Promise<EncryptDocumentResult> {
      const tab = this.tabs.find((item) => item.id === tabId) ?? this.currentFile
      if (!tab || !window.documentEncryption?.encryptDocument) {
        return { ok: false, reason: 'invalid-input', message: 'No active document.' }
      }
      if (this.currentFile?.id === tab.id) {
        this.flushActiveEditorForSave()
      }
      const revision = getDocumentRevision(tab.id)
      const expectedGeneration = getDraftGenerationForTab(tab.id)
      const markdown = documentRevisionSnapshots.readMarkdown(tab.id, revision) ?? tab.markdown
      const defaultPath = getRootFolderFromState(useProjectStore())
      const result = await window.documentEncryption.encryptDocument({
        tabId: tab.id,
        pathname: tab.pathname || null,
        filename: tab.filename,
        markdown,
        password,
        defaultPath,
        options: deepClone(getOptionsFromState(tab)),
        writeMeta: buildTabWriteMeta(tab.id, 'enc')
      })
      if (!result.ok) return result

      if (result.pathname && result.pathname !== tab.pathname) {
        tab.pathname = result.pathname
        tab.filename = result.filename || tab.filename
        if (this.currentFile?.id === tab.id) {
          window.DIRNAME = window.path.dirname(result.pathname)
        }
      }
      tab.markdown = markdown
      tab.isEncrypted = true
      tab.isLocked = false
      tab.isSaved = true
      this.CLEAR_SAVE_FAILURE_STATE(tab.id)
      this.UPDATE_ENCRYPTION_MENU()
      void clearEncryptedDraftForTab(tab.id, expectedGeneration)
      void commitSessionManifest()
      return result
    },

    async UNLOCK_TAB(tabId: string, password: string): Promise<UnlockDocumentResult> {
      const tab = this.tabs.find((item) => item.id === tabId)
      if (!tab || !tab.pathname || !window.documentEncryption?.unlockDocument) {
        return { ok: false, reason: 'invalid-input', message: 'Document path is missing.' }
      }
      const preferencesStore = usePreferencesStore()
      const result = await window.documentEncryption.unlockDocument({
        tabId: tab.id,
        pathname: tab.pathname,
        password,
        preferredEol: preferencesStore.endOfLine as LineEnding,
        autoGuessEncoding: preferencesStore.autoGuessEncoding,
        trimTrailingNewline: preferencesStore.trimTrailingNewline,
        autoNormalizeLineEndings: preferencesStore.autoNormalizeLineEndings,
        writeMeta: buildTabWriteMeta(tab.id, 'enc')
      })
      if (!result.ok || typeof result.markdown !== 'string') return result

      tab.markdown = result.markdown
      if (result.encoding) tab.encoding = result.encoding
      if (result.lineEnding) tab.lineEnding = result.lineEnding
      if (typeof result.adjustLineEndingOnSave === 'boolean') {
        tab.adjustLineEndingOnSave = result.adjustLineEndingOnSave
      }
      if (typeof result.trimTrailingNewline === 'number') {
        tab.trimTrailingNewline = result.trimTrailingNewline
      }
      tab.isMixedLineEndings = Boolean(result.isMixedLineEndings)
      tab.isEncrypted = true
      tab.isLocked = false
      tab.isSaved = true
      tab.history = { stack: [], index: -1 }
      tab.lastSavedHistoryId = 0
      const rev = nextDocumentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, rev, result.markdown)
      if (this.currentFile?.id === tab.id) {
        bus.emit('file-changed', {
          id: tab.id,
          markdown: result.markdown,
          cursor: tab.cursor,
          muyaIndexCursor: tab.muyaIndexCursor,
          renderCursor: true,
          history: tab.history,
          scrollTop: tab.scrollTop
        })
      }
      this.UPDATE_ENCRYPTION_MENU()
      void commitSessionManifest()
      return result
    },

    async CHANGE_TAB_PASSWORD(
      tabId: string,
      currentPassword: string,
      newPassword: string
    ): Promise<EncryptionActionResult> {
      const tab = this.tabs.find((item) => item.id === tabId)
      if (!tab || !tab.pathname || !window.documentEncryption?.changePassword) {
        return { ok: false, reason: 'invalid-input', message: 'Document path is missing.' }
      }
      if (this.currentFile?.id === tab.id) {
        this.flushActiveEditorForSave()
      }
      const revision = getDocumentRevision(tab.id)
      const markdown = documentRevisionSnapshots.readMarkdown(tab.id, revision) ?? tab.markdown
      const result = await window.documentEncryption.changePassword({
        tabId: tab.id,
        pathname: tab.pathname,
        currentPassword,
        newPassword,
        markdown,
        options: deepClone(getOptionsFromState(tab)),
        writeMeta: buildTabWriteMeta(tab.id, 'enc')
      })
      if (result.ok) {
        tab.isSaved = true
        this.CLEAR_SAVE_FAILURE_STATE(tab.id)
      }
      return result
    },

    async REMOVE_TAB_ENCRYPTION(
      tabId: string,
      currentPassword: string
    ): Promise<EncryptionActionResult> {
      const tab = this.tabs.find((item) => item.id === tabId)
      if (!tab || !tab.pathname || !window.documentEncryption?.removeEncryption) {
        return { ok: false, reason: 'invalid-input', message: 'Document path is missing.' }
      }
      if (this.currentFile?.id === tab.id) {
        this.flushActiveEditorForSave()
      }
      const revision = getDocumentRevision(tab.id)
      const markdown = documentRevisionSnapshots.readMarkdown(tab.id, revision) ?? tab.markdown
      const result = await window.documentEncryption.removeEncryption({
        tabId: tab.id,
        pathname: tab.pathname,
        currentPassword,
        markdown,
        options: deepClone(getOptionsFromState(tab)),
        writeMeta: buildTabWriteMeta(tab.id, 'enc')
      })
      if (result.ok) {
        tab.isEncrypted = false
        tab.isLocked = false
        tab.isSaved = true
        this.CLEAR_SAVE_FAILURE_STATE(tab.id)
        this.UPDATE_ENCRYPTION_MENU()
        void commitSessionManifest()
      }
      return result
    },

    async LOCK_ENCRYPTED_TAB(tabId?: string): Promise<boolean> {
      const tab =
        typeof tabId === 'string'
          ? this.tabs.find((item) => item.id === tabId)
          : this.currentFile
      if (!tab || !tab.isEncrypted || tab.isLocked) return false

      if (this.currentFile?.id === tab.id) {
        this.flushActiveEditorForSave()
      }

      if (!tab.isSaved) {
        try {
          await confirmWithElMessageBox(
            t('encryption.unsavedLockConfirm'),
            t('encryption.menu.lockNow'),
            {
              confirmButtonText: t('encryption.saveAndLock'),
              cancelButtonText: t('dialog.cancel'),
              type: 'warning'
            }
          )
        } catch {
          return false
        }
        this.FILE_SAVE(tab.id)
        const deadline = Date.now() + 5000
        while (!tab.isSaved && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 40))
        }
        if (!tab.isSaved) return false
      }

      const expectedGeneration = getDraftGenerationForTab(tab.id)
      autosaveQueue.cancel(tab.id)
      documentRevisionSnapshots.release(tab.id)
      await window.documentEncryption?.lockDocument({ tabId: tab.id, pathname: tab.pathname }).catch(() => false)

      tab.markdown = ''
      tab.history = { stack: [], index: -1 }
      tab.blocks = undefined
      tab.cursor = null
      tab.muyaIndexCursor = null
      tab.tocCollapsedKeys = []
      tab.isLocked = true
      tab.isSaved = true

      if (this.currentFile?.id === tab.id) {
        this.listToc = markRaw([])
        this.toc = markRaw([])
        this.activeTocSlug = null
        bus.emit('file-changed', {
          id: tab.id,
          markdown: '',
          cursor: null,
          muyaIndexCursor: null,
          renderCursor: false,
          history: tab.history,
          scrollTop: 0
        })
      }
      this.UPDATE_ENCRYPTION_MENU()
      void clearEncryptedDraftForTab(tab.id, expectedGeneration)
      void commitSessionManifest()
      return true
    },

    // We need to update line endings menu when changing tabs.
    UPDATE_LINE_ENDING_MENU(): void {
      if (!this.currentFile) return
      const { lineEnding } = this.currentFile
      if (lineEnding) {
        const { windowId } = window.inkiva?.env ?? { windowId: -1 }
        window.electron.ipcRenderer.send(
          'mt::update-line-ending-menu',
          windowId,
          lineEnding as LineEnding
        )
      }
    },

    // Flush any edit still queued in the engine's rAF batch into the active
    // tab's `currentFile` before its markdown is read to persist — otherwise an
    // edit made in the same frame as the read is silently dropped from the
    // written file (#3803), the way tab switching already guards (#2938). Safe
    // no-op when nothing is pending.
    flushActiveEditor(): void {
      bus.emit('flush-active-editor')
    },

    // Save only needs the newest persistence snapshot. The editor uses a
    // dedicated flush mode so derived word-count/block work stays off the
    // durable write's critical path while preserving #3803 same-frame edits.
    flushActiveEditorForSave(): void {
      bus.emit('flush-active-editor-for-save')
    },

    // A tab switch still needs the outgoing rAF edit to become durable, but a
    // full block snapshot would put Markdown serialization, history cloning,
    // and AST cloning on the click's synchronous path. The editor clears the
    // stale block cache and keeps the lightweight Markdown/history snapshot.
    flushActiveEditorForTabSwitch(): void {
      bus.emit('flush-active-editor-for-tab-switch')
    },

    GET_UNSAVED_FILES(): UnsavedFile[] {
      const projectStore = useProjectStore()
      const defaultPath = getRootFolderFromState(projectStore)
      return this.tabs
        .filter((file) => !file.isSaved)
        .map((file) => {
          const { id, filename, pathname } = file
          const identity = ensureTabWriteIdentity(id)
          const writeMeta = identity
            ? {
              windowGeneration: identity.windowGeneration,
              tabInstanceId: identity.tabInstanceId
            }
            : undefined
          return {
            id,
            filename,
            pathname,
            markdown: snapshotMarkdownForFile(file),
            options: deepClone(getOptionsFromState(file)),
            defaultPath,
            revision: getDocumentRevision(id),
            ...(writeMeta ? { writeMeta } : {})
          }
        })
    },

    FILE_SAVE(targetTabId?: string): void {
      this._dispatchTabSave('mt::response-file-save', targetTabId, false)
    },

    // need pass some data to main process when `save` menu item clicked
    LISTEN_FOR_SAVE(): void {
      window.electron.ipcRenderer.on('mt::editor-ask-file-save', () => {
        this.FILE_SAVE()
      })
      bus.on('mt::editor-ask-file-save', () => {
        this.FILE_SAVE()
      })
    },

    FILE_SAVE_AS(targetTabId?: string): void {
      this._dispatchTabSave('mt::response-file-save-as', targetTabId, true)
    },

    _dispatchTabSave(
      channel: 'mt::response-file-save' | 'mt::response-file-save-as',
      targetTabId: string | undefined,
      allowReadOnly: boolean
    ): void {
      const target =
        typeof targetTabId === 'string'
          ? this.tabs.find((t) => t.id === targetTabId)
          : this.currentFile
      if (!target || (!allowReadOnly && target.isReadOnly)) return
      if (this.currentFile?.id === target.id) {
        this.flushActiveEditorForSave()
      }
      const { id, filename, pathname } = target
      if (!id) return
      if (channel === 'mt::response-file-save' && this.IS_TAB_IN_SAVE_CONFLICT(id)) {
        autosaveQueue.cancel(id)
        target.isSaved = false
        this.autosavePausedByTabId[id] = true
        this.OPEN_SAVE_FAILURE_MODAL(id)
        return
      }
      this.savingByTabId[id] = true
      const options = deepClone(getOptionsFromState(target))
      const defaultPath = getRootFolderFromState(useProjectStore())
      const revision = getDocumentRevision(id)
      const markdown = resolveSaveMarkdown(
        id,
        documentRevisionSnapshots.readMarkdown(id, revision) ?? target.markdown,
        revision
      )
      const writeMeta = buildTabWriteMeta(
        id,
        channel === 'mt::response-file-save-as' ? 'saveas' : 'save',
        { includeOpSeq: channel === 'mt::response-file-save-as' || !pathname }
      )
      autosaveQueue.cancel(id)
      if (channel === 'mt::response-file-save' && pathname) {
        autosaveQueue.schedule(
          {
            id,
            revision,
            filename,
            pathname,
            markdown,
            options,
            defaultPath,
            trigger: 'manual',
            windowGeneration: writeMeta?.windowGeneration,
            tabInstanceId: writeMeta?.tabInstanceId,
            requestId: writeMeta?.requestId,
            basePathOpSeq: writeMeta?.basePathOpSeq
          },
          0
        )
        autosaveQueue.flush(id)
        return
      }
      const dispatchChannel = target.recoveredCopy ? 'mt::response-file-save-as' : channel
      if (writeMeta) {
        window.electron.ipcRenderer.send(
          dispatchChannel,
          id,
          filename,
          pathname,
          markdown,
          options,
          defaultPath,
          revision,
          writeMeta
        )
        return
      }
      window.electron.ipcRenderer.send(
        dispatchChannel,
        id,
        filename,
        pathname,
        markdown,
        options,
        defaultPath,
        revision
      )
    },

    RETRY_SAVE_TAB(tabId: string): void {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab) return
      this.DISMISS_SAVE_FAILURE_MODAL(tabId)
      delete this.autosavePausedByTabId[tabId]
      if (tab.isReadOnly && tab.readOnlySource === 'os-readonly') {
        this.FILE_SAVE_AS(tabId)
        return
      }
      this.FILE_SAVE(tabId)
    },

    DISMISS_SAVE_FAILURE_MODAL(tabId?: string): void {
      if (!tabId || this.activeSaveFailureModalTabId === tabId) {
        this.activeSaveFailureModalTabId = this.saveFailureModalQueue.shift() ?? null
      } else {
        this.saveFailureModalQueue = this.saveFailureModalQueue.filter((id) => id !== tabId)
      }
    },

    OPEN_SAVE_FAILURE_MODAL(tabId: string): void {
      if (!this.saveFailureByTabId[tabId]) return
      this.saveFailureModalQueue = this.saveFailureModalQueue.filter((id) => id !== tabId)
      this.activeSaveFailureModalTabId = tabId
      this.saveFailureModalFocusTick += 1
    },

    CLEAR_SAVE_FAILURE_STATE(tabId: string): void {
      delete this.saveFailureByTabId[tabId]
      delete this.autosavePausedByTabId[tabId]
      delete this.savingByTabId[tabId]
      lastSaveFailureByTab.delete(tabId)
      if (this.activeCloseGuardTabId === tabId) {
        this.activeCloseGuardTabId = null
      }
      this.DISMISS_SAVE_FAILURE_MODAL(tabId)
    },

    IS_TAB_IN_SAVE_CONFLICT(tabId: string): boolean {
      const failure = this.saveFailureByTabId[tabId]
      const tab = this.tabs.find((t) => t.id === tabId)
      return Boolean(tab && !tab.isSaved && failure && isSaveConflictCode(failure.code))
    },

    DISMISS_CLOSE_GUARD_MODAL(): void {
      this.activeCloseGuardTabId = null
    },

    async OPEN_SAVE_CONFLICT_DIFF(tabId: string): Promise<void> {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab || !tab.pathname) return
      if (tab.isEncrypted) {
        notice.notify({
          title: tab.filename,
          message: t('saveFailure.conflict.encryptedDiffBlocked'),
          type: 'warning',
          time: 6000,
          showConfirm: false
        })
        return
      }
      let compareResult: { ok?: boolean; content?: string; message?: string } | null
      try {
        compareResult = await window.electron.ipcRenderer.invoke(
          'mt::fs::read-compare-file',
          tab.pathname
        )
      } catch (err) {
        notice.notify({
          title: tab.filename,
          message: err instanceof Error ? err.message : t('saveFailure.conflict.diffReadFailed'),
          type: 'error',
          time: 6000,
          showConfirm: false
        })
        return
      }
      if (!compareResult?.ok || typeof compareResult.content !== 'string') {
        notice.notify({
          title: tab.filename,
          message: compareResult?.message || t('saveFailure.conflict.diffReadFailed'),
          type: 'error',
          time: 6000,
          showConfirm: false
        })
        return
      }
      const adoptDiskVersion = async(): Promise<void> => {
        const snapshotApi = window.documentIntelligence
        if (!snapshotApi?.createSnapshot) {
          notice.notify({
            title: tab.filename,
            message: 'Local History snapshot API unavailable for dirty reload protection',
            type: 'error',
            time: 5000,
            showConfirm: false
          })
          return
        }
        try {
          await snapshotApi.createSnapshot({
            filePath: tab.pathname,
            content: tab.markdown,
            reason: 'before-external-change',
            encoding: tab.encoding?.encoding,
            isBom: tab.encoding?.isBom,
            lineEnding: tab.lineEnding === 'crlf' ? 'crlf' : 'lf',
            durableFsync: true
          })
          const reloaded = await window.electron.ipcRenderer.invoke(
            'mt::reload-file-from-disk',
            tab.pathname
          ) as FileChangePayload | null
          if (!reloaded || typeof reloaded.data?.markdown !== 'string') {
            notice.notify({
              title: tab.filename,
              message: t('saveFailure.conflict.diffReadFailed'),
              type: 'error',
              time: 5000,
              showConfirm: false
            })
            return
          }
          this.loadChange(reloaded)
          this.CLEAR_SAVE_FAILURE_STATE(tab.id)
          notice.notify({
            title: tab.filename,
            message: t('saveFailure.conflict.loadedDiskToast'),
            type: 'info',
            time: 4000,
            showConfirm: false
          })
        } catch (err) {
          notice.notify({
            title: tab.filename,
            message: err instanceof Error ? err.message : String(err),
            type: 'error',
            time: 5000,
            showConfirm: false
          })
        }
      }
      const keepLocalVersion = (): void => {
        tab.isSaved = false
        this.autosavePausedByTabId[tab.id] = true
        scheduleDraftSave(tab.id)
      }
      this.DISMISS_SAVE_FAILURE_MODAL(tab.id)
      this.DISMISS_CLOSE_GUARD_MODAL()
      useDocumentIntelligenceStore().OPEN_DIRTY_CONFLICT_DIFF({
        tabId: tab.id,
        filePath: tab.pathname,
        documentTitle: tab.filename,
        localMarkdown: tab.markdown,
        diskMarkdown: compareResult.content,
        requireDiscardConfirm: true,
        onAdoptDisk: adoptDiskVersion,
        onKeepLocal: keepLocalVersion,
        onSaveAsCopy: () => {
          this.FILE_SAVE_AS(tab.id)
        }
      })
    },

    _applyReloadedReadOnly(
      tab: IFileState,
      current: {
        isReadOnly: boolean
        readOnlySource?: 'none' | 'user' | 'os-readonly'
        readOnlyReason?: TabReadOnlyReason
      },
      incoming: FileChangePayload['data']
    ): void {
      const next = resolveReloadedReadOnlyState(current, incoming)
      Object.assign(tab, next)
      if (this.currentFile?.id === tab.id) {
        usePreferencesStore().DISPATCH_EDITOR_VIEW_STATE({ readOnly: next.isReadOnly })
      }
      if (next.readOnlySource === 'none') {
        if (this.readOnlyBlockedHintTabId === tab.id) {
          this.CLEAR_READ_ONLY_BLOCKED_HINT()
        }
        this.CLEAR_SAVE_FAILURE_STATE(tab.id)
      }
    },

    _clearOsReadOnlyIfActive(tab: IFileState): void {
      if (tab.readOnlySource !== 'os-readonly') return
      tab.isReadOnly = false
      tab.readOnlySource = 'none'
      tab.readOnlyReason = undefined
      if (this.readOnlyBlockedHintTabId === tab.id) {
        this.CLEAR_READ_ONLY_BLOCKED_HINT()
      }
      if (this.currentFile?.id === tab.id) {
        usePreferencesStore().DISPATCH_EDITOR_VIEW_STATE({ readOnly: false })
      }
    },

    // need pass some data to main process when `save as` menu item clicked
    LISTEN_FOR_SAVE_AS(): void {
      window.electron.ipcRenderer.on('mt::editor-ask-file-save-as', () => {
        this.FILE_SAVE_AS()
      })
      bus.on('mt::editor-ask-file-save-as', () => {
        this.FILE_SAVE_AS()
      })
    },

    LISTEN_FOR_SET_PATHNAME(): void {
      window.electron.ipcRenderer.on('mt::set-pathname', (_, fileInfo) => {
        const { tabs } = this
        const { pathname, id, revision, identityMove, writeMeta } = fileInfo
        const tab = tabs.find((f) => f.id === id)
        if (!tab) {
          console.error('[ERROR] Cannot change file path from unknown tab.')
          return
        }
        if (!isReceiptCurrentForTab(id, writeMeta)) {
          return
        }
        if (activeWindowGeneration !== null && (typeof writeMeta?.requestId !== 'string' || !writeMeta.requestId)) {
          return
        }
        if (
          !identityMove &&
          activeWindowGeneration !== null &&
          issuedWriteRequestIdsByTab.get(id)?.has(writeMeta!.requestId!) !== true
        ) {
          return
        }
        if (
          isPathOpSeqStale(id, writeMeta?.opSeq, {
            rejectEqual: true,
            rejectMissingWhenCommitted: true
          })
        ) {
          consumeIssuedWriteRequestId(id, writeMeta?.requestId)
          return
        }
        if (
          identityMove &&
          tab.pathname &&
          identityMove.fromPath &&
          !window.fileUtils.isSamePathSync(tab.pathname, identityMove.fromPath)
        ) {
          consumeIssuedWriteRequestId(id, writeMeta?.requestId)
          return
        }
        consumeIssuedWriteRequestId(id, writeMeta?.requestId)
        recordCommittedPathOpSeq(id, writeMeta?.opSeq, writeMeta?.requestId)

        // Any queued or in-flight save targeting the previous pathname is now
        // obsolete. Release it so subsequent saves to the new pathname are not
        // blocked and pending latest edits are retargeted to the new file.
        const prevInFlight = autosaveQueue.peekInFlight(id)
        const hadStaleInFlight = Boolean(prevInFlight && prevInFlight.pathname !== pathname)
        const hadStaleAutosaveInFlight = hadStaleInFlight && prevInFlight?.trigger === 'autosave'
        if (hadStaleInFlight && prevInFlight) {
          autosaveQueue.supersedeInFlight(id, prevInFlight.requestId)
        }
        const canceledPending = autosaveQueue.cancelPendingForPathChange(id, pathname)

        // If a tab with the same file path already exists we need to close the tab.
        // The existing tab is overwritten by this tab, so close it silently
        // without emitting mt::window-tab-closed (which would unwatch the path
        // now owned by `tab`) or leaving duplicate same-path tabs.
        const existingTab = tabs.find(
          (t) => t.id !== id && window.fileUtils.isSamePathSync(t.pathname, pathname)
        )
        if (existingTab) {
          if (existingTab.pathname) {
            const retiredMeta = takeTabWriteIdentity(existingTab.id)
            if (retiredMeta) {
              window.electron.ipcRenderer.send(
                'mt::window-tab-write-retired',
                existingTab.pathname,
                existingTab.id,
                retiredMeta
              )
            } else {
              window.electron.ipcRenderer.send(
                'mt::window-tab-write-retired',
                existingTab.pathname,
                existingTab.id
              )
            }
          } else {
            tabWriteIdentityById.delete(existingTab.id)
            issuedWriteRequestIdsByTab.delete(existingTab.id)
            lastCommittedPathOpByTab.delete(existingTab.id)
            lastSaveFailureByTab.delete(existingTab.id)
            tabBaseFileVersionById.delete(existingTab.id)
          }
          this.FORCE_CLOSE_TAB(existingTab, true, { notifyMain: false })
        }

        // SET_PATHNAME
        const { filename } = fileInfo
        if (id === this.currentFile?.id && pathname) {
          window.DIRNAME = window.path.dirname(pathname)
        }
        const didChangePathOrFilename = Boolean(
          tab && (tab.pathname !== pathname || tab.filename !== filename)
        )
        if (tab) {
          const linkedRecoveredCopy = Boolean(tab.recoveredCopy && pathname && !identityMove)
          if (pathname && tab.pathname && !window.fileUtils.isSamePathSync(tab.pathname, pathname)) {
            tabBaseFileVersionById.delete(id)
          }
          const wasUntitled = !tab.pathname
          Object.assign(tab, { filename, pathname })
          if (wasUntitled && pathname && !identityMove && imageInsertionCoordinator.hasTempImages(id)) {
            void imageInsertionCoordinator.handleFirstSaveMigration({
              tabId: id,
              documentPath: pathname,
              relativeDirName: usePreferencesStore().imageRelativeDirectoryName || 'assets',
              markdown: tab.markdown,
              autoStrategy: usePreferencesStore().imageStorageGuideCompleted
                ? (usePreferencesStore().imagePreferRelativeDirectory ? 'assets' : 'global')
                : null,
              onMarkdownRewritten: (nextMarkdown, count, targetLabel) => {
                tab.markdown = nextMarkdown
                documentRevisionSnapshots.seedMarkdown(id, getDocumentRevision(id), nextMarkdown)
                bus.emit('file-loaded', { id, markdown: nextMarkdown })
                notice.notify({
                  title: filename,
                  type: 'primary',
                  message: `${count} → ${targetLabel}`
                })
              }
            })
          }
          if (!identityMove && pathname) {
            delete tab.recoveredCopy
            delete tab.recoverySourcePath
          }
          if (identityMove) {
            useRecentDocumentsStore().MOVE_PATH({
              src: identityMove.fromPath,
              dest: pathname,
              pathKind: identityMove.pathKind
            })
            void window.documentIntelligence
              .moveHistoryPath({
                fromPath: identityMove.fromPath,
                toPath: pathname,
                pathKind: identityMove.pathKind
              })
              .catch((error) => {
                notice.notify({
                  title: 'File moved with history warning',
                  type: 'warning',
                  message:
                    'The file move succeeded, but Local History could not be reassociated. ' +
                    `The existing history remains protected at the old path. ${error instanceof Error ? error.message : String(error)}`
                })
              })
            void this.REPAIR_MOVED_REFERENCES({
              src: identityMove.fromPath,
              dest: pathname,
              pathKind: identityMove.pathKind
            })
          } else {
            const savedRevision = revision ?? getDocumentRevision(id)
            if (
              typeof fileInfo.rewrittenMarkdown === 'string' &&
              savedRevision >= getDocumentRevision(id)
            ) {
              tab.markdown = fileInfo.rewrittenMarkdown
              documentRevisionSnapshots.seedMarkdown(id, savedRevision, fileInfo.rewrittenMarkdown)
            }
            if (
              savedRevision >= getDocumentRevision(id) &&
              !isReceiptOlderThanSaveFailure(id, savedRevision, writeMeta, this.saveFailureByTabId[id])
            ) {
              tab.isSaved = true
              this.durabilityByTabId[id] = markFileSaved(
                this.ENSURE_DOCUMENT_DURABILITY(id),
                savedRevision
              )
              delete tab.recoverySourcePath
              if (pathname) delete tab.recoveredCopy
              this._clearOsReadOnlyIfActive(tab)
              if (Array.isArray(tab.notifications)) {
                tab.notifications = tab.notifications.filter(
                  (n) => n.exclusiveType !== 'file_changed'
                )
              }
              this.CLEAR_SAVE_FAILURE_STATE(id)
            }
            if (pathname) useRecentDocumentsStore().RECORD_FILE(pathname)
          }
          if ((canceledPending || hadStaleInFlight) && !tab.isSaved && pathname) {
            const latestRevision = getDocumentRevision(id)
            const latestMarkdown = resolveSaveMarkdown(
              id,
              documentRevisionSnapshots.readMarkdown(id, latestRevision) ?? tab.markdown,
              latestRevision
            )
            const latestOptions = getOptionsFromState(tab)
            if (canceledPending?.trigger === 'manual') {
              const manualMeta = buildTabWriteMeta(id, 'save')
              autosaveQueue.schedule(
                {
                  id,
                  revision: latestRevision,
                  filename,
                  pathname,
                  markdown: latestMarkdown,
                  options: deepClone(latestOptions),
                  defaultPath: getRootFolderFromState(useProjectStore()),
                  trigger: 'manual',
                  windowGeneration: manualMeta?.windowGeneration,
                  tabInstanceId: manualMeta?.tabInstanceId,
                  requestId: manualMeta?.requestId,
                  basePathOpSeq: manualMeta?.basePathOpSeq
                },
                0
              )
              autosaveQueue.flush(id)
            } else if (
              canceledPending?.trigger === 'autosave' ||
              hadStaleAutosaveInFlight ||
              usePreferencesStore().autoSave
            ) {
              this.HANDLE_AUTO_SAVE({
                id,
                revision: latestRevision,
                filename,
                pathname,
                markdown: latestMarkdown,
                options: latestOptions
              })
            }
          }
          if (tab?.isSaved) {
            const savedRevision = revision ?? getDocumentRevision(id)
            void invalidateSavedDraftForTab(id, savedRevision)
          }
          if (linkedRecoveredCopy || didChangePathOrFilename || identityMove) {
            void commitSessionManifest()
          }
        }
      })

      window.electron.ipcRenderer.on('mt::tab-saved', (_, tabId, revision, writeMeta) => {
        const tab = this.tabs.find((f) => f.id === tabId)
        if (!isReceiptCurrentForTab(tabId, writeMeta)) {
          return
        }
        const inFlight = autosaveQueue.peekInFlight(tabId)
        if (!isRequestIdCurrentForInFlight(tabId, inFlight, writeMeta)) {
          return
        }
        consumeIssuedWriteRequestId(tabId, writeMeta?.requestId)
        delete this.savingByTabId[tabId]
        if (isBasePathOpSeqStale(tabId, writeMeta)) {
          if (inFlight?.requestId && writeMeta?.requestId === inFlight.requestId) {
            autosaveQueue.acknowledge(tabId, revision, undefined, writeMeta.requestId)
          }
          return
        }
        recordCommittedPathOpSeq(tabId, writeMeta?.opSeq, writeMeta?.requestId)
        const autosaveAck = autosaveQueue.acknowledge(tabId, revision, undefined, writeMeta?.requestId)
        const savedRevision =
          revision ?? autosaveAck?.request.revision ?? getDocumentRevision(tabId)
        if (autosaveAck && !autosaveAck.isLatest) {
          // The write that just completed belongs to an older dirty revision.
          // Leave the tab dirty; the queue will drain the newest pending
          // revision without allowing this ack to clear it.
          if (tab) tab.isSaved = false
          scheduleDraftSave(tabId)
          return
        }
        if (
          tab &&
          !tab.recoveredCopy &&
          savedRevision >= getDocumentRevision(tabId) &&
          !isReceiptOlderThanSaveFailure(tabId, savedRevision, writeMeta, this.saveFailureByTabId[tabId])
        ) {
          delete this.savingByTabId[tabId]
          delete this.unlinkedTabIds[tabId]
          this.lastSavedAtByTabId[tabId] = Date.now()
          this.durabilityByTabId[tabId] = markFileSaved(
            this.ENSURE_DOCUMENT_DURABILITY(tabId),
            savedRevision
          )
          const lastEditIndex = tab.history.lastEditIndex
          if (
            typeof lastEditIndex === 'number' &&
            lastEditIndex >= 0 &&
            lastEditIndex < tab.history.stack.length
          ) {
            const entry = tab.history.stack[lastEditIndex]
            if (entry && typeof entry.id === 'number') {
              tab.lastSavedHistoryId = entry.id
            }
          }
          tab.isSaved = true
          this._clearOsReadOnlyIfActive(tab)
          this.CLEAR_SAVE_FAILURE_STATE(tabId)
          void invalidateSavedDraftForTab(tabId, savedRevision)
        }
      })

      window.electron.ipcRenderer.on('mt::tab-save-skipped', (_, tabId, revision, reason, writeMeta) => {
        if (!isReceiptCurrentForTab(tabId, writeMeta)) {
          return
        }
        const inFlight = autosaveQueue.peekInFlight(tabId)
        const isMatchedInFlight = isRequestIdCurrentForInFlight(tabId, inFlight, writeMeta)
        const requestId =
          typeof writeMeta?.requestId === 'string' && writeMeta.requestId
            ? writeMeta.requestId
            : undefined
        const isIssuedNonQueuedRequest =
          !isMatchedInFlight &&
          activeWindowGeneration !== null &&
          requestId !== undefined &&
          issuedWriteRequestIdsByTab.get(tabId)?.has(requestId) === true
        if (!isMatchedInFlight) {
          // Non-queued operations (Save As, Rename, Move, AssetsRename) can be
          // canceled or superseded while an ordinary save is in flight. Release
          // their issued requestId without disturbing the unrelated in-flight save.
          if (isIssuedNonQueuedRequest && requestId) {
            consumeIssuedWriteRequestId(tabId, requestId)
            delete this.savingByTabId[tabId]
          }
          if (reason === 'canceled' && isIssuedNonQueuedRequest) {
            restoreEditorFocusAfterSaveCancel(
              tabId,
              writeMeta,
              () => this.currentFile?.id === tabId,
              () => Boolean(this.activeSaveFailureModalTabId)
            )
          }
          return
        }
        consumeIssuedWriteRequestId(tabId, writeMeta?.requestId)
        delete this.savingByTabId[tabId]
        // Release in-flight autosave state without marking the tab saved,
        // advancing durability, clearing any save failure banner/modal,
        // or cancelling a newer queued manual save.
        if (reason === 'retired') {
          autosaveQueue.cancelPendingForRetiredReceipt(
            tabId,
            writeMeta?.tabInstanceId,
            writeMeta?.requestId
          )
        }
        autosaveQueue.acknowledge(tabId, revision, undefined, writeMeta?.requestId)
        if (reason === 'canceled') {
          restoreEditorFocusAfterSaveCancel(
            tabId,
            writeMeta,
            () => this.currentFile?.id === tabId,
            () => Boolean(this.activeSaveFailureModalTabId)
          )
        }
      })

      window.electron.ipcRenderer.on('mt::tab-save-failure', (_, tabId, msg, revision, failure, writeMeta) => {
        if (!isReceiptCurrentForTab(tabId, writeMeta)) {
          return
        }
        const inFlight = autosaveQueue.peekInFlight(tabId)
        const isMatchedInFlight = isRequestIdCurrentForInFlight(tabId, inFlight, writeMeta)
        const isIssuedNonQueuedFailure =
          !isMatchedInFlight &&
          activeWindowGeneration !== null &&
          typeof writeMeta?.requestId === 'string' &&
          Boolean(writeMeta.requestId) &&
          writeMeta.requestId !== inFlight?.requestId &&
          typeof writeMeta.opSeq === 'number' &&
          Number.isSafeInteger(writeMeta.opSeq) &&
          writeMeta.opSeq > 0 &&
          issuedWriteRequestIdsByTab.get(tabId)?.has(writeMeta.requestId) === true
        if (!isMatchedInFlight && !isIssuedNonQueuedFailure) {
          return
        }
        consumeIssuedWriteRequestId(tabId, writeMeta?.requestId)
        delete this.savingByTabId[tabId]
        if (isBasePathOpSeqStale(tabId, writeMeta)) {
          if (isMatchedInFlight && inFlight?.requestId && writeMeta?.requestId === inFlight.requestId) {
            autosaveQueue.acknowledge(tabId, revision, msg, writeMeta.requestId)
          }
          return
        }
        const inFlightTrigger = isMatchedInFlight ? inFlight?.trigger : undefined
        if (isMatchedInFlight && inFlightTrigger === 'autosave') {
          // Drop queued pending autosave revisions so an unrecoverable permission
          // or disk error does not immediately drain into a retry storm, while
          // preserving any queued explicit manual save.
          autosaveQueue.cancelPendingAutosave(tabId)
        }
        const autosaveAck = isMatchedInFlight
          ? autosaveQueue.acknowledge(tabId, revision, msg, writeMeta?.requestId)
          : null
        const trigger: 'manual' | 'autosave' =
          (autosaveAck?.request.trigger ?? inFlightTrigger) === 'autosave'
            ? 'autosave'
            : 'manual'
        const tab = this.tabs.find((t) => t.id === tabId)
        const failedRevision = revision ?? getDocumentRevision(tabId)
        if (tab) {
          this.durabilityByTabId[tabId] = markFileSaveFailed(
            this.ENSURE_DOCUMENT_DURABILITY(tabId),
            failedRevision,
            msg
          )
        }
        if (!tab) {
          notice.notify({
            title: t('dialog.saveFailure'),
            message: msg,
            type: 'error',
            time: 20000,
            showConfirm: false
          })
          return
        }

        // BL-058 zero-data-loss invariant: never clear dirty flag or drop buffer.
        tab.isSaved = false
        const detail = normalizeSaveFailureDetail(failure, msg)
        const existingFailure = this.saveFailureByTabId[tabId]
        const preserveOtherWindow =
          existingFailure?.code === 'CONFLICT_OTHER_WINDOW' &&
          detail.code === 'CONFLICT_EXTERNAL'
        const effectiveDetail = preserveOtherWindow ? existingFailure : detail
        const failureReqSeq = parseWriteRequestSeq(writeMeta?.requestId)
        const prevFailure = lastSaveFailureByTab.get(tabId)
        const hasOrderingInfo =
          (typeof writeMeta?.opSeq === 'number' && typeof prevFailure?.opSeq === 'number') ||
          (failureReqSeq !== undefined && prevFailure?.requestSeq !== undefined)
        const shouldUpdateFailure =
          !prevFailure ||
          failedRevision > prevFailure.revision ||
          (failedRevision === prevFailure.revision &&
            (!hasOrderingInfo ||
              (typeof writeMeta?.opSeq === 'number' && typeof prevFailure.opSeq === 'number'
                ? writeMeta.opSeq >= prevFailure.opSeq
                : failureReqSeq! >= prevFailure.requestSeq!)))
        if (shouldUpdateFailure) {
          lastSaveFailureByTab.set(tabId, {
            opSeq: writeMeta?.opSeq,
            requestSeq: failureReqSeq,
            revision: failedRevision
          })
          this.saveFailureByTabId[tabId] = {
            tabId,
            pathname: tab.pathname,
            filename: tab.filename,
            code: effectiveDetail.code,
            summary: effectiveDetail.summary,
            trigger,
            revision: failedRevision
          }

          const isConflict = isSaveConflictCode(effectiveDetail.code)
          if (isConflict) {
            autosaveQueue.cancelPendingAutosave(tabId)
            this.autosavePausedByTabId[tabId] = true
          }
          if (trigger === 'autosave' && !isConflict) {
            this.autosavePausedByTabId[tabId] = true
          } else {
            if (!this.activeSaveFailureModalTabId || this.activeSaveFailureModalTabId === tabId) {
              this.activeSaveFailureModalTabId = tabId
              this.saveFailureModalFocusTick += 1
            } else if (!this.saveFailureModalQueue.includes(tabId)) {
              this.saveFailureModalQueue.push(tabId)
            }
          }
        }
        if (tabId && typeof tabId === 'string') {
          scheduleDraftSave(tabId)
        }
      })
    },

    LISTEN_FOR_CLOSE(): void {
      let closingWithoutConfirm = false
      window.electron.ipcRenderer.on('mt::ask-for-close', () => {
        // A close boundary must materialize the newest active revision exactly
        // once so the prompt/save-all path never falls back to stale tab text.
        this.flushActiveEditorForSave()
        const unsavedFiles = this.GET_UNSAVED_FILES()
        const conflictedTab = this.tabs.find((tab) => this.IS_TAB_IN_SAVE_CONFLICT(tab.id))
        if (conflictedTab) {
          this.activeCloseGuardTabId = conflictedTab.id
          sendCloseWindowAborted()
          return
        }
        const preferencesStore = usePreferencesStore()

        if (preferencesStore.hotExitEnabled === true) {
          // Encrypted documents never persist plaintext into Hot Exit recovery or
          // scratch files; force explicit Save / Discard / Cancel confirmation so
          // edits to unlocked encrypted tabs cannot be silently lost.
          const hasUnsavedEncrypted = unsavedFiles.some((file) => {
            const tab = this.tabs.find((t) => t.id === file.id)
            if (!tab) return false
            return Boolean(tab.isEncrypted) || isEncryptedDocumentContent(snapshotMarkdownForFile(tab))
          })
          if (hasUnsavedEncrypted) {
            sendCloseWindowConfirm(unsavedFiles)
            return
          }

          if (closingWithoutConfirm) return
          closingWithoutConfirm = true
          const withHotExitTimeout = <T>(promise: Promise<T>, label: string): Promise<T> => {
            let timeoutId: ReturnType<typeof setTimeout> | undefined
            const timeoutPromise = new Promise<never>((_resolve, reject) => {
              timeoutId = setTimeout(() => {
                reject(new Error(`Timed out during Hot Exit ${label} after ${CLOSE_FLUSH_TIMEOUT_MS}ms`))
              }, CLOSE_FLUSH_TIMEOUT_MS)
            })
            return Promise.race([promise, timeoutPromise]).finally(() => {
              if (timeoutId !== undefined) clearTimeout(timeoutId)
            })
          }

          void (async() => {
            let didFlushDrafts = false
            let needsConfirm = false
            const closeSnapshot = captureCloseGuardSnapshot(this.tabs)
            const hasNewUnsavedEncrypted = (): boolean =>
              this.GET_UNSAVED_FILES().some((file) => {
                const tab = this.tabs.find((t) => t.id === file.id)
                if (!tab) return false
                return Boolean(tab.isEncrypted) || isEncryptedDocumentContent(snapshotMarkdownForFile(tab))
              })
            try {
              // Persist V2 session manifest and required dirty drafts first before
              // mutating any untitled draft into a scratch file on disk, so a
              // failed/cancelled close never leaves an untitled tab bound to a temp file.
              const requiredDirtyIds = this.GET_UNSAVED_FILES()
                .filter((file) => {
                  const candidate = this.tabs.find((t) => t.id === file.id)
                  return Boolean(candidate && !candidate.isEncrypted && !candidate.isLocked)
                })
                .map((file) => file.id)
              const persisted = await withHotExitTimeout(
                drainSessionV2({
                  budgetMs: 1500,
                  requiredDocumentIds: requiredDirtyIds,
                  persistDirtyDrafts: true
                }),
                'session v2 drain'
              )
              if (activeWindowGeneration !== closeSnapshot.windowGeneration) {
                sendCloseWindowAborted()
                return
              }
              if (persisted !== true) {
                const remainingUnsaved = this.GET_UNSAVED_FILES()
                if (remainingUnsaved.length > 0) {
                  sendCloseWindowConfirm(remainingUnsaved)
                } else {
                  if (hasCloseGuardChanged(this.tabs, closeSnapshot, { allowUnsaved: true })) {
                    void commitSessionManifest()
                  }
                  sendCloseWindowAborted()
                }
                return
              }
              if (hasCloseGuardChanged(this.tabs, closeSnapshot, { allowUnsaved: true }) || hasNewUnsavedEncrypted()) {
                const remainingUnsaved = this.GET_UNSAVED_FILES()
                if (remainingUnsaved.length > 0) {
                  sendCloseWindowConfirm(remainingUnsaved)
                } else {
                  void commitSessionManifest()
                  sendCloseWindowAborted()
                }
                return
              }

              const scratchDir =
                typeof preferencesStore.hotExitScratchDirectory === 'string'
                  ? preferencesStore.hotExitScratchDirectory.trim()
                  : ''
              if (scratchDir) {
                const revisionById = new Map<string, number>()
                const eligibleDrafts = this.tabs
                  .filter((tab) => !tab.pathname && !tab.isEncrypted && !tab.isLocked && !tab.recoveredCopy)
                  .map((tab) => {
                    const rev = getDocumentRevision(tab.id)
                    revisionById.set(tab.id, rev)
                    return {
                      id: tab.id,
                      filename: tab.filename,
                      pathname: tab.pathname,
                      markdown:
                        documentRevisionSnapshots.readMarkdown(tab.id, rev) ?? tab.markdown,
                      isEncrypted: Boolean(tab.isEncrypted),
                      isLocked: Boolean(tab.isLocked)
                    }
                  })
                  .filter(
                    (draft) =>
                      typeof draft.markdown === 'string' &&
                      draft.markdown.trim().length > 0 &&
                      !isEncryptedDocumentContent(draft.markdown)
                  )
                if (eligibleDrafts.length > 0) {
                  try {
                    const flushResult = (await withHotExitTimeout(
                      window.electron.ipcRenderer.invoke(
                        'mt::hot-exit-flush-untitled-drafts',
                        { drafts: eligibleDrafts }
                      ),
                      'untitled draft flush'
                    )) as {
                      saved?: Array<{ id: string; pathname: string; filename: string }>
                      errors?: Array<{ id: string; reason: string; error: string }>
                    } | null
                    if (Array.isArray(flushResult?.errors) && flushResult.errors.length > 0) {
                      needsConfirm = true
                      console.error('Hot Exit scratch draft flush reported errors', flushResult.errors)
                      try {
                        notice.notify({
                          title: t('preferences.general.autoSave.hotExitScratchDirectory'),
                          message: flushResult.errors
                            .map((entry) => entry.error || entry.reason)
                            .join('; '),
                          type: 'warning',
                          time: 6000
                        })
                      } catch {
                        // Headless environments without notification DOM still fall back to confirm.
                      }
                    }
                    if (Array.isArray(flushResult?.saved)) {
                      for (const saved of flushResult.saved) {
                        const tab = this.tabs.find((f) => f.id === saved.id)
                        if (!tab || tab.pathname || tab.isEncrypted || tab.isLocked) continue
                        const snapshotRev = revisionById.get(tab.id)
                        const currentRev = getDocumentRevision(tab.id)
                        // If the user typed more while disk flush was in flight,
                        // keep the draft dirty and fall back to confirmation.
                        if (snapshotRev === undefined || currentRev !== snapshotRev) {
                          needsConfirm = true
                          continue
                        }
                        tab.pathname = saved.pathname
                        tab.filename = saved.filename
                        tab.isSaved = true
                        this.durabilityByTabId[tab.id] = markFileSaved(
                          this.ENSURE_DOCUMENT_DURABILITY(tab.id),
                          snapshotRev
                        )
                        didFlushDrafts = true
                      }
                    }
                  } catch (error) {
                    needsConfirm = true
                    console.error('Failed to flush Hot Exit untitled drafts to scratch dir', error)
                  }
                }
              }

              if (activeWindowGeneration !== closeSnapshot.windowGeneration) {
                sendCloseWindowAborted()
                return
              }
              if (didFlushDrafts) {
                const postDraftSnapshot = captureCloseGuardSnapshot(this.tabs)
                const remainingDirtyIds = this.GET_UNSAVED_FILES()
                  .filter((file) => {
                    const candidate = this.tabs.find((t) => t.id === file.id)
                    return Boolean(candidate && !candidate.isEncrypted && !candidate.isLocked)
                  })
                  .map((file) => file.id)
                const updatedPersisted = await withHotExitTimeout(
                  drainSessionV2({
                    budgetMs: 1500,
                    requiredDocumentIds: remainingDirtyIds,
                    persistDirtyDrafts: true
                  }),
                  'updated session v2 drain'
                )
                if (activeWindowGeneration !== postDraftSnapshot.windowGeneration) {
                  sendCloseWindowAborted()
                  return
                }
                if (
                  updatedPersisted !== true ||
                  hasCloseGuardChanged(this.tabs, postDraftSnapshot, { allowUnsaved: true }) ||
                  hasNewUnsavedEncrypted()
                ) {
                  needsConfirm = true
                }
              }

              if (
                needsConfirm ||
                hasCloseGuardChanged(this.tabs, closeSnapshot, { allowUnsaved: true }) ||
                hasNewUnsavedEncrypted()
              ) {
                const remainingUnsaved = this.GET_UNSAVED_FILES()
                if (remainingUnsaved.length > 0) {
                  sendCloseWindowConfirm(remainingUnsaved)
                  return
                }
                if (hasCloseGuardChanged(this.tabs, closeSnapshot, { allowUnsaved: true })) {
                  void commitSessionManifest()
                  sendCloseWindowAborted()
                  return
                }
              }

              if (didFlushDrafts) {
                sendCloseWindow(true)
              } else {
                sendCloseWindow()
              }
            } catch (err) {
              console.error('Failed to persist Hot Exit recovery state', err)
              if (activeWindowGeneration !== closeSnapshot.windowGeneration) {
                sendCloseWindowAborted()
                return
              }
              const remainingUnsaved = this.GET_UNSAVED_FILES()
              if (remainingUnsaved.length > 0) {
                sendCloseWindowConfirm(remainingUnsaved)
              } else {
                if (hasCloseGuardChanged(this.tabs, closeSnapshot, { allowUnsaved: true })) {
                  void commitSessionManifest()
                }
                sendCloseWindowAborted()
              }
            } finally {
              closingWithoutConfirm = false
            }
          })()
          return
        }

        if (unsavedFiles.length) {
          // Do not deep-clone the markdown here: IPC already clones its arguments, and the
          // extra JSON round-trip made large documents wait before the native dialog opened.
          // Startup recovery is not a substitute for an explicit close decision: every dirty
          // document must still enter the Save / Keep / Discard transaction.
          sendCloseWindowConfirm(unsavedFiles)
          // Defer the lightweight manifest commit until after the close dialog
          // IPC has been dispatched so the main process opens the dialog first.
          setTimeout(() => {
            void Promise.resolve()
              .then(() => commitSessionManifest())
              .catch((err) => {
                console.error('Failed to commit session manifest after closing', err)
              })
          }, 0)
          return
        }

        // Flush the latest tab state before sending mt::close-window so closing
        // immediately after closing tabs cannot leave a stale session snapshot on disk
        // when main synchronously destroys the window.
        if (closingWithoutConfirm) return
        closingWithoutConfirm = true
        void flushBufferedStateBeforeClose(() => this.tabs).finally(() => {
          closingWithoutConfirm = false
        })
      })
    },

    LISTEN_FOR_UPDATE_PREFLIGHT(): void {
      window.electron.ipcRenderer.on('mt::update-preflight-request', async(_, requestId) => {
        this.flushActiveEditor()
        try {
          await drainSessionV2({
            budgetMs: 1500,
            persistDirtyDrafts: true
          })
        } catch (error) {
          console.error('Failed to drain session V2 state before update install', error)
        }

        const unsavedFiles = this.GET_UNSAVED_FILES().map((file) => {
          const writeMeta = buildTabWriteMeta(file.id, 'update-save', {
            includeOpSeq: !file.pathname
          })
          return {
            ...file,
            ...(writeMeta ? { writeMeta } : {})
          }
        })
        window.electron.ipcRenderer.send(
          'mt::update-preflight-response',
          requestId,
          unsavedFiles
        )
      })
    },

    LISTEN_FOR_SAVE_CLOSE(): void {
      window.electron.ipcRenderer.on('mt::close-window-cancelled', (_, closeMeta) => {
        if (!isCloseMetaCurrent(closeMeta, pendingCloseWindowTx)) return
        releasePendingCloseTx(pendingCloseWindowTx)
        pendingCloseWindowTx = null
      })
      window.electron.ipcRenderer.on('mt::save-and-close-tabs-cancelled', (_, closeMeta) => {
        if (!isCloseMetaCurrent(closeMeta, pendingCloseTabsTx)) return
        releasePendingCloseTx(pendingCloseTabsTx)
        pendingCloseTabsTx = null
      })
      window.electron.ipcRenderer.on('mt::force-close-tabs-by-id', (_, tabIdList, discard, closeMeta) => {
        if (!isCloseMetaCurrent(closeMeta, pendingCloseTabsTx)) return
        releasePendingCloseTx(pendingCloseTabsTx)
        pendingCloseTabsTx = null
        if (Array.isArray(tabIdList) && tabIdList.length) {
          let eligibleIds = tabIdList
          if (Array.isArray(closeMeta?.tabs)) {
            const receiptsById = new Map(closeMeta.tabs.map((entry) => [entry.id, entry]))
            eligibleIds = tabIdList.filter((id) => {
              const receipt = receiptsById.get(id)
              if (!receipt) return false
              const bound = tabWriteIdentityById.get(id)
              if (bound && receipt.tabInstanceId && receipt.tabInstanceId !== bound.tabInstanceId) {
                return false
              }
              if (receipt.revision !== undefined && receipt.revision < getDocumentRevision(id)) {
                return false
              }
              return true
            })
          }
          if (eligibleIds.length === 0) return
          if (discard === true) {
            const discardedIds = new Set(eligibleIds)
            this.retainedRecoveryTabs = this.retainedRecoveryTabs.filter(
              (tab) => !discardedIds.has(tab.id)
            )
          }
          this.CLOSE_TABS(eligibleIds, discard !== true, { discardDrafts: discard === true })
        }
      })
      window.electron.ipcRenderer.on('mt::retain-and-close-tabs-by-id', async(_, tabIdList, closeMeta) => {
        if (!isCloseMetaCurrent(closeMeta, pendingCloseTabsTx)) return
        releasePendingCloseTx(pendingCloseTabsTx)
        pendingCloseTabsTx = null
        if (!Array.isArray(tabIdList) || tabIdList.length === 0) return
        this.flushActiveEditorForSave()
        const retainedIds = new Set(tabIdList)
        const tabsToRetain = this.tabs.filter((tab) => retainedIds.has(tab.id))
        if (tabsToRetain.length === 0) return

        // B2: Capture revision, content, and tab instance identity before persisting
        // v1 drafts so a concurrent edit (v2) while the write is blocked prevents
        // closing the tab and discarding the newer version.
        const capturedWindowGeneration = activeWindowGeneration
        const capturedSnapshots = new Map(
          tabsToRetain.map((tab) => {
            const revision = getDocumentRevision(tab.id)
            const markdown = documentRevisionSnapshots.readMarkdown(tab.id, revision) ?? tab.markdown
            return [
              tab.id,
              {
                revision,
                markdown,
                tabInstanceId: tabWriteIdentityById.get(tab.id)?.tabInstanceId
              }
            ]
          })
        )

        // Persist every draft to retain FIRST with mustPersist before adding it
        // to retainedDraftIds or closing the tab.
        let results: Array<DraftCommitResult | null>
        try {
          results = await Promise.all(
            tabsToRetain.map((tab) => saveDraftForTab(tab.id, { mustPersist: true }))
          )
          const allCommitted = results.every((res) => res?.status === 'committed')
          if (!allCommitted) {
            return
          }
        } catch (error) {
          console.error('Failed to retain tabs for recovery', error)
          return
        }

        if (activeWindowGeneration !== capturedWindowGeneration) return

        const eligibleTabs = tabsToRetain.filter((tab, index) => {
          const snapshot = capturedSnapshots.get(tab.id)
          const result = results[index]
          const liveTab = this.tabs.find((candidate) => candidate.id === tab.id)
          if (!snapshot || !liveTab || !result) return false
          const currentInstanceId = tabWriteIdentityById.get(tab.id)?.tabInstanceId
          if (snapshot.tabInstanceId && currentInstanceId !== snapshot.tabInstanceId) return false
          const currentRevision = getDocumentRevision(tab.id)
          const currentMarkdown =
            documentRevisionSnapshots.readMarkdown(tab.id, currentRevision) ?? liveTab.markdown
          if (currentRevision !== snapshot.revision || currentMarkdown !== snapshot.markdown) {
            return false
          }
          if (result.revision < currentRevision) return false
          return true
        })

        if (eligibleTabs.length === 0) return

        eligibleTabs.forEach((tab) => this._retainRecoveryTab(tab))
        this.CLOSE_TABS(
          eligibleTabs.map((tab) => tab.id),
          true,
          { skipDraftCancel: true }
        )
      })
      window.electron.ipcRenderer.on('mt::retain-and-close-window', async(_, closeMeta) => {
        if (!isCloseMetaCurrent(closeMeta, pendingCloseWindowTx)) return
        releasePendingCloseTx(pendingCloseWindowTx)
        pendingCloseWindowTx = null
        this.flushActiveEditorForSave()
        const snapshot = captureCloseGuardSnapshot(this.tabs)
        const requiredDirtyIds = this.GET_UNSAVED_FILES()
          .filter((file) => {
            const candidate = this.tabs.find((t) => t.id === file.id)
            return Boolean(candidate && !candidate.isEncrypted && !candidate.isLocked)
          })
          .map((file) => file.id)
        try {
          const persisted = await drainSessionV2({
            budgetMs: CLOSE_FLUSH_TIMEOUT_MS,
            requiredDocumentIds: requiredDirtyIds,
            persistDirtyDrafts: true
          })
          if (hasCloseGuardChanged(this.tabs, snapshot, { allowUnsaved: true })) {
            if (activeWindowGeneration === snapshot.windowGeneration) {
              void commitSessionManifest()
            }
            return
          }
          if (persisted === true) {
            sendCloseWindow()
          }
        } catch (error) {
          console.error('Failed to retain window drafts for recovery', error)
        }
      })
      window.electron.ipcRenderer.on('mt::discard-and-close-window', async(_, tabIdList, closeMeta) => {
        if (!isCloseMetaCurrent(closeMeta, pendingCloseWindowTx)) return
        releasePendingCloseTx(pendingCloseWindowTx)
        pendingCloseWindowTx = null
        if (Array.isArray(tabIdList) && tabIdList.length > 0) {
          const discardedIds = new Set(tabIdList)
          this.retainedRecoveryTabs = this.retainedRecoveryTabs.filter(
            (tab) => !discardedIds.has(tab.id)
          )
          this.pendingUntitledRecoveries = this.pendingUntitledRecoveries.filter(
            (tab) => !discardedIds.has(tab.id)
          )
          this.CLOSE_TABS(tabIdList, false, { discardDrafts: true })
        }
        await flushBufferedStateBeforeClose(() => this.tabs)
      })
      window.electron.ipcRenderer.on('mt::flush-saved-and-close-window', async(_, savedTabs, closeMeta) => {
        if (
          !isCloseMetaCurrent(closeMeta, pendingCloseWindowTx) ||
          (activeWindowGeneration !== null && (typeof closeMeta?.requestId !== 'string' || !closeMeta.requestId))
        ) {
          return
        }
        const tx = pendingCloseWindowTx
        pendingCloseWindowTx = null
        let canClose = true
        if (Array.isArray(savedTabs)) {
          for (const saved of savedTabs) {
            const tab = this.tabs.find((f) => f.id === saved.id)
            if (!tab) {
              canClose = false
              continue
            }
            const writeMeta: WriteScopeMeta | undefined =
              saved.windowGeneration !== undefined ||
              saved.tabInstanceId !== undefined ||
              saved.requestId !== undefined ||
              saved.opSeq !== undefined
                ? {
                  windowGeneration: saved.windowGeneration,
                  tabInstanceId: saved.tabInstanceId,
                  requestId: saved.requestId,
                  opSeq: saved.opSeq
                }
                : undefined
            if (activeWindowGeneration !== null) {
              if (
                !writeMeta ||
                typeof writeMeta.requestId !== 'string' ||
                !writeMeta.requestId ||
                !isReceiptCurrentForTab(saved.id, writeMeta)
              ) {
                canClose = false
                continue
              }
              if (closeMeta?.requestId && writeMeta.requestId !== closeMeta.requestId) {
                canClose = false
                continue
              }
            } else if (writeMeta && !isReceiptCurrentForTab(saved.id, writeMeta)) {
              canClose = false
              continue
            }
            const txEntry = tx?.tabs.get(saved.id)
            if (txEntry?.tabInstanceId && saved.tabInstanceId !== txEntry.tabInstanceId) {
              canClose = false
              continue
            }
            if (tx && writeMeta?.requestId !== tx.requestId) {
              canClose = false
              continue
            }
            if (
              isPathOpSeqStale(saved.id, writeMeta?.opSeq, {
                rejectEqual: Boolean(saved.pathname),
                rejectMissingWhenCommitted: Boolean(saved.pathname),
                allowSameRequestId: tx && writeMeta?.requestId === tx.requestId ? tx.requestId : undefined
              })
            ) {
              consumeIssuedWriteRequestId(saved.id, writeMeta?.requestId)
              canClose = false
              continue
            }
            consumeIssuedWriteRequestId(saved.id, writeMeta?.requestId)
            recordCommittedPathOpSeq(saved.id, writeMeta?.opSeq, writeMeta?.requestId)
            if (saved.pathname) {
              tab.pathname = saved.pathname
              delete tab.recoveredCopy
              if (saved.filename) tab.filename = saved.filename
              if (this.currentFile?.id === saved.id) {
                window.DIRNAME = window.path.dirname(saved.pathname)
              }
            }
            const currentRevision = getDocumentRevision(saved.id)
            const savedRevision = saved.revision ?? currentRevision
            if (savedRevision >= currentRevision) {
              tab.isSaved = true
              this.durabilityByTabId[saved.id] = markFileSaved(
                this.ENSURE_DOCUMENT_DURABILITY(saved.id),
                savedRevision
              )
              delete tab.recoverySourcePath
              this._clearOsReadOnlyIfActive(tab)
              this.CLEAR_SAVE_FAILURE_STATE(saved.id)
            } else {
              // A newer edit arrived after the save snapshot was captured; keep the window open.
              canClose = false
            }
          }
        }
        releasePendingCloseTx(tx)
        if (this.tabs.some((tab) => !tab.isSaved)) {
          canClose = false
        }
        if (!canClose) {
          void commitSessionManifest()
          return
        }
        await flushBufferedStateBeforeClose(() => this.tabs)
      })
    },

    ASK_FOR_SAVE_ALL(closeTabs: boolean): void {
      this.flushActiveEditorForSave()
      const { tabs } = this
      const projectStore = useProjectStore()
      const unsavedFiles = tabs
        .filter((file) => !file.isSaved)
        .map((file) => {
          const { id, filename, pathname } = file
          const options = deepClone(getOptionsFromState(file))
          const writeMeta = buildTabWriteMeta(id, 'save-all', { includeOpSeq: true })
          return {
            id,
            filename,
            pathname,
            markdown: snapshotMarkdownForFile(file),
            options,
            defaultPath: getRootFolderFromState(projectStore),
            revision: getDocumentRevision(id),
            ...(writeMeta ? { writeMeta } : {})
          }
        })

      if (closeTabs) {
        if (unsavedFiles.length) {
          this.CLOSE_TABS(tabs.filter((f) => f.isSaved).map((f) => f.id))
          sendSaveAndCloseTabs(unsavedFiles)
        } else {
          this.CLOSE_TABS(tabs.map((f) => f.id))
        }
      } else {
        window.electron.ipcRenderer.send('mt::save-tabs', unsavedFiles)
      }
    },

    async MOVE_FILE_TO(): Promise<void> {
      if (!this.currentFile) return
      this.flushActiveEditor()
      const projectStore = useProjectStore()
      const { id, filename, pathname, markdown } = this.currentFile
      const options = getOptionsFromState(this.currentFile)
      const defaultPath = getRootFolderFromState(projectStore)
      if (!id) return
      if (!pathname) {
        // if current file is a newly created file, just save it!
        const revision = getDocumentRevision(id)
        const writeMeta = buildTabWriteMeta(id, 'save', { includeOpSeq: true })
        if (writeMeta) {
          window.electron.ipcRenderer.send(
            'mt::response-file-save',
            id,
            filename,
            pathname,
            markdown,
            deepClone(options),
            defaultPath,
            revision,
            writeMeta
          )
        } else {
          window.electron.ipcRenderer.send(
            'mt::response-file-save',
            id,
            filename,
            pathname,
            markdown,
            deepClone(options),
            defaultPath,
            revision
          )
        }
        return
      }
      const targetPath = await window.fileUtils.pickMoveDestination(pathname)
      if (!targetPath || targetPath === pathname) return
      const openTabs = this.GET_OPEN_TABS_FOR_ASSETS_CHECK()
      const rootPath = projectStore.projectTree?.pathname ?? null
      const moveMeta = buildTabWriteMeta(id, 'move', { includeOpSeq: true })
      let expectedRevisionBeforeExecute: number | undefined
      const moveOutcome = await runAssetsGuardedRename({
        tabId: id,
        writeMeta: moveMeta,
        fromPath: pathname,
        toPath: targetPath,
        rootPath,
        openTabs,
        onBeforeExecute: () => {
          expectedRevisionBeforeExecute = getDocumentRevision(id)
        },
        fallbackRename: async() => {
          const res = await window.assetsRename.execute({
            tabId: id,
            ...(moveMeta ? { writeMeta: moveMeta } : {}),
            fromPath: pathname,
            toPath: targetPath,
            rootPath,
            renameAssetsDir: false,
            openTabs
          })
          if (!res.ok) {
            consumeIssuedWriteRequestId(id, moveMeta?.requestId)
            if (shouldShowAssetsRenameRecoveryModal(res)) {
              openAssetsRenameRecoveryModal(res)
              return
            }
            notice.notify({
              title: t('editor.assetsRename.abortedTitle'),
              type: 'error',
              message: res.error || t('editor.assetsRename.fallbackFailed')
            })
          }
        },
        onExecuted: (result) => {
          this.APPLY_ASSETS_RENAME_RESULT(result, {
            expectedRevision: expectedRevisionBeforeExecute,
            tabId: id
          })
        },
        onAborted: (message, result) => {
          if (result && shouldShowAssetsRenameRecoveryModal(result)) {
            openAssetsRenameRecoveryModal(result)
            return
          }
          notice.notify({
            title: t('editor.assetsRename.abortedTitle'),
            type: 'error',
            message: result?.rewriteFailed
              ? t('editor.assetsRename.rollbackCompleteBody')
              : message
          })
        }
      })
      if (moveOutcome === 'cancelled' || moveOutcome === 'aborted') {
        consumeIssuedWriteRequestId(id, moveMeta?.requestId)
      }
    },

    LISTEN_FOR_MOVE_TO(): void {
      window.electron.ipcRenderer.on('mt::editor-move-file', () => {
        void this.MOVE_FILE_TO()
      })
      bus.on('mt::editor-move-file', () => {
        void this.MOVE_FILE_TO()
      })
    },

    LISTEN_FOR_RENAME(): void {
      window.electron.ipcRenderer.on('mt::editor-rename-file', () => {
        this.RESPONSE_FOR_RENAME()
      })
      bus.on('mt::editor-rename-file', () => {
        this.RESPONSE_FOR_RENAME()
      })
      window.assetsRename?.onTabsProbeRequest?.((requestId) => {
        this.flushActiveEditor()
        window.assetsRename?.respondTabsProbe?.(requestId, this.GET_OPEN_TABS_FOR_ASSETS_CHECK())
      })
    },

    GET_OPEN_TABS_FOR_ASSETS_CHECK(): AssetsRenameOpenTabInput[] {
      return this.tabs
        .filter((tab) => Boolean(tab.pathname))
        .map((tab) => ({
          tabId: tab.id,
          pathname: tab.pathname,
          markdown: tab.markdown,
          isSaved: tab.isSaved
        }))
    },

    APPLY_ASSETS_RENAME_RESULT(
      result: AssetsRenameExecuteResult,
      options?: { expectedRevision?: number; tabId?: string }
    ): void {
      if (result.rewrittenMarkdown === undefined || result.rewrittenCount <= 0) {
        return
      }
      const tab =
        (options?.tabId ? this.tabs.find((candidate) => candidate.id === options.tabId) : undefined) ??
        this.tabs.find(
          (candidate) =>
            window.fileUtils.isSamePathSync(candidate.pathname, result.toPath) ||
            window.fileUtils.isSamePathSync(candidate.pathname, result.fromPath)
        )
      if (!tab) return
      const currentRevision = getDocumentRevision(tab.id)
      const skippedDueToNewInput =
        typeof options?.expectedRevision === 'number' &&
        currentRevision > options.expectedRevision
      const assetsPathChanged = Boolean(
        result.assetsRenamed &&
          result.oldAssetsDir &&
          result.newAssetsDir &&
          !window.fileUtils.isSamePathSync(result.oldAssetsDir, result.newAssetsDir)
      )
      if (skippedDueToNewInput) {
        tab.isSaved = false
        if (assetsPathChanged) {
          showAssetsRenameConcurrentToast()
        }
        return
      }
      const nextMarkdown = result.rewrittenMarkdown
      if (tab.markdown === nextMarkdown) return
      const wasSaved = tab.isSaved
      const nextRevision = nextDocumentRevision(tab.id)
      preservedMixedEolByTabId.delete(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, nextRevision, nextMarkdown)
      tab.markdown = nextMarkdown
      tab.isSaved = wasSaved
      if (this.currentFile?.id === tab.id) {
        bus.emit('file-changed', {
          id: tab.id,
          markdown: tab.markdown,
          cursor: tab.cursor,
          muyaIndexCursor: tab.muyaIndexCursor,
          history: tab.history,
          scrollTop: tab.scrollTop,
          viewportAnchorSlug: tab.viewportAnchorSlug
        })
      }
    },

    APPLY_LINK_REFACTOR_UPDATES(updatedFiles: readonly LinkRefactorUpdatedFile[]): void {
      if (!Array.isArray(updatedFiles) || updatedFiles.length === 0) {
        return
      }
      for (const item of updatedFiles) {
        const tab = this.tabs.find(
          (candidate) =>
            candidate.pathname === item.filePath ||
            Boolean(window.fileUtils?.isSamePathSync?.(candidate.pathname, item.filePath))
        )
        if (!tab) continue
        if (tab.markdown === item.updatedMarkdown) continue
        const nextRevision = nextDocumentRevision(tab.id)
        preservedMixedEolByTabId.delete(tab.id)
        documentRevisionSnapshots.seedMarkdown(tab.id, nextRevision, item.updatedMarkdown)
        tab.markdown = item.updatedMarkdown
        if (!item.writtenToDisk) {
          tab.isSaved = false
        }
        if (this.currentFile?.id === tab.id) {
          bus.emit('file-changed', {
            id: tab.id,
            markdown: tab.markdown,
            cursor: tab.cursor,
            muyaIndexCursor: tab.muyaIndexCursor,
            history: tab.history,
            scrollTop: tab.scrollTop,
            viewportAnchorSlug: tab.viewportAnchorSlug
          })
        }
      }
    },

    RESPONSE_FOR_RENAME(): void {
      if (!this.currentFile) return
      this.flushActiveEditor()
      const projectStore = useProjectStore()
      const { id, filename, pathname, markdown } = this.currentFile
      const options = getOptionsFromState(this.currentFile)
      const defaultPath = getRootFolderFromState(projectStore)
      if (!id) return
      if (!pathname) {
        // if current file is a newly created file, just save it!
        const revision = getDocumentRevision(id)
        const writeMeta = buildTabWriteMeta(id, 'save', { includeOpSeq: true })
        if (writeMeta) {
          window.electron.ipcRenderer.send(
            'mt::response-file-save',
            id,
            filename,
            pathname,
            markdown,
            deepClone(options),
            defaultPath,
            revision,
            writeMeta
          )
        } else {
          window.electron.ipcRenderer.send(
            'mt::response-file-save',
            id,
            filename,
            pathname,
            markdown,
            deepClone(options),
            defaultPath,
            revision
          )
        }
      } else {
        bus.emit('rename')
      }
    },

    // ask for main process to rename this file to a new name `newFilename`
    async RENAME(newFilename: string): Promise<void> {
      if (!this.currentFile) return
      this.flushActiveEditor()
      const { id, pathname, filename } = this.currentFile
      if (typeof filename === 'string' && filename !== newFilename) {
        const newPathname = window.path.join(window.path.dirname(pathname), newFilename)
        const projectStore = useProjectStore()
        const rootPath = projectStore.projectTree?.pathname ?? null
        const renameMeta = buildTabWriteMeta(id, 'rename', { includeOpSeq: true })
        let expectedRevisionBeforeExecute: number | undefined
        const renameOutcome = await runAssetsGuardedRename({
          tabId: id,
          writeMeta: renameMeta,
          fromPath: pathname,
          toPath: newPathname,
          rootPath,
          openTabs: this.GET_OPEN_TABS_FOR_ASSETS_CHECK(),
          onBeforeExecute: () => {
            expectedRevisionBeforeExecute = getDocumentRevision(id)
          },
          fallbackRename: () => {
            window.electron.ipcRenderer.send('mt::rename', {
              id,
              pathname,
              newPathname,
              ...(renameMeta ? { writeMeta: renameMeta } : {})
            })
          },
          onExecuted: (result) => {
            this.APPLY_ASSETS_RENAME_RESULT(result, {
              expectedRevision: expectedRevisionBeforeExecute,
              tabId: id
            })
          },
          onAborted: (message, result) => {
            if (result && shouldShowAssetsRenameRecoveryModal(result)) {
              openAssetsRenameRecoveryModal(result)
              return
            }
            notice.notify({
              title: t('editor.assetsRename.abortedTitle'),
              type: 'error',
              message: result?.rewriteFailed
                ? t('editor.assetsRename.rollbackCompleteBody')
                : message
            })
          }
        })
        if (renameOutcome === 'cancelled' || renameOutcome === 'aborted') {
          consumeIssuedWriteRequestId(id, renameMeta?.requestId)
        }
      }
    },

    async REPAIR_MOVED_REFERENCES({
      src,
      dest,
      pathKind = 'file'
    }: {
      src: string
      dest: string
      pathKind?: RenameRepairPathKind
    }): Promise<number> {
      const movedTabs = this.tabs.flatMap((tab) => {
        let sourcePath = ''
        if (window.fileUtils.isSamePathSync(tab.pathname, dest)) {
          sourcePath = src
        } else if (
          pathKind === 'directory' &&
          window.fileUtils.isChildOfDirectory(dest, tab.pathname)
        ) {
          sourcePath = window.path.join(src, window.path.relative(dest, tab.pathname))
        }
        return sourcePath
          ? [{ id: tab.id, sourcePath, targetPath: tab.pathname, markdown: tab.markdown }]
          : []
      })
      if (!movedTabs.length) return 0

      try {
        const knownBacklinks = (
          await Promise.all(
            movedTabs.map(({ sourcePath }) =>
              window.documentIntelligence.getBacklinks(sourcePath)
            )
          )
        ).flat()
        const inboundFromUnmovedDocuments = knownBacklinks.filter(
          (backlink) =>
            !movedTabs.some((moved) =>
              window.fileUtils.isSamePathSync(moved.sourcePath, backlink.sourcePath)
            )
        )
        if (inboundFromUnmovedDocuments.length > 0) {
          notice.notify({
            title: 'Review inbound links',
            type: 'warning',
            message:
              `${inboundFromUnmovedDocuments.length} known link(s) from other documents still point to the old location. ` +
              'Inkiva did not rewrite those documents; review them manually.'
          })
        }
      } catch {
        // Backlink indexing is advisory for this operation. A lookup failure
        // must not turn a completed filesystem move into a false failure.
      }

      let plan
      try {
        plan = await window.documentIntelligence.prepareRenameRepair({
          fromPath: src,
          toPath: dest,
          pathKind,
          includeResources: true,
          documents: movedTabs.map(({ sourcePath, markdown }) => ({
            pathname: sourcePath,
            markdown
          }))
        })
      } catch (error) {
        notice.notify({
          title: 'File moved with reference warning',
          type: 'warning',
          message:
            'The file move succeeded, but relative references could not be recalculated. ' +
            `Review links and images manually. ${error instanceof Error ? error.message : String(error)}`
        })
        return 0
      }

      if (!plan.changes.length) return 0

      // The filesystem move already succeeded. Editing the Markdown in open
      // tabs is a separate, explicit choice; Escape never rewinds the move.
      const affectedPreview = h('div', {
        role: 'region',
        'aria-label': 'Affected Markdown reference changes',
        style: { maxHeight: '280px', overflowY: 'auto', overflowWrap: 'anywhere' }
      }, [
        h('p',
          `The file move succeeded. Review ${plan.changes.length} affected open ` +
          `document(s) and ${plan.linkCount} link/image destination edit(s):`
        ),
        h('ul', plan.changes.map((change) => h('li', {
          key: change.sourcePathAfter
        }, [
          h('strong', `${change.sourcePathAfter} (${change.edits.length} edits)`),
          h('ul', change.edits.map((edit) => h('li',
            `${change.before.slice(edit.start, edit.end)} → ${edit.replacement}`
          )))
        ]))),
        h('p', 'Update changes only the listed open drafts. Keep unchanged or ' +
          'Cancel/close to leave Markdown intact. The file move is already complete.')
      ])
      const decision = await confirmWithElMessageBox(
        affectedPreview,
        'Review moved document references',
        {
          type: 'warning',
          confirmButtonText: 'Update references',
          cancelButtonText: 'Keep unchanged',
          distinguishCancelAndClose: true,
          closeOnClickModal: false,
          showClose: true
        }
      ).then(() => 'update' as const).catch((action: unknown) =>
        action === 'cancel' ? 'keep' as const : 'cancel' as const
      )

      if (decision !== 'update') {
        notice.notify({
          title: 'File move succeeded; references unchanged',
          type: 'info',
          message:
            `Reference repair was ${decision === 'keep' ? 'kept unchanged' : 'cancelled'}. ` +
            'The file move remains complete. Links may need manual review.'
        })
        return 0
      }

      let repaired = 0
      let stale = 0
      for (const change of plan.changes) {
        const movedTab = movedTabs.find(
          (candidate) =>
            window.fileUtils.isSamePathSync(candidate.sourcePath, change.sourcePath) &&
            window.fileUtils.isSamePathSync(candidate.targetPath, change.sourcePathAfter)
        )
        if (!movedTab) continue

        const tab = this.tabs.find((candidate) => candidate.id === movedTab.id)
        if (
          !tab ||
          !window.fileUtils.isSamePathSync(tab.pathname, movedTab.targetPath) ||
          tab.markdown !== change.before
        ) {
          stale += 1
          continue
        }
        if (change.after === change.before) continue

        this.LISTEN_FOR_CONTENT_CHANGE({
          id: tab.id,
          markdown: change.after,
          preserveTrailingNewlines: true
        })
        repaired += change.edits.length

        const updated = this.tabs.find((candidate) => candidate.id === tab.id)
        if (updated && this.currentFile?.id === updated.id) {
          bus.emit('file-changed', {
            id: updated.id,
            markdown: updated.markdown,
            cursor: updated.cursor,
            muyaIndexCursor: updated.muyaIndexCursor,
            history: updated.history,
            scrollTop: updated.scrollTop,
            viewportAnchorSlug: updated.viewportAnchorSlug
          })
        }
      }

      if (stale > 0) {
        notice.notify({
          title: 'Review moved document references',
          type: 'warning',
          message:
            'The document changed while relative references were being recalculated. ' +
            'No newer edits were overwritten; review links and images manually.'
        })
      }
      return repaired
    },

    BEGIN_BATCH_REPLACE_PROTECTION(tabIds: string[]): void {
      for (const tabId of tabIds) {
        if (!tabId) continue
        this.batchReplaceProtectedTabIds[tabId] =
          (this.batchReplaceProtectedTabIds[tabId] ?? 0) + 1
      }
    },

    END_BATCH_REPLACE_PROTECTION(tabIds: string[]): void {
      for (const tabId of tabIds) {
        if (!tabId) continue
        const next = (this.batchReplaceProtectedTabIds[tabId] ?? 0) - 1
        if (next <= 0) {
          delete this.batchReplaceProtectedTabIds[tabId]
        } else {
          this.batchReplaceProtectedTabIds[tabId] = next
        }
      }
    },

    GET_OPEN_TABS_FOR_BATCH_REPLACE(): BatchReplaceOpenTabInput[] {
      this.flushActiveEditor()
      return this.tabs
        .filter((tab) => typeof tab.pathname === 'string' && tab.pathname.length > 0)
        .map((tab) => ({
          tabId: tab.id,
          pathname: tab.pathname,
          markdown: tab.markdown,
          isSaved: tab.isSaved
        }))
    },

    APPLY_BATCH_REPLACE_UPDATES(updates: BatchReplaceOpenTabUpdate[]): {
      appliedCount: number
      skippedStaleCount: number
      updatedCurrentFile: boolean
    } {
      let appliedCount = 0
      const appliedDraftIds: string[] = []
      let skippedStaleCount = 0
      let updatedCurrentFile = false

      const stripDarwinPrivatePrefix = (p: string): string =>
        p.replace(/^\/private(?=\/(?:var|tmp|etc)(?:\/|$))/, '')
      const isSameBatchReplacePath = (a: string, b: string): boolean => {
        if (window.fileUtils.isSamePathSync(a, b)) return true
        if (window.electron?.process?.platform === 'darwin' && a && b) {
          const normA = stripDarwinPrivatePrefix(a)
          const normB = stripDarwinPrivatePrefix(b)
          if (normA !== a || normB !== b) {
            return window.fileUtils.isSamePathSync(normA, normB)
          }
        }
        return false
      }

      for (const update of updates) {
        const tab = this.tabs.find((candidate) => candidate.id === update.tabId)
        if (
          !tab ||
          tab.isReadOnly ||
          !isSameBatchReplacePath(tab.pathname, update.pathname) ||
          tab.markdown !== update.expectedMarkdown
        ) {
          skippedStaleCount += 1
          continue
        }

        if (update.mode === 'dirty-draft') {
          if (update.nextMarkdown === tab.markdown) continue
          tab.blocks = undefined
          autosaveQueue.cancel(tab.id)
          this.LISTEN_FOR_CONTENT_CHANGE({
            id: tab.id,
            markdown: update.nextMarkdown,
            preserveTrailingNewlines: true,
            skipAutoSave: true
          })
          tab.isSaved = false
        } else {
          const hadStaleFileChangeNotification =
            Array.isArray(tab.notifications) &&
            tab.notifications.some((n) => n.exclusiveType === 'file_changed')
          if (Array.isArray(tab.notifications) && hadStaleFileChangeNotification) {
            tab.notifications = tab.notifications.filter(
              (n) => n.exclusiveType !== 'file_changed'
            )
          }

          const markdownChanged = update.nextMarkdown !== tab.markdown
          if (!markdownChanged && tab.isSaved && !hadStaleFileChangeNotification) {
            continue
          }

          tab.blocks = undefined
          const nextRevision = nextDocumentRevision(tab.id)
          preservedMixedEolByTabId.delete(tab.id)
          documentRevisionSnapshots.seedMarkdown(tab.id, nextRevision, update.nextMarkdown)
          tab.markdown = update.nextMarkdown
          tab.isSaved = true
          tab.lastSavedHistoryId = 0
          tab.history = {
            stack: [],
            index: -1,
            lastEditIndex: -1,
            lastInitIndex: -1
          }
          this.durabilityByTabId[tab.id] = markFileSaved(
            this.ENSURE_DOCUMENT_DURABILITY(tab.id),
            nextRevision
          )
          bus.emit('batch-replace-rebaseline-tab', {
            id: tab.id,
            markdown: tab.markdown
          })
          if (!markdownChanged) {
            continue
          }
        }

        appliedCount += 1
        appliedDraftIds.push(tab.id)
        if (this.currentFile?.id === tab.id) {
          updatedCurrentFile = true
          bus.emit('file-changed', {
            id: tab.id,
            markdown: tab.markdown,
            cursor: tab.cursor,
            muyaIndexCursor: tab.muyaIndexCursor,
            history: tab.history,
            scrollTop: tab.scrollTop,
            viewportAnchorSlug: tab.viewportAnchorSlug,
            isBatchReplace: true,
            batchReplaceMode: update.mode
          })
        }
      }

      // B5: Persist drafts strictly for tabs whose content actually updated.
      // Never commit the session manifest or write drafts for skipped/stale tabs.
      if (appliedDraftIds.length > 0) {
        for (const tabId of appliedDraftIds) {
          scheduleDraftSave(tabId)
        }
      }

      return {
        appliedCount,
        skippedStaleCount,
        updatedCurrentFile
      }
    },

    /**
     * Move file identity in place without replacing the tab object. Directory
     * moves remap descendant tabs by prefix so dirty draft, cursor, history,
     * scroll position and durability remain attached to the same tab id.
     */
    RENAME_IF_NEEDED({
      src,
      dest,
      pathKind = 'file'
    }: {
      src: string
      dest: string
      pathKind?: RenameRepairPathKind
    }): void {
      let moved = false
      this.tabs.forEach((tab) => {
        let nextPath = tab.pathname
        if (window.fileUtils.isSamePathSync(tab.pathname, src)) {
          nextPath = dest
        } else if (
          pathKind === 'directory' &&
          window.fileUtils.isChildOfDirectory(src, tab.pathname)
        ) {
          nextPath = window.path.join(dest, window.path.relative(src, tab.pathname))
        }

        if (nextPath === tab.pathname) return
        tab.pathname = nextPath
        tab.filename = window.path.basename(nextPath)
        activeReloadCoordinator?.clearUnlinked(tab.id)
        if (Array.isArray(tab.notifications)) {
          tab.notifications = tab.notifications.filter((n) => n.exclusiveType !== 'file_changed')
        }
        moved = true
      })

      if (!moved) return
      if (this.currentFile?.pathname) {
        window.DIRNAME = window.path.dirname(this.currentFile.pathname)
      }
      void commitSessionManifest()
    },

    UPDATE_CURRENT_FILE(currentFile: IFileState): void {
      const oldCurrentFile = this.currentFile
      let didUpdateCurrentFile = false
      if (oldCurrentFile == null || oldCurrentFile.id !== currentFile.id) {
        const preferencesStore = usePreferencesStore()
        const {
          id,
          markdown,
          cursor,
          history,
          pathname,
          scrollTop,
          blocks,
          muyaIndexCursor,
          viewportAnchorSlug
        } = currentFile
        // Must run while `currentFile` still points at the outgoing tab, so its
        // flushed edit is attributed to that tab and not lost on switch (#2938).
        if (oldCurrentFile) {
          this.flushActiveEditorForTabSwitch()
          oldCurrentFile.sourceCodeMode = preferencesStore.sourceCode
          const oldPos = extractLineColumnFromTab(oldCurrentFile)
          pushNavigationLocation({
            pathname: oldCurrentFile.pathname ?? null,
            tabId: oldCurrentFile.id,
            line: oldPos.line,
            column: oldPos.column,
            scrollTop: oldCurrentFile.scrollTop ?? 0,
            anchorHeadingSlug: oldCurrentFile.viewportAnchorSlug ?? undefined
          })
        }
        const nextPos = extractLineColumnFromTab(currentFile)
        pushNavigationLocation({
          pathname: currentFile.pathname ?? null,
          tabId: currentFile.id,
          line: nextPos.line,
          column: nextPos.column,
          scrollTop: currentFile.scrollTop ?? 0,
          anchorHeadingSlug: currentFile.viewportAnchorSlug ?? undefined
        })

        const targetSourceMode = isPlainTextDocumentPath(currentFile.pathname)
          ? true
          : typeof currentFile.sourceCodeMode === 'boolean'
            ? currentFile.sourceCodeMode
            : preferencesStore.sourceCodeModeEnabled
        currentFile.sourceCodeMode = targetSourceMode
        // Change the live editor surface before swapping `currentFile`. The
        // source/WYSIWYG transition watchers then flush the outgoing document,
        // never the incoming tab, while the persistent new-tab default remains
        // untouched.
        if (preferencesStore.sourceCode !== targetSourceMode) {
          preferencesStore.SET_MODE({ type: 'sourceCode', checked: targetSourceMode })
          preferencesStore.DISPATCH_EDITOR_VIEW_STATE({ sourceCode: targetSourceMode })
        }
        preferencesStore.DISPATCH_EDITOR_VIEW_STATE({
          readOnly: Boolean(currentFile.isReadOnly)
        })

        window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
        this.currentFile = currentFile
        this.activeTocSlug = viewportAnchorSlug ?? null
        didUpdateCurrentFile = true

        if (!this.tabs.some((file) => file.id === currentFile.id)) {
          this.tabs = insertTabByPosition(
            this.tabs,
            currentFile,
            oldCurrentFile?.id ?? null,
            preferencesStore.newTabPosition
          )
          this.updateTabIdToIndex()
        }
        this.SYNC_TAB_LIFECYCLE()

        bus.emit('file-changed', {
          id,
          markdown,
          cursor,
          muyaIndexCursor,
          renderCursor: true,
          history,
          scrollTop,
          blocks,
          viewportAnchorSlug
        })
      }

      this.UPDATE_LINE_ENDING_MENU()
      this.UPDATE_ENCRYPTION_MENU()
      this._syncClosedTabsMenuState()
      if (didUpdateCurrentFile) {
        void commitSessionManifest()
      }
    },

    // This events are only used during window creation.
    LISTEN_FOR_BOOTSTRAP_WINDOW(): void {
      const preferencesStore = usePreferencesStore()
      const layoutStore = useLayoutStore()
      const projectStore = useProjectStore()
      const mainStore = useMainStore()

      // The command-center runtime listeners are installed synchronously by
      // app.vue before this bootstrap listener is registered. Runtime commands
      // can therefore be published deterministically instead of racing a timer.
      bus.emit('cmd::register-command', new FileEncodingCommand(this))
      bus.emit(
        'cmd::register-command',
        new QuickOpenCommand({
          editor: this,
          preferences: preferencesStore,
          project: projectStore
        })
      )
      bus.emit('cmd::register-command', new LineEndingCommand(this))
      bus.emit('cmd::register-command', new TrailingNewlineCommand(this))

      window.electron.ipcRenderer.on('mt::bootstrap-editor', (_, config) => {
        const {
          addBlankTab,
          markdownList,
          lineEnding,
          restoreLayoutState,
          sideBarVisibility,
          pinOutlineRight,
          tabBarVisibility,
          statusBarVisibility,
          sourceCodeModeEnabled,
          openFilesReadOnlyByDefault,
          hotExitEnabled,
          writeGeneration,
          writeWindowInstanceId
        } = config

        if (typeof writeGeneration === 'number' && writeGeneration > 0) {
          setActiveWindowWriteGeneration(writeGeneration, writeWindowInstanceId)
        }

        window.electron.ipcRenderer.send('mt::window-initialized')
        mainStore.SET_INITIALIZED()
        preferencesStore.SET_USER_PREFERENCE({
          endOfLine: lineEnding,
          restoreLayoutState,
          ...(typeof openFilesReadOnlyByDefault === 'boolean'
            ? { openFilesReadOnlyByDefault }
            : {}),
          ...(typeof hotExitEnabled === 'boolean'
            ? { hotExitEnabled }
            : {})
        })
        if (!restoreLayoutState) {
          layoutStore.SET_SIDE_BAR_WIDTH(DEFAULT_SIDE_BAR_WIDTH, { scheduleBufferUpdate: false })
        }
        const pinnedRight = !!pinOutlineRight
        layoutStore.SET_LAYOUT(
          {
            rightColumn: pinnedRight ? 'files' : DEFAULT_RIGHT_COLUMN,
            showSideBar: !!sideBarVisibility,
            pinOutlineRight: pinnedRight,
            showTabBar: !!tabBarVisibility,
            showStatusBar: statusBarVisibility !== false,
            splitEditor: false,
            splitTabId: null
          },
          { scheduleBufferUpdate: false }
        )
        layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
        preferencesStore.SET_MODE({
          type: 'sourceCode',
          checked: !!sourceCodeModeEnabled
        })

        if (addBlankTab) {
          this.NEW_UNTITLED_TAB({ selected: true })
        } else if (markdownList.length) {
          let isFirst = true
          for (const md of markdownList) {
            this.NEW_UNTITLED_TAB({
              markdown: md,
              selected: isFirst
            })
            isFirst = false
          }
        }
      })
    },

    // Open a new tab, optionally with content.
    LISTEN_FOR_NEW_TAB(): void {
      window.electron.ipcRenderer.on(
        'mt::open-new-tab',
        (_, markdownDocument, options = {}, selected = true) => {
          if (markdownDocument) {
            // Create tab with content.
            this.NEW_TAB_WITH_CONTENT({ markdownDocument, options, selected })
          } else {
            // Fallback: create a blank tab and always select it
            this.NEW_UNTITLED_TAB({})
          }
        }
      )

      window.electron.ipcRenderer.on(
        'mt::new-untitled-tab',
        (_, selected = true, markdown = '') => {
          // Create a blank tab
          this.NEW_UNTITLED_TAB({ markdown, selected })
        }
      )
      bus.on('mt::new-untitled-tab', (payload) => {
        const { selected = true, markdown = '' } =
          (payload as { selected?: boolean; markdown?: string } | undefined) ?? {}
        this.NEW_UNTITLED_TAB({ markdown, selected })
      })
    },

    CLOSE_TAB(file: IFileState | null = null): void {
      const target = file ?? this.currentFile
      if (target === null) return

      if (target.isSaved) {
        this.FORCE_CLOSE_TAB(target)
      } else {
        this.CLOSE_UNSAVED_TAB(target)
      }
    },

    LISTEN_FOR_CLOSE_TAB(): void {
      window.electron.ipcRenderer.on('mt::editor-close-tab', () => {
        this.CLOSE_TAB()
      })
      window.electron.ipcRenderer.on('mt::editor-reopen-closed-tab', () => {
        void this.REOPEN_CLOSED_TAB()
      })
      bus.on('mt::editor-close-tab', () => {
        this.CLOSE_TAB()
      })
      bus.on('mt::editor-reopen-closed-tab', () => {
        void this.REOPEN_CLOSED_TAB()
      })
    },

    LISTEN_FOR_TAB_CYCLE(): void {
      window.electron.ipcRenderer.on('mt::tabs-cycle-left', () => {
        this.CYCLE_TABS(false)
      })
      window.electron.ipcRenderer.on('mt::tabs-cycle-right', () => {
        this.CYCLE_TABS(true)
      })
      bus.on('mt::tabs-cycle-left', () => {
        this.CYCLE_TABS(false)
      })
      bus.on('mt::tabs-cycle-right', () => {
        this.CYCLE_TABS(true)
      })
    },

    LISTEN_FOR_SWITCH_TABS(): void {
      window.electron.ipcRenderer.on('mt::switch-tab-by-index', (_, index) => {
        this.SWITCH_TAB_BY_INDEX(index)
      })
      window.electron.ipcRenderer.on(
        'mt::switch-tab-by-file_path',
        (_, filePath, fragment, navigationSourceId, navigationSourceRevision, navigationSourceInteractionRevision) => {
          this.SWITCH_TAB_BY_FILEPATH(
            filePath, fragment, navigationSourceId, navigationSourceRevision, navigationSourceInteractionRevision
          )
        }
      )
    },

    FORCE_CLOSE_TAB(
      file: IFileState,
      rememberClosed = true,
      options?: { notifyMain?: boolean; discardDraft?: boolean; skipDraftCancel?: boolean }
    ): void {
      const { tabs, currentFile } = this
      // A text-only mutation may still have its expensive snapshot debounced
      // in editor.vue. Flush it while the outgoing tab is still current;
      // captureEditorSnapshot intentionally rejects a stale currentFile id.
      if (currentFile?.id === file.id) {
        this.flushActiveEditorForTabSwitch()
      }
      const index = tabs.findIndex((t) => t.id === file.id)
      if (index > -1) {
        const closedTab = tabs[index]
        if (closedTab && rememberClosed) this._recordClosedTab(closedTab)
        tabs.splice(index, 1)
        this.pinnedTabIds = this.pinnedTabIds.filter((id) => id !== file.id)
        this.updateTabIdToIndex()
      }

      if (file.id) {
        autosaveQueue.cancel(file.id)
        delete this.savingByTabId[file.id]
        delete this.unlinkedTabIds[file.id]
        documentRevisionSnapshots.release(file.id)
        delete this.durabilityByTabId[file.id]
        this.CLEAR_SAVE_FAILURE_STATE(file.id)
        this.revokeRemoteImageTabSession(file.id)
        void window.lightboxRedact?.clearTab({ tabId: file.id }).catch(() => undefined)
        void imageInsertionCoordinator.handleTabClosedCleanup(file.id, {
          retainedInDrafts: Boolean(options?.skipDraftCancel || options?.discardDraft === false)
        })
        codeExecutionOutputs.clearTab(file.id)
        if (file.isEncrypted) {
          void window.documentEncryption?.lockDocument({ tabId: file.id, pathname: file.pathname }).catch(() => undefined)
          file.markdown = ''
          file.history = { stack: [], index: -1 }
          file.blocks = undefined
          file.cursor = null
        }
      }

      this.updateTabIdToIndex() // Update before sending it out to prevent stale mappings.

      if (currentFile && file.id === currentFile.id) {
        const fileState: IFileState | null =
          this.tabs[index] ?? this.tabs[index - 1] ?? this.tabs[0] ?? null
        this.currentFile = fileState
        if (fileState && typeof fileState.markdown === 'string') {
          const { id, markdown, cursor, history, pathname, scrollTop, blocks, muyaIndexCursor } =
            fileState
          window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
          bus.emit('file-changed', {
            id,
            markdown,
            cursor,
            muyaIndexCursor,
            renderCursor: true,
            history,
            scrollTop,
            blocks
          })
        } else {
          window.DIRNAME = ''
        }
      }

      if (this.tabs.length === 0) {
        this.listToc = markRaw([])
        this.toc = markRaw([])
        this.activeTocSlug = null
      }

      const { pathname } = file
      preservedMixedEolByTabId.delete(file.id)
      const retiredMeta = takeTabWriteIdentity(file.id)
      if (pathname && (options?.notifyMain ?? true)) {
        evictLastPersistedViewState(pathname)
        if (retiredMeta) {
          window.electron.ipcRenderer.send('mt::window-tab-closed', pathname, file.id, retiredMeta)
        } else {
          window.electron.ipcRenderer.send('mt::window-tab-closed', pathname, file.id)
        }
      }
      this.SYNC_TAB_LIFECYCLE()
      if (options?.discardDraft) {
        void discardDraftForTab(file.id)
      } else if (!options?.skipDraftCancel) {
        cancelDraftForTab(file.id)
      }
      void commitSessionManifest()
    },

    GET_TAB_SAVE_STATUS(tabId?: string, now?: number): DerivedSaveStatus {
      const tab = tabId ? this.tabs.find((item) => item.id === tabId) : this.currentFile
      const id = tab?.id ?? ''
      return deriveSaveStatus({
        tab,
        isSaving: Boolean(id && this.savingByTabId[id]),
        isUnlinked: Boolean(id && this.unlinkedTabIds[id]),
        saveFailure: id ? this.saveFailureByTabId[id] ?? null : null,
        lastSavedAt: id ? this.lastSavedAtByTabId[id] ?? null : null,
        lastExternalReload: id ? this.lastExternalReloadByTabId[id] ?? null : null,
        ...(typeof now === 'number' ? { now } : {})
      })
    },

    OPEN_UNSAVED_CLOSE_MODAL(files: IFileState[]): void {
      if (!files.length) return
      this.unsavedCloseModalState = {
        files: files.map((file) => {
          const failure = this.saveFailureByTabId[file.id]
          return {
            id: file.id,
            filename: file.filename,
            pathname: file.pathname || '',
            isUntitled: !file.pathname,
            saveFailed: Boolean(failure),
            ...(failure?.summary ? { failureSummary: failure.summary } : {})
          }
        })
      }
    },

    CLOSE_UNSAVED_CLOSE_MODAL(): void {
      this.unsavedCloseModalState = null
    },

    _lockTabForExternalEncryption(tab: IFileState): void {
      const expectedGeneration = getDraftGenerationForTab(tab.id)
      autosaveQueue.cancel(tab.id)
      delete this.savingByTabId[tab.id]
      documentRevisionSnapshots.release(tab.id)
      tab.markdown = ''
      tab.history = { stack: [], index: -1 }
      tab.blocks = undefined
      tab.cursor = null
      tab.muyaIndexCursor = null
      tab.tocCollapsedKeys = []
      tab.isEncrypted = true
      tab.isLocked = true
      tab.isSaved = true
      this.CLEAR_SAVE_FAILURE_STATE(tab.id)
      if (this.currentFile?.id === tab.id) {
        this.listToc = markRaw([])
        this.toc = markRaw([])
        this.activeTocSlug = null
        bus.emit('file-changed', {
          id: tab.id,
          markdown: '',
          cursor: null,
          muyaIndexCursor: null,
          renderCursor: false,
          history: tab.history,
          scrollTop: 0,
          isReload: true
        })
      }
      this.UPDATE_ENCRYPTION_MENU()
      void clearEncryptedDraftForTab(tab.id, expectedGeneration)
      void commitSessionManifest()
    },

    RESOLVE_UNSAVED_CLOSE_MODAL(
      action: 'save' | 'retain' | 'discard' | 'cancel',
      selectedIds?: string[]
    ): void {
      const state = this.unsavedCloseModalState
      this.unsavedCloseModalState = null
      if (!state || action === 'cancel') return
      const targetIds = new Set(selectedIds?.length ? selectedIds : state.files.map((item) => item.id))
      const targets = this.tabs.filter((tab) => targetIds.has(tab.id))
      if (targets.length === 0) return

      if (action === 'retain') {
        for (const tab of targets) {
          this.FORCE_CLOSE_TAB(tab, true, { skipDraftCancel: true })
        }
        return
      }
      if (action === 'discard') {
        for (const tab of targets) {
          this.FORCE_CLOSE_TAB(tab, false, { discardDraft: true })
        }
        return
      }
      const boundToSaveAndClose = targets.filter(
        (tab) => Boolean(tab.pathname) && !this.saveFailureByTabId[tab.id]
      )
      if (boundToSaveAndClose.length > 0) {
        sendSaveAndCloseTabs(
          boundToSaveAndClose.map((file) => ({
            id: file.id,
            pathname: file.pathname,
            filename: file.filename,
            markdown: snapshotMarkdownForFile(file),
            options: deepClone(getOptionsFromState(file)),
            revision: getDocumentRevision(file.id)
          }))
        )
      }
      for (const tab of targets) {
        if (this.saveFailureByTabId[tab.id] || !tab.pathname) {
          this.FILE_SAVE_AS(tab.id)
        }
      }
    },

    CLOSE_UNSAVED_TAB(file: IFileState): void {
      if (this.IS_TAB_IN_SAVE_CONFLICT(file.id)) {
        this.activeCloseGuardTabId = file.id
        return
      }
      this.OPEN_UNSAVED_CLOSE_MODAL([file])
    },

    CLOSE_RIGHT_TABS(file: IFileState | null = null): void {
      const target = file ?? this.currentFile
      if (!target) return

      const rightTabIds = getTabIdsToCloseRight(this.tabs, target.id)
      const rightTabs = rightTabIds
        .map((id) => this.tabs.find((candidate) => candidate.id === id))
        .filter((tab): tab is IFileState => Boolean(tab))
      this._closeTabBatch(rightTabs)
    },

    TOGGLE_TAB_PIN(file: IFileState | null = null): void {
      const target = file ?? this.currentFile
      if (!target) return

      const isPinned = this.pinnedTabIds.includes(target.id)
      if (isPinned) {
        this.pinnedTabIds = this.pinnedTabIds.filter((id) => id !== target.id)
      } else {
        this.pinnedTabIds = [...this.pinnedTabIds, target.id]
      }
      this.NORMALIZE_PINNED_TABS()
      void commitSessionManifest()
    },

    NORMALIZE_PINNED_TABS(): void {
      if (this.tabs.length < 2) return
      const pinned = this.tabs.filter((tab) => this.pinnedTabIds.includes(tab.id))
      const unpinned = this.tabs.filter((tab) => !this.pinnedTabIds.includes(tab.id))
      const changed = pinned.some((tab, index) => this.tabs[index]?.id !== tab.id)
      if (!changed) return
      this.tabs = pinned.concat(unpinned)
      this.updateTabIdToIndex()
    },

    async REOPEN_CLOSED_TAB(): Promise<void> {
      if (this.closedTabs.length === 0) return
      const closedTab = this.closedTabs.shift()
      this._syncClosedTabsMenuState()
      if (!closedTab) return

      if (closedTab.pathname) {
        const existing = this.tabs.find((tab) =>
          window.fileUtils.isSamePathSync(tab.pathname, closedTab.pathname)
        )
        if (existing) {
          this.UPDATE_CURRENT_FILE(existing)
          return
        }

        if (typeof window.fileUtils?.isFile === 'function') {
          const existsOnDisk = await window.fileUtils.isFile(closedTab.pathname).catch(() => false)
          if (!existsOnDisk) {
            notice.notify({
              title: t('store.editor.fileNotFoundTitle'),
              message: closedTab.filename || closedTab.pathname,
              type: 'warning'
            })
            return
          }
        }
      }

      this.SHOW_TAB_VIEW(false)
      const stableClosedId =
        typeof closedTab.id === 'string' &&
        closedTab.id.length > 0 &&
        !this.tabs.some((tab) => tab.id === closedTab.id)
          ? closedTab.id
          : undefined
      const restored = createDocumentState(
        closedTab as unknown as Record<string, unknown>,
        stableClosedId
      )
      if (restored.isEncrypted) {
        restored.isLocked = true
        restored.markdown = ''
        restored.isSaved = true
      }
      await reopenDraftForTab(restored.id).catch(() => null)
      this.UPDATE_CURRENT_FILE(restored)
      if (closedTab.pinned) {
        this.pinnedTabIds = [...this.pinnedTabIds, restored.id]
        this.NORMALIZE_PINNED_TABS()
        void commitSessionManifest()
      }
      if (restored.pathname) useRecentDocumentsStore().RECORD_FILE(restored.pathname)
      bus.emit('file-loaded', {
        id: restored.id,
        markdown: restored.markdown,
        cursor: restored.cursor,
        contentAlreadyLoaded: true
      })
    },

    _closeTabBatch(candidates: IFileState[]): void {
      const unsaved: IFileState[] = []
      for (const tab of candidates) {
        if (tab.isSaved) {
          this.FORCE_CLOSE_TAB(tab)
        } else if (this.IS_TAB_IN_SAVE_CONFLICT(tab.id)) {
          this.activeCloseGuardTabId = tab.id
        } else {
          unsaved.push(tab)
        }
      }
      if (unsaved.length > 0) {
        this.OPEN_UNSAVED_CLOSE_MODAL(unsaved)
      }
    },

    CLOSE_OTHER_TABS(file: IFileState): void {
      this._closeTabBatch(this.tabs.filter((f) => f.id !== file.id))
    },

    CLOSE_SAVED_TABS(): void {
      this.tabs
        .filter((f) => f.isSaved)
        .forEach((tab) => {
          this.CLOSE_TAB(tab)
        })
    },

    CLOSE_ALL_TABS(): void {
      this._closeTabBatch(this.tabs.slice())
    },

    CLOSE_TABS(
      tabIdList: string[],
      rememberClosed = true,
      options?: { discardDrafts?: boolean; skipDraftCancel?: boolean }
    ): void {
      if (!tabIdList || tabIdList.length === 0) return

      // CLOSE_TABS changes currentFile directly below instead of going through
      // UPDATE_CURRENT_FILE, so preserve the same outgoing-tab flush boundary
      // before removing the active tab from the store.
      if (this.currentFile && tabIdList.includes(this.currentFile.id)) {
        this.flushActiveEditorForTabSwitch()
      }

      let tabIndex = 0
      tabIdList.forEach((id) => {
        const index = this.tabs.findIndex((f) => f.id === id)
        if (index === -1) return

        const closed = this.tabs[index]
        const { pathname } = closed ?? { pathname: '' }

        if (closed && rememberClosed) this._recordClosedTab(closed)

        preservedMixedEolByTabId.delete(id)
        const retiredMeta = takeTabWriteIdentity(id)
        if (pathname) {
          evictLastPersistedViewState(pathname)
          if (retiredMeta) {
            window.electron.ipcRenderer.send('mt::window-tab-closed', pathname, id, retiredMeta)
          } else {
            window.electron.ipcRenderer.send('mt::window-tab-closed', pathname, id)
          }
        }

        autosaveQueue.cancel(id)
        if (options?.discardDrafts) {
          void discardDraftForTab(id)
        } else if (!options?.skipDraftCancel) {
          cancelDraftForTab(id)
        }
        if (closed?.isEncrypted) {
          void window.documentEncryption?.lockDocument({ tabId: id, pathname }).catch(() => undefined)
          closed.markdown = ''
          closed.history = { stack: [], index: -1 }
          closed.blocks = undefined
          closed.cursor = null
        }
        this.tabs.splice(index, 1)
        delete this.durabilityByTabId[id]
        this.CLEAR_SAVE_FAILURE_STATE(id)
        this.revokeRemoteImageTabSession(id)
        void window.lightboxRedact?.clearTab({ tabId: id }).catch(() => undefined)
        codeExecutionOutputs.clearTab(id)
        this.pinnedTabIds = this.pinnedTabIds.filter((tabId) => tabId !== id)
        if (this.currentFile?.id === id) {
          this.currentFile = null
          window.DIRNAME = ''
          if (tabIdList.length === 1) {
            tabIndex = index
          }
        }
      })

      this.updateTabIdToIndex() // Update before sending it out to prevent stale mappings.

      if (this.currentFile == null && this.tabs.length > 0) {
        this.currentFile = this.tabs[tabIndex] ?? this.tabs[tabIndex - 1] ?? this.tabs[0] ?? null
        if (this.currentFile && typeof this.currentFile.markdown === 'string') {
          const { id, markdown, cursor, history, pathname, scrollTop, blocks, muyaIndexCursor } =
            this.currentFile
          window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
          bus.emit('file-changed', {
            id,
            markdown,
            cursor,
            muyaIndexCursor,
            renderCursor: true,
            history,
            scrollTop,
            blocks
          })
        }
      }

      if (this.tabs.length === 0) {
        this.listToc = markRaw([])
        this.toc = markRaw([])
        this.activeTocSlug = null
      }
      this.SYNC_TAB_LIFECYCLE()
      void commitSessionManifest()
    },

    EXCHANGE_TABS_BY_ID(tabIDs: { fromId: string; toId: string | null }): void {
      const { fromId, toId } = tabIDs
      const { tabs } = this
      const moveItem = <T>(arr: T[], from: number, to: number): boolean => {
        if (from === to) return true
        const len = arr.length
        const item = arr.splice(from, 1)
        if (item.length === 0) return false

        arr.splice(to, 0, item[0]!)
        return arr.length === len
      }

      const fromIndex = tabs.findIndex((t) => t.id === fromId)
      if (fromIndex === -1) return

      if (!toId) {
        moveItem(tabs, fromIndex, tabs.length - 1)
      } else {
        const toIndex = tabs.findIndex((t) => t.id === toId)
        if (toIndex === -1) return
        const realToIndex = fromIndex < toIndex ? toIndex - 1 : toIndex
        moveItem(tabs, fromIndex, realToIndex)
      }
      this.NORMALIZE_PINNED_TABS()
      this.updateTabIdToIndex()
      void commitSessionManifest()
    },

    RENAME_FILE(file: IFileState): void {
      this.UPDATE_CURRENT_FILE(file)
      bus.emit('rename')
    },

    // Direction is a boolean where false is left and true right.
    CYCLE_TABS(direction: boolean): void {
      const { tabs, currentFile } = this
      if (tabs.length <= 1) {
        return
      }

      const currentIndex = tabs.findIndex((t) => t.id === currentFile?.id)
      if (currentIndex === -1) {
        console.error('CYCLE_TABS: Cannot find current tab index.')
        return
      }

      let nextTabIndex: number
      if (!direction) {
        // Switch tab to the left.
        nextTabIndex = currentIndex === 0 ? tabs.length - 1 : currentIndex - 1
      } else {
        // Switch tab to the right.
        nextTabIndex = (currentIndex + 1) % tabs.length
      }

      const nextTab = tabs[nextTabIndex]
      if (!nextTab || !nextTab.id) {
        console.error(`CYCLE_TABS: Cannot find next tab (index="${nextTabIndex}").`)
        return
      }

      this.UPDATE_CURRENT_FILE(nextTab)
    },

    IS_LINK_NAVIGATION_CURRENT(options: TabOptions): boolean {
      const { navigationSourceId, navigationSourceRevision, navigationSourceInteractionRevision } = options
      const expected =
        navigationSourceId && typeof navigationSourceRevision === 'number'
          ? {
            documentId: navigationSourceId,
            revision: navigationSourceRevision,
            interactionRevision: navigationSourceInteractionRevision
          }
          : null
      const active = this.currentFile
        ? {
          documentId: this.currentFile.id,
          revision: getDocumentRevision(this.currentFile.id),
          interactionRevision: getExplicitEditorInteractionRevision()
        }
        : null
      return isLinkNavigationOriginCurrent(expected, active)
    },

    SWITCH_TAB_BY_FILEPATH(
      filePath: string,
      navigationFragment?: string,
      navigationSourceId?: string,
      navigationSourceRevision?: number,
      navigationSourceInteractionRevision?: number
    ): void {
      const { tabs } = this
      if (navigationFragment && !this.IS_LINK_NAVIGATION_CURRENT({
        navigationSourceId, navigationSourceRevision, navigationSourceInteractionRevision
      })) return

      if (!filePath) {
        console.warn('Invalid file path:', filePath)
        return
      }

      const nextTabIndex = tabs.findIndex((t) => isSameEditorPath(t.pathname, filePath))
      if (nextTabIndex === -1) {
        const now = Date.now()
        if (!hasRecentStaleReopen(filePath, now)) {
          staleReopenAttemptedAt.set(filePath, now)
          window.electron.ipcRenderer.send('mt::reopen-missing-tab', {
            pathname: filePath,
            ...(navigationFragment ? { navigationFragment } : {}),
            ...(typeof navigationSourceId === 'string' && navigationSourceId ? { navigationSourceId } : {}),
            ...(typeof navigationSourceRevision === 'number' ? { navigationSourceRevision } : {}),
            ...(typeof navigationSourceInteractionRevision === 'number'
              ? { navigationSourceInteractionRevision }
              : {})
          })
        } else {
          console.error('Cannot find tab with pathname:', filePath)
        }
        return
      }
      clearStaleReopen(filePath)
      const next = tabs[nextTabIndex]
      if (next) {
        this.UPDATE_CURRENT_FILE(next)
        if (navigationFragment) {
          bus.emit('navigate-document-fragment', {
            pathname: filePath, documentId: next.id, fragment: navigationFragment
          })
        }
      }
    },

    SWITCH_TAB_BY_INDEX(nextTabIndex: number): void {
      const { tabs, currentFile } = this
      if (nextTabIndex < 0 || nextTabIndex >= tabs.length) {
        console.warn('Invalid tab index:', nextTabIndex)
        return
      }

      const currentIndex = tabs.findIndex((t) => t.id === currentFile?.id)
      if (currentIndex === -1) {
        console.error('Cannot find current tab index.')
        return
      }

      const nextTab = tabs[nextTabIndex]
      if (!nextTab || !nextTab.id) {
        console.error(`Cannot find tab by index="${nextTabIndex}".`)
        return
      }
      this.UPDATE_CURRENT_FILE(nextTab)
    },

    /**
     * Create a new untitled tab, optionally seeded with markdown content.
     */
    NEW_UNTITLED_TAB({
      markdown: markdownString,
      selected,
      recoverySourcePath
    }: {
      markdown?: string
      selected?: boolean
      recoverySourcePath?: string
    }): void {
      if (selected == null) {
        selected = true
      }

      this.SHOW_TAB_VIEW(false)

      const preferencesStore = usePreferencesStore()
      const { defaultEncoding, endOfLine } = preferencesStore
      const fileState = getBlankFileState(
        this.tabs,
        defaultEncoding,
        endOfLine,
        markdownString ?? null
      )
      // Preserve Inkiva's existing window-surface behavior for newly created
      // documents: a tab created while the user is in Source starts in Source.
      // From this point onward the mode belongs to the tab and may diverge.
      fileState.sourceCodeMode = preferencesStore.sourceCode
      if (typeof recoverySourcePath === 'string') {
        fileState.recoverySourcePath = recoverySourcePath
      }

      if (selected) {
        const { id, markdown } = fileState
        this.UPDATE_CURRENT_FILE(fileState)
        // UPDATE_CURRENT_FILE already sends the document through the
        // `file-changed` path. Keep this event for the new-tab focus and
        // baseline work, but tell the editor not to build the same document a
        // second time.
        bus.emit('file-loaded', { id, markdown, contentAlreadyLoaded: true })
      } else {
        this.tabs = insertTabByPosition(
          this.tabs,
          fileState,
          this.currentFile?.id ?? null,
          preferencesStore.newTabPosition
        )
        this.updateTabIdToIndex()
        this.SYNC_TAB_LIFECYCLE()
        void commitSessionManifest()
      }
    },

    /**
     * Create a new tab from the given markdown document.
     */
    NEW_TAB_WITH_CONTENT({
      markdownDocument,
      options = {},
      selected
    }: {
      markdownDocument: MarkdownDocument | null | undefined
      options?: TabOptions
      selected?: boolean
    }): void {
      if (!markdownDocument) {
        console.warn('Cannot create a file tab without a markdown document!')
        this.NEW_UNTITLED_TAB({})
        return
      }

      if (typeof selected === 'undefined') {
        selected = true
      }

      const navigationAllowed = this.IS_LINK_NAVIGATION_CURRENT(options)
      if (options.navigationFragment && !navigationAllowed) selected = false
      const { currentFile, tabs } = this
      const { pathname } = markdownDocument
      if (pathname) useRecentDocumentsStore().RECORD_FILE(pathname)
      const requestedLine =
        typeof options.line === 'number' && Number.isInteger(options.line) && options.line > 0
          ? options.line
          : undefined
      const requestedColumn =
        typeof options.column === 'number' && Number.isInteger(options.column) && options.column > 0
          ? options.column
          : undefined
      const existingTab = tabs.find((t) =>
        window.fileUtils.isSamePathSync(t.pathname, pathname ?? '')
      )
      if (existingTab) {
        if (selected) this.UPDATE_CURRENT_FILE(existingTab)
        if (selected && options.navigationFragment && pathname) {
          bus.emit('navigate-document-fragment', {
            pathname, documentId: existingTab.id, fragment: options.navigationFragment
          })
        } else if (selected && requestedLine && pathname) {
          bus.emit('navigate-document-line', {
            pathname,
            documentId: existingTab.id,
            line: requestedLine,
            ...(requestedColumn ? { column: requestedColumn } : {})
          })
        }
        return
      }

      let keepTabBarState = false
      if (selected && currentFile) {
        const { isSaved, pathname: cfPath } = currentFile
        if (isSaved && !cfPath) {
          keepTabBarState = true
          this.FORCE_CLOSE_TAB(currentFile)
        }
      }

      if (!keepTabBarState) {
        this.SHOW_TAB_VIEW(false)
      }

      const { markdown, isMixedLineEndings } = markdownDocument
      const { navigationFragment } = options
      const persistentOptions = { ...options }
      delete persistentOptions.line
      delete persistentOptions.column
      delete persistentOptions.navigationFragment
      delete persistentOptions.navigationSourceId
      delete persistentOptions.navigationSourceRevision
      delete persistentOptions.navigationSourceInteractionRevision
      const docState = createDocumentState(
        Object.assign(
          {},
          markdownDocument as unknown as Record<string, unknown>,
          persistentOptions as Record<string, unknown>
        )
      )
      if (isPlainTextDocumentPath(docState.pathname)) {
        docState.sourceCodeMode = true
      } else if (typeof docState.sourceCodeMode !== 'boolean') {
        docState.sourceCodeMode = usePreferencesStore().sourceCode
      }
      const resolvedReadOnly = resolveOpenedReadOnlyState(
        markdownDocument,
        options,
        pathname,
        Boolean(usePreferencesStore().openFilesReadOnlyByDefault)
      )
      Object.assign(docState, resolvedReadOnly)
      const { id, cursor } = docState
      const openedBaseFileVersion = (markdownDocument as { baseFileVersion?: number }).baseFileVersion
      if (pathname) {
        clearStaleReopen(pathname)
      }
      const openedDiskDigest = (markdownDocument as { diskDigest?: string }).diskDigest
      if (pathname && (typeof openedBaseFileVersion === 'number' || typeof openedDiskDigest === 'string')) {
        recordObservedBaseFileVersion(id, pathname, openedBaseFileVersion, false, openedDiskDigest)
      }

      if (selected) {
        this.UPDATE_CURRENT_FILE(docState)
        // UPDATE_CURRENT_FILE already sends the document through the
        // `file-changed` path. Keep this event for the new-tab focus and
        // baseline work, but tell the editor not to build the same document a
        // second time.
        bus.emit('file-loaded', { id, markdown, cursor, contentAlreadyLoaded: true })
        if (navigationFragment && pathname) {
          bus.emit('navigate-document-fragment', { pathname, documentId: id, fragment: navigationFragment })
        } else if (requestedLine && pathname) {
          bus.emit('navigate-document-line', {
            pathname,
            documentId: id,
            line: requestedLine,
            ...(requestedColumn ? { column: requestedColumn } : {})
          })
        }
      } else {
        this.tabs = insertTabByPosition(
          this.tabs,
          docState,
          this.currentFile?.id ?? null,
          usePreferencesStore().newTabPosition
        )
        this.updateTabIdToIndex()
        this.SYNC_TAB_LIFECYCLE()
        void commitSessionManifest()
      }

      if (isMixedLineEndings) {
        const { filename, lineEnding } = markdownDocument
        if (typeof lineEnding === 'string') {
          this.pushTabNotification({
            tabId: id,
            msg: t('store.editor.mixedLineEndingsNormalized', {
              name: filename,
              lineEnding: lineEnding.toUpperCase()
            })
          })
        }
      }
    },

    SHOW_TAB_VIEW(always: boolean): void {
      const { tabs } = this
      const layoutStore = useLayoutStore()
      if (always || tabs.length === 1) {
        layoutStore.SET_LAYOUT({ showTabBar: true })
        layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
      }
    },

    SET_SAVE_STATUS_WHEN_REMOVE({
      pathname,
      isDirectory = false
    }: {
      pathname: string
      isDirectory?: boolean
    }): void {
      let didUpdateSaveStatus = false
      this.tabs.forEach((f) => {
        if (!f.pathname) return
        const isMatch =
          window.fileUtils.isSamePathSync(f.pathname, pathname) ||
          (isDirectory && window.fileUtils.isChildOfDirectory(pathname, f.pathname))
        if (isMatch) {
          f.isSaved = false
          didUpdateSaveStatus = true
        }
      })
      if (didUpdateSaveStatus) {
        scheduleSessionManifestCommit()
      }
    },

    /**
     * Replaces the table of contents with a fresh snapshot from the engine.
     *
     * Used on file load and tab switch, where the engine fires no `json-change`
     * event (so `LISTEN_FOR_CONTENT_CHANGE` never runs and the TOC would
     * otherwise stay empty until the first edit). The default `force` behavior
     * is an unconditional re-seed for load/switch. The debounced edit path can
     * pass `false` to avoid rebuilding the tree when the heading snapshot is
     * unchanged.
     * @param toc Flat list of headings returned by `muya.getTOC()`.
     * @param force Rebuild even when the incoming snapshot matches the old one.
     */
    UPDATE_TOC(toc: TocItem[], force = true): boolean {
      const nextToc = toc ?? []
      if (!force && isSameTocSnapshot(nextToc, this.listToc)) return false

      this.listToc = markRaw(nextToc)
      this.toc = markRaw(listToTree<TocItem>(nextToc))
      const slugIndex = getTocSlugIndex(this, this.listToc)
      if (this.activeTocSlug && !slugIndex.has(this.activeTocSlug)) {
        this.activeTocSlug = null
        if (this.currentFile) this.currentFile.viewportAnchorSlug = null
      }
      return true
    },

    UPDATE_ACTIVE_TOC(slug: string | null): void {
      if (slug === null) {
        this.activeTocSlug = null
        if (this.currentFile) this.currentFile.viewportAnchorSlug = null
        scheduleSessionManifestCommit()
        return
      }
      if (getTocSlugIndex(this, this.listToc).has(slug)) {
        this.activeTocSlug = slug
        if (this.currentFile) this.currentFile.viewportAnchorSlug = slug
        scheduleSessionManifestCommit()
      }
    },

    SET_TOC_COLLAPSED_KEYS(keys: string[]): void {
      if (!this.currentFile) return
      this.currentFile.tocCollapsedKeys = [...new Set(keys.filter((key) => !!key))]
      scheduleSessionManifestCommit()
    },

    SET_HEADING_COLLAPSE_STATE(
      state: ReadonlyArray<{ key: string; level?: number; collapsed: boolean; collapsible?: boolean }>
    ): void {
      const next: Record<string, { collapsed: boolean; collapsible: boolean }> = {}
      for (const entry of state) {
        if (!entry.key) continue
        next[entry.key] = {
          collapsed: Boolean(entry.collapsed),
          collapsible: entry.collapsible ?? true
        }
      }
      this.headingCollapseBySlug = next
    },

    // Content change from realtime preview editor and source code editor
    // There is a chance that this event is fired AFTER the tab is switched.
    LISTEN_FOR_CONTENT_CHANGE({
      id,
      markdown,
      revision: incomingRevision,
      wordCount,
      cursor,
      muyaIndexCursor,
      history,
      toc,
      blocks,
      preserveTrailingNewlines,
      skipAutoSave
    }: ContentChangePayload): void {
      const preferencesStore = usePreferencesStore()
      const { autoSave } = preferencesStore
      if (!id) {
        throw new Error('Listen for document change but id was not set!')
      } else if (this.tabs.length === 0) {
        return
      } else if (!(id in this.tabIdToIndex)) {
        // This only happens when the sourceCode tries to write a stale id via prepareTabSwitch() but the tab
        // has already been closed. In this case we can safely ignore the update.
        return
      }

      const tab = this.tabs[this.tabIdToIndex[id]!]
      if (!tab) return

      const { filename, pathname, markdown: oldMarkdown, trimTrailingNewline } = tab

      const currentRevision = getDocumentRevision(id)
      if (incomingRevision !== undefined && incomingRevision < currentRevision) {
        // A deferred result from an older revision must never overwrite the
        // authoritative tab state or repopulate the current snapshot cache.
        return
      }

      if (!preserveTrailingNewlines) {
        markdown = adjustTrailingNewlines(markdown, trimTrailingNewline)
      }
      const revision =
        incomingRevision ??
        (markdown !== oldMarkdown ? nextDocumentRevision(id) : getDocumentRevision(id))
      documentRevisionSnapshots.seedMarkdown(id, revision, markdown)
      tab.markdown = markdown

      if (oldMarkdown.length === 0 && markdown.length === 1 && markdown[0] === '\n') {
        scheduleDraftSave(id)
        return
      }

      if (wordCount) tab.wordCount = wordCount
      if (cursor) tab.cursor = cursor
      if (muyaIndexCursor) tab.muyaIndexCursor = muyaIndexCursor
      if (history) tab.history = history
      if (blocks !== undefined) tab.blocks = blocks

      // Only update TOC if it's the current file
      if (id === this.currentFile?.id && toc) {
        this.UPDATE_TOC(toc, false)
      }

      const lastEditIndex = tab.history.lastEditIndex
      const editEntry =
        typeof lastEditIndex === 'number' && lastEditIndex >= 0
          ? tab.history.stack[lastEditIndex]
          : undefined
      const historyMarksDirty =
        (typeof lastEditIndex === 'number' &&
          lastEditIndex >= 0 &&
          editEntry !== undefined &&
          editEntry.id !== tab.lastSavedHistoryId) ||
        (lastEditIndex === -1 &&
          tab.lastSavedHistoryId !== -1 &&
          tab.lastSavedHistoryId !== tab.history.lastInitIndex) // Edge Case: Undo to original content (lastEditIndex === -1) after saving means we cant use the lastEditIndex. Compare it against the lastInitIndex instead.
      const isDirty = history === undefined ? markdown !== oldMarkdown : historyMarksDirty
      if (isDirty) {
        preservedMixedEolByTabId.delete(id)
        tab.isSaved = false
        this.durabilityByTabId[id] = markDocumentDirty(
          this.ENSURE_DOCUMENT_DURABILITY(id),
          revision
        )
      } else if (history !== undefined && tab.lastSavedHistoryId !== -1 && !tab.recoveredCopy) {
        // Check here is to prevent it from overriding a restored .isSaved state
        tab.isSaved = true // An undo can trigger this
      }
      const preserved = preservedMixedEolByTabId.get(id)
      if (preserved && (markdown !== preserved.lfMarkdown || revision !== preserved.revision)) {
        preservedMixedEolByTabId.delete(id)
      }

      // A queued/in-flight write may contain an older dirty revision. When a
      // subsequent edit (including undo) is clean relative to disk, enqueue
      // the newest content if work already exists so the queue converges to
      // the current document instead of leaving a stale write as the final
      // on-disk state.
      if (
        !skipAutoSave &&
        pathname &&
        autoSave &&
        (isDirty || (incomingRevision !== undefined && autosaveQueue.hasWork(id)))
      ) {
        const options = getOptionsFromState(tab)
        this.HANDLE_AUTO_SAVE({
          id,
          revision,
          filename,
          pathname,
          markdown: resolveSaveMarkdown(
            id,
            documentRevisionSnapshots.readMarkdown(id, revision) ?? markdown,
            revision
          ),
          options
        })
      }
      scheduleDraftSave(id)
    },

    HANDLE_AUTO_SAVE({
      id,
      revision,
      filename,
      pathname,
      markdown,
      options
    }: AutoSavePayload): void {
      if (!id || !pathname) {
        throw new Error('HANDLE_AUTO_SAVE: Invalid tab.')
      }
      const tabIndex = this.tabIdToIndex[id]
      const tab = tabIndex == null ? undefined : this.tabs[tabIndex]
      if (
        tab?.isReadOnly ||
        tab?.readOnlySource === 'os-readonly' ||
        this.autosavePausedByTabId[id]
      ) {
        autosaveQueue.cancelPendingAutosave(id)
        return
      }

      const preferencesStore = usePreferencesStore()
      const { autoSaveDelay } = preferencesStore
      const projectStore = useProjectStore()
      const defaultPath = getRootFolderFromState(projectStore)
      const writeMeta = buildTabWriteMeta(id, 'autosave')
      autosaveQueue.schedule(
        {
          id,
          revision,
          filename,
          pathname,
          markdown,
          options: deepClone(options),
          defaultPath,
          trigger: 'autosave',
          windowGeneration: writeMeta?.windowGeneration,
          tabInstanceId: writeMeta?.tabInstanceId,
          requestId: writeMeta?.requestId,
          basePathOpSeq: writeMeta?.basePathOpSeq
        },
        autoSaveDelay
      )
    },

    SELECTION_CHANGE(changes: SelectionChange): void {
      const { start, end } = changes
      if (this.currentFile && start.key === end.key && start.block?.text) {
        const value = start.block.text.substring(start.offset, end.offset)
        this.currentFile.searchMatches = {
          matches: [],
          index: -1,
          value
        }
      }

      const { windowId } = window.inkiva?.env ?? { windowId: -1 }
      window.electron.ipcRenderer.send(
        'mt::editor-selection-changed',
        windowId,
        createApplicationMenuState(changes)
      )
    },

    // Advance the runtime dirty revision without serializing the document.
    // The editor calls this at the mutation boundary; the eventual content
    // snapshot carries the same revision into the single-flight autosave queue.
    MARK_CONTENT_DIRTY(id: string): number {
      if (!id) return 0
      const index = this.tabIdToIndex[id]
      const tab = index == null ? undefined : this.tabs[index]
      if (tab?.isReadOnly) {
        return getDocumentRevision(id)
      }
      const revision = nextDocumentRevision(id)
      if (tab) {
        tab.isSaved = false
        this.durabilityByTabId[id] = markDocumentDirty(
          this.ENSURE_DOCUMENT_DURABILITY(id),
          revision
        )
      }
      return revision
    },

    // Persist the caret for a tab without the heavy content-change pipeline. A
    // pure caret move (click / arrow key) fires `selection-change` but NOT
    // `json-change`, so `tab.cursor` — the position replayed when the tab is
    // re-activated — would otherwise only ever track the last EDIT, losing a
    // click-moved caret across an in-session tab switch. Lightweight by design:
    // it only stores the serialized caret, skipping markdown/blocks/TOC re-derivation
    // and the save/dirty bookkeeping LISTEN_FOR_CONTENT_CHANGE performs.
    PERSIST_CURSOR(id: string, cursor: unknown): void {
      if (!id || !cursor) return
      const index = this.tabIdToIndex[id]
      if (index == null) return
      const tab = this.tabs[index]
      if (tab) tab.cursor = cursor
    },

    PERSIST_MUYA_INDEX_CURSOR(id: string, cursor: unknown): void {
      if (!id || !cursor) return
      const index = this.tabIdToIndex[id]
      if (index == null) return
      const tab = this.tabs[index]
      if (tab) tab.muyaIndexCursor = cursor
    },

    SELECTION_FORMATS(formats: SelectionFormat[]): void {
      const { windowId } = window.inkiva?.env ?? { windowId: -1 }
      window.electron.ipcRenderer.send(
        'mt::update-format-menu',
        windowId,
        createSelectionFormatState(formats)
      )
    },

    EXPORT({ type, content, pageOptions, reuseLastPath, selfContained, blockRemoteImages }: ExportPayload): void {
      if (this.currentFile === null) return

      let title = ''
      const { listToc } = this
      if (listToc && listToc.length > 0) {
        let headerRef: TocItem | undefined = listToc[0]
        const len = Math.min(listToc.length, 6)
        for (let i = 1; i < len; ++i) {
          if (headerRef?.lvl === 1) break
          const header = listToc[i]
          if (header && headerRef && (headerRef.lvl ?? 0) > (header.lvl ?? 0)) {
            headerRef = header
          }
        }
        title = headerRef?.content ?? ''
      }

      const { filename, pathname } = this.currentFile
      window.electron.ipcRenderer.send('mt::response-export', {
        type: type as ExportPayload['type'] as never,
        title,
        content: content ?? '',
        filename,
        pathname,
        pageOptions: pageOptions ?? {},
        reuseLastPath: reuseLastPath ?? false,
        selfContained: Boolean(selfContained),
        blockRemoteImages: Boolean(blockRemoteImages)
      })
    },

    LISTEN_FOR_EXPORT_SUCCESS(): void {
      window.electron.ipcRenderer.on('mt::export-success', (_, payload) => {
        const filePath = payload?.filePath ?? ''
        const missingCount = typeof payload?.missingImageCount === 'number' ? payload.missingImageCount : 0
        const name = window.path.basename(filePath)
        const message =
          missingCount > 0
            ? t('store.editor.exportSuccessMessageWithMissingImages', { name, count: missingCount })
            : t('store.editor.exportSuccessMessage', { name })
        notice
          .notify({
            title: t('store.editor.exportSuccessTitle'),
            message,
            showConfirm: true
          })
          .then(() => {
            window.electron.shell.showItemInFolder(filePath)
          })
      })
    },

    PRINT_RESPONSE(): void {
      window.electron.ipcRenderer.send('mt::response-print')
    },

    LISTEN_FOR_PRINT_SERVICE_CLEARUP(): void {
      window.electron.ipcRenderer.on('mt::print-service-clearup', () => {
        bus.emit('print-service-clearup')
      })
    },

    SET_LINE_ENDING(lineEnding: LineEnding | string): void {
      if (!this.currentFile) return
      const { lineEnding: oldLineEnding } = this.currentFile
      if (lineEnding !== oldLineEnding || this.currentFile.isMixedLineEndings) {
        preservedMixedEolByTabId.delete(this.currentFile.id)
        this.currentFile.isMixedLineEndings = false
        this.currentFile.lineEnding = lineEnding
        this.currentFile.adjustLineEndingOnSave = lineEnding !== 'lf'
        this.UPDATE_LINE_ENDING_MENU()
        scheduleDraftSave(this.currentFile.id)
      }
    },

    LISTEN_FOR_SET_LINE_ENDING(): void {
      window.electron.ipcRenderer.on('mt::set-line-ending', (_, lineEnding) => {
        this.SET_LINE_ENDING(lineEnding)
      })
      bus.on('mt::set-line-ending', (lineEnding) => {
        this.SET_LINE_ENDING(lineEnding as LineEnding)
      })
    },

    LISTEN_FOR_SET_ENCODING(): void {
      bus.on('mt::set-file-encoding', (encodingName) => {
        if (!this.currentFile) return
        const { encoding } = this.currentFile.encoding
        if (encoding !== encodingName) {
          this.currentFile.encoding.encoding = encodingName as string
          this.currentFile.encoding.isBom = false
          scheduleDraftSave(this.currentFile.id)
        }
      })
    },

    LISTEN_FOR_SET_FINAL_NEWLINE(): void {
      bus.on('mt::set-final-newline', (value) => {
        if (!this.currentFile) return
        const { trimTrailingNewline } = this.currentFile
        if (trimTrailingNewline !== value) {
          preservedMixedEolByTabId.delete(this.currentFile.id)
          this.currentFile.trimTrailingNewline = value as number
          scheduleDraftSave(this.currentFile.id)
        }
      })
    },

    SET_TAB_READ_ONLY(tabId: string, readOnly: boolean): void {
      const index = this.tabIdToIndex[tabId]
      const tab = index == null ? undefined : this.tabs[index]
      if (!tab) return
      // OS read-only files cannot be silently unlocked as writable; show the
      // intercept bar instead unless re-locking an in-memory edit session.
      if (tab.readOnlySource === 'os-readonly' && !readOnly) {
        if (this.currentFile?.id === tab.id) {
          this.NOTIFY_READ_ONLY_BLOCKED()
        }
        return
      }
      // Untitled drafts have no disk backing path and always stay editable.
      const nextReadOnly = Boolean(tab.pathname) && Boolean(readOnly)
      tab.isReadOnly = nextReadOnly
      if (tab.readOnlySource !== 'os-readonly') {
        tab.readOnlySource = nextReadOnly ? 'user' : 'none'
        tab.readOnlyReason = undefined
      }
      if (nextReadOnly) {
        autosaveQueue.cancel(tab.id)
      } else if (this.readOnlyBlockedHintTabId === tab.id) {
        this.CLEAR_READ_ONLY_BLOCKED_HINT()
      }
      if (this.currentFile?.id === tab.id) {
        usePreferencesStore().DISPATCH_EDITOR_VIEW_STATE({ readOnly: nextReadOnly })
      }
      scheduleSessionManifestCommit()
    },

    ENABLE_IN_MEMORY_EDIT_FOR_OS_READONLY(targetTabId?: string): void {
      const tab =
        typeof targetTabId === 'string'
          ? this.tabs.find((t) => t.id === targetTabId)
          : this.currentFile
      if (!tab || tab.readOnlySource !== 'os-readonly') return
      tab.isReadOnly = false
      if (this.readOnlyBlockedHintTabId === tab.id) {
        this.CLEAR_READ_ONLY_BLOCKED_HINT()
      }
      if (this.currentFile?.id === tab.id) {
        usePreferencesStore().DISPATCH_EDITOR_VIEW_STATE({ readOnly: false })
      }
      scheduleSessionManifestCommit()
    },

    NOTIFY_READ_ONLY_BLOCKED(): void {
      const tab = this.currentFile
      if (!tab || !tab.isReadOnly) return
      this.readOnlyBlockedHintTabId = tab.id
      if (readOnlyBlockedHintTimer) {
        clearTimeout(readOnlyBlockedHintTimer)
      }
      const timeoutMs = tab.readOnlySource === 'os-readonly' ? 8000 : 3000
      readOnlyBlockedHintTimer = setTimeout(() => {
        readOnlyBlockedHintTimer = null
        this.readOnlyBlockedHintTabId = null
      }, timeoutMs)
    },

    CLEAR_READ_ONLY_BLOCKED_HINT(): void {
      if (readOnlyBlockedHintTimer) {
        clearTimeout(readOnlyBlockedHintTimer)
        readOnlyBlockedHintTimer = null
      }
      this.readOnlyBlockedHintTabId = null
    },

    recordBlockedRemoteImage(tabId: string, item: { src: string; alt?: string; host: string }): void {
      if (!tabId || !item.src) return
      const existing = this.blockedRemoteImagesByTab[tabId] ?? []
      if (existing.some((entry) => entry.src === item.src)) return
      this.blockedRemoteImagesByTab = {
        ...this.blockedRemoteImagesByTab,
        [tabId]: [...existing, item]
      }
    },

    clearBlockedRemoteImages(tabId: string): void {
      if (!tabId || !this.blockedRemoteImagesByTab[tabId]) return
      const next = { ...this.blockedRemoteImagesByTab }
      delete next[tabId]
      this.blockedRemoteImagesByTab = next
    },

    allowRemoteImagesForTab(tabId: string): void {
      if (!tabId) return
      this.temporarilyAllowedRemoteImageTabs = {
        ...this.temporarilyAllowedRemoteImageTabs,
        [tabId]: true
      }
      this.reopenRemoteImageBanner(tabId)
      this.clearBlockedRemoteImages(tabId)
      window.electron?.ipcRenderer?.send('mt::remote-image-guard-set-tab-allowed', {
        tabId,
        allowed: true
      })
    },

    dismissRemoteImageBanner(tabId: string): void {
      if (!tabId) return
      this.dismissedRemoteImageBannerByTab = {
        ...this.dismissedRemoteImageBannerByTab,
        [tabId]: true
      }
    },

    reopenRemoteImageBanner(tabId: string): void {
      if (!tabId || !this.dismissedRemoteImageBannerByTab[tabId]) return
      const next = { ...this.dismissedRemoteImageBannerByTab }
      delete next[tabId]
      this.dismissedRemoteImageBannerByTab = next
    },

    revokeRemoteImageTabSession(tabId: string): void {
      if (!tabId) return
      if (this.temporarilyAllowedRemoteImageTabs[tabId]) {
        const next = { ...this.temporarilyAllowedRemoteImageTabs }
        delete next[tabId]
        this.temporarilyAllowedRemoteImageTabs = next
      }
      this.reopenRemoteImageBanner(tabId)
      this.clearBlockedRemoteImages(tabId)
      window.electron?.ipcRenderer?.send('mt::remote-image-guard-revoke-tab', tabId)
    },

    syncActiveRemoteImageTab(tabId: string | null | undefined): void {
      window.electron?.ipcRenderer?.send('mt::remote-image-guard-set-active-tab', tabId ?? null)
    },

    isRemoteImageBlockingActiveForTab(tabId: string | null | undefined): boolean {
      const preferencesStore = usePreferencesStore()
      if (!preferencesStore.blockRemoteImages) return false
      if (tabId && this.temporarilyAllowedRemoteImageTabs[tabId]) return false
      return true
    },

    isRemoteImageBlockedForTab(tabId: string | null | undefined, src: string): boolean {
      if (!this.isRemoteImageBlockingActiveForTab(tabId)) return false
      return /^https?:\/\//i.test(src)
    },

    SHOW_EXTERNAL_SYNC_NOTICE(payload: {
      tabId: string
      pathname: string
      filename: string
      snapshotId: string | null
      baselineMarkdown?: string
      reloadedAt?: number
    }): void {
      const reloadedAt = payload.reloadedAt ?? Date.now()
      this.lastExternalReloadByTabId[payload.tabId] = {
        tabId: payload.tabId,
        pathname: payload.pathname,
        filename: payload.filename,
        snapshotId: payload.snapshotId,
        reloadedAt,
        baselineMarkdown: payload.baselineMarkdown
      }
      this.externalSyncNotice = {
        ...payload,
        reloadedAt
      }
      if (externalSyncNoticeTimer) {
        clearTimeout(externalSyncNoticeTimer)
      }
      externalSyncNoticeTimer = setTimeout(() => {
        externalSyncNoticeTimer = null
        this.externalSyncNotice = null
      }, 6000)
    },

    async OPEN_EXTERNAL_RELOAD_DIFF(tabId?: string): Promise<boolean> {
      const id = tabId ?? this.externalSyncNotice?.tabId ?? this.currentFile?.id
      if (!id) return false
      const tab = this.tabs.find((item) => item.id === id)
      const record = this.lastExternalReloadByTabId[id]
      if (!tab || !record) return false
      const docIntel = useDocumentIntelligenceStore()
      let previousMarkdown = record.baselineMarkdown
      if (typeof previousMarkdown !== 'string' && record.snapshotId) {
        const snapshot = await docIntel.GET_SNAPSHOT(record.snapshotId)
        previousMarkdown = snapshot?.content
      }
      if (typeof previousMarkdown !== 'string') return false
      docIntel.OPEN_READONLY_RELOAD_DIFF({
        tabId: tab.id,
        filePath: tab.pathname,
        documentTitle: tab.filename,
        previousMarkdown,
        currentMarkdown: tab.markdown,
        reloadedAt: record.reloadedAt,
        onRestorePrevious: () => {
          this.RESTORE_EXTERNAL_RELOAD(tab.id)
        }
      })
      this.DISMISS_EXTERNAL_SYNC_NOTICE()
      return true
    },

    RESTORE_EXTERNAL_RELOAD(tabId?: string): boolean {
      const id = tabId ?? this.externalSyncNotice?.tabId ?? this.currentFile?.id
      if (!id) return false
      const tab = this.tabs.find((item) => item.id === id)
      const record = this.lastExternalReloadByTabId[id]
      if (!tab || typeof record?.baselineMarkdown !== 'string') return false
      tab.markdown = record.baselineMarkdown
      tab.isSaved = false
      const nextRev = nextDocumentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, nextRev, record.baselineMarkdown)
      if (this.currentFile?.id === tab.id) {
        bus.emit('file-changed', {
          id: tab.id,
          markdown: tab.markdown,
          cursor: tab.cursor,
          muyaIndexCursor: tab.muyaIndexCursor,
          renderCursor: false,
          history: tab.history,
          scrollTop: tab.scrollTop,
          isReload: true
        })
      }
      this.DISMISS_EXTERNAL_SYNC_NOTICE()
      scheduleDraftSave(tab.id)
      return true
    },

    DISMISS_EXTERNAL_SYNC_NOTICE(): void {
      if (externalSyncNoticeTimer) {
        clearTimeout(externalSyncNoticeTimer)
        externalSyncNoticeTimer = null
      }
      this.externalSyncNotice = null
    },

    TOGGLE_ACTIVE_TAB_READ_ONLY(): boolean {
      const tab = this.currentFile
      if (!tab) return false
      if (tab.isReadOnly && tab.readOnlySource === 'os-readonly') {
        this.NOTIFY_READ_ONLY_BLOCKED()
        return true
      }
      const next = !tab.isReadOnly
      this.SET_TAB_READ_ONLY(tab.id, next)
      return Boolean(tab.isReadOnly)
    },

    async RELOAD_ACTIVE_TAB_FROM_DISK(): Promise<{ reloaded: boolean; reason?: string }> {
      const tab = this.currentFile
      if (!tab || !tab.pathname) {
        return { reloaded: false, reason: 'no-file' }
      }
      activeReloadCoordinator?.cancel(tab.id)
      const result = await window.electron.ipcRenderer.invoke(
        'mt::reload-file-from-disk',
        tab.pathname
      )
      if (!result || typeof (result as FileChangePayload).data?.markdown !== 'string') {
        return { reloaded: false, reason: 'empty' }
      }
      const payload = result as FileChangePayload
      if (normalizeLineEndingsToLf(payload.data.markdown) === normalizeLineEndingsToLf(tab.markdown)) {
        this._applyReloadedReadOnly(
          tab,
          {
            isReadOnly: Boolean(tab.isReadOnly),
            readOnlySource: tab.readOnlySource,
            readOnlyReason: tab.readOnlyReason
          },
          payload.data
        )
        notice.notify({
          title: tab.filename,
          message: t('store.editor.fileUpToDate', { name: tab.filename }),
          type: 'info',
          time: 3000,
          showConfirm: false
        })
        return { reloaded: false, reason: 'unchanged' }
      }
      if (!tab.isSaved && !tab.isEncrypted) {
        const snapshotApi = window.documentIntelligence
        if (!snapshotApi?.createSnapshot) {
          throw new Error('Local History snapshot API unavailable for dirty reload protection')
        }
        await snapshotApi.createSnapshot({
          filePath: tab.pathname,
          content: tab.markdown,
          reason: 'before-external-change',
          encoding: tab.encoding?.encoding,
          isBom: tab.encoding?.isBom,
          lineEnding: tab.lineEnding === 'crlf' ? 'crlf' : 'lf',
          durableFsync: true
        })
      }
      this.loadChange(payload)
      return { reloaded: true }
    },

    LISTEN_FOR_FILE_CHANGE(): void {
      const preferencesStore = usePreferencesStore()
      if (!readOnlyAndReloadBusRegistered) {
        readOnlyAndReloadBusRegistered = true
        bus.on('view:toggle-read-only', () => {
          this.TOGGLE_ACTIVE_TAB_READ_ONLY()
        })
        bus.on('file:reload-from-disk', () => {
          void this.RELOAD_ACTIVE_TAB_FROM_DISK()
        })
      }
      activeReloadCoordinator?.clear()
      const reloadCoordinator = new ExternalReloadCoordinator<FileChangePayload>({
        debounceMs: 350,
        onReload: async(tabId, change, baselineMarkdown) => {
          const tab = this.tabs.find((item) => item.id === tabId)
          if (!tab) return
          // High-priority encrypted intercept: never open plain diff or snapshot plaintext
          // when the external change marks the file as encrypted.
          if (isEncryptedExternalChange(change)) {
            if (tab.isSaved) {
              this._lockTabForExternalEncryption(tab)
            } else {
              autosaveQueue.cancel(tab.id)
              this.autosavePausedByTabId[tab.id] = true
              notice.notify({
                title: tab.filename,
                message: t('externalConflict.encryptedBlocked'),
                type: 'warning',
                time: 6000,
                showConfirm: false
              })
            }
            return
          }
          const incomingMarkdown = change.data?.markdown
          if (
            typeof incomingMarkdown === 'string' &&
            normalizeLineEndingsToLf(incomingMarkdown) === normalizeLineEndingsToLf(tab.markdown)
          ) {
            return
          }
          const pushDirtyConflictPrompt = (conflictTab: IFileState) => {
            conflictTab.isSaved = false
            autosaveQueue.cancelPendingAutosave(conflictTab.id)
            this.autosavePausedByTabId[conflictTab.id] = true
            const existingFailure = this.saveFailureByTabId[conflictTab.id]
            if (existingFailure?.code !== 'CONFLICT_OTHER_WINDOW') {
              this.saveFailureByTabId[conflictTab.id] = {
                tabId: conflictTab.id,
                pathname: conflictTab.pathname,
                filename: conflictTab.filename,
                code: 'CONFLICT_EXTERNAL',
                summary: 'This file was updated externally on disk.',
                trigger: 'autosave',
                revision: getDocumentRevision(conflictTab.id)
              }
            }
            const dismissConflictNotification = () => {
              const idx = conflictTab.notifications.findIndex(
                (n) => n.exclusiveType === 'file_changed'
              )
              if (idx >= 0) conflictTab.notifications.splice(idx, 1)
            }
            const adoptDiskVersion = async() => {
              if (conflictTab.isEncrypted) {
                dismissConflictNotification()
                this.loadChange(change)
                this.CLEAR_SAVE_FAILURE_STATE(conflictTab.id)
                return
              }
              const snapshotApi = window.documentIntelligence
              if (!snapshotApi?.createSnapshot) {
                notice.notify({
                  title: conflictTab.filename,
                  message: 'Local History snapshot API unavailable for dirty reload protection',
                  type: 'error',
                  time: 5000,
                  showConfirm: false
                })
                return
              }
              try {
                await snapshotApi.createSnapshot({
                  filePath: conflictTab.pathname,
                  content: conflictTab.markdown,
                  reason: 'before-external-change',
                  encoding: conflictTab.encoding?.encoding,
                  isBom: conflictTab.encoding?.isBom,
                  lineEnding: conflictTab.lineEnding === 'crlf' ? 'crlf' : 'lf',
                  durableFsync: true
                })
              } catch (err) {
                notice.notify({
                  title: conflictTab.filename,
                  message: err instanceof Error ? err.message : String(err),
                  type: 'error',
                  time: 5000,
                  showConfirm: false
                })
                return
              }
              dismissConflictNotification()
              this.loadChange(change)
              this.CLEAR_SAVE_FAILURE_STATE(conflictTab.id)
            }
            const keepLocalVersion = () => {
              dismissConflictNotification()
              conflictTab.isSaved = false
              scheduleDraftSave(conflictTab.id)
            }
            this.pushTabNotification({
              tabId: conflictTab.id,
              msg: t('store.editor.fileChangedOnDisk', { name: conflictTab.filename }),
              showConfirm: true,
              exclusiveType: 'file_changed',
              action: async(status) => {
                if (status) {
                  await adoptDiskVersion()
                }
              },
              actions: [
                {
                  id: 'compare-diff',
                  label: t('store.editor.compareDiff'),
                  onClick: () => {
                    useDocumentIntelligenceStore().OPEN_DIRTY_CONFLICT_DIFF({
                      tabId: conflictTab.id,
                      filePath: conflictTab.pathname,
                      documentTitle: conflictTab.filename,
                      localMarkdown: conflictTab.markdown,
                      diskMarkdown: change.data?.markdown ?? '',
                      onAdoptDisk: adoptDiskVersion,
                      onKeepLocal: keepLocalVersion,
                      onSaveAsCopy: () => {
                        this.FILE_SAVE_AS(conflictTab.id)
                      }
                    })
                  }
                },
                {
                  id: 'load-disk',
                  label: t('store.editor.loadDiskVersion'),
                  primary: true,
                  style: 'primary',
                  onClick: adoptDiskVersion
                },
                {
                  id: 'keep-local',
                  label: t('store.editor.keepLocalVersion'),
                  onClick: keepLocalVersion
                }
              ]
            })
            scheduleDraftSave(conflictTab.id)
          }
          const autoReload = preferencesStore.autoReloadOnExternalChange !== false
          if (tab.isSaved) {
            if (autoReload) {
              let snapshotId: string | null = null
              const snapshotApi = window.documentIntelligence
              if (snapshotApi?.createSnapshot && !tab.isEncrypted) {
                try {
                  const created = await snapshotApi.createSnapshot({
                    filePath: tab.pathname,
                    content: baselineMarkdown,
                    reason: 'external-sync',
                    encoding: tab.encoding?.encoding,
                    isBom: tab.encoding?.isBom,
                    lineEnding: tab.lineEnding === 'crlf' ? 'crlf' : 'lf'
                  })
                  snapshotId = created?.id ?? null
                } catch (err) {
                  console.warn('Failed to create external-sync snapshot:', err)
                }
              }
              if (!this.tabs.includes(tab) || reloadCoordinator.isUnlinked(tab.id)) {
                return
              }
              if (
                tab.isSaved !== true ||
                normalizeLineEndingsToLf(tab.markdown) !== normalizeLineEndingsToLf(baselineMarkdown)
              ) {
                pushDirtyConflictPrompt(tab)
                return
              }
              this.loadChange(change)
              this.SHOW_EXTERNAL_SYNC_NOTICE({
                tabId: tab.id,
                pathname: tab.pathname,
                filename: tab.filename,
                snapshotId,
                baselineMarkdown
              })
              return
            }
            this.pushTabNotification({
              tabId: tab.id,
              msg: t('store.editor.fileChangedOnDisk', { name: tab.filename }),
              showConfirm: true,
              exclusiveType: 'file_changed',
              action: (status) => {
                if (status) {
                  this.loadChange(change)
                }
              }
            })
            scheduleSessionManifestCommit()
            return
          }

          pushDirtyConflictPrompt(tab)
        }
      })
      activeReloadCoordinator = reloadCoordinator

      window.electron.ipcRenderer.on('mt::update-file', (_, payload) => {
        const { type, change } = payload
        const { tabs } = this
        const { pathname } = change
        const tab = tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
        if (tab) {
          const { id, isSaved, filename } = tab
          switch (type) {
            case 'unlink': {
              reloadCoordinator.markUnlinked(id)
              this.unlinkedTabIds[id] = true
              tab.isSaved = false
              const dismissUnlinkNotification = () => {
                const idx = tab.notifications.findIndex((n) => n.exclusiveType === 'file_changed')
                if (idx >= 0) tab.notifications.splice(idx, 1)
              }
              this.pushTabNotification({
                tabId: id,
                msg: t('store.editor.fileRemovedOnDisk', { name: filename }),
                style: 'warn',
                showConfirm: false,
                exclusiveType: 'file_changed',
                actions: [
                  {
                    id: 'save-as',
                    label: t('store.editor.saveAs'),
                    onClick: () => {
                      dismissUnlinkNotification()
                      bus.emit('mt::editor-ask-file-save-as')
                    }
                  },
                  {
                    id: 'resave-original',
                    label: t('store.editor.resaveToOriginalPath'),
                    primary: true,
                    style: 'primary',
                    onClick: () => {
                      dismissUnlinkNotification()
                      bus.emit('mt::editor-ask-file-save')
                    }
                  }
                ]
              })
              scheduleDraftSave(tab.id)
              break
            }
            case 'add':
            case 'change': {
              const fileChange = change as unknown as FileChangePayload
              // High-priority encrypted intercept: must run BEFORE unlinked cleanup and
              // equal/empty markdown short-circuit so encrypted transitions never enter
              // plain diff or write plaintext to Local History / recovery drafts.
              if (isEncryptedExternalChange(fileChange)) {
                reloadCoordinator.cancel(id)
                if (isSaved) {
                  this._lockTabForExternalEncryption(tab)
                } else {
                  autosaveQueue.cancel(id)
                  this.autosavePausedByTabId[id] = true
                  notice.notify({
                    title: filename,
                    message: t('externalConflict.encryptedBlocked'),
                    type: 'warning',
                    time: 6000,
                    showConfirm: false
                  })
                }
                break
              }
              if (type === 'add') {
                reloadCoordinator.clearUnlinked(id)
                delete this.unlinkedTabIds[id]
              }
              // Suppress spurious external-change prompts while an active
              // batch replace writes selected clean tabs to disk.
              if ((this.batchReplaceProtectedTabIds[id] ?? 0) > 0 && isSaved) {
                break
              }

              // Only the file's metadata or line endings changed without content
              // differences — short-circuit before debounce, snapshot, or dirtying.
              const newMarkdown = fileChange.data?.markdown
              if (
                typeof newMarkdown === 'string' &&
                normalizeLineEndingsToLf(newMarkdown) === normalizeLineEndingsToLf(tab.markdown)
              ) {
                reloadCoordinator.cancel(id)
                if (type === 'add') {
                  const idx = tab.notifications.findIndex(
                    (n) => n.exclusiveType === 'file_changed'
                  )
                  if (idx >= 0) tab.notifications.splice(idx, 1)
                }
                const data = fileChange.data
                if (data) {
                  const wasSaved = tab.isSaved
                  if (data.encoding) {
                    tab.encoding = { ...data.encoding }
                  }
                  if (data.lineEnding === 'lf' || data.lineEnding === 'crlf') {
                    tab.lineEnding = data.lineEnding
                  }
                  if (typeof data.isMixedLineEndings === 'boolean') {
                    tab.isMixedLineEndings = data.isMixedLineEndings
                  }
                  if (typeof data.adjustLineEndingOnSave === 'boolean') {
                    tab.adjustLineEndingOnSave = data.adjustLineEndingOnSave
                  }
                  if (typeof data.trimTrailingNewline === 'number') {
                    tab.trimTrailingNewline = data.trimTrailingNewline
                  }
                  if (
                    typeof data.isFileReadOnly === 'boolean' ||
                    data.readOnlySource !== undefined ||
                    data.readOnlyReason !== undefined
                  ) {
                    this._applyReloadedReadOnly(
                      tab,
                      {
                        isReadOnly: Boolean(tab.isReadOnly),
                        readOnlySource: tab.readOnlySource,
                        readOnlyReason: tab.readOnlyReason
                      },
                      data
                    )
                  }
                  tab.isSaved = wasSaved
                }
                break
              }

              autosaveQueue.cancel(id)
              reloadCoordinator.scheduleChange({
                tabId: id,
                pathname,
                currentMarkdown: tab.markdown,
                change: fileChange
              })
              break
            }
            default:
              console.error(`LISTEN_FOR_FILE_CHANGE: Invalid type "${type}"`)
          }
        } else {
          console.error(`LISTEN_FOR_FILE_CHANGE: Cannot find tab for path "${pathname}".`)
        }
      })
    },

    ASK_FOR_IMAGE_PATH(): Promise<string> {
      return window.electron.ipcRenderer.invoke('mt::ask-for-image-path')
    },

    EDIT_ZOOM(zoomFactor: number): void {
      const preferencesStore = usePreferencesStore()
      zoomFactor = Number.parseFloat(zoomFactor.toFixed(3))
      const { zoom } = preferencesStore
      if (zoom !== zoomFactor) {
        preferencesStore.SET_SINGLE_PREFERENCE({ type: 'zoom', value: zoomFactor })
      }
      window.electron.webFrame.setZoomFactor(zoomFactor)
    },

    LISTEN_WINDOW_ZOOM(): void {
      window.electron.ipcRenderer.on('mt::window-zoom', (_, zoomFactor) => {
        this.EDIT_ZOOM(zoomFactor)
      })
      bus.on('mt::window-zoom', (zoomFactor) => {
        this.EDIT_ZOOM(zoomFactor as number)
      })
    },

    LISTEN_FOR_RELOAD_IMAGES(): void {
      window.electron.ipcRenderer.on('mt::invalidate-image-cache', () => {
        bus.emit('invalidate-image-cache')
      })
    },

    LISTEN_FOR_CONTEXT_MENU(): void {
      // General context menu
      window.electron.ipcRenderer.on('mt::cm-copy-as-plain-text', () => {
        bus.emit('copyAsPlainText', 'copyAsPlainText')
      })
      window.electron.ipcRenderer.on('mt::cm-copy-as-rich', () => {
        bus.emit('copyAsRich', 'copyAsRich')
      })
      window.electron.ipcRenderer.on('mt::cm-copy-as-markdown', () => {
        bus.emit('copyAsMarkdown', 'copyAsMarkdown')
      })
      window.electron.ipcRenderer.on('mt::cm-copy-as-html', () => {
        bus.emit('copyAsHtml', 'copyAsHtml')
      })
      window.electron.ipcRenderer.on('mt::cm-paste-as-plain-text', () => {
        bus.emit('pasteAsPlainText', 'pasteAsPlainText')
      })
      window.electron.ipcRenderer.on('mt::cm-insert-paragraph', (_, location) => {
        bus.emit('insertParagraph', location)
      })
      window.electron.ipcRenderer.on('mt::cm-transform-text', (_, kind) => {
        bus.emit('editor:transform-text', kind)
      })

      // Spelling
      window.electron.ipcRenderer.on('mt::spelling-replace-misspelling', (_, info) => {
        if (
          typeof info === 'object' &&
          info !== null &&
          'word' in info &&
          typeof info.word === 'string' &&
          'replacement' in info &&
          typeof info.replacement === 'string'
        ) {
          bus.emit('replace-misspelling', { word: info.word, replacement: info.replacement })
        }
      })
      window.electron.ipcRenderer.on('mt::spelling-show-switch-language', () => {
        bus.emit('open-command-spellchecker-switch-language')
      })
    },

    RECONCILE_RESTORED_TAB(payload: {
      pathname?: unknown
      markdown?: unknown
      baseFileVersion?: unknown
      diskDigest?: unknown
      isEncrypted?: unknown
      isLocked?: unknown
    }): void {
      if (typeof payload.pathname !== 'string') return
      const tab = this.tabs.find((candidate) =>
        window.fileUtils.isSamePathSync(candidate.pathname, payload.pathname as string)
      )
      if (!tab) return

      const reconciledDigest = typeof payload.diskDigest === 'string' ? payload.diskDigest : undefined
      const isDiskEncrypted = Boolean(payload.isEncrypted || payload.isLocked)
      if (isDiskEncrypted) {
        const expectedGeneration = getDraftGenerationForTab(tab.id)
        if (typeof payload.baseFileVersion === 'number' || reconciledDigest) {
          recordObservedBaseFileVersion(
            tab.id,
            tab.pathname,
            typeof payload.baseFileVersion === 'number' ? payload.baseFileVersion : undefined,
            true,
            reconciledDigest
          )
        }
        autosaveQueue.cancel(tab.id)
        documentRevisionSnapshots.release(tab.id)
        tab.markdown = ''
        tab.history = { stack: [], index: -1 }
        tab.blocks = undefined
        tab.cursor = null
        tab.muyaIndexCursor = null
        tab.tocCollapsedKeys = []
        tab.isEncrypted = true
        tab.isLocked = true
        tab.isSaved = true
        this.CLEAR_SAVE_FAILURE_STATE(tab.id)
        if (this.currentFile?.id === tab.id) {
          this.listToc = markRaw([])
          this.toc = markRaw([])
          this.activeTocSlug = null
          bus.emit('file-changed', {
            id: tab.id,
            markdown: '',
            cursor: null,
            muyaIndexCursor: null,
            renderCursor: false,
            history: tab.history,
            scrollTop: 0,
            isReload: true
          })
        }
        this.UPDATE_ENCRYPTION_MENU()
        void clearEncryptedDraftForTab(tab.id, expectedGeneration)
        void commitSessionManifest()
        return
      }

      if (typeof payload.markdown !== 'string') return
      // Never let a delayed disk read overwrite edits made after the session
      // became interactive.
      if (!tab.isSaved) return

      if (typeof payload.baseFileVersion === 'number' || reconciledDigest) {
        recordObservedBaseFileVersion(
          tab.id,
          tab.pathname,
          typeof payload.baseFileVersion === 'number' ? payload.baseFileVersion : undefined,
          true,
          reconciledDigest
        )
      }
      if (tab.markdown === payload.markdown) return
      const nextRevision = nextDocumentRevision(tab.id)
      documentRevisionSnapshots.seedMarkdown(tab.id, nextRevision, payload.markdown)
      tab.markdown = payload.markdown
      if (this.currentFile?.id === tab.id) {
        bus.emit('file-changed', {
          id: tab.id,
          markdown: tab.markdown,
          cursor: tab.cursor,
          muyaIndexCursor: tab.muyaIndexCursor,
          history: tab.history,
          scrollTop: tab.scrollTop,
          isReload: true
        })
      }
      void commitSessionManifest()
      if (tab.isSaved && tab.pathname) {
        void invalidateSavedDraftForTab(tab.id, getDocumentRevision(tab.id))
      }
    },

    PUSH_RESTORE_WARNING(warning: RestoreWarning): void {
      if (warning.exclusiveType === 'draft_corrupted') {
        console.warn('Ignored legacy draft_corrupted restore warning:', warning.msg)
        return
      }
      const tab = warning.tabId
        ? this.tabs.find((candidate) => candidate.id === warning.tabId)
        : this.tabs.find((candidate) =>
          window.fileUtils.isSamePathSync(candidate.pathname, warning.pathname ?? '')
        )
      if (!tab) return
      tab.isSaved = false
      this.pushTabNotification({
        tabId: tab.id,
        msg: warning.msg,
        showConfirm: warning.showConfirm,
        style: warning.style,
        exclusiveType: warning.exclusiveType
      })
      scheduleDraftSave(tab.id)
    },

    LISTEN_FOR_STATE_REPLACE(): void {
      window.electron.ipcRenderer.on('mt::load-state', (_, state) => {
        this.RESTORE_BUFFERED_STATE(state)
      })
      window.electron.ipcRenderer.on('mt::reconcile-restored-tab', (_, payload) => {
        this.RECONCILE_RESTORED_TAB(
          payload as {
            pathname?: unknown
            markdown?: unknown
            baseFileVersion?: unknown
            diskDigest?: unknown
            isEncrypted?: unknown
            isLocked?: unknown
          }
        )
      })
      window.electron.ipcRenderer.on('mt::restore-tab-warning', (_, warning) => {
        this.PUSH_RESTORE_WARNING(warning as RestoreWarning)
      })
    }
  }
})

// ----------------------------------------------------------------------------

/**
 * Return the opened root folder or an empty string.
 *
 * @param {object} projectStore The project store instance.
 */
const getRootFolderFromState = (projectStore: ProjectStoreLike): string => {
  const openedFolder = projectStore.projectTree
  if (openedFolder) {
    return openedFolder.pathname ?? ''
  }
  return ''
}

/**
 * Trim the final newlines according `trimTrailingNewlineOption`.
 *
 * @param markdown The text to trim.
 * @param trimTrailingNewlineOption The option how we should trim the final newlines.
 */
const adjustTrailingNewlines = (markdown: string, trimTrailingNewlineOption: number): string => {
  if (!markdown) {
    return ''
  }

  switch (trimTrailingNewlineOption) {
    // Trim trailing newlines.
    case 0: {
      return trimTrailingNewlines(markdown)
    }
    // Ensure single trailing newline.
    case 1: {
      // Muya will always add a final new line to the markdown text. Check first whether
      // only one newline exist to prevent copying the string.
      const lastIndex = markdown.length - 1
      if (markdown[lastIndex] === '\n') {
        if (markdown.length === 1) {
          // Just return nothing because adding a final new line makes no sense.
          return ''
        } else if (markdown[lastIndex - 1] !== '\n') {
          return markdown
        }
      }

      // Otherwise trim trailing newlines and add one.
      markdown = trimTrailingNewlines(markdown)
      if (markdown.length === 0) {
        // Just return nothing because adding a final new line makes no sense.
        return ''
      }
      return markdown + '\n'
    }
    // Disabled, use text as it is.
    default:
      return markdown
  }
}

/**
 * Trim trailing newlines from `text`.
 *
 * @param {string} text The text to trim.
 */
const trimTrailingNewlines = (text: string): string => {
  return text.replace(/[\r?\n]+$/, '')
}

interface ApplicationMenuState {
  isDisabled: boolean
  isMultiline: boolean
  isLooseListItem: boolean
  isTaskList: boolean
  isCodeFences: boolean
  isCodeContent: boolean
  isTable: boolean
  hasFrontMatter: boolean
  affiliation: Record<string, boolean>
}

/**
 * Creates a object that contains the application menu state.
 *
 * @param {*} selection The selection.
 * @returns A object that represents the application menu state.
 */
const createApplicationMenuState = ({
  start,
  end,
  affiliation,
  hasFrontMatter
}: SelectionChange): ApplicationMenuState => {
  const state: ApplicationMenuState = {
    isDisabled: false,
    // Whether multiple lines are selected.
    isMultiline: start.key !== end.key,
    // List information - a list must be selected.
    isLooseListItem: false,
    isTaskList: false,
    // Whether the selection is code block like (math, html or code block).
    isCodeFences: false,
    // Whether a code block line is selected.
    isCodeContent: false,
    // Whether the selection contains a table.
    isTable: false,
    hasFrontMatter: !!hasFrontMatter,
    // Contains keys about the selection type(s) (string, boolean) like "ul: true".
    affiliation: {}
  }
  const { isMultiline } = state
  const aff: AffiliationEntry[] = affiliation ?? []
  const startBlock: { text?: string; functionType?: string } = start.block ?? {}
  const endBlock: { functionType?: string } = end.block ?? {}

  // Get code block information from selection.
  if (
    (startBlock.functionType === 'cellContent' && endBlock.functionType === 'cellContent') ||
    (start.type === 'span' && startBlock.functionType === 'codeContent') ||
    (end.type === 'span' && endBlock.functionType === 'codeContent')
  ) {
    // A code block like block is selected (code, math, ...).
    state.isCodeFences = true

    // A code block line is selected.
    if (startBlock.functionType === 'codeContent' || endBlock.functionType === 'codeContent') {
      state.isCodeContent = true
    }
  }

  // Check every list level in the affiliation chain — nested lists show all
  // levels (e.g. a ul wrapping an ol checks both). Scanning the full chain (not
  // just the depth-3 loop below) keeps a deeply nested inner list checked. The
  // loose/task flags come from the INNERMOST list (the one the cursor is in);
  // the chain is outermost-first, so that is the last ul/ol entry.
  const listEntries = aff.filter((b) => b.type === 'ul' || b.type === 'ol')
  for (const entry of listEntries) {
    // Task and bullet lists are both `type: 'ul'`; distinguish by listType so a
    // chain with several kinds (e.g. ol > task > ul) checks each list menu item.
    const kind = entry.type === 'ol' ? 'ol' : entry.listType === 'task' ? 'task' : 'ul'
    state.affiliation[kind] = true
  }
  const innerList = listEntries[listEntries.length - 1]
  if (innerList) {
    // The engine's affiliation entry carries the loose flag on the list block
    // itself (derived from `meta.loose`), not via a `children` chain.
    state.isLooseListItem = !!innerList.isLooseListItem
    state.isTaskList = innerList.listType === 'task'
  }

  // Search with block depth 3 (e.g. "ul -> li -> p" where p is the actually paragraph inside the list (item)).
  for (const b of aff.slice(0, 3)) {
    if (b.type === 'pre' && b.functionType) {
      if (/frontmatter|html|multiplemath|code$/.test(b.functionType)) {
        state.isCodeFences = true
        state.affiliation[b.functionType] = true
      }
      break
    } else if (b.type === 'figure' && b.functionType) {
      if (b.functionType === 'table') {
        state.isTable = true
        state.isDisabled = true
        state.affiliation[b.type] = true
      } else if (b.functionType === 'diagram') {
        // Diagrams are atomic, non-formattable blocks: disable the whole
        // paragraph + format menus like a code fence, but they are not tables.
        state.isCodeFences = true
        state.affiliation[b.functionType] = true
      }
      break
    } else if (isMultiline && /^h{1,6}$/.test(b.type)) {
      // Multiple block elements are selected.
      state.affiliation = {}
      break
    } else if (b.type !== 'ul' && b.type !== 'ol') {
      // Lists are handled above (innermost only); the depth-limited scan must
      // not re-add an outer list type and check two list kinds at once.
      if (!state.affiliation[b.type]) {
        state.affiliation[b.type] = true
      }
    }
  }

  if (Object.getOwnPropertyNames(state.affiliation).length >= 2 && state.affiliation.p) {
    delete state.affiliation.p
  }
  if ((state.affiliation.ul || state.affiliation.ol) && state.affiliation.li) {
    delete state.affiliation.li
  }
  return state
}

/**
 * Creates a object that contains the formats selection state.
 */
export const createSelectionFormatState = (formats: SelectionFormat[]): Record<string, boolean> => {
  const state: Record<string, boolean> = {}
  for (const item of formats) {
    // Underline/superscript/subscript/highlight are carried as `html_tag`
    // tokens whose `tag` (u/sup/sub/mark) is the real format key the menu
    // map keys off — the bare `type` would only ever yield `html_tag`.
    const key = item.type === 'html_tag' ? (item.tag as string) : item.type
    if (key) state[key] = true
  }
  return state
}

/*
 * Convert a Pinia Proxy Object to a serializable value by applying JSON stringify and parse.
 */
function toSerializableValue<T>(value: T | null | undefined, fallback: T): T
function toSerializableValue<T>(value: T | null | undefined, fallback: null): T | null
function toSerializableValue<T>(value: T | null | undefined, fallback: T | null = null): T | null {
  if (value == null) return fallback

  try {
    return deepClone(value) as T
  } catch (err) {
    console.warn('Unable to serialize editor buffer value:', err)
    return fallback
  }
}

interface BufferedTabState {
  id: string
  pathname: string
  filename: string
  markdown: string
  isSaved: boolean
  pinned?: boolean
  encoding: IFileState['encoding']
  lineEnding: IFileState['lineEnding']
  trimTrailingNewline: number
  adjustLineEndingOnSave: boolean
  cursor: unknown
  wordCount: IFileState['wordCount']
  muyaIndexCursor: unknown
  scrollTop: number
  sourceCodeMode?: boolean
  viewportAnchorSlug: string | null
  tocCollapsedKeys: string[]
  protectedAt: number
  recoveredCopy?: RecoveredCopy
  isEncrypted?: boolean
  isLocked?: boolean
}

const createBufferedTabState = (tab: Partial<IFileState> & { id: string }): BufferedTabState => {
  const protectedAt = (tab as Partial<BufferedTabState>).protectedAt
  const isEncrypted = Boolean(tab.isEncrypted)
  const recoveredCopy = !tab.pathname && !isEncrypted ? getRecoveredCopy(tab.recoveredCopy) : undefined
  return {
    id: tab.id,
    pathname: tab.pathname ?? defaultFileState.pathname,
    filename: tab.filename ?? defaultFileState.filename,
    markdown: isEncrypted
      ? ''
      : typeof tab.markdown === 'string'
        ? tab.markdown
        : defaultFileState.markdown,
    isSaved: !recoveredCopy && (isEncrypted || (tab.isSaved ?? defaultFileState.isSaved)),
    ...(recoveredCopy ? { recoveredCopy } : {}),
    ...((tab as Partial<BufferedTabState>).pinned === true ? { pinned: true } : {}),
    ...(isEncrypted ? { isEncrypted: true, isLocked: true } : {}),
    encoding: toSerializableValue(tab.encoding, defaultFileState.encoding),
    lineEnding: tab.lineEnding ?? defaultFileState.lineEnding,
    trimTrailingNewline:
      typeof tab.trimTrailingNewline === 'number'
        ? tab.trimTrailingNewline
        : defaultFileState.trimTrailingNewline,
    adjustLineEndingOnSave: tab.adjustLineEndingOnSave ?? defaultFileState.adjustLineEndingOnSave,
    cursor: isEncrypted ? null : toSerializableValue(tab.cursor, defaultFileState.cursor),
    wordCount: isEncrypted
      ? { paragraph: 0, word: 0, character: 0, all: 0 }
      : toSerializableValue(tab.wordCount, defaultFileState.wordCount),
    muyaIndexCursor: isEncrypted
      ? null
      : toSerializableValue(tab.muyaIndexCursor, defaultFileState.muyaIndexCursor),
    scrollTop: isEncrypted ? 0 : (tab.scrollTop ?? defaultFileState.scrollTop),
    sourceCodeMode: typeof tab.sourceCodeMode === 'boolean' ? tab.sourceCodeMode : undefined,
    viewportAnchorSlug: isEncrypted
      ? null
      : typeof tab.viewportAnchorSlug === 'string'
        ? tab.viewportAnchorSlug
        : null,
    tocCollapsedKeys:
      !isEncrypted && Array.isArray(tab.tocCollapsedKeys)
        ? tab.tocCollapsedKeys.filter((key): key is string => typeof key === 'string')
        : [],
    protectedAt: isEncrypted
      ? 0
      : typeof protectedAt === 'number'
        ? protectedAt
        : tab.pathname
          ? 0
          : Date.now()
  }
}

interface BufferedRestoreWarning {
  tabId: string | null
  pathname: string
  msg: string
  showConfirm: boolean
  style: string
  exclusiveType: string
}

const createBufferedRestoreWarning = (
  warning: RestoreWarning | null | undefined
): BufferedRestoreWarning | null => {
  if (!warning) return null

  const { tabId, pathname, msg, showConfirm, style, exclusiveType } = warning
  if (!tabId && !pathname) return null
  if (!msg) return null

  return {
    tabId: tabId || null,
    pathname: pathname || '',
    msg,
    showConfirm: !!showConfirm,
    style: style || 'info',
    exclusiveType: exclusiveType || ''
  }
}

interface BufferedEditorState {
  currentFileId: string | null
  tabs: BufferedTabState[]
  retainedRecoveryTabs: BufferedTabState[]
  pinnedTabIds: string[]
  pinnedPathnames: string[]
  restoreWarnings: BufferedRestoreWarning[]
}

const createBufferedEditorState = (state: unknown): BufferedEditorState | null => {
  const s = state as
    | {
      tabs?: unknown
      currentFileId?: string
      currentFile?: { id?: string } | null
      pinnedPathnames?: unknown
      pinnedTabIds?: unknown
      retainedRecoveryTabs?: unknown
      restoreWarnings?: unknown
    }
    | null
    | undefined
  if (!s || !Array.isArray(s.tabs)) {
    return null
  }

  const tabs = s.tabs as Array<{ id?: unknown; pathname?: unknown; pinned?: unknown }>
  const pinnedTabIds = [
    ...new Set([
      ...tabs
        .filter((tab) => tab.pinned === true && typeof tab.id === 'string' && tab.id.length > 0)
        .map((tab) => tab.id as string),
      ...(Array.isArray(s.pinnedTabIds)
        ? s.pinnedTabIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [])
    ])
  ]
  const pinnedPathnames = Array.isArray(s.pinnedPathnames)
    ? s.pinnedPathnames.filter((pathname): pathname is string => typeof pathname === 'string')
    : Array.isArray(s.pinnedTabIds)
      ? s.pinnedTabIds
        .map((id) => tabs.find((tab) => tab.id === id)?.pathname)
        .filter(
          (pathname): pathname is string => typeof pathname === 'string' && pathname.length > 0
        )
      : []

  return {
    currentFileId: s.currentFileId || s.currentFile?.id || null,
    tabs: (s.tabs as Array<Partial<IFileState> & { id: string }>).map(createBufferedTabState),
    retainedRecoveryTabs: Array.isArray(s.retainedRecoveryTabs)
      ? (s.retainedRecoveryTabs as Array<Partial<IFileState> & { id: string }>).map(
        createBufferedTabState
      )
      : [],
    pinnedTabIds,
    pinnedPathnames,
    restoreWarnings: Array.isArray(s.restoreWarnings)
      ? (s.restoreWarnings as RestoreWarning[])
        .map(createBufferedRestoreWarning)
        .filter((w): w is BufferedRestoreWarning => w !== null)
      : []
  }
}
