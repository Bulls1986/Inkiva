import type { IFileHistoryLike } from '../components/editorWithTabs/syntheticHistory'
import type { ListItem } from '../util/listToTree'
import type { EditorHostPort, EditorTocItem } from './EditorHostPort'

export interface StoreTocItem extends ListItem {
  readonly content: string
  readonly lvl: number
  readonly slug: string
  readonly githubSlug: string
  readonly blockIndex: number
}

export interface WordCountSummary {
  readonly word: number
  readonly paragraph: number
  readonly character: number
  readonly all: number
}

export const DEFAULT_CONTENT_CHANGE_DEBOUNCE_MS = 200

export interface InkivayaContentChangeEvent {
  readonly id: string
  readonly markdown: string
  readonly wordCount: WordCountSummary
  readonly history?: IFileHistoryLike
  readonly toc?: StoreTocItem[]
  readonly preserveTrailingNewlines: true
}

export interface BindInkivayaHostOptions {
  readonly host: EditorHostPort
  readonly getCurrentFileId: () => string | null | undefined
  readonly onContentChange: (payload: InkivayaContentChangeEvent) => void
  readonly onUpdateToc: (toc: StoreTocItem[], force: boolean) => void
  readonly computeWordCount: (markdown: string) => WordCountSummary
  readonly buildHistory?: (id: string, markdown: string) => IFileHistoryLike
  readonly debounceMs?: number
}

export interface InkivayaHostSyncHandle {
  readonly dispose: () => void
  readonly flush: () => void
}

export function toStoreTocItems(items: readonly EditorTocItem[]): StoreTocItem[] {
  return items.map((item) => ({
    content: item.content,
    lvl: item.lvl,
    slug: item.slug,
    githubSlug: item.slug,
    blockIndex: item.blockIndex
  }))
}

/**
 * Wires an Inkivaya `EditorHostPort` to `editorStore` callbacks:
 * - Pushes initial TOC immediately (`force = true`).
 * - Debounces `content-change` snapshot serialization and word counting off the
 *   typing hot path, exposing `flush()` for save / tab-switch / unmount.
 * - On `onOutlineChange` (if exposed), pushes live TOC updates (`force = false`)
 *   and skips redundant `host.getTOC()` calls during debounced content flushes.
 */
export function bindInkivayaHostToStore(options: BindInkivayaHostOptions): InkivayaHostSyncHandle {
  const {
    host,
    getCurrentFileId,
    onContentChange,
    onUpdateToc,
    computeWordCount,
    buildHistory,
    debounceMs = DEFAULT_CONTENT_CHANGE_DEBOUNCE_MS
  } = options

  onUpdateToc(toStoreTocItems(host.getTOC()), true)

  const disposers: Array<() => void> = []
  const maybeObservable = host as EditorHostPort & {
    onOutlineChange?: (listener: (entries: readonly EditorTocItem[]) => void) => () => void
  }
  const hasOutlineStream = typeof maybeObservable.onOutlineChange === 'function'

  let disposed = false
  let pendingId: string | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  const clearFlushTimer = (): void => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
  }

  const flush = (): void => {
    clearFlushTimer()
    if (disposed || !pendingId) return
    const id = pendingId
    pendingId = null
    const snapshot = host.captureSnapshot()
    let markdown: string
    try {
      markdown = snapshot.toMarkdownString()
    } finally {
      snapshot.release()
    }
    const wordCount = computeWordCount(markdown)
    const history = buildHistory ? buildHistory(id, markdown) : undefined
    const payload: InkivayaContentChangeEvent = {
      id,
      markdown,
      wordCount,
      ...(history ? { history } : {}),
      ...(hasOutlineStream ? {} : { toc: toStoreTocItems(host.getTOC()) }),
      preserveTrailingNewlines: true
    }
    onContentChange(payload)
  }

  const scheduleFlush = (): void => {
    clearFlushTimer()
    flushTimer = setTimeout(() => {
      flushTimer = null
      flush()
    }, debounceMs)
  }

  disposers.push(
    host.on('content-change', () => {
      if (disposed) return
      const id = getCurrentFileId()
      if (!id) return
      pendingId = id
      scheduleFlush()
    })
  )

  if (typeof maybeObservable.onOutlineChange === 'function') {
    disposers.push(
      maybeObservable.onOutlineChange((entries) => {
        if (disposed) return
        onUpdateToc(toStoreTocItems(entries), false)
      })
    )
  }

  return {
    flush,
    dispose: () => {
      disposed = true
      pendingId = null
      clearFlushTimer()
      for (const dispose of disposers.splice(0)) {
        dispose()
      }
    }
  }
}
