export const MAX_NAVIGATION_HISTORY = 100
const SCROLL_DEDUP_THRESHOLD_PX = 12

export interface NavigationLocation {
  pathname: string | null
  tabId: string
  line: number
  column: number
  scrollTop: number
  mode?: 'scroll' | 'line'
  anchorHeadingSlug?: string
}

export interface NavigationHistoryState {
  entries: NavigationLocation[]
  index: number
}

const normalizeLocation = (loc: NavigationLocation): NavigationLocation => ({
  pathname: loc.pathname ?? null,
  tabId: loc.tabId,
  line: Math.max(1, Math.trunc(loc.line)),
  column: Math.max(1, Math.trunc(loc.column)),
  scrollTop: Math.max(0, Number.isFinite(loc.scrollTop) ? loc.scrollTop : 0),
  ...(loc.mode ? { mode: loc.mode } : {}),
  ...(loc.anchorHeadingSlug ? { anchorHeadingSlug: loc.anchorHeadingSlug } : {})
})

const isSameLocation = (a: NavigationLocation, b: NavigationLocation): boolean =>
  a.pathname === b.pathname &&
  a.tabId === b.tabId &&
  a.line === b.line &&
  a.column === b.column &&
  a.mode === b.mode &&
  Math.abs(a.scrollTop - b.scrollTop) < SCROLL_DEDUP_THRESHOLD_PX

export function createNavigationHistoryStack(maxSize: number = MAX_NAVIGATION_HISTORY) {
  const cap = Math.max(1, Math.trunc(maxSize))
  let entries: NavigationLocation[] = []
  let index = -1

  return {
    push(location: NavigationLocation): void {
      const normalized = normalizeLocation(location)
      const current = index >= 0 && index < entries.length ? entries[index] : undefined
      if (current && isSameLocation(current, normalized)) {
        return
      }

      if (index < entries.length - 1) {
        entries = entries.slice(0, index + 1)
      }

      entries.push(normalized)
      if (entries.length > cap) {
        const overflow = entries.length - cap
        entries = entries.slice(overflow)
      }
      index = entries.length - 1
    },

    canGoBack(): boolean {
      return index > 0
    },

    canGoForward(): boolean {
      return index >= 0 && index < entries.length - 1
    },

    back(): NavigationLocation | null {
      if (index <= 0) return null
      index -= 1
      return { ...entries[index] }
    },

    forward(): NavigationLocation | null {
      if (index < 0 || index >= entries.length - 1) return null
      index += 1
      return { ...entries[index] }
    },

    current(): NavigationLocation | null {
      if (index < 0 || index >= entries.length) return null
      return { ...entries[index] }
    },

    getState(): NavigationHistoryState {
      return {
        entries: entries.map((e) => ({ ...e })),
        index
      }
    },

    clear(): void {
      entries = []
      index = -1
    }
  }
}

export type NavigationHistoryStack = ReturnType<typeof createNavigationHistoryStack>

export const sharedNavigationHistory = createNavigationHistoryStack()
