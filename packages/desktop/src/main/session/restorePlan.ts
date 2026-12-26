import path from 'node:path'
import { canonicalizePath } from './pathCanonicalizer'
import {
  mergeBufferStoreContents,
  type BufferStoreState,
  type BufferStoreTab
} from '../editorBufferStore/restore'
import type { DraftStore } from './draftStore'
import type { SessionManifestStore } from './sessionManifestStore'
import type { DraftRecordV2, SessionManifestV2, SessionTabEntry } from '../../shared/types/ipc'

export interface RecoverySource {
  id: string
  filePath: string
}

export type RestoreSkipReason = 'read-failed' | 'invalid-state'

export interface SkippedRecoverySource extends RecoverySource {
  reason: RestoreSkipReason
  message: string
}

export interface RestorePlanTab {
  recoveryId: string
  canonicalPath: string
}

export interface RestoreWindowPlan {
  windowId: string
  workspace: string | null
  tabs: RestorePlanTab[]
  activeTab: string | null
}

export interface RestorePlan {
  kind: 'blank' | 'restore'
  windows: RestoreWindowPlan[]
  state: BufferStoreState | null
  automaticState: BufferStoreState | null
  pendingTabs: BufferStoreTab[]
  primarySource: RecoverySource | null
  sources: RecoverySource[]
  skippedSources: SkippedRecoverySource[]
  /**
   * Isolated per-window restored states built from V2 manifests + drafts.
   * Each window owns its own `(windowId, documentId)` drafts so closing one
   * window or sharing a file path across two windows never overwrites another.
   */
  windowStates?: Record<string, BufferStoreState>
  /** True when the plan was constructed exclusively from V2 stores. */
  isV2?: boolean
}

export interface V2RestorePlanOptions extends RestorePlanOptions {
  manifestStore: SessionManifestStore
  draftStore: DraftStore
  /** Optional explicit list of window ids to restore. */
  windowIds?: readonly string[]
}

export interface RestorePlanOptions {
  platform?: NodeJS.Platform
}

export type RecoveryStateReader = (source: RecoverySource) => unknown | Promise<unknown>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * Migrate the two persisted shapes that have existed in Inkiva/MarkText:
 * either the editor state at the root or a BufferedState wrapper containing
 * `editor`. The result remains intentionally permissive until validation.
 */
export const migrateRestoreState = (raw: unknown): BufferStoreState | null => {
  if (!isRecord(raw)) return null

  if (Array.isArray(raw.tabs)) {
    return { ...raw, tabs: raw.tabs } as BufferStoreState
  }

  const editor = raw.editor
  if (!isRecord(editor) || !Array.isArray(editor.tabs)) return null

  const { editor: _editor, ...outerState } = raw
  return { ...outerState, ...editor, tabs: editor.tabs } as BufferStoreState
}

const validateRestoreTabs = (rawTabs: unknown): BufferStoreTab[] => {
  if (!Array.isArray(rawTabs)) return []
  const tabs: BufferStoreTab[] = []
  for (const rawTab of rawTabs) {
    if (!isRecord(rawTab)) continue

    const id = rawTab.id
    if (typeof id !== 'string' || id.length === 0) continue

    tabs.push({
      ...rawTab,
      id,
      pathname: typeof rawTab.pathname === 'string' ? rawTab.pathname : ''
    })
  }
  return tabs
}

/**
 * Validate the untrusted JSON boundary without throwing. Invalid individual
 * tabs are filtered; a source with neither valid tabs nor valid retained
 * recovery drafts is rejected as a whole so a malformed or empty recovery file
 * cannot create a misleading empty state.
 */
export const validateRestoreState = (raw: unknown): BufferStoreState | null => {
  const migrated = migrateRestoreState(raw)
  if (!migrated) return null

  const tabs = validateRestoreTabs(migrated.tabs)
  const hasRetainedField = Array.isArray(migrated.retainedRecoveryTabs)
  const retainedRecoveryTabs = hasRetainedField
    ? validateRestoreTabs(migrated.retainedRecoveryTabs)
    : undefined

  if (tabs.length === 0 && (!retainedRecoveryTabs || retainedRecoveryTabs.length === 0)) {
    return null
  }
  return {
    ...migrated,
    tabs,
    ...(hasRetainedField ? { retainedRecoveryTabs } : {})
  }
}

const normalizeTabPath = (tab: BufferStoreTab, platform: NodeJS.Platform): BufferStoreTab => {
  if (!tab.pathname) return { ...tab, pathname: '' }
  return { ...tab, pathname: canonicalizePath(tab.pathname, platform).path }
}

const normalizeRestoreState = (
  state: BufferStoreState,
  platform: NodeJS.Platform
): BufferStoreState => {
  const tabs = state.tabs.map((tab) => normalizeTabPath(tab, platform))
  const retainedRecoveryTabs = Array.isArray(state.retainedRecoveryTabs)
    ? (state.retainedRecoveryTabs as BufferStoreTab[]).map((tab) =>
      normalizeTabPath(tab, platform)
    )
    : undefined
  const normalizedBase: BufferStoreState = {
    ...state,
    tabs,
    ...(retainedRecoveryTabs !== undefined ? { retainedRecoveryTabs } : {})
  }

  const project = state.project
  if (!isRecord(project) || typeof project.rootDirectory !== 'string' || !project.rootDirectory) {
    return normalizedBase
  }

  return {
    ...normalizedBase,
    project: {
      ...project,
      rootDirectory: canonicalizePath(project.rootDirectory, platform).path
    }
  }
}

const sortSources = (sources: readonly RecoverySource[]): RecoverySource[] =>
  sources
    .filter(
      (source): source is RecoverySource =>
        !!source &&
        typeof source.id === 'string' &&
        source.id.length > 0 &&
        typeof source.filePath === 'string' &&
        source.filePath.length > 0
    )
    .map((source) => ({ id: source.id, filePath: source.filePath }))
    .sort((a, b) => a.id.localeCompare(b.id) || a.filePath.localeCompare(b.filePath))

export const createBlankRestorePlan = (
  skippedSources: SkippedRecoverySource[] = []
): RestorePlan => ({
  kind: 'blank',
  windows: [],
  state: null,
  automaticState: null,
  pendingTabs: [],
  primarySource: null,
  sources: [],
  skippedSources
})

const hydrateV2Tab = (
  tabEntry: SessionTabEntry,
  draft: DraftRecordV2 | null,
  platform: NodeJS.Platform
): BufferStoreTab => {
  const normalizedPathname = tabEntry.pathname
    ? canonicalizePath(tabEntry.pathname, platform).path
    : ''
  const hasDraft = Boolean(draft && draft.documentId === tabEntry.id)
  const hydrated: BufferStoreTab = {
    ...tabEntry,
    id: tabEntry.id,
    pathname: normalizedPathname,
    markdown: hasDraft ? draft!.markdown : '',
    isSaved: hasDraft ? (draft!.isSaved ?? false) : Boolean(normalizedPathname)
  }
  if (hasDraft) {
    hydrated.encoding = draft!.encoding
    hydrated.lineEnding = draft!.lineEnding
    hydrated.draftGeneration = draft!.generation
    hydrated.draftRevision = draft!.revision
    if (typeof draft!.filename === 'string' && draft!.filename.length > 0) {
      hydrated.filename = draft!.filename
    }
    if (typeof draft!.adjustLineEndingOnSave === 'boolean') {
      hydrated.adjustLineEndingOnSave = draft!.adjustLineEndingOnSave
    }
    if (typeof draft!.trimTrailingNewline === 'number') {
      hydrated.trimTrailingNewline = draft!.trimTrailingNewline
    }
  }
  return hydrated
}

const buildSingleV2WindowState = async(
  windowId: string,
  manifest: SessionManifestV2,
  draftStore: DraftStore,
  platform: NodeJS.Platform
): Promise<BufferStoreState> => {
  const restoreWarnings: Array<Record<string, unknown>> = []
  const tabs: BufferStoreTab[] = []

  // Anti-resurrection invariant: ONLY hydrate documents explicitly listed in
  // `manifest.tabs` or `manifest.retainedDraftIds`. Never scan `drafts/<win>/`
  // to resurrect orphaned draft files.
  for (const tabEntry of manifest.tabs) {
    let draft: DraftRecordV2 | null
    try {
      draft = await draftStore.read(windowId, tabEntry.id)
    } catch (error) {
      draft = null
      restoreWarnings.push({
        tabId: tabEntry.id,
        pathname: tabEntry.pathname,
        msg: `Unable to read recovery draft for ${tabEntry.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        showConfirm: false,
        style: 'warn',
        exclusiveType: 'draft_corrupted'
      })
    }

    if (!draft) {
      const draftPath = draftStore.getDraftPath(windowId, tabEntry.id)
      // If a draft file exists on disk but failed schema/JSON validation,
      // `draftStore.read()` returns null after logging. Check ENOENT vs corrupt
      // only for untitled or unsaved recovery warnings without failing startup.
      if (!tabEntry.pathname) {
        restoreWarnings.push({
          tabId: tabEntry.id,
          pathname: '',
          msg: `Recovery draft unavailable or corrupted: ${path.basename(draftPath)}`,
          showConfirm: false,
          style: 'warn',
          exclusiveType: 'draft_corrupted'
        })
      } else {
        const existsAndCorrupt = await hasCorruptDraftFile(draftPath)
        if (existsAndCorrupt) {
          restoreWarnings.push({
            tabId: tabEntry.id,
            pathname: tabEntry.pathname,
            msg: `Recovery draft corrupted for ${tabEntry.pathname}; restored from disk file.`,
            showConfirm: false,
            style: 'warn',
            exclusiveType: 'draft_corrupted'
          })
        }
      }
    }

    tabs.push(hydrateV2Tab(tabEntry, draft, platform))
  }

  const retainedRecoveryTabs: BufferStoreTab[] = []
  for (const retainedId of manifest.retainedDraftIds) {
    let draft: DraftRecordV2 | null
    try {
      draft = await draftStore.read(windowId, retainedId)
    } catch (error) {
      restoreWarnings.push({
        tabId: retainedId,
        pathname: '',
        msg: `Unable to read retained recovery draft for ${retainedId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        showConfirm: false,
        style: 'warn',
        exclusiveType: 'draft_corrupted'
      })
      continue
    }
    if (!draft || draft.documentId !== retainedId) continue
    retainedRecoveryTabs.push({
      id: draft.documentId,
      pathname: draft.pathname ? canonicalizePath(draft.pathname, platform).path : '',
      markdown: draft.markdown,
      encoding: draft.encoding,
      lineEnding: draft.lineEnding,
      isSaved: false,
      draftGeneration: draft.generation,
      draftRevision: draft.revision,
      ...(typeof draft.filename === 'string' && draft.filename.length > 0
        ? { filename: draft.filename }
        : {}),
      ...(typeof draft.adjustLineEndingOnSave === 'boolean'
        ? { adjustLineEndingOnSave: draft.adjustLineEndingOnSave }
        : {}),
      ...(typeof draft.trimTrailingNewline === 'number'
        ? { trimTrailingNewline: draft.trimTrailingNewline }
        : {})
    })
  }

  const project =
    isRecord(manifest.project) &&
    typeof manifest.project.rootDirectory === 'string' &&
    manifest.project.rootDirectory
      ? {
        ...manifest.project,
        rootDirectory: canonicalizePath(manifest.project.rootDirectory, platform).path
      }
      : manifest.project

  return {
    version: 2,
    windowId,
    tabs,
    currentFileId: manifest.activeId,
    restoreWarnings,
    ...(retainedRecoveryTabs.length > 0 ? { retainedRecoveryTabs } : {}),
    ...(project !== null ? { project } : {}),
    ...(manifest.layout !== null ? { layout: manifest.layout } : {})
  }
}

const hasCorruptDraftFile = async(draftPath: string): Promise<boolean> => {
  try {
    const fsPromises = await import('node:fs/promises')
    await fsPromises.access(draftPath)
    return true
  } catch {
    return false
  }
}

/**
 * Build a restore plan exclusively from V2 `SessionManifestStore` and
 * `DraftStore`. Orphaned draft files are never enumerated and cannot resurrect
 * closed tabs. Multi-window states are preserved independently in
 * `windowStates` so same-path drafts across windows never overwrite each other.
 */
export const buildV2RestorePlan = async(
  options: V2RestorePlanOptions
): Promise<RestorePlan> => {
  const { manifestStore, draftStore } = options
  const platform = options.platform ?? process.platform
  const windowIds = options.windowIds
    ? [...options.windowIds].sort((a, b) => a.localeCompare(b))
    : await manifestStore.listWindowIds()

  const skippedSources: SkippedRecoverySource[] = []
  const validSources: RecoverySource[] = []
  const windowPlans: RestoreWindowPlan[] = []
  const windowStates: Record<string, BufferStoreState> = {}

  for (const windowId of windowIds) {
    if (!windowId) continue
    const filePath = manifestStore.getManifestPath(windowId)
    let manifest: SessionManifestV2 | null
    try {
      manifest = await manifestStore.read(windowId)
    } catch (error) {
      skippedSources.push({
        id: windowId,
        filePath,
        reason: 'read-failed',
        message: error instanceof Error ? error.message : String(error)
      })
      continue
    }

    if (!manifest) {
      skippedSources.push({
        id: windowId,
        filePath,
        reason: 'invalid-state',
        message: 'Session manifest does not exist or failed schema validation.'
      })
      continue
    }

    const windowState = await buildSingleV2WindowState(windowId, manifest, draftStore, platform)
    const retainedCount = Array.isArray(windowState.retainedRecoveryTabs)
      ? windowState.retainedRecoveryTabs.length
      : 0
    if (windowState.tabs.length === 0 && retainedCount === 0) {
      skippedSources.push({
        id: windowId,
        filePath,
        reason: 'invalid-state',
        message: 'Session manifest does not contain any open tabs or retained drafts.'
      })
      continue
    }

    validSources.push({ id: windowId, filePath })
    windowStates[windowId] = windowState
    windowPlans.push({
      windowId,
      workspace:
        isRecord(windowState.project) && typeof windowState.project.rootDirectory === 'string'
          ? windowState.project.rootDirectory
          : null,
      tabs: windowState.tabs.flatMap((tab) => {
        if (typeof tab.id !== 'string' || tab.id.length === 0) return []
        return [{ recoveryId: tab.id, canonicalPath: tab.pathname ?? '' }]
      }),
      activeTab: typeof windowState.currentFileId === 'string' ? windowState.currentFileId : null
    })
  }

  if (validSources.length === 0) {
    return { ...createBlankRestorePlan(skippedSources), isV2: true }
  }

  const primarySource = validSources[0]!
  const orderedStates = validSources.map(({ id }) => windowStates[id]!)
  const mergedState = mergeBufferStoreContents(orderedStates, { platform })
  const pendingTabs = orderedStates.flatMap((st) => st.tabs.filter((tab) => tab.isSaved === false))
  const primaryState = windowStates[primarySource.id]!
  const automaticTabs = primaryState.tabs.filter((tab) => tab.isSaved !== false)
  const automaticIds = new Set(
    automaticTabs.flatMap((tab) => (typeof tab.id === 'string' && tab.id ? [tab.id] : []))
  )
  const requestedCurrentFileId =
    typeof primaryState.currentFileId === 'string' ? primaryState.currentFileId : null
  const automaticCurrentFileId =
    requestedCurrentFileId && automaticIds.has(requestedCurrentFileId)
      ? requestedCurrentFileId
      : (automaticTabs.find((tab) => typeof tab.id === 'string' && tab.id)?.id ?? null)
  const automaticState: BufferStoreState = {
    ...primaryState,
    tabs: automaticTabs,
    currentFileId: automaticCurrentFileId
  }

  return {
    kind: 'restore',
    windows: windowPlans,
    state: windowPlans.length === 1 ? primaryState : mergedState,
    automaticState,
    pendingTabs,
    primarySource,
    sources: validSources,
    skippedSources,
    windowStates,
    isV2: true
  }
}

/**
 * Build the complete restore plan before any restore tabs or additional editor
 * windows are created. The startup shell may already be visible while this
 * plan is being assembled.
 * Reading failures are recorded per source, allowing valid recovery files to
 * survive a partial corruption and allowing an all-corrupt session to fall
 * back to a normal blank editor.
 */
export const buildRestorePlan = async(
  inputSources: readonly RecoverySource[],
  readState: RecoveryStateReader,
  options: RestorePlanOptions = {}
): Promise<RestorePlan> => {
  const platform = options.platform ?? process.platform
  const sources = sortSources(inputSources)
  const validStates: Array<{ source: RecoverySource; state: BufferStoreState }> = []
  const skippedSources: SkippedRecoverySource[] = []

  for (const source of sources) {
    let raw: unknown
    try {
      raw = await readState(source)
    } catch (error) {
      skippedSources.push({
        ...source,
        reason: 'read-failed',
        message: error instanceof Error ? error.message : String(error)
      })
      continue
    }

    const state = validateRestoreState(raw)
    if (!state) {
      skippedSources.push({
        ...source,
        reason: 'invalid-state',
        message: 'Recovery state does not contain a valid editor tab list.'
      })
      continue
    }

    validStates.push({ source, state: normalizeRestoreState(state, platform) })
  }

  if (validStates.length === 0) return createBlankRestorePlan(skippedSources)

  const firstValidState = validStates[0]
  if (!firstValidState) return createBlankRestorePlan(skippedSources)

  const state = mergeBufferStoreContents(
    validStates.map(({ state: validState }) => validState),
    { platform }
  )
  const pendingTabs = state.tabs.filter((tab) => tab.isSaved === false)
  const automaticTabs = state.tabs.filter((tab) => tab.isSaved !== false)
  const automaticIds = new Set(
    automaticTabs.flatMap((tab) => (typeof tab.id === 'string' && tab.id ? [tab.id] : []))
  )
  const requestedCurrentFileId =
    typeof state.currentFileId === 'string' ? state.currentFileId : null
  const automaticCurrentFileId =
    requestedCurrentFileId && automaticIds.has(requestedCurrentFileId)
      ? requestedCurrentFileId
      : (automaticTabs.find((tab) => typeof tab.id === 'string' && tab.id)?.id ?? null)
  const automaticState: BufferStoreState = {
    ...state,
    tabs: automaticTabs,
    currentFileId: automaticCurrentFileId
  }
  if ('currentFile' in automaticState) {
    automaticState.currentFile = automaticCurrentFileId ? { id: automaticCurrentFileId } : null
  }

  const primarySource = firstValidState.source
  const window: RestoreWindowPlan = {
    windowId: primarySource.id,
    workspace:
      isRecord(state.project) && typeof state.project.rootDirectory === 'string'
        ? state.project.rootDirectory
        : null,
    tabs: state.tabs.flatMap((tab) => {
      if (typeof tab.id !== 'string' || tab.id.length === 0) return []
      return [{ recoveryId: tab.id, canonicalPath: tab.pathname ?? '' }]
    }),
    activeTab: typeof state.currentFileId === 'string' ? state.currentFileId : null
  }

  return {
    kind: 'restore',
    windows: [window],
    state,
    automaticState,
    pendingTabs,
    primarySource,
    sources: validStates.map(({ source }) => source),
    skippedSources
  }
}

export default buildRestorePlan
