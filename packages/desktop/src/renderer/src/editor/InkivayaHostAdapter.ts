import type {
  ActiveOutlineHeading,
  ColdTabHandle as InkivayaColdTabHandle,
  InkivayaEditor
} from '@inkiva/inkivaya'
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
import { EDITOR_COMPOSING_ATTR, EDITOR_KERNEL_ATTR, EDITOR_ROOT_ATTR } from './EditorHostPort'
import {
  asDomElementLike,
  createBrowserDomFactory,
  createInkivayaEditorInstance
} from './inkivayaEngineBridge'

export interface InkivayaHostAdapterOptions {
  domPool?: ViewportDomPoolHook
  /**
   * Optional custom `EditorHostPort` factory override for testing.
   * When omitted, `InkivayaHostAdapter` delegates directly to a real
   * `@inkiva/inkivaya` `InkivayaEditor` instance.
   */
  engineFactory?: () => EditorHostPort
}

const DEFAULT_VIEWPORT_HEIGHT = 720

const nowMs = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()

/**
 * Host adapter wiring `EditorHostPort` directly to `@inkiva/inkivaya`.
 *
 * Never retains a full-document `markdown: string` copy in the adapter layer so
 * cold-tab handles come straight from `InkivayaEditor` (`< 2 MB` snapshot).
 */
export class InkivayaHostAdapter implements EditorHostPort {
  readonly kernel = 'inkivaya' as const
  private delegated: EditorHostPort | null = null
  private editor: InkivayaEditor | null = null
  private domPool: ViewportDomPoolHook | null = null
  private readonly engineFactory?: () => EditorHostPort
  private container: HTMLElement | null = null
  private focused = false
  private options: EditorHostOptions = {}
  private resizeObserver: ResizeObserver | null = null
  private scrollHandler: (() => void) | null = null
  private readonly engineDisposers: Array<() => void> = []
  private readonly listeners = new Map<
    keyof EditorHostEvents,
    Set<(payload: unknown) => void>
  >()

  readonly surface: IDocumentSurface = {
    revealBlock: (index, options) => {
      if (this.delegated) return this.delegated.surface.revealBlock(index, options)
      return this.editor?.surface.revealBlock(index, options) ?? false
    },
    getBlockOffset: (index) => {
      if (this.delegated) return this.delegated.surface.getBlockOffset(index)
      return this.editor?.surface.getBlockOffset(index) ?? null
    },
    isWindowed: () => {
      if (this.delegated) return this.delegated.surface.isWindowed()
      return this.editor?.surface.isWindowed() ?? false
    },
    prepareForNavigation: () => {
      if (this.delegated) {
        this.delegated.surface.prepareForNavigation()
        return
      }
      this.editor?.surface.prepareForNavigation()
    }
  }

  constructor(options: InkivayaHostAdapterOptions = {}) {
    this.domPool = options.domPool ?? null
    this.engineFactory = options.engineFactory
  }

  getInkivayaEditor(): InkivayaEditor | null {
    return this.editor
  }

  mount(container: HTMLElement, initialMarkdown: string, options: EditorHostOptions): void {
    this.teardownEngine()
    this.container = container
    this.options = { ...options }
    if (options.domPool) this.domPool = options.domPool

    container.setAttribute(EDITOR_ROOT_ATTR, 'true')
    container.setAttribute(EDITOR_KERNEL_ATTR, this.kernel)
    container.setAttribute(EDITOR_COMPOSING_ATTR, 'false')

    if (this.engineFactory) {
      this.delegated = this.engineFactory()
      this.delegated.mount(container, initialMarkdown, options)
      return
    }

    const openStartAt = nowMs()
    const editor = createInkivayaEditorInstance()
    this.editor = editor

    const doc = container.ownerDocument ?? document
    const viewportHeight = container.clientHeight || DEFAULT_VIEWPORT_HEIGHT
    const imeMode =
      options.imeMode === 'edit-context' || options.imeMode === 'plaintext-only'
        ? options.imeMode
        : undefined

    this.engineDisposers.push(
      editor.onContentChange((payload) => {
        this.emit('content-change', payload)
      }),
      editor.onSelectionChange((payload) => {
        this.emit('selection-change', payload)
      })
    )

    editor.mount(asDomElementLike(container), initialMarkdown, {
      factory: createBrowserDomFactory(doc),
      viewportHeight,
      imeMode
    })

    const settledAt = nowMs()
    this.attachViewportObservers(container, editor)

    const operationId =
      typeof options.operationId === 'string' ? options.operationId : undefined
    this.emit('milestones', {
      openStartAt,
      firstScreenAt: settledAt,
      editableAt: settledAt,
      ...(operationId ? { operationId } : {})
    })
  }

  attachTab(tabId: string, source: string | ColdTabHandle, options?: { operationId?: string }): void {
    if (this.delegated) {
      this.delegated.attachTab(tabId, source, options)
      return
    }
    if (!this.editor) return
    const openStartAt = options?.operationId ? nowMs() : 0
    if (typeof source !== 'string' && source.kernel !== 'inkivaya') {
      throw new Error(`Cannot attach ${source.kernel} cold tab handle to inkivaya kernel`)
    }
    this.editor.attachTab(tabId, source as string | InkivayaColdTabHandle)
    if (options?.operationId) {
      const settledAt = nowMs()
      this.emit('milestones', {
        openStartAt,
        firstScreenAt: settledAt,
        editableAt: settledAt,
        operationId: options.operationId
      })
    }
  }

  detachTab(tabId: string): ColdTabHandle {
    this.domPool?.releaseAll()
    if (this.delegated) {
      return this.delegated.detachTab(tabId)
    }
    if (!this.editor) {
      return {
        tabId,
        kernel: 'inkivaya',
        estimatedBytes: 0,
        dispose: () => {}
      }
    }
    return this.editor.detachTab(tabId)
  }

  destroy(): void {
    this.domPool?.releaseAll()
    this.teardownEngine()
    this.listeners.clear()
    this.container = null
  }

  captureSnapshot(): EditorSnapshotHandle {
    if (this.delegated) return this.delegated.captureSnapshot()
    if (!this.editor) {
      return {
        docVersion: 0,
        * toUtf8Chunks() {},
        toMarkdownString: () => '',
        release: () => {}
      }
    }
    return this.editor.captureSnapshot()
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
    this.editor?.setContent(markdown)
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
    this.editor?.undo()
  }

  redo(): void {
    if (this.delegated) {
      this.delegated.redo()
      return
    }
    this.editor?.redo()
  }

  focus(): void {
    if (this.delegated) {
      this.delegated.focus()
      return
    }
    this.focused = true
    const container = this.container
    if (!container) return
    container.focus?.()
    this.ensureCollapsedCaret(container)
  }

  private ensureCollapsedCaret(container: HTMLElement): void {
    const doc = container.ownerDocument
    const selection = doc?.getSelection?.()
    if (!doc || !selection) return
    if (
      selection.rangeCount > 0 &&
      selection.isCollapsed &&
      selection.anchorNode &&
      container.contains(selection.anchorNode)
    ) {
      return
    }
    try {
      const range = doc.createRange()
      const target = container.querySelector('[data-block-index]') ?? container
      range.setStart(target, 0)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    } catch {
      // Ignore environments without complete Range selection support
    }
  }

  blur(): void {
    if (this.delegated) {
      this.delegated.blur()
      return
    }
    this.focused = false
    this.container?.blur?.()
  }

  hasFocus(): boolean {
    if (this.delegated) return this.delegated.hasFocus()
    if (this.container) {
      const doc = this.container.ownerDocument
      const active = doc?.activeElement
      if (active && active !== doc.body && active !== doc.documentElement) {
        return this.container === active || this.container.contains(active)
      }
    }
    return this.focused
  }

  selectAll(): void {
    if (this.delegated) {
      this.delegated.selectAll()
      return
    }
    this.editor?.selectAll()
    this.syncDomSelectionToContainer()
    const end = this.editor?.getDocumentUtf16Length() ?? 0
    this.emit('selection-change', {
      utf16Start: 0,
      utf16End: end,
      line: 0,
      column: 0
    })
  }

  private syncDomSelectionToContainer(): void {
    const container = this.container
    const doc = container?.ownerDocument
    const selection = doc?.getSelection?.()
    if (!container || !doc || !selection) return
    try {
      const range = doc.createRange()
      range.selectNodeContents(container)
      selection.removeAllRanges()
      selection.addRange(range)
    } catch {
      // Ignore environments without complete Range selection support
    }
  }

  search(query: string, opts?: EditorSearchOptions): EditorSearchHandle {
    if (this.delegated) return this.delegated.search(query, opts)
    if (!this.editor) {
      return { total: 0, jumpTo: () => false, clear: () => {} }
    }
    return this.editor.search(query, opts)
  }

  getTOC(): EditorTocItem[] {
    if (this.delegated) return this.delegated.getTOC()
    return this.getOutlineSnapshot()
  }

  getOutlineSnapshot(): EditorTocItem[] {
    if (this.delegated) return this.delegated.getTOC()
    return this.editor?.getOutlineSnapshot() ?? []
  }

  getActiveHeadingAtY(scrollTop: number): ActiveOutlineHeading | null {
    return this.editor?.getActiveHeadingAtY(scrollTop) ?? null
  }

  onOutlineChange(listener: (entries: readonly EditorTocItem[]) => void): () => void {
    if (!this.editor) return () => {}
    return this.editor.onOutlineChange(listener)
  }

  isImeBusy(): boolean {
    if (this.delegated?.isImeBusy) return this.delegated.isImeBusy()
    return this.editor?.isImeBusy() ?? false
  }

  getSelectionBlockRange(): readonly [startBlock: number, endBlock: number] | null {
    if (this.delegated?.getSelectionBlockRange) return this.delegated.getSelectionBlockRange()
    return this.editor?.getSelectionBlockRange() ?? null
  }

  getLastUserInputAt(): number {
    if (this.delegated?.getLastUserInputAt) return this.delegated.getLastUserInputAt()
    return this.editor?.getLastUserInputAt() ?? 0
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

  private attachViewportObservers(container: HTMLElement, editor: InkivayaEditor): void {
    const onScroll = (): void => {
      editor.scrollTo(container.scrollTop)
    }
    this.scrollHandler = onScroll
    container.addEventListener('scroll', onScroll, { passive: true })

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0]
        const nextHeight = entry?.contentRect?.height || container.clientHeight
        if (nextHeight > 0) {
          editor.setViewportHeight(nextHeight)
        }
      })
      observer.observe(container)
      this.resizeObserver = observer
    }
  }

  private teardownEngine(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = null
    }
    if (this.scrollHandler && this.container) {
      this.container.removeEventListener('scroll', this.scrollHandler)
    }
    this.scrollHandler = null

    for (const dispose of this.engineDisposers) {
      dispose()
    }
    this.engineDisposers.length = 0

    this.editor?.destroy()
    this.editor = null

    this.delegated?.destroy()
    this.delegated = null
  }
}
