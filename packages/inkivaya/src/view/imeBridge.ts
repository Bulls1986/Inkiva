import { type DomElementLike } from './domPool'

export type ImeMode = 'edit-context' | 'plaintext-only'

export interface ImeCommitEvent {
  readonly anchorUtf16: number
  readonly deleteLength: number
  readonly text: string
  readonly nextCaretUtf16: number
}

export interface ImeBridgeCallbacks {
  getCaretUtf16(): number
  onPreedit?(text: string, selectionStart: number, selectionEnd: number): void
  onCommit(event: ImeCommitEvent): void
  onDeferredReflow?(): void
}

export interface ImeBridgeOptions {
  readonly mode?: ImeMode
  readonly rootEl?: DomElementLike
}

function detectImeMode(rootEl?: DomElementLike): ImeMode {
  if (rootEl && 'editContext' in rootEl) {
    return 'edit-context'
  }
  return 'plaintext-only'
}

/**
 * Dual-path IME input bridge:
 * - Primary path: Chromium `EditContext` (`textupdate` atomic ranges)
 * - Fallback path: `contenteditable="plaintext-only"` with two-phase composition freeze lock
 *
 * During composition (`compositionstart` -> `compositionend`), block-level structural
 * reflow is frozen to prevent swallowing characters, ghost text, or caret drift.
 */
export class ImeBridge {
  private readonly _callbacks: ImeBridgeCallbacks
  private readonly _mode: ImeMode
  private readonly _rootEl?: DomElementLike
  private _composing = false
  private _reflowFrozen = false
  private _pendingReflow = false
  private _anchorUtf16 = 0
  private _preeditText = ''

  constructor(callbacks: ImeBridgeCallbacks, options?: ImeBridgeOptions) {
    this._callbacks = callbacks
    this._rootEl = options?.rootEl
    this._mode = options?.mode ?? detectImeMode(this._rootEl)
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'false')
    }
  }

  get mode(): ImeMode {
    return this._mode
  }

  get isComposing(): boolean {
    return this._composing
  }

  get isReflowFrozen(): boolean {
    return this._reflowFrozen
  }

  get preeditText(): string {
    return this._preeditText
  }

  handleCompositionStart(anchorUtf16?: number): void {
    this._composing = true
    this._reflowFrozen = true
    this._pendingReflow = false
    this._anchorUtf16 = anchorUtf16 ?? this._callbacks.getCaretUtf16()
    this._preeditText = ''
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'true')
    }
  }

  handleCompositionUpdate(preedit: string, selStart = preedit.length, selEnd = preedit.length): void {
    if (!this._composing) {
      this.handleCompositionStart()
    }
    this._preeditText = preedit
    this._callbacks.onPreedit?.(preedit, selStart, selEnd)
  }

  handleCompositionEnd(finalText: string): ImeCommitEvent {
    const anchor = this._composing ? this._anchorUtf16 : this._callbacks.getCaretUtf16()
    const nextCaret = anchor + finalText.length
    const event: ImeCommitEvent = {
      anchorUtf16: anchor,
      deleteLength: 0,
      text: finalText,
      nextCaretUtf16: nextCaret
    }

    this._preeditText = ''
    this._composing = false
    this._reflowFrozen = false
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'false')
    }

    this._callbacks.onCommit(event)

    if (this._pendingReflow) {
      this._pendingReflow = false
      this._callbacks.onDeferredReflow?.()
    }
    return event
  }

  handleEditContextTextUpdate(
    updateRangeStart: number,
    updateRangeEnd: number,
    text: string,
    selectionEnd?: number
  ): ImeCommitEvent | null {
    const start = Math.max(0, updateRangeStart)
    const end = Math.max(start, updateRangeEnd)
    const deleteLength = end - start
    const nextCaret = selectionEnd ?? start + text.length
    const event: ImeCommitEvent = {
      anchorUtf16: start,
      deleteLength,
      text,
      nextCaretUtf16: nextCaret
    }
    this._callbacks.onCommit(event)
    return event
  }

  /**
   * Returns `true` if structural reflow may run immediately; `false` if frozen
   * during active IME composition (queued to fire once on `compositionend`).
   */
  requestStructuralReflow(): boolean {
    if (this._reflowFrozen) {
      this._pendingReflow = true
      return false
    }
    this._callbacks.onDeferredReflow?.()
    return true
  }
}
