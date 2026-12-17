import type {
  WhiteboardCommand,
  WhiteboardDocument,
  WhiteboardElement,
  WhiteboardElementKind,
  WhiteboardLiveLinkAdapter,
  WhiteboardParseResult
} from '@shared/types/whiteboardHttp'

const DEFAULT_WIDTH = 960
const DEFAULT_HEIGHT = 640
const DEFAULT_GRID_SIZE = 16
const DEFAULT_STROKE = '#1f2937'
const DEFAULT_FILL = 'transparent'
const VALID_KINDS = new Set<WhiteboardElementKind>([
  'rect',
  'rounded-rect',
  'ellipse',
  'text',
  'arrow'
])

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function unescapeXml(value: string): string {
  return value
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
}

function cloneElement(el: WhiteboardElement): WhiteboardElement {
  return { ...el }
}

function cloneDocument(doc: WhiteboardDocument): WhiteboardDocument {
  return {
    schemaVersion: 1,
    width: doc.width,
    height: doc.height,
    gridSize: doc.gridSize,
    snapToGrid: doc.snapToGrid,
    elements: doc.elements.map(cloneElement)
  }
}

/**
 * Snap a coordinate or dimension to the configured whiteboard grid when enabled.
 */
export function snapToGrid(value: number, gridSize: number, enabled = true): number {
  if (!enabled || !Number.isFinite(gridSize) || gridSize <= 1) {
    return Math.round(value)
  }
  return Math.round(value / gridSize) * gridSize
}

function applySnap(element: WhiteboardElement, gridSize: number, enabled: boolean): WhiteboardElement {
  const next = cloneElement(element)
  next.x = snapToGrid(next.x, gridSize, enabled)
  next.y = snapToGrid(next.y, gridSize, enabled)
  next.width = snapToGrid(next.width, gridSize, enabled)
  next.height = snapToGrid(next.height, gridSize, enabled)
  if (typeof next.x2 === 'number') {
    next.x2 = snapToGrid(next.x2, gridSize, enabled)
  }
  if (typeof next.y2 === 'number') {
    next.y2 = snapToGrid(next.y2, gridSize, enabled)
  }
  return next
}

/**
 * Construct a clean initial BL-117 whiteboard document.
 */
export function createWhiteboardDocument(options?: {
  width?: number
  height?: number
  gridSize?: number
  snapToGrid?: boolean
  elements?: WhiteboardElement[]
}): WhiteboardDocument {
  const gridSize = options?.gridSize ?? DEFAULT_GRID_SIZE
  const snap = options?.snapToGrid ?? true
  return {
    schemaVersion: 1,
    width: options?.width ?? DEFAULT_WIDTH,
    height: options?.height ?? DEFAULT_HEIGHT,
    gridSize,
    snapToGrid: snap,
    elements: (options?.elements ?? []).map((el) => applySnap(el, gridSize, snap))
  }
}

/**
 * Deterministic Undo/Redo command history for BL-117 whiteboard primitives.
 */
export class WhiteboardCommandStack {
  private current: WhiteboardDocument
  private undoStack: WhiteboardDocument[] = []
  private redoStack: WhiteboardDocument[] = []
  private readonly maxHistory: number

  constructor(initialDocument?: WhiteboardDocument, maxHistory = 100) {
    this.current = cloneDocument(initialDocument ?? createWhiteboardDocument())
    this.maxHistory = Math.max(1, maxHistory)
  }

  getSnapshot(): WhiteboardDocument {
    return cloneDocument(this.current)
  }

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  execute(command: WhiteboardCommand): WhiteboardDocument {
    this.undoStack.push(cloneDocument(this.current))
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift()
    }
    this.redoStack = []

    const next = cloneDocument(this.current)
    if (command.type === 'add') {
      const snapped = applySnap(command.element, next.gridSize, next.snapToGrid)
      next.elements.push(snapped)
    } else if (command.type === 'remove') {
      next.elements = next.elements.filter((el) => el.id !== command.elementId)
    } else if (command.type === 'update') {
      next.elements = next.elements.map((el) => {
        if (el.id !== command.elementId) return el
        return applySnap({ ...el, ...command.patch, id: el.id }, next.gridSize, next.snapToGrid)
      })
    } else if (command.type === 'replace-all') {
      next.elements = command.elements.map((el) => applySnap(el, next.gridSize, next.snapToGrid))
    }

    this.current = next
    return this.getSnapshot()
  }

  undo(): boolean {
    const prev = this.undoStack.pop()
    if (!prev) return false
    this.redoStack.push(cloneDocument(this.current))
    this.current = prev
    return true
  }

  redo(): boolean {
    const next = this.redoStack.pop()
    if (!next) return false
    this.undoStack.push(cloneDocument(this.current))
    this.current = next
    return true
  }
}

function sanitizeColor(color: string | undefined, fallback: string): string {
  if (!color) return fallback
  const trimmed = color.trim()
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed) || trimmed === 'transparent' || trimmed === 'none') {
    return trimmed
  }
  if (/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/.test(trimmed)) {
    return trimmed
  }
  return fallback
}

function renderElementSvg(el: WhiteboardElement): string {
  const stroke = escapeXml(sanitizeColor(el.stroke, DEFAULT_STROKE))
  const fill = escapeXml(sanitizeColor(el.fill, DEFAULT_FILL))
  const sw = Number.isFinite(el.strokeWidth) ? Math.max(1, Number(el.strokeWidth)) : 2
  const baseAttrs = `data-element-id="${escapeXml(el.id)}" data-element-kind="${escapeXml(el.kind)}"`

  if (el.kind === 'rect' || el.kind === 'rounded-rect') {
    const rx = el.kind === 'rounded-rect' ? Math.max(4, el.rx ?? 8) : 0
    const rxAttr = rx > 0 ? ` rx="${rx}"` : ''
    const shape = `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}"${rxAttr} fill="${fill}" stroke="${stroke}" stroke-width="${sw}" />`
    if (el.text) {
      const tx = el.x + Math.round(el.width / 2)
      const ty = el.y + Math.round(el.height / 2)
      return `<g ${baseAttrs}>${shape}<text x="${tx}" y="${ty}" text-anchor="middle" dominant-baseline="central" font-size="${el.fontSize ?? 14}" fill="${stroke}">${escapeXml(el.text)}</text></g>`
    }
    return `<g ${baseAttrs}>${shape}</g>`
  }

  if (el.kind === 'ellipse') {
    const rx = Math.max(1, Math.round(el.width / 2))
    const ry = Math.max(1, Math.round(el.height / 2))
    const cx = el.x + rx
    const cy = el.y + ry
    return `<g ${baseAttrs}><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" /></g>`
  }

  if (el.kind === 'arrow') {
    const x2 = typeof el.x2 === 'number' ? el.x2 : el.x + el.width
    const y2 = typeof el.y2 === 'number' ? el.y2 : el.y + el.height
    return `<g ${baseAttrs}><line x1="${el.x}" y1="${el.y}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${sw}" marker-end="url(#inkiva-arrow)" /></g>`
  }

  const fontSize = el.fontSize ?? 14
  return `<g ${baseAttrs}><text x="${el.x}" y="${el.y + fontSize}" font-size="${fontSize}" fill="${stroke}">${escapeXml(el.text ?? '')}</text></g>`
}

/**
 * Serialize a BL-117 whiteboard document into a standard standalone `.svg` with XML-escaped
 * primitives and embedded `<metadata>` JSON for lossless re-editing.
 */
export function serializeWhiteboardToSvg(doc: WhiteboardDocument): string {
  const metadataJson = JSON.stringify({
    schemaVersion: 1,
    width: doc.width,
    height: doc.height,
    gridSize: doc.gridSize,
    snapToGrid: doc.snapToGrid,
    elements: doc.elements
  })

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}" data-inkiva-whiteboard="1">`,
    '  <defs>',
    '    <marker id="inkiva-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">',
    '      <path d="M 0 1 L 10 5 L 0 9 z" fill="#1f2937" />',
    '    </marker>',
    '  </defs>',
    `  <metadata><inkiva-whiteboard xmlns="https://inkiva.app/ns/whiteboard/1">${escapeXml(metadataJson)}</inkiva-whiteboard></metadata>`,
    '  <g data-layer="whiteboard-elements">'
  ]

  for (const el of doc.elements) {
    lines.push(`    ${renderElementSvg(el)}`)
  }
  lines.push('  </g>')
  lines.push('</svg>')
  return lines.join('\n')
}

/**
 * Strip dangerous XSS vectors (`<script>`, `<foreignObject>`, `on*`, `javascript:`, `vbscript:`, `data:`)
 * from arbitrary SVG markup and record each stripped vector class.
 */
export function sanitizeSvgMarkup(svgText: string): {
  sanitizedSvg: string
  strippedVectors: string[]
} {
  const vectors: string[] = []
  let out = svgText

  const rules: Array<{ label: string; pattern: RegExp; replacement: string }> = [
    {
      label: 'script-tag',
      pattern: /<script\b[^>]*>[\s\S]*?<\/script\s*>|<script\b[^>]*\/\s*>/gi,
      replacement: ''
    },
    {
      label: 'foreignObject-tag',
      pattern: /<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>|<foreignObject\b[^>]*\/\s*>/gi,
      replacement: ''
    },
    {
      label: 'inline-event-handler',
      pattern: /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
      replacement: ''
    },
    {
      label: 'javascript-uri',
      pattern: /\b(?:javascript|vbscript)\s*:[^"'\s>]*/gi,
      replacement: 'about:blank'
    },
    {
      label: 'data-uri',
      pattern: /\bdata\s*:[^"'\s>]*/gi,
      replacement: 'about:blank'
    }
  ]

  for (const rule of rules) {
    out = out.replace(rule.pattern, () => {
      if (!vectors.includes(rule.label)) {
        vectors.push(rule.label)
      }
      return rule.replacement
    })
  }

  return { sanitizedSvg: out, strippedVectors: vectors }
}

function isValidElementShape(raw: unknown): raw is WhiteboardElement {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id) return false
  if (typeof rec.kind !== 'string' || !VALID_KINDS.has(rec.kind as WhiteboardElementKind)) return false
  if (
    typeof rec.x !== 'number' ||
    typeof rec.y !== 'number' ||
    typeof rec.width !== 'number' ||
    typeof rec.height !== 'number'
  ) {
    return false
  }
  return true
}

function parseNumericAttr(attrs: string, name: string, fallback: number): number {
  const match = new RegExp(`\\b${name}\\s*=\\s*["'](-?\\d+(?:\\.\\d+)?)["']`, 'i').exec(attrs)
  if (!match) return fallback
  const n = Number(match[1])
  return Number.isFinite(n) ? n : fallback
}

/**
 * Parse and sanitize a standard `.svg` whiteboard payload back into structured primitives.
 */
export function parseWhiteboardFromSvg(svgText: string): WhiteboardParseResult {
  if (!svgText || !/<svg\b/i.test(svgText)) {
    return {
      ok: false,
      code: 'INVALID_SVG',
      error: 'Input does not contain a valid <svg> root element.',
      strippedVectors: []
    }
  }

  const { sanitizedSvg, strippedVectors } = sanitizeSvgMarkup(svgText)

  const metaMatch = /<inkiva-whiteboard\b[^>]*>([\s\S]*?)<\/inkiva-whiteboard>/i.exec(sanitizedSvg)
  if (metaMatch) {
    try {
      const jsonText = unescapeXml(metaMatch[1].trim())
      const parsed = JSON.parse(jsonText, (key, value) => {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          return undefined
        }
        return value
      }) as Record<string, unknown>

      if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.elements)) {
        const elements = parsed.elements.filter(isValidElementShape).map(cloneElement)
        return {
          ok: true,
          document: {
            schemaVersion: 1,
            width: typeof parsed.width === 'number' ? parsed.width : DEFAULT_WIDTH,
            height: typeof parsed.height === 'number' ? parsed.height : DEFAULT_HEIGHT,
            gridSize: typeof parsed.gridSize === 'number' ? parsed.gridSize : DEFAULT_GRID_SIZE,
            snapToGrid: typeof parsed.snapToGrid === 'boolean' ? parsed.snapToGrid : true,
            elements
          },
          strippedVectors,
          recoveredFromMetadata: true
        }
      }
    } catch {
      // Fallback to basic SVG tag inspection below if metadata is malformed.
    }
  }

  const svgTagMatch = /<svg\b([^>]*)>/i.exec(sanitizedSvg)
  const svgAttrs = svgTagMatch ? svgTagMatch[1] : ''
  const width = parseNumericAttr(svgAttrs, 'width', DEFAULT_WIDTH)
  const height = parseNumericAttr(svgAttrs, 'height', DEFAULT_HEIGHT)
  const fallbackElements: WhiteboardElement[] = []

  const rectRegex = /<rect\b([^>]*)\/?\s*>/gi
  let match = rectRegex.exec(sanitizedSvg)
  let seq = 1
  while (match) {
    const attrs = match[1]
    const rx = parseNumericAttr(attrs, 'rx', 0)
    fallbackElements.push({
      id: `imported-${seq++}`,
      kind: rx > 0 ? 'rounded-rect' : 'rect',
      x: parseNumericAttr(attrs, 'x', 0),
      y: parseNumericAttr(attrs, 'y', 0),
      width: parseNumericAttr(attrs, 'width', 100),
      height: parseNumericAttr(attrs, 'height', 60),
      ...(rx > 0 ? { rx } : {})
    })
    match = rectRegex.exec(sanitizedSvg)
  }

  return {
    ok: true,
    document: createWhiteboardDocument({
      width,
      height,
      snapToGrid: false,
      elements: fallbackElements
    }),
    strippedVectors,
    recoveredFromMetadata: false
  }
}

/**
 * Create a LiveLinkRegistry-compatible adapter descriptor for `.svg` whiteboards.
 */
export function createWhiteboardLiveLinkAdapter(): WhiteboardLiveLinkAdapter {
  return {
    id: 'inkiva.live-link.whiteboard-svg',
    kind: 'svg-whiteboard',
    matchesHref(href: string): boolean {
      const clean = href.split('#')[0].split('?')[0].trim().toLowerCase()
      return clean.endsWith('.svg')
    },
    inspectSvgSource(svgText: string) {
      const parsed = parseWhiteboardFromSvg(svgText)
      if (!parsed.ok) {
        return {
          isWhiteboard: false,
          elementCount: 0,
          securityViolations: parsed.strippedVectors,
          summaryText: parsed.error
        }
      }
      return {
        isWhiteboard: parsed.recoveredFromMetadata || /data-inkiva-whiteboard="1"/.test(svgText),
        elementCount: parsed.document.elements.length,
        securityViolations: parsed.strippedVectors,
        summaryText: `SVG Whiteboard (${parsed.document.elements.length} elements)`
      }
    }
  }
}
