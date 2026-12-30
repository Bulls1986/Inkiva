import type {
  ActiveOutlineHeading,
  ColdTabHandle as InkivayaColdTabHandle,
  InkivayaEditor,
  TransactionOrigin
} from '@inkiva/inkivaya'

export interface ReplaceContentOptions {
  readonly isolate?: boolean
  readonly origin?: TransactionOrigin
  readonly undoGroupId?: string
  readonly undoLabel?: string
  readonly allowReadOnly?: boolean
}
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
import {
  INLINE_FORMAT_WRAPPERS,
  clearInlineFormattingInRange,
  detectActiveInlineFormats,
  isInlineWrapperFormatType,
  isWrappedWithPair,
  toggleInlineFormat
} from './inkivayaFloatToolsData'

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

const HEADING_PREFIX_RE = /^(#{1,6})\s+/
const TASK_PREFIX_RE = /^[-*+]\s+\[[ xX]\]\s+/
const BULLET_PREFIX_RE = /^[-*+]\s+/
const ORDERED_PREFIX_RE = /^\d+[.)]\s+/
const BLOCKQUOTE_PREFIX_RE = /^>\s?/

const ALERT_LABELS: Readonly<Record<string, string>> = {
  'alert-note': 'NOTE',
  'alert-tip': 'TIP',
  'alert-important': 'IMPORTANT',
  'alert-warning': 'WARNING',
  'alert-caution': 'CAUTION',
  'callout-tip': 'TIP'
}

function stripBlockPrefix(line: string): string {
  let out = line
  while (BLOCKQUOTE_PREFIX_RE.test(out)) {
    out = out.replace(BLOCKQUOTE_PREFIX_RE, '')
  }
  if (HEADING_PREFIX_RE.test(out)) return out.replace(HEADING_PREFIX_RE, '')
  if (TASK_PREFIX_RE.test(out)) return out.replace(TASK_PREFIX_RE, '')
  if (BULLET_PREFIX_RE.test(out)) return out.replace(BULLET_PREFIX_RE, '')
  if (ORDERED_PREFIX_RE.test(out)) return out.replace(ORDERED_PREFIX_RE, '')
  return out
}

function buildGfmTableMarkdown(rows: number, columns: number): string {
  const safeRows = Math.max(2, Math.trunc(rows || 4))
  const safeCols = Math.max(1, Math.trunc(columns || 3))
  const emptyRow = `|${Array.from({ length: safeCols }, () => '   ').join('|')}|`
  const delimiterRow = `|${Array.from({ length: safeCols }, () => ' --- ').join('|')}|`
  const lines = [emptyRow, delimiterRow]
  for (let r = 1; r < safeRows; r++) {
    lines.push(emptyRow)
  }
  return lines.join('\n')
}

function transformBlockLines(lines: readonly string[], type: string): string | null {
  if (lines.length === 0) return null
  const headingMatch = /^heading ([1-6])$/.exec(type)
  if (headingMatch) {
    const level = Number(headingMatch[1])
    const prefix = `${'#'.repeat(level)} `
    return lines
      .map((line) => {
        const current = HEADING_PREFIX_RE.exec(line)
        if (current && current[1].length === level) {
          return line.slice(current[0].length)
        }
        return `${prefix}${stripBlockPrefix(line)}`
      })
      .join('\n')
  }

  if (type === 'upgrade heading') {
    return lines
      .map((line) => {
        const current = HEADING_PREFIX_RE.exec(line)
        if (!current) return `# ${stripBlockPrefix(line)}`
        const nextLevel = Math.min(6, current[1].length + 1)
        return `${'#'.repeat(nextLevel)} ${line.slice(current[0].length)}`
      })
      .join('\n')
  }

  if (type === 'degrade heading') {
    return lines
      .map((line) => {
        const current = HEADING_PREFIX_RE.exec(line)
        if (!current) return line
        const nextLevel = current[1].length - 1
        return nextLevel <= 0
          ? line.slice(current[0].length)
          : `${'#'.repeat(nextLevel)} ${line.slice(current[0].length)}`
      })
      .join('\n')
  }

  const alertLabel = ALERT_LABELS[type]
  if (alertLabel) {
    const body = lines.map((line) => `> ${stripBlockPrefix(line)}`).join('\n')
    const foldSuffix = type === 'callout-tip' ? '-' : ''
    return `> [!${alertLabel}]${foldSuffix}\n${body}`
  }

  switch (type) {
    case 'paragraph':
      return lines.map(stripBlockPrefix).join('\n')
    case 'ul-bullet':
      return lines.map((line) => `- ${stripBlockPrefix(line)}`).join('\n')
    case 'ol-order':
      return lines.map((line, i) => `${i + 1}. ${stripBlockPrefix(line)}`).join('\n')
    case 'ul-task':
      return lines.map((line) => `- [ ] ${stripBlockPrefix(line)}`).join('\n')
    case 'blockquote':
      return lines.map((line) => `> ${stripBlockPrefix(line)}`).join('\n')
    case 'pre':
      return `\`\`\`\n${lines.map(stripBlockPrefix).join('\n')}\n\`\`\``
    case 'mathblock':
      return `$$\n${lines.map(stripBlockPrefix).join('\n')}\n$$`
    case 'html': {
      const joined = lines.map(stripBlockPrefix).join('\n')
      return joined.trimStart().startsWith('<') ? joined : `<div>${joined}</div>`
    }
    case 'hr':
      return '---'
    case 'page-break':
      return '<div class="mu-page-break"></div>'
    case 'front-matter':
      return `---\n${lines.join('\n')}\n---`
    default:
      return null
  }
}

function computeTransformedCaretOffset(type: string, nextText: string): number {
  if (type === 'pre') {
    const closingFenceLen = 4 // "\n```"
    return nextText.length >= closingFenceLen + 4 ? nextText.length - closingFenceLen : nextText.length
  }
  if (type === 'mathblock') {
    const closingMathLen = 3 // "\n$$"
    return nextText.length >= closingMathLen + 3 ? nextText.length - closingMathLen : nextText.length
  }
  return nextText.length
}

const GROUP_END_ATTRIBUTES = [
  'data-fenced-end',
  'data-list-group-end',
  'data-table-group-end',
  'data-math-group-end',
  'data-html-group-end',
  'data-callout-group-end'
] as const

const GROUP_END_SELECTOR = GROUP_END_ATTRIBUTES.map((attr) => `[${attr}]`).join(', ')

function getGroupEndAttr(el: Element): string | null {
  for (const attr of GROUP_END_ATTRIBUTES) {
    const val = el.getAttribute(attr)
    if (val !== null) return val
  }
  return null
}

function collectMountedTopLevelBlocks(container: HTMLElement): {
  blocks: Array<{ el: Element; start: number; end: number }>
  minBlock: number
  maxBlock: number
} {
  const blocks: Array<{ el: Element; start: number; end: number }> = []
  const children = container.children
  if (!children || children.length === 0) {
    return { blocks, minBlock: 0, maxBlock: -1 }
  }
  let minBlock = Number.POSITIVE_INFINITY
  let maxBlock = Number.NEGATIVE_INFINITY
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    const startAttr = child.getAttribute('data-block-index')
    if (startAttr === null) continue
    const childStart = Number(startAttr)
    if (!Number.isInteger(childStart)) continue
    const endAttr = getGroupEndAttr(child)
    const childEnd = endAttr !== null ? Number(endAttr) : childStart
    const safeEnd = Number.isInteger(childEnd) ? childEnd : childStart
    blocks.push({ el: child, start: childStart, end: safeEnd })
    if (childStart < minBlock) minBlock = childStart
    if (safeEnd > maxBlock) maxBlock = safeEnd
  }
  return { blocks, minBlock, maxBlock }
}

function findTopLevelBlockElementsForRange(
  container: HTMLElement,
  startBlock: number,
  endBlock: number
): Element[] {
  const minIdx = Math.min(startBlock, endBlock)
  const maxIdx = Math.max(startBlock, endBlock)
  const { blocks } = collectMountedTopLevelBlocks(container)
  const result: Element[] = []
  for (const item of blocks) {
    if (item.start <= maxIdx && item.end >= minIdx) {
      result.push(item.el)
    }
  }
  return result
}

function findFrontmatterEndLine(lines: readonly string[]): number {
  if (lines.length < 3 || lines[0].trim() !== '---') return -1
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '---' || trimmed === '...') return i
  }
  return -1
}

function mapNonCodeSpans(line: string, transform: (chunk: string) => string): string {
  let out = ''
  let i = 0
  let plainStart = 0
  while (i < line.length) {
    if (line[i] === '`') {
      let tickLen = 1
      while (i + tickLen < line.length && line[i + tickLen] === '`') tickLen += 1
      const closer = line.indexOf('`'.repeat(tickLen), i + tickLen)
      if (closer !== -1) {
        out += transform(line.slice(plainStart, i))
        out += line.slice(i, closer + tickLen)
        i = closer + tickLen
        plainStart = i
        continue
      }
      i += tickLen
      continue
    }
    i += 1
  }
  out += transform(line.slice(plainStart))
  return out
}

const NUMERIC_FOOTNOTE_REF_RE = /\[\^(\d+)\](?!:)/g
const NUMERIC_FOOTNOTE_DEF_RE = /^([ \t]{0,3}\[\^)(\d+)(\]:)/

function renumberNumericFootnotesInMarkdown(markdown: string): string | null {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.split(/\r?\n/)
  const fmEnd = findFrontmatterEndLine(lines)

  const idMap = new Map<string, string>()
  let nextNum = 1
  const mapId = (rawId: string): string => {
    const existing = idMap.get(rawId)
    if (existing) return existing
    const assigned = String(nextNum++)
    idMap.set(rawId, assigned)
    return assigned
  }

  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  const lineModes: Array<'skip' | 'def' | 'prose'> = new Array(lines.length)

  for (let i = 0; i < lines.length; i++) {
    if (fmEnd !== -1 && i <= fmEnd) {
      lineModes[i] = 'skip'
      continue
    }
    const line = lines[i]
    if (!activeFenceChar) {
      const openMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line)
      if (openMatch) {
        const fence = openMatch[1]
        activeFenceChar = fence[0] === '~' ? '~' : '`'
        activeFenceLen = fence.length
        lineModes[i] = 'skip'
        continue
      }
      const defMatch = NUMERIC_FOOTNOTE_DEF_RE.exec(line)
      if (defMatch) {
        lineModes[i] = 'def'
        continue
      }
      lineModes[i] = 'prose'
      mapNonCodeSpans(line, (chunk) => {
        NUMERIC_FOOTNOTE_REF_RE.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = NUMERIC_FOOTNOTE_REF_RE.exec(chunk)) !== null) {
          mapId(m[1])
        }
        return chunk
      })
    } else {
      lineModes[i] = 'skip'
      const trimmed = line.trim()
      if (
        trimmed.length >= activeFenceLen &&
        [...trimmed].every((ch) => ch === activeFenceChar)
      ) {
        activeFenceChar = null
        activeFenceLen = 0
      }
    }
  }

  // Assign numbers to orphan numeric definitions after referenced ones.
  for (let i = 0; i < lines.length; i++) {
    if (lineModes[i] === 'def') {
      const defMatch = NUMERIC_FOOTNOTE_DEF_RE.exec(lines[i])
      if (defMatch) mapId(defMatch[2])
    }
  }

  let changed = false
  const outLines = lines.map((line, i) => {
    const mode = lineModes[i]
    if (mode === 'skip') return line
    if (mode === 'def') {
      return line.replace(NUMERIC_FOOTNOTE_DEF_RE, (full, pre: string, id: string, post: string) => {
        const nextId = idMap.get(id) ?? id
        if (nextId !== id) changed = true
        return `${pre}${nextId}${post}`
      })
    }
    return mapNonCodeSpans(line, (chunk) =>
      chunk.replace(NUMERIC_FOOTNOTE_REF_RE, (_full, id: string) => {
        const nextId = idMap.get(id) ?? id
        if (nextId !== id) changed = true
        return `[^${nextId}]`
      })
    )
  })

  return changed ? outLines.join(eol) : null
}

function findDomPositionInContainer(
  container: HTMLElement,
  blockIndex: number,
  utf16Offset: number
): { node: Node; offset: number } | null {
  const doc = container.ownerDocument
  // Prefer the innermost matching node so grouped wrappers (e.g. <ul data-block-index="0">
  // wrapping <li data-block-index="0" data-content-offset="2">) resolve to the actual line element.
  const matches = container.querySelectorAll(`[data-block-index="${blockIndex}"]`)
  const blockEl = matches.length > 0 ? matches[matches.length - 1] : null
  if (!doc || !blockEl) return null
  const rawBase = blockEl.getAttribute('data-content-offset')
  const baseOff = rawBase !== null ? Number.parseInt(rawBase, 10) : 0
  const localOffset = Number.isInteger(baseOff) && baseOff > 0 ? utf16Offset - baseOff : utf16Offset
  let remaining = Math.max(0, localOffset)
  let lastText: Text | null = null
  if (blockEl.querySelector('.mu-empty-anchor-inline, [data-collapsed-raw="true"]')) {
    let snappedAfterAnchor = false
    const walk = (el: Element): { node: Node; offset: number } | null => {
      for (let i = 0; i < el.childNodes.length; i++) {
        const child = el.childNodes[i]
        if (child.nodeType === 3) {
          const textNode = child as Text
          lastText = textNode
          if (snappedAfterAnchor) {
            return { node: textNode, offset: 0 }
          }
          if (remaining <= textNode.data.length) {
            return { node: textNode, offset: remaining }
          }
          remaining -= textNode.data.length
        } else if (child.nodeType === 1) {
          const childEl = child as Element
          if (childEl.getAttribute('contenteditable') === 'false') continue
          if (childEl.classList?.contains('mu-empty-anchor-inline')) {
            const rawLen = getEmptyAnchorRawLengthAttr(childEl)
            if (remaining <= rawLen) {
              if (remaining === 0 && lastText) {
                return { node: lastText, offset: lastText.data.length }
              }
              snappedAfterAnchor = true
              remaining = 0
              continue
            }
            remaining -= rawLen
            continue
          }
          const collapsedRawLen = getCollapsedRawElementLengthAttr(childEl)
          if (collapsedRawLen !== null) {
            const lsAttr = childEl.getAttribute('data-logical-start')
            const leAttr = childEl.getAttribute('data-logical-end')
            const firstChild = childEl.firstChild
            if (lsAttr !== null && leAttr !== null && firstChild?.nodeType === 3) {
              const ls = Number.parseInt(lsAttr, 10)
              const le = Number.parseInt(leAttr, 10)
              if (Number.isInteger(ls) && Number.isInteger(le) && utf16Offset >= ls && utf16Offset <= le) {
                const t = firstChild as Text
                return { node: t, offset: Math.max(0, Math.min(utf16Offset - ls, t.data.length)) }
              }
            }
            if (remaining > collapsedRawLen) {
              remaining -= collapsedRawLen
              continue
            }
            if (remaining === 0 && lastText) {
              return { node: lastText, offset: lastText.data.length }
            }
            if (firstChild?.nodeType === 3) {
              const t = firstChild as Text
              return { node: t, offset: Math.max(0, Math.min(remaining, t.data.length)) }
            }
            snappedAfterAnchor = true
            remaining = 0
            continue
          }
          const hit = walk(childEl)
          if (hit) return hit
        }
      }
      return null
    }
    const hit = walk(blockEl)
    if (hit) return hit
    const endText = lastText as Text | null
    if (endText) return { node: endText, offset: endText.data.length }
    return { node: blockEl, offset: 0 }
  }
  const walker = doc.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      let cur = node.parentElement
      while (cur && cur !== blockEl) {
        if (cur.getAttribute('contenteditable') === 'false') {
          return NodeFilter.FILTER_REJECT
        }
        cur = cur.parentElement
      }
      return NodeFilter.FILTER_ACCEPT
    }
  })
  let current = walker.nextNode()
  while (current) {
    const textNode = current as Text
    lastText = textNode
    const len = textNode.data.length
    if (remaining <= len) {
      return { node: textNode, offset: remaining }
    }
    remaining -= len
    current = walker.nextNode()
  }
  if (lastText) {
    return { node: lastText, offset: lastText.data.length }
  }
  return { node: blockEl, offset: 0 }
}

function getEmptyAnchorRawLengthAttr(el: Element): number {
  const raw = el.getAttribute('data-raw-length')
  if (!raw) return 0
  const parsed = Number.parseInt(raw, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

function getCollapsedRawElementLengthAttr(el: Element): number | null {
  if (el.getAttribute('data-collapsed-raw') !== 'true') return null
  const raw = el.getAttribute('data-raw')
  return raw !== null ? raw.length : null
}

function measureDomNodeRawLength(node: Node): number {
  if (node.nodeType === 3) return (node as Text).length
  if (node.nodeType !== 1) return 0
  const el = node as Element
  if (el.classList?.contains('mu-empty-anchor-inline')) return getEmptyAnchorRawLengthAttr(el)
  const collapsedRawLen = getCollapsedRawElementLengthAttr(el)
  if (collapsedRawLen !== null) return collapsedRawLen
  if (el.getAttribute('contenteditable') === 'false') return 0
  let total = 0
  for (let i = 0; i < el.childNodes.length; i++) {
    total += measureDomNodeRawLength(el.childNodes[i])
  }
  return total
}

function resolveRawOffsetWithEmptyAnchors(
  rootEl: Element,
  targetNode: Node,
  targetOffset: number
): number | null {
  let offset = 0
  let found = false
  const walk = (el: Element): void => {
    if (found) return
    if (el === targetNode) {
      const count = Math.max(0, Math.min(targetOffset, el.childNodes.length))
      for (let i = 0; i < count; i++) {
        offset += measureDomNodeRawLength(el.childNodes[i])
      }
      found = true
      return
    }
    const children = el.childNodes
    for (let i = 0; i < children.length; i++) {
      if (found) return
      const child = children[i]
      if (child === targetNode) {
        if (child.nodeType === 3) {
          offset += Math.max(0, Math.min(targetOffset, (child as Text).length))
          found = true
        } else if (child.nodeType === 1 && (child as Element).classList?.contains('mu-empty-anchor-inline')) {
          offset += targetOffset > 0 ? getEmptyAnchorRawLengthAttr(child as Element) : 0
          found = true
        } else if (child.nodeType === 1) {
          walk(child as Element)
        }
        return
      }
      if (child.nodeType === 3) {
        offset += (child as Text).length
      } else if (child.nodeType === 1) {
        const childEl = child as Element
        if (childEl.classList?.contains('mu-empty-anchor-inline')) {
          offset += getEmptyAnchorRawLengthAttr(childEl)
        } else {
          const collapsedRawLen = getCollapsedRawElementLengthAttr(childEl)
          if (collapsedRawLen !== null) {
            offset += collapsedRawLen
          } else if (childEl.getAttribute('contenteditable') !== 'false') {
            walk(childEl)
          }
        }
      }
    }
  }
  walk(rootEl)
  return found ? offset : null
}

function resolveDomOffsetInBlock(blockEl: Element, targetNode: Node, targetOffset: number): number | null {
  const doc = blockEl.ownerDocument
  if (!doc || !blockEl.contains(targetNode)) return null
  const rawBase = blockEl.getAttribute('data-content-offset')
  const baseOff = rawBase !== null ? Number.parseInt(rawBase, 10) : 0
  const contentBase = Number.isInteger(baseOff) && baseOff > 0 ? baseOff : 0
  const targetEl = targetNode.nodeType === 1 ? (targetNode as Element) : targetNode.parentElement
  const linkEl = targetEl?.closest?.('a.mu-link[data-logical-start]') ?? null
  if (linkEl && blockEl.contains(linkEl)) {
    const logicalStart = Number.parseInt(linkEl.getAttribute('data-logical-start') ?? '', 10)
    if (Number.isFinite(logicalStart)) {
      if (linkEl.querySelector('.mu-empty-anchor-inline')) {
        const rel = resolveRawOffsetWithEmptyAnchors(linkEl, targetNode, targetOffset)
        return rel === null ? null : contentBase + logicalStart + rel
      }
      try {
        const range = doc.createRange()
        range.setStart(linkEl, 0)
        range.setEnd(targetNode, targetOffset)
        return contentBase + logicalStart + range.toString().length
      } catch {
        return null
      }
    }
  }
  if (blockEl.querySelector('.mu-empty-anchor-inline, [data-collapsed-raw="true"]')) {
    const rel = resolveRawOffsetWithEmptyAnchors(blockEl, targetNode, targetOffset)
    return rel === null ? null : contentBase + rel
  }
  try {
    const range = doc.createRange()
    range.setStart(blockEl, 0)
    range.setEnd(targetNode, targetOffset)
    return range.toString().length + contentBase
  } catch {
    return null
  }
}

const nowMs = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()

import {
  INKIVAYA_BLOCK_INDEX_ATTRIBUTE,
  resolveHeadingBlockIndex,
  TOC_HEADING_SLUG_ATTRIBUTE,
  TOP_LEVEL_HEADINGS_SELECTOR
} from '@/util/tocNavigation'

const SVG_NS = 'http://www.w3.org/2000/svg'
const COLLAPSE_TOGGLE_CLASS = 'inkivaya-heading-collapse-toggle'
const COLLAPSE_TOGGLE_TEST_ID = 'heading-collapse-toggle'
const COLLAPSE_ELLIPSIS_CLASS = 'inkivaya-heading-collapse-ellipsis'
const COLLAPSE_ELLIPSIS_TEST_ID = 'heading-collapse-ellipsis'
const COPY_HEADER_LINK_CLASS = 'mu-copy-header-link'
const COLLAPSED_HIDDEN_ATTR = 'data-inkiva-collapsed-hidden'

const createCopyLinkSvg = (doc: Document): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.display = 'block'
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute(
    'd',
    'M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25a2 2 0 1 1 2.83 2.83l-2.5 2.5a2 2 0 0 1-2.83 0 .75.75 0 0 0-1.06 1.06 3.5 3.5 0 0 0 4.95 0l2.5-2.5a3.5 3.5 0 0 0-4.95-4.95l-1.25 1.25Zm-4.69 9.64a2 2 0 0 1 0-2.83l2.5-2.5a2 2 0 0 1 2.83 0 .75.75 0 0 0 1.06-1.06 3.5 3.5 0 0 0-4.95 0l-2.5 2.5a3.5 3.5 0 0 0 4.95 4.95l1.25-1.25a.75.75 0 0 0-1.06-1.06l-1.25 1.25a2 2 0 0 1-2.83 0Z'
  )
  svg.appendChild(path)
  return svg
}

export interface InkivayaSelectionLinkContext {
  readonly startGlobal: number
  readonly endGlobal: number
  readonly label: string
  readonly existingHref: string | null
  readonly markdown: string
}

export interface InkivayaMenuAffiliationEntry {
  readonly type: string
  readonly functionType?: string
  readonly listType?: 'bullet' | 'task'
  readonly isLooseListItem?: boolean
}

export interface InkivayaAdapterMenuSelectionChange {
  readonly start: {
    readonly key: string
    readonly offset: number
    readonly type: 'span'
    readonly block: { readonly functionType: string }
  }
  readonly end: {
    readonly key: string
    readonly offset: number
    readonly type: 'span'
    readonly block: { readonly functionType: string }
  }
  readonly affiliation: InkivayaMenuAffiliationEntry[]
  readonly hasFrontMatter: boolean
}

export interface InkivayaHeadingCollapseEntry {
  readonly key: string
  readonly level: number
  readonly collapsed: boolean
  readonly collapsible: boolean
}

interface HeadingSlugState {
  byBlockId: Map<string, string>
  byIndexLevel: Map<string, string>
  prevEntries: EditorTocItem[]
}

const createHeadingSlugState = (): HeadingSlugState => ({
  byBlockId: new Map(),
  byIndexLevel: new Map(),
  prevEntries: []
})

const createCollapseChevronSvg = (doc: Document, collapsed: boolean): SVGSVGElement => {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 12 12')
  svg.setAttribute('width', '10')
  svg.setAttribute('height', '10')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.display = 'block'
  svg.style.transform = collapsed ? 'rotate(0deg)' : 'rotate(90deg)'
  svg.style.transition = 'transform 120ms ease'
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M4.5 2.5L8 6l-3.5 3.5')
  svg.appendChild(path)
  return svg
}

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
  private diagramZoomHandler: ((event: Event) => void) | null = null
  private boundaryNavDoc: Document | null = null
  private boundaryNavHandler: ((event: KeyboardEvent) => void) | null = null
  private selectionChangeDoc: Document | null = null
  private selectionChangeHandler: (() => void) | null = null
  private syncingSelection = false
  private activeFocusEls: Element[] = []
  private searchMatchEls: Element[] = []
  private headingSlugState: HeadingSlugState = createHeadingSlugState()
  private collapsedHeadingSlugs = new Set<string>()
  private preCollapseScrollTopBySlug = new Map<string, number>()
  private headingCollapseListeners = new Set<(state: InkivayaHeadingCollapseEntry[]) => void>()
  private outlineListeners = new Set<(entries: readonly EditorTocItem[]) => void>()
  private headingMutationObserver: MutationObserver | null = null
  private headingSyncQueued = false
  private isSyncingHeadingDom = false
  private lastCollapseSignature = ''
  private lastOutlineSignature = ''
  private lastKnownBlockCount = 0
  private lastActiveBlockWasHeading = false
  private cachedCollapsibleMap: Map<string, boolean> | null = null
  private cachedHeadingSlugByIndex = new Map<number, string>()
  private headingSlugMapValid = false
  private cachedHiddenRanges: Array<{ start: number; end: number }> = []
  private cachedCollapseSlugsKey = ''
  private hadCollapsedHiddenDom = false
  private hadEmptyHintDom = false
  private collapsibleDirty = true
  private copyAnchorHandler: ((slug: string) => void) | null = null
  private emptyHint =
    typeof document !== 'undefined' &&
    !(document.documentElement?.lang || 'en').trim().toLowerCase().startsWith('zh')
      ? 'Type / to insert...'
      : '输入 / 插入段落'

  private lastNonCollapsedSelection: {
    docVersion: number
    startGlobal: number
    endGlobal: number
  } | null = null

  private readonly engineDisposers: Array<() => void> = []
  private readonly listeners = new Map<
    keyof EditorHostEvents,
    Set<(payload: unknown) => void>
  >()

  readonly surface: IDocumentSurface = {
    revealBlock: (index, options) => {
      if (this.delegated) return this.delegated.surface.revealBlock(index, options)
      const revealed = this.editor?.surface.revealBlock(index, options) ?? false
      if (revealed && this.container && this.editor) {
        this.container.scrollTop = this.editor.scrollTop
        this.syncHeadingDomAndCollapse()
      }
      return revealed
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
        const blockCount = this.readBlockCount()
        const blockCountKnown = blockCount > 0
        const blockCountChanged = blockCountKnown && blockCount !== this.lastKnownBlockCount
        if (blockCountKnown) {
          this.lastKnownBlockCount = blockCount
        }
        const range = editor.getSelectionBlockRange()
        const activeIdx = range?.[0] ?? -1
        const activeEl =
          activeIdx >= 0 && this.container
            ? this.container.querySelector(`[${INKIVAYA_BLOCK_INDEX_ATTRIBUTE}="${activeIdx}"]`)
            : null
        const activeIsHeading =
          activeEl?.getAttribute('data-block-kind') === 'heading' ||
          Boolean(activeEl?.textContent && /^\s{0,3}#{1,6}(?:\s|$)/.test(activeEl.textContent))
        const shouldRefreshOutline =
          blockCountChanged || activeIsHeading || this.lastActiveBlockWasHeading
        this.lastActiveBlockWasHeading = activeIsHeading
        const activeTextNonEmpty = Boolean(
          activeEl && (activeEl.textContent ?? '').trim().length > 0
        )
        const mayAffectEmptyHint = blockCountKnown
          ? blockCount <= 2
          : (this.cachedCollapsibleMap?.size === 0 && activeIdx <= 1)
        if (shouldRefreshOutline) {
          this.collapsibleDirty = true
          queueMicrotask(() => {
            if (this.editor === editor) {
              this.syncHeadingDomAndCollapse(false, true)
            }
          })
        } else if (
          this.cachedCollapsibleMap === null ||
          this.collapsedHeadingSlugs.size > 0 ||
          !activeTextNonEmpty ||
          mayAffectEmptyHint
        ) {
          if (!activeTextNonEmpty || mayAffectEmptyHint) {
            this.collapsibleDirty = true
          }
          this.syncHeadingDomAndCollapse(false, false)
        }
        this.emit('content-change', payload)
      }),
      editor.onOutlineChange(() => {
        this.syncHeadingDomAndCollapse(false, true)
      }),
      editor.onSelectionChange((payload) => {
        if (payload.utf16Start !== payload.utf16End) {
          this.lastNonCollapsedSelection = {
            docVersion: editor.getDocVersion(),
            startGlobal: Math.min(payload.utf16Start, payload.utf16End),
            endGlobal: Math.max(payload.utf16Start, payload.utf16End)
          }
        }
        this.syncFocusModeBlocks(editor.getSelectionBlockRange(), payload.utf16Start !== payload.utf16End)
        this.emit('selection-change', payload)
      })
    )

    editor.setOnExpandCollapsedBlock((blockIndex) => {
      this.expandCollapsedHeadingsContaining(blockIndex)
    })

    editor.mount(asDomElementLike(container), initialMarkdown, {
      factory: createBrowserDomFactory(doc),
      viewportHeight,
      imeMode
    })
    const initialEngineOpts: Partial<EditorHostOptions> = {}
    if (options.autoPairBracket !== undefined) {
      initialEngineOpts.autoPairBracket = Boolean(options.autoPairBracket)
    }
    if (options.autoPairQuote !== undefined) {
      initialEngineOpts.autoPairQuote = Boolean(options.autoPairQuote)
    }
    if (options.autoPairMarkdownSyntax !== undefined) {
      initialEngineOpts.autoPairMarkdownSyntax = Boolean(options.autoPairMarkdownSyntax)
    }
    if (options.strictDoubleTildeStrikethrough !== undefined) {
      initialEngineOpts.strictDoubleTildeStrikethrough = Boolean(options.strictDoubleTildeStrikethrough)
    }
    if (options.autoReplaceEnabled !== undefined) {
      initialEngineOpts.autoReplaceEnabled = Boolean(options.autoReplaceEnabled)
    }
    if (options.autoReplaceEnabledPresets !== undefined) {
      initialEngineOpts.autoReplaceEnabledPresets = options.autoReplaceEnabledPresets
    }
    if (options.customAutoReplaceRules !== undefined) {
      initialEngineOpts.customAutoReplaceRules = options.customAutoReplaceRules
    }
    if (options.autoCheck !== undefined) initialEngineOpts.autoCheck = Boolean(options.autoCheck)
    if (options.wrapCodeBlocks !== undefined) initialEngineOpts.wrapCodeBlocks = Boolean(options.wrapCodeBlocks)
    if (options.codeBlockLineNumbers !== undefined) {
      initialEngineOpts.codeBlockLineNumbers = Boolean(options.codeBlockLineNumbers)
    }
    if (Object.keys(initialEngineOpts).length > 0) {
      editor.setOptions(initialEngineOpts)
    }
    if (options.readOnly !== undefined) {
      editor.setReadOnly(Boolean(options.readOnly))
    }
    if (options.spellcheckEnabled !== undefined) {
      container.setAttribute('spellcheck', options.spellcheckEnabled ? 'true' : 'false')
    }

    const onDiagramZoom = (event: Event): void => {
      const detail = (event as CustomEvent<{ src?: string; alt?: string; diagramType?: string }>).detail
      if (!detail || typeof detail.src !== 'string' || !detail.src) return
      if ((this.listeners.get('diagram-zoom')?.size ?? 0) > 0) {
        event.preventDefault()
      }
      this.emit('diagram-zoom', detail)
    }
    this.diagramZoomHandler = onDiagramZoom
    container.addEventListener('inkivaya-diagram-zoom', onDiagramZoom)

    const settledAt = nowMs()
    this.lastKnownBlockCount = this.readBlockCount()
    this.attachViewportObservers(container, editor)
    this.attachSelectionChangeSync(doc, container, editor)
    this.attachHeadingMutationObserver(container)
    this.attachBoundaryNavHandler(doc, container, editor)
    this.syncHeadingDomAndCollapse()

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
    this.headingSlugState = createHeadingSlugState()
    this.collapsedHeadingSlugs.clear()
    this.preCollapseScrollTopBySlug.clear()
    this.lastCollapseSignature = ''
    this.lastOutlineSignature = ''
    this.lastKnownBlockCount = 0
    this.lastActiveBlockWasHeading = false
    this.cachedCollapsibleMap = null
    this.cachedHeadingSlugByIndex = new Map()
    this.headingSlugMapValid = false
    this.cachedHiddenRanges = []
    this.cachedCollapseSlugsKey = ''
    this.hadCollapsedHiddenDom = false
    this.hadEmptyHintDom = false
    this.collapsibleDirty = true
    this.editor.attachTab(tabId, source as string | InkivayaColdTabHandle)
    this.lastKnownBlockCount = this.readBlockCount()
    this.syncHeadingDomAndCollapse(false, true)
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

  setContent(markdown: string, options?: { operationId?: string; allowReadOnly?: boolean }): void {
    if (this.delegated) {
      this.delegated.setContent(markdown, options)
      return
    }
    const bypassReadOnly = Boolean(options?.allowReadOnly && this.options.readOnly)
    if (this.options.readOnly && !bypassReadOnly) {
      this.emit('readonly-blocked', undefined)
      return
    }
    this.headingSlugState = createHeadingSlugState()
    this.collapsedHeadingSlugs.clear()
    this.preCollapseScrollTopBySlug.clear()
    this.lastCollapseSignature = ''
    this.cachedHeadingSlugByIndex = new Map()
    this.headingSlugMapValid = false
    this.cachedHiddenRanges = []
    this.cachedCollapseSlugsKey = ''
    this.hadCollapsedHiddenDom = false
    this.hadEmptyHintDom = false
    this.collapsibleDirty = true
    if (bypassReadOnly) {
      this.editor?.setReadOnly(false)
    }
    try {
      this.editor?.setContent(markdown)
    } finally {
      if (bypassReadOnly) {
        this.editor?.setReadOnly(true)
      }
    }
    this.lastKnownBlockCount = this.readBlockCount()
    this.syncHeadingDomAndCollapse()
  }

  replaceBlockText(blockIndex: number, text: string, caretOffset?: number): boolean {
    if (this.delegated) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper) return false
    const blockInfo = editor.getBlockText(blockIndex)
    if (!blockInfo) return false
    const startGlobal = mapper.docPositionToGlobal({ blockIndex, utf16Offset: 0 })
    const endGlobal = startGlobal + blockInfo.text.length
    editor.setSelection({
      anchor: mapper.globalToDocPosition(startGlobal),
      focus: mapper.globalToDocPosition(endGlobal),
      isCollapsed: startGlobal === endGlobal,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection(text, { isolate: true })
    if (caretOffset !== undefined && caretOffset !== text.length) {
      const targetGlobal = startGlobal + Math.max(0, Math.min(caretOffset, text.length))
      editor.setSelection({
        anchor: mapper.globalToDocPosition(targetGlobal),
        focus: mapper.globalToDocPosition(targetGlobal),
        isCollapsed: true,
        affinity: 'trailing'
      })
    }
    return true
  }

  replaceContent(markdown: string, options?: ReplaceContentOptions): void {
    if (this.delegated) {
      this.delegated.replaceContent(markdown, options)
      return
    }
    const bypassReadOnly = Boolean(options?.allowReadOnly && this.options.readOnly)
    if (this.options.readOnly && !bypassReadOnly) {
      this.emit('readonly-blocked', undefined)
      return
    }
    const editor = this.editor
    if (!editor) return
    editor.surface.prepareForNavigation()
    const snap = editor.captureSnapshot()
    let current: string
    try {
      current = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    if (current === markdown) return
    // Replace via an isolated transaction on InkivayaEditor's history stack so
    // undo/redo cleanly restores the prior document state (instead of attachTab).
    if (bypassReadOnly) {
      editor.setReadOnly(false)
    }
    try {
      editor.selectAll()
      editor.insertTextAtSelection(markdown, {
        isolate: options?.isolate ?? true,
        ...(options?.origin !== undefined ? { origin: options.origin } : {}),
        ...(options?.undoGroupId !== undefined ? { undoGroupId: options.undoGroupId } : {}),
        ...(options?.undoLabel !== undefined ? { undoLabel: options.undoLabel } : {})
      })
    } finally {
      if (bypassReadOnly) {
        editor.setReadOnly(true)
      }
    }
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
    const doc = container.ownerDocument
    const selection = doc?.getSelection?.()
    let savedRange: Range | null = null
    if (
      selection &&
      selection.rangeCount > 0 &&
      !selection.isCollapsed &&
      selection.anchorNode &&
      container.contains(selection.anchorNode)
    ) {
      try {
        savedRange = selection.getRangeAt(0).cloneRange()
      } catch {
        savedRange = null
      }
    }
    container.focus?.()
    if (savedRange && selection) {
      const stillMatches =
        selection.rangeCount > 0 &&
        !selection.isCollapsed &&
        selection.anchorNode &&
        container.contains(selection.anchorNode)
      if (!stillMatches) {
        this.syncingSelection = true
        try {
          selection.removeAllRanges()
          selection.addRange(savedRange)
        } catch {
          // Ignore environments without complete Range selection support
        } finally {
          this.syncingSelection = false
        }
      }
      return
    }
    this.ensureCollapsedCaret(container)
  }

  private ensureCollapsedCaret(container: HTMLElement): void {
    const doc = container.ownerDocument
    const selection = doc?.getSelection?.()
    if (!doc || !selection) return
    if (
      selection.rangeCount > 0 &&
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
    const raw = this.editor?.getOutlineSnapshot() ?? []
    return this.stabilizeOutlineEntries(raw)
  }

  getActiveHeadingAtY(scrollTop: number): ActiveOutlineHeading | null {
    return this.editor?.getActiveHeadingAtY(scrollTop) ?? null
  }

  onOutlineChange(listener: (entries: readonly EditorTocItem[]) => void): () => void {
    if (!this.editor) return () => {}
    this.outlineListeners.add(listener)
    return () => {
      this.outlineListeners.delete(listener)
    }
  }

  setCopyAnchorHandler(handler: ((slug: string) => void) | null): void {
    this.copyAnchorHandler = handler
  }

  getMenuSelectionState(): InkivayaAdapterMenuSelectionChange | null {
    const editor = this.editor
    const container = this.container
    if (!editor || !container) return null
    const range = editor.getSelectionBlockRange()
    const blockIndex = range?.[0] ?? null
    if (blockIndex === null || blockIndex < 0) return null

    const hasGetBlockText = typeof editor.getBlockText === 'function'
    let fallbackLines: string[] | null = null
    if (!hasGetBlockText) {
      const snap = editor.captureSnapshot()
      try {
        fallbackLines = snap.toMarkdownString().split(/\r?\n/)
      } finally {
        snap.release()
      }
    }
    const readLine = (idx: number): string | undefined => {
      if (idx < 0) return undefined
      if (hasGetBlockText) return editor.getBlockText(idx)?.text
      return fallbackLines?.[idx]
    }
    let fmEnd = -1
    const firstLine = readLine(0)
    if (firstLine !== undefined && firstLine.trim() === '---') {
      const MAX_FRONTMATTER_SCAN_LINES = 200
      for (let i = 1; i <= MAX_FRONTMATTER_SCAN_LINES; i += 1) {
        const line = readLine(i)
        if (line === undefined) break
        if (line.trim() === '---') {
          fmEnd = i
          break
        }
      }
      if (fmEnd < 0 && fallbackLines) {
        fmEnd = fallbackLines.findIndex((l, i) => i > 0 && l.trim() === '---')
      }
    }
    const hasFrontMatter = fmEnd >= 2

    let blockEl = container.querySelector(`[${INKIVAYA_BLOCK_INDEX_ATTRIBUTE}="${blockIndex}"]`)
    if (!blockEl) {
      let bestSpan = Number.POSITIVE_INFINITY
      const candidates = container.querySelectorAll(GROUP_END_SELECTOR)
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i]
        const startAttr = candidate.getAttribute(INKIVAYA_BLOCK_INDEX_ATTRIBUTE)
        const endAttr = getGroupEndAttr(candidate)
        if (startAttr === null || endAttr === null) continue
        const start = Number(startAttr)
        const end = Number(endAttr)
        if (Number.isInteger(start) && Number.isInteger(end) && blockIndex >= start && blockIndex <= end) {
          const span = end - start
          if (span < bestSpan) {
            bestSpan = span
            blockEl = candidate
          }
        }
      }
    }

    const kind = blockEl?.getAttribute('data-block-kind') ?? ''
    const tag = blockEl?.tagName?.toLowerCase() ?? ''
    const cls = blockEl?.getAttribute('class') ?? ''
    const clsTokens = new Set(cls.split(/\s+/).filter(Boolean))

    let functionType = 'paragraphContent'
    const affiliation: InkivayaMenuAffiliationEntry[] = []

    const isFrontMatterEl =
      clsTokens.has('mu-frontmatter') || Boolean(blockEl?.closest?.('.mu-frontmatter'))
    const isMathEl =
      kind === 'math' ||
      kind === 'math-block' ||
      clsTokens.has('mu-math-block') ||
      Boolean(blockEl?.closest?.('.mu-math-block, [data-block-kind="math-block"]'))
    const isHtmlEl =
      kind === 'html-block' || clsTokens.has('mu-html-block') || Boolean(blockEl?.closest?.('.mu-html-block'))
    const isCodeEl =
      kind === 'code' || clsTokens.has('mu-code-block') || Boolean(blockEl?.closest?.('.mu-code-block'))
    const isTableEl =
      kind === 'table' ||
      tag === 'table' ||
      tag === 'tr' ||
      Boolean(blockEl?.closest?.('table.mu-table, .mu-table'))

    if (isFrontMatterEl) {
      functionType = 'codeContent'
      affiliation.push({ type: 'pre', functionType: 'frontmatter' })
    } else if (isMathEl) {
      functionType = 'codeContent'
      affiliation.push({ type: 'pre', functionType: 'multiplemath' })
    } else if (isHtmlEl) {
      functionType = 'codeContent'
      affiliation.push({ type: 'pre', functionType: 'html' })
    } else if (isCodeEl) {
      functionType = 'codeContent'
      affiliation.push({ type: 'pre', functionType: 'code' })
    } else if (isTableEl) {
      functionType = 'cellContent'
      affiliation.push({ type: 'figure', functionType: 'table' })
    } else if (/^h[1-6]$/.test(tag) || kind === 'heading') {
      const lvl = Number(blockEl?.getAttribute('data-heading-level') ?? (tag.slice(1) || '1'))
      const safeLvl = Number.isInteger(lvl) && lvl >= 1 && lvl <= 6 ? lvl : 1
      affiliation.push({ type: `h${safeLvl}` })
    } else if (kind === 'hr' || kind === 'thematic-break' || tag === 'hr' || clsTokens.has('mu-thematic-break')) {
      affiliation.push({ type: 'hr' })
    } else if (kind === 'blockquote' || tag === 'blockquote' || Boolean(blockEl?.closest?.('blockquote'))) {
      affiliation.push({ type: 'blockquote' })
    } else if (
      clsTokens.has('mu-task-list-item') ||
      kind === 'list-item' ||
      tag === 'li' ||
      tag === 'ul' ||
      tag === 'ol' ||
      Boolean(blockEl?.closest?.('li, ul, ol, .mu-task-list-item'))
    ) {
      const listEl =
        tag === 'ul' || tag === 'ol'
          ? blockEl
          : (blockEl?.closest?.('ul, ol') ?? null)
      const listTag = listEl?.tagName?.toLowerCase() ?? ''
      const listCls = listEl?.getAttribute('class') ?? ''
      const isTask =
        listCls.includes('mu-task-list') ||
        Boolean(blockEl?.matches?.('.mu-task-list-item, [data-task-list="true"]')) ||
        Boolean(listEl?.querySelector?.('input[type="checkbox"]'))
      const isOrdered = listTag === 'ol' || listCls.includes('mu-order-list')
      const lineText = readLine(blockIndex) ?? ''
      const next1 = readLine(blockIndex + 1)
      const next2 = readLine(blockIndex + 2)
      const prev1 = readLine(blockIndex - 1)
      const prev2 = readLine(blockIndex - 2)
      const isLooseListItem =
        listCls.includes('mu-loose-list') ||
        Boolean(listEl?.getAttribute?.('data-loose') === 'true') ||
        (next1 !== undefined &&
          next2 !== undefined &&
          next1.trim() === '' &&
          /^\s*(?:[-*+]|\d+[.)])\s+/.test(next2)) ||
        (prev1 !== undefined &&
          prev2 !== undefined &&
          prev1.trim() === '' &&
          /^\s*(?:[-*+]|\d+[.)])\s+/.test(prev2))
      if (isOrdered) {
        affiliation.push({ type: 'ol', isLooseListItem })
      } else if (isTask || /^\s*[-*+]\s+\[[ xX]\]\s+/.test(lineText)) {
        affiliation.push({ type: 'ul', listType: 'task', isLooseListItem })
      } else {
        affiliation.push({ type: 'ul', listType: 'bullet', isLooseListItem })
      }
    } else {
      // Fallback check against raw markdown line when the active block element
      // is virtualized or wrapped in a shared block element (e.g. frontmatter/math/html/hr).
      const line = readLine(blockIndex) ?? ''
      if (hasFrontMatter && fmEnd > 0 && blockIndex <= fmEnd) {
        functionType = 'codeContent'
        affiliation.push({ type: 'pre', functionType: 'frontmatter' })
      }
      if (affiliation.length === 0) {
        if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
          affiliation.push({ type: 'hr' })
        } else {
          affiliation.push({ type: 'p' })
        }
      }
    }

    const key = `inkivaya-block-${blockIndex}`
    return {
      start: { key, offset: 0, type: 'span', block: { functionType } },
      end: { key, offset: 0, type: 'span', block: { functionType } },
      affiliation,
      hasFrontMatter
    }
  }

  getSelectionLinkContext(): InkivayaSelectionLinkContext | null {
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper) return null
    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }

    const liveSel = editor.getSelection()
    let startGlobal: number | null = null
    let endGlobal: number | null = null
    if (liveSel && !liveSel.isCollapsed) {
      const a = mapper.docPositionToGlobal(liveSel.anchor)
      const b = mapper.docPositionToGlobal(liveSel.focus)
      startGlobal = Math.min(a, b)
      endGlobal = Math.max(a, b)
    } else if (
      this.lastNonCollapsedSelection &&
      this.lastNonCollapsedSelection.docVersion === editor.getDocVersion() &&
      this.lastNonCollapsedSelection.endGlobal > this.lastNonCollapsedSelection.startGlobal
    ) {
      startGlobal = this.lastNonCollapsedSelection.startGlobal
      endGlobal = this.lastNonCollapsedSelection.endGlobal
    } else if (liveSel) {
      const pos = mapper.docPositionToGlobal(liveSel.focus)
      // Check if collapsed caret sits inside an existing [label](href) link.
      const linkRe = /\[([^\]]+)\]\(([^)]+)\)/g
      let match: RegExpExecArray | null
      while ((match = linkRe.exec(markdown)) !== null) {
        const mStart = match.index
        const mEnd = mStart + match[0].length
        if (pos >= mStart && pos <= mEnd) {
          return {
            startGlobal: mStart,
            endGlobal: mEnd,
            label: match[1],
            existingHref: match[2],
            markdown
          }
        }
      }
      return null
    }

    if (startGlobal === null || endGlobal === null || endGlobal <= startGlobal) {
      return null
    }
    const clampedStart = Math.max(0, Math.min(startGlobal, markdown.length))
    const clampedEnd = Math.max(clampedStart, Math.min(endGlobal, markdown.length))
    const selected = markdown.slice(clampedStart, clampedEnd)
    if (!selected) return null
    return {
      startGlobal: clampedStart,
      endGlobal: clampedEnd,
      label: selected,
      existingHref: null,
      markdown
    }
  }

  applyLinkCompletion(
    startGlobal: number,
    endGlobal: number,
    label: string,
    destination: string
  ): boolean {
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper || this.options.readOnly) return false
    editor.setSelection({
      anchor: mapper.globalToDocPosition(startGlobal),
      focus: mapper.globalToDocPosition(endGlobal),
      isCollapsed: false,
      affinity: 'trailing'
    })
    const replacement = `[${label}](${destination})`
    editor.insertTextAtSelection(replacement, { isolate: true })
    this.lastNonCollapsedSelection = null
    this.focus()
    return true
  }

  onHeadingCollapseChange(
    listener: (state: InkivayaHeadingCollapseEntry[]) => void
  ): () => void {
    this.headingCollapseListeners.add(listener)
    return () => {
      this.headingCollapseListeners.delete(listener)
    }
  }

  getHeadingCollapseState(): InkivayaHeadingCollapseEntry[] {
    const entries = this.getOutlineSnapshot()
    const collapsibleMap = this.computeCollapsibleHeadingMap(entries)
    return entries.map((entry) => ({
      key: entry.slug,
      level: entry.lvl,
      collapsed: this.collapsedHeadingSlugs.has(entry.slug),
      collapsible: Boolean(collapsibleMap.get(entry.slug))
    }))
  }

  setHeadingCollapsed(slug: string, collapsed: boolean): void {
    if (!slug) return
    const changed = collapsed
      ? !this.collapsedHeadingSlugs.has(slug)
      : this.collapsedHeadingSlugs.has(slug)
    const savedScrollTop =
      !collapsed && changed ? this.preCollapseScrollTopBySlug.get(slug) : undefined
    if (collapsed && changed && this.container) {
      this.preCollapseScrollTopBySlug.set(slug, this.container.scrollTop)
    } else if (!collapsed) {
      this.preCollapseScrollTopBySlug.delete(slug)
    }
    if (collapsed) this.collapsedHeadingSlugs.add(slug)
    else this.collapsedHeadingSlugs.delete(slug)
    if (changed) {
      this.syncHeadingDomAndCollapse(true)
      if (savedScrollTop !== undefined && this.container) {
        const targetContainer = this.container
        const restore = (): void => {
          if (this.container !== targetContainer) return
          const maxScroll = Math.max(0, targetContainer.scrollHeight - targetContainer.clientHeight)
          const next = Math.min(maxScroll, Math.max(0, savedScrollTop))
          if (Math.abs(targetContainer.scrollTop - next) > 1) {
            targetContainer.scrollTop = next
          }
        }
        restore()
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(restore)
        }
      }
    }
  }

  setHeadingCollapseState(
    state: ReadonlyArray<{ key: string; collapsed: boolean }>
  ): void {
    const next = new Set<string>()
    for (const entry of state) {
      if (entry.key && entry.collapsed) {
        next.add(entry.key)
      }
    }
    if (next.size === this.collapsedHeadingSlugs.size) {
      let identical = true
      for (const key of next) {
        if (!this.collapsedHeadingSlugs.has(key)) {
          identical = false
          break
        }
      }
      if (identical) return
    }
    this.collapsedHeadingSlugs = next
    this.syncHeadingDomAndCollapse(true)
  }

  collapseAllHeadings(): void {
    const entries = this.getOutlineSnapshot()
    const collapsibleMap = this.computeCollapsibleHeadingMap(entries)
    this.collapsedHeadingSlugs.clear()
    for (const entry of entries) {
      if (collapsibleMap.get(entry.slug)) {
        this.collapsedHeadingSlugs.add(entry.slug)
      }
    }
    this.syncHeadingDomAndCollapse(true)
  }

  expandAllHeadings(): void {
    if (this.collapsedHeadingSlugs.size === 0) return
    this.collapsedHeadingSlugs.clear()
    this.preCollapseScrollTopBySlug.clear()
    this.syncHeadingDomAndCollapse(true)
  }

  toggleCurrentHeadingCollapse(): void {
    const range = this.editor?.getSelectionBlockRange() ?? null
    const cursorBlock = range?.[0] ?? null
    if (cursorBlock === null) return
    const entries = this.getOutlineSnapshot()
    let target: EditorTocItem | null = null
    for (const entry of entries) {
      if (entry.blockIndex <= cursorBlock) target = entry
      else break
    }
    if (!target) return
    this.setHeadingCollapsed(target.slug, !this.collapsedHeadingSlugs.has(target.slug))
  }

  revealHeadingTarget(slug: string): boolean {
    if (!slug) return false
    const entries = this.getOutlineSnapshot()
    const targetIdx = entries.findIndex((entry) => entry.slug === slug)
    if (targetIdx < 0) return false
    const targetLevel = entries[targetIdx].lvl
    let maxLevel = targetLevel
    let changed = false
    for (let i = targetIdx - 1; i >= 0; i -= 1) {
      const candidate = entries[i]
      if (candidate.lvl < maxLevel) {
        maxLevel = candidate.lvl
        if (this.collapsedHeadingSlugs.delete(candidate.slug)) {
          changed = true
        }
        if (maxLevel <= 1) break
      }
    }
    if (changed) {
      this.syncHeadingDomAndCollapse(true)
    }
    return changed
  }

  private stabilizeOutlineEntries(raw: readonly EditorTocItem[]): EditorTocItem[] {
    const state = this.headingSlugState
    const blockIdByIndex = new Map<number, string>()
    if (this.container) {
      const headings = this.container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR)
      for (const el of Array.from(headings)) {
        const idx = resolveHeadingBlockIndex(el)
        const blockId = el.getAttribute('data-block-id')
        if (idx !== null && blockId) {
          blockIdByIndex.set(idx, blockId)
        }
      }
    }

    const used = new Set<string>()
    const nextByBlockId = new Map<string, string>()
    const nextByIndexLevel = new Map<string, string>()
    const stabilized: EditorTocItem[] = []

    const claimUnique = (preferred: string): string => {
      const base = preferred || 'heading'
      if (!used.has(base)) {
        used.add(base)
        return base
      }
      let n = 2
      while (used.has(`${base}-${n}`)) n += 1
      const unique = `${base}-${n}`
      used.add(unique)
      return unique
    }

    for (const item of raw) {
      const blockId = blockIdByIndex.get(item.blockIndex)
      const indexLevelKey = `${item.blockIndex}:${item.lvl}`
      let assigned: string | undefined
      if (blockId && state.byBlockId.has(blockId)) {
        const prev = state.byBlockId.get(blockId)!
        if (!used.has(prev)) {
          assigned = prev
          used.add(prev)
        }
      }
      if (!assigned && state.byIndexLevel.has(indexLevelKey)) {
        const prev = state.byIndexLevel.get(indexLevelKey)!
        if (!used.has(prev)) {
          assigned = prev
          used.add(prev)
        }
      }
      if (!assigned) {
        assigned = claimUnique(item.slug)
      }
      if (blockId) nextByBlockId.set(blockId, assigned)
      nextByIndexLevel.set(indexLevelKey, assigned)
      stabilized.push({
        content: item.content,
        lvl: item.lvl,
        slug: assigned,
        blockIndex: item.blockIndex
      })
    }

    state.byBlockId = nextByBlockId
    state.byIndexLevel = nextByIndexLevel
    state.prevEntries = stabilized

    // Drop collapsed slugs for headings that no longer exist in the document.
    for (const existingSlug of Array.from(this.collapsedHeadingSlugs)) {
      if (!used.has(existingSlug)) {
        this.collapsedHeadingSlugs.delete(existingSlug)
      }
    }
    return stabilized
  }

  setLocale(locale: string): void {
    const normalized = (locale || '').trim().toLowerCase()
    this.emptyHint = normalized.startsWith('zh') ? '输入 / 插入段落' : 'Type / to insert...'
    this.syncEmptyHints()
  }

  getCursorOffset(): {
    anchor: { line: number; ch: number }
    focus: { line: number; ch: number }
  } | null {
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper) return null
    let anchorGlobal: number | null = null
    let focusGlobal: number | null = null
    const doc = this.selectionChangeDoc ?? this.container?.ownerDocument ?? null
    const domSel = doc?.getSelection?.()
    if (
      this.container &&
      domSel &&
      domSel.rangeCount > 0 &&
      domSel.focusNode &&
      this.container.contains(domSel.focusNode)
    ) {
      const resolveNode = (n: Node, off: number): number | null => {
        const el = n.nodeType === 1 ? (n as Element) : n.parentElement
        const blockEl = el?.closest?.('[data-block-index]')
        if (!blockEl) return null
        const idx = Number(blockEl.getAttribute('data-block-index'))
        const rel = resolveDomOffsetInBlock(blockEl, n, off)
        if (!Number.isInteger(idx) || rel === null) return null
        return Math.max(0, mapper.docPositionToGlobal({ blockIndex: idx, utf16Offset: rel }))
      }
      focusGlobal = resolveNode(domSel.focusNode, domSel.focusOffset)
      anchorGlobal =
        domSel.anchorNode && this.container.contains(domSel.anchorNode)
          ? resolveNode(domSel.anchorNode, domSel.anchorOffset)
          : focusGlobal
    }
    if (focusGlobal === null) {
      const sel = editor.getSelection()
      if (!sel) return null
      focusGlobal = Math.max(0, mapper.docPositionToGlobal(sel.focus))
      anchorGlobal = Math.max(0, mapper.docPositionToGlobal(sel.anchor))
    }
    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const toLineCh = (globalOff: number): { line: number; ch: number } => {
      const clamped = Math.min(globalOff, markdown.length)
      let line = 0
      let lineStart = 0
      for (let i = 0; i < clamped; i++) {
        if (markdown.charCodeAt(i) === 0x0a) {
          line += 1
          lineStart = i + 1
        }
      }
      return { line, ch: clamped - lineStart }
    }
    return {
      anchor: toLineCh(anchorGlobal ?? focusGlobal),
      focus: toLineCh(focusGlobal)
    }
  }

  moveHeadingSection(
    sourceBlockIndex: number,
    targetBlockIndex: number,
    position: 'before' | 'after'
  ): { moved: boolean; nextHeadingIndex: number } {
    const editor = this.editor
    if (!editor || this.options.readOnly) {
      return { moved: false, nextHeadingIndex: sourceBlockIndex }
    }
    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
    const lines = markdown.replace(/\r\n/g, '\n').split('\n')
    const headings: Array<{ line: number; level: number }> = []
    let fenceChar: '`' | '~' | null = null
    let fenceLen = 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!fenceChar) {
        const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
        if (fenceMatch) {
          fenceChar = fenceMatch[1][0] === '~' ? '~' : '`'
          fenceLen = fenceMatch[1].length
          continue
        }
        const hMatch = /^ {0,3}(#{1,6})(?:[ \t]+.*|[ \t]*)$/.exec(line)
        if (hMatch) {
          headings.push({ line: i, level: hMatch[1].length })
        }
      } else {
        const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
        if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
          fenceChar = null
          fenceLen = 0
        }
      }
    }
    const srcIdx = headings.findIndex((h) => h.line === sourceBlockIndex)
    const tgtIdx = headings.findIndex((h) => h.line === targetBlockIndex)
    if (srcIdx === -1 || tgtIdx === -1 || srcIdx === tgtIdx) {
      return { moved: false, nextHeadingIndex: sourceBlockIndex }
    }
    const srcStart = headings[srcIdx].line
    const srcLevel = headings[srcIdx].level
    let srcEnd = lines.length
    for (let i = srcIdx + 1; i < headings.length; i++) {
      if (headings[i].level <= srcLevel) {
        srcEnd = headings[i].line
        break
      }
    }
    const tgtStart = headings[tgtIdx].line
    const tgtLevel = headings[tgtIdx].level
    if (tgtStart >= srcStart && tgtStart < srcEnd) {
      return { moved: false, nextHeadingIndex: sourceBlockIndex }
    }
    let tgtEnd = lines.length
    for (let i = tgtIdx + 1; i < headings.length; i++) {
      if (headings[i].level <= tgtLevel) {
        tgtEnd = headings[i].line
        break
      }
    }
    // Trim trailing blank lines from moved slice and keep a clean blank separator between sections.
    const movedSlice = lines.slice(srcStart, srcEnd)
    while (movedSlice.length > 0 && movedSlice[movedSlice.length - 1].trim() === '') {
      movedSlice.pop()
    }
    const remaining = [...lines.slice(0, srcStart), ...lines.slice(srcEnd)]
    while (remaining.length > 0 && remaining[remaining.length - 1].trim() === '') {
      remaining.pop()
    }
    const rawInsertAt = position === 'before' ? tgtStart : tgtEnd
    const adjustedInsertAt = rawInsertAt > srcStart ? rawInsertAt - (srcEnd - srcStart) : rawInsertAt
    const clampedInsert = Math.max(0, Math.min(remaining.length, adjustedInsertAt))
    const prefix = remaining.slice(0, clampedInsert)
    const suffix = remaining.slice(clampedInsert)
    while (prefix.length > 0 && prefix[prefix.length - 1].trim() === '') {
      prefix.pop()
    }
    while (suffix.length > 0 && suffix[0].trim() === '') {
      suffix.shift()
    }
    const nextLines: string[] = []
    if (prefix.length > 0) {
      nextLines.push(...prefix, '')
    }
    const nextHeadingIndex = nextLines.length
    nextLines.push(...movedSlice)
    if (suffix.length > 0) {
      nextLines.push('', ...suffix)
    }
    this.replaceContent(nextLines.join(eol))
    this.syncHeadingDomAndCollapse(false, true)
    return { moved: true, nextHeadingIndex }
  }

  private syncEmptyHints(): void {
    const container = this.container
    if (!container) return
    if (
      !this.hadEmptyHintDom &&
      (this.lastKnownBlockCount > 1 || this.cachedHeadingSlugByIndex.size > 0)
    ) {
      return
    }
    const paragraphs = container.querySelectorAll(
      'p.mu-paragraph, [data-block-kind="paragraph"], [data-block-kind="blank"]'
    )
    let anyHint = false
    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i] as HTMLElement
      const isEmpty = (p.textContent ?? '').length === 0
      if (isEmpty && paragraphs.length === 1 && !this.options.hideQuickInsertHint) {
        if (p.getAttribute?.('empty-hint') !== this.emptyHint) {
          p.setAttribute?.('empty-hint', this.emptyHint)
        }
        anyHint = true
      } else if (p.getAttribute?.('empty-hint') != null) {
        p.removeAttribute?.('empty-hint')
      }
    }
    this.hadEmptyHintDom = anyHint
  }

  private computeCollapsibleHeadingMap(
    entries: readonly EditorTocItem[]
  ): Map<string, boolean> {
    const result = new Map<string, boolean>()
    if (entries.length === 0) return result
    const totalBlocks = this.getTotalBlockCountForCollapse(entries)
    let lines: string[] | null = null
    if (!this.editor?.surface.isWindowed()) {
      const snap = this.editor?.captureSnapshot()
      try {
        lines = snap ? snap.toMarkdownString().replace(/\r\n/g, '\n').split('\n') : null
      } finally {
        snap?.release()
      }
    }
    const hasExactLineMap = Boolean(lines && lines.length === totalBlocks)
    const mountedByIdx = new Map<number, HTMLElement>()
    if (!hasExactLineMap && this.container) {
      const blocks = this.container.querySelectorAll(`[${INKIVAYA_BLOCK_INDEX_ATTRIBUTE}]`)
      for (const node of Array.from(blocks)) {
        const el = node as HTMLElement
        const raw = el.getAttribute(INKIVAYA_BLOCK_INDEX_ATTRIBUTE)
        const parsed = raw === null ? Number.NaN : Number(raw)
        if (Number.isInteger(parsed)) mountedByIdx.set(parsed, el)
      }
    }
    for (let i = 0; i < entries.length; i += 1) {
      const current = entries[i]
      let nextStop = totalBlocks
      for (let j = i + 1; j < entries.length; j += 1) {
        if (entries[j].lvl <= current.lvl) {
          nextStop = entries[j].blockIndex
          break
        }
      }
      if (nextStop <= current.blockIndex + 1) {
        result.set(current.slug, false)
        continue
      }
      if (hasExactLineMap && lines) {
        let hasContent = false
        for (let idx = current.blockIndex + 1; idx < nextStop; idx++) {
          if ((lines[idx] ?? '').trim().length > 0) {
            hasContent = true
            break
          }
        }
        result.set(current.slug, hasContent)
      } else {
        let hasContent = false
        for (let idx = current.blockIndex + 1; idx < nextStop; idx++) {
          const el = mountedByIdx.get(idx)
          if (!el) {
            // Unmounted block in a virtualized document may hold content.
            hasContent = true
            break
          }
          if ((el.textContent ?? '').trim().length > 0 || el.getAttribute('data-block-kind') !== 'blank') {
            hasContent = true
            break
          }
        }
        result.set(current.slug, hasContent)
      }
    }
    return result
  }

  private readBlockCount(): number {
    if (typeof this.editor?.getBlockCount === 'function') {
      const editorCount = this.editor.getBlockCount()
      if (typeof editorCount === 'number' && editorCount >= 0) return editorCount
    }
    const raw = this.container?.getAttribute('data-virtual-total-blocks')
    if (raw) {
      const parsed = Number(raw)
      if (Number.isInteger(parsed) && parsed > 0) return parsed
    }
    const mapperCount = (this.editor?.getSelectionMapper() as { blockCount?: number } | null)?.blockCount
    return typeof mapperCount === 'number' && mapperCount > 0 ? mapperCount : 0
  }

  private getTotalBlockCountForCollapse(entries: readonly EditorTocItem[]): number {
    let maxIdx = entries.reduce((max, item) => Math.max(max, item.blockIndex), -1)
    const knownCount = this.readBlockCount()
    if (knownCount > 0) {
      return Math.max(maxIdx + 1, knownCount)
    }
    if (this.container) {
      const blocks = this.container.querySelectorAll(`[${INKIVAYA_BLOCK_INDEX_ATTRIBUTE}]`)
      for (const el of Array.from(blocks)) {
        const raw = el.getAttribute(INKIVAYA_BLOCK_INDEX_ATTRIBUTE)
        const parsed = raw === null ? Number.NaN : Number(raw)
        if (Number.isInteger(parsed) && parsed > maxIdx) {
          maxIdx = parsed
        }
      }
    }
    return maxIdx + 1
  }

  private syncHeadingDomAndCollapse(emitListeners = false, emitOutline = false): void {
    const container = this.container
    if (!container || this.isSyncingHeadingDom || !this.editor) return
    this.isSyncingHeadingDom = true
    try {
      const entries =
        emitOutline || this.lastOutlineSignature === ''
          ? this.getOutlineSnapshot()
          : this.headingSlugState.prevEntries
      let outlineChanged = false
      if (emitOutline || this.lastOutlineSignature === '') {
        const outlineSig = entries
          .map((e) => `${e.blockIndex}:${e.lvl}:${e.slug}:${e.content}`)
          .join('\n')
        if (outlineSig !== this.lastOutlineSignature) {
          this.lastOutlineSignature = outlineSig
          outlineChanged = true
          for (const listener of this.outlineListeners) {
            listener(entries)
          }
        }
      }
      if (outlineChanged || !this.headingSlugMapValid) {
        const nextSlugMap = new Map<number, string>()
        for (const entry of entries) {
          if (
            typeof entry.blockIndex === 'number' &&
            Number.isInteger(entry.blockIndex) &&
            typeof entry.slug === 'string' &&
            entry.slug.length > 0
          ) {
            nextSlugMap.set(entry.blockIndex, entry.slug)
          }
        }
        this.cachedHeadingSlugByIndex = nextSlugMap
        this.headingSlugMapValid = true
      }
      const slugByIndex = this.cachedHeadingSlugByIndex
      this.syncEmptyHints()
      const collapseSlugsKey =
        this.collapsedHeadingSlugs.size === 0
          ? ''
          : Array.from(this.collapsedHeadingSlugs).sort().join('\0')
      const needsRecomputeCollapsible =
        this.cachedCollapsibleMap === null ||
        this.collapsibleDirty ||
        outlineChanged
      const collapseSlugsChanged = collapseSlugsKey !== this.cachedCollapseSlugsKey

      let collapsibleMap: Map<string, boolean>
      if (needsRecomputeCollapsible || !this.cachedCollapsibleMap) {
        collapsibleMap = this.computeCollapsibleHeadingMap(entries)
        this.cachedCollapsibleMap = collapsibleMap
        this.collapsibleDirty = false
      } else {
        collapsibleMap = this.cachedCollapsibleMap
      }

      // Sync collapsed block ranges directly into kernel virtual scrolling so
      // collapsed blocks occupy 0px height and are evicted instead of being hidden only via CSS.
      let hiddenRanges = this.cachedHiddenRanges
      if (needsRecomputeCollapsible || collapseSlugsChanged) {
        if (this.collapsedHeadingSlugs.size === 0) {
          hiddenRanges = []
        } else {
          const totalBlocks = this.getTotalBlockCountForCollapse(entries)
          hiddenRanges = this.computeHiddenRanges(entries, totalBlocks)
        }
        const prevRanges = this.cachedHiddenRanges
        const rangesChanged =
          prevRanges.length !== hiddenRanges.length ||
          prevRanges.some((r, idx) => r.start !== hiddenRanges[idx].start || r.end !== hiddenRanges[idx].end)
        this.cachedHiddenRanges = hiddenRanges
        this.cachedCollapseSlugsKey = collapseSlugsKey
        if (rangesChanged) {
          this.editor.setCollapsedRanges(hiddenRanges)
        }
      }

      const doc = container.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
      const headings = container.querySelectorAll(TOP_LEVEL_HEADINGS_SELECTOR)

      for (const node of Array.from(headings)) {
        const headingEl = node as HTMLElement
        const idx = resolveHeadingBlockIndex(headingEl)
        const slug = idx !== null ? slugByIndex.get(idx) : undefined
        if (slug) {
          if (headingEl.getAttribute(TOC_HEADING_SLUG_ATTRIBUTE) !== slug) {
            headingEl.setAttribute(TOC_HEADING_SLUG_ATTRIBUTE, slug)
          }
        } else if (headingEl.getAttribute(TOC_HEADING_SLUG_ATTRIBUTE) !== null) {
          headingEl.removeAttribute(TOC_HEADING_SLUG_ATTRIBUTE)
        }
        const collapsible = slug ? Boolean(collapsibleMap.get(slug)) : false
        const existingBtn =
          typeof headingEl.querySelector === 'function'
            ? (headingEl.querySelector(
              `:scope > button.${COLLAPSE_TOGGLE_CLASS}`
            ) as HTMLButtonElement | null)
            : null

        const existingCopyBtn =
          typeof headingEl.querySelector === 'function'
            ? (headingEl.querySelector(
              `:scope > i.${COPY_HEADER_LINK_CLASS}`
            ) as HTMLElement | null)
            : null
        const existingEllipsis =
          typeof headingEl.querySelector === 'function'
            ? (headingEl.querySelector(
              `:scope > span.${COLLAPSE_ELLIPSIS_CLASS}`
            ) as HTMLElement | null)
            : null

        if (
          slug &&
          doc &&
          typeof doc.createElement === 'function' &&
          headingEl.style &&
          typeof headingEl.appendChild === 'function'
        ) {
          let copyBtn = existingCopyBtn
          if (!copyBtn) {
            copyBtn = doc.createElement('i')
            copyBtn.className = COPY_HEADER_LINK_CLASS
            copyBtn.setAttribute('role', 'button')
            copyBtn.setAttribute('tabindex', '0')
            copyBtn.setAttribute('aria-label', 'Copy link to heading')
            copyBtn.setAttribute('contenteditable', 'false')
            copyBtn.style.display = 'inline-flex'
            copyBtn.style.alignItems = 'center'
            copyBtn.style.justifyContent = 'center'
            copyBtn.style.marginLeft = '6px'
            copyBtn.style.verticalAlign = 'middle'
            copyBtn.style.cursor = 'pointer'
            copyBtn.style.color = 'var(--text-secondary, #59636e)'
            if (typeof doc.createElementNS === 'function') {
              copyBtn.appendChild(createCopyLinkSvg(doc))
            }
            const triggerCopy = (event: Event): void => {
              event.preventDefault()
              event.stopPropagation()
              const targetSlug = copyBtn?.getAttribute('data-heading-slug')
              if (!targetSlug) return
              this.copyAnchorHandler?.(targetSlug)
            }
            copyBtn.addEventListener('pointerdown', (event) => {
              event.preventDefault()
              event.stopPropagation()
            })
            copyBtn.addEventListener('mousedown', (event) => {
              event.preventDefault()
              event.stopPropagation()
            })
            copyBtn.addEventListener('click', triggerCopy)
            copyBtn.addEventListener('keydown', (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                triggerCopy(event)
              }
            })
            headingEl.appendChild(copyBtn)
          }
          if (copyBtn.getAttribute('data-heading-slug') !== slug) {
            copyBtn.setAttribute('data-heading-slug', slug)
          }
        } else {
          existingCopyBtn?.remove?.()
        }

        if (
          !slug ||
          !collapsible ||
          !doc ||
          typeof doc.createElement !== 'function' ||
          !headingEl.style ||
          typeof headingEl.appendChild !== 'function'
        ) {
          existingBtn?.remove?.()
          existingEllipsis?.remove?.()
          continue
        }

        const isMacPlatform =
          typeof process !== 'undefined' ? process.platform === 'darwin' : /Mac/i.test(navigator.platform)
        const collapseShortcutHint = isMacPlatform ? '⌘⌥[' : 'Ctrl+['
        const collapsed = this.collapsedHeadingSlugs.has(slug)
        if (headingEl.style.position === '') {
          headingEl.style.position = 'relative'
        }

        let btn = existingBtn
        if (!btn) {
          const button = doc.createElement('button')
          btn = button
          button.type = 'button'
          button.className = COLLAPSE_TOGGLE_CLASS
          button.setAttribute('data-testid', COLLAPSE_TOGGLE_TEST_ID)
          button.setAttribute('contenteditable', 'false')
          button.style.position = 'absolute'
          button.style.left = '-20px'
          button.style.top = '50%'
          button.style.transform = 'translateY(-50%)'
          button.style.width = '18px'
          button.style.height = '18px'
          button.style.padding = '0'
          button.style.border = 'none'
          button.style.borderRadius = 'var(--radius-sm, 4px)'
          button.style.background = 'transparent'
          button.style.color = 'var(--text-secondary, #59636e)'
          button.style.display = 'inline-flex'
          button.style.alignItems = 'center'
          button.style.justifyContent = 'center'
          button.style.cursor = 'pointer'
          button.style.userSelect = 'none'
          button.style.opacity = collapsed ? '1' : '0.35'
          button.addEventListener('pointerdown', (event) => {
            event.preventDefault()
            event.stopPropagation()
          })
          button.addEventListener('mousedown', (event) => {
            event.preventDefault()
            event.stopPropagation()
          })
          button.addEventListener('mouseenter', () => {
            button.style.background = 'var(--surface-hover, rgba(128,128,128,0.12))'
            button.style.opacity = '1'
          })
          button.addEventListener('mouseleave', () => {
            button.style.background = 'transparent'
            const nowCollapsed = button.getAttribute('aria-expanded') === 'false'
            button.style.opacity = nowCollapsed ? '1' : '0.35'
          })
          button.addEventListener('focus', () => {
            button.style.outline = '1px solid var(--color-accent-focus, #4c7ef3)'
            button.style.opacity = '1'
          })
          button.addEventListener('blur', () => {
            button.style.outline = ''
            const nowCollapsed = button.getAttribute('aria-expanded') === 'false'
            button.style.opacity = nowCollapsed ? '1' : '0.35'
          })
          button.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              const targetSlug = button.getAttribute('data-heading-slug')
              if (!targetSlug) return
              this.setHeadingCollapsed(
                targetSlug,
                !this.collapsedHeadingSlugs.has(targetSlug)
              )
            }
          })
          button.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
            const targetSlug = button.getAttribute('data-heading-slug')
            if (!targetSlug) return
            this.setHeadingCollapsed(
              targetSlug,
              !this.collapsedHeadingSlugs.has(targetSlug)
            )
          })
          headingEl.appendChild(button)
        }

        const expectedExpanded = collapsed ? 'false' : 'true'
        if (
          btn.getAttribute('data-heading-slug') !== slug ||
          btn.getAttribute('aria-expanded') !== expectedExpanded
        ) {
          btn.setAttribute('data-heading-slug', slug)
          btn.setAttribute('aria-expanded', expectedExpanded)
          btn.setAttribute('aria-label', collapsed ? 'Expand section' : 'Collapse section')
          btn.setAttribute(
            'title',
            collapsed
              ? `展开章节 (${collapseShortcutHint})`
              : `折叠章节 (${collapseShortcutHint})`
          )
          btn.style.opacity = collapsed ? '1' : '0.35'
          const prevSvg = btn.firstChild as SVGSVGElement | null
          if (!prevSvg || prevSvg.tagName?.toLowerCase() !== 'svg') {
            btn.replaceChildren(createCollapseChevronSvg(doc, collapsed))
          } else {
            prevSvg.style.transform = collapsed ? 'rotate(0deg)' : 'rotate(90deg)'
          }
        }

        if (collapsed) {
          let ellipsis = existingEllipsis
          if (!ellipsis) {
            ellipsis = doc.createElement('span')
            ellipsis.className = COLLAPSE_ELLIPSIS_CLASS
            ellipsis.setAttribute('data-testid', COLLAPSE_ELLIPSIS_TEST_ID)
            ellipsis.setAttribute('role', 'button')
            ellipsis.setAttribute('tabindex', '0')
            ellipsis.setAttribute('aria-label', 'Expand collapsed section')
            ellipsis.setAttribute('contenteditable', 'false')
            ellipsis.textContent = '…'
            ellipsis.style.display = 'inline-flex'
            ellipsis.style.alignItems = 'center'
            ellipsis.style.marginLeft = '6px'
            ellipsis.style.padding = '0 6px'
            ellipsis.style.fontSize = '12px'
            ellipsis.style.lineHeight = '1.2'
            ellipsis.style.borderRadius = 'var(--radius-sm, 4px)'
            ellipsis.style.background = 'var(--surface-hover, rgba(128,128,128,0.14))'
            ellipsis.style.color = 'var(--text-secondary, #59636e)'
            ellipsis.style.cursor = 'pointer'
            ellipsis.style.verticalAlign = 'middle'
            const expand = (event: Event): void => {
              event.preventDefault()
              event.stopPropagation()
              const targetSlug = ellipsis?.getAttribute('data-heading-slug')
              if (!targetSlug) return
              this.setHeadingCollapsed(targetSlug, false)
            }
            ellipsis.addEventListener('pointerdown', (event) => {
              event.preventDefault()
              event.stopPropagation()
            })
            ellipsis.addEventListener('click', expand)
            ellipsis.addEventListener('keydown', (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                expand(event)
              }
            })
            headingEl.appendChild(ellipsis)
          }
          ellipsis.setAttribute('data-heading-slug', slug)
        } else {
          existingEllipsis?.remove?.()
        }
      }

      if (emitListeners || needsRecomputeCollapsible || collapseSlugsChanged) {
        const stateSnapshot = entries.map((entry) => ({
          key: entry.slug,
          level: entry.lvl,
          collapsed: this.collapsedHeadingSlugs.has(entry.slug),
          collapsible: Boolean(collapsibleMap.get(entry.slug))
        }))
        const signature = JSON.stringify(stateSnapshot)
        if (emitListeners || signature !== this.lastCollapseSignature) {
          this.lastCollapseSignature = signature
          for (const listener of this.headingCollapseListeners) {
            listener(stateSnapshot)
          }
        }
      }
    } finally {
      const pendingRecords = this.headingMutationObserver?.takeRecords()
      if (pendingRecords?.length) {
        this.clearStaleCollapsedMarkersFromRecords(pendingRecords)
      }
      this.isSyncingHeadingDom = false
    }
  }

  private clearStaleCollapsedMarkersFromRecords(records: readonly MutationRecord[]): void {
    if (this.hadCollapsedHiddenDom || this.collapsedHeadingSlugs.size > 0) return
    for (let i = 0; i < records.length; i += 1) {
      const added = records[i].addedNodes
      for (let j = 0; j < added.length; j += 1) {
        const node = added[j]
        if (node.nodeType === 1) {
          const el = node as HTMLElement
          if (el.getAttribute(COLLAPSED_HIDDEN_ATTR) === 'true') {
            el.hidden = false
            el.removeAttribute(COLLAPSED_HIDDEN_ATTR)
            if (el.style?.display === 'none' && el.getAttribute('data-block-kind') !== 'blank') {
              el.style.display = ''
            }
          }
        }
      }
    }
  }

  private attachHeadingMutationObserver(container: HTMLElement): void {
    if (
      typeof MutationObserver === 'undefined' ||
      (typeof Node !== 'undefined' && !(container instanceof Node))
    ) {
      return
    }
    this.headingMutationObserver?.disconnect()
    const observer = new MutationObserver((records) => {
      if (this.isSyncingHeadingDom || !this.editor) return
      this.clearStaleCollapsedMarkersFromRecords(records)
      if (this.headingSyncQueued) return
      this.headingSyncQueued = true
      queueMicrotask(() => {
        this.headingSyncQueued = false
        this.syncHeadingDomAndCollapse()
      })
    })
    observer.observe(container, { childList: true, subtree: true })
    this.headingMutationObserver = observer
  }

  private clearHeadingDomAndCollapse(): void {
    this.headingMutationObserver?.disconnect()
    this.headingMutationObserver = null
    this.headingSyncQueued = false
    const container = this.container
    if (container) {
      for (const btn of Array.from(container.querySelectorAll(`button.${COLLAPSE_TOGGLE_CLASS}`))) {
        btn.remove()
      }
      for (const copyBtn of Array.from(container.querySelectorAll(`i.${COPY_HEADER_LINK_CLASS}`))) {
        copyBtn.remove()
      }
      for (const pill of Array.from(container.querySelectorAll(`span.${COLLAPSE_ELLIPSIS_CLASS}`))) {
        pill.remove()
      }
      for (const node of Array.from(container.querySelectorAll(`[${COLLAPSED_HIDDEN_ATTR}="true"]`))) {
        const el = node as HTMLElement
        el.hidden = false
        el.removeAttribute(COLLAPSED_HIDDEN_ATTR)
        if (el.style) el.style.display = ''
      }
    }
    this.headingCollapseListeners.clear()
    this.outlineListeners.clear()
    this.headingSlugState = createHeadingSlugState()
    this.collapsedHeadingSlugs.clear()
    this.preCollapseScrollTopBySlug.clear()
    this.lastCollapseSignature = ''
    this.lastOutlineSignature = ''
    this.lastKnownBlockCount = 0
    this.lastActiveBlockWasHeading = false
    this.cachedCollapsibleMap = null
    this.cachedHeadingSlugByIndex = new Map()
    this.headingSlugMapValid = false
    this.cachedHiddenRanges = []
    this.cachedCollapseSlugsKey = ''
    this.hadCollapsedHiddenDom = false
    this.hadEmptyHintDom = false
    this.collapsibleDirty = true
  }

  revealAnchorById(anchorId: string, options?: { viewportOffset?: number }): boolean {
    if (this.delegated?.revealAnchorById) return this.delegated.revealAnchorById(anchorId, options)
    const revealed = this.editor?.revealAnchorById(anchorId, options) ?? false
    if (revealed && this.container && this.editor) {
      this.container.scrollTop = this.editor.scrollTop
      this.syncHeadingDomAndCollapse()
    }
    return revealed
  }

  setCursorByOffset(cursor: { anchor: { line: number; ch: number }; focus: { line: number; ch: number } }): boolean {
    if (this.delegated?.setCursorByOffset) return this.delegated.setCursorByOffset(cursor)
    const editor = this.editor
    if (!editor || !cursor?.anchor || !cursor?.focus) return false
    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const lineChToOffset = (pos: { line: number; ch: number }): number => {
      const targetLine = Math.max(0, Math.trunc(pos.line))
      const targetCh = Math.max(0, Math.trunc(pos.ch))
      let line = 0
      let offset = 0
      while (line < targetLine && offset < markdown.length) {
        const lf = markdown.indexOf('\n', offset)
        if (lf === -1) {
          offset = markdown.length
          break
        }
        offset = lf + 1
        line += 1
      }
      const nextLf = markdown.indexOf('\n', offset)
      const lineEnd = nextLf === -1 ? markdown.length : (nextLf > offset && markdown[nextLf - 1] === '\r' ? nextLf - 1 : nextLf)
      return Math.min(lineEnd, offset + targetCh)
    }
    return this.selectRange(lineChToOffset(cursor.anchor), lineChToOffset(cursor.focus))
  }

  getSelectedText(): string {
    if (this.delegated?.getSelectedText) return this.delegated.getSelectedText()
    return this.editor?.getSelectedText() ?? ''
  }

  selectRange(utf16Start: number, utf16End: number): boolean {
    if (this.delegated?.selectRange) return this.delegated.selectRange(utf16Start, utf16End)
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper) return false
    editor.surface.prepareForNavigation()
    const start = Math.max(0, Math.min(utf16Start, utf16End))
    const end = Math.max(start, Math.max(utf16Start, utf16End))
    const anchor = mapper.globalToDocPosition(start)
    const focus = mapper.globalToDocPosition(end)
    const isCollapsed = anchor.blockIndex === focus.blockIndex && anchor.utf16Offset === focus.utf16Offset
    let blockFullyVisible = false
    const rootContainer = this.container
    if (rootContainer && typeof rootContainer.getBoundingClientRect === 'function') {
      const targetEl = rootContainer.querySelector?.(`[data-block-index="${anchor.blockIndex}"]`) as HTMLElement | null
      if (targetEl && typeof targetEl.getBoundingClientRect === 'function') {
        const cRect = rootContainer.getBoundingClientRect()
        const bRect = targetEl.getBoundingClientRect()
        if (
          cRect.height > 0 &&
          bRect.height > 0 &&
          bRect.top >= cRect.top &&
          bRect.bottom <= cRect.bottom
        ) {
          blockFullyVisible = true
        }
      }
    }
    if (!blockFullyVisible) {
      this.surface.revealBlock(anchor.blockIndex, { viewportOffset: 24 })
    }

    this.syncingSelection = true
    try {
      editor.setSelection({
        anchor,
        focus,
        isCollapsed,
        affinity: 'trailing'
      })
      const container = this.container
      const doc = container?.ownerDocument
      const selection = doc?.getSelection?.()
      if (container && doc && selection) {
        const startPos = findDomPositionInContainer(container, anchor.blockIndex, anchor.utf16Offset)
        const endPos = findDomPositionInContainer(container, focus.blockIndex, focus.utf16Offset)
        if (startPos && endPos) {
          try {
            const range = doc.createRange()
            range.setStart(startPos.node, startPos.offset)
            range.setEnd(endPos.node, endPos.offset)
            selection.removeAllRanges()
            selection.addRange(range)
          } catch {
            // Ignore environments without complete Range selection support
          }
        }
      }
      if (!isCollapsed) {
        this.lastNonCollapsedSelection = {
          docVersion: editor.getDocVersion(),
          startGlobal: start,
          endGlobal: end
        }
      } else {
        this.lastNonCollapsedSelection = null
      }
      this.syncFocusModeBlocks([anchor.blockIndex, focus.blockIndex], !isCollapsed)
    } finally {
      this.syncingSelection = false
    }
    return true
  }

  getActiveInlineFormats(): string[] {
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper) return []

    let startGlobal: number
    let endGlobal: number
    const liveSel = editor.getSelection()
    if (liveSel) {
      const a = mapper.docPositionToGlobal(liveSel.anchor)
      const b = mapper.docPositionToGlobal(liveSel.focus)
      startGlobal = Math.min(a, b)
      endGlobal = Math.max(a, b)
    } else if (
      this.lastNonCollapsedSelection &&
      this.lastNonCollapsedSelection.docVersion === editor.getDocVersion() &&
      this.lastNonCollapsedSelection.endGlobal > this.lastNonCollapsedSelection.startGlobal
    ) {
      startGlobal = this.lastNonCollapsedSelection.startGlobal
      endGlobal = this.lastNonCollapsedSelection.endGlobal
    } else {
      startGlobal = 0
      endGlobal = 0
    }

    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    return Array.from(detectActiveInlineFormats(markdown, startGlobal, endGlobal))
  }

  formatInline(type: string): boolean {
    if (this.delegated?.formatInline) return this.delegated.formatInline(type)
    if (type !== 'clear' && !isInlineWrapperFormatType(type)) return false
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!editor || !mapper) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }

    let startGlobal: number
    let endGlobal: number
    const liveSel = editor.getSelection()
    if (liveSel && !liveSel.isCollapsed) {
      const a = mapper.docPositionToGlobal(liveSel.anchor)
      const b = mapper.docPositionToGlobal(liveSel.focus)
      startGlobal = Math.min(a, b)
      endGlobal = Math.max(a, b)
    } else if (
      this.lastNonCollapsedSelection &&
      this.lastNonCollapsedSelection.docVersion === editor.getDocVersion() &&
      this.lastNonCollapsedSelection.endGlobal > this.lastNonCollapsedSelection.startGlobal
    ) {
      startGlobal = this.lastNonCollapsedSelection.startGlobal
      endGlobal = this.lastNonCollapsedSelection.endGlobal
    } else {
      const caretGlobal = liveSel ? mapper.docPositionToGlobal(liveSel.focus) : 0
      startGlobal = caretGlobal
      endGlobal = caretGlobal
    }

    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const clampedStart = Math.max(0, Math.min(startGlobal, markdown.length))
    const clampedEnd = Math.max(clampedStart, Math.min(endGlobal, markdown.length))

    let editStart = clampedStart
    let editEnd = clampedEnd
    let replacement: string
    let nextSelStart: number
    let nextSelEnd: number

    if (type === 'clear') {
      const cleared = clearInlineFormattingInRange(markdown, clampedStart, clampedEnd)
      if (cleared.markdown === markdown) return false
      editStart = cleared.editStart
      editEnd = cleared.editEnd
      replacement = cleared.replacement
      nextSelStart = cleared.selStart
      nextSelEnd = cleared.selEnd
    } else {
      const [open, close] = INLINE_FORMAT_WRAPPERS[type]
      const selected = markdown.slice(clampedStart, clampedEnd)
      if (selected.includes('\n')) {
        const parts = selected.split(/(\r?\n)/)
        const contentEntries: Array<{ idx: number; prefix: string; lead: string; core: string; trail: string }> = []
        for (let i = 0; i < parts.length; i += 2) {
          const line = parts[i]
          if (line.trim().length === 0) continue
          const wsMatch = /^([ \t]*)([\s\S]*?)([ \t]*)$/.exec(line)
          const lead = wsMatch?.[1] ?? ''
          let body = wsMatch?.[2] ?? line
          const trail = wsMatch?.[3] ?? ''
          const prefixMatch = /^(?:#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/.exec(body)
          const prefix = prefixMatch ? prefixMatch[0] : ''
          if (prefix) body = body.slice(prefix.length)
          if (body.length === 0) continue
          contentEntries.push({ idx: i, prefix, lead, core: body, trail })
        }
        if (contentEntries.length === 0) return false
        const allWrapped = contentEntries.every(
          (entry) => isWrappedWithPair(entry.core, '', '', open, close) === 'inner'
        )
        for (const entry of contentEntries) {
          const isCoreWrapped = isWrappedWithPair(entry.core, '', '', open, close) === 'inner'
          const nextCore = allWrapped
            ? entry.core.slice(open.length, entry.core.length - close.length)
            : isCoreWrapped
              ? entry.core
              : `${open}${entry.core}${close}`
          parts[entry.idx] = `${entry.lead}${entry.prefix}${nextCore}${entry.trail}`
        }
        replacement = parts.join('')
        nextSelStart = clampedStart
        nextSelEnd = clampedStart + replacement.length
      } else {
        const result = toggleInlineFormat(markdown, clampedStart, clampedEnd, type)
        editStart = result.editStart
        editEnd = result.editEnd
        replacement = result.replacement
        nextSelStart = result.selStart
        nextSelEnd = result.selEnd
      }
    }

    editor.setSelection({
      anchor: mapper.globalToDocPosition(editStart),
      focus: mapper.globalToDocPosition(editEnd),
      isCollapsed: editStart === editEnd,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection(replacement, { isolate: true })
    if (nextSelEnd <= nextSelStart) {
      this.lastNonCollapsedSelection = null
    }
    this.selectRange(nextSelStart, nextSelEnd)
    return true
  }

  private resolveSelectionBlockRange(editor: InkivayaEditor): readonly [number, number] {
    const live = editor.getSelectionBlockRange()
    if (live) return live
    return [0, 0]
  }

  private getBlockLineSlice(
    editor: InkivayaEditor,
    startBlock: number,
    endBlock: number,
    includeMarkdown = false
  ): { editStart: number; editEnd: number; lines: string[]; markdown: string } | null {
    const mapper = editor.getSelectionMapper()
    if (!mapper) return null
    let markdown = ''
    if (includeMarkdown) {
      const snap = editor.captureSnapshot()
      try {
        markdown = snap.toMarkdownString()
      } finally {
        snap.release()
      }
    }
    const minBlock = Math.max(0, Math.min(startBlock, endBlock))
    const maxBlock = Math.max(minBlock, Math.max(startBlock, endBlock))
    const lastText = editor.getBlockText(maxBlock)?.text ?? ''
    const editStart = mapper.docPositionToGlobal({ blockIndex: minBlock, utf16Offset: 0 })
    const editEnd = mapper.docPositionToGlobal({ blockIndex: maxBlock, utf16Offset: lastText.length })
    const lines: string[] = []
    for (let i = minBlock; i <= maxBlock; i++) {
      const info = editor.getBlockText(i)
      if (!info) break
      lines.push(info.text)
    }
    if (lines.length === 0) return null
    return { editStart, editEnd, lines, markdown }
  }

  private applyIsolatedGlobalReplacement(
    editor: InkivayaEditor,
    editStart: number,
    editEnd: number,
    replacement: string,
    caretGlobal?: number
  ): boolean {
    const mapper = editor.getSelectionMapper()
    if (!mapper) return false
    editor.setSelection({
      anchor: mapper.globalToDocPosition(editStart),
      focus: mapper.globalToDocPosition(editEnd),
      isCollapsed: editStart === editEnd,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection(replacement, { isolate: true })
    if (caretGlobal !== undefined) {
      this.selectRange(caretGlobal, caretGlobal)
    } else {
      this.syncFocusModeBlocks(editor.getSelectionBlockRange(), false)
    }
    return true
  }

  updateParagraph(type: string): boolean {
    if (this.delegated?.updateParagraph) return this.delegated.updateParagraph(type)
    const editor = this.editor
    if (!editor) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const [startBlock, endBlock] = this.resolveSelectionBlockRange(editor)
    const slice = this.getBlockLineSlice(editor, startBlock, endBlock, type === 'hr')
    if (!slice) {
      if (editor.getBlockCount() > 0) return false
      const emptyNext = transformBlockLines([''], type)
      if (emptyNext === null) return false
      const replacement = type === 'hr' ? '---\n\n' : emptyNext
      const nextCaret = type === 'hr' ? replacement.length : computeTransformedCaretOffset(type, replacement)
      return this.applyIsolatedGlobalReplacement(editor, 0, 0, replacement, nextCaret)
    }
    const rawNextText = transformBlockLines(slice.lines, type)
    if (rawNextText === null) return false
    let editStart = slice.editStart
    let editEnd = slice.editEnd
    let nextText = rawNextText
    let nextCaret = editStart + computeTransformedCaretOffset(type, nextText)
    if (type === 'hr') {
      const mapper = editor.getSelectionMapper()
      const liveSel = editor.getSelection()
      const liveCaret = liveSel && liveSel.isCollapsed && mapper ? mapper.docPositionToGlobal(liveSel.focus) : null
      const md = slice.markdown
      const hasNextBlock = endBlock + 1 < editor.getBlockCount()
      const currentNonEmpty = slice.lines.some((line) => line.trim().length > 0)
      if (
        liveCaret !== null &&
        currentNonEmpty &&
        !hasNextBlock &&
        liveCaret === md.length &&
        md.endsWith('\n')
      ) {
        // Caret sits on the trailing blank line right after a non-empty paragraph (e.g. "Before\n|").
        editStart = md.length
        editEnd = md.length
        nextText = md.endsWith('\n\n') ? '---\n\n' : '\n---\n\n'
        nextCaret = editStart + nextText.length
      } else {
        const beforeSlice = md.slice(0, editStart)
        const afterSlice = md.slice(editEnd)
        const prevLine = startBlock > 0 ? (editor.getBlockText(startBlock - 1)?.text ?? '') : ''
        const needsLeadingBlank =
          (prevLine.trim().length > 0 || (beforeSlice.length > 0 && !beforeSlice.endsWith('\n\n'))) &&
          beforeSlice.length > 0 &&
          !beforeSlice.endsWith('\n\n')
        if (needsLeadingBlank) {
          nextText = beforeSlice.endsWith('\n') ? `\n${nextText}` : `\n\n${nextText}`
        }
        if (!hasNextBlock || !currentNonEmpty) {
          if (afterSlice.startsWith('\n') && (!currentNonEmpty || !hasNextBlock)) {
            // Reuse the trailing newline of the replaced line so we emit exactly "---\n\n".
            editEnd += 1
          }
          nextText = `${nextText}\n\n`
        }
        nextCaret = editStart + nextText.length
      }
    }
    return this.applyIsolatedGlobalReplacement(editor, editStart, editEnd, nextText, nextCaret)
  }

  createTable(spec: { rows: number; columns: number }): boolean {
    if (this.delegated?.createTable) return this.delegated.createTable(spec)
    const editor = this.editor
    if (!editor) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const [startBlock] = this.resolveSelectionBlockRange(editor)
    const slice = this.getBlockLineSlice(editor, startBlock, startBlock)
    const tableMd = buildGfmTableMarkdown(spec.rows, spec.columns)
    if (!slice) {
      if (editor.getBlockText(0)) return false
      return this.applyIsolatedGlobalReplacement(editor, 0, 0, `${tableMd}\n\n`, 2)
    }
    const isAtEnd = startBlock >= Math.max(0, editor.getBlockCount() - 1)
    const tableWithTrailing = isAtEnd ? `${tableMd}\n\n` : tableMd
    const currentLine = slice.lines[0] ?? ''
    if (currentLine.trim().length > 0) {
      const insertion = `\n\n${tableWithTrailing}`
      // Place caret inside the first table cell (`| ` -> offset 2 after `\n\n`).
      const firstCellOffset = slice.editEnd + 4
      return this.applyIsolatedGlobalReplacement(
        editor,
        slice.editEnd,
        slice.editEnd,
        insertion,
        firstCellOffset
      )
    }
    // Place caret inside the first table cell (`| ` -> offset 2).
    const firstCellOffset = slice.editStart + 2
    return this.applyIsolatedGlobalReplacement(
      editor,
      slice.editStart,
      slice.editEnd,
      tableWithTrailing,
      firstCellOffset
    )
  }

  duplicateParagraph(): boolean {
    if (this.delegated?.duplicateParagraph) return this.delegated.duplicateParagraph()
    const editor = this.editor
    if (!editor) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const [startBlock, endBlock] = this.resolveSelectionBlockRange(editor)
    const slice = this.getBlockLineSlice(editor, startBlock, endBlock)
    if (!slice) return false
    const joined = slice.lines.join('\n')
    const replacement = `${joined}\n${joined}`
    return this.applyIsolatedGlobalReplacement(
      editor,
      slice.editStart,
      slice.editEnd,
      replacement,
      slice.editStart + replacement.length
    )
  }

  createParagraph(): boolean {
    if (this.delegated?.createParagraph) return this.delegated.createParagraph()
    const editor = this.editor
    if (!editor) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const [, endBlock] = this.resolveSelectionBlockRange(editor)
    const slice = this.getBlockLineSlice(editor, endBlock, endBlock)
    if (!slice) return false
    return this.applyIsolatedGlobalReplacement(
      editor,
      slice.editEnd,
      slice.editEnd,
      '\n',
      slice.editEnd + 1
    )
  }

  deleteParagraph(): boolean {
    if (this.delegated?.deleteParagraph) return this.delegated.deleteParagraph()
    const editor = this.editor
    if (!editor) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const [startBlock, endBlock] = this.resolveSelectionBlockRange(editor)
    const slice = this.getBlockLineSlice(editor, startBlock, endBlock, true)
    if (!slice) return false
    let editStart = slice.editStart
    let editEnd = slice.editEnd
    if (editEnd < slice.markdown.length && slice.markdown[editEnd] === '\n') {
      editEnd += 1
    } else if (editStart > 0 && slice.markdown[editStart - 1] === '\n') {
      editStart -= 1
    }
    return this.applyIsolatedGlobalReplacement(editor, editStart, editEnd, '', editStart)
  }

  unlinkAtText(label: string, href: string, range?: { start: number; end: number }): boolean {
    if (this.delegated?.unlinkAtText) {
      return range
        ? this.delegated.unlinkAtText(label, href, range)
        : this.delegated.unlinkAtText(label, href)
    }
    const editor = this.editor
    if (!editor || !label) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const needle = `[${label}](${href})`
    let idx = -1
    if (range) {
      const safeStart = Math.max(0, Math.min(range.start, markdown.length))
      const safeEnd = Math.max(safeStart, Math.min(range.end, markdown.length))
      if (markdown.slice(safeStart, safeEnd) === needle) {
        idx = safeStart
      } else {
        const hit = markdown.indexOf(needle, safeStart)
        if (hit !== -1 && hit + needle.length <= safeEnd) {
          idx = hit
        }
      }
    } else {
      const sel = editor.getSelection()
      const mapper = editor.getSelectionMapper()
      if (sel && mapper) {
        const caret = mapper.docPositionToGlobal(sel.focus)
        let from = 0
        while (from <= markdown.length) {
          const hit = markdown.indexOf(needle, from)
          if (hit === -1) break
          if (caret >= hit && caret <= hit + needle.length) {
            idx = hit
            break
          }
          from = hit + 1
        }
      }
      if (idx === -1) {
        idx = markdown.indexOf(needle)
      }
    }
    if (idx === -1) return false
    return this.applyIsolatedGlobalReplacement(
      editor,
      idx,
      idx + needle.length,
      label,
      idx + label.length
    )
  }

  renumberNumericFootnotes(): boolean {
    if (this.delegated?.renumberNumericFootnotes) return this.delegated.renumberNumericFootnotes()
    const editor = this.editor
    if (!editor) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }
    const snap = editor.captureSnapshot()
    let markdown: string
    try {
      markdown = snap.toMarkdownString()
    } finally {
      snap.release()
    }
    const nextMarkdown = renumberNumericFootnotesInMarkdown(markdown)
    if (nextMarkdown === null) return false
    return this.applyIsolatedGlobalReplacement(editor, 0, markdown.length, nextMarkdown, 0)
  }

  syncSearchMatchBlocks(matches: ReadonlyArray<{ start: number; end: number }>): void {
    if (this.delegated?.syncSearchMatchBlocks) {
      this.delegated.syncSearchMatchBlocks(matches)
      return
    }
    this.clearSearchMatchBlocks()
    const container = this.container
    const mapper = this.editor?.getSelectionMapper()
    if (!container || !mapper || matches.length === 0) return

    const { blocks: mountedBlocks, minBlock, maxBlock } = collectMountedTopLevelBlocks(container)
    if (mountedBlocks.length === 0) return

    const seen = new Set<Element>()
    for (const match of matches) {
      const startBlock = mapper.globalToDocPosition(match.start).blockIndex
      if (startBlock > maxBlock) continue
      const endPos = match.end > match.start ? match.end - 1 : match.start
      const endBlock = mapper.globalToDocPosition(endPos).blockIndex
      if (endBlock < minBlock) continue
      const clippedStart = Math.max(startBlock, minBlock)
      const clippedEnd = Math.min(endBlock, maxBlock)
      for (const item of mountedBlocks) {
        if (item.start <= clippedEnd && item.end >= clippedStart && !seen.has(item.el)) {
          seen.add(item.el)
          item.el.setAttribute('data-inkiva-search-match', 'true')
          this.searchMatchEls.push(item.el)
        }
      }
    }
  }

  private clearFocusModeBlocks(): void {
    for (const el of this.activeFocusEls) {
      el.classList.remove('mu-focus-selection')
    }
    this.activeFocusEls.length = 0
  }

  private clearSearchMatchBlocks(): void {
    for (const el of this.searchMatchEls) {
      el.removeAttribute('data-inkiva-search-match')
    }
    this.searchMatchEls.length = 0
  }

  private syncFocusModeBlocks(
    range: readonly [number, number] | null,
    isRangeSelection: boolean
  ): void {
    this.clearFocusModeBlocks()
    const container = this.container
    if (!container || !range || !isRangeSelection) return
    const [startBlock, endBlock] = range
    const els = findTopLevelBlockElementsForRange(container, startBlock, endBlock)
    for (const el of els) {
      el.classList.add('mu-focus-selection')
      this.activeFocusEls.push(el)
    }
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

  getOptions(): EditorHostOptions {
    return { ...this.options }
  }

  setOptions(partial: Partial<EditorHostOptions>): void {
    if (this.delegated) {
      this.delegated.setOptions(partial)
      return
    }
    this.options = { ...this.options, ...partial }
    if (partial.spellcheckEnabled !== undefined && this.container) {
      this.container.setAttribute('spellcheck', partial.spellcheckEnabled ? 'true' : 'false')
    }
    if (partial.hideQuickInsertHint !== undefined) {
      this.syncEmptyHints()
    }
    if (this.editor) {
      if (partial.readOnly !== undefined) {
        this.editor.setReadOnly(Boolean(partial.readOnly))
      }
      (this.editor as unknown as { setOptions?: (opts: Partial<EditorHostOptions>) => void }).setOptions?.(partial)
    }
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
      this.syncHeadingDomAndCollapse()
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

  private attachSelectionChangeSync(
    doc: Document,
    container: HTMLElement,
    editor: InkivayaEditor
  ): void {
    if (typeof doc.addEventListener !== 'function') return
    const onSelectionChange = (): void => {
      if (this.syncingSelection || !this.editor || this.editor !== editor || editor.isImeBusy()) return
      const sel = doc.getSelection?.()
      if (!sel || sel.rangeCount === 0) return
      const anchorNode = sel.anchorNode
      const focusNode = sel.focusNode
      if (!anchorNode || !focusNode) return
      if (!container.contains(anchorNode) || !container.contains(focusNode)) return

      const anchorEl = anchorNode.nodeType === 1 ? (anchorNode as Element) : anchorNode.parentElement
      const focusEl = focusNode.nodeType === 1 ? (focusNode as Element) : focusNode.parentElement
      // Table cell clicks are routed explicitly through editorView.focusTableCell;
      // avoid mapping a cell selection against the outer <table> data-block-index.
      // Fenced code, math, and HTML blocks manage multi-line selection via
      // EditContext/editorView; ignore Chromium async selectionchange inside
      // .mu-language-input, [data-fenced-end], [data-math-group-end], or
      // [data-html-group-end] (mirrors editorView.handleDomSelectionChange).
      if (
        anchorEl?.closest(
          '.mu-table-cell-content, .mu-table-cell, .mu-codeblock-content, .mu-language-input, [data-fenced-end], [data-math-group-end], [data-html-group-end]'
        ) ||
        focusEl?.closest(
          '.mu-table-cell-content, .mu-table-cell, .mu-codeblock-content, .mu-language-input, [data-fenced-end], [data-math-group-end], [data-html-group-end]'
        )
      ) {
        return
      }
      const anchorBlockEl = anchorEl?.closest('[data-block-index]')
      const focusBlockEl = focusEl?.closest('[data-block-index]')
      if (!anchorBlockEl || !focusBlockEl) return
      const anchorIdx = Number(anchorBlockEl.getAttribute('data-block-index'))
      const focusIdx = Number(focusBlockEl.getAttribute('data-block-index'))
      if (!Number.isInteger(anchorIdx) || !Number.isInteger(focusIdx)) return

      const anchorOffset = resolveDomOffsetInBlock(anchorBlockEl, anchorNode, sel.anchorOffset)
      const focusOffset = resolveDomOffsetInBlock(focusBlockEl, focusNode, sel.focusOffset)
      if (anchorOffset === null || focusOffset === null) return

      const mapper = editor.getSelectionMapper()
      if (!mapper) return
      const isCollapsed = anchorIdx === focusIdx && anchorOffset === focusOffset
      const nextRange = {
        anchor: { blockIndex: anchorIdx, utf16Offset: anchorOffset },
        focus: { blockIndex: focusIdx, utf16Offset: focusOffset },
        isCollapsed,
        affinity: 'trailing' as const
      }

      const prev = editor.getSelection()
      if (
        prev &&
        prev.isCollapsed === nextRange.isCollapsed &&
        prev.anchor.blockIndex === nextRange.anchor.blockIndex &&
        prev.anchor.utf16Offset === nextRange.anchor.utf16Offset &&
        prev.focus.blockIndex === nextRange.focus.blockIndex &&
        prev.focus.utf16Offset === nextRange.focus.utf16Offset
      ) {
        return
      }

      this.syncingSelection = true
      try {
        editor.setSelection(nextRange)
        this.syncFocusModeBlocks([anchorIdx, focusIdx], !isCollapsed)
        if (!isCollapsed) {
          const a = mapper.docPositionToGlobal(nextRange.anchor)
          const b = mapper.docPositionToGlobal(nextRange.focus)
          this.lastNonCollapsedSelection = {
            docVersion: editor.getDocVersion(),
            startGlobal: Math.min(a, b),
            endGlobal: Math.max(a, b)
          }
        }
      } finally {
        this.syncingSelection = false
      }
    }
    this.selectionChangeDoc = doc
    this.selectionChangeHandler = onSelectionChange
    doc.addEventListener('selectionchange', onSelectionChange)
  }

  private expandCollapsedHeadingsContaining(blockIndex: number): void {
    if (this.collapsedHeadingSlugs.size === 0) return
    const entries = this.getOutlineSnapshot()
    const totalBlocks = this.editor?.getBlockCount() ?? 0
    let changed = false
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]
      if (!this.collapsedHeadingSlugs.has(entry.slug)) continue
      let end = totalBlocks
      for (let j = i + 1; j < entries.length; j += 1) {
        if (entries[j].lvl <= entry.lvl) {
          end = entries[j].blockIndex
          break
        }
      }
      if (blockIndex > entry.blockIndex && blockIndex < end) {
        this.collapsedHeadingSlugs.delete(entry.slug)
        changed = true
      }
    }
    if (changed) {
      this.syncHeadingDomAndCollapse(true)
    }
  }

  private computeHiddenRanges(
    entries: readonly EditorTocItem[],
    totalBlocks: number
  ): Array<{ start: number; end: number }> {
    const hiddenRanges: Array<{ start: number; end: number }> = []
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]
      if (!this.collapsedHeadingSlugs.has(entry.slug)) continue
      let end = totalBlocks
      for (let j = i + 1; j < entries.length; j += 1) {
        if (entries[j].lvl <= entry.lvl) {
          end = entries[j].blockIndex
          break
        }
      }
      if (end > entry.blockIndex + 1) {
        hiddenRanges.push({ start: entry.blockIndex + 1, end })
      }
    }
    return hiddenRanges
  }

  private attachBoundaryNavHandler(
    doc: Document,
    container: HTMLElement,
    editor: InkivayaEditor
  ): void {
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return
      if (event.key !== 'End' && event.key !== 'Home') return
      const target = event.target as HTMLElement | null
      if (!target || !container.contains(target)) return
      if (typeof target.closest === 'function') {
        if (target.closest('button, input, textarea, [role="button"]')) return
      }
      if (this.editor !== editor || this.container !== container) return

      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()

      const entries = this.getOutlineSnapshot()
      const totalBlocks = this.getTotalBlockCountForCollapse(entries)
      const hiddenRanges = this.computeHiddenRanges(entries, totalBlocks)
      const isHiddenIdx = (idx: number): boolean =>
        hiddenRanges.some((range) => idx >= range.start && idx < range.end)

      const snap = editor.captureSnapshot()
      let lines: string[]
      try {
        lines = snap.toMarkdownString().replace(/\r\n/g, '\n').split('\n')
      } finally {
        snap.release()
      }

      const isToEnd = event.key === 'End'
      let targetIdx = 0
      if (isToEnd) {
        let found = -1
        const upper = Math.max(totalBlocks - 1, lines.length - 1)
        for (let i = upper; i >= 0; i -= 1) {
          if (isHiddenIdx(i)) continue
          const line = lines[i]
          if (line === undefined || line.trim().length > 0) {
            found = i
            break
          }
        }
        targetIdx = found >= 0 ? found : 0
        const vp = container.clientHeight || DEFAULT_VIEWPORT_HEIGHT
        editor.surface.revealBlock(targetIdx, { viewportOffset: Math.max(0, vp - 80) })
      } else {
        for (let i = 0; i < totalBlocks; i += 1) {
          if (!isHiddenIdx(i)) {
            targetIdx = i
            break
          }
        }
        editor.surface.revealBlock(targetIdx, { viewportOffset: 0 })
        if (container.scrollTop !== 0) {
          container.scrollTop = 0
        }
      }
      this.syncHeadingDomAndCollapse()

      const blockEls = Array.from(
        container.querySelectorAll(`[${INKIVAYA_BLOCK_INDEX_ATTRIBUTE}]`)
      ).filter((el): el is HTMLElement => {
        if (el.parentElement !== container) return false
        const htmlEl = el as HTMLElement
        if (htmlEl.hidden || htmlEl.getAttribute(COLLAPSED_HIDDEN_ATTR) === 'true') return false
        const idxAttr = htmlEl.getAttribute(INKIVAYA_BLOCK_INDEX_ATTRIBUTE)
        const idx = idxAttr === null ? Number.NaN : Number(idxAttr)
        if (Number.isInteger(idx) && isHiddenIdx(idx)) return false
        return true
      })

      let landingEl: HTMLElement | undefined
      if (isToEnd) {
        for (let i = blockEls.length - 1; i >= 0; i -= 1) {
          const el = blockEls[i]
          if (el.getAttribute('data-block-kind') === 'blank') continue
          landingEl = el
          break
        }
        if (landingEl && typeof landingEl.scrollIntoView === 'function') {
          landingEl.scrollIntoView({ block: 'nearest' })
        }
      } else {
        landingEl = blockEls[0]
      }
      if (!landingEl) return

      const sel = doc.getSelection?.()
      if (!sel || typeof doc.createRange !== 'function') return

      const range = doc.createRange()
      const isHeading = /^H[1-6]$/.test(landingEl.tagName)
      const isChrome = (node: Node): boolean => {
        if (node.nodeType !== 1) return false
        const el = node as Element
        return (
          el.tagName === 'BUTTON' ||
          el.tagName === 'I' ||
          el.getAttribute('data-testid') === COLLAPSE_ELLIPSIS_TEST_ID ||
          el.getAttribute('contenteditable') === 'false'
        )
      }

      const findTextNodes = (root: Node, out: Text[]): void => {
        for (let i = 0; i < root.childNodes.length; i += 1) {
          const child = root.childNodes[i]
          if (isChrome(child)) continue
          if (child.nodeType === 3) {
            out.push(child as Text)
          } else if (child.childNodes.length > 0) {
            findTextNodes(child, out)
          }
        }
      }

      const textNodes: Text[] = []
      findTextNodes(landingEl, textNodes)

      if (isToEnd) {
        const listItems = landingEl.tagName === 'UL' || landingEl.tagName === 'OL'
          ? landingEl.querySelectorAll('li')
          : null
        const lastLi = listItems && listItems.length > 0
          ? (listItems[listItems.length - 1] as HTMLElement)
          : null
        if (lastLi) {
          const liTextNodes: Text[] = []
          findTextNodes(lastLi, liTextNodes)
          const nonEmptyLiText = liTextNodes.filter((t) => t.length > 0)
          if (nonEmptyLiText.length > 0) {
            const t = nonEmptyLiText[nonEmptyLiText.length - 1]
            range.setStart(t, t.length)
            range.collapse(true)
          } else {
            const innerEditable = (
              lastLi.querySelector('p') ?? lastLi
            ) as HTMLElement
            range.setStart(innerEditable, 0)
            range.collapse(true)
          }
        } else if (textNodes.length > 0) {
          const lastText = textNodes[textNodes.length - 1]
          range.setStart(lastText, lastText.length)
          range.collapse(true)
        } else if (isHeading) {
          range.setStart(landingEl, 0)
          range.collapse(true)
        } else {
          const codeEl = landingEl.tagName === 'PRE'
            ? (landingEl.querySelector('code') as HTMLElement | null)
            : null
          const hostEl = codeEl ?? landingEl
          range.selectNodeContents(hostEl)
          range.collapse(false)
        }
      } else if (textNodes.length > 0) {
        range.setStart(textNodes[0], 0)
        range.collapse(true)
      } else {
        range.setStart(landingEl, 0)
        range.collapse(true)
      }

      const landingIdxAttr = landingEl.getAttribute(INKIVAYA_BLOCK_INDEX_ATTRIBUTE)
      const landingIdx = landingIdxAttr === null ? Number.NaN : Number(landingIdxAttr)
      const landingOffset = isToEnd
        ? (resolveDomOffsetInBlock(landingEl, range.startContainer, range.startOffset) ?? 0)
        : 0

      this.syncingSelection = true
      try {
        if (Number.isInteger(landingIdx) && landingIdx >= 0) {
          editor.setSelection({
            anchor: { blockIndex: landingIdx, utf16Offset: landingOffset },
            focus: { blockIndex: landingIdx, utf16Offset: landingOffset },
            isCollapsed: true,
            affinity: 'trailing'
          })
        }
        sel.removeAllRanges()
        sel.addRange(range)
      } finally {
        this.syncingSelection = false
      }
      if (isToEnd && (!sel.focusNode || !landingEl.contains(sel.focusNode))) {
        this.syncingSelection = true
        try {
          sel.removeAllRanges()
          sel.addRange(range)
        } finally {
          this.syncingSelection = false
        }
      }
    }
    // Register in document capture phase so Control+End/Home always runs
    // before container AT_TARGET listeners registered by editor.mount().
    if (!doc || typeof doc.addEventListener !== 'function') return
    this.boundaryNavDoc = doc
    this.boundaryNavHandler = onKeydown
    doc.addEventListener('keydown', onKeydown, true)
  }

  private teardownEngine(): void {
    if (
      this.boundaryNavHandler &&
      this.boundaryNavDoc &&
      typeof this.boundaryNavDoc.removeEventListener === 'function'
    ) {
      this.boundaryNavDoc.removeEventListener('keydown', this.boundaryNavHandler, true)
    }
    this.boundaryNavDoc = null
    this.boundaryNavHandler = null
    if (
      this.selectionChangeDoc &&
      this.selectionChangeHandler &&
      typeof this.selectionChangeDoc.removeEventListener === 'function'
    ) {
      this.selectionChangeDoc.removeEventListener('selectionchange', this.selectionChangeHandler)
    }
    this.selectionChangeDoc = null
    this.selectionChangeHandler = null
    this.lastNonCollapsedSelection = null
    this.preCollapseScrollTopBySlug.clear()
    this.clearFocusModeBlocks()
    this.clearSearchMatchBlocks()
    this.clearHeadingDomAndCollapse()
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = null
    }
    if (this.scrollHandler && this.container) {
      this.container.removeEventListener('scroll', this.scrollHandler)
    }
    this.scrollHandler = null
    if (this.diagramZoomHandler && this.container) {
      this.container.removeEventListener('inkivaya-diagram-zoom', this.diagramZoomHandler)
    }
    this.diagramZoomHandler = null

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
