/**
 * File lifecycle events can arrive after a newer tab became active. Applying
 * one of those events would replace the live editor with the old document.
 */
export const isStaleEditorEvent = (
  eventId: string | undefined,
  currentTabId: string | null | undefined
): boolean => Boolean(eventId && currentTabId && eventId !== currentTabId)

export interface KeyedDocumentCollection {
  keys(): IterableIterator<string>
  delete(key: string): boolean
  clear(): void
}

/**
 * Drop closed-tab entries (or clear all on unmount when `liveIds` is null/empty)
 * from per-document bookkeeping Maps and Sets so repeated tab open/close cycles
 * never retain stale heading-collapse or history state.
 */
export interface PreSourceModeHeadingCollapse<T> {
  tabId: string
  state: T[]
}

export const capturePreSourceModeHeadingCollapse = <T>(
  tabId: string | null | undefined,
  state: T[] | null | undefined
): PreSourceModeHeadingCollapse<T> | null => {
  if (!tabId || !state) return null
  return { tabId, state }
}

export const consumePreSourceModeHeadingCollapse = <T>(
  entry: PreSourceModeHeadingCollapse<T> | null,
  tabId: string | null | undefined
): T[] | null => {
  if (!entry || !tabId || entry.tabId !== tabId) return null
  return entry.state
}

export const pruneKeyedDocumentCollections = (
  collections: ReadonlyArray<KeyedDocumentCollection>,
  liveIds: ReadonlySet<string> | null
): void => {
  for (const collection of collections) {
    if (!liveIds || liveIds.size === 0) {
      collection.clear()
      continue
    }
    for (const id of collection.keys()) {
      if (!liveIds.has(id)) collection.delete(id)
    }
  }
}
