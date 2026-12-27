import { getRecoveredCopy } from '@shared/recoveredCopy'
import { areSamePhysicalPathsSync, canonicalPathKey } from '../session/pathCanonicalizer'

/**
 * The persisted buffer format is intentionally permissive because it must be
 * able to read files written by older Inkiva/MarkText versions.
 */
export interface BufferStoreTab {
  id?: string
  pathname?: string
  isSaved?: boolean
  [key: string]: unknown
}

export interface BufferStoreState {
  version?: number
  tabs: BufferStoreTab[]
  [key: string]: unknown
}

export const BUFFER_STORE_VERSION = 1

export const createEmptyBufferStoreState = (): BufferStoreState => ({
  version: BUFFER_STORE_VERSION,
  tabs: [],
  currentFileId: null,
  restoreWarnings: []
})

/**
 * Convert legacy recovery files to the current format and reject versions
 * that this build cannot safely interpret.
 */
export const normalizeBufferStoreState = (value: unknown): BufferStoreState => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid editor buffer state.')
  }

  const state = value as Record<string, unknown>
  if (!Array.isArray(state.tabs)) {
    throw new Error('Invalid editor buffer state.')
  }
  if (state.tabs.some((tab) => !tab || typeof tab !== 'object' || Array.isArray(tab))) {
    throw new Error('Invalid editor buffer state.')
  }

  if (state.version !== undefined && state.version !== BUFFER_STORE_VERSION) {
    throw new Error(`Unsupported editor buffer state version: ${String(state.version)}`)
  }

  return {
    ...state,
    version: BUFFER_STORE_VERSION,
    tabs: state.tabs as BufferStoreTab[]
  }
}

const getTabId = (tab: BufferStoreTab): string | null =>
  typeof tab.id === 'string' && tab.id ? tab.id : null

const getCurrentFileId = (state: BufferStoreState): string | null => {
  if (typeof state.currentFileId === 'string' && state.currentFileId) {
    return state.currentFileId
  }

  const currentFile = state.currentFile
  if (currentFile && typeof currentFile === 'object') {
    const id = (currentFile as { id?: unknown }).id
    return typeof id === 'string' && id ? id : null
  }

  return null
}

const sameRestoredPath = (
  pathA: string,
  pathB: string,
  platform: NodeJS.Platform,
  isSamePath?: (a: string, b: string) => boolean
): boolean => {
  if (isSamePath) return isSamePath(pathA, pathB)
  return areSamePhysicalPathsSync(pathA, pathB, { platform })
}

const shouldReplaceDuplicate = (existing: BufferStoreTab, candidate: BufferStoreTab): boolean => {
  // Never discard an unsaved edit in favor of a clean copy from another
  // stale window. If both copies have the same save status, keep the first
  // one to make the merge deterministic.
  return existing.isSaved !== false && candidate.isSaved === false
}

interface RestoredPathGroup {
  pathname: string
  originalIndex?: number
  lastOrdinal: number
  dirtyCopies: Map<string, BufferStoreTab>
  copiesByOrdinal: Map<number, BufferStoreTab>
}

/**
 * Merge the states left by multiple editor windows into the state expected by
 * one restored editor window. Only the first dirty draft owns its disk path.
 * Distinct conflicting drafts keep their contents as independent buffers.
 */
export const mergeBufferStoreContents = (
  states: readonly BufferStoreState[],
  options: {
    platform?: NodeJS.Platform
    isSamePath?: (pathA: string, pathB: string) => boolean
  } = {}
): BufferStoreState => {
  const platform = options.platform ?? process.platform
  const isSamePath = options.isSamePath
  if (states.length === 0) {
    return createEmptyBufferStoreState()
  }

  // Renderer tab counters are local to their window. Allocate distinct ids
  // before merging so a second window cannot replace an unrelated draft.
  const reservedIds = new Set(states.flatMap(({ tabs }) => tabs.map(getTabId)))
  const usedIds = new Set<string>()
  let nextId = 0
  const windows = states.map((state) => {
    const ids = new Map<string, string>()
    const tabs = state.tabs.map((tab) => {
      const incomingId = getTabId(tab)
      if (!incomingId) return tab
      let id = incomingId
      if (usedIds.has(id)) {
        do {
          id = `restored-tab-${++nextId}`
        } while (reservedIds.has(id))
      }
      usedIds.add(id)
      if (!ids.has(incomingId)) ids.set(incomingId, id)
      return id === incomingId ? tab : { ...tab, id }
    })
    return { state, ids, tabs }
  })

  const pathGroupsByKey = new Map<string, RestoredPathGroup[]>()
  const allPathGroups: RestoredPathGroup[] = []
  const groupForPath = (pathname: string): RestoredPathGroup => {
    if (isSamePath) {
      const existing = allPathGroups.find((group) =>
        sameRestoredPath(group.pathname, pathname, platform, isSamePath)
      )
      if (existing) return existing
      const created: RestoredPathGroup = {
        pathname,
        lastOrdinal: 0,
        dirtyCopies: new Map(),
        copiesByOrdinal: new Map()
      }
      allPathGroups.push(created)
      return created
    }

    const key = canonicalPathKey(pathname, platform) ?? pathname
    let bucket = pathGroupsByKey.get(key)
    if (!bucket) {
      bucket = []
      pathGroupsByKey.set(key, bucket)
    }
    const existing = bucket.find((group) =>
      sameRestoredPath(group.pathname, pathname, platform)
    )
    if (existing) return existing
    const created: RestoredPathGroup = {
      pathname,
      lastOrdinal: 0,
      dirtyCopies: new Map(),
      copiesByOrdinal: new Map()
    }
    bucket.push(created)
    allPathGroups.push(created)
    return created
  }

  // A consolidated snapshot may be read alongside a stale window snapshot.
  // Reserve its copy numbers and reuse its tabs for repeated dirty content.
  const sourceTabs = windows.flatMap(({ tabs }) => tabs)
  const recoveredTabs = sourceTabs.flatMap((tab) => {
    if (tab.pathname || tab.isSaved !== false || tab.isEncrypted === true) return []
    const copy = getRecoveredCopy(tab.recoveredCopy)
    if (!copy) return []
    const group = groupForPath(copy.pathname)
    group.lastOrdinal = Math.max(group.lastOrdinal, copy.ordinal)
    return [{ tab, copy, group }]
  })

  const aliases = new Map<string, string>()
  const alias = (from: BufferStoreTab, to: BufferStoreTab): void => {
    const fromId = getTabId(from)
    const toId = getTabId(to)
    if (fromId && toId) aliases.set(fromId, toId)
  }

  const alreadyIsolated = new Map<BufferStoreTab, BufferStoreTab | null>()
  for (const { tab, copy, group } of recoveredTabs) {
    const previous = group.copiesByOrdinal.get(copy.ordinal)
    if (previous && typeof tab.markdown === 'string' && previous.markdown === tab.markdown) {
      alias(tab, previous)
      alreadyIsolated.set(tab, null)
      continue
    }

    const ordinal = previous ? ++group.lastOrdinal : copy.ordinal
    const isolated = previous ? { ...tab, recoveredCopy: { ...copy, ordinal } } : tab
    alreadyIsolated.set(tab, isolated)
    group.copiesByOrdinal.set(ordinal, isolated)
    if (typeof tab.markdown === 'string') group.dirtyCopies.set(tab.markdown, isolated)
  }

  const tabs: BufferStoreTab[] = []
  for (const tab of sourceTabs) {
    if (!tab.pathname) {
      const isolated = alreadyIsolated.get(tab)
      if (isolated !== null) tabs.push(isolated ?? tab)
      continue
    }

    const group = groupForPath(tab.pathname)
    const originalIndex = group.originalIndex
    const dirty = tab.isSaved === false && tab.isEncrypted !== true
    if (originalIndex === undefined) {
      group.originalIndex = tabs.length
      tabs.push(tab)
    } else {
      const original = tabs[originalIndex]
      if (!dirty) {
        alias(tab, original)
      } else if (shouldReplaceDuplicate(original, tab)) {
        tabs[originalIndex] = tab
        alias(original, tab)
      } else {
        const markdown = typeof tab.markdown === 'string' ? tab.markdown : undefined
        const duplicate = markdown === undefined
          ? undefined
          : markdown === original.markdown
            ? original
            : group.dirtyCopies.get(markdown)
        if (duplicate) {
          alias(tab, duplicate)
        } else {
          const copy = {
            ...tab,
            pathname: '',
            recoveredCopy: {
              pathname: tab.pathname,
              ordinal: ++group.lastOrdinal,
              ...(typeof tab.protectedAt === 'number' && tab.protectedAt > 0
                ? { protectedAt: tab.protectedAt }
                : {})
            }
          }
          tabs.push(copy)
          if (markdown !== undefined) group.dirtyCopies.set(markdown, copy)
        }
      }
    }
  }

  const resolveId = (id: string, ids: Map<string, string>): string => {
    let resolved = ids.get(id) ?? id
    const visited = new Set<string>()
    while (!visited.has(resolved) && aliases.has(resolved)) {
      visited.add(resolved)
      resolved = aliases.get(resolved)!
    }
    return resolved
  }
  const finalIds = new Set(tabs.map(getTabId))
  const mergedCurrentFileId = windows
    .flatMap(({ state, ids }) => {
      const id = getCurrentFileId(state)
      return id ? [resolveId(id, ids)] : []
    })
    .find((id) => finalIds.has(id)) ?? null

  const restoreWarnings: unknown[] = []
  const warningKeys = new Set<string>()
  for (const { state, ids } of windows) {
    if (!Array.isArray(state.restoreWarnings)) continue

    for (const rawWarning of state.restoreWarnings) {
      if (!rawWarning || typeof rawWarning !== 'object') continue

      const warning = { ...(rawWarning as Record<string, unknown>) }
      if (typeof warning.tabId === 'string' && warning.tabId) {
        warning.tabId = resolveId(warning.tabId, ids)
      }

      const key = [
        warning.tabId ?? '',
        warning.pathname ?? '',
        warning.msg ?? '',
        warning.style ?? '',
        warning.exclusiveType ?? ''
      ].join('\u0000')
      if (warningKeys.has(key)) continue
      warningKeys.add(key)
      restoreWarnings.push(warning)
    }
  }

  const retainedRecoveryTabs: BufferStoreTab[] = []
  const retainedIds = new Set<string>()
  let hasRetainedRecoveryTabs = false
  for (const state of states) {
    if (!Array.isArray(state.retainedRecoveryTabs)) continue
    hasRetainedRecoveryTabs = true

    for (const rawRetained of state.retainedRecoveryTabs) {
      if (!rawRetained || typeof rawRetained !== 'object' || Array.isArray(rawRetained)) continue
      const retained = rawRetained as BufferStoreTab
      const retainedId = getTabId(retained)
      if (retainedId) {
        if (retainedIds.has(retainedId)) continue
        retainedIds.add(retainedId)
      }
      retainedRecoveryTabs.push(retained)
    }
  }

  const merged: BufferStoreState = {
    ...states[0],
    version: BUFFER_STORE_VERSION,
    tabs,
    currentFileId: mergedCurrentFileId,
    restoreWarnings,
    ...(hasRetainedRecoveryTabs ? { retainedRecoveryTabs } : {})
  }

  // Keep the first window's project/layout as the deterministic primary
  // state, but do not lose a non-empty value when that first state predates
  // those fields.
  for (const key of ['project', 'layout']) {
    if (merged[key] != null) continue
    const fallback = states.find((state) => state[key] != null)?.[key]
    if (fallback != null) merged[key] = fallback
  }

  if ('currentFile' in merged) {
    merged.currentFile = mergedCurrentFileId ? { id: mergedCurrentFileId } : null
  }

  return merged
}
