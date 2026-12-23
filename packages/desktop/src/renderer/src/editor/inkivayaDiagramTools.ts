import {
  computeDiagramHeightCacheKey,
  getRegisteredDiagramLanguages
} from '@/editor/plugins/builtin/diagramNodeViewPlugin'

export const MAX_MERMAID_SVG_CACHE_ENTRIES = 24
export const MAX_DIAGRAM_HEIGHT_CACHE_ENTRIES = 1000

const SCROLL_INTENT_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' '
])

export function isUserScrollIntentKey(key: string): boolean {
  return SCROLL_INTENT_KEYS.has(key)
}

/**
 * Prevents `watch(currentFile)`'s delayed `scrollToCursor(0)` from clobbering
 * a tab's saved scroll position (especially after synchronous warm Mermaid SVG
 * restore settles `pendingInkivayaScrollRestore` before the Vue microtask runs).
 */
export function shouldSkipTabSwitchScrollToCursor(
  savedTabScroll: number,
  hasPendingScrollRestore: boolean
): boolean {
  return hasPendingScrollRestore || (Number.isFinite(savedTabScroll) && savedTabScroll > 0)
}

/**
 * Cancels pending programmatic scroll restoration on the first explicit user
 * scroll intent (`wheel`, `touchstart`, or scroll keys) in the capture phase
 * so async diagram settlement cannot hijack `scrollTop`.
 */
export function bindScrollRestoreCancel(
  target: EventTarget,
  onUserScrollIntent: () => void
): () => void {
  const handleIntent = () => {
    onUserScrollIntent()
  }
  const handleKeydown = (ev: Event) => {
    const key = (ev as KeyboardEvent).key
    if (typeof key === 'string' && isUserScrollIntentKey(key)) {
      onUserScrollIntent()
    }
  }
  const opts = { capture: true, passive: true } as const
  target.addEventListener('wheel', handleIntent, opts)
  target.addEventListener('touchstart', handleIntent, opts)
  target.addEventListener('keydown', handleKeydown, opts)
  return () => {
    target.removeEventListener('wheel', handleIntent, opts)
    target.removeEventListener('touchstart', handleIntent, opts)
    target.removeEventListener('keydown', handleKeydown, opts)
  }
}

export const INKIVAYA_DIAGRAM_ZOOM_EVENT = 'inkivaya-diagram-zoom'

export interface DiagramZoomPayload {
  readonly src: string
  readonly alt: string
  readonly diagramType: 'mermaid' | 'plantuml'
}

export interface DiagramExportPayload {
  readonly format: 'svg' | 'png'
  readonly lang: string
  readonly code: string
  readonly svgMarkup?: string
  readonly imageUrl?: string
}

export interface InkivayaDiagramToolsOptions {
  readonly container: HTMLElement
  readonly getPlantumlServer: () => string
  readonly getMermaidTheme: () => 'default' | 'dark'
  readonly isReadOnly?: () => boolean
  readonly renderMermaid?: (code: string, theme: 'default' | 'dark') => Promise<string>
  readonly onDiagramSettled?: () => void
  readonly onDiagramZoom?: (payload: DiagramZoomPayload) => void
  readonly onRequestFocusBlock?: (blockIndex: number) => void
  readonly onDeleteBlock?: (blockEl: HTMLElement, blockIndex: number) => boolean | void
  readonly onOpenLanguagePicker?: (blockEl: HTMLElement, triggerEl: HTMLElement) => void
  readonly onNotify?: (payload: { type: 'success' | 'warning' | 'error'; message: string }) => void
  readonly onExportDiagram?: (payload: DiagramExportPayload) => Promise<boolean | void> | boolean | void
  readonly heightCache?: Map<string, number>
  readonly svgCache?: Map<string, string>
}

export interface InkivayaDiagramToolsHandle {
  readonly refresh: () => void
  readonly resetEditState?: () => void
  readonly syncReadOnly?: () => void
  readonly enterEditMode?: (blockEl: HTMLElement) => void
  readonly exitEditMode?: (blockEl: HTMLElement) => void
  readonly handleLanguageChanged?: (blockEl: HTMLElement, nextLang: string, prevLang: string) => void
  readonly dispose: () => void
}

const DEFAULT_PLANTUML_SERVER = 'https://www.plantuml.com/plantuml'
const PLANTUML_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
const UNSAFE_SVG_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed'])
const UNSAFE_URL_RE = /^\s*(?:javascript:|vbscript:|data\s*:\s*text\/html)/i
const STYLE_ELEMENT_ID = 'inkivaya-diagram-tools-style'

const ensureDiagramStyles = (doc: Document): void => {
  if (doc.getElementById(STYLE_ELEMENT_ID)) return
  const head = doc.head ?? doc.documentElement
  if (!head) return
  const style = doc.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = [
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block.mu-diagram-preview-only:not(.mu-diagram-editing) > .mu-code,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block.mu-diagram-preview-only:not(.mu-diagram-editing) > .mu-language-input,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block.mu-diagram-preview-only:not(.mu-diagram-editing) > .mu-line-numbers-rows {',
    '  display: none !important;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block.mu-diagram-editing > .mu-diagram-preview {',
    '  border-top: 1px dashed var(--border-default);',
    '  background: var(--surface-editor);',
    '  padding: 16px;',
    '  border-radius: 0 0 calc(var(--radius-lg, 8px) - 1px) calc(var(--radius-lg, 8px) - 1px);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-preview {',
    '  display: flex;',
    '  justify-content: center;',
    '  align-items: flex-start;',
    '  overflow-x: auto;',
    '  padding: 8px 0;',
    '  padding-top: 36px;',
    '  cursor: pointer;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-preview svg,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-preview img {',
    '  max-width: 100%;',
    '  height: auto;',
    '  cursor: pointer;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-error {',
    '  width: 100%;',
    '  box-sizing: border-box;',
    '  padding: var(--space-2) var(--space-3);',
    '  border: 1px solid var(--border-default);',
    '  border-radius: var(--radius-md);',
    '  background: var(--color-danger-soft);',
    '  color: var(--color-danger-text);',
    '  font-size: var(--font-size-secondary);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-error-detail {',
    '  margin-top: var(--space-1);',
    '  font-family: var(--font-family-mono);',
    '  color: var(--text-secondary);',
    '  white-space: pre-wrap;',
    '  word-break: break-word;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-error-retry {',
    '  margin-top: var(--space-2);',
    '  padding: var(--space-1) var(--space-2);',
    '  border: 1px solid var(--border-default);',
    '  border-radius: var(--radius-sm);',
    '  background: var(--surface-editor);',
    '  color: var(--text-primary);',
    '  font-size: var(--font-size-secondary);',
    '  cursor: pointer;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-error-retry:hover {',
    '  background: var(--surface-hover);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block .mu-diagram-error-retry:focus-visible {',
    '  outline: 2px solid var(--border-focus);',
    '  outline-offset: 2px;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block {',
    '  position: relative;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block > .mu-diagram-toolbar {',
    '  position: absolute;',
    '  top: 8px;',
    '  right: 8px;',
    '  max-width: calc(100% - 16px);',
    '  z-index: 4;',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 3px;',
    '  height: 28px;',
    '  padding: 3px 6px;',
    '  border-radius: var(--radius-md);',
    '  background: var(--surface-elevated);',
    '  border: 1px solid var(--border-default);',
    '  box-shadow: var(--elevation-floating);',
    '  color: var(--text-primary);',
    '  font-family: var(--font-family-ui);',
    '  font-size: 12px;',
    '  opacity: 0;',
    '  pointer-events: none;',
    '  overflow-x: auto;',
    '  white-space: nowrap;',
    '  transition: opacity var(--motion-fast) ease;',
    '}',
    ':root[data-inkiva-appearance="dark"] .editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block > .mu-diagram-toolbar {',
    '  border-color: var(--border-default);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block.mu-diagram-editing > .mu-diagram-toolbar {',
    '  display: none;',
    '  pointer-events: none;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block:hover > .mu-diagram-toolbar,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block:focus-within > .mu-diagram-toolbar,',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-block.is-selected > .mu-diagram-toolbar {',
    '  opacity: 1;',
    '  pointer-events: auto;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  gap: 3px;',
    '  width: auto;',
    '  min-width: 22px;',
    '  height: 22px;',
    '  padding: 0 4px;',
    '  flex-shrink: 0;',
    '  white-space: nowrap;',
    '  border: 0;',
    '  border-radius: var(--radius-sm);',
    '  background: transparent;',
    '  color: var(--text-secondary);',
    '  font: inherit;',
    '  font-size: 11px;',
    '  letter-spacing: 0.02em;',
    '  cursor: pointer;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn svg {',
    '  flex-shrink: 0;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn[data-action="zoom-reset"] {',
    '  width: auto;',
    '  padding: 0 6px;',
    '  white-space: nowrap;',
    '  flex-shrink: 0;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn[data-action="export-svg"] {',
    '  width: auto;',
    '  padding: 0 7px;',
    '  white-space: nowrap;',
    '  flex-shrink: 0;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn[data-action="export-png"] {',
    '  width: auto;',
    '  padding: 0 7px;',
    '  margin-left: 2px;',
    '  white-space: nowrap;',
    '  flex-shrink: 0;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-lang-pill {',
    '  width: auto;',
    '  min-width: max-content;',
    '  padding: 0 8px;',
    '  gap: 4px;',
    '  white-space: nowrap;',
    '  flex-shrink: 0;',
    '  font-family: var(--font-family-mono);',
    '  font-weight: 500;',
    '  color: var(--text-primary);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn[hidden],',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-sep[hidden] {',
    '  display: none;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn:hover {',
    '  background: var(--surface-hover);',
    '  color: var(--text-primary);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn:focus-visible {',
    '  outline: none;',
    '  box-shadow: var(--focus-ring);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn.is-copied {',
    '  color: var(--color-success-text);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-btn.is-danger:hover {',
    '  background: var(--color-danger-soft);',
    '  color: var(--color-danger-text);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-zoom-percent {',
    '  min-width: 34px;',
    '  flex-shrink: 0;',
    '  text-align: center;',
    '  font-family: var(--font-family-mono);',
    '  font-size: 11px;',
    '  color: var(--text-secondary);',
    '  font-variant-numeric: tabular-nums;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-diagram-toolbar .mu-diagram-toolbar-sep {',
    '  width: 1px;',
    '  height: 14px;',
    '  flex-shrink: 0;',
    '  margin: 0 2px;',
    '  background: var(--border-subtle);',
    '}',
    '.mu-diagram-lightbox {',
    '  position: fixed;',
    '  inset: 0;',
    '  z-index: var(--z-modal);',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  padding: 24px;',
    '  background: var(--overlay-backdrop);',
    '}',
    '.mu-diagram-lightbox-panel {',
    '  position: relative;',
    '  box-sizing: border-box;',
    '  max-width: min(92vw, 1200px);',
    '  max-height: 88vh;',
    '  overflow: auto;',
    '  padding: 36px 28px 24px;',
    '  border-radius: var(--radius-lg);',
    '  border: 1px solid var(--border-default);',
    '  background: var(--surface-elevated);',
    '  box-shadow: var(--elevation-floating);',
    '}',
    '.mu-diagram-lightbox-close {',
    '  position: absolute;',
    '  top: 8px;',
    '  right: 8px;',
    '  width: 28px;',
    '  height: 28px;',
    '  border: 1px solid var(--border-default);',
    '  border-radius: var(--radius-sm);',
    '  background: var(--surface-editor);',
    '  color: var(--text-primary);',
    '  cursor: pointer;',
    '}',
    '.mu-diagram-lightbox-img {',
    '  display: block;',
    '  max-width: 100%;',
    '  height: auto;',
    '}',
    '.mu-diagram-toast {',
    '  position: fixed;',
    '  bottom: 24px;',
    '  left: 50%;',
    '  transform: translateX(-50%);',
    '  z-index: var(--z-modal);',
    '  padding: 8px 14px;',
    '  border-radius: var(--radius-md);',
    '  border: 1px solid var(--border-default);',
    '  background: var(--capsule-bg);',
    '  color: var(--capsule-text);',
    '  font-family: var(--font-family-ui);',
    '  font-size: 12px;',
    '  box-shadow: var(--elevation-floating);',
    '}',
    '.mu-diagram-toast.is-error {',
    '  border-color: var(--color-danger);',
    '}'
  ].join('\n')
  head.appendChild(style)
}

const encodePlantUml6Bit = (b: number): string => PLANTUML_ALPHABET[b & 0x3f] ?? '0'

const appendPlantUml3Bytes = (b1: number, b2: number, b3: number): string => {
  const c1 = b1 >> 2
  const c2 = ((b1 & 0x3) << 4) | (b2 >> 4)
  const c3 = ((b2 & 0xf) << 2) | (b3 >> 6)
  const c4 = b3 & 0x3f
  return (
    encodePlantUml6Bit(c1) +
    encodePlantUml6Bit(c2) +
    encodePlantUml6Bit(c3) +
    encodePlantUml6Bit(c4)
  )
}

const encodePlantUmlBytes = (bytes: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i]
    const b2 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b3 = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += appendPlantUml3Bytes(b1, b2, b3)
  }
  return out
}

/**
 * Wraps UTF-8 bytes as RFC 1951 uncompressed deflate stored blocks so PlantUML
 * URL encoding works identically even when `CompressionStream` is absent.
 */
const deflateStoredBlocks = (input: Uint8Array): Uint8Array => {
  const MAX_BLOCK = 65535
  const blockCount = Math.max(1, Math.ceil(input.length / MAX_BLOCK))
  const out = new Uint8Array(input.length + blockCount * 5)
  let inPos = 0
  let outPos = 0
  for (let i = 0; i < blockCount; i++) {
    const len = Math.min(MAX_BLOCK, input.length - inPos)
    const isFinal = i === blockCount - 1 ? 1 : 0
    out[outPos++] = isFinal
    out[outPos++] = len & 0xff
    out[outPos++] = (len >> 8) & 0xff
    const nlen = (~len) & 0xffff
    out[outPos++] = nlen & 0xff
    out[outPos++] = (nlen >> 8) & 0xff
    out.set(input.subarray(inPos, inPos + len), outPos)
    inPos += len
    outPos += len
  }
  return out
}

export function encodePlantUmlSyncFallback(source: string): string {
  const bytes = new TextEncoder().encode(source)
  return encodePlantUmlBytes(deflateStoredBlocks(bytes))
}

export async function encodePlantUmlAsync(source: string): Promise<string> {
  if (typeof CompressionStream === 'function') {
    try {
      const input = new TextEncoder().encode(source)
      const cs = new CompressionStream('deflate-raw')
      const writer = cs.writable.getWriter()
      const writePromise = writer.write(input).then(() => writer.close())
      const reader = cs.readable.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          chunks.push(value)
          total += value.byteLength
        }
      }
      await writePromise
      const combined = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        combined.set(chunk, offset)
        offset += chunk.byteLength
      }
      if (combined.byteLength > 0) {
        return encodePlantUmlBytes(combined)
      }
    } catch {
      // Fall through to deterministic stored-block deflate encoder
    }
  }
  return encodePlantUmlSyncFallback(source)
}

export function buildPlantUmlUrl(serverUrl: string, encoded: string): string {
  const base = (serverUrl || DEFAULT_PLANTUML_SERVER).trim().replace(/\/+$/, '') || DEFAULT_PLANTUML_SERVER
  return `${base}/svg/${encoded}`
}

/**
 * Parses an SVG string with `DOMParser` (`image/svg+xml`) and strips active
 * script elements, inline event handlers, and unsafe URI attributes before
 * importing the sanitized node tree into `doc`.
 */
export function parseSanitizedSvgElement(svgMarkup: string, doc: Document): Element | null {
  if (typeof DOMParser === 'undefined') return null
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
  return doc.importNode(root, true)
}

let mermaidSeq = 0
let mermaidRenderQueue: Promise<unknown> = Promise.resolve()

const defaultRenderMermaid = async(code: string, theme: 'default' | 'dark'): Promise<string> => {
  const run = async(): Promise<string> => {
    const mod = await import('mermaid')
    const mermaid = (
      mod as {
        default?: {
          initialize?: (cfg: Record<string, unknown>) => void
          render: (id: string, src: string) => Promise<{ svg: string }>
        }
      }
    ).default
    if (!mermaid || typeof mermaid.render !== 'function') return ''
    mermaid.initialize?.({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      darkMode: theme === 'dark',
      theme
    })
    mermaidSeq += 1
    const id = `iv-host-diagram-${mermaidSeq}`
    try {
      const res = await mermaid.render(id, code)
      return res?.svg ?? ''
    } catch (err) {
      if (typeof document !== 'undefined') {
        document.getElementById(`d${id}`)?.remove()
      }
      throw err
    }
  }
  const next = mermaidRenderQueue.then(run, run)
  mermaidRenderQueue = next.catch(() => {})
  return next
}

const ensureHiddenSourceContainer = (blockEl: HTMLElement, doc: Document): HTMLDivElement => {
  let hidden = blockEl.querySelector(':scope > .mu-diagram-container') as HTMLDivElement | null
  if (!hidden) {
    hidden = doc.createElement('div')
    hidden.className = 'mu-diagram-container'
    hidden.setAttribute('aria-hidden', 'true')
    blockEl.appendChild(hidden)
  }
  hidden.style.overflow = 'hidden'
  hidden.style.height = '0px'
  hidden.style.margin = '0'
  hidden.style.padding = '0'
  hidden.style.border = '0'
  hidden.style.pointerEvents = 'none'
  return hidden
}

const stampPlaceholderAttachedAt = (preview: Element): void => {
  if (preview.getAttribute('data-diagram-placeholder-attached-at')) return
  const attachedAt =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now()
  preview.setAttribute('data-diagram-placeholder-attached-at', String(attachedAt))
}

const ensurePreviewContainer = (blockEl: HTMLElement, doc: Document): HTMLDivElement => {
  let preview = blockEl.querySelector(':scope > .mu-diagram-preview') as HTMLDivElement | null
  if (!preview) {
    preview = doc.createElement('div')
    preview.className = 'mu-diagram-preview'
    preview.setAttribute('contenteditable', 'false')
    stampPlaceholderAttachedAt(preview)
    blockEl.appendChild(preview)
  } else {
    stampPlaceholderAttachedAt(preview)
  }
  return preview
}

const setDiagramPending = (blockEl: HTMLElement, preview: Element, pending: boolean): void => {
  if (pending) {
    blockEl.setAttribute('data-diagram-pending', 'true')
    preview.setAttribute('data-diagram-pending', 'true')
  } else {
    blockEl.removeAttribute('data-diagram-pending')
    preview.removeAttribute('data-diagram-pending')
  }
}

const getLruEntry = <V>(cache: Map<string, V>, key: string): V | undefined => {
  if (!cache.has(key)) return undefined
  const value = cache.get(key) as V
  cache.delete(key)
  cache.set(key, value)
  return value
}

const setLruEntry = <V>(cache: Map<string, V>, key: string, value: V, maxEntries: number): void => {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

const parseSvgAttributeHeight = (svg: Element): number => {
  const heightAttr = svg.getAttribute('height')?.trim() ?? ''
  if (heightAttr && !heightAttr.endsWith('%')) {
    const parsed = Number.parseFloat(heightAttr)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  const viewBox = svg.getAttribute('viewBox')?.trim() ?? ''
  if (viewBox) {
    const parts = viewBox.split(/[\s,]+/)
    if (parts.length === 4) {
      const vbHeight = Number.parseFloat(parts[3])
      if (Number.isFinite(vbHeight) && vbHeight > 0) return vbHeight
    }
  }
  return 0
}

const measureRenderedDiagramHeight = (
  preview: HTMLElement,
  svg: Element,
  containerWidth: number
): number => {
  const svgRect = typeof svg.getBoundingClientRect === 'function' ? svg.getBoundingClientRect().height : 0
  if (Number.isFinite(svgRect) && svgRect > 0) {
    return Math.round(svgRect)
  }
  const vb = parseSvgViewBoxSize(svg)
  const previewWidth =
    typeof preview.getBoundingClientRect === 'function' ? preview.getBoundingClientRect().width : 0
  const effectiveWidth = previewWidth > 0 ? previewWidth : containerWidth
  if (vb.width > 0 && vb.height > 0 && effectiveWidth > 0 && vb.width > effectiveWidth) {
    return Math.round(effectiveWidth * (vb.height / vb.width))
  }
  const attrHeight = parseSvgAttributeHeight(svg)
  if (Number.isFinite(attrHeight) && attrHeight > 0) {
    return Math.round(attrHeight)
  }
  const previewRect = typeof preview.getBoundingClientRect === 'function' ? preview.getBoundingClientRect().height : 0
  return Number.isFinite(previewRect) && previewRect > 0 ? Math.round(previewRect) : 0
}

const parsePositivePx = (raw: string | null): number => {
  if (!raw) return 0
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith('%')) return 0
  const match = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmed)
  if (!match) return 0
  const value = Number.parseFloat(match[1])
  return Number.isFinite(value) && value > 0 ? value : 0
}

const parseSvgViewBoxSize = (svg: Element): { width: number; height: number } => {
  const raw = svg.getAttribute('viewBox') ?? svg.getAttribute('viewbox')
  if (!raw) return { width: 0, height: 0 }
  const parts = raw.trim().split(/[\s,]+/)
  if (parts.length !== 4) return { width: 0, height: 0 }
  const width = Number.parseFloat(parts[2])
  const height = Number.parseFloat(parts[3])
  return {
    width: Number.isFinite(width) && width > 0 ? width : 0,
    height: Number.isFinite(height) && height > 0 ? height : 0
  }
}

const serializeSanitizedSvg = (svg: Element): string => {
  if (typeof XMLSerializer !== 'undefined') {
    return new XMLSerializer().serializeToString(svg)
  }
  return svg.outerHTML ?? ''
}

/**
 * Serializes an SVG element for standalone `data:image/svg+xml` usage in `<img>`
 * (e.g. `ImageLightbox`). Mermaid often emits `width="100%"` with no `height`,
 * which collapses to 0×0 inside an auto-sized flex `<img>` container unless
 * explicit positive pixel `width`/`height` attributes and `xmlns` are written.
 */
const serializeZoomSvg = (svg: Element): string => {
  const clone = svg.cloneNode(true) as Element
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  }

  let width = parsePositivePx(svg.getAttribute('width'))
  let height = parsePositivePx(svg.getAttribute('height'))

  if (width <= 0 || height <= 0) {
    const vb = parseSvgViewBoxSize(svg)
    if (vb.width > 0 && vb.height > 0) {
      if (width > 0 && height <= 0) {
        height = width * (vb.height / vb.width)
      } else if (height > 0 && width <= 0) {
        width = height * (vb.width / vb.height)
      } else {
        width = vb.width
        height = vb.height
      }
    }
  }

  if (width <= 0 || height <= 0) {
    const rect =
      typeof svg.getBoundingClientRect === 'function' ? svg.getBoundingClientRect() : null
    if (rect) {
      if (width <= 0 && Number.isFinite(rect.width) && rect.width > 0) width = rect.width
      if (height <= 0 && Number.isFinite(rect.height) && rect.height > 0) height = rect.height
    }
  }

  if (width > 0 && height > 0) {
    clone.setAttribute('width', String(Math.ceil(width)))
    clone.setAttribute('height', String(Math.ceil(height)))
    const rawStyle = clone.getAttribute('style')
    if (rawStyle) {
      const kept = rawStyle
        .split(';')
        .map((decl) => decl.trim())
        .filter((decl) => {
          if (!decl) return false
          const colonIdx = decl.indexOf(':')
          if (colonIdx === -1) return true
          const prop = decl.slice(0, colonIdx).trim().toLowerCase()
          return prop !== 'width' && prop !== 'height'
        })
      if (kept.length > 0) {
        clone.setAttribute('style', `${kept.join('; ')};`)
      } else {
        clone.removeAttribute('style')
      }
    }
  }

  return serializeSanitizedSvg(clone)
}

const readContainerContentWidth = (container: HTMLElement): number => {
  const rectWidth =
    typeof container.getBoundingClientRect === 'function' ? container.getBoundingClientRect().width : 0
  return Math.max(0, Math.round(rectWidth || container.clientWidth || 0))
}

export function attachInkivayaDiagramTools(
  options: InkivayaDiagramToolsOptions
): InkivayaDiagramToolsHandle {
  const {
    container,
    getPlantumlServer,
    getMermaidTheme,
    isReadOnly,
    renderMermaid = defaultRenderMermaid,
    onDiagramSettled,
    onDiagramZoom,
    onRequestFocusBlock,
    onDeleteBlock,
    onOpenLanguagePicker,
    onNotify,
    onExportDiagram
  } = options

  const heightCache = options.heightCache ?? new Map<string, number>()
  const svgCache = options.svgCache ?? new Map<string, string>()

  const doc = container.ownerDocument ?? document
  ensureDiagramStyles(doc)
  container.setAttribute('data-diagram-renderer', 'active')

  const CLICK_EDIT_DELAY_MS = 220
  const ZOOM_STEP = 0.25
  const MIN_ZOOM = 0.25
  const MAX_ZOOM = 3
  const SVG_NS = 'http://www.w3.org/2000/svg'
  let disposed = false
  let isMutating = false
  let generation = 0
  let editingBlock: HTMLElement | null = null
  let editingBlockId: string | null = null
  let pendingEditTimer: ReturnType<typeof setTimeout> | null = null
  let pendingEditBlock: HTMLElement | null = null
  let toastEl: HTMLDivElement | null = null
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  let lightboxEl: HTMLDivElement | null = null
  const renderedSignatureByBlock = new WeakMap<HTMLElement, string>()
  const inFlightByBlock = new WeakMap<HTMLElement, { sig: string; gen: number }>()
  const zoomByBlock = new WeakMap<HTMLElement, number>()
  const mountedToolbars = new Set<HTMLElement>()
  const copyTimers = new Set<ReturnType<typeof setTimeout>>()

  const markUiChrome = (el: HTMLElement): void => {
    el.setAttribute('data-inkiva-ui-chrome', 'true')
    el.setAttribute('data-inkiva-print-hide', 'true')
  }

  const showToast = (type: 'success' | 'warning' | 'error', message: string): void => {
    onNotify?.({ type, message })
    if (disposed) return
    if (toastTimer !== null) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    if (!toastEl) {
      toastEl = doc.createElement('div')
      toastEl.className = 'mu-diagram-toast'
      toastEl.setAttribute('role', 'status')
      toastEl.setAttribute('aria-live', 'polite')
      markUiChrome(toastEl)
      doc.body.appendChild(toastEl)
    }
    toastEl.classList.toggle('is-error', type === 'error')
    toastEl.textContent = message
    toastTimer = setTimeout(() => {
      toastTimer = null
      toastEl?.remove()
      toastEl = null
    }, 2600)
  }

  const closeFallbackLightbox = (): void => {
    if (!lightboxEl) return
    lightboxEl.remove()
    lightboxEl = null
  }

  const openFallbackLightbox = (payload: DiagramZoomPayload): void => {
    closeFallbackLightbox()
    if (disposed) return
    const overlay = doc.createElement('div')
    overlay.className = 'mu-diagram-lightbox'
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('aria-label', payload.alt)
    markUiChrome(overlay)

    const panel = doc.createElement('div')
    panel.className = 'mu-diagram-lightbox-panel'
    const closeBtn = doc.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'mu-diagram-lightbox-close'
    closeBtn.setAttribute('aria-label', 'Close preview')
    closeBtn.textContent = '×'
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      closeFallbackLightbox()
    })

    const img = doc.createElement('img')
    img.className = 'mu-diagram-lightbox-img'
    img.setAttribute('src', payload.src)
    img.setAttribute('alt', payload.alt)
    img.draggable = false

    panel.append(closeBtn, img)
    overlay.appendChild(panel)
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) closeFallbackLightbox()
    })
    doc.body.appendChild(overlay)
    lightboxEl = overlay
  }

  const createToolbarIcon = (pathD: string): SVGSVGElement => {
    const svg = doc.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 16 16')
    svg.setAttribute('width', '13')
    svg.setAttribute('height', '13')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.5')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    svg.setAttribute('aria-hidden', 'true')
    const p = doc.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', pathD)
    svg.appendChild(p)
    return svg
  }

  const applyBlockZoom = (blockEl: HTMLElement, nextZoom: number): void => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100))
    zoomByBlock.set(blockEl, clamped)
    const media = blockEl.querySelector('.mu-diagram-preview svg, .mu-diagram-preview img') as HTMLElement | SVGElement | null
    if (media) {
      if (media.style) {
        if (Math.abs(clamped - 1) < 0.001) {
          media.style.transform = ''
          media.style.transformOrigin = ''
        } else {
          media.style.transformOrigin = 'top center'
          media.style.transform = `scale(${clamped})`
        }
      } else if (Math.abs(clamped - 1) < 0.001) {
        media.removeAttribute('style')
      } else {
        media.setAttribute('style', `transform-origin: top center; transform: scale(${clamped});`)
      }
    }
    const pctEl = blockEl.querySelector(':scope > .mu-diagram-toolbar [data-role="zoom-percent"]')
    const label = `${Math.round(clamped * 100)}%`
    if (pctEl && pctEl.textContent !== label) {
      const prevMutating = isMutating
      isMutating = true
      try {
        pctEl.textContent = label
      } finally {
        observer?.takeRecords()
        isMutating = prevMutating
      }
    }
  }

  const triggerDownloadBlob = (blob: Blob, filename: string): void => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new Error('Download URL API unavailable')
    }
    const url = URL.createObjectURL(blob)
    try {
      const a = doc.createElement('a')
      a.href = url
      a.download = filename
      a.style.display = 'none'
      doc.body.appendChild(a)
      a.click()
      a.remove()
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }

  const runDiagramExport = async(blockEl: HTMLElement, format: 'svg' | 'png'): Promise<void> => {
    const lang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase() || 'diagram'
    const code = readDiagramBody(blockEl)
    const preview = blockEl.querySelector(':scope > .mu-diagram-preview')
    const svg = preview?.querySelector('svg') ?? null
    const img = preview?.querySelector('img') ?? null
    const svgMarkup = svg ? serializeZoomSvg(svg) : undefined
    const imageUrl = img?.getAttribute('src')?.trim() || undefined

    try {
      if (onExportDiagram) {
        await onExportDiagram({ format, lang, code, svgMarkup, imageUrl })
        showToast('success', `已导出 ${format.toUpperCase()}`)
        return
      }
      if (format === 'svg') {
        if (svgMarkup) {
          triggerDownloadBlob(new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }), `${lang}-diagram.svg`)
          showToast('success', '已导出 SVG')
          return
        }
        if (imageUrl) {
          const resp = await fetch(imageUrl)
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
          triggerDownloadBlob(await resp.blob(), `${lang}-diagram.svg`)
          showToast('success', '已导出 SVG')
          return
        }
        throw new Error('No SVG preview available')
      }
      // PNG rasterization from SVG or image
      const src = svgMarkup
        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`
        : imageUrl
      if (!src) throw new Error('No diagram preview available')
      const bitmapImg = new Image()
      bitmapImg.crossOrigin = 'anonymous'
      await new Promise<void>((resolve, reject) => {
        bitmapImg.onload = () => resolve()
        bitmapImg.onerror = () => reject(new Error('Image load failed'))
        bitmapImg.src = src
      })
      const w = Math.max(1, bitmapImg.naturalWidth || 800)
      const h = Math.max(1, bitmapImg.naturalHeight || 600)
      const canvas = doc.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas 2D context unavailable')
      ctx.drawImage(bitmapImg, 0, 0, w, h)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
      })
      triggerDownloadBlob(blob, `${lang}-diagram.png`)
      showToast('success', '已导出 PNG')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err ?? '导出失败')
      showToast('error', `导出 ${format.toUpperCase()} 失败：${msg}`)
    }
  }

  const syncToolbarReadOnly = (toolbar: HTMLElement): void => {
    const readOnly = Boolean(isReadOnly?.())
    const editBtn = toolbar.querySelector('[data-action="edit"]') as HTMLElement | null
    const deleteBtn = toolbar.querySelector('[data-action="delete"]') as HTMLElement | null
    const langBtn = toolbar.querySelector('[data-action="lang-picker"]') as HTMLButtonElement | null
    const langSep = toolbar.querySelector('[data-role="lang-sep"]') as HTMLElement | null
    const deleteSep = toolbar.querySelector('[data-role="delete-sep"]') as HTMLElement | null
    if (editBtn) editBtn.hidden = readOnly
    if (deleteBtn) deleteBtn.hidden = readOnly
    if (langBtn) {
      langBtn.hidden = readOnly
      langBtn.disabled = readOnly
      langBtn.setAttribute('aria-disabled', String(readOnly))
    }
    if (langSep) langSep.hidden = readOnly
    if (deleteSep) deleteSep.hidden = readOnly
  }

  const ensurePreviewToolbar = (blockEl: HTMLElement): void => {
    if (disposed || !blockEl.isConnected) return
    if (blockEl.querySelector('.mu-diagram-error') || blockEl.classList.contains('mu-diagram-error-state')) {
      blockEl.querySelector(':scope > .mu-diagram-toolbar')?.remove()
      return
    }
    const preview = blockEl.querySelector(':scope > .mu-diagram-preview')
    if (!preview || !preview.querySelector('svg, img')) return
    const existing = blockEl.querySelector(':scope > .mu-diagram-toolbar') as HTMLElement | null
    if (existing) {
      const currentLang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase() || 'mermaid'
      const langLabelEl = existing.querySelector('[data-action="lang-picker"] span')
      if (langLabelEl && langLabelEl.textContent !== currentLang) {
        const prevMutating = isMutating
        isMutating = true
        try {
          langLabelEl.textContent = currentLang
        } finally {
          observer?.takeRecords()
          isMutating = prevMutating
        }
      }
      syncToolbarReadOnly(existing)
      applyBlockZoom(blockEl, zoomByBlock.get(blockEl) ?? 1)
      return
    }

    const toolbar = doc.createElement('div')
    toolbar.className = 'mu-diagram-toolbar'
    toolbar.setAttribute('role', 'toolbar')
    toolbar.setAttribute('aria-label', 'Diagram preview actions')
    toolbar.setAttribute('contenteditable', 'false')
    markUiChrome(toolbar)
    toolbar.addEventListener('keydown', (ev) => {
      const key = (ev as KeyboardEvent).key
      if (key === 'Enter' || key === ' ' || key === 'Backspace' || key === 'Delete' || key === 'Tab') {
        // Keep native button activation (do not preventDefault) while blocking editor keydown capture
        ev.stopPropagation()
      }
    })

    const makeBtn = (
      action: string,
      title: string,
      content: Node | string,
      onClick: (btn: HTMLButtonElement) => void,
      extraClass?: string
    ): HTMLButtonElement => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = extraClass ? `mu-diagram-toolbar-btn ${extraClass}` : 'mu-diagram-toolbar-btn'
      btn.setAttribute('data-action', action)
      btn.setAttribute('title', title)
      btn.setAttribute('aria-label', title)
      if (typeof content === 'string') {
        btn.textContent = content
      } else {
        btn.appendChild(content)
      }
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
      })
      btn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        if (disposed || !blockEl.isConnected) return
        onClick(btn)
      })
      return btn
    }

    const makeSep = (role?: string): HTMLSpanElement => {
      const sep = doc.createElement('span')
      sep.className = 'mu-diagram-toolbar-sep'
      sep.setAttribute('aria-hidden', 'true')
      if (role) sep.setAttribute('data-role', role)
      return sep
    }

    const lang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase() || 'mermaid'
    const langBtnLabel = doc.createElement('span')
    langBtnLabel.textContent = lang
    const langBtnContent = doc.createDocumentFragment()
    langBtnContent.append(langBtnLabel, createToolbarIcon('M4.5 6.25 8 9.75l3.5-3.5'))
    const langBtn = makeBtn(
      'lang-picker',
      '切换图表或代码语言',
      langBtnContent,
      (btn) => {
        if (isReadOnly?.()) return
        if (onOpenLanguagePicker) {
          onOpenLanguagePicker(blockEl, btn)
        } else {
          enterEditMode(blockEl)
        }
      },
      'mu-diagram-lang-pill'
    )
    langBtn.setAttribute('aria-haspopup', 'dialog')
    langBtn.setAttribute('aria-expanded', 'false')

    const editBtn = makeBtn(
      'edit',
      '编辑源码',
      createToolbarIcon('M11.2 2.8a1.6 1.6 0 0 1 2.2 2.2L5.5 13l-3 .7.7-3 8-7.9Z'),
      () => {
        if (isReadOnly?.()) return
        enterEditMode(blockEl)
      }
    )

    const copyBtn = makeBtn(
      'copy',
      '复制源码',
      createToolbarIcon('M5.5 5.5h7v8h-7zM3.5 10.5v-7h7'),
      (btn) => {
        const src = readDiagramBody(blockEl)
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
        if (!clipboard || typeof clipboard.writeText !== 'function') {
          showToast('error', '复制图表源码失败')
          return
        }
        void Promise.resolve(clipboard.writeText(src))
          .then(() => {
            if (disposed) return
            btn.classList.add('is-copied')
            btn.setAttribute('title', '已复制')
            btn.setAttribute('aria-label', '已复制')
            showToast('success', '已复制图表源码')
            const t = setTimeout(() => {
              copyTimers.delete(t)
              btn.classList.remove('is-copied')
              btn.setAttribute('title', '复制源码')
              btn.setAttribute('aria-label', '复制源码')
            }, 1500)
            copyTimers.add(t)
          })
          .catch(() => {
            showToast('error', '复制图表源码失败')
          })
      }
    )

    const zoomOutBtn = makeBtn('zoom-out', '缩小视图', '−', () => {
      applyBlockZoom(blockEl, (zoomByBlock.get(blockEl) ?? 1) - ZOOM_STEP)
    })
    const zoomPct = doc.createElement('span')
    zoomPct.className = 'mu-diagram-zoom-percent'
    zoomPct.setAttribute('data-role', 'zoom-percent')
    zoomPct.textContent = `${Math.round((zoomByBlock.get(blockEl) ?? 1) * 100)}%`
    const zoomInBtn = makeBtn('zoom-in', '放大视图', '+', () => {
      applyBlockZoom(blockEl, (zoomByBlock.get(blockEl) ?? 1) + ZOOM_STEP)
    })
    const zoomResetBtn = makeBtn('zoom-reset', '重置缩放 (100%)', '1:1', () => {
      applyBlockZoom(blockEl, 1)
    })

    const fullscreenBtn = makeBtn(
      'fullscreen',
      '全屏预览',
      createToolbarIcon('M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10'),
      () => {
        const currentPreview = blockEl.querySelector(':scope > .mu-diagram-preview')
        if (!currentPreview) return
        const payload = resolveDiagramZoomPayload(currentPreview)
        if (!payload) return
        let handled = false
        if (onDiagramZoom) {
          onDiagramZoom(payload)
          handled = true
        }
        if (typeof CustomEvent === 'function') {
          const ev = new CustomEvent(INKIVAYA_DIAGRAM_ZOOM_EVENT, {
            bubbles: true,
            cancelable: true,
            detail: payload
          })
          container.dispatchEvent(ev)
          if (ev.defaultPrevented) handled = true
        }
        if (!handled) {
          openFallbackLightbox(payload)
        }
      }
    )

    const exportSvgBtn = makeBtn('export-svg', '导出 SVG', 'SVG', () => {
      void runDiagramExport(blockEl, 'svg')
    })
    const exportPngBtn = makeBtn('export-png', '导出 PNG', 'PNG', () => {
      void runDiagramExport(blockEl, 'png')
    })

    const deleteBtn = makeBtn(
      'delete',
      '删除图表块',
      createToolbarIcon('M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 8.5a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.5'),
      () => {
        if (isReadOnly?.()) return
        const rawIndex = blockEl.getAttribute('data-block-index')
        const blockIndex = rawIndex !== null ? Number.parseInt(rawIndex, 10) : -1
        onDeleteBlock?.(blockEl, Number.isInteger(blockIndex) ? blockIndex : -1)
      },
      'is-danger'
    )

    toolbar.append(
      langBtn,
      makeSep('lang-sep'),
      editBtn,
      copyBtn,
      makeSep(),
      zoomOutBtn,
      zoomPct,
      zoomInBtn,
      zoomResetBtn,
      makeSep(),
      fullscreenBtn,
      makeSep(),
      exportSvgBtn,
      exportPngBtn,
      makeSep('delete-sep'),
      deleteBtn
    )

    syncToolbarReadOnly(toolbar)
    isMutating = true
    try {
      blockEl.appendChild(toolbar)
      mountedToolbars.add(toolbar)
      applyBlockZoom(blockEl, zoomByBlock.get(blockEl) ?? 1)
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const clearPendingEditTimer = (): void => {
    if (pendingEditTimer !== null) {
      clearTimeout(pendingEditTimer)
      pendingEditTimer = null
    }
    pendingEditBlock = null
  }

  const isEditingDiagramBlock = (blockEl: HTMLElement): boolean => {
    if (blockEl === editingBlock || blockEl.classList.contains('mu-diagram-editing')) {
      return true
    }
    if (editingBlockId !== null) {
      return blockEl.getAttribute('data-block-id') === editingBlockId
    }
    return false
  }

  const hasSettledDiagram = (blockEl: HTMLElement): boolean =>
    Boolean(blockEl.querySelector('.mu-diagram-preview svg, .mu-diagram-preview img')) &&
    !blockEl.querySelector('.mu-diagram-error') &&
    !blockEl.classList.contains('mu-diagram-error-state')

  const syncDiagramBlockStateClasses = (blockEl: HTMLElement): void => {
    if (isEditingDiagramBlock(blockEl)) {
      editingBlock = blockEl
      const bid = blockEl.getAttribute('data-block-id')
      if (bid !== null) editingBlockId = bid
      blockEl.classList.add('mu-diagram-editing')
      blockEl.classList.remove('mu-diagram-preview-only')
    } else {
      blockEl.classList.add('mu-diagram-preview-only')
    }
  }

  const getHeightKey = (lang: string, code: string): string =>
    computeDiagramHeightCacheKey(lang, code, readContainerContentWidth(container))

  const applyCachedHeight = (preview: HTMLElement, lang: string, code: string): number | undefined => {
    const cached = getLruEntry(heightCache, getHeightKey(lang, code))
    if (cached !== undefined && cached > 0) {
      preview.style.minHeight = `${cached}px`
    }
    return cached
  }

  const readDiagramBody = (blockEl: HTMLElement): string => {
    const bodyEl = blockEl.querySelector('[data-code-body="true"], .mu-codeblock-content, .mu-code')
    return (bodyEl?.textContent ?? '').replace(/\r\n/g, '\n').trim()
  }

  const renderErrorState = (blockEl: HTMLElement, reason: string): void => {
    isMutating = true
    try {
      const preview = ensurePreviewContainer(blockEl, doc)
      while (preview.firstChild) preview.removeChild(preview.firstChild)
      const card = doc.createElement('div')
      card.className = 'mu-diagram-error'
      card.setAttribute('role', 'alert')

      const title = doc.createElement('div')
      title.textContent = 'Diagram failed to render'

      const detail = doc.createElement('div')
      detail.className = 'mu-diagram-error-detail'
      detail.textContent = reason.slice(0, 400)

      const retryBtn = doc.createElement('button')
      retryBtn.type = 'button'
      retryBtn.className = 'mu-diagram-error-retry'
      retryBtn.textContent = 'Retry'
      retryBtn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        if (disposed || !blockEl.isConnected) return
        renderBlock(blockEl, true, true)
      })

      card.append(title, detail, retryBtn)
      preview.appendChild(card)
      preview.style.minHeight = ''
      setDiagramPending(blockEl, preview, false)
      blockEl.classList.remove('mu-diagram-preview-only')
      blockEl.classList.add('mu-diagram-error-state')
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const commitMermaidSvg = (
    blockEl: HTMLElement,
    code: string,
    safeSvg: Element
  ): void => {
    isMutating = true
    try {
      ensureHiddenSourceContainer(blockEl, doc)
      const preview = ensurePreviewContainer(blockEl, doc)
      while (preview.firstChild) preview.removeChild(preview.firstChild)
      preview.appendChild(safeSvg)
      const measured = measureRenderedDiagramHeight(preview, safeSvg, readContainerContentWidth(container))
      if (measured > 0) {
        setLruEntry(heightCache, getHeightKey('mermaid', code), measured, MAX_DIAGRAM_HEIGHT_CACHE_ENTRIES)
      }
      preview.style.minHeight = ''
      setDiagramPending(blockEl, preview, false)
      blockEl.classList.remove('mu-diagram-error-state')
      syncDiagramBlockStateClasses(blockEl)
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
    ensurePreviewToolbar(blockEl)
  }

  const tryRestoreCachedMermaidSvg = (
    blockEl: HTMLElement,
    code: string,
    theme: 'default' | 'dark',
    stampRenderStart: boolean
  ): boolean => {
    const sig = `mermaid:${theme}:${code}`
    const cachedSvg = getLruEntry(svgCache, sig)
    if (!cachedSvg) return false
    const safeCachedSvg = parseSanitizedSvgElement(cachedSvg, doc)
    if (!safeCachedSvg) return false
    renderedSignatureByBlock.set(blockEl, sig)
    inFlightByBlock.delete(blockEl)
    isMutating = true
    try {
      const preview = ensurePreviewContainer(blockEl, doc)
      applyCachedHeight(preview, 'mermaid', code)
      if (stampRenderStart && !preview.getAttribute('data-diagram-first-render-start')) {
        const startTs =
          typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now()
        preview.setAttribute('data-diagram-first-render-start', String(startTs))
      }
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
    commitMermaidSvg(blockEl, code, safeCachedSvg)
    return true
  }

  const renderBlock = (blockEl: HTMLElement, force = false, bypassSvgCache = false): void => {
    if (disposed) return
    const lang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    if (lang !== 'mermaid' && lang !== 'plantuml') return
    const code = readDiagramBody(blockEl)
    if (!code) return

    blockEl.classList.add('mu-diagram-block')
    const theme = getMermaidTheme()
    const server = getPlantumlServer()
    const sig = lang === 'mermaid' ? `mermaid:${theme}:${code}` : `plantuml:${server}:${code}`

    if (
      !force &&
      renderedSignatureByBlock.get(blockEl) === sig &&
      (blockEl.querySelector('.mu-diagram-preview svg, .mu-diagram-preview img') ||
        blockEl.querySelector('.mu-diagram-error'))
    ) {
      return
    }
    const runGen = generation
    if (lang === 'mermaid' && !force) {
      const inFlight = inFlightByBlock.get(blockEl)
      if (inFlight && inFlight.sig === sig && inFlight.gen === runGen) {
        return
      }
    }
    renderedSignatureByBlock.set(blockEl, sig)

    // Fast 0ms synchronous restore on Mermaid SVG LRU cache hit (scroll-out / scroll-back)
    if (lang === 'mermaid' && !bypassSvgCache) {
      if (tryRestoreCachedMermaidSvg(blockEl, code, theme, true)) {
        onDiagramSettled?.()
        return
      }
    }

    isMutating = true
    try {
      const previewForStamp = ensurePreviewContainer(blockEl, doc)
      if (lang === 'mermaid') {
        applyCachedHeight(previewForStamp, 'mermaid', code)
        setDiagramPending(blockEl, previewForStamp, true)
      }
      if (!previewForStamp.getAttribute('data-diagram-first-render-start')) {
        const startTs =
          typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now()
        previewForStamp.setAttribute('data-diagram-first-render-start', String(startTs))
      }
    } finally {
      observer?.takeRecords()
      isMutating = false
    }

    const matchesCurrentDiagramBlock = (): boolean => {
      const currentLang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
      return currentLang === lang && readDiagramBody(blockEl) === code
    }

    if (lang === 'mermaid') {
      const inFlightToken = { sig, gen: runGen }
      inFlightByBlock.set(blockEl, inFlightToken)
      const clearInFlight = (): void => {
        if (inFlightByBlock.get(blockEl) === inFlightToken) {
          inFlightByBlock.delete(blockEl)
        }
      }
      void Promise.resolve(renderMermaid(code, theme))
        .then((svgMarkup) => {
          clearInFlight()
          if (disposed || runGen !== generation || !blockEl.isConnected) return
          if (renderedSignatureByBlock.get(blockEl) !== sig) return
          if (!matchesCurrentDiagramBlock()) return
          const safeSvg = parseSanitizedSvgElement(svgMarkup, doc)
          if (!safeSvg) {
            renderErrorState(blockEl, 'Invalid or empty SVG output')
            onDiagramSettled?.()
            return
          }
          const sanitizedMarkup = serializeSanitizedSvg(safeSvg)
          if (sanitizedMarkup) {
            setLruEntry(svgCache, sig, sanitizedMarkup, MAX_MERMAID_SVG_CACHE_ENTRIES)
          }
          commitMermaidSvg(blockEl, code, safeSvg)
          onDiagramSettled?.()
        })
        .catch((err: unknown) => {
          clearInFlight()
          if (disposed || runGen !== generation || !blockEl.isConnected) return
          if (renderedSignatureByBlock.get(blockEl) !== sig) return
          if (!matchesCurrentDiagramBlock()) return
          const message =
            err instanceof Error ? err.message : String(err ?? 'Invalid Mermaid diagram syntax')
          renderErrorState(blockEl, message || 'Invalid Mermaid diagram syntax')
          onDiagramSettled?.()
        })
      return
    }

    // PlantUML: render immediately using deterministic sync URL or upgraded async deflate
    const setPlantumlImg = (encoded: string): void => {
      if (disposed || runGen !== generation || !blockEl.isConnected) return
      if (renderedSignatureByBlock.get(blockEl) !== sig) return
      if (!matchesCurrentDiagramBlock()) return
      const url = buildPlantUmlUrl(server, encoded)
      isMutating = true
      try {
        ensureHiddenSourceContainer(blockEl, doc)
        const preview = ensurePreviewContainer(blockEl, doc)
        while (preview.firstChild) preview.removeChild(preview.firstChild)
        const img = doc.createElement('img')
        img.setAttribute('src', url)
        img.setAttribute('alt', 'PlantUML diagram')
        img.draggable = false
        preview.appendChild(img)
        preview.style.minHeight = ''
        setDiagramPending(blockEl, preview, false)
        blockEl.classList.remove('mu-diagram-error-state')
        syncDiagramBlockStateClasses(blockEl)
      } finally {
        observer?.takeRecords()
        isMutating = false
      }
      ensurePreviewToolbar(blockEl)
      onDiagramSettled?.()
    }

    void encodePlantUmlAsync(code).then(setPlantumlImg)
  }

  let observer: MutationObserver | null = null
  let milestoneObserver: MutationObserver | null = null
  let appearanceObserver: MutationObserver | null = null
  let lastMermaidTheme: 'default' | 'dark' = getMermaidTheme()
  let deferredTimer: ReturnType<typeof setTimeout> | null = null
  let safetyTimer: ReturnType<typeof setTimeout> | null = null
  let pendingForce = false
  const EDITABLE_WAIT_SAFETY_MS = 10_000

  const clearDeferredTimers = (): void => {
    if (deferredTimer !== null) {
      clearTimeout(deferredTimer)
      deferredTimer = null
    }
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer)
      safetyTimer = null
    }
  }

  const DIAGRAM_BLOCK_SELECTOR = '.mu-fenced-code[data-code-lang]'

  const isBuiltinDiagramLang = (blockEl: Element): boolean => {
    const lang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    return lang === 'mermaid' || lang === 'plantuml'
  }

  const isDiagramLang = (blockEl: Element): boolean => {
    const lang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    if (!lang) return false
    return getRegisteredDiagramLanguages().includes(lang)
  }

  const pruneStaleEditingBlock = (): void => {
    if (!editingBlock) return
    if (!editingBlock.isConnected) {
      // Keep editingBlockId when a diagram is merely evicted by virtual scrolling
      // so remounting the same block preserves edit mode and height.
      editingBlock.classList.remove('mu-diagram-editing')
      editingBlock = null
      return
    }
    if (!isDiagramLang(editingBlock)) {
      editingBlock.classList.remove('mu-diagram-editing')
      editingBlock = null
      editingBlockId = null
    }
  }

  const exitEditMode = (blockEl: HTMLElement): void => {
    if (pendingEditBlock === blockEl) {
      clearPendingEditTimer()
    }
    blockEl.classList.remove('mu-diagram-editing')
    const bid = blockEl.getAttribute('data-block-id')
    if (editingBlock === blockEl || (editingBlockId !== null && bid === editingBlockId)) {
      editingBlock = null
      editingBlockId = null
    }
    if (blockEl.isConnected && isDiagramLang(blockEl) && hasSettledDiagram(blockEl)) {
      blockEl.classList.add('mu-diagram-preview-only')
    }
  }

  const enterEditMode = (blockEl: HTMLElement): void => {
    if (disposed || isReadOnly?.() || !blockEl.isConnected || !isDiagramLang(blockEl)) return
    pruneStaleEditingBlock()
    if (editingBlock && editingBlock !== blockEl) {
      exitEditMode(editingBlock)
    } else if (!editingBlock && editingBlockId !== null && blockEl.getAttribute('data-block-id') !== editingBlockId) {
      editingBlockId = null
    }
    isMutating = true
    try {
      editingBlock = blockEl
      editingBlockId = blockEl.getAttribute('data-block-id')
      blockEl.classList.add('mu-diagram-editing')
      blockEl.classList.remove('mu-diagram-preview-only')
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
    const rawIndex = blockEl.getAttribute('data-block-index')
    const blockIndex = rawIndex !== null ? Number.parseInt(rawIndex, 10) : Number.NaN
    if (onRequestFocusBlock && Number.isInteger(blockIndex) && blockIndex >= 0) {
      onRequestFocusBlock(blockIndex)
    } else {
      const codeEl = blockEl.querySelector('.mu-code') as HTMLElement | null
      codeEl?.focus?.()
    }
  }

  const unwrapDiagramBlock = (blockEl: HTMLElement): void => {
    if (pendingEditBlock === blockEl) {
      clearPendingEditTimer()
    }
    const bid = blockEl.getAttribute('data-block-id')
    if (editingBlock === blockEl || (editingBlockId !== null && bid === editingBlockId)) {
      editingBlock = null
      editingBlockId = null
    }
    renderedSignatureByBlock.delete(blockEl)
    inFlightByBlock.delete(blockEl)
    isMutating = true
    try {
      blockEl.classList.remove(
        'mu-diagram-block',
        'mu-diagram-editing',
        'mu-diagram-preview-only',
        'mu-diagram-error-state'
      )
      blockEl.removeAttribute('data-diagram-pending')
      blockEl.querySelector(':scope > .mu-diagram-preview')?.remove()
      blockEl.querySelector(':scope > .mu-diagram-container')?.remove()
      const toolbar = blockEl.querySelector(':scope > .mu-diagram-toolbar') as HTMLElement | null
      if (toolbar) {
        mountedToolbars.delete(toolbar)
        toolbar.remove()
      }
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const handleLanguageChanged = (blockEl: HTMLElement, nextLang: string, _prevLang: string): void => {
    if (disposed || isReadOnly?.() || !blockEl.isConnected) return
    const cleanNext = nextLang.trim().toLowerCase()
    if (!getRegisteredDiagramLanguages().includes(cleanNext)) {
      unwrapDiagramBlock(blockEl)
      return
    }
    // Switching from regular code (or another diagram) into Mermaid/PlantUML keeps edit mode open
    // and mounts/updates the preview dock seamlessly below the source.
    if (editingBlock && editingBlock !== blockEl) {
      exitEditMode(editingBlock)
    }
    isMutating = true
    try {
      editingBlock = blockEl
      editingBlockId = blockEl.getAttribute('data-block-id')
      blockEl.classList.add('mu-diagram-block', 'mu-diagram-editing')
      blockEl.classList.remove('mu-diagram-preview-only')
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
    renderedSignatureByBlock.delete(blockEl)
    inFlightByBlock.delete(blockEl)
    renderBlock(blockEl, true)
  }

  const collectTouchedDiagramBlocks = (records: MutationRecord[]): HTMLElement[] => {
    const found = new Set<HTMLElement>()
    for (let r = 0; r < records.length; r++) {
      const record = records[r]
      if (record.type === 'attributes' && record.attributeName === 'data-code-lang') {
        const el = record.target as HTMLElement
        if (el.matches?.('.mu-fenced-code')) {
          if (isDiagramLang(el)) {
            found.add(el)
          } else if (
            el.classList.contains('mu-diagram-block') ||
            el.querySelector(':scope > .mu-diagram-preview') ||
            el.querySelector(':scope > .mu-diagram-container')
          ) {
            unwrapDiagramBlock(el)
          }
        }
        continue
      }
      if (record.type === 'childList') {
        const added = record.addedNodes
        for (let i = 0; i < added.length; i++) {
          const node = added[i]
          if (node.nodeType !== 1) continue
          const el = node as Element
          if (el.matches?.(DIAGRAM_BLOCK_SELECTOR) && isDiagramLang(el)) {
            found.add(el as HTMLElement)
          }
          const nested = el.querySelectorAll?.(DIAGRAM_BLOCK_SELECTOR)
          if (nested) {
            for (let j = 0; j < nested.length; j++) {
              if (isDiagramLang(nested[j])) found.add(nested[j] as HTMLElement)
            }
          }
        }
        const parent =
          record.target.nodeType === 1
            ? (record.target as Element)
            : record.target.parentElement
        if (parent?.closest?.('.mu-diagram-toolbar')) continue
        const ancestor = parent?.closest?.(DIAGRAM_BLOCK_SELECTOR)
        if (ancestor && container.contains(ancestor) && isDiagramLang(ancestor)) {
          found.add(ancestor as HTMLElement)
        }
      } else if (record.type === 'characterData') {
        const parent = record.target.parentElement
        if (parent?.closest?.('.mu-diagram-toolbar')) continue
        const ancestor = parent?.closest?.(DIAGRAM_BLOCK_SELECTOR)
        if (ancestor && container.contains(ancestor) && isDiagramLang(ancestor)) {
          found.add(ancestor as HTMLElement)
        }
      }
    }
    return Array.from(found)
  }

  const ensurePlaceholders = (candidates?: Iterable<HTMLElement>): void => {
    if (disposed || isMutating) return
    pruneStaleEditingBlock()
    const blocks = candidates
      ? Array.from(candidates)
      : (Array.from(container.querySelectorAll(DIAGRAM_BLOCK_SELECTOR)) as HTMLElement[])
    const theme = getMermaidTheme()
    let restoredCount = 0
    for (let i = 0; i < blocks.length; i++) {
      const blockEl = blocks[i]
      if (!isDiagramLang(blockEl)) continue
      const body = readDiagramBody(blockEl)
      if (!body) continue
      const lang = (blockEl.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
      const needsClass = !blockEl.classList.contains('mu-diagram-block')
      const existingPreview = blockEl.querySelector(':scope > .mu-diagram-preview') as HTMLElement | null
      const needsPreview = !existingPreview
      if (!needsClass && !needsPreview) continue
      if (lang === 'mermaid' && (!existingPreview || !existingPreview.querySelector('svg'))) {
        if (needsClass) {
          isMutating = true
          try {
            blockEl.classList.add('mu-diagram-block')
          } finally {
            observer?.takeRecords()
            isMutating = false
          }
        }
        if (tryRestoreCachedMermaidSvg(blockEl, body, theme, false)) {
          restoredCount += 1
          continue
        }
      }
      isMutating = true
      try {
        if (needsClass) blockEl.classList.add('mu-diagram-block')
        if (isEditingDiagramBlock(blockEl)) {
          editingBlock = blockEl
          const bid = blockEl.getAttribute('data-block-id')
          if (bid !== null) editingBlockId = bid
          blockEl.classList.add('mu-diagram-editing')
          blockEl.classList.remove('mu-diagram-preview-only')
        }
        const preview = needsPreview
          ? ensurePreviewContainer(blockEl, doc)
          : (blockEl.querySelector(':scope > .mu-diagram-preview') as HTMLElement | null)
        if (preview && lang === 'mermaid') {
          applyCachedHeight(preview, 'mermaid', body)
          if (!preview.querySelector('svg')) {
            setDiagramPending(blockEl, preview, true)
          }
        }
      } finally {
        observer?.takeRecords()
        isMutating = false
      }
    }
    if (restoredCount > 0) {
      onDiagramSettled?.()
    }
  }

  const scan = (force = false): void => {
    if (disposed || isMutating) return
    const blocks = container.querySelectorAll('.mu-fenced-code[data-code-lang]')
    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i] as HTMLElement
      if (isBuiltinDiagramLang(el)) {
        renderBlock(el, force)
      }
      if (isDiagramLang(el) && el.querySelector(':scope > .mu-diagram-preview svg, :scope > .mu-diagram-preview img')) {
        ensurePreviewToolbar(el)
      }
    }
  }

  const isWaitingForEditableMilestone = (): boolean =>
    Boolean(container.dataset?.editorOpenStartAt && !container.dataset?.editorEditableAt)

  const scheduleAsyncScan = (force = false): void => {
    if (disposed) return
    pendingForce = pendingForce || force
    if (isWaitingForEditableMilestone()) {
      ensurePlaceholders()
      if (safetyTimer === null) {
        safetyTimer = setTimeout(() => {
          safetyTimer = null
          if (disposed) return
          const f = pendingForce
          pendingForce = false
          scan(f)
        }, EDITABLE_WAIT_SAFETY_MS)
      }
      return
    }
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer)
      safetyTimer = null
    }
    if (deferredTimer !== null) return
    deferredTimer = setTimeout(() => {
      deferredTimer = null
      if (disposed || isWaitingForEditableMilestone()) return
      const f = pendingForce
      pendingForce = false
      scan(f)
    }, 0)
  }

  const syncReadOnly = (): void => {
    if (disposed) return
    const readOnly = Boolean(isReadOnly?.())
    if (readOnly) {
      clearPendingEditTimer()
      if (editingBlock) {
        exitEditMode(editingBlock)
      }
      editingBlockId = null
    }
    for (const tb of mountedToolbars) {
      if (tb.isConnected) {
        syncToolbarReadOnly(tb)
      } else {
        mountedToolbars.delete(tb)
      }
    }
  }

  const resetEditState = (): void => {
    clearPendingEditTimer()
    editingBlockId = null
    const hasEditingBlock = editingBlock !== null
    const stale = !disposed ? container.querySelectorAll('.mu-diagram-editing') : null
    if (!hasEditingBlock && (!stale || stale.length === 0)) return
    isMutating = true
    try {
      if (editingBlock) {
        const prev = editingBlock
        editingBlock = null
        prev.classList.remove('mu-diagram-editing')
        if (prev.isConnected && isDiagramLang(prev) && hasSettledDiagram(prev)) {
          prev.classList.add('mu-diagram-preview-only')
        }
      }
      if (stale) {
        for (let i = 0; i < stale.length; i++) {
          const el = stale[i] as HTMLElement
          el.classList.remove('mu-diagram-editing')
          if (isDiagramLang(el) && hasSettledDiagram(el)) {
            el.classList.add('mu-diagram-preview-only')
          }
        }
      }
    } finally {
      observer?.takeRecords()
      isMutating = false
    }
  }

  const refresh = (): void => {
    if (disposed) return
    syncReadOnly()
    clearDeferredTimers()
    generation += 1
    if (isWaitingForEditableMilestone()) {
      ensurePlaceholders()
      scheduleAsyncScan(true)
      return
    }
    pendingForce = false
    scan(true)
  }

  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver((records) => {
      if (isMutating || disposed) return
      const touched = collectTouchedDiagramBlocks(records)
      if (touched.length === 0) return
      ensurePlaceholders(touched)
      scheduleAsyncScan(false)
    })
    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-code-lang']
    })

    milestoneObserver = new MutationObserver(() => {
      if (!disposed && !isWaitingForEditableMilestone()) {
        if (safetyTimer !== null) {
          clearTimeout(safetyTimer)
          safetyTimer = null
        }
        scheduleAsyncScan(false)
      }
    })
    milestoneObserver.observe(container, {
      attributes: true,
      attributeFilter: ['data-editor-editable-at']
    })

    if (doc.documentElement) {
      appearanceObserver = new MutationObserver(() => {
        if (disposed) return
        const nextTheme = getMermaidTheme()
        if (nextTheme !== lastMermaidTheme) {
          lastMermaidTheme = nextTheme
          refresh()
        }
      })
      appearanceObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['data-inkiva-appearance']
      })
    }
  }

  const resolveDiagramZoomPayload = (preview: Element): DiagramZoomPayload | null => {
    if (preview.querySelector('.mu-diagram-error')) return null
    const blockEl = preview.closest('.mu-diagram-block, .mu-fenced-code[data-code-lang]')
    const lang = (blockEl?.getAttribute('data-code-lang') ?? '').trim().toLowerCase()
    const svg = preview.querySelector('svg')
    if (svg) {
      const markup = serializeZoomSvg(svg)
      if (!markup) return null
      return {
        src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
        alt: lang === 'plantuml' ? 'PlantUML diagram' : 'Mermaid diagram',
        diagramType: lang === 'plantuml' ? 'plantuml' : 'mermaid'
      }
    }
    const img = preview.querySelector('img')
    if (img) {
      const src = img.getAttribute('src')?.trim() ?? ''
      if (!src) return null
      return {
        src,
        alt: img.getAttribute('alt') || 'PlantUML diagram',
        diagramType: lang === 'mermaid' ? 'mermaid' : 'plantuml'
      }
    }
    return null
  }

  const onPreviewClick = (event: Event): void => {
    if (disposed || isReadOnly?.()) return
    const target = event.target as Element | null
    if (!target) return
    if (target.closest?.('.mu-diagram-error, .mu-diagram-error-retry, .mu-diagram-toolbar')) return
    const preview = target.closest?.('.mu-diagram-preview')
    if (!preview || !container.contains(preview)) return
    const blockEl = preview.closest('.mu-diagram-block, .mu-fenced-code[data-code-lang]') as HTMLElement | null
    if (!blockEl || !container.contains(blockEl) || !isDiagramLang(blockEl)) return
    if (isEditingDiagramBlock(blockEl)) return
    if ((event as MouseEvent).detail >= 2) {
      clearPendingEditTimer()
      return
    }
    clearPendingEditTimer()
    pendingEditBlock = blockEl
    pendingEditTimer = setTimeout(() => {
      const targetBlock = pendingEditBlock
      pendingEditTimer = null
      pendingEditBlock = null
      if (disposed || !targetBlock) return
      enterEditMode(targetBlock)
    }, CLICK_EDIT_DELAY_MS)
  }

  const onPreviewDoubleClick = (event: Event): void => {
    if (disposed) return
    const target = event.target as Element | null
    const preview = target?.closest?.('.mu-diagram-preview')
    if (!preview || !container.contains(preview)) return
    clearPendingEditTimer()
    const payload = resolveDiagramZoomPayload(preview)
    if (!payload) return
    event.preventDefault?.()
    event.stopPropagation?.()
    onDiagramZoom?.(payload)
    if (typeof CustomEvent === 'function') {
      container.dispatchEvent(
        new CustomEvent(INKIVAYA_DIAGRAM_ZOOM_EVENT, {
          bubbles: true,
          detail: payload
        })
      )
    }
  }

  const onOutsidePointerDown = (event: Event): void => {
    if (disposed || (!editingBlock && editingBlockId === null)) return
    pruneStaleEditingBlock()
    if (!editingBlock) {
      const targetEl = (event.target as Node | null)?.nodeType === 1
        ? (event.target as Element)
        : (event.target as Node | null)?.parentElement
      if (!targetEl?.closest?.('.mu-lang-popover')) {
        editingBlockId = null
      }
      return
    }
    const target = event.target as Node | null
    if (target && editingBlock.contains(target)) return
    const targetEl = target?.nodeType === 1 ? (target as Element) : target?.parentElement
    if (targetEl?.closest?.('.mu-lang-popover')) return
    exitEditMode(editingBlock)
  }

  const onEscapeKeyDown = (event: Event): void => {
    if (disposed) return
    const ke = event as KeyboardEvent
    if (ke.key !== 'Escape') return
    if (lightboxEl) {
      closeFallbackLightbox()
      ke.preventDefault()
      ke.stopPropagation()
      return
    }
    if (ke.defaultPrevented) return
    if (!editingBlock && editingBlockId === null) return
    if (doc.querySelector('.mu-lang-popover.is-open')) return
    pruneStaleEditingBlock()
    if (!editingBlock) {
      editingBlockId = null
      return
    }
    const target = event.target as Node | null
    if (
      target === null ||
      target === doc ||
      target === doc.body ||
      target === doc.documentElement ||
      container.contains(target) ||
      editingBlock.contains(target)
    ) {
      exitEditMode(editingBlock)
    }
  }

  container.addEventListener('click', onPreviewClick)
  container.addEventListener('dblclick', onPreviewDoubleClick)
  doc.addEventListener('pointerdown', onOutsidePointerDown, true)
  doc.addEventListener('mousedown', onOutsidePointerDown, true)
  doc.addEventListener('keydown', onEscapeKeyDown, true)

  if (isWaitingForEditableMilestone()) {
    ensurePlaceholders()
    scheduleAsyncScan(false)
  } else {
    scan(false)
  }

  return {
    refresh,
    resetEditState,
    syncReadOnly,
    enterEditMode,
    exitEditMode,
    handleLanguageChanged,
    dispose: () => {
      if (disposed) return
      disposed = true
      generation += 1
      clearDeferredTimers()
      clearPendingEditTimer()
      closeFallbackLightbox()
      if (toastTimer !== null) {
        clearTimeout(toastTimer)
        toastTimer = null
      }
      toastEl?.remove()
      toastEl = null
      for (const t of copyTimers) clearTimeout(t)
      copyTimers.clear()
      for (const tb of mountedToolbars) tb.remove()
      mountedToolbars.clear()
      if (editingBlock) {
        editingBlock.classList.remove('mu-diagram-editing')
        editingBlock = null
      }
      editingBlockId = null
      container.removeAttribute('data-diagram-renderer')
      container.removeEventListener('click', onPreviewClick)
      container.removeEventListener('dblclick', onPreviewDoubleClick)
      doc.removeEventListener('pointerdown', onOutsidePointerDown, true)
      doc.removeEventListener('mousedown', onOutsidePointerDown, true)
      doc.removeEventListener('keydown', onEscapeKeyDown, true)
      observer?.disconnect()
      observer = null
      milestoneObserver?.disconnect()
      milestoneObserver = null
      appearanceObserver?.disconnect()
      appearanceObserver = null
    }
  }
}
