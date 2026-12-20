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

export interface InkivayaContentChangeEvent {
  readonly id: string
  readonly markdown: string
  readonly wordCount: WordCountSummary
  readonly toc: StoreTocItem[]
  readonly preserveTrailingNewlines: true
}

export interface BindInkivayaHostOptions {
  readonly host: EditorHostPort
  readonly getCurrentFileId: () => string | null | undefined
  readonly onContentChange: (payload: InkivayaContentChangeEvent) => void
  readonly onUpdateToc: (toc: StoreTocItem[], force: boolean) => void
  readonly computeWordCount: (markdown: string) => WordCountSummary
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
 * - On `content-change`, reads markdown via a released snapshot and forwards
 *   `markdown`, `wordCount`, and `toc` to `LISTEN_FOR_CONTENT_CHANGE`.
 * - On `onOutlineChange` (if exposed), pushes live TOC updates (`force = false`).
 */
export function bindInkivayaHostToStore(options: BindInkivayaHostOptions): () => void {
  const { host, getCurrentFileId, onContentChange, onUpdateToc, computeWordCount } = options

  onUpdateToc(toStoreTocItems(host.getTOC()), true)

  const disposers: Array<() => void> = []

  disposers.push(
    host.on('content-change', () => {
      const id = getCurrentFileId()
      if (!id) return
      const snapshot = host.captureSnapshot()
      let markdown: string
      try {
        markdown = snapshot.toMarkdownString()
      } finally {
        snapshot.release()
      }
      const toc = toStoreTocItems(host.getTOC())
      const wordCount = computeWordCount(markdown)
      onContentChange({
        id,
        markdown,
        wordCount,
        toc,
        preserveTrailingNewlines: true
      })
    })
  )

  const maybeObservable = host as EditorHostPort & {
    onOutlineChange?: (listener: (entries: readonly EditorTocItem[]) => void) => () => void
  }
  if (typeof maybeObservable.onOutlineChange === 'function') {
    disposers.push(
      maybeObservable.onOutlineChange((entries) => {
        onUpdateToc(toStoreTocItems(entries), false)
      })
    )
  }

  return () => {
    for (const dispose of disposers.splice(0)) {
      dispose()
    }
  }
}
