import type { ViewStateRecord } from '@shared/types/viewState'
import { sharedNavigationHistory, type NavigationLocation } from './navigationHistory'

export const VIEW_STATE_PERSIST_DEBOUNCE_MS = 850

export interface ViewStateTabLike {
  id: string
  pathname?: string | null
  markdown?: string
  scrollTop?: number
  viewportAnchorSlug?: string | null
  cursor?: unknown
}

let navigatingHistory = false

export const MAX_VIEW_STATE_CACHE_ENTRIES = 64

interface LastPersistedSignature {
  scrollTop: number
  line: number
  column: number
  anchorHeadingSlug?: string
  markdownLength: number
  fingerprint: number
}

const lastPersistedByPathname = new Map<string, LastPersistedSignature>()

function computeFnv1aFingerprint(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function clearLastPersistedViewStateCache(): void {
  lastPersistedByPathname.clear()
}

export function evictLastPersistedViewState(pathname: string | null | undefined): void {
  if (pathname) {
    lastPersistedByPathname.delete(pathname)
  }
}

export function getLastPersistedViewStateCacheSize(): number {
  return lastPersistedByPathname.size
}

export function getLastPersistedViewStateKeys(): string[] {
  return [...lastPersistedByPathname.keys()]
}

export function isNavigatingHistory(): boolean {
  return navigatingHistory
}

export async function computeContentSha256(content: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const bytes = new TextEncoder().encode(content)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }
  return ''
}

export function extractLineColumnFromTab(tab: ViewStateTabLike): { line: number; column: number } {
  const cursor = tab.cursor as
    | { anchor?: { line?: number; ch?: number }; line?: number; ch?: number }
    | undefined
  const rawLine = cursor?.anchor?.line ?? cursor?.line ?? 1
  const rawCh = cursor?.anchor?.ch ?? cursor?.ch ?? 0
  return {
    line: typeof rawLine === 'number' && Number.isFinite(rawLine) && rawLine >= 1 ? Math.trunc(rawLine) : 1,
    column: typeof rawCh === 'number' && Number.isFinite(rawCh) && rawCh >= 0 ? Math.trunc(rawCh) + 1 : 1
  }
}

export async function persistViewStateForTab(
  tab: ViewStateTabLike | null | undefined,
  scrollTopOverride?: number,
  anchorHeadingSlug?: string | null
): Promise<ViewStateRecord | null> {
  if (!tab?.pathname || typeof window === 'undefined' || !window.viewState) {
    return null
  }
  const markdown = typeof tab.markdown === 'string' ? tab.markdown : ''
  const { line, column } = extractLineColumnFromTab(tab)
  const scrollTop =
    typeof scrollTopOverride === 'number' && Number.isFinite(scrollTopOverride)
      ? Math.max(0, scrollTopOverride)
      : Math.max(0, tab.scrollTop ?? 0)
  const slug = anchorHeadingSlug ?? tab.viewportAnchorSlug ?? undefined

  const markdownLength = markdown.length
  const fingerprint = computeFnv1aFingerprint(markdown)

  const prev = lastPersistedByPathname.get(tab.pathname)
  if (
    prev &&
    prev.scrollTop === scrollTop &&
    prev.line === line &&
    prev.column === column &&
    prev.anchorHeadingSlug === slug &&
    prev.markdownLength === markdownLength &&
    prev.fingerprint === fingerprint
  ) {
    // Refresh LRU order on hit
    lastPersistedByPathname.delete(tab.pathname)
    lastPersistedByPathname.set(tab.pathname, prev)
    return null
  }

  const contentSha256 = await computeContentSha256(markdown)
  lastPersistedByPathname.delete(tab.pathname)
  lastPersistedByPathname.set(tab.pathname, {
    scrollTop,
    line,
    column,
    anchorHeadingSlug: slug,
    markdownLength,
    fingerprint
  })
  while (lastPersistedByPathname.size > MAX_VIEW_STATE_CACHE_ENTRIES) {
    const oldestKey = lastPersistedByPathname.keys().next().value
    if (oldestKey === undefined) break
    lastPersistedByPathname.delete(oldestKey)
  }

  return window.viewState.saveViewState(tab.pathname, {
    scrollTop,
    ...(slug ? { anchorHeadingSlug: slug } : {}),
    line,
    column,
    contentSha256
  })
}

export async function loadRestorableViewState(
  tab: ViewStateTabLike | null | undefined,
  maxScrollTop?: number
): Promise<ViewStateRecord | null> {
  if (!tab?.pathname || typeof window === 'undefined' || !window.viewState) {
    return null
  }
  const markdown = typeof tab.markdown === 'string' ? tab.markdown : ''
  const currentContentSha256 = await computeContentSha256(markdown)
  const maxLine = markdown.length === 0 ? 1 : markdown.split('\n').length

  return window.viewState.getViewState(tab.pathname, {
    currentContentSha256,
    maxLine,
    ...(typeof maxScrollTop === 'number' ? { maxScrollTop } : {})
  })
}

export function pushNavigationLocation(loc: NavigationLocation): void {
  if (navigatingHistory) return
  sharedNavigationHistory.push(loc)
}

export async function navigateHistoryDirection(
  direction: 'back' | 'forward',
  deps: {
    activeTabId?: string | null
    findOpenTab: (loc: NavigationLocation) => ViewStateTabLike | undefined
    switchToTab: (tab: ViewStateTabLike) => void
    applyLocation: (loc: NavigationLocation) => void
    scheduleCrossTabLocation?: (tabId: string, loc: NavigationLocation) => void
    openFileOnDisk: (pathname: string) => void
    pathExists: (pathname: string) => Promise<boolean>
  }
): Promise<NavigationLocation | null> {
  navigatingHistory = true
  try {
    while (true) {
      const target =
        direction === 'back' ? sharedNavigationHistory.back() : sharedNavigationHistory.forward()
      if (!target) return null

      const openTab = deps.findOpenTab(target)
      if (openTab) {
        const isCrossTab = deps.activeTabId !== undefined && deps.activeTabId !== openTab.id
        if (isCrossTab && deps.scheduleCrossTabLocation) {
          deps.scheduleCrossTabLocation(openTab.id, target)
          deps.switchToTab(openTab)
        } else {
          deps.switchToTab(openTab)
          deps.applyLocation(target)
        }
        return target
      }

      if (target.pathname && (await deps.pathExists(target.pathname))) {
        deps.openFileOnDisk(target.pathname)
        return target
      }
      // Target tab was closed and its file no longer exists on disk: skip to next valid entry.
    }
  } finally {
    navigatingHistory = false
  }
}
