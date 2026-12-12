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
