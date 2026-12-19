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
  MathBlock = 8
}

export interface BlockEntry {
  readonly id: number
  readonly index: number
  readonly kind: BlockKind
  readonly level: number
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

export class BlockIndexTree {
  private _ids: Uint32Array
  private _byteStarts: Uint32Array
  private _byteEnds: Uint32Array
  private _utf16Starts: Uint32Array
  private _utf16Ends: Uint32Array
  private _kinds: Uint8Array
  private _levels: Uint8Array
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
  }

  private flushGap(): void {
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
    height: number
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

  getBlock(index: number): BlockEntry {
    return {
      id: this._ids[index],
      index,
      kind: this._kinds[index] as BlockKind,
      level: this._levels[index],
      byteStart: this.effectiveByteStart(index),
      byteEnd: this.effectiveByteEnd(index),
      utf16Start: this.effectiveUtf16Start(index),
      utf16End: this.effectiveUtf16End(index),
      height: this._fenwick.getHeight(index)
    }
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
    this._gapByteDelta += byteDelta
    this._gapUtf16Delta += utf16Delta
  }

  snapshot(docVersion: number, scannedBytes: number, complete: boolean): BlockIndexSnapshot {
    const heights = this._fenwick.snapshot()
    const estimatedBytes =
      this._count * (4 * 5 + 1 * 2) + heights.prefixData.byteLength + heights.heights.byteLength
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
