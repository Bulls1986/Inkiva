import { BlockKind, type DomElementLike } from '@inkiva/inkivaya'
import { normalizeApplicationTheme, type ApplicationAppearance } from 'common/theme'
import { renderMermaidSerialized } from '@/util/mermaidTheme'
import {
  clearChildren,
  type BuiltinNodeViewStats,
  type NodeViewInstance,
  type NodeViewMountContext,
  type NodeViewProvider
} from './types'

const DIAGRAM_LANGUAGES = new Set([
  'mermaid',
  'plantuml',
  'flowchart',
  'vega',
  'vega-lite',
  'dot',
  'graphviz'
])

/**
 * Returns the live list of registered diagram fence languages (built-ins plus
 * any languages registered at runtime by plugins).
 */
export function getRegisteredDiagramLanguages(): readonly string[] {
  return Array.from(DIAGRAM_LANGUAGES)
}

/**
 * Dynamically registers a diagram fence language so the language picker and
 * diagram node view pick it up without hardcoding duplicate lists.
 * Returns a disposer that removes the language if it was newly added.
 */
export function registerDiagramLanguage(lang: string): () => void {
  const normalized = lang.trim().toLowerCase()
  if (!normalized || DIAGRAM_LANGUAGES.has(normalized)) {
    return () => {}
  }
  DIAGRAM_LANGUAGES.add(normalized)
  return () => {
    DIAGRAM_LANGUAGES.delete(normalized)
  }
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)(?:\n {0,3}\1[ \t]*)?$/

interface ParsedDiagramFence {
  lang: string
  code: string
}

export function parseDiagramFence(rawText: string): ParsedDiagramFence | null {
  const normalized = rawText.replace(/\r\n/g, '\n')
  const match = FENCE_OPEN_RE.exec(normalized)
  if (!match) return null
  const lang = match[2].trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  if (!DIAGRAM_LANGUAGES.has(lang)) return null
  return { lang, code: match[3] }
}

const UNSAFE_SVG_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed'])
const UNSAFE_URL_RE = /^\s*(?:javascript:|vbscript:|data\s*:\s*text\/html)/i

/**
 * Parses an SVG string with `DOMParser` (`image/svg+xml`) and strips active
 * script elements, inline event handlers, and unsafe URI attributes before
 * importing the sanitized node tree.
 */
function parseSanitizedSvgElement(svgMarkup: string, doc: Document | undefined): DomElementLike | null {
  if (!doc || typeof DOMParser === 'undefined') return null
  const parser = new DOMParser()
  const parsed = parser.parseFromString(svgMarkup, 'image/svg+xml')
  const root = parsed.documentElement
  if (!root || root.tagName.toLowerCase() !== 'svg') return null

  const sanitize = (el: Element): void => {
    const attrs = Array.from(el.attributes)
    for (const attr of attrs) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
      } else if ((name === 'href' || name === 'xlink:href') && UNSAFE_URL_RE.test(attr.value)) {
        el.removeAttribute(attr.name)
      }
    }
    const children = Array.from(el.children)
    for (const child of children) {
      if (UNSAFE_SVG_TAGS.has(child.tagName.toLowerCase())) {
        child.remove()
      } else {
        sanitize(child)
      }
    }
  }

  sanitize(root)
  return doc.importNode(root, true) as unknown as DomElementLike
}

export type DiagramRenderFn = (
  lang: string,
  code: string,
  signal: AbortSignal,
  appearance?: ApplicationAppearance
) => Promise<string>

const DIAGRAM_HEIGHT_CACHE_KEY = 'inkiva:diagram-height-cache:v1'
const DIAGRAM_HEIGHT_CACHE_MAX_ENTRIES = 1000
const DIAGRAM_WIDTH_BUCKET_PX = 64

export function fnv1a32(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function computeDiagramHeightCacheKey(
  lang: string,
  code: string,
  contentWidth: number
): string {
  const safeWidth = Number.isFinite(contentWidth) && contentWidth > 0 ? contentWidth : 0
  const bucket = Math.round(safeWidth / DIAGRAM_WIDTH_BUCKET_PX) * DIAGRAM_WIDTH_BUCKET_PX
  return `${fnv1a32(`${lang}\0${code}`)}:${bucket}`
}

const defaultDiagramHeightCache = new Map<string, number>()
let diagramHeightCacheLoaded = false
let diagramHeightPersistTimer: ReturnType<typeof setTimeout> | null = null

const hydrateDefaultDiagramHeightCache = (): void => {
  if (diagramHeightCacheLoaded) return
  diagramHeightCacheLoaded = true
  try {
    if (typeof localStorage === 'undefined') return
    const raw = localStorage.getItem(DIAGRAM_HEIGHT_CACHE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return
    for (const item of parsed) {
      if (!Array.isArray(item) || item.length !== 2) continue
      const [key, height] = item
      if (typeof key === 'string' && typeof height === 'number' && Number.isFinite(height) && height > 0) {
        defaultDiagramHeightCache.set(key, height)
      }
    }
  } catch {
    // Ignore storage read failures in sandboxed or restricted environments.
  }
}

const schedulePersistDiagramHeightCache = (cache: Map<string, number>): void => {
  if (cache !== defaultDiagramHeightCache || typeof localStorage === 'undefined') return
  if (diagramHeightPersistTimer !== null) return
  diagramHeightPersistTimer = setTimeout(() => {
    diagramHeightPersistTimer = null
    try {
      const entries = [...cache.entries()].slice(-DIAGRAM_HEIGHT_CACHE_MAX_ENTRIES)
      localStorage.setItem(DIAGRAM_HEIGHT_CACHE_KEY, JSON.stringify(entries))
    } catch {
      // Ignore quota / storage errors.
    }
  }, 500)
}

const setDiagramHeightLru = (cache: Map<string, number>, key: string, height: number): boolean => {
  if (!Number.isFinite(height) || height <= 0) return false
  const prev = cache.get(key)
  if (prev !== undefined && Math.abs(height - prev) <= 2) {
    // Refresh LRU order without triggering redundant persistence.
    cache.delete(key)
    cache.set(key, prev)
    return false
  }
  const rounded = Math.round(height)
  cache.delete(key)
  cache.set(key, rounded)
  while (cache.size > DIAGRAM_HEIGHT_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  schedulePersistDiagramHeightCache(cache)
  return true
}

export interface DiagramNodeViewPluginOptions {
  /** Deferred scheduler (defaults to setTimeout(0) so first-screen sync render === 0). */
  schedule?: (cb: () => void) => () => void
  /** Lazy diagram renderer returning SVG markup (defaults to dynamic `import('mermaid')`). */
  renderDiagram?: DiagramRenderFn
  /** Optional appearance resolver for Mermaid theme tokens (defaults to `data-inkiva-appearance`). */
  getAppearance?: () => ApplicationAppearance
  /** Optional LRU map injection for unit tests / shared sessions. */
  heightCache?: Map<string, number>
  /** Optional content width reader for 64px width-bucket cache keying. */
  getContentWidth?: (container: DomElementLike) => number
  /** Optional rendered height measurer (defaults to getBoundingClientRect/offsetHeight). */
  measureHeight?: (wrapper: DomElementLike, svg: DomElementLike) => number
}

export interface DiagramNodeViewPluginHandle {
  readonly provider: NodeViewProvider
  readonly stats: BuiltinNodeViewStats
}

const defaultSchedule = (cb: () => void): (() => void) => {
  const timer = setTimeout(cb, 0)
  return () => clearTimeout(timer)
}

let mermaidRenderSeq = 0

const readDocumentAppearance = (): ApplicationAppearance => {
  if (typeof document === 'undefined') return 'light'
  return normalizeApplicationTheme(
    document.documentElement?.getAttribute('data-inkiva-appearance')
  )
}

const defaultRenderDiagram: DiagramRenderFn = async(lang, code, signal, appearance = 'light') => {
  if (signal.aborted || lang !== 'mermaid') return ''
  mermaidRenderSeq += 1
  const svg = await renderMermaidSerialized(code, {
    id: `iv-diagram-${mermaidRenderSeq}`,
    appearance: normalizeApplicationTheme(appearance)
  })
  return signal.aborted ? '' : svg
}

/**
 * Built-in lazy diagram NodeView plugin (M2-ARCH-CONTRACT §2.2).
 * Enforces `firstScreenSyncRender === 0`, sets `data-diagram-first-render-start`
 * only when asynchronous rendering starts, sanitizes SVG via DOMParser without
 * injecting raw markup strings, and cancels/releases 100% on unmount.
 */
export function createDiagramNodeViewPlugin(
  options: DiagramNodeViewPluginOptions = {}
): DiagramNodeViewPluginHandle {
  const schedule = options.schedule ?? defaultSchedule
  const renderDiagram = options.renderDiagram ?? defaultRenderDiagram
  const getAppearance = options.getAppearance ?? readDocumentAppearance
  if (!options.heightCache) {
    hydrateDefaultDiagramHeightCache()
  }
  const heightCache = options.heightCache ?? defaultDiagramHeightCache
  const readContentWidth =
    options.getContentWidth ??
    ((container: DomElementLike): number => {
      const el = container as unknown as { getBoundingClientRect?: () => { width: number }; clientWidth?: number }
      const rectW = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect().width : 0
      return rectW > 0 ? rectW : (el.clientWidth ?? 0)
    })
  const readRenderedHeight =
    options.measureHeight ??
    ((wrapper: DomElementLike): number => {
      const el = wrapper as unknown as { getBoundingClientRect?: () => { height: number }; offsetHeight?: number }
      const rectH = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect().height : 0
      return rectH > 0 ? rectH : (el.offsetHeight ?? 0)
    })
  const applyCachedPlaceholderHeight = (placeholder: DomElementLike, cacheKey: string): void => {
    const cached = heightCache.get(cacheKey)
    if (cached !== undefined && cached > 0) {
      heightCache.delete(cacheKey)
      heightCache.set(cacheKey, cached)
      placeholder.setAttribute('style', `min-height:${Math.round(cached)}px`)
      placeholder.setAttribute('data-diagram-cached-height', String(Math.round(cached)))
    }
  }
  const stats: BuiltinNodeViewStats = {
    totalMounts: 0,
    totalUnmounts: 0,
    activeMounts: 0,
    firstScreenSyncRender: 0,
    asyncRenderCount: 0
  }

  const provider: NodeViewProvider = {
    id: 'builtin.diagram',
    blockKinds: [BlockKind.Code],
    priority: 20,
    mount(ctx: NodeViewMountContext): NodeViewInstance | null {
      const initial = parseDiagramFence(ctx.rawText)
      if (!initial) return null

      let current = initial
      let currentAppearance: ApplicationAppearance = normalizeApplicationTheme(getAppearance())
      let unmounted = false
      let cancelSchedule: (() => void) | null = null
      let abortController: AbortController | null = null

      const { factory, container } = ctx
      const ownerDoc = (container as unknown as { ownerDocument?: Document }).ownerDocument ??
        (typeof document !== 'undefined' ? document : undefined)

      clearChildren(container)
      const wrapper = factory.createElement('div')
      wrapper.setAttribute('class', 'iv-diagram-block')
      wrapper.setAttribute('data-diagram-lang', current.lang)
      wrapper.setAttribute('data-diagram-theme', currentAppearance)
      wrapper.setAttribute('data-diagram-state', 'pending')

      const placeholderAttachedAt = String(
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now()
      )
      const placeholder = factory.createElement('div')
      placeholder.setAttribute('class', 'iv-diagram-placeholder')
      placeholder.setAttribute('data-diagram-placeholder-attached-at', placeholderAttachedAt)
      applyCachedPlaceholderHeight(
        placeholder,
        computeDiagramHeightCacheKey(current.lang, current.code, readContentWidth(container))
      )
      placeholder.appendChild(factory.createTextNode(current.code))
      wrapper.appendChild(placeholder)
      container.appendChild(wrapper)

      const cancelPending = (): void => {
        if (cancelSchedule) {
          cancelSchedule()
          cancelSchedule = null
        }
        if (abortController) {
          abortController.abort()
          abortController = null
        }
      }

      const queueAsyncRender = (): void => {
        cancelPending()
        const snapshot = current
        const snapshotAppearance = currentAppearance
        cancelSchedule = schedule(() => {
          cancelSchedule = null
          if (unmounted) return
          const controller = new AbortController()
          abortController = controller
          const startAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
          wrapper.setAttribute('data-diagram-first-render-start', String(Math.round(startAt)))

          Promise.resolve(renderDiagram(snapshot.lang, snapshot.code, controller.signal, snapshotAppearance))
            .then((svgMarkup) => {
              if (unmounted || controller.signal.aborted) return
              const safeSvg = parseSanitizedSvgElement(svgMarkup, ownerDoc)
              if (!safeSvg) {
                wrapper.setAttribute('data-diagram-state', 'error')
                return
              }
              stats.asyncRenderCount += 1
              clearChildren(wrapper)
              wrapper.setAttribute('data-diagram-state', 'rendered')
              wrapper.appendChild(safeSvg)
              const measuredHeight = readRenderedHeight(wrapper, safeSvg)
              if (measuredHeight > 0) {
                const key = computeDiagramHeightCacheKey(
                  snapshot.lang,
                  snapshot.code,
                  readContentWidth(container)
                )
                setDiagramHeightLru(heightCache, key, measuredHeight)
              }
            })
            .catch(() => {
              if (unmounted || controller.signal.aborted) return
              wrapper.setAttribute('data-diagram-state', 'error')
            })
        })
      }

      let appearanceObserver: MutationObserver | null = null
      const docRoot = ownerDoc?.documentElement ?? null
      if (docRoot && typeof MutationObserver !== 'undefined') {
        appearanceObserver = new MutationObserver(() => {
          if (unmounted) return
          const nextAppearance = normalizeApplicationTheme(
            docRoot.getAttribute('data-inkiva-appearance') ?? getAppearance()
          )
          if (nextAppearance === currentAppearance) return
          currentAppearance = nextAppearance
          wrapper.setAttribute('data-diagram-theme', currentAppearance)
          wrapper.setAttribute('data-diagram-state', 'pending')
          queueAsyncRender()
        })
        appearanceObserver.observe(docRoot, {
          attributes: true,
          attributeFilter: ['data-inkiva-appearance']
        })
      }

      stats.totalMounts += 1
      stats.activeMounts += 1
      queueAsyncRender()

      return {
        update(next): boolean {
          if (unmounted) return false
          const reparsed = parseDiagramFence(next.rawText)
          if (!reparsed) return false
          const nextAppearance = normalizeApplicationTheme(getAppearance())
          if (
            reparsed.lang === current.lang &&
            reparsed.code === current.code &&
            nextAppearance === currentAppearance
          ) {
            return true
          }
          current = reparsed
          currentAppearance = nextAppearance
          wrapper.setAttribute('data-diagram-lang', current.lang)
          wrapper.setAttribute('data-diagram-theme', currentAppearance)
          wrapper.setAttribute('data-diagram-state', 'pending')
          clearChildren(wrapper)
          const nextPlaceholder = factory.createElement('div')
          nextPlaceholder.setAttribute('class', 'iv-diagram-placeholder')
          nextPlaceholder.setAttribute('data-diagram-placeholder-attached-at', placeholderAttachedAt)
          applyCachedPlaceholderHeight(
            nextPlaceholder,
            computeDiagramHeightCacheKey(current.lang, current.code, readContentWidth(container))
          )
          nextPlaceholder.appendChild(factory.createTextNode(current.code))
          wrapper.appendChild(nextPlaceholder)
          queueAsyncRender()
          return true
        },
        unmount(): void {
          if (unmounted) return
          unmounted = true
          if (appearanceObserver) {
            appearanceObserver.disconnect()
            appearanceObserver = null
          }
          cancelPending()
          clearChildren(container)
          stats.totalUnmounts += 1
          stats.activeMounts = Math.max(0, stats.activeMounts - 1)
        }
      }
    }
  }

  return { provider, stats }
}
