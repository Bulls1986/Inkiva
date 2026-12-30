import { type DomElementLike } from './domPool'

export type ImeMode = 'edit-context' | 'plaintext-only'

export interface ImeCommitEvent {
  readonly anchorUtf16: number
  readonly deleteLength: number
  readonly text: string
  readonly nextCaretUtf16: number
  readonly isCompositionCommit?: boolean
}

export interface BoundsRectLike {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface TextFormatLike {
  readonly rangeStart: number
  readonly rangeEnd: number
  readonly underlineStyle?: string
  readonly underlineThickness?: string
}

export interface TextUpdateEventLike {
  readonly updateRangeStart: number
  readonly updateRangeEnd: number
  readonly text: string
  readonly selectionStart?: number
  readonly selectionEnd?: number
}

export interface TextFormatUpdateEventLike {
  getTextFormats(): readonly TextFormatLike[]
}

export interface CharacterBoundsUpdateEventLike {
  readonly rangeStart: number
  readonly rangeEnd: number
}

export interface DomEventTargetLike {
  addEventListener(
    type: string,
    listener: (event: unknown) => void,
    options?: AddEventListenerOptions
  ): void
  removeEventListener(
    type: string,
    listener: (event: unknown) => void,
    options?: EventListenerOptions | boolean
  ): void
}

export interface ImeDomInputEventLike {
  readonly data?: string | null
  readonly inputType?: string
  readonly key?: string
  preventDefault?(): void
}

export interface EditContextLike extends DomEventTargetLike {
  text: string
  selectionStart: number
  selectionEnd: number
  updateText(rangeStart: number, rangeEnd: number, text: string): void
  updateSelection(selectionStart: number, selectionEnd: number): void
  updateControlBounds?(bounds: BoundsRectLike): void
  updateSelectionBounds?(bounds: BoundsRectLike): void
  updateCharacterBounds?(rangeStart: number, characterBounds: readonly BoundsRectLike[]): void
}

export interface ImeBridgeCallbacks {
  getCaretUtf16(): number
  getSelectionRangeUtf16?(): { readonly start: number; readonly end: number } | null
  onPreedit?(text: string, selectionStart: number, selectionEnd: number): void
  onPreeditFormat?(formats: readonly TextFormatLike[]): void
  onCommit(event: ImeCommitEvent): void
  onEditContextCompositionEnd?(): void
  onCancel?(): void
  onDeferredReflow?(): void
  getSelectionBounds?(): BoundsRectLike | null
  getControlBounds?(): BoundsRectLike | null
  getCharacterBounds?(rangeStart: number, rangeEnd: number): readonly BoundsRectLike[] | null
  onBeforeInput?(inputType: string, data: string | null): boolean | void
  onStructuralKey?(key: string): boolean | void
}

export interface ImeBridgeOptions {
  readonly mode?: ImeMode
  readonly rootEl?: DomElementLike
  readonly readOnly?: boolean
}

function detectImeMode(rootEl?: DomElementLike): ImeMode {
  if (rootEl && 'editContext' in rootEl) {
    return 'edit-context'
  }
  return 'plaintext-only'
}

/**
 * Dual-path IME input bridge:
 * - Primary path: Chromium `EditContext` (`textupdate`, `textformatupdate`, `characterboundsupdate`)
 * - Fallback path: `contenteditable="plaintext-only"` with two-phase composition freeze lock
 *
 * During composition (`compositionstart` -> `compositionend` / cancel), block-level structural
 * reflow is frozen to prevent swallowing characters, ghost text, or caret drift.
 */
export class ImeBridge {
  private readonly _callbacks: ImeBridgeCallbacks
  private readonly _mode: ImeMode
  private readonly _rootEl?: DomElementLike
  private _composing = false
  private _reflowFrozen = false
  private _pendingReflow = false
  private _readOnly = false
  private _anchorUtf16 = 0
  private _deleteLength = 0
  private _baseGlobalUtf16 = 0
  private _preeditText = ''

  private _editContext: EditContextLike | null = null
  private _editContextListeners: Array<[string, (ev: unknown) => void]> = []
  private _handlingEditContextTextUpdate = false

  private _domTarget: DomEventTargetLike | null = null
  private _domListeners: Array<[string, (ev: unknown) => void]> = []

  constructor(callbacks: ImeBridgeCallbacks, options?: ImeBridgeOptions) {
    this._callbacks = callbacks
    this._rootEl = options?.rootEl
    this._readOnly = Boolean(options?.readOnly)
    this._mode = options?.mode ?? detectImeMode(this._rootEl)
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'false')
    }
  }

  get isReadOnly(): boolean {
    return this._readOnly
  }

  setReadOnly(readOnly: boolean): void {
    const next = Boolean(readOnly)
    this._readOnly = next
    if (next && (this._composing || this._preeditText.length > 0)) {
      this.handleCompositionCancel()
    }
    if (this._rootEl && this._mode === 'plaintext-only') {
      this._rootEl.setAttribute('contenteditable', next ? 'false' : 'plaintext-only')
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

  get editContext(): EditContextLike | null {
    return this._editContext
  }

  get baseGlobalUtf16(): number {
    return this._baseGlobalUtf16
  }

  get isHandlingEditContextUpdate(): boolean {
    return this._handlingEditContextTextUpdate
  }

  setBaseGlobalUtf16(baseGlobalUtf16: number): void {
    this._baseGlobalUtf16 = Math.max(0, baseGlobalUtf16)
  }

  private resolveSelectionSpan(): { anchor: number; deleteLength: number } {
    const sel = this._callbacks.getSelectionRangeUtf16?.()
    if (sel) {
      return {
        anchor: Math.min(sel.start, sel.end),
        deleteLength: Math.abs(sel.end - sel.start)
      }
    }
    return {
      anchor: this._callbacks.getCaretUtf16(),
      deleteLength: 0
    }
  }

  handleCompositionStart(anchorUtf16?: number): void {
    if (this._readOnly) return
    this._composing = true
    this._reflowFrozen = true
    this._pendingReflow = false
    if (anchorUtf16 !== undefined) {
      this._anchorUtf16 = anchorUtf16
      this._deleteLength = 0
    } else {
      const span = this.resolveSelectionSpan()
      this._anchorUtf16 = span.anchor
      this._deleteLength = span.deleteLength
    }
    this._preeditText = ''
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'true')
    }
  }

  handleCompositionUpdate(preedit: string, selStart = preedit.length, selEnd = preedit.length): void {
    if (this._readOnly) return
    if (!this._composing) {
      this.handleCompositionStart()
    }
    this._preeditText = preedit
    this._callbacks.onPreedit?.(preedit, selStart, selEnd)
  }

  handleCompositionCancel(): void {
    if (!this._composing && this._preeditText.length === 0) return
    this._preeditText = ''
    this._composing = false
    this._reflowFrozen = false
    this._deleteLength = 0
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'false')
    }
    this._callbacks.onPreedit?.('', 0, 0)
    this._callbacks.onCancel?.()
    if (this._pendingReflow) {
      this._pendingReflow = false
      this._callbacks.onDeferredReflow?.()
    }
  }

  handleCompositionEnd(finalText: string): ImeCommitEvent {
    const span = this._composing
      ? { anchor: this._anchorUtf16, deleteLength: this._deleteLength }
      : this.resolveSelectionSpan()
    const anchor = span.anchor
    const deleteLength = span.deleteLength
    if (this._readOnly) {
      if (this._composing || this._preeditText.length > 0) {
        this.handleCompositionCancel()
      }
      return {
        anchorUtf16: anchor,
        deleteLength: 0,
        text: '',
        nextCaretUtf16: anchor,
        isCompositionCommit: true
      }
    }
    const nextCaret = anchor + finalText.length
    const event: ImeCommitEvent = {
      anchorUtf16: anchor,
      deleteLength,
      text: finalText,
      nextCaretUtf16: nextCaret,
      isCompositionCommit: true
    }

    const hadPreedit = this._preeditText.length > 0
    this._preeditText = ''
    this._composing = false
    this._reflowFrozen = false
    this._deleteLength = 0
    if (this._rootEl) {
      this._rootEl.setAttribute('data-composing', 'false')
    }

    if (finalText.length > 0) {
      if (hadPreedit) {
        this._callbacks.onPreedit?.('', 0, 0)
      }
      this._callbacks.onCommit(event)
    } else {
      this._callbacks.onPreedit?.('', 0, 0)
      this._callbacks.onCancel?.()
    }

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
    if (this._readOnly) return null
    const start = Math.max(0, updateRangeStart)
    const end = Math.max(start, updateRangeEnd)
    const deleteLength = end - start
    if (deleteLength === 0 && text.length === 0) {
      return null
    }
    const base = this._baseGlobalUtf16
    const nextCaret = selectionEnd ?? start + text.length
    const event: ImeCommitEvent = {
      anchorUtf16: base + start,
      deleteLength,
      text,
      nextCaretUtf16: base + nextCaret
    }
    const prevHandling = this._handlingEditContextTextUpdate
    this._handlingEditContextTextUpdate = true
    try {
      this._callbacks.onCommit(event)
    } finally {
      this._handlingEditContextTextUpdate = prevHandling
    }
    return event
  }

  /**
   * Attaches a Chromium `EditContext` instance (active-block text window only; never 1M full doc).
   */
  attachEditContext(
    editContext: EditContextLike,
    initialWindow?: {
      text: string
      selectionStart: number
      selectionEnd: number
      baseGlobalUtf16?: number
    }
  ): void {
    this.detachEditContext()
    this._editContext = editContext
    if (initialWindow) {
      this.syncEditContextWindow(
        initialWindow.text,
        initialWindow.selectionStart,
        initialWindow.selectionEnd,
        initialWindow.baseGlobalUtf16
      )
    }

    const bind = (type: string, handler: (ev: unknown) => void): void => {
      editContext.addEventListener(type, handler)
      this._editContextListeners.push([type, handler])
    }

    bind('compositionstart', () => {
      if (this._readOnly || this._composing) return
      this.handleCompositionStart()
    })

    bind('compositionend', () => {
      if (this._readOnly) return
      this._preeditText = ''
      this._composing = false
      this._reflowFrozen = false
      if (this._rootEl) {
        this._rootEl.setAttribute('data-composing', 'false')
      }
      this._callbacks.onPreedit?.('', 0, 0)
      this._callbacks.onEditContextCompositionEnd?.()
      if (this._pendingReflow) {
        this._pendingReflow = false
        this._callbacks.onDeferredReflow?.()
      }
    })

    bind('textupdate', (raw) => {
      const ev = raw as TextUpdateEventLike
      this.handleEditContextTextUpdate(
        ev.updateRangeStart ?? 0,
        ev.updateRangeEnd ?? 0,
        ev.text ?? '',
        ev.selectionEnd
      )
    })

    bind('textformatupdate', (raw) => {
      const ev = raw as TextFormatUpdateEventLike
      if (ev && typeof ev.getTextFormats === 'function') {
        this._callbacks.onPreeditFormat?.(ev.getTextFormats())
      }
    })

    bind('characterboundsupdate', (raw) => {
      const ev = raw as CharacterBoundsUpdateEventLike | null
      this.updateEditContextBounds()
      if (
        ev &&
        typeof ev.rangeStart === 'number' &&
        typeof ev.rangeEnd === 'number' &&
        ev.rangeEnd > ev.rangeStart
      ) {
        this.updateEditContextCharacterBounds(ev.rangeStart, ev.rangeEnd)
      }
    })
  }

  /**
   * Synchronizes only the active block text window into `EditContext`.
   * Tracks `baseGlobalUtf16` so block-local EditContext offsets translate cleanly to global UTF-16.
   * Never mutates `EditContext` while Chromium IME composition is active.
   */
  syncEditContextWindow(
    text: string,
    selectionStart: number,
    selectionEnd: number,
    baseGlobalUtf16?: number
  ): void {
    const ec = this._editContext
    if (!ec || this._composing) return
    if (baseGlobalUtf16 !== undefined) {
      this._baseGlobalUtf16 = Math.max(0, baseGlobalUtf16)
    }
    const clampedStart = Math.max(0, Math.min(selectionStart, text.length))
    const clampedEnd = Math.max(clampedStart, Math.min(selectionEnd, text.length))
    const textChanged = ec.text !== text
    if (textChanged) {
      const prev = ec.text
      let prefix = 0
      const minLen = Math.min(prev.length, text.length)
      while (prefix < minLen && prev.charCodeAt(prefix) === text.charCodeAt(prefix)) {
        prefix++
      }
      let prevEnd = prev.length
      let nextEnd = text.length
      while (
        prevEnd > prefix &&
        nextEnd > prefix &&
        prev.charCodeAt(prevEnd - 1) === text.charCodeAt(nextEnd - 1)
      ) {
        prevEnd--
        nextEnd--
      }
      ec.updateText(prefix, prevEnd, text.slice(prefix, nextEnd))
    }
    if (textChanged || ec.selectionStart !== clampedStart || ec.selectionEnd !== clampedEnd) {
      ec.updateSelection(clampedStart, clampedEnd)
    }
  }

  updateEditContextBounds(
    selectionBounds?: BoundsRectLike | null,
    controlBounds?: BoundsRectLike | null
  ): void {
    const ec = this._editContext
    if (!ec) return
    const sel = selectionBounds ?? this._callbacks.getSelectionBounds?.() ?? null
    if (sel && typeof ec.updateSelectionBounds === 'function') {
      ec.updateSelectionBounds(sel)
    }
    const ctrl = controlBounds ?? this._callbacks.getControlBounds?.() ?? null
    if (ctrl && typeof ec.updateControlBounds === 'function') {
      ec.updateControlBounds(ctrl)
    }
  }

  updateEditContextCharacterBounds(rangeStart: number, rangeEnd: number): void {
    const ec = this._editContext
    if (!ec || typeof ec.updateCharacterBounds !== 'function') return
    const start = Math.max(0, Math.floor(rangeStart))
    const end = Math.max(start, Math.floor(rangeEnd))
    if (end <= start) return
    const rects = this._callbacks.getCharacterBounds?.(start, end)
    if (rects && rects.length > 0) {
      ec.updateCharacterBounds(start, rects)
    }
  }

  detachEditContext(): void {
    const ec = this._editContext
    if (ec) {
      for (let i = 0; i < this._editContextListeners.length; i++) {
        const [type, handler] = this._editContextListeners[i]
        ec.removeEventListener(type, handler)
      }
    }
    this._editContextListeners = []
    this._editContext = null
    this._baseGlobalUtf16 = 0
  }

  /**
   * Attaches `plaintext-only` DOM composition and input listeners to `target`.
   * Suppresses duplicate `beforeinput`/`input` composition events during active IME.
   */
  attachDomEvents(target: DomEventTargetLike): void {
    this.detachDomEvents()
    this._domTarget = target
    if (this._rootEl && this._mode === 'plaintext-only') {
      this._rootEl.setAttribute('contenteditable', this._readOnly ? 'false' : 'plaintext-only')
    }

    const bind = (type: string, handler: (ev: unknown) => void): void => {
      target.addEventListener(type, handler)
      this._domListeners.push([type, handler])
    }

    bind('compositionstart', (raw) => {
      if (this._readOnly) {
        ;(raw as ImeDomInputEventLike)?.preventDefault?.()
        return
      }
      this.handleCompositionStart()
    })

    bind('compositionupdate', (raw) => {
      if (this._readOnly) {
        ;(raw as ImeDomInputEventLike)?.preventDefault?.()
        return
      }
      const ev = raw as ImeDomInputEventLike
      const data = ev?.data ?? ''
      this.handleCompositionUpdate(data, 0, data.length)
    })

    bind('compositionend', (raw) => {
      if (this._readOnly) {
        ;(raw as ImeDomInputEventLike)?.preventDefault?.()
        return
      }
      const ev = raw as ImeDomInputEventLike
      this.handleCompositionEnd(ev?.data ?? '')
    })

    bind('beforeinput', (raw) => {
      const ev = raw as ImeDomInputEventLike
      if (this._readOnly) {
        ev?.preventDefault?.()
        return
      }
      const inputType = ev?.inputType ?? ''
      // Strictly suppress composition sub-events so browsers cannot double-commit or leave ghost text
      if (
        this._composing ||
        inputType === 'insertCompositionText' ||
        inputType === 'deleteCompositionText'
      ) {
        return
      }
      const handled = this._callbacks.onBeforeInput?.(inputType, ev?.data ?? null)
      if (handled && typeof ev?.preventDefault === 'function') {
        ev.preventDefault()
      }
    })

    bind('input', (raw) => {
      if (this._readOnly) return
      const ev = raw as ImeDomInputEventLike
      const inputType = ev?.inputType ?? ''
      if (
        this._composing ||
        inputType === 'insertCompositionText' ||
        inputType === 'deleteCompositionText' ||
        inputType === 'insertFromComposition'
      ) {
        // Composition updates/commits are handled via composition* events; ignore duplicate input events
      }
    })

    bind('keydown', (raw) => {
      const ev = raw as ImeDomInputEventLike
      if (this._composing && ev?.key === 'Escape') {
        ev.preventDefault?.()
        this.handleCompositionCancel()
        return
      }
      if (!this._composing && ev?.key) {
        const handled = this._callbacks.onStructuralKey?.(ev.key)
        if (handled) ev.preventDefault?.()
      }
    })
  }

  detachDomEvents(): void {
    const target = this._domTarget
    if (target) {
      for (let i = 0; i < this._domListeners.length; i++) {
        const [type, handler] = this._domListeners[i]
        target.removeEventListener(type, handler)
      }
    }
    this._domListeners = []
    this._domTarget = null
  }

  /**
   * Returns `true` if structural reflow may run immediately; `false` if frozen
   * during active IME composition (queued to fire once on `compositionend` / cancel).
   */
  requestStructuralReflow(): boolean {
    if (this._reflowFrozen) {
      this._pendingReflow = true
      return false
    }
    this._callbacks.onDeferredReflow?.()
    return true
  }

  destroy(): void {
    this.detachEditContext()
    this.detachDomEvents()
  }
}
