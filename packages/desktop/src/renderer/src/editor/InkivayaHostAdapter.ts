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

const INLINE_FORMAT_MARKERS: Readonly<Record<string, string>> = {
  strong: '**',
  em: '*',
  inline_code: '`',
  del: '~~'
}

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
    return `> [!${alertLabel}]\n${body}`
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
    const endAttr = child.getAttribute('data-fenced-end') ?? child.getAttribute('data-list-group-end')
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

function isWrappedWithMarker(text: string, marker: string): boolean {
  if (text.length < marker.length * 2) return false
  if (!text.startsWith(marker) || !text.endsWith(marker)) return false
  if (marker === '*') {
    let lead = 0
    while (lead < text.length && text[lead] === '*') lead += 1
    let trail = 0
    while (trail < text.length && text[text.length - 1 - trail] === '*') trail += 1
    return lead % 2 === 1 && trail % 2 === 1
  }
  return true
}

function hasSurroundingMarker(before: string, after: string, marker: string): boolean {
  if (!before.endsWith(marker) || !after.startsWith(marker)) return false
  if (marker === '*') {
    let lead = 0
    while (lead < before.length && before[before.length - 1 - lead] === '*') lead += 1
    let trail = 0
    while (trail < after.length && after[trail] === '*') trail += 1
    return lead % 2 === 1 && trail % 2 === 1
  }
  return true
}

function findDomPositionInContainer(
  container: HTMLElement,
  blockIndex: number,
  utf16Offset: number
): { node: Node; offset: number } | null {
  const doc = container.ownerDocument
  const blockEl = container.querySelector(`[data-block-index="${blockIndex}"]`)
  if (!doc || !blockEl) return null
  const walker = doc.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT)
  let remaining = Math.max(0, utf16Offset)
  let lastText: Text | null = null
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

function resolveDomOffsetInBlock(blockEl: Element, targetNode: Node, targetOffset: number): number | null {
  const doc = blockEl.ownerDocument
  if (!doc || !blockEl.contains(targetNode)) return null
  try {
    const range = doc.createRange()
    range.setStart(blockEl, 0)
    range.setEnd(targetNode, targetOffset)
    return range.toString().length
  } catch {
    return null
  }
}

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
  private selectionChangeDoc: Document | null = null
  private selectionChangeHandler: (() => void) | null = null
  private syncingSelection = false
  private activeFocusEls: Element[] = []
  private searchMatchEls: Element[] = []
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
        this.emit('content-change', payload)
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

    const settledAt = nowMs()
    this.attachViewportObservers(container, editor)
    this.attachSelectionChangeSync(doc, container, editor)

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

  replaceContent(markdown: string, options?: ReplaceContentOptions): void {
    if (this.delegated) {
      this.delegated.replaceContent(markdown)
      return
    }
    if (this.options.readOnly) {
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
    editor.selectAll()
    editor.insertTextAtSelection(markdown, {
      isolate: options?.isolate ?? true,
      ...(options?.origin !== undefined ? { origin: options.origin } : {}),
      ...(options?.undoGroupId !== undefined ? { undoGroupId: options.undoGroupId } : {}),
      ...(options?.undoLabel !== undefined ? { undoLabel: options.undoLabel } : {})
    })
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
    return this.editor?.getOutlineSnapshot() ?? []
  }

  getActiveHeadingAtY(scrollTop: number): ActiveOutlineHeading | null {
    return this.editor?.getActiveHeadingAtY(scrollTop) ?? null
  }

  onOutlineChange(listener: (entries: readonly EditorTocItem[]) => void): () => void {
    if (!this.editor) return () => {}
    return this.editor.onOutlineChange(listener)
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
    editor.surface.revealBlock(anchor.blockIndex, { viewportOffset: 24 })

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
      }
      this.syncFocusModeBlocks([anchor.blockIndex, focus.blockIndex], !isCollapsed)
    } finally {
      this.syncingSelection = false
    }
    return true
  }

  formatInline(type: string): boolean {
    if (this.delegated?.formatInline) return this.delegated.formatInline(type)
    const marker = INLINE_FORMAT_MARKERS[type]
    const editor = this.editor
    const mapper = editor?.getSelectionMapper()
    if (!marker || !editor || !mapper) return false
    if (this.options.readOnly) {
      this.emit('readonly-blocked', undefined)
      return false
    }

    let startGlobal: number | null = null
    let endGlobal: number | null = null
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
    }

    if (startGlobal === null || endGlobal === null || endGlobal <= startGlobal) {
      return false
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
    if (clampedEnd <= clampedStart) return false

    const selected = markdown.slice(clampedStart, clampedEnd)
    const before = markdown.slice(0, clampedStart)
    const after = markdown.slice(clampedEnd)

    let editStart = clampedStart
    let editEnd = clampedEnd
    let replacement = `${marker}${selected}${marker}`
    let nextSelStart = clampedStart + marker.length
    let nextSelEnd = clampedEnd + marker.length

    if (isWrappedWithMarker(selected, marker)) {
      replacement = selected.slice(marker.length, selected.length - marker.length)
      nextSelStart = clampedStart
      nextSelEnd = clampedStart + replacement.length
    } else if (hasSurroundingMarker(before, after, marker)) {
      editStart = clampedStart - marker.length
      editEnd = clampedEnd + marker.length
      replacement = selected
      nextSelStart = editStart
      nextSelEnd = editStart + selected.length
    }

    editor.setSelection({
      anchor: mapper.globalToDocPosition(editStart),
      focus: mapper.globalToDocPosition(editEnd),
      isCollapsed: false,
      affinity: 'trailing'
    })
    editor.insertTextAtSelection(replacement, { isolate: true })
    if (nextSelEnd > nextSelStart) {
      this.selectRange(nextSelStart, nextSelEnd)
    } else {
      this.lastNonCollapsedSelection = null
    }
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
    const slice = this.getBlockLineSlice(editor, startBlock, endBlock)
    if (!slice) return false
    const nextText = transformBlockLines(slice.lines, type)
    if (nextText === null) return false
    const nextCaret = slice.editStart + nextText.length
    return this.applyIsolatedGlobalReplacement(editor, slice.editStart, slice.editEnd, nextText, nextCaret)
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
    if (!slice) return false
    const tableMd = buildGfmTableMarkdown(spec.rows, spec.columns)
    // Place caret inside the first table cell (`| ` -> offset 2).
    const firstCellOffset = slice.editStart + 2
    return this.applyIsolatedGlobalReplacement(
      editor,
      slice.editStart,
      slice.editEnd,
      tableMd,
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

  unlinkAtText(label: string, href: string): boolean {
    if (this.delegated?.unlinkAtText) return this.delegated.unlinkAtText(label, href)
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
    const idx = markdown.indexOf(needle)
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
      el.classList.remove('mu-active', 'mu-focus-selection')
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
    if (!container || !range) return
    const [startBlock, endBlock] = range
    const els = findTopLevelBlockElementsForRange(container, startBlock, endBlock)
    const cls = isRangeSelection ? 'mu-focus-selection' : 'mu-active'
    for (const el of els) {
      el.classList.add(cls)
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

      const anchorBlockEl = (anchorNode.nodeType === 1 ? (anchorNode as Element) : anchorNode.parentElement)?.closest('[data-block-index]')
      const focusBlockEl = (focusNode.nodeType === 1 ? (focusNode as Element) : focusNode.parentElement)?.closest('[data-block-index]')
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

  private teardownEngine(): void {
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
    this.clearFocusModeBlocks()
    this.clearSearchMatchBlocks()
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
