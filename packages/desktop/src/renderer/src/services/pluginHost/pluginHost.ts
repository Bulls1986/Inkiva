import {
  Context,
  LazyPluginRegistry,
  type ActivationEvent,
  type LazyPluginDescriptor,
  type LazyPluginRegistryOptions,
  type LazyPluginState,
  type LazyPluginStats
} from '@inkiva/kernel'

export const SYNTAX_SCAN_MAX_BYTES = 64 * 1024
export const SYNTAX_SCAN_DEBOUNCE_MS = 300

const FRONTMATTER_HEAD_RE = /^(?:\uFEFF)?---[ \t]*\r?\n/
const DIAGRAM_FENCE_RE = /^[ \t]*(?:```+|~~~+)[ \t]*(plantuml|d2|graphviz|dot)\b/gim
const CITATION_KEY_RE = /\[@[A-Za-z0-9_.:-]+/

function normalizeFileExtension(extOrPath: string): string {
  const trimmed = extOrPath.trim().toLowerCase()
  if (!trimmed) return ''
  if (trimmed.startsWith('.') && !trimmed.includes('/') && !trimmed.includes('\\')) {
    return trimmed
  }
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed
  const dot = base.lastIndexOf('.')
  return dot >= 0 ? base.slice(dot) : ''
}

/**
 * Lightweight syntax detector strictly bounded to the first 64KB of markdown
 * (or pre-extracted block syntax tags). Never intended for per-keystroke hot paths.
 */
export function detectDocumentSyntaxEvents(
  markdown: string,
  options?: { blockSyntaxes?: readonly string[] }
): ActivationEvent[] {
  const events = new Set<ActivationEvent>()

  if (options?.blockSyntaxes && options.blockSyntaxes.length > 0) {
    for (const tag of options.blockSyntaxes) {
      const normalized = tag.trim().toLowerCase()
      if (normalized) {
        events.add(`onDocumentSyntax:${normalized}`)
      }
    }
    return Array.from(events)
  }

  if (!markdown) return []
  const slice =
    markdown.length > SYNTAX_SCAN_MAX_BYTES
      ? markdown.slice(0, SYNTAX_SCAN_MAX_BYTES)
      : markdown

  if (FRONTMATTER_HEAD_RE.test(slice)) {
    events.add('onDocumentSyntax:frontmatter')
  }

  DIAGRAM_FENCE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = DIAGRAM_FENCE_RE.exec(slice)) !== null) {
    events.add(`onDocumentSyntax:fence:${match[1].toLowerCase()}`)
  }

  if (CITATION_KEY_RE.test(slice)) {
    events.add('onDocumentSyntax:citation')
  }

  return Array.from(events)
}

export interface PluginHostOptions extends LazyPluginRegistryOptions {
  readonly ctx?: Context
}

export class PluginHost {
  readonly ctx: Context
  readonly registry: LazyPluginRegistry
  private readonly ownsCtx: boolean
  private syntaxDebounceTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: PluginHostOptions = {}) {
    this.ownsCtx = !options.ctx
    this.ctx = options.ctx ?? new Context()
    this.registry = new LazyPluginRegistry(this.ctx, {
      sweepIntervalMs: options.sweepIntervalMs,
      now: options.now
    })
  }

  register<C = unknown>(descriptor: LazyPluginDescriptor<C>): () => void {
    return this.registry.register(descriptor)
  }

  activate(id: string): Promise<void> {
    return this.registry.activate(id)
  }

  activateByEvent(event: ActivationEvent): Promise<string[]> {
    return this.registry.activateByEvent(event)
  }

  activateByCommand(commandId: string): Promise<string[]> {
    return this.registry.activateByEvent(`onCommand:${commandId}`)
  }

  activateByView(viewId: string): Promise<string[]> {
    return this.registry.activateByEvent(`onView:${viewId}`)
  }

  activateByFileExtension(extOrPath: string): Promise<string[]> {
    const ext = normalizeFileExtension(extOrPath)
    if (!ext) return Promise.resolve([])
    return this.registry.activateByEvent(`onFileExtension:${ext}`)
  }

  async scanAndActivateDocumentSyntax(
    markdown: string,
    blockSyntaxes?: readonly string[]
  ): Promise<string[]> {
    const events = detectDocumentSyntaxEvents(markdown, { blockSyntaxes })
    if (events.length === 0) return []
    const activated = new Set<string>()
    for (const event of events) {
      try {
        const ids = await this.registry.activateByEvent(event)
        for (const id of ids) activated.add(id)
      } catch (err) {
        this.ctx.reportError(err, `pluginHost.scanAndActivateDocumentSyntax(${event})`)
      }
    }
    return Array.from(activated)
  }

  scheduleDocumentSyntaxScan(
    markdown: string,
    options?: { delayMs?: number; blockSyntaxes?: readonly string[] }
  ): void {
    if (this.syntaxDebounceTimer !== null) {
      clearTimeout(this.syntaxDebounceTimer)
      this.syntaxDebounceTimer = null
    }
    const delay = Math.max(SYNTAX_SCAN_DEBOUNCE_MS, options?.delayMs ?? SYNTAX_SCAN_DEBOUNCE_MS)
    this.syntaxDebounceTimer = setTimeout(() => {
      this.syntaxDebounceTimer = null
      void this.scanAndActivateDocumentSyntax(markdown, options?.blockSyntaxes).catch((err) => {
        this.ctx.reportError(err, 'pluginHost.scheduleDocumentSyntaxScan')
      })
    }, delay)
  }

  touch(id: string): void {
    this.registry.touch(id)
  }

  sweepIdle(now?: number): string[] {
    return this.registry.sweepIdle(now)
  }

  getState(id: string): LazyPluginState | undefined {
    return this.registry.getState(id)
  }

  getStats(): LazyPluginStats {
    return this.registry.getStats()
  }

  dispose(): void {
    if (this.syntaxDebounceTimer !== null) {
      clearTimeout(this.syntaxDebounceTimer)
      this.syntaxDebounceTimer = null
    }
    this.registry.dispose()
    if (this.ownsCtx) {
      this.ctx.dispose()
    }
  }
}

export function createPluginHost(options?: PluginHostOptions): PluginHost {
  return new PluginHost(options)
}

export const pluginHost = createPluginHost({ sweepIntervalMs: 30_000 })
