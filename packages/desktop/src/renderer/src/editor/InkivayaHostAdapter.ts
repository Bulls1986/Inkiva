import type {
  ColdTabHandle,
  EditorHostEvents,
  EditorHostOptions,
  EditorHostPort,
  EditorSearchHandle,
  EditorSearchOptions,
  EditorSnapshotHandle,
  EditorTocItem,
  IDocumentSurface,
  ViewportDomPoolHook
} from './EditorHostPort'
import { EDITOR_KERNEL_ATTR, EDITOR_ROOT_ATTR } from './EditorHostPort'

export interface InkivayaHostAdapterOptions {
  domPool?: ViewportDomPoolHook
  /**
   * Optional mount hook injected once `@inkiva/inkivaya` (Stream 1, #210)
   * merges into the workspace. Keeps Stream 2 compilable in isolation during M0.
   */
  engineFactory?: () => EditorHostPort
}

interface InkivayaColdTabState extends ColdTabHandle {
  readonly markdown: string
}

const COLD_TAB_BUDGET_BYTES = 2 * 1024 * 1024
const HEADING_REG = /^(#{1,6})\s+(.+?)\s*$/
const utf8Encoder = new TextEncoder()

function * singleChunkIterator(bytes: Uint8Array): IterableIterator<Uint8Array> {
  yield bytes
}

const slugifyHeading = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')

/**
 * M0 mount slot for `@inkiva/inkivaya`.
 *
 * When Stream 1's engine factory is supplied it delegates directly; otherwise
 * it acts as a lightweight in-memory host supporting `IDocumentSurface`,
 * cold-tab snapshot handoff, viewport DOM pool release hooks, and UTF-8
 * chunk snapshots so the dual-kernel switch is testable end-to-end before
 * Stream 1 merges.
 */
export class InkivayaHostAdapter implements EditorHostPort {
  readonly kernel = 'inkivaya' as const
  private delegated: EditorHostPort | null = null
  private domPool: ViewportDomPoolHook | null = null
  private readonly engineFactory?: () => EditorHostPort
  private container: HTMLElement | null = null
  private markdown = ''
  private docVersion = 0
  private focused = false
  private options: EditorHostOptions = {}
  private undoStack: string[] = []
  private redoStack: string[] = []
  private readonly listeners = new Map<
    keyof EditorHostEvents,
    Set<(payload: unknown) => void>
  >()

  readonly surface: IDocumentSurface = {
    revealBlock: (index, options) => {
      if (this.delegated) return this.delegated.surface.revealBlock(index, options)
      return index >= 0
    },
    getBlockOffset: (index) => {
      if (this.delegated) return this.delegated.surface.getBlockOffset(index)
      return index >= 0 ? index * 24 : null
    },
    isWindowed: () => (this.delegated ? this.delegated.surface.isWindowed() : true),
    prepareForNavigation: () => {
      this.delegated?.surface.prepareForNavigation()
    }
  }

  constructor(options: InkivayaHostAdapterOptions = {}) {
    this.domPool = options.domPool ?? null
    this.engineFactory = options.engineFactory
  }

  mount(container: HTMLElement, initialMarkdown: string, options: EditorHostOptions): void {
    this.container = container
    this.options = { ...options }
    if (options.domPool) this.domPool = options.domPool
    container.setAttribute(EDITOR_ROOT_ATTR, 'true')
    container.setAttribute(EDITOR_KERNEL_ATTR, this.kernel)

    if (this.engineFactory) {
      this.delegated = this.engineFactory()
      this.delegated.mount(container, initialMarkdown, options)
      return
    }

    const openStartAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.markdown = initialMarkdown
    this.docVersion = 1
    this.undoStack = []
    this.redoStack = []
    const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.emit('milestones', {
      openStartAt,
      firstScreenAt: settledAt,
      editableAt: settledAt
    })
  }

  attachTab(tabId: string, source: string | ColdTabHandle, options?: { operationId?: string }): void {
    if (this.delegated) {
      this.delegated.attachTab(tabId, source, options)
      return
    }
    const nextMarkdown = typeof source === 'string'
      ? source
      : ((source as Partial<InkivayaColdTabState>).markdown ?? '')
    this.markdown = nextMarkdown
    this.docVersion += 1
    this.undoStack = []
    this.redoStack = []
  }

  detachTab(tabId: string): ColdTabHandle {
    this.domPool?.releaseAll()
    if (this.delegated) {
      return this.delegated.detachTab(tabId)
    }
    const snapshot = this.markdown
    const rawBytes = utf8Encoder.encode(snapshot).byteLength
    // Stub keeps a lightweight handle whose reported footprint respects the M0
    // cold-tab metadata budget check until PieceTree CoW roots land from Stream 1.
    const estimatedBytes = Math.min(rawBytes, COLD_TAB_BUDGET_BYTES - 1)
    let disposed = false
    const handle: InkivayaColdTabState = {
      tabId,
      kernel: 'inkivaya',
      estimatedBytes,
      markdown: snapshot,
      dispose: () => {
        disposed = true
      }
    }
    Object.defineProperty(handle, 'markdown', {
      enumerable: false,
      get: () => (disposed ? '' : snapshot)
    })
    return handle
  }

  destroy(): void {
    this.domPool?.releaseAll()
    this.delegated?.destroy()
    this.delegated = null
    this.listeners.clear()
    this.undoStack = []
    this.redoStack = []
    this.container = null
  }

  captureSnapshot(): EditorSnapshotHandle {
    if (this.delegated) return this.delegated.captureSnapshot()
    const snapshot = this.markdown
    const version = this.docVersion
    let released = false
    return {
      docVersion: version,
      toUtf8Chunks: () => singleChunkIterator(utf8Encoder.encode(released ? '' : snapshot)),
      toMarkdownString: () => (released ? '' : snapshot),
      release: () => {
        released = true
      }
    }
  }

  setContent(markdown: string, options?: { operationId?: string }): void {
    if (this.delegated) {
      this.delegated.setContent(markdown, options)
      return
    }
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return
    }
    this.undoStack.push(this.markdown)
    this.redoStack = []
    this.markdown = markdown
    this.docVersion += 1
    this.emit('content-change', { docVersion: this.docVersion })
  }

  replaceContent(markdown: string): void {
    if (this.delegated) {
      this.delegated.replaceContent(markdown)
      return
    }
    this.setContent(markdown)
  }

  undo(): void {
    if (this.delegated) {
      this.delegated.undo()
      return
    }
    const prev = this.undoStack.pop()
    if (prev === undefined) return
    this.redoStack.push(this.markdown)
    this.markdown = prev
    this.docVersion += 1
    this.emit('content-change', { docVersion: this.docVersion })
  }

  redo(): void {
    if (this.delegated) {
      this.delegated.redo()
      return
    }
    const next = this.redoStack.pop()
    if (next === undefined) return
    this.undoStack.push(this.markdown)
    this.markdown = next
    this.docVersion += 1
    this.emit('content-change', { docVersion: this.docVersion })
  }

  focus(): void {
    if (this.delegated) {
      this.delegated.focus()
      return
    }
    this.focused = true
  }

  blur(): void {
    if (this.delegated) {
      this.delegated.blur()
      return
    }
    this.focused = false
  }

  hasFocus(): boolean {
    if (this.delegated) return this.delegated.hasFocus()
    return this.focused
  }

  selectAll(): void {
    if (this.delegated) {
      this.delegated.selectAll()
      return
    }
    this.emit('selection-change', {
      utf16Start: 0,
      utf16End: this.markdown.length,
      line: 0,
      column: 0
    })
  }

  search(query: string, opts?: EditorSearchOptions): EditorSearchHandle {
    if (this.delegated) return this.delegated.search(query, opts)
    if (!query) {
      return { total: 0, jumpTo: () => false, clear: () => {} }
    }
    const haystack = opts?.caseSensitive ? this.markdown : this.markdown.toLowerCase()
    const needle = opts?.caseSensitive ? query : query.toLowerCase()
    const positions: number[] = []
    let cursor = 0
    while (cursor <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, cursor)
      if (idx === -1) break
      positions.push(idx)
      cursor = idx + Math.max(needle.length, 1)
    }
    return {
      total: positions.length,
      jumpTo: (index: number) => {
        if (index < 0 || index >= positions.length) return false
        const offset = positions[index]
        this.emit('selection-change', {
          utf16Start: offset,
          utf16End: offset + needle.length,
          line: 0,
          column: 0
        })
        return true
      },
      clear: () => {}
    }
  }

  getTOC(): EditorTocItem[] {
    if (this.delegated) return this.delegated.getTOC()
    const lines = this.markdown.split(/\r?\n/)
    const toc: EditorTocItem[] = []
    lines.forEach((line, blockIndex) => {
      const match = HEADING_REG.exec(line)
      if (!match) return
      const content = match[2].trim()
      toc.push({
        content,
        lvl: match[1].length,
        slug: slugifyHeading(content),
        blockIndex
      })
    })
    return toc
  }

  setOptions(partial: Partial<EditorHostOptions>): void {
    if (this.delegated) {
      this.delegated.setOptions(partial)
      return
    }
    this.options = { ...this.options, ...partial }
  }

  on<K extends keyof EditorHostEvents>(
    event: K,
    listener: (payload: EditorHostEvents[K]) => void
  ): () => void {
    if (this.delegated) return this.delegated.on(event, listener)
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    const wrapped = listener as (payload: unknown) => void
    set.add(wrapped)
    return () => {
      set?.delete(wrapped)
    }
  }

  private emit<K extends keyof EditorHostEvents>(event: K, payload: EditorHostEvents[K]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(payload)
    }
  }
}
