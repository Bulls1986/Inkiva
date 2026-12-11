export const DEFAULT_EXTERNAL_RELOAD_DEBOUNCE_MS = 350

export const normalizeLineEndingsToLf = (text: string): string => text.replace(/\r\n?/g, '\n')

export interface ExternalReloadChangePayload {
  pathname: string
  data?: {
    markdown?: string
  }
}

export interface ExternalReloadScheduleInput<T extends ExternalReloadChangePayload> {
  tabId: string
  pathname: string
  currentMarkdown: string
  change: T
}

interface PendingReloadEntry<T extends ExternalReloadChangePayload> {
  pathname: string
  baselineMarkdown: string
  latestChange: T
  timer: ReturnType<typeof setTimeout>
}

export interface ExternalReloadCoordinatorOptions<T extends ExternalReloadChangePayload> {
  debounceMs?: number
  onSnapshot?: (tabId: string, pathname: string, baselineMarkdown: string) => Promise<void> | void
  onReload: (tabId: string, change: T) => Promise<void> | void
}

/**
 * Coalesces bursts of external file-change events per tab on the trailing edge
 * while locking the pre-change in-memory markdown from the first event in the
 * window so Local History snapshots capture the true pre-overwrite content.
 */
export class ExternalReloadCoordinator<T extends ExternalReloadChangePayload = ExternalReloadChangePayload> {
  private readonly debounceMs: number
  private readonly onSnapshot?: (
    tabId: string,
    pathname: string,
    baselineMarkdown: string
  ) => Promise<void> | void

  private readonly onReload: (tabId: string, change: T) => Promise<void> | void
  private readonly pending = new Map<string, PendingReloadEntry<T>>()
  private readonly unlinkedTabIds = new Set<string>()

  constructor(options: ExternalReloadCoordinatorOptions<T>) {
    this.debounceMs = options.debounceMs ?? DEFAULT_EXTERNAL_RELOAD_DEBOUNCE_MS
    this.onSnapshot = options.onSnapshot
    this.onReload = options.onReload
  }

  scheduleChange(input: ExternalReloadScheduleInput<T>): boolean {
    const { tabId, pathname, currentMarkdown, change } = input
    if (this.unlinkedTabIds.has(tabId)) {
      return false
    }

    const incomingMarkdown = change.data?.markdown
    if (
      typeof incomingMarkdown === 'string' &&
      normalizeLineEndingsToLf(incomingMarkdown) === normalizeLineEndingsToLf(currentMarkdown)
    ) {
      return false
    }

    const existing = this.pending.get(tabId)
    if (existing) {
      clearTimeout(existing.timer)
      existing.latestChange = change
      existing.timer = setTimeout(() => {
        void this.flush(tabId)
      }, this.debounceMs)
      return true
    }

    const entry: PendingReloadEntry<T> = {
      pathname,
      baselineMarkdown: currentMarkdown,
      latestChange: change,
      timer: setTimeout(() => {
        void this.flush(tabId)
      }, this.debounceMs)
    }
    this.pending.set(tabId, entry)
    return true
  }

  markUnlinked(tabId: string): void {
    this.unlinkedTabIds.add(tabId)
    this.cancel(tabId)
  }

  clearUnlinked(tabId: string): void {
    this.unlinkedTabIds.delete(tabId)
  }

  cancel(tabId: string): void {
    const entry = this.pending.get(tabId)
    if (!entry) return
    clearTimeout(entry.timer)
    this.pending.delete(tabId)
  }

  clear(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
    }
    this.pending.clear()
    this.unlinkedTabIds.clear()
  }

  private async flush(tabId: string): Promise<void> {
    const entry = this.pending.get(tabId)
    if (!entry) return
    this.pending.delete(tabId)

    if (this.unlinkedTabIds.has(tabId)) {
      return
    }

    if (this.onSnapshot) {
      await this.onSnapshot(tabId, entry.pathname, entry.baselineMarkdown)
    }
    if (this.unlinkedTabIds.has(tabId)) {
      return
    }
    await this.onReload(tabId, entry.latestChange)
  }
}
