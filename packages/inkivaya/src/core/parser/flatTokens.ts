export const TOKEN_STRIDE = 4

export const enum TokenKind {
  Text = 0,
  Em = 1,
  Strong = 2,
  Code = 3,
  Strike = 4,
  Link = 5,
  Image = 6,
  Math = 7,
  SyntaxMark = 8,
  HardBreak = 9,
  Sub = 10,
  Sup = 11,
  Autolink = 12,
  FootnoteRef = 13,
  HighlightToken = 14,
  HtmlInline = 15
}

export const enum TokenFlag {
  None = 0,
  HiddenSyntax = 1 << 0,
  ActiveReveal = 1 << 1,
  Dirty = 1 << 2,
  OpenMark = 1 << 3,
  CloseMark = 1 << 4,
  NestedEm = 1 << 5
}

export const enum CodeHighlightCategory {
  Plain = 0,
  Keyword = 1,
  String = 2,
  Comment = 3,
  Number = 4
}

export interface FlatTokenBuffer {
  data: Uint32Array
  count: number
}

/**
 * Compact block-level auxiliary span table (4 x uint32 per entry):
 * [urlStart, urlEnd, titleStart, titleEnd]
 */
export interface BlockAuxTable {
  spans: Uint32Array
  count: number
}

export const AUX_STRIDE = 4

export function createFlatTokenBuffer(initialTokenCapacity = 64): FlatTokenBuffer {
  return { data: new Uint32Array(initialTokenCapacity * TOKEN_STRIDE), count: 0 }
}

export function createBlockAuxTable(initialCapacity = 8): BlockAuxTable {
  return { spans: new Uint32Array(Math.max(4, initialCapacity) * AUX_STRIDE), count: 0 }
}

export function pushBlockAuxSpan(
  aux: BlockAuxTable,
  urlStart: number,
  urlEnd: number,
  titleStart = 0,
  titleEnd = 0
): number {
  const index = aux.count
  const off = index * AUX_STRIDE
  if (off + AUX_STRIDE > aux.spans.length) {
    const next = new Uint32Array(Math.max(aux.spans.length * 2, off + AUX_STRIDE))
    next.set(aux.spans)
    aux.spans = next
  }
  aux.spans[off] = urlStart
  aux.spans[off + 1] = urlEnd
  aux.spans[off + 2] = titleStart
  aux.spans[off + 3] = titleEnd
  aux.count = index + 1
  return index
}

export function packTokenMeta(kind: TokenKind, flags: TokenFlag, depth = 0): number {
  return (kind & 0xff) | ((flags & 0xff) << 8) | ((depth & 0xffff) << 16)
}

export function unpackTokenKind(meta: number): TokenKind {
  return (meta & 0xff) as TokenKind
}

export function unpackTokenFlags(meta: number): TokenFlag {
  return ((meta >>> 8) & 0xff) as TokenFlag
}

export function unpackTokenDepth(meta: number): number {
  return (meta >>> 16) & 0xffff
}

export function pushFlatToken(
  buf: FlatTokenBuffer,
  kind: TokenKind,
  flags: TokenFlag,
  depth: number,
  utf16Start: number,
  utf16End: number,
  auxIndex = 0
): void {
  const idx = buf.count * TOKEN_STRIDE
  if (idx + TOKEN_STRIDE > buf.data.length) {
    const next = new Uint32Array(Math.max(buf.data.length * 2, idx + TOKEN_STRIDE))
    next.set(buf.data)
    buf.data = next
  }
  buf.data[idx] = packTokenMeta(kind, flags, depth)
  buf.data[idx + 1] = utf16Start
  buf.data[idx + 2] = utf16End
  buf.data[idx + 3] = auxIndex
  buf.count++
}

/**
 * Reusable slab pool of FlatTokenBuffers keyed by blockId.
 * Eliminates per-keystroke Uint32Array allocations on the hot path.
 */
export class FlatTokenSlabPool {
  private readonly _active = new Map<number, FlatTokenBuffer>()
  private readonly _free: FlatTokenBuffer[] = []
  private readonly _initialTokenCapacity: number

  constructor(initialTokenCapacity = 64) {
    this._initialTokenCapacity = Math.max(8, initialTokenCapacity)
  }

  get activeCount(): number {
    return this._active.size
  }

  get freeCount(): number {
    return this._free.length
  }

  acquire(blockId: number): FlatTokenBuffer {
    const existing = this._active.get(blockId)
    if (existing) return existing
    const buf = this._free.pop() ?? createFlatTokenBuffer(this._initialTokenCapacity)
    buf.count = 0
    this._active.set(blockId, buf)
    return buf
  }

  get(blockId: number): FlatTokenBuffer | undefined {
    return this._active.get(blockId)
  }

  release(blockId: number): void {
    const buf = this._active.get(blockId)
    if (!buf) return
    this._active.delete(blockId)
    buf.count = 0
    this._free.push(buf)
  }

  clear(): void {
    for (const buf of this._active.values()) {
      buf.count = 0
      this._free.push(buf)
    }
    this._active.clear()
  }
}

/**
 * Given the logical selection `[selStart, selEnd]` inside a block, flips
 * `TokenFlag.ActiveReveal` in place for any `SyntaxMark` belonging to an inline
 * construct whose outer `[outerStart, outerEnd]` overlaps `[selStart, selEnd]`
 * (inclusive boundary contact).
 *
 * Returns `true` if any flag bit changed (callers skip DOM patching when `false`).
 */
export function updateActiveRevealFlags(
  tokens: FlatTokenBuffer,
  selStart: number,
  selEnd: number
): boolean {
  const count = tokens.count
  const data = tokens.data
  if (count === 0) return false

  const lo = selStart <= selEnd ? selStart : selEnd
  const hi = selStart <= selEnd ? selEnd : selStart

  let changed = false
  // Track open-mark index stack using a small fixed scratch or simple depth pairing
  let i = 0
  while (i < count) {
    const off = i * TOKEN_STRIDE
    const meta = data[off]
    const kind = unpackTokenKind(meta)
    const flags = unpackTokenFlags(meta)

    if (kind === TokenKind.SyntaxMark && (flags & TokenFlag.OpenMark) !== 0) {
      // Find matching CloseMark at same depth (or immediate paired close mark)
      const depth = unpackTokenDepth(meta)
      let closeIdx = -1
      let nest = 0
      for (let j = i + 1; j < count; j++) {
        const jMeta = data[j * TOKEN_STRIDE]
        const jKind = unpackTokenKind(jMeta)
        const jFlags = unpackTokenFlags(jMeta)
        if (jKind === TokenKind.SyntaxMark) {
          if ((jFlags & TokenFlag.OpenMark) !== 0) {
            nest++
          } else if ((jFlags & TokenFlag.CloseMark) !== 0) {
            if (nest === 0) {
              closeIdx = j
              break
            }
            nest--
          }
        }
      }

      if (closeIdx !== -1) {
        const outerStart = data[off + 1]
        const outerEnd = data[closeIdx * TOKEN_STRIDE + 2]
        const active = hi >= outerStart && lo <= outerEnd
        const nextFlags = active ? flags | TokenFlag.ActiveReveal : flags & ~TokenFlag.ActiveReveal
        if (nextFlags !== flags) {
          data[off] = packTokenMeta(kind, nextFlags, depth)
          changed = true
        }
        const cOff = closeIdx * TOKEN_STRIDE
        const cMeta = data[cOff]
        const cFlags = unpackTokenFlags(cMeta)
        const cDepth = unpackTokenDepth(cMeta)
        const cNextFlags = active ? cFlags | TokenFlag.ActiveReveal : cFlags & ~TokenFlag.ActiveReveal
        if (cNextFlags !== cFlags) {
          data[cOff] = packTokenMeta(TokenKind.SyntaxMark, cNextFlags, cDepth)
          changed = true
        }
        i++
        continue
      }
    }

    // Fallback for standalone syntax marks without explicit OpenMark/CloseMark pairing
    if (
      kind === TokenKind.SyntaxMark &&
      (flags & (TokenFlag.OpenMark | TokenFlag.CloseMark)) === 0
    ) {
      const s = data[off + 1]
      const e = data[off + 2]
      const active = hi >= s && lo <= e
      const nextFlags = active ? flags | TokenFlag.ActiveReveal : flags & ~TokenFlag.ActiveReveal
      if (nextFlags !== flags) {
        data[off] = packTokenMeta(kind, nextFlags, unpackTokenDepth(meta))
        changed = true
      }
    }

    i++
  }

  return changed
}
