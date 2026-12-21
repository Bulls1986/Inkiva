import { BlockKind, type DomElementLike } from '@inkiva/inkivaya'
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
  signal: AbortSignal
) => Promise<string>

export interface DiagramNodeViewPluginOptions {
  /** Deferred scheduler (defaults to setTimeout(0) so first-screen sync render === 0). */
  schedule?: (cb: () => void) => () => void
  /** Lazy diagram renderer returning SVG markup (defaults to dynamic `import('mermaid')`). */
  renderDiagram?: DiagramRenderFn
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

const defaultRenderDiagram: DiagramRenderFn = async(lang, code, signal) => {
  if (signal.aborted || lang !== 'mermaid') return ''
  const mermaidMod = await import('mermaid')
  if (signal.aborted) return ''
  const mermaid = (mermaidMod as { default?: { initialize?: (c: Record<string, unknown>) => void; render: (id: string, src: string) => Promise<{ svg: string }> } }).default
  if (!mermaid || typeof mermaid.render !== 'function') return ''
  mermaid.initialize?.({ startOnLoad: false, securityLevel: 'strict' })
  mermaidRenderSeq += 1
  const res = await mermaid.render(`iv-diagram-${mermaidRenderSeq}`, code)
  return res?.svg ?? ''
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
      wrapper.setAttribute('data-diagram-state', 'pending')

      const placeholderAttachedAt = String(
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now()
      )
      const placeholder = factory.createElement('div')
      placeholder.setAttribute('class', 'iv-diagram-placeholder')
      placeholder.setAttribute('data-diagram-placeholder-attached-at', placeholderAttachedAt)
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
        cancelSchedule = schedule(() => {
          cancelSchedule = null
          if (unmounted) return
          const controller = new AbortController()
          abortController = controller
          const startAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
          wrapper.setAttribute('data-diagram-first-render-start', String(Math.round(startAt)))

          Promise.resolve(renderDiagram(snapshot.lang, snapshot.code, controller.signal))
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
            })
            .catch(() => {
              if (unmounted || controller.signal.aborted) return
              wrapper.setAttribute('data-diagram-state', 'error')
            })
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
          if (reparsed.lang === current.lang && reparsed.code === current.code) return true
          current = reparsed
          wrapper.setAttribute('data-diagram-lang', current.lang)
          wrapper.setAttribute('data-diagram-state', 'pending')
          clearChildren(wrapper)
          const nextPlaceholder = factory.createElement('div')
          nextPlaceholder.setAttribute('class', 'iv-diagram-placeholder')
          nextPlaceholder.setAttribute('data-diagram-placeholder-attached-at', placeholderAttachedAt)
          nextPlaceholder.appendChild(factory.createTextNode(current.code))
          wrapper.appendChild(nextPlaceholder)
          queueAsyncRender()
          return true
        },
        unmount(): void {
          if (unmounted) return
          unmounted = true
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
