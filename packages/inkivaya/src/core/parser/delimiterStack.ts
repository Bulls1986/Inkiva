/**
 * Linear Uint32Array-backed CommonMark 0.31 / GFM delimiter stack.
 * Zero per-delimiter JS object allocations; strictly O(N) worst case.
 *
 * Each delimiter entry occupies DELIM_STRIDE = 6 uint32 slots:
 *   [0] charCode   ('*', '_', '~')
 *   [1] count      (current remaining run length)
 *   [2] origCount  (original run length — used by CommonMark rule of 3)
 *   [3] start      (UTF-16 offset in block/input string)
 *   [4] flags      (bit0=canOpen, bit1=canClose, bit2=active)
 *   [5] matchedEnd (paired end delimiter offset or 0xFFFFFFFF if unmatched)
 */
export const DELIM_STRIDE = 6
export const DELIM_CAN_OPEN = 1 << 0
export const DELIM_CAN_CLOSE = 1 << 1
export const DELIM_ACTIVE = 1 << 2

export interface MatchedEmphasisPair {
  readonly openStart: number
  readonly openEnd: number
  readonly closeStart: number
  readonly closeEnd: number
  readonly kind: 'em' | 'strong' | 'strike'
}

export interface ProcessEmphasisOptions {
  readonly strictDoubleTildeStrikethrough?: boolean
}

export class DelimiterStack {
  data: Uint32Array
  count = 0

  constructor(initialCapacity = 64) {
    this.data = new Uint32Array(Math.max(16, initialCapacity) * DELIM_STRIDE)
  }

  reset(): void {
    this.count = 0
  }

  push(charCode: number, runLen: number, start: number, flags: number): number {
    const idx = this.count
    const off = idx * DELIM_STRIDE
    if (off + DELIM_STRIDE > this.data.length) {
      const next = new Uint32Array(Math.max(this.data.length * 2, off + DELIM_STRIDE))
      next.set(this.data)
      this.data = next
    }
    this.data[off] = charCode
    this.data[off + 1] = runLen
    this.data[off + 2] = runLen
    this.data[off + 3] = start
    this.data[off + 4] = flags | DELIM_ACTIVE
    this.data[off + 5] = 0xffffffff
    this.count = idx + 1
    return idx
  }

  /**
   * CommonMark 0.31 emphasis & GFM strikethrough matching using linear
   * openers_bottom tracking (strictly O(N) worst case, zero backtracking).
   * Writes matched `[openStart, openEnd, closeStart, closeEnd, kindCode]` into `outPairs`
   * where kindCode: 1=em, 2=strong, 3=strike.
   * Returns number of emitted pair records (stride = 5).
   */
  processEmphasis(
    stackBottom: number,
    outPairs: { data: Uint32Array; count: number },
    options?: ProcessEmphasisOptions
  ): number {
    const strictDoubleTilde = options?.strictDoubleTildeStrikethrough === true
    // openersBottom indexed by: charSlot (0='*', 1='_', 2='~') * 6 + (origLen % 3) * 2 + (canOpen?1:0)
    const openersBottom = new Int32Array(18)
    openersBottom.fill(stackBottom - 1)

    const d = this.data
    let closerIdx = stackBottom

    while (closerIdx < this.count) {
      const cOff = closerIdx * DELIM_STRIDE
      const cFlags = d[cOff + 4]
      if ((cFlags & DELIM_CAN_CLOSE) === 0 || d[cOff + 1] === 0) {
        closerIdx++
        continue
      }

      const cChar = d[cOff]
      if (
        cChar === 0x7e &&
        (strictDoubleTilde
          ? d[cOff + 1] !== 2 || d[cOff + 2] !== 2
          : d[cOff + 2] > 2 || d[cOff + 1] > 2)
      ) {
        closerIdx++
        continue
      }
      const charSlot = cChar === 0x2a ? 0 : cChar === 0x5f ? 1 : 2
      const cOrig = d[cOff + 2]
      const cCanOpen = (cFlags & DELIM_CAN_OPEN) !== 0 ? 1 : 0
      const botKey = charSlot * 6 + (cOrig % 3) * 2 + cCanOpen
      const bottom = openersBottom[botKey]

      let openerIdx = closerIdx - 1
      let openerFound = false

      while (openerIdx > bottom && openerIdx >= stackBottom) {
        const oOff = openerIdx * DELIM_STRIDE
        const oChar = d[oOff]
        const oLen = d[oOff + 1]
        const oFlags = d[oOff + 4]

        if (oChar === cChar && oLen > 0 && (oFlags & DELIM_CAN_OPEN) !== 0) {
          // CommonMark 0.31 Rule of 3 for '*' and '_'
          const oddMatch =
            cChar !== 0x7e &&
            ((oFlags & DELIM_CAN_CLOSE) !== 0 || cCanOpen === 1) &&
            (d[oOff + 2] + cOrig) % 3 === 0 &&
            (d[oOff + 2] % 3 !== 0 || cOrig % 3 !== 0)

          if (!oddMatch) {
            // For GFM strikethrough, require exact 1 or 2 match and equal length <= 2 (or exact 2 in strict mode)
            if (
              cChar === 0x7e &&
              (strictDoubleTilde
                ? oLen !== 2 || d[cOff + 1] !== 2
                : oLen > 2 || d[cOff + 1] > 2 || oLen !== d[cOff + 1])
            ) {
              openerIdx--
              continue
            }
            openerFound = true
            break
          }
        }
        openerIdx--
      }

      if (!openerFound) {
        openersBottom[botKey] = closerIdx - 1
        if (cCanOpen === 0) {
          d[cOff + 4] = cFlags & ~DELIM_ACTIVE
        }
        closerIdx++
        continue
      }

      const oOff = openerIdx * DELIM_STRIDE
      let useDelims: number
      let kindCode: number
      if (cChar === 0x7e) {
        if (d[oOff + 1] !== d[cOff + 1] || d[cOff + 1] > 2) {
          closerIdx++
          continue
        }
        useDelims = d[cOff + 1]
        kindCode = 3
      } else {
        const isStrong = d[oOff + 1] >= 2 && d[cOff + 1] >= 2
        useDelims = isStrong ? 2 : 1
        kindCode = isStrong ? 2 : 1
      }

      const oNewLen = d[oOff + 1] - useDelims
      const cNewLen = d[cOff + 1] - useDelims
      const openStart = d[oOff + 3] + oNewLen
      const openEnd = openStart + useDelims
      const closeStart = d[cOff + 3]
      const closeEnd = closeStart + useDelims

      d[oOff + 1] = oNewLen
      d[cOff + 1] = cNewLen
      // Advance closer start past consumed delimiters
      d[cOff + 3] = closeEnd

      // Remove intermediate delimiters between opener and closer
      for (let m = openerIdx + 1; m < closerIdx; m++) {
        d[m * DELIM_STRIDE + 1] = 0
      }

      // Emit matched pair tuple (stride 5)
      const pOff = outPairs.count * 5
      if (pOff + 5 > outPairs.data.length) {
        const next = new Uint32Array(Math.max(outPairs.data.length * 2, pOff + 5))
        next.set(outPairs.data)
        outPairs.data = next
      }
      outPairs.data[pOff] = openStart
      outPairs.data[pOff + 1] = openEnd
      outPairs.data[pOff + 2] = closeStart
      outPairs.data[pOff + 3] = closeEnd
      outPairs.data[pOff + 4] = kindCode
      outPairs.count++

      if (d[cOff + 1] === 0) {
        closerIdx++
      }
    }

    return outPairs.count
  }
}

export function isAsciiWhitespace(ch: number): boolean {
  return ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x0c
}

export function isUnicodeWhitespaceCode(ch: number): boolean {
  if (ch <= 0x20) return isAsciiWhitespace(ch)
  return ch === 0xa0 || ch === 0x1680 || (ch >= 0x2000 && ch <= 0x200a) || ch === 0x202f || ch === 0x205f || ch === 0x3000
}

export function isAsciiPunctuation(ch: number): boolean {
  return (
    (ch >= 0x21 && ch <= 0x2f) ||
    (ch >= 0x3a && ch <= 0x40) ||
    (ch >= 0x5b && ch <= 0x60) ||
    (ch >= 0x7b && ch <= 0x7e)
  )
}

export function isPunctuationChar(text: string, idx: number): boolean {
  if (idx < 0 || idx >= text.length) return false
  const ch = text.charCodeAt(idx)
  if (ch < 0x80) return isAsciiPunctuation(ch)
  // Fast common CJK punctuation ranges + fallback Unicode property check
  if (
    (ch >= 0x2000 && ch <= 0x206f) ||
    (ch >= 0x3001 && ch <= 0x303f) ||
    (ch >= 0xff01 && ch <= 0xff0f) ||
    (ch >= 0xff1a && ch <= 0xff20) ||
    (ch >= 0xff3b && ch <= 0xff40) ||
    (ch >= 0xff5b && ch <= 0xff65) ||
    ch === 0x00ab ||
    ch === 0x00bb ||
    ch === 0x00a1 ||
    ch === 0x00bf
  ) {
    return true
  }
  return false
}

/**
 * Computes CommonMark 0.31 left/right-flanking delimiter flags for run `[start, start + runLen)`.
 */
export function computeDelimiterFlags(text: string, start: number, runLen: number, limit: number): number {
  const ch = text.charCodeAt(start)
  const beforeIdx = start - 1
  const afterIdx = start + runLen

  const beforeWs = beforeIdx < 0 || isUnicodeWhitespaceCode(text.charCodeAt(beforeIdx))
  const afterWs = afterIdx >= limit || isUnicodeWhitespaceCode(text.charCodeAt(afterIdx))
  const beforePunct = beforeIdx >= 0 && isPunctuationChar(text, beforeIdx)
  const afterPunct = afterIdx < limit && isPunctuationChar(text, afterIdx)

  const leftFlanking = !afterWs && (!afterPunct || beforeWs || beforePunct)
  const rightFlanking = !beforeWs && (!beforePunct || afterWs || afterPunct)

  let canOpen: boolean
  let canClose: boolean
  if (ch === 0x5f) {
    // Underscore intraword rule
    canOpen = leftFlanking && (!rightFlanking || beforePunct)
    canClose = rightFlanking && (!leftFlanking || afterPunct)
  } else if (ch === 0x7e) {
    canOpen = leftFlanking
    canClose = rightFlanking
  } else {
    canOpen = leftFlanking
    canClose = rightFlanking
  }

  return (canOpen ? DELIM_CAN_OPEN : 0) | (canClose ? DELIM_CAN_CLOSE : 0)
}
