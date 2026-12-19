import {
  type FlatTokenBuffer,
  TOKEN_STRIDE,
  TokenFlag,
  unpackTokenFlags
} from '../core/parser/flatTokens'

export interface DomPosition {
  readonly nodeIndex: number
  readonly domOffset: number
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/**
 * Segmented monotonic OffsetMap providing a bijection between block-relative
 * logical UTF-16 offsets (including hidden Markdown syntax marks) and rendered
 * DOM `(nodeIndex, domOffset)` coordinates.
 *
 * Backed by compact parallel TypedArrays (zero per-character object allocation).
 */
export class OffsetMap {
  private readonly _logStarts: Uint32Array
  private readonly _logEnds: Uint32Array
  private readonly _domLens: Uint32Array
  private readonly _hidden: Uint8Array
  private readonly _count: number
  private readonly _totalLogical: number
  private readonly _text: string | undefined

  private constructor(
    logStarts: Uint32Array,
    logEnds: Uint32Array,
    domLens: Uint32Array,
    hidden: Uint8Array,
    count: number,
    totalLogical: number,
    text?: string
  ) {
    this._logStarts = logStarts
    this._logEnds = logEnds
    this._domLens = domLens
    this._hidden = hidden
    this._count = count
    this._totalLogical = totalLogical
    this._text = text
  }

  static fromTokens(tokens: FlatTokenBuffer, text?: string): OffsetMap {
    const count = tokens.count
    const logStarts = new Uint32Array(count)
    const logEnds = new Uint32Array(count)
    const domLens = new Uint32Array(count)
    const hidden = new Uint8Array(count)
    let totalLogical = 0

    for (let i = 0; i < count; i++) {
      const off = i * TOKEN_STRIDE
      const flags = unpackTokenFlags(tokens.data[off])
      const s = tokens.data[off + 1]
      const e = tokens.data[off + 2]
      const isHidden = (flags & TokenFlag.HiddenSyntax) !== 0
      logStarts[i] = s
      logEnds[i] = e
      hidden[i] = isHidden ? 1 : 0
      domLens[i] = isHidden ? 0 : e - s
      if (e > totalLogical) totalLogical = e
    }

    return new OffsetMap(logStarts, logEnds, domLens, hidden, count, totalLogical, text)
  }

  get segmentCount(): number {
    return this._count
  }

  get totalLogicalLength(): number {
    return this._totalLogical
  }

  private clampSurrogate(offset: number, affinity: 'leading' | 'trailing'): number {
    if (!this._text || offset <= 0 || offset >= this._text.length) return offset
    if (isLowSurrogate(this._text.charCodeAt(offset))) {
      return affinity === 'leading' ? offset - 1 : offset + 1
    }
    return offset
  }

  private findPrevVisible(fromIdx: number): number {
    for (let i = fromIdx; i >= 0; i--) {
      if (this._hidden[i] === 0) return i
    }
    return -1
  }

  private findNextVisible(fromIdx: number): number {
    for (let i = fromIdx; i < this._count; i++) {
      if (this._hidden[i] === 0) return i
    }
    return -1
  }

  logicalToDom(logicalOffset: number, affinity: 'leading' | 'trailing' = 'trailing'): DomPosition {
    if (this._count === 0) return { nodeIndex: 0, domOffset: 0 }
    const clamped = this.clampSurrogate(
      logicalOffset < 0 ? 0 : logicalOffset > this._totalLogical ? this._totalLogical : logicalOffset,
      affinity
    )

    // Binary search for segment containing `clamped`
    let lo = 0
    let hi = this._count - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this._logEnds[mid] < clamped) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }

    // Handle exact segment boundary between segment `lo` and `lo + 1`
    if (clamped === this._logEnds[lo] && lo + 1 < this._count) {
      if (affinity === 'trailing' && this._hidden[lo + 1] === 0) {
        return { nodeIndex: lo + 1, domOffset: 0 }
      }
      if (this._hidden[lo] === 0 && affinity === 'leading') {
        return { nodeIndex: lo, domOffset: this._domLens[lo] }
      }
      if (this._hidden[lo] === 1 && this._hidden[lo + 1] === 0) {
        return { nodeIndex: lo + 1, domOffset: 0 }
      }
    }

    if (this._hidden[lo] === 0) {
      return { nodeIndex: lo, domOffset: Math.min(this._domLens[lo], Math.max(0, clamped - this._logStarts[lo])) }
    }

    // Inside or on edge of a hidden syntax segment: snap to adjacent visible segment by affinity
    if (affinity === 'leading') {
      const prev = this.findPrevVisible(lo - 1)
      if (prev >= 0) return { nodeIndex: prev, domOffset: this._domLens[prev] }
      const next = this.findNextVisible(lo + 1)
      if (next >= 0) return { nodeIndex: next, domOffset: 0 }
    } else {
      const next = this.findNextVisible(lo + 1)
      if (next >= 0) return { nodeIndex: next, domOffset: 0 }
      const prev = this.findPrevVisible(lo - 1)
      if (prev >= 0) return { nodeIndex: prev, domOffset: this._domLens[prev] }
    }

    return { nodeIndex: 0, domOffset: 0 }
  }

  domToLogical(nodeIndex: number, domOffset: number): number {
    if (this._count === 0) return 0
    const idx = nodeIndex < 0 ? 0 : nodeIndex >= this._count ? this._count - 1 : nodeIndex
    if (this._hidden[idx] === 1) {
      return this._logStarts[idx]
    }
    const maxLen = this._domLens[idx]
    const clampedDom = domOffset < 0 ? 0 : domOffset > maxLen ? maxLen : domOffset
    const logical = this._logStarts[idx] + clampedDom
    return this.clampSurrogate(logical, 'trailing')
  }
}
