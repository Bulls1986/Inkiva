import { FenwickTree, type FenwickHeightSnapshot } from '../layout/fenwick'

export const enum BlockKind {
  Blank = 0,
  Paragraph = 1,
  Heading = 2,
  Code = 3,
  BlockQuote = 4,
  ListItem = 5,
  ThematicBreak = 6,
  Table = 7,
  MathBlock = 8,
  Frontmatter = 9,
  Callout = 10,
  FootnoteDef = 11,
  HtmlBlock = 12
}

export const enum BlockFlag {
  None = 0,
  SetextHeading = 1 << 0,
  OrderedList = 1 << 1,
  TaskList = 1 << 2,
  TaskChecked = 1 << 3,
  IndentedCode = 1 << 4,
  ClosedFence = 1 << 5,
  HasInlineMath = 1 << 6,
  DirtyTokens = 1 << 7
}

export const enum CalloutType {
  None = 0,
  Note = 1,
  Tip = 2,
  Important = 3,
  Warning = 4,
  Caution = 5
}

export interface BlockEntry {
  readonly id: number
  readonly index: number
  readonly kind: BlockKind
  readonly level: number
  readonly flags: BlockFlag
  readonly rawFlags: number
  readonly quoteDepth: number
  readonly calloutType: CalloutType
  readonly indent: number
  readonly version: number
  readonly byteStart: number
  readonly byteEnd: number
  readonly utf16Start: number
  readonly utf16End: number
  readonly height: number
}

export interface RawBlockRecord {
  readonly kind: BlockKind
  readonly level: number
  readonly rawFlags: number
  readonly byteStart: number
  readonly byteEnd: number
  readonly utf16Start: number
  readonly utf16End: number
  readonly height: number
}

export interface BlockIndexSnapshot {
  readonly docVersion: number
  readonly count: number
  readonly scannedBytes: number
  readonly complete: boolean
  readonly heights: FenwickHeightSnapshot
  readonly estimatedBytes: number
}

const INITIAL_CAPACITY = 64
const FLAG_LOW_MASK = 0x00ff
const SUBTYPE_SHIFT = 8
const SUBTYPE_MASK = 0x0f
const INDENT_SHIFT = 12
const INDENT_MASK = 0x0f

export function packBlockFlags(
  flags: BlockFlag,
  subtype = 0,
  indent = 0
): number {
  const s = Math.min(SUBTYPE_MASK, Math.max(0, subtype))
  const ind = Math.min(INDENT_MASK, Math.max(0, indent))
  return (flags & FLAG_LOW_MASK) | (s << SUBTYPE_SHIFT) | (ind << INDENT_SHIFT)
}

export function unpackBlockFlags(rawFlags: number): BlockFlag {
  return (rawFlags & FLAG_LOW_MASK) as BlockFlag
}

export function unpackBlockSubtype(rawFlags: number): number {
  return (rawFlags >>> SUBTYPE_SHIFT) & SUBTYPE_MASK
}

export function unpackBlockIndent(rawFlags: number): number {
  return (rawFlags >>> INDENT_SHIFT) & INDENT_MASK
}

export class BlockIndexTree {
  private _ids: Uint32Array
  private _byteStarts: Uint32Array
  private _byteEnds: Uint32Array
  private _utf16Starts: Uint32Array
  private _utf16Ends: Uint32Array
  private _kinds: Uint8Array
  private _levels: Uint8Array
  private _flags: Uint16Array
  private _versions: Uint32Array
  private _fenwick: FenwickTree
  private _count = 0
  private _nextId = 1
  private _scannedBytes = 0

  // O(1) lazy gap watermark for sequential edits inside a single block
  private _gapFrom = 0
  private _gapByteDelta = 0
  private _gapUtf16Delta = 0

  constructor(initialCapacity = INITIAL_CAPACITY) {
    const cap = Math.max(16, initialCapacity)
    this._ids = new Uint32Array(cap)
    this._byteStarts = new Uint32Array(cap)
    this._byteEnds = new Uint32Array(cap)
    this._utf16Starts = new Uint32Array(cap)
    this._utf16Ends = new Uint32Array(cap)
    this._kinds = new Uint8Array(cap)
    this._levels = new Uint8Array(cap)
    this._flags = new Uint16Array(cap)
    this._versions = new Uint32Array(cap)
    this._fenwick = new FenwickTree(cap)
  }

  get count(): number {
    return this._count
  }

  get scannedBytes(): number {
    return this._scannedBytes + this._gapByteDelta
  }

  get totalHeight(): number {
    return this._fenwick.totalHeight
  }

  private ensureCapacity(required: number): void {
    const cap = this._ids.length
    if (required <= cap) return
    const nextCap = Math.max(cap * 2, required)
    const growU32 = (arr: Uint32Array): Uint32Array => {
      const n = new Uint32Array(nextCap)
      n.set(arr.subarray(0, this._count), 0)
      return n
    }
    const growU16 = (arr: Uint16Array): Uint16Array => {
      const n = new Uint16Array(nextCap)
      n.set(arr.subarray(0, this._count), 0)
      return n
    }
    const growU8 = (arr: Uint8Array): Uint8Array => {
      const n = new Uint8Array(nextCap)
      n.set(arr.subarray(0, this._count), 0)
      return n
    }
    this._ids = growU32(this._ids)
    this._byteStarts = growU32(this._byteStarts)
    this._byteEnds = growU32(this._byteEnds)
    this._utf16Starts = growU32(this._utf16Starts)
    this._utf16Ends = growU32(this._utf16Ends)
    this._kinds = growU8(this._kinds)
    this._levels = growU8(this._levels)
    this._flags = growU16(this._flags)
    this._versions = growU32(this._versions)
  }

  flushGap(): void {
    if (this._gapByteDelta === 0 && this._gapUtf16Delta === 0) return
    const bd = this._gapByteDelta
    const ud = this._gapUtf16Delta
    for (let i = this._gapFrom; i < this._count; i++) {
      this._byteStarts[i] += bd
      this._byteEnds[i] += bd
      this._utf16Starts[i] += ud
      this._utf16Ends[i] += ud
    }
    this._scannedBytes += bd
    this._gapByteDelta = 0
    this._gapUtf16Delta = 0
    this._gapFrom = this._count
  }

  private effectiveByteStart(index: number): number {
    return index >= this._gapFrom ? this._byteStarts[index] + this._gapByteDelta : this._byteStarts[index]
  }

  private effectiveByteEnd(index: number): number {
    return index >= this._gapFrom ? this._byteEnds[index] + this._gapByteDelta : this._byteEnds[index]
  }

  private effectiveUtf16Start(index: number): number {
    return index >= this._gapFrom ? this._utf16Starts[index] + this._gapUtf16Delta : this._utf16Starts[index]
  }

  private effectiveUtf16End(index: number): number {
    return index >= this._gapFrom ? this._utf16Ends[index] + this._gapUtf16Delta : this._utf16Ends[index]
  }

  appendBlock(
    kind: BlockKind,
    level: number,
    byteStart: number,
    byteEnd: number,
    utf16Start: number,
    utf16End: number,
    height: number,
    rawFlags = 0
  ): number {
    if (this._gapByteDelta !== 0 || this._gapUtf16Delta !== 0) {
      this.flushGap()
    }
    const idx = this._count
    this.ensureCapacity(idx + 1)
    const id = this._nextId++
    this._ids[idx] = id
    this._kinds[idx] = kind
    this._levels[idx] = level
    this._flags[idx] = rawFlags
    this._versions[idx] = 1
    this._byteStarts[idx] = byteStart
    this._byteEnds[idx] = byteEnd
    this._utf16Starts[idx] = utf16Start
    this._utf16Ends[idx] = utf16End
    this._fenwick.push(height)
    this._count = idx + 1
    this._gapFrom = this._count
    if (byteEnd > this._scannedBytes) this._scannedBytes = byteEnd
    return idx
  }

  updateBlockClassification(
    index: number,
    kind: BlockKind,
    level: number,
    rawFlags: number,
    height?: number
  ): void {
    if (index < 0 || index >= this._count) return
    this._kinds[index] = kind
    this._levels[index] = level
    this._flags[index] = rawFlags
    this._versions[index]++
    if (height !== undefined) {
      this._fenwick.pointSet(index, height)
    }
  }

  updateBlockInPlace(
    index: number,
    kind: BlockKind,
    level: number,
    rawFlags: number,
    byteStart: number,
    byteEnd: number,
    utf16Start: number,
    utf16End: number,
    height: number
  ): void {
    if (index < 0 || index >= this._count) return
    if (this._gapByteDelta !== 0 || this._gapUtf16Delta !== 0) {
      this.flushGap()
    }
    this._kinds[index] = kind
    this._levels[index] = level
    this._flags[index] = rawFlags
    this._byteStarts[index] = byteStart
    this._byteEnds[index] = byteEnd
    this._utf16Starts[index] = utf16Start
    this._utf16Ends[index] = utf16End
    this._versions[index]++
    this._fenwick.pointSet(index, height)
  }

  shiftTailOffsets(fromIndex: number, byteDelta: number, utf16Delta: number): void {
    if (byteDelta === 0 && utf16Delta === 0) return
    if (fromIndex >= this._count) {
      this._scannedBytes += byteDelta
      return
    }
    if (this._gapByteDelta !== 0 || this._gapUtf16Delta !== 0) {
      this.flushGap()
    }
    for (let i = Math.max(0, fromIndex); i < this._count; i++) {
      this._byteStarts[i] += byteDelta
      this._byteEnds[i] += byteDelta
      this._utf16Starts[i] += utf16Delta
      this._utf16Ends[i] += utf16Delta
    }
    this._scannedBytes += byteDelta
  }

  /**
   * Replace `[startIndex, startIndex + deleteCount)` with `replacements`.
   * Shifts trailing block offsets by the provided byteDelta/utf16Delta and rebuilds Fenwick heights cleanly.
   */
  replaceRange(
    startIndex: number,
    deleteCount: number,
    replacements: readonly RawBlockRecord[],
    tailByteDelta: number,
    tailUtf16Delta: number
  ): void {
    const delEnd = Math.min(this._count, startIndex + deleteCount)
    const removed = delEnd - startIndex
    const added = replacements.length
    if (added === 0 && removed === 0 && tailByteDelta === 0 && tailUtf16Delta === 0) {
      return
    }
    const nextCount = this._count - removed + added

    // Fast path: 1-to-1 replacement keeps O(1) lazy gap delta for consecutive edits in the same block
    if (added === 1 && removed === 1) {
      if (this._gapFrom !== delEnd) {
        if (this._gapByteDelta !== 0 || this._gapUtf16Delta !== 0) {
          this.flushGap()
        }
        this._gapFrom = delEnd
      }
      const r = replacements[0]
      this._kinds[startIndex] = r.kind
      this._levels[startIndex] = r.level
      this._flags[startIndex] = r.rawFlags
      this._byteStarts[startIndex] = r.byteStart
      this._byteEnds[startIndex] = r.byteEnd
      this._utf16Starts[startIndex] = r.utf16Start
      this._utf16Ends[startIndex] = r.utf16End
      this._versions[startIndex]++
      this._fenwick.pointSet(startIndex, r.height)
      if (tailByteDelta !== 0 || tailUtf16Delta !== 0) {
        if (delEnd >= this._count) {
          this._scannedBytes += tailByteDelta
        } else {
          this._gapByteDelta += tailByteDelta
          this._gapUtf16Delta += tailUtf16Delta
        }
      }
      return
    }

    this.flushGap()

    // Fast path: N-to-N replacement without shifting array slots
    if (added === removed) {
      for (let i = 0; i < added; i++) {
        const idx = startIndex + i
        const r = replacements[i]
        this._kinds[idx] = r.kind
        this._levels[idx] = r.level
        this._flags[idx] = r.rawFlags
        this._byteStarts[idx] = r.byteStart
        this._byteEnds[idx] = r.byteEnd
        this._utf16Starts[idx] = r.utf16Start
        this._utf16Ends[idx] = r.utf16End
        this._versions[idx]++
        this._fenwick.pointSet(idx, r.height)
      }
      if (tailByteDelta !== 0 || tailUtf16Delta !== 0) {
        this.shiftTailOffsets(delEnd, tailByteDelta, tailUtf16Delta)
      }
      return
    }

    this.ensureCapacity(nextCount)
    const shift = added - removed
    if (delEnd < this._count) {
      this._ids.copyWithin(startIndex + added, delEnd, this._count)
      this._kinds.copyWithin(startIndex + added, delEnd, this._count)
      this._levels.copyWithin(startIndex + added, delEnd, this._count)
      this._flags.copyWithin(startIndex + added, delEnd, this._count)
      this._versions.copyWithin(startIndex + added, delEnd, this._count)
      this._byteStarts.copyWithin(startIndex + added, delEnd, this._count)
      this._byteEnds.copyWithin(startIndex + added, delEnd, this._count)
      this._utf16Starts.copyWithin(startIndex + added, delEnd, this._count)
      this._utf16Ends.copyWithin(startIndex + added, delEnd, this._count)
    }

    for (let i = 0; i < added; i++) {
      const idx = startIndex + i
      const r = replacements[i]
      this._ids[idx] = this._nextId++
      this._kinds[idx] = r.kind
      this._levels[idx] = r.level
      this._flags[idx] = r.rawFlags
      this._versions[idx] = 1
      this._byteStarts[idx] = r.byteStart
      this._byteEnds[idx] = r.byteEnd
      this._utf16Starts[idx] = r.utf16Start
      this._utf16Ends[idx] = r.utf16End
    }

    if (tailByteDelta !== 0 || tailUtf16Delta !== 0) {
      for (let i = startIndex + added; i < nextCount; i++) {
        this._byteStarts[i] += tailByteDelta
        this._byteEnds[i] += tailByteDelta
        this._utf16Starts[i] += tailUtf16Delta
        this._utf16Ends[i] += tailUtf16Delta
      }
    }

    // Rebuild Fenwick heights preserving tail heights
    const oldHeights = this._fenwick.snapshot().heights
    const newFenwick = new FenwickTree(Math.max(16, nextCount))
    for (let i = 0; i < startIndex; i++) {
      newFenwick.push(oldHeights[i] ?? 26)
    }
    for (let i = 0; i < added; i++) {
      newFenwick.push(replacements[i].height)
    }
    for (let i = delEnd; i < this._count; i++) {
      newFenwick.push(oldHeights[i] ?? 26)
    }
    this._fenwick = newFenwick
    this._count = nextCount
    this._gapFrom = nextCount
    this._scannedBytes += tailByteDelta
    void shift
  }

  getBlock(index: number): BlockEntry {
    const kind = this._kinds[index] as BlockKind
    const rawFlags = this._flags[index]
    const subtype = unpackBlockSubtype(rawFlags)
    return {
      id: this._ids[index],
      index,
      kind,
      level: this._levels[index],
      flags: unpackBlockFlags(rawFlags),
      rawFlags,
      quoteDepth: kind === BlockKind.BlockQuote ? subtype : 0,
      calloutType: kind === BlockKind.Callout ? (subtype as CalloutType) : CalloutType.None,
      indent: unpackBlockIndent(rawFlags),
      version: this._versions[index],
      byteStart: this.effectiveByteStart(index),
      byteEnd: this.effectiveByteEnd(index),
      utf16Start: this.effectiveUtf16Start(index),
      utf16End: this.effectiveUtf16End(index),
      height: this._fenwick.getHeight(index)
    }
  }

  getBlockRawFlags(index: number): number {
    return this._flags[index]
  }

  getBlockVersion(index: number): number {
    return this._versions[index]
  }

  setBlockFlags(index: number, rawFlags: number): void {
    if (index < 0 || index >= this._count) return
    if (this._flags[index] !== rawFlags) {
      this._flags[index] = rawFlags
      this._versions[index]++
    }
  }

  bumpBlockVersion(index: number): number {
    if (index < 0 || index >= this._count) return 0
    return ++this._versions[index]
  }

  findBlockAtY(y: number): number {
    return this._fenwick.findOffset(y)
  }

  findBlockAtByte(byteOffset: number): number {
    if (this._count === 0) return 0
    let lo = 0
    let hi = this._count - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.effectiveByteEnd(mid) <= byteOffset) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  findBlockAtUtf16(utf16Offset: number): number {
    if (this._count === 0) return 0
    let lo = 0
    let hi = this._count - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.effectiveUtf16End(mid) <= utf16Offset) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  setBlockHeight(index: number, height: number): void {
    this._fenwick.pointSet(index, height)
  }

  getBlockOffsetY(index: number): number {
    return this._fenwick.prefixSum(index)
  }

  /**
   * O(1) offset shift when repeatedly editing the same block.
   * Only flushes the gap watermark when switching to a different block index.
   */
  applyEditDelta(blockIndex: number, byteDelta: number, utf16Delta: number): void {
    if (blockIndex < 0 || blockIndex >= this._count) return
    if (byteDelta === 0 && utf16Delta === 0) return

    if (this._gapFrom !== blockIndex + 1) {
      if (this._gapByteDelta !== 0 || this._gapUtf16Delta !== 0) {
        this.flushGap()
      }
      this._gapFrom = blockIndex + 1
    }

    this._byteEnds[blockIndex] += byteDelta
    this._utf16Ends[blockIndex] += utf16Delta
    this._versions[blockIndex]++
    this._gapByteDelta += byteDelta
    this._gapUtf16Delta += utf16Delta
  }

  snapshot(docVersion: number, scannedBytes: number, complete: boolean): BlockIndexSnapshot {
    const heights = this._fenwick.snapshot()
    // ids(4) + byteStarts(4) + byteEnds(4) + utf16Starts(4) + utf16Ends(4) + versions(4) + flags(2) + kinds(1) + levels(1) = 28 bytes/block
    const estimatedBytes =
      this._count * 28 + heights.prefixData.byteLength + heights.heights.byteLength
    return {
      docVersion,
      count: this._count,
      scannedBytes,
      complete,
      heights,
      estimatedBytes
    }
  }
}
