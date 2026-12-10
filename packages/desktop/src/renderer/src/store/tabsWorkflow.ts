export interface TabWorkflowEntry {
  id: string
  pathname?: string
  isSaved?: boolean
}

export type SidebarOpenMode = 'newTab' | 'replaceCurrent'
export type ExternalOpenMode = 'currentWindowTab' | 'newWindow'
export type NewTabPosition = 'rightOfCurrent' | 'end'

export const MAX_CLOSED_TABS = 20

export const getTabIdsToCloseRight = <T extends TabWorkflowEntry>(
  tabs: readonly T[],
  targetId: string
): string[] => {
  const targetIndex = tabs.findIndex((tab) => tab.id === targetId)
  return targetIndex === -1 ? [] : tabs.slice(targetIndex + 1).map((tab) => tab.id)
}

export const shouldRecordClosedTab = (tab: { pathname?: string } | null | undefined): boolean =>
  typeof tab?.pathname === 'string' && tab.pathname.trim().length > 0

export const pushClosedTab = <T>(
  history: readonly T[],
  tab: T,
  limit: number = MAX_CLOSED_TABS
): T[] => [tab, ...history].slice(0, Math.max(0, limit))

export const migrateOpenPolicyPreferences = (
  prefs: Record<string, unknown>
): Record<string, unknown> => {
  const next = { ...prefs }
  if (typeof next.externalOpenMode !== 'string') {
    next.externalOpenMode = next.openFilesInNewWindow === true ? 'newWindow' : 'currentWindowTab'
  }
  if (typeof next.sidebarOpenMode !== 'string') {
    next.sidebarOpenMode = 'newTab'
  }
  if (typeof next.newTabPosition !== 'string') {
    next.newTabPosition = 'end'
  }
  return next
}

export const resolveSidebarOpenAction = <T extends TabWorkflowEntry>(input: {
  mode: SidebarOpenMode
  currentFile: T | null
  targetPathname: string
  existingTabs: readonly T[]
  isSamePath?: (a: string, b: string) => boolean
}): { action: 'focusExisting'; tabId: string } | { action: 'replaceCurrent'; tabId: string } | { action: 'openNewTab' } => {
  const samePath = input.isSamePath ?? ((a: string, b: string) => a === b)
  const existing = input.existingTabs.find(
    (tab) => typeof tab.pathname === 'string' && tab.pathname.length > 0 && samePath(tab.pathname, input.targetPathname)
  )
  if (existing) {
    return { action: 'focusExisting', tabId: existing.id }
  }
  if (input.mode === 'replaceCurrent' && input.currentFile && input.currentFile.isSaved === true) {
    return { action: 'replaceCurrent', tabId: input.currentFile.id }
  }
  // Dirty current tabs or default 'newTab' mode must open a new tab to avoid losing unsaved edits.
  return { action: 'openNewTab' }
}

export const insertTabByPosition = <T extends TabWorkflowEntry>(
  tabs: readonly T[],
  newTab: T,
  currentTabId: string | null,
  position: NewTabPosition = 'end'
): T[] => {
  if (position === 'rightOfCurrent' && currentTabId) {
    const currentIndex = tabs.findIndex((tab) => tab.id === currentTabId)
    if (currentIndex !== -1) {
      return [...tabs.slice(0, currentIndex + 1), newTab, ...tabs.slice(currentIndex + 1)]
    }
  }
  return [...tabs, newTab]
}
