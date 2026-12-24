import { BlockKind } from '@inkiva/inkivaya'
import type { EditorHostPort } from './EditorHostPort'
import {
  applyBlockFrontActionToMarkdown,
  clearInlineFormatting,
  computeFloatPopoverPosition,
  detectActiveInlineFormats,
  detectEmojiTrigger,
  detectSlashQuery,
  filterEmojiItems,
  filterQuickInsertItems,
  getBuiltInQuickInsertItems,
  hasDocumentFrontMatter,
  INLINE_FORMAT_ITEMS,
  isDangerousHref,
  isOffsetInsideExcludedBlock,
  isPureImageSelection,
  isSafeHref,
  loadRecentEmojis,
  recordRecentEmoji,
  toggleInlineFormat,
  utf16OffsetToLineIndex,
  type BlockFrontAction,
  type EmojiEntry,
  type EmojiTriggerMatch,
  type ExtraDiagramLanguage,
  type InlineFormatType,
  type QuickInsertItem,
  type RectLike
} from './inkivayaFloatToolsData'

export interface InkivayaFloatToolsOptions {
  readonly container: HTMLElement
  readonly host: EditorHostPort
  readonly isReadOnly: () => boolean
  readonly isLinkPopupHidden?: () => boolean
  readonly onJumpClick?: (linkInfo: { href: string | null }) => void
  readonly onInsertImage?: () => boolean | void
  readonly getExtraDiagramLanguages?: () => readonly ExtraDiagramLanguage[]
  readonly getLocale?: () => string
}

export interface InkivayaFloatToolsHandle {
  readonly dispose: () => void
  readonly openLinkEditorAtSelection?: () => boolean
}

interface HostEngineLike {
  getSelection?: () => {
    anchor: { blockIndex: number; utf16Offset: number }
    focus: { blockIndex: number; utf16Offset: number }
    isCollapsed: boolean
  } | null
  setSelection?: (sel: {
    anchor: { blockIndex: number; utf16Offset: number }
    focus: { blockIndex: number; utf16Offset: number }
    isCollapsed: boolean
    affinity: 'trailing'
  }) => void
  insertTextAtSelection?: (text: string, opts?: { isolate?: boolean }) => void
  getSelectionMapper?: () => {
    docPositionToGlobal: (pos: { blockIndex: number; utf16Offset: number }) => number
    globalToDocPosition: (offset: number) => { blockIndex: number; utf16Offset: number }
  } | null
  getBlockText?: (idx: number) => { text: string } | null
  getBlockCount?: () => number
  getBlockKind?: (idx: number) => BlockKind
}

type HostWithExtensions = EditorHostPort & {
  getInkivayaEditor?: () => HostEngineLike | null
  getSelectionBlockRange?: () => readonly [number, number] | null
  getSelectionLinkContext?: () => {
    startGlobal: number
    endGlobal: number
    label: string
    existingHref: string | null
    markdown: string
  } | null
  replaceBlockText?: (blockIndex: number, text: string, caretOffset?: number) => boolean
  selectRange?: (start: number, end: number) => void
  setCursorByOffset?: (cursor: {
    anchor: { line: number; ch: number }
    focus: { line: number; ch: number }
  }) => boolean
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const FOOTNOTE_PREVIEW_MAX_LEN = 240
const INLINE_FORMAT_DELAY_MS = 120
const EMOJI_EMPTY_DELAY_MS = 250
const SCROLL_CLOSE_DELTA_PX = 24

const ICON_OPEN =
  'M3.75 2h3.5a.75.75 0 0 1 0 1.5h-3.5a.25.25 0 0 0-.25.25v8.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-3.5a.75.75 0 0 1 1.5 0v3.5A1.75 1.75 0 0 1 12.25 14h-8.5A1.75 1.75 0 0 1 2 12.25v-8.5C2 2.784 2.784 2 3.75 2Zm6.854-1h4.146a.25.25 0 0 1 .25.25v4.146a.25.25 0 0 1-.427.177L13.03 4.03 9.28 7.78a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l3.75-3.75-1.543-1.543A.25.25 0 0 1 10.604 1Z'
const ICON_EDIT =
  'M11.2 2.8a1.6 1.6 0 0 1 2.2 2.2L5.5 13l-3 .7.7-3 8-7.9Z'
const ICON_COPY =
  'M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25ZM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z'
const ICON_CHECK = 'M3.5 8.5 6.5 11.5 12.5 5'
const ICON_UNLINK =
  'M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25a2 2 0 1 1 2.83 2.83l-2.5 2.5a2 2 0 0 1-2.83 0 .75.75 0 0 0-1.06 1.06 3.5 3.5 0 0 0 4.95 0l2.5-2.5a3.5 3.5 0 0 0-4.95-4.95l-1.25 1.25Zm-4.69 9.64a2 2 0 0 1 0-2.83l2.5-2.5a2 2 0 0 1 2.83 0 .75.75 0 0 0 1.06-1.06 3.5 3.5 0 0 0-4.95 0l-2.5 2.5a3.5 3.5 0 0 0 4.95 4.95l1.25-1.25a.75.75 0 0 0-1.06-1.06l-1.25 1.25a2 2 0 0 1-2.83 0Z'
const ICON_PLUS = 'M8 3.5v9M3.5 8h9'
const ICON_DIVIDER = 'M2.5 8h11'
const ICON_TRASH =
  'M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 8.5a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.5'

const createSvgFillIcon = (pathD: string, size = 14): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.style.display = 'block'
  svg.style.fill = 'currentColor'
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', pathD)
  svg.appendChild(path)
  return svg
}

const createSvgStrokeIcon = (pathD: string, size = 15, strokeWidth = 1.6): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', String(strokeWidth))
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', pathD)
  svg.appendChild(path)
  return svg
}

const createSixDotHandleIcon = (): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 12 14')
  svg.setAttribute('width', '12')
  svg.setAttribute('height', '14')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  for (const cx of [3.5, 8.5]) {
    for (const cy of [3, 7, 11]) {
      const c = document.createElementNS(SVG_NS, 'circle')
      c.setAttribute('cx', String(cx))
      c.setAttribute('cy', String(cy))
      c.setAttribute('r', '1.2')
      svg.appendChild(c)
    }
  }
  return svg
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const readMarkdownSnapshot = (host: EditorHostPort): string => {
  const snap = host.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

const lookupFootnoteDefinition = (
  host: EditorHostPort,
  identifier: string
): { found: boolean; text: string; line: number | null } => {
  const markdown = readMarkdownSnapshot(host)
  const lines = markdown.split(/\r?\n/)
  const defRe = new RegExp(`^[ \\t]{0,3}\\[\\^${escapeRegExp(identifier)}\\]:[ \\t]*(.*)$`)
  for (let i = 0; i < lines.length; i++) {
    const match = defRe.exec(lines[i])
    if (match) {
      const collected: string[] = [match[1].trim()]
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j]
        if (/^(?: {2,}|\t)/.test(next)) {
          collected.push(next.trim())
        } else {
          break
        }
      }
      const joined = collected.filter(Boolean).join(' ')
      const preview =
        joined.length > FOOTNOTE_PREVIEW_MAX_LEN
          ? `${joined.slice(0, FOOTNOTE_PREVIEW_MAX_LEN)}…`
          : joined
      return {
        found: true,
        text: preview || 'Input the footnote definition...',
        line: i + 1
      }
    }
  }
  return {
    found: false,
    text: `Can't find footnote with syntax [^${identifier}]:`,
    line: null
  }
}

const markUiChrome = (el: HTMLElement): void => {
  el.setAttribute('data-inkiva-ui-chrome', 'true')
  if (el.classList.contains('mu-float-wrapper')) {
    el.style.opacity = '1'
  }
}

const measurePopover = (popover: HTMLElement, fallbackW: number, fallbackH: number): { w: number; h: number } => {
  const rect = typeof popover.getBoundingClientRect === 'function' ? popover.getBoundingClientRect() : null
  const w = (rect?.width || popover.offsetWidth || 0) > 0 ? (rect?.width || popover.offsetWidth) : fallbackW
  const h = (rect?.height || popover.offsetHeight || 0) > 0 ? (rect?.height || popover.offsetHeight) : fallbackH
  return { w, h }
}

const positionPopover = (
  popover: HTMLElement,
  anchorRect: RectLike,
  options?: { preferAbove?: boolean; align?: 'center' | 'left'; fallbackW?: number; fallbackH?: number }
): void => {
  const { w, h } = measurePopover(popover, options?.fallbackW ?? 220, options?.fallbackH ?? 80)
  const pos = computeFloatPopoverPosition(
    anchorRect,
    w,
    h,
    window.innerWidth || 1280,
    window.innerHeight || 720,
    {
      preferAbove: options?.preferAbove ?? false,
      align: options?.align ?? 'center',
      margin: 12,
      gap: 6
    }
  )
  popover.style.top = `${pos.top}px`
  popover.style.left = `${pos.left}px`
  popover.setAttribute('data-placement', pos.placement)
}

const getAnchorRect = (anchor: HTMLElement): RectLike => {
  const r = anchor.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
}

const isExcludedFormatBlockKind = (kind: BlockKind | undefined): boolean => {
  return (
    kind === BlockKind.Code ||
    kind === BlockKind.Frontmatter ||
    kind === BlockKind.MathBlock
  )
}

const isExcludedDomNode = (el: Element | null): boolean => {
  if (!el || typeof el.closest !== 'function') return false
  return Boolean(
    el.closest(
      'pre.mu-code-block, figure.mu-math-block, figure.inkiva-figure, .mu-math-source, [data-block-kind="code"], [data-block-kind="frontmatter"], [data-block-kind="math-block"]'
    )
  )
}

const isTopLevelBlockElement = (el: HTMLElement, container: HTMLElement): boolean => {
  if (!container.contains(el) || el === container) return false
  if (el.hasAttribute('data-inkiva-ui-chrome')) return false
  if (el.hasAttribute('data-block-index')) return true
  const tag = el.tagName
  return (
    el.parentElement === container &&
    (tag === 'P' ||
      tag === 'H1' ||
      tag === 'H2' ||
      tag === 'H3' ||
      tag === 'H4' ||
      tag === 'H5' ||
      tag === 'H6' ||
      tag === 'PRE' ||
      tag === 'TABLE' ||
      tag === 'BLOCKQUOTE' ||
      tag === 'FIGURE' ||
      tag === 'UL' ||
      tag === 'OL' ||
      tag === 'HR')
  )
}

const resolveHoveredBlock = (target: EventTarget | null, container: HTMLElement): HTMLElement | null => {
  if (!(target instanceof HTMLElement)) return null
  let cur: HTMLElement | null = target
  while (cur && cur !== container) {
    if (isTopLevelBlockElement(cur, container)) return cur
    cur = cur.parentElement
  }
  return null
}

const hasUnbalancedParens = (value: string): boolean => {
  let depth = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth < 0) return true
    }
  }
  return depth !== 0
}

const formatMarkdownLinkDestination = (rawUrl: string): string => {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) return trimmed
  if (/\s/.test(trimmed) || hasUnbalancedParens(trimmed)) {
    return `<${trimmed.replace(/[<>]/g, (ch) => `\\${ch}`)}>`
  }
  return trimmed
}

const findMarkdownLinkAtOffset = (
  markdown: string,
  offset: number
): { start: number; end: number; label: string; href: string } | null => {
  let openCodeRun = 0
  for (let i = 0; i < markdown.length; i++) {
    const ch = markdown[i]
    if (ch === '\\' && openCodeRun === 0) {
      i++
      continue
    }
    if (ch === '`') {
      let run = 1
      while (i + run < markdown.length && markdown[i + run] === '`') run++
      if (openCodeRun === 0) openCodeRun = run
      else if (run === openCodeRun) openCodeRun = 0
      i += run - 1
      continue
    }
    if (openCodeRun > 0) continue
    if (ch !== '[') continue
    // Exclude image syntax ![alt](url)
    if (i > 0 && markdown[i - 1] === '!') continue
    const closeB = markdown.indexOf('](', i + 1)
    if (closeB === -1) break
    let depth = 1
    let closeP = -1
    for (let k = closeB + 2; k < markdown.length; k++) {
      const cc = markdown[k]
      if (cc === '\\') {
        k++
        continue
      }
      if (cc === '(') depth++
      else if (cc === ')') {
        depth--
        if (depth === 0) {
          closeP = k
          break
        }
      }
    }
    if (closeP === -1) break
    const end = closeP + 1
    if (offset >= i && offset <= end) {
      return {
        start: i,
        end,
        label: markdown.slice(i + 1, closeB),
        href: markdown.slice(closeB + 2, closeP)
      }
    }
    i = closeP
  }
  return null
}

const EN_INLINE_FORMAT_LABELS: Readonly<Record<InlineFormatType, readonly [string, string]>> = {
  strong: ['Bold', 'Bold ⌘B'],
  em: ['Italic', 'Italic ⌘I'],
  u: ['Underline', 'Underline ⌘U'],
  del: ['Strikethrough', 'Strikethrough ⇧⌘X'],
  mark: ['Highlight', 'Highlight ⇧⌘H'],
  inline_code: ['Inline code', 'Inline code ⌘E'],
  inline_math: ['Inline math', 'Inline math ⇧⌘M'],
  link: ['Insert link', 'Insert link ⌘K'],
  image: ['Insert image', 'Insert image ⇧⌘I'],
  clear: ['Clear formatting', 'Clear formatting ⌘\\']
}

export function attachInkivayaFloatTools(
  options: InkivayaFloatToolsOptions
): InkivayaFloatToolsHandle {
  const {
    container,
    host: rawHost,
    isReadOnly,
    isLinkPopupHidden,
    onJumpClick,
    onInsertImage,
    getExtraDiagramLanguages,
    getLocale
  } = options
  const host = rawHost as HostWithExtensions
  const doc = container.ownerDocument
  const resolveLocale = (): string => getLocale?.() || doc.documentElement?.lang || 'zh-CN'
  const isZh = (): boolean => resolveLocale().trim().toLowerCase().startsWith('zh')
  const resolveCaretAnchorRect = (anchor: HTMLElement): RectLike => {
    const domSel = doc.getSelection?.()
    if (domSel && domSel.rangeCount > 0) {
      const range = domSel.getRangeAt(0)
      const startNode = range.startContainer
      if (startNode && container.contains(startNode)) {
        const rects = typeof range.getClientRects === 'function' ? range.getClientRects() : null
        const firstRect = rects && rects.length > 0 ? rects[0] : null
        const candidate = firstRect ?? (typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null)
        if (
          candidate &&
          (candidate.left !== 0 || candidate.top !== 0 || candidate.width !== 0 || candidate.height !== 0)
        ) {
          return {
            left: candidate.left,
            top: candidate.top,
            right: candidate.right,
            bottom: candidate.bottom,
            width: 0,
            height: candidate.height
          }
        }
      }
    }
    const r = getAnchorRect(anchor)
    return { left: r.left, top: r.top, right: r.left, bottom: r.bottom, width: 0, height: r.height }
  }
  let disposed = false
  let isComposing = false
  let anchorScrollTop: number | null = null

  // Active overlay states
  let footnoteWrapper: HTMLDivElement | null = null
  let footnoteHideTimer: ReturnType<typeof setTimeout> | null = null

  let linkWrapper: HTMLDivElement | null = null
  let linkHideTimer: ReturnType<typeof setTimeout> | null = null
  let copyHideTimer: ReturnType<typeof setTimeout> | null = null
  let linkEditMode = false
  let linkPreviousFocus: HTMLElement | null = null
  let linkFieldSeq = 0
  let dismissedLinkAnchor: HTMLElement | null = null
  let dismissedLinkPointer: { x: number; y: number } | null = null
  let lastMousePointer: { x: number; y: number } | null = null
  let activeLinkInfo: { href: string | null; rawHref: string | null; label: string; anchor: HTMLElement | null } | null = null
  const isMacPlatform = (): boolean =>
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent || '')
  const modShortcutLabel = (): string => (isMacPlatform() ? '⌘' : 'Ctrl')
  const hasActiveDragSelection = (): boolean => {
    const domSel = doc.getSelection?.()
    if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
      return domSel.toString().length > 0
    }
    const engineSel = getEngine()?.getSelection?.()
    return Boolean(engineSel && !engineSel.isCollapsed)
  }
  let modPressed = false
  const setModPressed = (pressed: boolean): void => {
    if (pressed === modPressed) return
    modPressed = pressed
    if (pressed) {
      container.setAttribute('data-inkiva-mod-pressed', 'true')
    } else {
      container.removeAttribute('data-inkiva-mod-pressed')
    }
  }

  const getDialogFocusableElements = (root: HTMLElement): HTMLElement[] => {
    const selector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
      if (el.hasAttribute('disabled')) return false
      if (el.style.display === 'none' || el.style.visibility === 'hidden') return false
      if (typeof el.closest === 'function' && el.closest('[hidden], [style*="display: none"], [style*="display:none"]')) {
        return false
      }
      return true
    })
  }

  const trapDialogTabKey = (root: HTMLElement, event: KeyboardEvent): void => {
    const focusables = getDialogFocusableElements(root)
    if (focusables.length === 0) {
      event.preventDefault()
      return
    }
    const active = doc.activeElement as HTMLElement | null
    const idx = active ? focusables.indexOf(active) : -1
    if (event.shiftKey) {
      if (idx <= 0) {
        event.preventDefault()
        focusables[focusables.length - 1].focus()
      }
    } else if (idx === -1 || idx >= focusables.length - 1) {
      event.preventDefault()
      focusables[0].focus()
    }
  }

  let quickInsertWrapper: HTMLDivElement | null = null
  let quickInsertBlock: HTMLElement | null = null
  let quickInsertBlockIndex: number | null = null
  let quickInsertItems: QuickInsertItem[] = []
  let quickInsertActiveIndex = 0
  let quickInsertQuery = ''
  let quickInsertAnchorRect: RectLike | null = null

  let inlineFormatWrapper: HTMLDivElement | null = null
  let inlineFormatTimer: ReturnType<typeof setTimeout> | null = null
  let inlineFormatRange: { start: number; end: number } | null = null

  let emojiWrapper: HTMLDivElement | null = null
  let emojiTimer: ReturnType<typeof setTimeout> | null = null
  let emojiTrigger: EmojiTriggerMatch | null = null
  let emojiBlockIndex: number | null = null
  let emojiItems: readonly EmojiEntry[] = []
  let emojiActiveIndex = 0

  let frontBtn: HTMLButtonElement | null = null
  let frontMenu: HTMLDivElement | null = null
  let frontHoveredBlock: HTMLElement | null = null

  const MAX_TABLE_CHESSBOARD_ROWS = 10
  const MAX_TABLE_CHESSBOARD_COLS = 10
  let chessboardWrapper: HTMLDivElement | null = null
  let chessboardAnchor: HTMLElement | null = null
  let chessboardBlockIndex: number | null = null
  let chessboardRow = 1
  let chessboardCol = 1
  let chessboardLabelEl: HTMLSpanElement | null = null
  let chessboardCells: HTMLButtonElement[] = []

  const getEngine = (): HostEngineLike | null => host.getInkivayaEditor?.() ?? null

  const recordScrollAnchor = (): void => {
    anchorScrollTop = container.scrollTop || 0
  }

  const applyGlobalEdit = (
    startGlobal: number,
    endGlobal: number,
    replacement: string,
    nextSelStart?: number,
    nextSelEnd?: number
  ): boolean => {
    if (isReadOnly()) return false
    const engine = getEngine()
    const mapper = engine?.getSelectionMapper?.() ?? null
    if (engine && mapper && engine.setSelection && engine.insertTextAtSelection) {
      const mdLen = readMarkdownSnapshot(host).length
      const s = Math.max(0, Math.min(startGlobal, mdLen))
      const e = Math.max(s, Math.min(endGlobal, mdLen))
      engine.setSelection({
        anchor: mapper.globalToDocPosition(s),
        focus: mapper.globalToDocPosition(e),
        isCollapsed: s === e,
        affinity: 'trailing'
      })
      engine.insertTextAtSelection(replacement, { isolate: true })
      if (nextSelStart !== undefined) {
        const endSel = nextSelEnd ?? nextSelStart
        const nextLen = readMarkdownSnapshot(host).length
        const ns = Math.max(0, Math.min(nextSelStart, nextLen))
        const ne = Math.max(ns, Math.min(endSel, nextLen))
        if (typeof host.selectRange === 'function') {
          host.selectRange(ns, ne)
        } else {
          engine.setSelection({
            anchor: mapper.globalToDocPosition(ns),
            focus: mapper.globalToDocPosition(ne),
            isCollapsed: ns === ne,
            affinity: 'trailing'
          })
        }
      }
      return true
    }
    const md = readMarkdownSnapshot(host)
    const next = `${md.slice(0, startGlobal)}${replacement}${md.slice(endGlobal)}`
    host.replaceContent(next)
    return true
  }

  const clearTimer = (kind: 'footnote' | 'link' | 'copyHide' | 'inlineFormat' | 'emoji'): void => {
    if (kind === 'footnote' && footnoteHideTimer !== null) {
      clearTimeout(footnoteHideTimer)
      footnoteHideTimer = null
    }
    if (kind === 'link' && linkHideTimer !== null) {
      clearTimeout(linkHideTimer)
      linkHideTimer = null
    }
    if (kind === 'copyHide' && copyHideTimer !== null) {
      clearTimeout(copyHideTimer)
      copyHideTimer = null
    }
    if (kind === 'inlineFormat' && inlineFormatTimer !== null) {
      clearTimeout(inlineFormatTimer)
      inlineFormatTimer = null
    }
    if (kind === 'emoji' && emojiTimer !== null) {
      clearTimeout(emojiTimer)
      emojiTimer = null
    }
  }

  const hideFootnote = (): void => {
    clearTimer('footnote')
    footnoteWrapper?.remove()
    footnoteWrapper = null
  }

  const hideLink = (restoreFocus = false): void => {
    clearTimer('link')
    clearTimer('copyHide')
    const prevFocus = linkPreviousFocus
    linkPreviousFocus = null
    linkWrapper?.remove()
    linkWrapper = null
    linkEditMode = false
    activeLinkInfo = null
    if (
      restoreFocus &&
      prevFocus &&
      prevFocus.isConnected &&
      !(typeof prevFocus.closest === 'function' && prevFocus.closest('.mu-float-wrapper'))
    ) {
      prevFocus.focus?.()
    }
  }

  const hideQuickInsert = (): void => {
    quickInsertWrapper?.remove()
    quickInsertWrapper = null
    quickInsertBlock = null
    quickInsertBlockIndex = null
    quickInsertItems = []
    quickInsertActiveIndex = 0
    quickInsertQuery = ''
    quickInsertAnchorRect = null
  }

  const hideInlineFormat = (): void => {
    clearTimer('inlineFormat')
    inlineFormatWrapper?.remove()
    inlineFormatWrapper = null
    inlineFormatRange = null
  }

  const hideEmoji = (): void => {
    clearTimer('emoji')
    emojiWrapper?.remove()
    emojiWrapper = null
    emojiTrigger = null
    emojiBlockIndex = null
    emojiItems = []
    emojiActiveIndex = 0
  }

  const hideFrontMenu = (): void => {
    frontMenu?.remove()
    frontMenu = null
    frontBtn?.classList.remove('is-open')
    frontBtn?.setAttribute('aria-expanded', 'false')
  }

  const hideFrontBtn = (): void => {
    hideFrontMenu()
    frontBtn?.remove()
    frontBtn = null
    frontHoveredBlock = null
  }

  const hideChessboard = (): void => {
    chessboardWrapper?.remove()
    chessboardWrapper = null
    chessboardAnchor = null
    chessboardBlockIndex = null
    chessboardLabelEl = null
    chessboardCells = []
    chessboardRow = 1
    chessboardCol = 1
  }

  const closeActiveEditingOverlays = (
    except?: 'inlineFormat' | 'emoji' | 'link' | 'quickInsert' | 'frontMenu' | 'chessboard'
  ): void => {
    if (except !== 'inlineFormat') hideInlineFormat()
    if (except !== 'emoji') hideEmoji()
    if (except !== 'link') hideLink()
    if (except !== 'quickInsert') hideQuickInsert()
    if (except !== 'frontMenu') hideFrontMenu()
    if (except !== 'chessboard') hideChessboard()
  }

  const scheduleHide = (kind: 'footnote' | 'link', delayMs = 600): void => {
    clearTimer(kind)
    const timer = setTimeout(() => {
      if (kind === 'footnote') hideFootnote()
      else if (!linkEditMode) hideLink()
    }, delayMs)
    if (kind === 'footnote') footnoteHideTimer = timer
    else linkHideTimer = timer
  }

  /* ── Footnote Card ──────────────────────────────────────────────────────── */
  const findMountedFootnoteDef = (identifier: string, fallbackText: string): HTMLElement | null => {
    const defs = container.querySelectorAll('figure.mu-footnote')
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i] as HTMLElement
      const idAttr = def.getAttribute('data-footnote-id') ?? def.getAttribute('id') ?? ''
      if (
        idAttr === identifier ||
        idAttr === `fn-${identifier}` ||
        (fallbackText && def.textContent?.includes(fallbackText.slice(0, 40)))
      ) {
        return def
      }
    }
    return null
  }

  const jumpToFootnoteDefinition = (
    identifier: string,
    fallbackText: string,
    line: number | null
  ): void => {
    const mountedDef = findMountedFootnoteDef(identifier, fallbackText)
    if (mountedDef) {
      mountedDef.scrollIntoView?.({ block: 'center' })
      return
    }
    if (line !== null && line >= 1) {
      const targetLine = line - 1
      if (typeof host.setCursorByOffset === 'function') {
        host.setCursorByOffset({
          anchor: { line: targetLine, ch: 0 },
          focus: { line: targetLine, ch: 0 }
        })
      } else {
        host.surface?.revealBlock(targetLine, { viewportOffset: 120 })
      }
      const revealedDef = findMountedFootnoteDef(identifier, fallbackText)
      revealedDef?.scrollIntoView?.({ block: 'center' })
    }
  }

  const showFootnoteCard = (anchor: HTMLElement, identifier: string): void => {
    if (disposed || !identifier) return
    clearTimer('footnote')
    const info = lookupFootnoteDefinition(host, identifier)

    if (!footnoteWrapper) {
      const wrapper = doc.createElement('div')
      wrapper.className = 'mu-float-wrapper mu-footnote-tool-container'
      markUiChrome(wrapper)
      wrapper.addEventListener('mouseenter', () => clearTimer('footnote'))
      wrapper.addEventListener('mouseover', () => clearTimer('footnote'))
      wrapper.addEventListener('mouseleave', () => scheduleHide('footnote', 400))
      doc.body.appendChild(wrapper)
      footnoteWrapper = wrapper
    }

    footnoteWrapper.replaceChildren()
    const tool = doc.createElement('div')
    tool.className = 'mu-footnote-tool'
    const inner = doc.createElement('div')
    inner.style.display = 'flex'
    inner.style.flexDirection = 'column'
    inner.style.gap = '6px'
    inner.style.padding = '10px 12px'
    inner.style.width = 'min(340px, calc(100vw - 24px))'
    inner.style.fontSize = '12px'
    inner.style.color = 'var(--text-primary, inherit)'

    const head = doc.createElement('div')
    head.className = 'mu-footnote-tool-head'
    const title = doc.createElement('span')
    title.className = 'mu-footnote-tool-title'
    title.textContent = info.line !== null
      ? `Footnote [^${identifier}] · Line ${info.line}`
      : `Footnote [^${identifier}]`
    head.appendChild(title)

    const textEl = doc.createElement('div')
    textEl.className = 'text'
    textEl.textContent = info.text

    const foot = doc.createElement('div')
    foot.className = 'mu-footnote-tool-foot'
    const btn = doc.createElement('a')
    btn.className = 'btn'
    btn.setAttribute('role', 'button')
    btn.setAttribute('tabindex', '0')
    btn.textContent = info.found ? 'Go to' : 'Close'
    btn.style.cursor = 'pointer'
    btn.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (info.found) jumpToFootnoteDefinition(identifier, info.text, info.line)
      hideFootnote()
    })
    foot.appendChild(btn)

    inner.append(head, textEl, foot)
    tool.appendChild(inner)
    footnoteWrapper.appendChild(tool)
    recordScrollAnchor()
    positionPopover(footnoteWrapper, getAnchorRect(anchor), { preferAbove: false, fallbackW: 340, fallbackH: 96 })
  }

  /* ── Group A.3: Link Tools (Compact Preview + Inline Edit + Read-Only) ──── */
  const createLinkToolButton = (
    itemClass: 'jump' | 'edit' | 'copy' | 'unlink',
    titleText: string,
    iconNode: SVGSVGElement,
    onClick: (el: HTMLLIElement) => void
  ): HTMLLIElement => {
    const li = doc.createElement('li')
    li.className = `item ${itemClass}`
    li.setAttribute('role', 'button')
    li.setAttribute('tabindex', '0')
    li.setAttribute('aria-label', titleText)
    li.setAttribute('title', titleText)
    const iconWrapper = doc.createElement('div')
    iconWrapper.className = 'icon-wrapper'
    iconWrapper.appendChild(iconNode)
    li.appendChild(iconWrapper)
    li.addEventListener('mousedown', (ev) => ev.preventDefault())
    li.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      onClick(li)
    })
    li.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()
        onClick(li)
      }
    })
    return li
  }

  const ensureLinkWrapper = (): HTMLDivElement => {
    if (!linkWrapper) {
      const wrapper = doc.createElement('div')
      wrapper.className = 'mu-float-wrapper mu-link-tools-container'
      markUiChrome(wrapper)
      wrapper.addEventListener('mouseenter', () => clearTimer('link'))
      wrapper.addEventListener('mouseover', () => clearTimer('link'))
      wrapper.addEventListener('mouseleave', () => {
        if (!linkEditMode) scheduleHide('link', 400)
      })
      doc.body.appendChild(wrapper)
      linkWrapper = wrapper
    }
    return linkWrapper
  }

  const openLinkInlineEditor = (spec: {
    anchorRect: RectLike
    initialText: string
    initialUrl: string
    spanStart?: number
    spanEnd?: number
    originalLabel?: string
    originalRawHref?: string | null
  }): boolean => {
    if (disposed || isReadOnly()) return false
    const activeBeforeOpen = doc.activeElement as HTMLElement | null
    const savedFocus =
      activeBeforeOpen &&
      !(typeof activeBeforeOpen.closest === 'function' && activeBeforeOpen.closest('.mu-float-wrapper'))
        ? activeBeforeOpen
        : null
    closeActiveEditingOverlays('link')
    clearTimer('link')
    clearTimer('copyHide')
    linkEditMode = true
    linkPreviousFocus = savedFocus
    const wrapper = ensureLinkWrapper()
    wrapper.setAttribute('role', 'dialog')
    wrapper.setAttribute('aria-modal', 'true')
    wrapper.setAttribute('aria-label', isZh() ? '编辑链接' : 'Edit link')
    wrapper.replaceChildren()

    const panel = doc.createElement('div')
    panel.className = 'mu-link-edit-panel'

    linkFieldSeq += 1
    const textInputId = `mu-link-field-text-${linkFieldSeq}`
    const urlInputId = `mu-link-field-url-${linkFieldSeq}`

    const zh = isZh()
    const textRow = doc.createElement('div')
    textRow.className = 'mu-link-edit-row'
    const textLabel = doc.createElement('label')
    textLabel.htmlFor = textInputId
    textLabel.textContent = zh ? '显示文本' : 'Display text'
    const textInput = doc.createElement('input')
    textInput.type = 'text'
    textInput.id = textInputId
    textInput.className = 'mu-link-field-input'
    textInput.setAttribute('data-field', 'text')
    textInput.setAttribute('aria-label', zh ? '显示文本' : 'Display text')
    textInput.value = spec.initialText
    textRow.append(textLabel, textInput)

    const urlRow = doc.createElement('div')
    urlRow.className = 'mu-link-edit-row'
    const urlLabel = doc.createElement('label')
    urlLabel.htmlFor = urlInputId
    urlLabel.textContent = zh ? '链接地址' : 'URL'
    const urlInput = doc.createElement('input')
    urlInput.type = 'text'
    urlInput.id = urlInputId
    urlInput.className = 'mu-link-field-input is-mono'
    urlInput.setAttribute('data-field', 'url')
    urlInput.setAttribute('aria-label', zh ? '链接地址' : 'URL')
    urlInput.placeholder = 'https://...'
    urlInput.value = spec.initialUrl
    const errEl = doc.createElement('div')
    errEl.className = 'mu-link-inline-err'
    errEl.textContent = zh
      ? '出于安全限制，不支持 javascript:、vbscript: 或 data:text/html: 链接。'
      : 'For safety, javascript:, vbscript:, and data:text/html: links are not allowed.'
    urlRow.append(urlLabel, urlInput, errEl)

    const actions = doc.createElement('div')
    actions.className = 'mu-link-edit-actions'
    const cancelBtn = doc.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'mu-float-btn-ghost'
    cancelBtn.setAttribute('data-action', 'cancel')
    cancelBtn.textContent = zh ? '取消' : 'Cancel'
    const applyBtn = doc.createElement('button')
    applyBtn.type = 'button'
    applyBtn.className = 'mu-float-btn-primary'
    applyBtn.setAttribute('data-action', 'apply')
    applyBtn.textContent = zh ? '应用' : 'Apply'
    actions.append(cancelBtn, applyBtn)

    const validate = (): boolean => {
      const val = urlInput.value.trim()
      const dangerous = isDangerousHref(val)
      urlInput.classList.toggle('is-error', dangerous)
      errEl.classList.toggle('is-visible', dangerous)
      applyBtn.disabled = dangerous
      return !dangerous
    }

    const commit = (): void => {
      if (!validate()) return
      const nextText = textInput.value.trim() || spec.initialText || urlInput.value.trim()
      const nextUrl = urlInput.value.trim()
      const start = spec.spanStart
      const end = spec.spanEnd

      if (start !== undefined && end !== undefined) {
        if (!nextUrl) {
          // Empty URL unlinks while preserving text
          applyGlobalEdit(start, end, nextText, start + nextText.length)
        } else {
          const escapedText = nextText.replace(/\]/g, '\\]')
          const formattedDest = formatMarkdownLinkDestination(nextUrl)
          const replacement = `[${escapedText}](${formattedDest})`
          applyGlobalEdit(start, end, replacement, start + replacement.length)
        }
      } else if (!nextUrl && spec.originalLabel && spec.originalRawHref !== undefined && spec.originalRawHref !== null) {
        // Without an exact span we never silently rewrite the first duplicate match.
        hideLink()
        return
      }
      hideLink()
    }

    urlInput.addEventListener('input', validate)
    const onInputKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        ev.stopPropagation()
        commit()
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        hideLink(true)
      }
    }
    textInput.addEventListener('keydown', onInputKey)
    urlInput.addEventListener('keydown', onInputKey)
    cancelBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      hideLink(true)
    })
    applyBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      commit()
    })

    panel.append(textRow, urlRow, actions)
    wrapper.appendChild(panel)
    validate()
    recordScrollAnchor()
    positionPopover(wrapper, spec.anchorRect, { preferAbove: false, fallbackW: 360, fallbackH: 156 })
    urlInput.focus()
    urlInput.select?.()
    return true
  }

  const resolveAnchorLinkRange = (
    anchor: Element | null,
    label: string,
    rawHref: string | null
  ): { start: number; end: number } | undefined => {
    if (!anchor || !label || rawHref === null) return undefined
    const blockEl = anchor.closest?.('[data-block-index]') ?? null
    if (!blockEl || !container.contains(blockEl)) return undefined
    const rawBlockIdx = Number.parseInt(blockEl.getAttribute('data-block-index') ?? '', 10)
    if (!Number.isInteger(rawBlockIdx) || rawBlockIdx < 0) return undefined
    const engine = getEngine()
    const mapper = engine?.getSelectionMapper?.() ?? null
    if (!mapper) return undefined
    const blockStart = mapper.docPositionToGlobal({ blockIndex: rawBlockIdx, utf16Offset: 0 })
    const rawContentOffset = Number.parseInt(blockEl.getAttribute('data-content-offset') ?? '', 10)
    const contentOffset = Number.isInteger(rawContentOffset) && rawContentOffset > 0 ? rawContentOffset : 0
    const needle = anchor.getAttribute('data-raw') ?? `[${label}](${rawHref})`
    const rawLogicalStart = Number.parseInt(anchor.getAttribute('data-logical-start') ?? '', 10)
    const md = readMarkdownSnapshot(host)
    if (Number.isInteger(rawLogicalStart) && rawLogicalStart > 0) {
      const exactStart = blockStart + contentOffset + (rawLogicalStart - 1)
      const exactEnd = exactStart + needle.length
      if (md.slice(exactStart, exactEnd) === needle) {
        return { start: exactStart, end: exactEnd }
      }
    }
    const blockText = engine?.getBlockText?.(rawBlockIdx)?.text ?? ''
    if (blockText.length > 0) {
      return { start: blockStart, end: blockStart + blockText.length }
    }
    return undefined
  }

  const resolveAnchorLinkExactSpan = (
    anchor: Element | null,
    label: string,
    rawHref: string | null
  ): { start: number; end: number } | undefined => {
    if (!anchor || !label || rawHref === null) return undefined
    const needle = anchor.getAttribute('data-raw') ?? `[${label}](${rawHref})`
    const range = resolveAnchorLinkRange(anchor, label, rawHref)
    if (!range) return undefined
    if (range.end - range.start === needle.length) return range
    const md = readMarkdownSnapshot(host)
    const slice = md.slice(range.start, range.end)
    const localIdx = slice.indexOf(needle)
    if (localIdx !== -1) {
      return { start: range.start + localIdx, end: range.start + localIdx + needle.length }
    }
    return undefined
  }

  const showLinkPopover = (anchor: HTMLAnchorElement): void => {
    if (disposed || linkEditMode || isLinkPopupHidden?.()) return
    clearTimer('link')
    clearTimer('copyHide')
    const zh = isZh()
    const rawHrefAttr = anchor.getAttribute('href')
    const rawHref = rawHrefAttr ?? anchor.getAttribute('data-raw-href')
    const safe = isSafeHref(rawHrefAttr) ? rawHrefAttr : null
    const label = anchor.textContent ?? ''
    activeLinkInfo = { href: safe, rawHref, label, anchor }

    const wrapper = ensureLinkWrapper()
    wrapper.setAttribute('role', 'toolbar')
    wrapper.setAttribute('aria-label', zh ? '链接操作' : 'Link actions')
    wrapper.removeAttribute('aria-modal')
    wrapper.replaceChildren()
    const tool = doc.createElement('div')
    tool.className = 'mu-link-tools'
    const list = doc.createElement('ul')

    if (safe) {
      const urlText = doc.createElement('span')
      urlText.className = 'mu-link-url-trunc'
      urlText.textContent = safe
      urlText.title = zh
        ? `${safe}（${modShortcutLabel()}+点击直达）`
        : `${safe} (${modShortcutLabel()}+Click to open)`
      list.appendChild(urlText)

      const sep = doc.createElement('span')
      sep.className = 'mu-tb-divider'
      sep.setAttribute('aria-hidden', 'true')
      list.appendChild(sep)

      list.appendChild(
        createLinkToolButton(
          'jump',
          zh ? `打开链接（${modShortcutLabel()}+点击）` : `Open link (${modShortcutLabel()}+Click)`,
          createSvgFillIcon(ICON_OPEN),
          () => {
            const href = activeLinkInfo?.href ?? null
            if (href && isSafeHref(href)) onJumpClick?.({ href })
            hideLink()
          }
        )
      )
    }

    if (!isReadOnly() && (safe || Boolean(rawHrefAttr))) {
      list.appendChild(
        createLinkToolButton('edit', zh ? '编辑链接' : 'Edit link', createSvgStrokeIcon(ICON_EDIT, 14), () => {
          const exactSpan = resolveAnchorLinkExactSpan(anchor, label, rawHref)
          openLinkInlineEditor({
            anchorRect: getAnchorRect(anchor),
            initialText: label,
            initialUrl: rawHref ?? '',
            originalLabel: label,
            originalRawHref: rawHref,
            ...(exactSpan ? { spanStart: exactSpan.start, spanEnd: exactSpan.end } : {})
          })
        })
      )
    }

    if (safe) {
      list.appendChild(
        createLinkToolButton('copy', zh ? '复制链接' : 'Copy link', createSvgFillIcon(ICON_COPY), (btnEl) => {
          if (activeLinkInfo?.href) {
            navigator.clipboard?.writeText?.(activeLinkInfo.href)?.catch?.(() => {})
            btnEl.classList.add('is-ok')
            btnEl.replaceChildren(createSvgStrokeIcon(ICON_CHECK, 14, 2))
            clearTimer('copyHide')
            copyHideTimer = setTimeout(() => {
              copyHideTimer = null
              hideLink()
            }, 450)
          }
        })
      )
    }

    if (!isReadOnly()) {
      list.appendChild(
        createLinkToolButton('unlink', zh ? '取消链接' : 'Remove link', createSvgFillIcon(ICON_UNLINK), () => {
          const info = activeLinkInfo
          if (info && info.rawHref !== null) {
            const linkRange = resolveAnchorLinkRange(info.anchor, info.label, info.rawHref)
            if (linkRange) {
              host.unlinkAtText?.(info.label, info.rawHref, linkRange)
            } else {
              host.unlinkAtText?.(info.label, info.rawHref)
            }
          }
          hideLink()
        })
      )
    } else if (safe) {
      const roTag = doc.createElement('span')
      roTag.className = 'mu-link-ro-badge'
      roTag.textContent = zh ? '只读' : 'Read-only'
      list.appendChild(roTag)
    }

    if (list.querySelectorAll('li.item').length === 0) {
      hideLink()
      return
    }
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      const buttons = Array.from(list.querySelectorAll<HTMLElement>('li.item'))
      if (buttons.length === 0) return
      const activeEl = doc.activeElement as HTMLElement | null
      const curIdx = activeEl ? buttons.indexOf(activeEl) : -1
      event.preventDefault()
      event.stopPropagation()
      const delta = event.key === 'ArrowRight' ? 1 : -1
      const nextIdx = curIdx === -1 ? 0 : (curIdx + delta + buttons.length) % buttons.length
      buttons[nextIdx].focus()
    })
    tool.appendChild(list)
    wrapper.appendChild(tool)
    recordScrollAnchor()
    positionPopover(wrapper, getAnchorRect(anchor), { preferAbove: false, fallbackW: 320, fallbackH: 38 })
  }

  const openLinkEditorAtSelection = (): boolean => {
    if (disposed || isReadOnly()) return false
    const engine = getEngine()
    const mapper = engine?.getSelectionMapper?.() ?? null
    if (!engine || !mapper) return false
    const sel = engine.getSelection?.()
    if (!sel) return false
    const md = readMarkdownSnapshot(host)
    const a = mapper.docPositionToGlobal(sel.anchor)
    const b = mapper.docPositionToGlobal(sel.focus)
    const start = Math.min(a, b)
    const existing = findMarkdownLinkAtOffset(md, start)
    if (!existing) return false
    const blockEl = container.querySelector(`[data-block-index="${sel.focus.blockIndex}"]`) as HTMLElement | null
    const rect = blockEl ? getAnchorRect(blockEl) : getAnchorRect(container)
    return openLinkInlineEditor({
      anchorRect: rect,
      initialText: existing.label,
      initialUrl: existing.href,
      spanStart: existing.start,
      spanEnd: existing.end,
      originalLabel: existing.label,
      originalRawHref: existing.href
    })
  }

  /* ── Group A.1: Inline Format Toolbar (P0) ──────────────────────────────── */
  const resolveProseSelectionRect = (blockIndex: number): RectLike => {
    const domSel = doc.getSelection?.()
    if (domSel && domSel.rangeCount > 0) {
      const range = domSel.getRangeAt(0)
      if (typeof range.getBoundingClientRect === 'function') {
        const r = range.getBoundingClientRect()
        if (r.width > 0 || r.height > 0) {
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
        }
      }
    }
    const blockEl = container.querySelector(`[data-block-index="${blockIndex}"]`) as HTMLElement | null
    return blockEl ? getAnchorRect(blockEl) : getAnchorRect(container)
  }

  const isFocusInsideExternalDialog = (target?: EventTarget | null): boolean => {
    const el = (target instanceof Element ? target : doc.activeElement) as Element | null
    if (!el || typeof el.closest !== 'function') return false
    const dialog = el.closest('.ag-link-completion-dialog, .el-dialog, [role="dialog"], [aria-modal="true"]')
    return Boolean(dialog && !dialog.hasAttribute('data-inkiva-ui-chrome'))
  }

  const showInlineFormatToolbar = (): void => {
    if (disposed || isReadOnly() || isComposing) return
    if (isFocusInsideExternalDialog()) {
      hideInlineFormat()
      return
    }
    const engine = getEngine()
    const mapper = engine?.getSelectionMapper?.() ?? null
    if (!engine || !mapper) return
    const sel = engine.getSelection?.()
    if (!sel || sel.isCollapsed) {
      hideInlineFormat()
      return
    }
    const aKind = engine.getBlockKind?.(sel.anchor.blockIndex)
    const fKind = engine.getBlockKind?.(sel.focus.blockIndex)
    if (isExcludedFormatBlockKind(aKind) || isExcludedFormatBlockKind(fKind)) {
      hideInlineFormat()
      return
    }
    const domAnchorEl = container.querySelector(`[data-block-index="${sel.focus.blockIndex}"]`)
    if (isExcludedDomNode(domAnchorEl)) {
      hideInlineFormat()
      return
    }

    const a = mapper.docPositionToGlobal(sel.anchor)
    const b = mapper.docPositionToGlobal(sel.focus)
    const start = Math.min(a, b)
    const end = Math.max(a, b)
    if (end <= start) {
      hideInlineFormat()
      return
    }
    const md = readMarkdownSnapshot(host)
    if (isOffsetInsideExcludedBlock(md, start) || isOffsetInsideExcludedBlock(md, Math.max(start, end - 1))) {
      hideInlineFormat()
      return
    }
    const selected = md.slice(start, end)
    if (!selected.trim() || isPureImageSelection(selected)) {
      hideInlineFormat()
      return
    }

    closeActiveEditingOverlays()
    inlineFormatRange = { start, end }
    const activeSet = detectActiveInlineFormats(md, start, end)

    const zh = isZh()
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-inline-format-bar'
    wrapper.setAttribute('role', 'toolbar')
    wrapper.setAttribute('aria-label', zh ? '行内格式工具栏' : 'Inline formatting')
    markUiChrome(wrapper)

    let lastGroup = 1
    for (const item of INLINE_FORMAT_ITEMS) {
      if (item.group !== lastGroup) {
        lastGroup = item.group
        const div = doc.createElement('span')
        div.className = 'mu-tb-divider'
        div.setAttribute('aria-hidden', 'true')
        wrapper.appendChild(div)
      }
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'mu-tb-btn'
      const isActive = activeSet.has(item.type)
      if (isActive) btn.classList.add('is-active')
      const [enLabel, enTip] = EN_INLINE_FORMAT_LABELS[item.type]
      btn.setAttribute('data-format', item.type)
      btn.setAttribute('data-tip', zh ? item.tip : enTip)
      btn.setAttribute('aria-label', zh ? item.label : enLabel)
      if (item.type !== 'clear' && item.type !== 'image') {
        btn.setAttribute('aria-pressed', String(isActive))
      }
      btn.appendChild(createSvgStrokeIcon(item.svgPath, 15, 1.55))
      btn.addEventListener('mousedown', (ev) => ev.preventDefault())
      btn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        if (isReadOnly() || !inlineFormatRange) return
        const { start: rs, end: re } = inlineFormatRange
        const curMd = readMarkdownSnapshot(host)
        if (item.type === 'clear') {
          const cleared = clearInlineFormatting(curMd.slice(rs, re))
          applyGlobalEdit(rs, re, cleared, rs, rs + cleared.length)
          hideInlineFormat()
          return
        }
        if (item.type === 'image') {
          hideInlineFormat()
          const handled = onInsertImage?.()
          if (!handled) {
            applyGlobalEdit(re, re, ' ![]()', re + 4, re + 4)
          }
          return
        }
        if (item.type === 'link') {
          const rect = resolveProseSelectionRect(sel.focus.blockIndex)
          const existing = findMarkdownLinkAtOffset(curMd, rs)
          openLinkInlineEditor({
            anchorRect: rect,
            initialText: existing ? existing.label : curMd.slice(rs, re),
            initialUrl: existing ? existing.href : '',
            spanStart: existing ? existing.start : rs,
            spanEnd: existing ? existing.end : re,
            originalLabel: existing?.label,
            originalRawHref: existing?.href
          })
          return
        }
        const result = toggleInlineFormat(curMd, rs, re, item.type as Exclude<InlineFormatType, 'link' | 'image' | 'clear'>)
        applyGlobalEdit(result.editStart, result.editEnd, result.replacement, result.selStart, result.selEnd)
        showInlineFormatToolbar()
      })
      wrapper.appendChild(btn)
    }

    doc.body.appendChild(wrapper)
    inlineFormatWrapper = wrapper
    recordScrollAnchor()
    positionPopover(wrapper, resolveProseSelectionRect(sel.focus.blockIndex), {
      preferAbove: true,
      fallbackW: 360,
      fallbackH: 36
    })
  }

  const scheduleInlineFormatToolbar = (): void => {
    clearTimer('inlineFormat')
    if (disposed || isReadOnly() || isComposing) {
      hideInlineFormat()
      return
    }
    inlineFormatTimer = setTimeout(() => {
      inlineFormatTimer = null
      showInlineFormatToolbar()
    }, INLINE_FORMAT_DELAY_MS)
  }

  /* ── Group A.2: Emoji Selector (P1) ─────────────────────────────────────── */
  const applyEmojiChoice = (emojiChar: string): void => {
    const trigger = emojiTrigger
    const blkIdx = emojiBlockIndex
    hideEmoji()
    if (!trigger || blkIdx === null || isReadOnly()) return
    const engine = getEngine()
    const mapper = engine?.getSelectionMapper?.() ?? null
    if (!engine || !mapper) return
    recordRecentEmoji(emojiChar)
    const startGlobal = mapper.docPositionToGlobal({ blockIndex: blkIdx, utf16Offset: trigger.start })
    const endGlobal = mapper.docPositionToGlobal({ blockIndex: blkIdx, utf16Offset: trigger.end })
    applyGlobalEdit(startGlobal, endGlobal, emojiChar, startGlobal + emojiChar.length)
  }

  const renderEmojiPopover = (anchor: HTMLElement, match: EmojiTriggerMatch, blockIndex: number): void => {
    const list = filterEmojiItems(match.query)
    if (list.length === 0) {
      hideEmoji()
      return
    }
    closeActiveEditingOverlays()
    emojiTrigger = match
    emojiBlockIndex = blockIndex
    emojiItems = list
    emojiActiveIndex = 0

    const zh = isZh()
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-emoji-popover'
    wrapper.setAttribute('aria-label', zh ? 'Emoji 选择器' : 'Emoji picker')
    markUiChrome(wrapper)

    const recents = loadRecentEmojis()
    if (recents.length > 0 && !match.query) {
      const head = doc.createElement('div')
      head.className = 'mu-emoji-recent-head'
      head.textContent = zh ? '最近使用' : 'Recently used'
      const row = doc.createElement('div')
      row.className = 'mu-emoji-recent-row'
      for (const ch of recents) {
        const chip = doc.createElement('button')
        chip.type = 'button'
        chip.className = 'mu-emoji-chip-btn'
        chip.textContent = ch
        chip.setAttribute('aria-label', ch)
        chip.addEventListener('mousedown', (ev) => ev.preventDefault())
        chip.addEventListener('click', (ev) => {
          ev.stopPropagation()
          applyEmojiChoice(ch)
        })
        row.appendChild(chip)
      }
      wrapper.append(head, row)
    }

    const listEl = doc.createElement('div')
    listEl.className = 'mu-emoji-list'
    listEl.setAttribute('role', 'listbox')

    list.forEach((item, idx) => {
      const row = doc.createElement('button')
      row.type = 'button'
      row.className = 'mu-emoji-row' + (idx === emojiActiveIndex ? ' is-active' : '')
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(idx === emojiActiveIndex))

      const left = doc.createElement('span')
      left.className = 'mu-emoji-row-left'
      const glyph = doc.createElement('span')
      glyph.textContent = item.char
      glyph.style.fontSize = '15px'
      const code = doc.createElement('span')
      code.className = 'mu-emoji-row-code'
      code.textContent = `:${item.code}:`
      left.append(glyph, code)

      const desc = doc.createElement('span')
      desc.className = 'mu-emoji-row-desc'
      desc.textContent = item.desc

      row.append(left, desc)
      row.addEventListener('mousedown', (ev) => ev.preventDefault())
      row.addEventListener('mouseenter', () => {
        emojiActiveIndex = idx
        syncEmojiHighlight(false)
      })
      row.addEventListener('click', (ev) => {
        ev.stopPropagation()
        applyEmojiChoice(item.char)
      })
      listEl.appendChild(row)
    })

    wrapper.appendChild(listEl)
    doc.body.appendChild(wrapper)
    emojiWrapper = wrapper
    recordScrollAnchor()
    positionPopover(wrapper, resolveCaretAnchorRect(anchor), {
      preferAbove: false,
      align: 'left',
      fallbackW: 304,
      fallbackH: 240
    })
  }

  const syncEmojiHighlight = (scrollIntoView: boolean): void => {
    if (!emojiWrapper) return
    const rows = emojiWrapper.querySelectorAll('.mu-emoji-row')
    rows.forEach((row, idx) => {
      const on = idx === emojiActiveIndex
      row.classList.toggle('is-active', on)
      row.setAttribute('aria-selected', String(on))
      if (on && scrollIntoView) row.scrollIntoView?.({ block: 'nearest' })
    })
  }

  /* ── Group C.1: Upgraded / Quick Insert Menu (P0) ───────────────────────── */
  const buildGfmTable = (rows: number, cols: number): string => {
    const safeRows = Math.max(1, Math.min(MAX_TABLE_CHESSBOARD_ROWS, Math.trunc(rows)))
    const safeCols = Math.max(1, Math.min(MAX_TABLE_CHESSBOARD_COLS, Math.trunc(cols)))
    const emptyRow = `|${Array.from({ length: safeCols }, () => '   ').join('|')}|`
    const delimRow = `|${Array.from({ length: safeCols }, () => ' --- ').join('|')}|`
    const lines = [emptyRow, delimRow]
    for (let r = 1; r < safeRows; r++) {
      lines.push(emptyRow)
    }
    return lines.join('\n')
  }

  const syncChessboardSelection = (rows: number, cols: number, focusActive = false): void => {
    chessboardRow = Math.max(1, Math.min(MAX_TABLE_CHESSBOARD_ROWS, rows))
    chessboardCol = Math.max(1, Math.min(MAX_TABLE_CHESSBOARD_COLS, cols))
    if (chessboardLabelEl) {
      chessboardLabelEl.textContent = `${chessboardRow} × ${chessboardCol}`
    }
    for (const cell of chessboardCells) {
      const r = Number.parseInt(cell.getAttribute('data-row') ?? '0', 10)
      const c = Number.parseInt(cell.getAttribute('data-col') ?? '0', 10)
      const active = r <= chessboardRow && c <= chessboardCol
      const isCurrent = r === chessboardRow && c === chessboardCol
      cell.classList.toggle('is-active', active)
      cell.setAttribute('aria-selected', String(isCurrent))
      cell.tabIndex = isCurrent ? 0 : -1
      if (isCurrent && focusActive) {
        cell.focus()
      }
    }
  }

  const commitChessboardTable = (rows: number, cols: number): void => {
    const targetBlock = chessboardAnchor
    const targetBlockIndex = chessboardBlockIndex
    hideChessboard()
    if (disposed || isReadOnly()) return
    const safeRows = Math.max(1, Math.min(MAX_TABLE_CHESSBOARD_ROWS, Math.trunc(rows)))
    const safeCols = Math.max(1, Math.min(MAX_TABLE_CHESSBOARD_COLS, Math.trunc(cols)))
    const tableMd = buildGfmTable(safeRows, safeCols)
    const rawIdx = targetBlock?.getAttribute('data-block-index')
    const parsedIdx = rawIdx !== null && rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : -1
    const blockIdx =
      targetBlockIndex !== null && targetBlockIndex >= 0
        ? targetBlockIndex
        : (Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : -1)

    if (blockIdx >= 0 && typeof host.replaceBlockText === 'function') {
      if (host.replaceBlockText(blockIdx, tableMd, 2)) return
    }
    const md = readMarkdownSnapshot(host)
    const eol = md.includes('\r\n') ? '\r\n' : '\n'
    const lines = md.replace(/\r\n/g, '\n').split('\n')
    if (blockIdx >= 0 && blockIdx < lines.length && lines[blockIdx].trim().startsWith('/')) {
      lines[blockIdx] = tableMd
      host.replaceContent(lines.join(eol))
      return
    }
    const slashIdx = lines.findIndex((line) => line.trim().startsWith('/'))
    if (slashIdx >= 0) {
      lines[slashIdx] = tableMd
      host.replaceContent(lines.join(eol))
    }
  }

  const openTableChessboard = (anchor: HTMLElement | null, blockIndex: number | null): void => {
    if (disposed || isReadOnly()) return
    closeActiveEditingOverlays('chessboard')
    hideChessboard()
    chessboardAnchor = anchor
    chessboardBlockIndex = blockIndex

    const zh = isZh()
    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-table-chessboard'
    wrapper.setAttribute('role', 'dialog')
    wrapper.setAttribute('aria-label', zh ? '插入表格' : 'Insert table')
    wrapper.setAttribute('data-inkiva-print-hide', 'true')
    markUiChrome(wrapper)

    const header = doc.createElement('div')
    header.className = 'mu-table-chessboard-header'
    const titleEl = doc.createElement('span')
    titleEl.textContent = zh ? '插入表格' : 'Insert table'
    const labelEl = doc.createElement('span')
    labelEl.className = 'mu-table-chessboard-label'
    labelEl.textContent = '1 × 1'
    header.append(titleEl, labelEl)

    const grid = doc.createElement('div')
    grid.className = 'mu-table-chessboard-grid'
    grid.setAttribute('role', 'grid')
    grid.setAttribute('aria-label', zh ? '选择表格行列数' : 'Select table size')

    const cells: HTMLButtonElement[] = []
    for (let r = 1; r <= MAX_TABLE_CHESSBOARD_ROWS; r++) {
      for (let c = 1; c <= MAX_TABLE_CHESSBOARD_COLS; c++) {
        const cell = doc.createElement('button')
        cell.type = 'button'
        cell.className = 'mu-table-chessboard-cell'
        cell.setAttribute('role', 'gridcell')
        cell.setAttribute('data-row', String(r))
        cell.setAttribute('data-col', String(c))
        cell.setAttribute('aria-label', `${r} × ${c}`)
        cell.tabIndex = r === 1 && c === 1 ? 0 : -1
        cell.addEventListener('mouseenter', () => syncChessboardSelection(r, c, false))
        cell.addEventListener('mousedown', (ev) => ev.preventDefault())
        cell.addEventListener('click', (ev) => {
          ev.stopPropagation()
          commitChessboardTable(r, c)
        })
        grid.appendChild(cell)
        cells.push(cell)
      }
    }

    const footer = doc.createElement('div')
    footer.className = 'mu-table-chessboard-footer'
    const hintKeys = doc.createElement('span')
    hintKeys.textContent = zh ? '↑↓←→ 调整 · ↵ 插入' : '↑↓←→ Size · ↵ Insert'
    const hintEsc = doc.createElement('span')
    hintEsc.textContent = zh ? 'Esc 取消' : 'Esc Cancel'
    footer.append(hintKeys, hintEsc)

    wrapper.append(header, grid, footer)
    doc.body.appendChild(wrapper)
    chessboardWrapper = wrapper
    chessboardLabelEl = labelEl
    chessboardCells = cells
    recordScrollAnchor()
    const rect =
      quickInsertAnchorRect ??
      (anchor
        ? resolveCaretAnchorRect(anchor)
        : { left: 48, top: 80, right: 48, bottom: 104, width: 0, height: 24 })
    quickInsertAnchorRect = null
    positionPopover(wrapper, rect, { preferAbove: false, align: 'left', fallbackW: 230, fallbackH: 270 })
    syncChessboardSelection(1, 1, true)
  }

  const applyQuickInsertItem = (item: QuickInsertItem): void => {
    const targetBlock = quickInsertBlock
    const targetBlockIndex = quickInsertBlockIndex
    const savedAnchorRect = quickInsertAnchorRect
    hideQuickInsert()
    if (isReadOnly()) return

    if (item.label === 'table') {
      quickInsertAnchorRect = savedAnchorRect
      openTableChessboard(targetBlock, targetBlockIndex)
      return
    }

    if (item.insertMode === 'frontmatter-top') {
      const md = readMarkdownSnapshot(host)
      const eol = md.includes('\r\n') ? '\r\n' : '\n'
      const lines = md.replace(/\r\n/g, '\n').split('\n')
      const blockIdx =
        targetBlockIndex !== null && targetBlockIndex >= 0 ? targetBlockIndex : -1
      // Remove the /trigger line first
      const removeIdx =
        blockIdx >= 0 && blockIdx < lines.length && lines[blockIdx].trim().startsWith('/')
          ? blockIdx
          : lines.findIndex((line) => line.trim().startsWith('/'))
      if (removeIdx >= 0) {
        lines[removeIdx] = ''
      }
      const cleanedMd = lines.join(eol)
      if (!hasDocumentFrontMatter(cleanedMd)) {
        const fm = item.prefix.replace(/\n/g, eol)
        const nextMd = `${fm}${eol}${eol}${cleanedMd.replace(/^\r?\n+/, '')}`
        applyGlobalEdit(0, md.length, nextMd, 0)
      }
      return
    }

    const rawIdx = targetBlock?.getAttribute('data-block-index')
    const parsedIdx = rawIdx !== null && rawIdx !== undefined ? Number.parseInt(rawIdx, 10) : -1
    const blockIdx =
      targetBlockIndex !== null && targetBlockIndex >= 0
        ? targetBlockIndex
        : (Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : -1)

    if (blockIdx >= 0 && typeof host.replaceBlockText === 'function') {
      const caretOffset = item.caretOffset ?? item.prefix.length
      if (host.replaceBlockText(blockIdx, item.prefix, caretOffset)) return
    }

    const md = readMarkdownSnapshot(host)
    const lines = md.replace(/\r\n/g, '\n').split('\n')
    const eol = md.includes('\r\n') ? '\r\n' : '\n'
    let replaced = false
    if (blockIdx >= 0 && blockIdx < lines.length && lines[blockIdx].trim().startsWith('/')) {
      lines[blockIdx] = item.prefix
      replaced = true
    } else {
      const slashIdx = lines.findIndex((line) => line.trim().startsWith('/'))
      if (slashIdx >= 0) {
        lines[slashIdx] = item.prefix
        replaced = true
      }
    }
    if (replaced) {
      host.replaceContent(lines.join(eol))
    }
  }

  const syncQuickInsertHighlight = (scrollIntoView: boolean): void => {
    if (!quickInsertWrapper) return
    const rows = quickInsertWrapper.querySelectorAll('.mu-slash-item')
    rows.forEach((row, idx) => {
      const on = idx === quickInsertActiveIndex
      row.classList.toggle('is-active', on)
      row.setAttribute('aria-selected', String(on))
      if (on && scrollIntoView) row.scrollIntoView?.({ block: 'nearest' })
    })
  }

  const showQuickInsert = (anchor: HTMLElement, query: string, blockIndex: number | null = null): void => {
    if (disposed || isReadOnly() || isComposing) return
    const currentLocale = resolveLocale()
    const zh = isZh()
    const allItems = getBuiltInQuickInsertItems(getExtraDiagramLanguages?.() ?? [], currentLocale)
    const filtered = filterQuickInsertItems(allItems, query)
    closeActiveEditingOverlays()

    quickInsertQuery = query
    quickInsertItems = filtered
    quickInsertActiveIndex = 0
    quickInsertBlock = anchor
    const attrIdx = anchor.getAttribute('data-block-index')
    const parsedAttrIdx = attrIdx !== null ? Number.parseInt(attrIdx, 10) : Number.NaN
    quickInsertBlockIndex =
      blockIndex !== null && Number.isInteger(blockIndex) && blockIndex >= 0
        ? blockIndex
        : (Number.isInteger(parsedAttrIdx) && parsedAttrIdx >= 0 ? parsedAttrIdx : null)

    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper mu-quick-insert-popover'
    markUiChrome(wrapper)

    const header = doc.createElement('div')
    header.className = 'mu-slash-header'
    const headerTitle = doc.createElement('span')
    headerTitle.textContent = query
      ? (zh ? `快捷插入 · /${query}` : `Quick Insert · /${query}`)
      : (zh ? '快捷插入' : 'Quick Insert')
    const headerCount = doc.createElement('span')
    headerCount.textContent = zh ? `${filtered.length} 项` : `${filtered.length}`
    header.append(headerTitle, headerCount)

    const menu = doc.createElement('div')
    menu.className = 'mu-quick-insert'
    menu.setAttribute('role', 'listbox')
    menu.setAttribute('aria-label', zh ? '快捷插入菜单' : 'Quick insert menu')

    if (filtered.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'mu-slash-empty'
      empty.textContent = zh ? '未找到匹配的块类型' : 'No matching block types'
      menu.appendChild(empty)
    } else {
      let lastGroup = ''
      filtered.forEach((item, idx) => {
        if (item.group !== lastGroup) {
          lastGroup = item.group
          const g = doc.createElement('div')
          g.className = 'mu-slash-group-label'
          g.textContent = item.group
          menu.appendChild(g)
        }
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = 'mu-slash-item' + (idx === quickInsertActiveIndex ? ' is-active' : '')
        btn.setAttribute('role', 'option')
        btn.setAttribute('aria-selected', String(idx === quickInsertActiveIndex))
        btn.setAttribute('data-label', item.label)

        const iconEl = doc.createElement('span')
        iconEl.className = 'mu-slash-icon' + (item.tone ? ` tone-${item.tone}` : '')
        iconEl.textContent = item.icon

        const labelEl = doc.createElement('span')
        labelEl.className = 'mu-slash-label'
        labelEl.textContent = item.title

        const kbdEl = doc.createElement('span')
        kbdEl.className = 'mu-slash-kbd'
        kbdEl.textContent = item.kbd

        btn.append(iconEl, labelEl, kbdEl)
        btn.addEventListener('mousedown', (ev) => ev.preventDefault())
        btn.addEventListener('mouseenter', () => {
          quickInsertActiveIndex = idx
          syncQuickInsertHighlight(false)
        })
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation()
          applyQuickInsertItem(item)
        })
        menu.appendChild(btn)
      })
    }

    const footer = doc.createElement('div')
    footer.className = 'mu-slash-footer'
    const f1 = doc.createElement('span')
    f1.textContent = zh ? '↑↓ 移动' : '↑↓ Move'
    const f2 = doc.createElement('span')
    f2.textContent = zh ? '↵ 插入' : '↵ Insert'
    const f3 = doc.createElement('span')
    f3.textContent = zh ? 'Esc 关闭' : 'Esc Close'
    footer.append(f1, f2, f3)

    wrapper.append(header, menu, footer)
    doc.body.appendChild(wrapper)
    quickInsertWrapper = wrapper
    recordScrollAnchor()
    const anchorRect = resolveCaretAnchorRect(anchor)
    quickInsertAnchorRect = anchorRect
    positionPopover(wrapper, anchorRect, {
      preferAbove: false,
      align: 'left',
      fallbackW: 312,
      fallbackH: 340
    })
  }

  /* ── Group C.2: Paragraph Front Button & Block Menu (P1) ────────────────── */
  const resolveLineIndexForBlockEl = (blockEl: HTMLElement, md: string): number => {
    const rawIdx = blockEl.getAttribute('data-block-index')
    const blockIdx = rawIdx !== null ? Number.parseInt(rawIdx, 10) : -1
    const engine = getEngine()
    const mapper = engine?.getSelectionMapper?.() ?? null
    if (engine && mapper && Number.isInteger(blockIdx) && blockIdx >= 0) {
      const globalOffset = mapper.docPositionToGlobal({ blockIndex: blockIdx, utf16Offset: 0 })
      return utf16OffsetToLineIndex(md, globalOffset)
    }
    return Number.isInteger(blockIdx) && blockIdx >= 0 ? blockIdx : 0
  }

  const runBlockFrontAction = (action: BlockFrontAction): void => {
    const blockEl = frontHoveredBlock
    hideFrontMenu()
    if (!blockEl || isReadOnly()) return
    const md = readMarkdownSnapshot(host)
    const lineIndex = resolveLineIndexForBlockEl(blockEl, md)
    const result = applyBlockFrontActionToMarkdown(md, lineIndex, action)
    applyGlobalEdit(0, md.length, result.markdown, result.caretGlobal)
  }

  const toggleFrontMenu = (): void => {
    if (disposed || isReadOnly() || !frontBtn || !frontHoveredBlock) return
    if (frontMenu) {
      hideFrontMenu()
      return
    }
    closeActiveEditingOverlays('frontMenu')
    const zh = isZh()
    const menu = doc.createElement('div')
    menu.className = 'mu-float-wrapper mu-paragraph-front-menu'
    menu.setAttribute('role', 'menu')
    menu.setAttribute('aria-label', zh ? '块级操作菜单' : 'Block actions')
    markUiChrome(menu)

    const items: Array<{ action: BlockFrontAction; label: string; tag: string; icon: string; danger?: boolean; dividerBefore?: boolean }> = [
      { action: 'new-paragraph', label: zh ? '新建下方段落' : 'New paragraph below', tag: 'New', icon: ICON_PLUS },
      { action: 'duplicate', label: zh ? '复制当前块' : 'Duplicate block', tag: 'Dup', icon: ICON_COPY },
      { action: 'divider', label: zh ? '插入分割线' : 'Insert divider', tag: '---', icon: ICON_DIVIDER },
      { action: 'delete', label: zh ? '删除当前块' : 'Delete block', tag: 'Del', icon: ICON_TRASH, danger: true, dividerBefore: true }
    ]

    for (const item of items) {
      if (item.dividerBefore) {
        const div = doc.createElement('div')
        div.className = 'mu-front-menu-divider'
        menu.appendChild(div)
      }
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'mu-front-menu-item' + (item.danger ? ' is-danger' : '')
      btn.setAttribute('role', 'menuitem')
      btn.setAttribute('data-action', item.action)
      const left = doc.createElement('span')
      left.className = 'mu-front-menu-item-left'
      left.appendChild(item.action === 'duplicate' ? createSvgFillIcon(item.icon, 14) : createSvgStrokeIcon(item.icon, 14))
      const text = doc.createElement('span')
      text.textContent = item.label
      left.appendChild(text)
      const tag = doc.createElement('span')
      tag.className = 'mu-front-menu-tag'
      tag.textContent = item.tag
      btn.append(left, tag)
      btn.addEventListener('mousedown', (ev) => ev.preventDefault())
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        runBlockFrontAction(item.action)
      })
      menu.appendChild(btn)
    }

    doc.body.appendChild(menu)
    frontMenu = menu
    frontBtn.classList.add('is-open')
    frontBtn.setAttribute('aria-expanded', 'true')
    recordScrollAnchor()
    positionPopover(menu, getAnchorRect(frontBtn), { preferAbove: false, fallbackW: 196, fallbackH: 140 })
  }

  const updateFrontButtonForBlock = (blockEl: HTMLElement): void => {
    if (disposed || isReadOnly() || isComposing) {
      hideFrontBtn()
      return
    }
    if (frontHoveredBlock === blockEl && frontBtn) return

    const blockRect = blockEl.getBoundingClientRect()
    const collapseToggle = blockEl.querySelector?.('[data-testid="heading-collapse-toggle"]') as HTMLElement | null
    const taskCheckbox = blockEl.querySelector?.(
      ':scope > input.mu-task-list-checkbox, :scope > span.mu-task-list-checkbox, :scope > input[type="checkbox"][data-task-checkbox="true"]'
    ) as HTMLElement | null
    const handleWidth = 20
    const handleHeight = 22
    let left = blockRect.left - 8 - handleWidth
    if (collapseToggle) {
      left = Math.min(left, collapseToggle.getBoundingClientRect().left - 6 - handleWidth)
    }
    if (taskCheckbox) {
      const cbRect = taskCheckbox.getBoundingClientRect()
      // Account for the 18px ::before ring extending 2px left of the 12px input.
      const cbVisualLeft =
        cbRect.width > 0 || cbRect.height > 0 || cbRect.left > 0
          ? cbRect.left - 2
          : blockRect.left - 25
      const taskBtnLeft = cbVisualLeft - 6 - handleWidth
      if (taskBtnLeft < 4) {
        hideFrontBtn()
        return
      }
      left = Math.min(left, taskBtnLeft)
    }

    frontHoveredBlock = blockEl
    if (!frontBtn) {
      const zh = isZh()
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'mu-paragraph-front-btn'
      btn.setAttribute('aria-label', zh ? '块级操作菜单' : 'Block actions')
      btn.setAttribute('aria-expanded', 'false')
      btn.setAttribute('title', zh ? '块级操作' : 'Block actions')
      markUiChrome(btn)
      btn.appendChild(createSixDotHandleIcon())
      btn.addEventListener('mousedown', (ev) => ev.preventDefault())
      btn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        toggleFrontMenu()
      })
      doc.body.appendChild(btn)
      frontBtn = btn
    }

    const isHeading = /^H[1-6]$/.test(blockEl.tagName)
    const top = isHeading
      ? blockRect.top + (blockRect.height - handleHeight) / 2
      : blockRect.top + 4
    frontBtn.style.left = `${Math.round(Math.max(4, left))}px`
    frontBtn.style.top = `${Math.round(Math.max(4, top))}px`
  }

  /* ── Active Paragraph / Trigger Resolution ──────────────────────────────── */
  const resolveActiveParagraph = (): {
    block: HTMLElement
    blockIndex: number | null
    text: string
    caretOffset: number
  } | null => {
    const engine = getEngine()
    const sel = engine?.getSelection?.() ?? null
    const kernelBlockIdx = sel?.focus.blockIndex ?? host.getSelectionBlockRange?.()?.[0] ?? null
    if (engine && kernelBlockIdx !== null && kernelBlockIdx >= 0) {
      const kind = engine.getBlockKind?.(kernelBlockIdx)
      if (isExcludedFormatBlockKind(kind)) return null
      const kernelText = engine.getBlockText?.(kernelBlockIdx)?.text ?? null
      const kernelEl = container.querySelector(`[data-block-index="${kernelBlockIdx}"]`) as HTMLElement | null
      const isParagraphEl =
        kernelEl !== null &&
        (kernelEl.matches?.('p.mu-paragraph, [data-block-kind="paragraph"]') || kernelEl.tagName === 'P')
      if (kernelText !== null && (isParagraphEl || !kernelEl)) {
        return {
          block: kernelEl ?? container,
          blockIndex: kernelBlockIdx,
          text: kernelText,
          caretOffset: sel?.focus.utf16Offset ?? kernelText.length
        }
      }
      if (kernelEl && !isParagraphEl) return null
    }

    const domSel = doc.getSelection?.()
    const anchorNode = domSel?.anchorNode ?? null
    const el = anchorNode
      ? ((anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement) as HTMLElement | null)
      : null
    const block = el?.closest?.('p.mu-paragraph, [data-block-kind="paragraph"]') as HTMLElement | null
    if (!block || !container.contains(block)) return null
    const attrIdx = block.getAttribute('data-block-index')
    const parsedIdx = attrIdx !== null ? Number.parseInt(attrIdx, 10) : Number.NaN
    const text = block.textContent ?? ''
    return {
      block,
      blockIndex: Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : null,
      text,
      caretOffset: domSel?.anchorOffset ?? text.length
    }
  }

  /* ── DOM Event Handlers ─────────────────────────────────────────────────── */
  const onCompositionStart = (): void => {
    isComposing = true
    closeActiveEditingOverlays()
  }

  const onCompositionEnd = (): void => {
    isComposing = false
  }

  const onTargetInteract = (event: Event): void => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function') return
    const fnRef = target.closest('sup.mu-inline-footnote-identifier') as HTMLElement | null
    if (fnRef && container.contains(fnRef)) {
      const id = fnRef.getAttribute('data-footnote-id') ?? fnRef.textContent?.trim() ?? ''
      if (id) showFootnoteCard(fnRef, id)
      return
    }
    const linkEl = target.closest('a.mu-link') as HTMLAnchorElement | null
    if (linkEl && container.contains(linkEl)) {
      if (isLinkPopupHidden?.()) return
      if (dismissedLinkAnchor === linkEl) {
        if (event.type === 'focusin') return
        if (event.type === 'mouseover' && dismissedLinkPointer) {
          const me = event as MouseEvent
          if (Math.hypot(me.clientX - dismissedLinkPointer.x, me.clientY - dismissedLinkPointer.y) < 4) {
            return
          }
        }
        dismissedLinkAnchor = null
        dismissedLinkPointer = null
      }
      showLinkPopover(linkEl)
    }
  }

  const onMouseOut = (event: Event): void => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function') return
    if (target.closest('sup.mu-inline-footnote-identifier')) {
      scheduleHide('footnote', 600)
    } else {
      const linkEl = target.closest('a.mu-link') as HTMLElement | null
      if (linkEl) {
        if (dismissedLinkAnchor === linkEl) {
          dismissedLinkAnchor = null
          dismissedLinkPointer = null
        }
        if (!linkEditMode) {
          scheduleHide('link', 500)
        }
      }
    }
  }

  const onMouseMove = (event: MouseEvent): void => {
    lastMousePointer = { x: event.clientX, y: event.clientY }
    setModPressed(Boolean(event.metaKey || event.ctrlKey))
    if (disposed || isReadOnly() || isComposing) {
      hideFrontBtn()
      return
    }
    if (frontMenu) return
    const hovered = resolveHoveredBlock(event.target, container)
    if (hovered) {
      updateFrontButtonForBlock(hovered)
    }
  }

  const onMouseLeave = (): void => {
    if (!frontMenu) hideFrontBtn()
  }

  const onMouseUp = (): void => {
    if (disposed || isReadOnly() || isComposing) {
      hideInlineFormat()
      return
    }
    scheduleInlineFormatToolbar()
  }

  const onMouseDown = (event: MouseEvent): void => {
    const target = event.target as Node | null
    if (inlineFormatWrapper && !inlineFormatWrapper.contains(target)) hideInlineFormat()
    if (frontMenu && !frontMenu.contains(target) && !frontBtn?.contains(target)) hideFrontMenu()
    if (linkWrapper && !linkWrapper.contains(target) && !(target instanceof Element && target.closest('a.mu-link'))) {
      hideLink()
    }
    if (quickInsertWrapper && !quickInsertWrapper.contains(target)) hideQuickInsert()
    if (chessboardWrapper && !chessboardWrapper.contains(target)) hideChessboard()
    if (emojiWrapper && !emojiWrapper.contains(target)) hideEmoji()
  }

  const onScroll = (): void => {
    const cur = container.scrollTop || 0
    if (anchorScrollTop === null || Math.abs(cur - anchorScrollTop) > SCROLL_CLOSE_DELTA_PX) {
      hideFootnote()
      closeActiveEditingOverlays()
      hideFrontBtn()
      anchorScrollTop = null
    }
  }

  const onWindowResize = (): void => {
    hideFootnote()
    closeActiveEditingOverlays()
    hideFrontBtn()
    anchorScrollTop = null
  }

  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (disposed) return
    if (isFocusInsideExternalDialog(event.target)) {
      return
    }
    if (event.key === 'Tab' && linkEditMode && linkWrapper) {
      trapDialogTabKey(linkWrapper, event)
      return
    }
    if (event.key === 'Escape') {
      if (emojiWrapper || quickInsertWrapper || chessboardWrapper || inlineFormatWrapper || linkWrapper || footnoteWrapper || frontMenu) {
        const shouldRestoreLinkFocus = linkEditMode
        if (activeLinkInfo?.anchor) {
          dismissedLinkAnchor = activeLinkInfo.anchor
          dismissedLinkPointer = lastMousePointer
        }
        hideFootnote()
        if (shouldRestoreLinkFocus) hideLink(true)
        closeActiveEditingOverlays()
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }

    if (chessboardWrapper) {
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        syncChessboardSelection(chessboardRow, chessboardCol + 1, true)
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        syncChessboardSelection(chessboardRow, chessboardCol - 1, true)
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        syncChessboardSelection(chessboardRow + 1, chessboardCol, true)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        syncChessboardSelection(chessboardRow - 1, chessboardCol, true)
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        commitChessboardTable(chessboardRow, chessboardCol)
        return
      }
    }

    if (emojiWrapper && emojiItems.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        emojiActiveIndex = (emojiActiveIndex + 1) % emojiItems.length
        syncEmojiHighlight(true)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        emojiActiveIndex = (emojiActiveIndex - 1 + emojiItems.length) % emojiItems.length
        syncEmojiHighlight(true)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        applyEmojiChoice(emojiItems[emojiActiveIndex].char)
        return
      }
      if (event.key === ' ') {
        hideEmoji()
      }
    }

    if (quickInsertWrapper) {
      if (event.key === 'ArrowDown' && quickInsertItems.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        quickInsertActiveIndex = (quickInsertActiveIndex + 1) % quickInsertItems.length
        syncQuickInsertHighlight(true)
        return
      }
      if (event.key === 'ArrowUp' && quickInsertItems.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        quickInsertActiveIndex = (quickInsertActiveIndex - 1 + quickInsertItems.length) % quickInsertItems.length
        syncQuickInsertHighlight(true)
        return
      }
      if (event.key === 'Enter' && quickInsertItems.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        applyQuickInsertItem(quickInsertItems[quickInsertActiveIndex])
      }
    }
  }

  const onKeyUp = (event: KeyboardEvent): void => {
    if (disposed || isReadOnly() || isComposing) return
    if (event.key === 'Escape' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (event.shiftKey && event.key.startsWith('Arrow')) {
        scheduleInlineFormatToolbar()
      }
      return
    }
    if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End')) {
      scheduleInlineFormatToolbar()
      return
    }

    const active = resolveActiveParagraph()
    if (!active) {
      hideQuickInsert()
      hideEmoji()
      return
    }

    // 1. Slash Quick Insert check
    const slashQuery = detectSlashQuery(active.text, active.caretOffset)
    if (slashQuery !== null) {
      if (!quickInsertWrapper || slashQuery !== quickInsertQuery) {
        showQuickInsert(active.block, slashQuery, active.blockIndex)
      }
      return
    }
    if (quickInsertWrapper) hideQuickInsert()

    // 2. Emoji trigger check
    if (active.blockIndex !== null) {
      const match = detectEmojiTrigger(active.text, active.caretOffset)
      if (match) {
        const engine = getEngine()
        const mapper = engine?.getSelectionMapper?.() ?? null
        const caretGlobal = mapper?.docPositionToGlobal({ blockIndex: active.blockIndex, utf16Offset: active.caretOffset })
        if (caretGlobal !== undefined && isOffsetInsideExcludedBlock(readMarkdownSnapshot(host), caretGlobal)) {
          hideEmoji()
          return
        }
        clearTimer('emoji')
        if (match.immediate) {
          renderEmojiPopover(active.block, match, active.blockIndex)
        } else {
          emojiTimer = setTimeout(() => {
            emojiTimer = null
            renderEmojiPopover(active.block, match, active.blockIndex!)
          }, EMOJI_EMPTY_DELAY_MS)
        }
        return
      }
    }
    if (emojiWrapper) hideEmoji()
  }

  const resolveCaretLinkElement = (): HTMLAnchorElement | null => {
    const domSel = doc.getSelection?.()
    if (!domSel || domSel.rangeCount === 0 || !domSel.isCollapsed || !domSel.focusNode) return null
    const node = domSel.focusNode
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement
    if (!el || !container.contains(el)) return null
    const linkEl = el.closest?.('a.mu-link') as HTMLAnchorElement | null
    return linkEl && container.contains(linkEl) ? linkEl : null
  }

  const syncLinkPopoverForCaret = (): void => {
    if (disposed || isComposing || linkEditMode || hasActiveDragSelection()) return
    const linkEl = resolveCaretLinkElement()
    if (!linkEl) {
      dismissedLinkAnchor = null
      if (linkWrapper && !linkWrapper.contains(doc.activeElement)) {
        hideLink()
      }
      return
    }
    if (dismissedLinkAnchor === linkEl) return
    if (linkWrapper && activeLinkInfo?.anchor === linkEl) return
    showLinkPopover(linkEl)
  }

  const onWindowModKey = (event: KeyboardEvent): void => {
    if (event.key === 'Meta' || event.key === 'Control' || event.metaKey || event.ctrlKey) {
      setModPressed(Boolean(event.metaKey || event.ctrlKey))
    } else if (event.type === 'keyup' && !event.metaKey && !event.ctrlKey) {
      setModPressed(false)
    }
  }

  const onWindowBlur = (): void => {
    setModPressed(false)
  }

  const onVisibilityChange = (): void => {
    if (doc.visibilityState === 'hidden') setModPressed(false)
  }

  const onLinkClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function') return
    const linkEl = target.closest('a.mu-link') as HTMLAnchorElement | null
    if (!linkEl || !container.contains(linkEl)) return
    event.preventDefault()
    if (event.metaKey || event.ctrlKey) {
      const href = linkEl.getAttribute('href')
      if (href && isSafeHref(href)) {
        event.stopPropagation()
        onJumpClick?.({ href })
      }
      return
    }
    if (hasActiveDragSelection()) return
    dismissedLinkAnchor = null
    dismissedLinkPointer = null
    showLinkPopover(linkEl)
  }

  const onKeyUpWithLinkCaret = (event: KeyboardEvent): void => {
    onKeyUp(event)
    if (event.key === 'Escape') return
    syncLinkPopoverForCaret()
  }

  container.addEventListener('compositionstart', onCompositionStart)
  container.addEventListener('compositionend', onCompositionEnd)
  container.addEventListener('mouseover', onTargetInteract)
  container.addEventListener('focusin', onTargetInteract)
  container.addEventListener('mouseout', onMouseOut)
  container.addEventListener('mousemove', onMouseMove, { passive: true })
  container.addEventListener('mouseleave', onMouseLeave)
  container.addEventListener('mouseup', onMouseUp)
  container.addEventListener('click', onLinkClick)
  container.addEventListener('keyup', onKeyUpWithLinkCaret)
  container.addEventListener('scroll', onScroll, { passive: true })
  doc.addEventListener('scroll', onScroll, { passive: true, capture: true })
  doc.addEventListener('mousedown', onMouseDown)
  doc.addEventListener('keydown', onKeyDownCapture, true)
  doc.addEventListener('selectionchange', syncLinkPopoverForCaret)
  doc.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('keydown', onWindowModKey)
  window.addEventListener('keyup', onWindowModKey)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('resize', onWindowResize)

  return {
    openLinkEditorAtSelection,
    dispose: () => {
      if (disposed) return
      disposed = true
      container.removeEventListener('compositionstart', onCompositionStart)
      container.removeEventListener('compositionend', onCompositionEnd)
      container.removeEventListener('mouseover', onTargetInteract)
      container.removeEventListener('focusin', onTargetInteract)
      container.removeEventListener('mouseout', onMouseOut)
      container.removeEventListener('mousemove', onMouseMove)
      container.removeEventListener('mouseleave', onMouseLeave)
      container.removeEventListener('mouseup', onMouseUp)
      container.removeEventListener('click', onLinkClick)
      container.removeEventListener('keyup', onKeyUpWithLinkCaret)
      container.removeEventListener('scroll', onScroll)
      doc.removeEventListener('scroll', onScroll, true)
      doc.removeEventListener('mousedown', onMouseDown)
      doc.removeEventListener('keydown', onKeyDownCapture, true)
      doc.removeEventListener('selectionchange', syncLinkPopoverForCaret)
      doc.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('keydown', onWindowModKey)
      window.removeEventListener('keyup', onWindowModKey)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('resize', onWindowResize)
      setModPressed(false)
      dismissedLinkAnchor = null
      dismissedLinkPointer = null
      lastMousePointer = null
      hideFootnote()
      closeActiveEditingOverlays()
      hideFrontBtn()
    }
  }
}
