import path from 'node:path'
import { getRecoveredCopy } from '@shared/recoveredCopy'
import { areSamePhysicalPathsSync, canonicalizePath, canonicalPathKey } from './pathCanonicalizer'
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

export interface RestorePendingEntry {
  windowId: string
  tab: BufferStoreTab
}

export interface RestorePlan {
  kind: 'blank' | 'restore'
  windows: RestoreWindowPlan[]
  state: BufferStoreState | null
  automaticState: BufferStoreState | null
  pendingTabs: BufferStoreTab[]
  /**
   * Window-qualified pending recovery entries populated for V2 restore plans
   * so Recovery Center and Hot Exit never collide on identical `tab.id` values
   * across windows (C1 / C2).
   */
  pendingEntries?: RestorePendingEntry[]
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
  platform: NodeJS.Platform,
  hasCorruptDraft = false
): BufferStoreTab => {
  const normalizedPathname = tabEntry.pathname
    ? canonicalizePath(tabEntry.pathname, platform).path
    : ''
  const hasDraft = Boolean(draft && draft.documentId === tabEntry.id)
  const recoveredCopy = !normalizedPathname
    ? getRecoveredCopy((hasDraft ? draft!.recoveredCopy : undefined) ?? tabEntry.recoveredCopy)
    : undefined
  const hydrated: BufferStoreTab = {
    ...tabEntry,
    id: tabEntry.id,
    pathname: normalizedPathname,
    markdown: hasDraft ? draft!.markdown : '',
    // A blank untitled tab with no draft file on disk is clean/unmodified
    // (the renderer only writes draft files when content becomes dirty).
    // Only mark a missing-draft untitled tab dirty when a corrupt draft file
    // actually exists on disk.
    isSaved: recoveredCopy
      ? false
      : hasDraft
        ? (draft!.isSaved ?? false)
        : normalizedPathname
          ? true
          : !hasCorruptDraft
  }
  if (recoveredCopy) {
    hydrated.recoveredCopy = recoveredCopy
  } else {
    delete hydrated.recoveredCopy
  }
  if (hasDraft) {
    hydrated.encoding = draft!.encoding
    hydrated.lineEnding = draft!.lineEnding
    hydrated.draftGeneration = draft!.generation
    hydrated.draftRevision = draft!.revision
    if (typeof draft!.updatedAt === 'number' && draft!.updatedAt > 0) {
      hydrated.protectedAt = draft!.updatedAt
    }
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
  const tabs: BufferStoreTab[] = []

  // Anti-resurrection invariant: ONLY hydrate documents explicitly listed in
  // `manifest.tabs` or `manifest.retainedDraftIds`. Never scan `drafts/<win>/`
  // to resurrect orphaned draft files.
  //
  // C5: Isolate invalid document IDs (e.g. `x/y`, `../escape`) and corrupt
  // drafts strictly per entry; never let `getDraftPath` throw outside try/catch.
  // C6: Never inject new English user-facing warning strings into
  // `restoreWarnings`; record diagnostics strictly to internal logs.
  for (const tabEntry of manifest.tabs) {
    let draftPath: string
    try {
      draftPath = draftStore.getDraftPath(windowId, tabEntry.id)
    } catch (error) {
      console.error(
        `Isolating invalid recovery tab id "${tabEntry.id}" in window "${windowId}":`,
        error
      )
      continue
    }

    let draft: DraftRecordV2 | null = null
    try {
      draft = await draftStore.read(windowId, tabEntry.id)
    } catch (error) {
      console.warn(
        `Unable to read recovery draft for ${windowId}/${tabEntry.id}:`,
        error instanceof Error ? error.message : String(error)
      )
    }

    const validDraft = draft && draft.documentId === tabEntry.id ? draft : null
    let hasCorruptDraft = false
    if (!validDraft) {
      hasCorruptDraft = draft !== null || (await hasCorruptDraftFile(draftPath))
      if (!tabEntry.pathname) {
        if (hasCorruptDraft) {
          console.warn(
            `Recovery draft unavailable or corrupted: ${path.basename(draftPath)}`
          )
        }
      } else if (hasCorruptDraft) {
        console.warn(
          `Recovery draft corrupted for ${tabEntry.pathname}; falling back to disk file.`
        )
      }
    }

    tabs.push(hydrateV2Tab(tabEntry, validDraft, platform, hasCorruptDraft))
  }

  const retainedRecoveryTabs: BufferStoreTab[] = []
  for (const retainedId of manifest.retainedDraftIds) {
    let draft: DraftRecordV2 | null
    try {
      draft = await draftStore.read(windowId, retainedId)
    } catch (error) {
      console.warn(
        `Unable to read retained recovery draft for ${windowId}/${retainedId}:`,
        error instanceof Error ? error.message : String(error)
      )
      continue
    }
    if (!draft || draft.documentId !== retainedId) continue
    const retainedPathname = draft.pathname ? canonicalizePath(draft.pathname, platform).path : ''
    const retainedRecoveredCopy = !retainedPathname ? getRecoveredCopy(draft.recoveredCopy) : undefined
    retainedRecoveryTabs.push({
      id: draft.documentId,
      pathname: retainedPathname,
      markdown: draft.markdown,
      encoding: draft.encoding,
      lineEnding: draft.lineEnding,
      isSaved: false,
      draftGeneration: draft.generation,
      draftRevision: draft.revision,
      ...(typeof draft.updatedAt === 'number' && draft.updatedAt > 0
        ? { protectedAt: draft.updatedAt }
        : {}),
      ...(retainedRecoveredCopy ? { recoveredCopy: retainedRecoveredCopy } : {}),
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
    restoreWarnings: [],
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
    let filePath = windowId
    let manifest: SessionManifestV2 | null
    let windowState: BufferStoreState
    try {
      filePath = manifestStore.getManifestPath(windowId)
      manifest = await manifestStore.read(windowId)
      if (!manifest) {
        skippedSources.push({
          id: windowId,
          filePath,
          reason: 'invalid-state',
          message: 'Session manifest does not exist or failed schema validation.'
        })
        continue
      }
      windowState = await buildSingleV2WindowState(windowId, manifest, draftStore, platform)
    } catch (error) {
      skippedSources.push({
        id: windowId,
        filePath,
        reason: 'read-failed',
        message: error instanceof Error ? error.message : String(error)
      })
      continue
    }

    const retainedCount = Array.isArray(windowState.retainedRecoveryTabs)
      ? windowState.retainedRecoveryTabs.length
      : 0
    if (windowState.tabs.length === 0 && retainedCount === 0) {
      // Only silently skip when the raw manifest itself is empty (e.g. an
      // empty Welcome window or a window whose tabs were closed). If the raw
      // manifest was non-empty but every entry failed hydration, keep it in
      // skippedSources as damaged.
      if (manifest.tabs.length > 0 || manifest.retainedDraftIds.length > 0) {
        skippedSources.push({
          id: windowId,
          filePath,
          reason: 'invalid-state',
          message: 'Session manifest did not yield any valid open tabs or retained drafts.'
        })
      }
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

  // Build cross-window pending recovery entries without mutating isolated
  // `windowStates` (preserving Hot Exit ON multi-window independence).
  // Distinct dirty drafts for the same physical path keep the first copy bound
  // to its original path and mark subsequent distinct copies as detached
  // `recoveredCopy` entries with monotonic ordinals.
  interface PendingPathGroup {
    pathname: string
    hasOwner: boolean
    lastOrdinal: number
    seenMarkdowns: Set<string>
    copiesByOrdinal: Map<number, BufferStoreTab>
  }
  const pendingGroupsByKey = new Map<string, PendingPathGroup[]>()
  const findOrCreatePendingGroup = (pathname: string): PendingPathGroup => {
    const key = canonicalPathKey(pathname, platform) ?? pathname
    let bucket = pendingGroupsByKey.get(key)
    if (!bucket) {
      bucket = []
      pendingGroupsByKey.set(key, bucket)
    }
    const existing = bucket.find((group) =>
      areSamePhysicalPathsSync(group.pathname, pathname, { platform })
    )
    if (existing) return existing
    const created: PendingPathGroup = {
      pathname,
      hasOwner: false,
      lastOrdinal: 0,
      seenMarkdowns: new Set(),
      copiesByOrdinal: new Map()
    }
    bucket.push(created)
    return created
  }

  // Reserve existing recoveredCopy ordinals across windows first and renumber
  // colliding ordinals whose content differs (aligned with restore.ts).
  const rawPendingEntries: RestorePendingEntry[] = validSources.flatMap(({ id }) =>
    windowStates[id]!.tabs
      .filter((tab) => tab.isSaved === false)
      .map((tab) => ({ windowId: id, tab }))
  )
  const existingCopies = rawPendingEntries.flatMap(({ tab }) => {
    if (tab.pathname || tab.isEncrypted === true) return []
    const existingCopy = getRecoveredCopy(tab.recoveredCopy)
    if (!existingCopy) return []
    const group = findOrCreatePendingGroup(existingCopy.pathname)
    group.lastOrdinal = Math.max(group.lastOrdinal, existingCopy.ordinal)
    return [{ tab, copy: existingCopy, group }]
  })
  const isolatedCopies = new Map<BufferStoreTab, BufferStoreTab | null>()
  for (const { tab, copy, group } of existingCopies) {
    const previous = group.copiesByOrdinal.get(copy.ordinal)
    if (previous && typeof tab.markdown === 'string' && previous.markdown === tab.markdown) {
      isolatedCopies.set(tab, null)
      continue
    }
    const ordinal = previous ? ++group.lastOrdinal : copy.ordinal
    const isolated = previous ? { ...tab, recoveredCopy: { ...copy, ordinal } } : tab
    isolatedCopies.set(tab, isolated)
    group.copiesByOrdinal.set(ordinal, isolated)
    if (typeof tab.markdown === 'string') {
      group.seenMarkdowns.add(tab.markdown)
    }
  }

  const pendingEntries: RestorePendingEntry[] = []
  for (const { windowId, tab } of rawPendingEntries) {
    const pathname = typeof tab.pathname === 'string' ? tab.pathname : ''
    if (!pathname) {
      const isolated = isolatedCopies.get(tab)
      if (isolated === null) continue
      pendingEntries.push({ windowId, tab: isolated ?? tab })
      continue
    }
    if (tab.isEncrypted === true) {
      pendingEntries.push({ windowId, tab })
      continue
    }
    const group = findOrCreatePendingGroup(pathname)
    const markdown = typeof tab.markdown === 'string' ? tab.markdown : undefined
    if (!group.hasOwner) {
      group.hasOwner = true
      if (markdown !== undefined) group.seenMarkdowns.add(markdown)
      pendingEntries.push({ windowId, tab })
      continue
    }
    if (markdown !== undefined && group.seenMarkdowns.has(markdown)) {
      continue
    }
    if (markdown !== undefined) {
      group.seenMarkdowns.add(markdown)
    }
    const protectedAt =
      typeof tab.protectedAt === 'number' && tab.protectedAt > 0
        ? tab.protectedAt
        : undefined
    pendingEntries.push({
      windowId,
      tab: {
        ...tab,
        pathname: '',
        recoveredCopy: {
          pathname,
          ordinal: ++group.lastOrdinal,
          ...(protectedAt !== undefined ? { protectedAt } : {})
        }
      }
    })
  }
  const pendingTabs = pendingEntries.map((entry) => entry.tab)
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
    pendingEntries,
    primarySource,
    sources: validSources,
    skippedSources,
    windowStates,
    isV2: true
  }
}

/**
 * Narrow a multi-window V2 restore plan to a single window so secondary windows
 * can be restored independently with isolated `windowId` and drafts (C2).
 */
export const scopeV2RestorePlanToWindow = (
  plan: RestorePlan,
  windowId: string
): RestorePlan | null => {
  if (!plan.isV2 || !plan.windowStates) return null
  const targetState = plan.windowStates[windowId]
  const targetSource = plan.sources.find((s) => s.id === windowId)
  const targetWindowPlan = plan.windows.find((w) => w.windowId === windowId)
  if (!targetState || !targetSource || !targetWindowPlan) return null

  const pendingEntries = (plan.pendingEntries ?? []).filter((e) => e.windowId === windowId)
  const pendingTabs =
    pendingEntries.length > 0
      ? pendingEntries.map((e) => e.tab)
      : targetState.tabs.filter((tab) => tab.isSaved === false)
  const automaticTabs = targetState.tabs.filter((tab) => tab.isSaved !== false)
  const automaticIds = new Set(
    automaticTabs.flatMap((tab) => (typeof tab.id === 'string' && tab.id ? [tab.id] : []))
  )
  const requestedCurrentFileId =
    typeof targetState.currentFileId === 'string' ? targetState.currentFileId : null
  const automaticCurrentFileId =
    requestedCurrentFileId && automaticIds.has(requestedCurrentFileId)
      ? requestedCurrentFileId
      : (automaticTabs.find((tab) => typeof tab.id === 'string' && tab.id)?.id ?? null)

  return {
    kind: 'restore',
    windows: [targetWindowPlan],
    state: targetState,
    automaticState: {
      ...targetState,
      tabs: automaticTabs,
      currentFileId: automaticCurrentFileId
    },
    pendingTabs,
    pendingEntries,
    primarySource: targetSource,
    sources: [targetSource],
    skippedSources: [],
    windowStates: { [windowId]: targetState },
    isV2: true
  }
}

const toManifestTabEntry = (tab: BufferStoreTab): SessionTabEntry | null => {
  if (typeof tab.id !== 'string' || tab.id.length === 0) return null
  const pathname = typeof tab.pathname === 'string' ? tab.pathname : ''
  const recoveredCopy = !pathname && tab.isEncrypted !== true
    ? getRecoveredCopy(tab.recoveredCopy)
    : undefined
  return {
    id: tab.id,
    pathname,
    ...(typeof tab.pinned === 'boolean' ? { pinned: tab.pinned } : {}),
    ...(typeof tab.filename === 'string' && tab.filename.length > 0 ? { filename: tab.filename } : {}),
    ...(typeof tab.sourceCodeMode === 'boolean' ? { sourceCodeMode: tab.sourceCodeMode } : {}),
    ...(typeof tab.isReadOnly === 'boolean' ? { isReadOnly: tab.isReadOnly } : {}),
    ...(tab.readOnlySource === 'none' ||
    tab.readOnlySource === 'user' ||
    tab.readOnlySource === 'os-readonly'
      ? { readOnlySource: tab.readOnlySource }
      : {}),
    ...(typeof tab.scrollTop === 'number' && Number.isFinite(tab.scrollTop)
      ? { scrollTop: tab.scrollTop }
      : {}),
    ...(tab.cursor !== undefined ? { cursor: tab.cursor } : {}),
    ...(tab.muyaIndexCursor !== undefined ? { muyaIndexCursor: tab.muyaIndexCursor } : {}),
    ...(recoveredCopy ? { recoveredCopy } : {})
  }
}

/**
 * Consolidate multiple saved-only V2 window manifests into `plan.primarySource`
 * when restoring into a single editor window (Hot Exit OFF).
 *
 * Ordering invariant: commit the merged primary manifest FIRST, then remove
 * secondary manifests only if they hold no `retainedDraftIds`.
 */
export const consolidateV2Manifests = async(
  plan: RestorePlan,
  mergedState: BufferStoreState,
  manifestStore: SessionManifestStore
): Promise<void> => {
  if (!plan.isV2 || !plan.primarySource || plan.sources.length <= 1) return

  const primaryId = plan.primarySource.id
  const primaryExisting = await manifestStore.read(primaryId)
  const mergedTabs = mergedState.tabs.flatMap((tab) => {
    const entry = toManifestTabEntry(tab)
    return entry ? [entry] : []
  })
  const mergedTabIds = new Set(mergedTabs.map((tab) => tab.id))

  // Keep only the primary window's own retainedDraftIds so drafts stay strictly
  // scoped to their owning `(windowId, documentId)`.
  await manifestStore.commit(primaryId, {
    activeId:
      typeof mergedState.currentFileId === 'string' ? mergedState.currentFileId : null,
    tabs: mergedTabs,
    retainedDraftIds: [...(primaryExisting?.retainedDraftIds ?? [])],
    project: isRecord(mergedState.project) ? mergedState.project : null,
    layout: isRecord(mergedState.layout) ? mergedState.layout : null
  })

  for (const secondarySource of plan.sources.slice(1)) {
    if (!secondarySource.id || secondarySource.id === primaryId) continue
    const secondaryManifest = await manifestStore.read(secondarySource.id)
    if (!secondaryManifest) continue

    const secondaryWindowState = plan.windowStates?.[secondarySource.id]
    const mergedIdsForSecondary = secondaryWindowState
      ? new Set(
        secondaryWindowState.tabs.flatMap((tab) =>
          tab.isSaved !== false && typeof tab.id === 'string' && tab.id.length > 0
            ? [tab.id]
            : []
        )
      )
      : mergedTabIds
    const remainingTabs = secondaryManifest.tabs.filter(
      (tab) => !mergedIdsForSecondary.has(tab.id)
    )

    if (remainingTabs.length === 0 && secondaryManifest.retainedDraftIds.length === 0) {
      await manifestStore.remove(secondarySource.id)
      continue
    }

    if (remainingTabs.length !== secondaryManifest.tabs.length) {
      const nextActiveId =
        secondaryManifest.activeId && !mergedIdsForSecondary.has(secondaryManifest.activeId)
          ? secondaryManifest.activeId
          : (remainingTabs[0]?.id ?? null)
      await manifestStore.commit(secondarySource.id, {
        activeId: nextActiveId,
        tabs: remainingTabs,
        retainedDraftIds: secondaryManifest.retainedDraftIds,
        project: secondaryManifest.project,
        layout: secondaryManifest.layout
      })
    }
  }
}

/**
 * Hand off already-saved tabs from a previous-session V2 source manifest to a
 * newly created window when Hot Exit is disabled and dirty drafts remain in
 * Recovery Center (C2b).
 *
 * Ordering invariant: commit the new window's manifest FIRST, then remove the
 * handed-off saved tab IDs from the source manifest while keeping all dirty
 * recovery tabs intact. Closing a saved tab in the new window and restarting
 * can therefore never resurrect that saved tab from the old source manifest.
 */
export const handoffV2SavedTabsToWindow = async(
  plan: RestorePlan,
  newWindowId: string,
  automaticState: BufferStoreState,
  manifestStore: SessionManifestStore
): Promise<void> => {
  if (!plan.isV2 || !plan.primarySource || !newWindowId) return
  const sourceWindowId = plan.primarySource.id
  if (sourceWindowId === newWindowId) return

  const handedOffTabs = automaticState.tabs.filter(
    (tab): tab is BufferStoreTab & { id: string } =>
      typeof tab.id === 'string' && tab.id.length > 0
  )
  if (handedOffTabs.length === 0) return

  const handedOffIds = new Set(handedOffTabs.map((t) => t.id))

  // 1. Write the new window's manifest FIRST so a crash mid-handoff never loses saved tabs.
  await manifestStore.commit(newWindowId, {
    activeId:
      typeof automaticState.currentFileId === 'string' ? automaticState.currentFileId : null,
    tabs: handedOffTabs.flatMap((tab) => {
      const entry = toManifestTabEntry(tab)
      return entry ? [entry] : []
    }),
    retainedDraftIds: [],
    project: isRecord(automaticState.project) ? automaticState.project : null,
    layout: isRecord(automaticState.layout) ? automaticState.layout : null
  })

  // 2. Remove the handed-off saved tabs from the old source manifest while
  // keeping all dirty recovery tabs and retained drafts untouched.
  const sourceManifest = await manifestStore.read(sourceWindowId)
  if (!sourceManifest) return

  const remainingTabs = sourceManifest.tabs.filter((tab) => !handedOffIds.has(tab.id))
  if (remainingTabs.length === sourceManifest.tabs.length) return

  if (remainingTabs.length === 0 && sourceManifest.retainedDraftIds.length === 0) {
    await manifestStore.remove(sourceWindowId)
    return
  }

  const nextActiveId =
    sourceManifest.activeId && !handedOffIds.has(sourceManifest.activeId)
      ? sourceManifest.activeId
      : (remainingTabs[0]?.id ?? null)

  await manifestStore.commit(sourceWindowId, {
    activeId: nextActiveId,
    tabs: remainingTabs,
    retainedDraftIds: sourceManifest.retainedDraftIds,
    project: sourceManifest.project,
    layout: sourceManifest.layout
  })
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
