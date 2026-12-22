export type SplitMode = 'wysiwyg-source' | 'dual-document'
export type SplitEditOrigin = 'wysiwyg' | 'source'
export type SplitPaneSide = 'primary' | 'secondary'

export const SPLIT_RATIO_MIN = 25
export const SPLIT_RATIO_MAX = 75
export const SPLIT_RATIO_DEFAULT = 50
export const SPLIT_RATIO_KEYBOARD_STEP = 2
export const SPLIT_PANE_MIN_WIDTH = 360
export const SPLIT_MIN_WINDOW_WIDTH = 960
export const SPLIT_SCROLL_LOCK_MS = 120
export const SPLIT_SYNC_DEBOUNCE_MS = 80

export const clampSplitRatio = (ratio: number): number => {
  if (!Number.isFinite(ratio)) return SPLIT_RATIO_DEFAULT
  return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, Math.round(ratio)))
}

export const adjustSplitRatioByStep = (ratio: number, delta: number): number =>
  clampSplitRatio(ratio + delta)

export const computeRatioFromPointer = (
  clientX: number,
  containerLeft: number,
  containerWidth: number
): number => {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return SPLIT_RATIO_DEFAULT
  const rawPercent = ((clientX - containerLeft) / containerWidth) * 100
  return clampSplitRatio(rawPercent)
}

export const shouldSuspendSplitForWidth = (windowWidth: number): boolean =>
  Number.isFinite(windowWidth) && windowWidth < SPLIT_MIN_WINDOW_WIDTH

export interface SplitEditSyncOptions {
  initialMarkdown?: string
  debounceMs?: number
  onSync: (target: SplitEditOrigin, markdown: string) => void
}

/**
 * Coordinates bidirectional edits between WYSIWYG and CM6 source panes
 * using origin tagging and debounced propagation to avoid echo loops.
 */
export class SplitEditSyncCoordinator {
  private _lastSyncedMarkdown: string
  private _pendingTarget: SplitEditOrigin | null = null
  private _pendingMarkdown: string | null = null
  private _timer: ReturnType<typeof setTimeout> | null = null
  private readonly _debounceMs: number
  private readonly _onSync: (target: SplitEditOrigin, markdown: string) => void

  constructor(options: SplitEditSyncOptions) {
    this._lastSyncedMarkdown = options.initialMarkdown ?? ''
    this._debounceMs = options.debounceMs ?? SPLIT_SYNC_DEBOUNCE_MS
    this._onSync = options.onSync
  }

  get lastSyncedMarkdown(): string {
    return this._lastSyncedMarkdown
  }

  reset(markdown: string): void {
    this._clearTimer()
    this._pendingTarget = null
    this._pendingMarkdown = null
    this._lastSyncedMarkdown = markdown
  }

  shouldIgnoreExternalUpdate(origin: SplitEditOrigin, markdown: string): boolean {
    if (this._pendingTarget && this._pendingTarget !== origin && this._pendingMarkdown === markdown) {
      return true
    }
    return markdown === this._lastSyncedMarkdown
  }

  notifyEdit(origin: SplitEditOrigin, markdown: string): void {
    if (markdown === this._lastSyncedMarkdown && this._pendingTarget === null) {
      return
    }
    const target: SplitEditOrigin = origin === 'wysiwyg' ? 'source' : 'wysiwyg'
    this._pendingTarget = target
    this._pendingMarkdown = markdown
    this._clearTimer()
    this._timer = setTimeout(() => {
      this._timer = null
      const nextTarget = this._pendingTarget
      const nextMarkdown = this._pendingMarkdown
      this._pendingTarget = null
      this._pendingMarkdown = null
      if (!nextTarget || nextMarkdown === null || nextMarkdown === this._lastSyncedMarkdown) {
        return
      }
      this._lastSyncedMarkdown = nextMarkdown
      this._onSync(nextTarget, nextMarkdown)
    }, this._debounceMs)
  }

  dispose(): void {
    this._clearTimer()
    this._pendingTarget = null
    this._pendingMarkdown = null
  }

  private _clearTimer(): void {
    if (this._timer !== null) {
      clearTimeout(this._timer)
      this._timer = null
    }
  }
}

export interface ScrollMappingInput {
  sourceScrollTop: number
  sourceScrollHeight: number
  sourceClientHeight: number
  targetScrollHeight: number
  targetClientHeight: number
}

export interface SplitLineAnchor {
  topLine: number
  lineFrac: number
}

export interface Cm6ScrollViewLike {
  state: {
    doc: {
      lines: number
      line: (lineNo: number) => { from: number }
      lineAt: (pos: number) => { number: number }
    }
  }
  lineBlockAt: (pos: number) => { top: number; height: number }
  lineBlockAtHeight: (height: number) => { from: number; top: number; height: number }
}

const clamp01 = (v: number): number => {
  if (!Number.isFinite(v)) return 0
  return Math.min(1, Math.max(0, v))
}

/**
 * Resolves the 1-based source line and intra-line offset fraction at the top of a CM6 viewport.
 */
export const computeCm6ScrollAnchor = (
  view: Cm6ScrollViewLike | null | undefined,
  scrollTop: number
): SplitLineAnchor | null => {
  if (!view || typeof view.lineBlockAtHeight !== 'function') return null
  const doc = view.state?.doc
  if (!doc || doc.lines <= 0) return null
  const block = view.lineBlockAtHeight(Math.max(0, scrollTop))
  const topLine = Math.max(1, Math.min(doc.lines, doc.lineAt(block.from).number))
  const lineFrac = block.height > 0 ? clamp01((scrollTop - block.top) / block.height) : 0
  return { topLine, lineFrac }
}

/**
 * Computes the exact CM6 scrollTop placing 1-based `topLine` (plus `lineFrac`) at viewport top.
 */
export const computeCm6ScrollTopForLine = (
  view: Cm6ScrollViewLike | null | undefined,
  topLine: number,
  lineFrac = 0
): number | null => {
  if (!view || typeof view.lineBlockAt !== 'function' || !Number.isFinite(topLine)) return null
  const doc = view.state?.doc
  if (!doc || doc.lines <= 0) return null
  const lineNo = Math.max(1, Math.min(doc.lines, Math.round(topLine)))
  const block = view.lineBlockAt(doc.line(lineNo).from)
  return Math.max(0, Math.round(block.top + block.height * clamp01(lineFrac)))
}

/**
 * Reads the topmost visible `[data-block-index]` block in a WYSIWYG container and maps it
 * to a 1-based source line anchor (`topLine`, `lineFrac`) without full document serialization.
 */
export const computeWysiwygAnchorFromDom = (
  container: HTMLElement | null | undefined
): SplitLineAnchor | null => {
  if (!container || typeof container.querySelectorAll !== 'function') return null
  const containerTop = typeof container.getBoundingClientRect === 'function'
    ? container.getBoundingClientRect().top
    : 0
  const nodes = container.querySelectorAll('[data-block-index]')
  let bestEl: HTMLElement | null = null
  let bestIndex = -1
  let bestRect: { top: number; bottom: number; height: number } | null = null
  let bestDist = Infinity
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i] as HTMLElement
    const raw = el.getAttribute('data-block-index')
    if (raw === null) continue
    const idx = Number(raw)
    if (!Number.isInteger(idx) || idx < 0) continue
    const rect = el.getBoundingClientRect()
    if (rect.height <= 0 && rect.bottom <= rect.top) continue
    if (rect.bottom <= containerTop) continue
    const dist = rect.top >= containerTop ? rect.top - containerTop : containerTop - rect.top
    // Prefer child row elements (e.g. table tr) over their wrapping table when overlapping at top
    const prefersChild = bestEl !== null && bestEl.contains(el) && rect.top <= containerTop + 4
    if (prefersChild || dist < bestDist) {
      bestDist = dist
      bestEl = el
      bestIndex = idx
      bestRect = rect
    }
  }
  if (!bestEl || !bestRect || bestIndex < 0) return null
  const rawEnd =
    bestEl.getAttribute('data-table-group-end') ??
    bestEl.getAttribute('data-fenced-end') ??
    bestEl.getAttribute('data-group-end')
  const parsedEnd = rawEnd !== null ? Number(rawEnd) : Number.NaN
  const hasGroupSpan =
    Number.isInteger(parsedEnd) &&
    parsedEnd > bestIndex &&
    bestEl.tagName !== 'TR'
  const frac = bestRect.top < containerTop && bestRect.height > 0
    ? clamp01((containerTop - bestRect.top) / bestRect.height)
    : 0
  if (hasGroupSpan) {
    const span = parsedEnd - bestIndex + 1
    const exactOffset = frac * span
    const lineOffset = Math.min(span - 1, Math.floor(exactOffset))
    return {
      topLine: bestIndex + 1 + lineOffset,
      lineFrac: clamp01(exactOffset - lineOffset)
    }
  }
  return {
    topLine: bestIndex + 1,
    lineFrac: frac
  }
}

/**
 * Computes the WYSIWYG scrollTop aligning 1-based `topLine` (plus `lineFrac`) at viewport top.
 * Prefers `BlockIndexTree` offsets via `host.surface.getBlockOffset`, falling back to mounted DOM rect.
 */
export const computeWysiwygScrollTopForLine = (
  container: HTMLElement | null | undefined,
  topLine: number,
  lineFrac = 0,
  host?: { surface?: { getBlockOffset?: (index: number) => number | null } } | null
): number | null => {
  if (!Number.isFinite(topLine) || topLine < 1) return null
  const blockIndex = Math.max(0, Math.round(topLine) - 1)
  const frac = clamp01(lineFrac)
  const getOffset = host?.surface?.getBlockOffset
  if (typeof getOffset === 'function') {
    const y0 = getOffset(blockIndex)
    if (typeof y0 === 'number' && Number.isFinite(y0)) {
      const y1 = getOffset(blockIndex + 1)
      if (typeof y1 === 'number' && Number.isFinite(y1) && y1 > y0) {
        return Math.max(0, Math.round(y0 + (y1 - y0) * frac))
      }
      if (container && typeof container.querySelector === 'function') {
        const mounted = container.querySelector(`[data-block-index="${blockIndex}"]`) as HTMLElement | null
        if (mounted && typeof mounted.getBoundingClientRect === 'function' && typeof container.getBoundingClientRect === 'function') {
          const elRect = mounted.getBoundingClientRect()
          const cRect = container.getBoundingClientRect()
          const elTop = elRect.top - cRect.top + container.scrollTop
          return Math.max(0, Math.round(elTop + Math.max(0, elRect.height) * frac))
        }
      }
      return Math.max(0, Math.round(y0))
    }
  }
  if (container && typeof container.querySelector === 'function') {
    const mounted = container.querySelector(`[data-block-index="${blockIndex}"]`) as HTMLElement | null
    if (mounted && typeof mounted.getBoundingClientRect === 'function' && typeof container.getBoundingClientRect === 'function') {
      const elRect = mounted.getBoundingClientRect()
      const cRect = container.getBoundingClientRect()
      const elTop = elRect.top - cRect.top + container.scrollTop
      return Math.max(0, Math.round(elTop + Math.max(0, elRect.height) * frac))
    }
  }
  return null
}

/**
 * Prevents bidirectional scroll ping-pong by enforcing a 120ms one-way lock
 * whenever either pane initiates a scroll sync.
 */
export class SplitScrollSyncLock {
  private _enabled: boolean
  private readonly _lockMs: number
  private _owner: SplitPaneSide | null = null
  private _lastLockAt = 0

  constructor(enabled = true, lockMs = SPLIT_SCROLL_LOCK_MS) {
    this._enabled = enabled
    this._lockMs = lockMs
  }

  get enabled(): boolean {
    return this._enabled
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled
    if (!enabled) {
      this._owner = null
      this._lastLockAt = 0
    }
  }

  acquire(source: SplitPaneSide, now = Date.now()): boolean {
    if (!this._enabled) return false
    if (this._owner && this._owner !== source && now - this._lastLockAt < this._lockMs) {
      return false
    }
    this._owner = source
    this._lastLockAt = now
    return true
  }

  static computeScrollRatio(
    scrollTop: number,
    scrollHeight: number,
    clientHeight: number
  ): number {
    const max = Math.max(0, scrollHeight - clientHeight)
    if (max <= 0) return 0
    return Math.min(1, Math.max(0, scrollTop / max))
  }

  static computeScrollTopFromRatio(
    ratio: number,
    scrollHeight: number,
    clientHeight: number
  ): number {
    const max = Math.max(0, scrollHeight - clientHeight)
    if (max <= 0 || !Number.isFinite(ratio)) return 0
    const clamped = Math.min(1, Math.max(0, ratio))
    return Math.round(clamped * max)
  }

  static computeTargetScrollTop({
    sourceScrollTop,
    sourceScrollHeight,
    sourceClientHeight,
    targetScrollHeight,
    targetClientHeight
  }: ScrollMappingInput): number {
    const ratio = SplitScrollSyncLock.computeScrollRatio(
      sourceScrollTop,
      sourceScrollHeight,
      sourceClientHeight
    )
    return SplitScrollSyncLock.computeScrollTopFromRatio(
      ratio,
      targetScrollHeight,
      targetClientHeight
    )
  }
}
