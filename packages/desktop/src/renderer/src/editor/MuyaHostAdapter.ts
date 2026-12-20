import type {
  ColdTabHandle,
  EditorHostEvents,
  EditorHostOptions,
  EditorHostPort,
  EditorSearchHandle,
  EditorSearchOptions,
  EditorSnapshotHandle,
  EditorTocItem,
  IDocumentSurface
} from './EditorHostPort'
import { EDITOR_COMPOSING_ATTR, EDITOR_KERNEL_ATTR, EDITOR_ROOT_ATTR } from './EditorHostPort'

export interface MuyaLikeInstance {
  domNode?: HTMLElement | null
  editor?: {
    scrollPage?: Partial<IDocumentSurface> | null | void
  } | null
  init?: () => void
  destroy?: () => void
  getMarkdown?: () => string
  setContent?: (markdown: string) => void
  replaceContent?: (markdown: string) => void
  undo?: () => void
  redo?: () => void
  focus?: () => void
  blur?: () => void
  hasFocus?: () => boolean
  selectAll?: () => void
  setOptions?: (partial: Record<string, unknown>, isRebuild?: boolean) => void
  setReadOnly?: (readOnly: boolean) => void
  getTOC?: () => Array<Partial<EditorTocItem>>
  search?: (query: string, opts?: Record<string, unknown>) => {
    index?: number
    matches?: Array<{ start: number; end: number; match: string }>
    value?: string
  }
  find?: (action: 'previous' | 'next') => {
    index?: number
    matches?: Array<{ start: number; end: number; match: string }>
    value?: string
  }
  on?: (event: string, listener: (payload: unknown) => void) => void
  off?: (event: string, listener: (payload: unknown) => void) => void
}

export interface MuyaHostAdapterOptions {
  createInstance?: (container: HTMLElement, options: EditorHostOptions & { markdown: string }) => MuyaLikeInstance
}

interface MuyaColdTabState extends ColdTabHandle {
  readonly markdown: string
}

const utf8Encoder = new TextEncoder()

function * singleChunkIterator(text: string): IterableIterator<Uint8Array> {
  yield utf8Encoder.encode(text)
}

/**
 * Adapter wrapping the frozen `@muyajs/core` engine behind `EditorHostPort`.
 * It adds semantic root attributes without altering Muya's internals or
 * virtualization semantics.
 */
export class MuyaHostAdapter implements EditorHostPort {
  readonly kernel = 'muya' as const
  private instance: MuyaLikeInstance | null = null
  private container: HTMLElement | null = null
  private docVersion = 0
  private readonly createInstance?: MuyaHostAdapterOptions['createInstance']
  private readonly disposers = new Set<() => void>()
  private readonly hostListeners = new Map<
    keyof EditorHostEvents,
    Set<(payload: unknown) => void>
  >()

  readonly surface: IDocumentSurface = {
    revealBlock: (index, options) => {
      const page = this.instance?.editor?.scrollPage
      return page ? page.revealBlock?.(index, options) === true : false
    },
    getBlockOffset: (index) => {
      const page = this.instance?.editor?.scrollPage
      return page ? (page.getBlockOffset?.(index) ?? null) : null
    },
    isWindowed: () => {
      const page = this.instance?.editor?.scrollPage
      return page ? page.isWindowed?.() === true : false
    },
    prepareForNavigation: () => {
      const page = this.instance?.editor?.scrollPage
      if (page) page.prepareForNavigation?.()
    }
  }

  constructor(options: MuyaHostAdapterOptions = {}) {
    this.createInstance = options.createInstance
  }

  /**
   * Wrap an already-mounted Muya instance created by `editor.vue` so the
   * default `muya` path preserves its exact initialization milestone timing
   * while exposing `EditorHostPort` semantics.
   */
  static adoptMountedInstance(
    instance: MuyaLikeInstance,
    container: HTMLElement | null
  ): MuyaHostAdapter {
    const adapter = new MuyaHostAdapter()
    const resolvedContainer = instance.domNode ?? container
    adapter.instance = instance
    adapter.container = resolvedContainer
    adapter.stampRootAttributes(resolvedContainer)
    return adapter
  }

  get rawInstance(): MuyaLikeInstance | null {
    return this.instance
  }

  mount(container: HTMLElement, initialMarkdown: string, options: EditorHostOptions): void {
    this.destroy()
    this.container = container
    this.stampRootAttributes(container)
    if (!this.createInstance) {
      throw new Error('MuyaHostAdapter requires a createInstance factory or adoptMountedInstance()')
    }
    const created = this.createInstance(container, { ...options, markdown: initialMarkdown })
    this.instance = created
    created.init?.()
    this.attachBridgeListeners()
  }

  attachTab(_tabId: string, source: string | ColdTabHandle): void {
    const markdown = typeof source === 'string'
      ? source
      : ((source as Partial<MuyaColdTabState>).markdown ?? '')
    this.docVersion += 1
    this.setContent(markdown)
  }

  detachTab(tabId: string): ColdTabHandle {
    const markdown = this.instance?.getMarkdown?.() ?? ''
    const estimatedBytes = utf8Encoder.encode(markdown).byteLength
    let disposed = false
    const handle: MuyaColdTabState = {
      tabId,
      kernel: 'muya',
      estimatedBytes,
      markdown,
      dispose: () => {
        disposed = true
      }
    }
    Object.defineProperty(handle, 'markdown', {
      enumerable: false,
      get: () => (disposed ? '' : markdown)
    })
    return handle
  }

  destroy(): void {
    for (const dispose of [...this.disposers]) dispose()
    this.disposers.clear()
    this.hostListeners.clear()
    if (this.instance) {
      this.instance.destroy?.()
      this.instance = null
    }
    this.container = null
  }

  captureSnapshot(): EditorSnapshotHandle {
    const markdown = this.instance?.getMarkdown?.() ?? ''
    const version = this.docVersion
    let released = false
    return {
      docVersion: version,
      toUtf8Chunks: () => singleChunkIterator(released ? '' : markdown),
      toMarkdownString: () => (released ? '' : markdown),
      release: () => {
        released = true
      }
    }
  }

  setContent(markdown: string): void {
    this.docVersion += 1
    this.instance?.setContent?.(markdown)
  }

  replaceContent(markdown: string): void {
    this.docVersion += 1
    if (typeof this.instance?.replaceContent === 'function') {
      this.instance.replaceContent(markdown)
    } else {
      this.instance?.setContent?.(markdown)
    }
  }

  undo(): void {
    this.instance?.undo?.()
  }

  redo(): void {
    this.instance?.redo?.()
  }

  focus(): void {
    this.instance?.focus?.()
  }

  blur(): void {
    this.instance?.blur?.()
  }

  hasFocus(): boolean {
    return this.instance?.hasFocus?.() === true
  }

  selectAll(): void {
    this.instance?.selectAll?.()
  }

  search(query: string, opts?: EditorSearchOptions): EditorSearchHandle {
    const result = this.instance?.search?.(query, opts ? { ...opts } : undefined)
    const total = result?.matches?.length ?? 0
    let currentIndex = result?.index ?? -1
    return {
      total,
      jumpTo: (index: number) => {
        if (!this.instance?.find || total === 0 || index < 0 || index >= total) return false
        while (currentIndex < index) {
          this.instance.find('next')
          currentIndex += 1
        }
        while (currentIndex > index) {
          this.instance.find('previous')
          currentIndex -= 1
        }
        return true
      },
      clear: () => {
        this.instance?.search?.('')
      }
    }
  }

  getTOC(): EditorTocItem[] {
    const items = this.instance?.getTOC?.() ?? []
    return items.map((item, idx) => ({
      content: item.content ?? '',
      lvl: item.lvl ?? 1,
      slug: item.slug ?? '',
      blockIndex: item.blockIndex ?? idx
    }))
  }

  setOptions(partial: Partial<EditorHostOptions>): void {
    if (!this.instance) return
    if (typeof partial.readOnly === 'boolean' && typeof this.instance.setReadOnly === 'function') {
      this.instance.setReadOnly(partial.readOnly)
    }
    this.instance.setOptions?.({ ...partial })
  }

  on<K extends keyof EditorHostEvents>(
    event: K,
    listener: (payload: EditorHostEvents[K]) => void
  ): () => void {
    let set = this.hostListeners.get(event)
    if (!set) {
      set = new Set()
      this.hostListeners.set(event, set)
    }
    const wrapped = listener as (payload: unknown) => void
    set.add(wrapped)
    return () => {
      set?.delete(wrapped)
    }
  }

  private emit<K extends keyof EditorHostEvents>(event: K, payload: EditorHostEvents[K]): void {
    for (const listener of this.hostListeners.get(event) ?? []) {
      listener(payload)
    }
  }

  private stampRootAttributes(container: HTMLElement | null): void {
    if (!container) return
    container.setAttribute(EDITOR_ROOT_ATTR, 'true')
    container.setAttribute(EDITOR_KERNEL_ATTR, this.kernel)
    container.setAttribute(EDITOR_COMPOSING_ATTR, 'false')
  }

  private attachBridgeListeners(): void {
    const inst = this.instance
    if (!inst?.on) return

    const bind = (muyaEvent: string, handler: (payload: unknown) => void): void => {
      inst.on?.(muyaEvent, handler)
      this.disposers.add(() => inst.off?.(muyaEvent, handler))
    }

    bind('json-change', () => {
      this.docVersion += 1
      this.emit('content-change', { docVersion: this.docVersion })
    })
    bind('selection-change', (payload) => {
      const p = (payload ?? {}) as {
        anchor?: { offset?: number } | null
        focus?: { offset?: number } | null
      }
      this.emit('selection-change', {
        utf16Start: p.anchor?.offset ?? 0,
        utf16End: p.focus?.offset ?? 0,
        line: 0,
        column: 0
      })
    })
    bind('readonly-blocked', () => {
      this.emit('readonly-blocked', undefined)
    })
    bind('preview-image', (payload) => {
      const p = (payload ?? {}) as { data?: string }
      this.emit('preview-image', { data: p.data ?? '' })
    })
    bind('heading-copy-link', (payload) => {
      const p = (payload ?? {}) as { key?: string }
      this.emit('heading-copy-link', { key: p.key ?? '' })
    })
    bind('muya-diagram-zoom', (payload) => {
      const p = (payload ?? {}) as { src?: string; alt?: string }
      this.emit('diagram-zoom', { src: p.src, alt: p.alt })
    })
  }
}

export interface LazyMuyaHostAdapterOptions {
  readonly language?: string
  readonly shouldBlockRemoteImage?: (src: string) => boolean
  readonly onRemoteImageBlocked?: (payload: unknown) => void
}

export interface LazyMuyaHostAdapter extends EditorHostPort {
  invalidateImageCache(): void
}

/**
 * Lazily loads `@muyajs/core` via dynamic `import()` so callers such as
 * `SplitSecondaryEditorPane.vue` stay decoupled from `@muyajs/core`.
 */
export async function createLazyMuyaHostAdapter(
  options: LazyMuyaHostAdapterOptions = {}
): Promise<LazyMuyaHostAdapter> {
  const { Muya, en, zhCN } = await import('@muyajs/core')
  let activeInstance: InstanceType<typeof Muya> | null = null
  const adapter = new MuyaHostAdapter({
    createInstance: (container, mountOpts) => {
      const inst = new Muya(container, {
        markdown: mountOpts.markdown,
        readOnly: Boolean(mountOpts.readOnly),
        spellcheckEnabled: Boolean(mountOpts.spellcheckEnabled),
        autoPairBracket: Boolean(mountOpts.autoPairBracket),
        autoPairMarkdownSyntax: Boolean(mountOpts.autoPairMarkdownSyntax),
        autoPairQuote: Boolean(mountOpts.autoPairQuote),
        showImageCaption: Boolean(mountOpts.showImageCaption),
        fallbackImageCaptionToAlt: Boolean(mountOpts.fallbackImageCaptionToAlt),
        shouldBlockRemoteImage: options.shouldBlockRemoteImage
      })
      inst.locale(options.language === 'zh-CN' ? zhCN : en)
      if (options.onRemoteImageBlocked) {
        inst.eventCenter.on('remote-image-blocked', options.onRemoteImageBlocked)
      }
      activeInstance = inst
      return inst
    }
  })

  return Object.assign(adapter, {
    invalidateImageCache(): void {
      activeInstance?.invalidateImageCache()
    }
  })
}
