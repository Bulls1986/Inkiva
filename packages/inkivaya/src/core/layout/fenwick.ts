export interface FenwickHeightSnapshot {
  readonly length: number
  readonly totalHeight: number
  readonly prefixData: Float64Array
  readonly heights: Float64Array
}

function nextPowerOfTwo(n: number): number {
  let p = 1
  while (p < n) p <<= 1
  return p
}

export class FenwickTree {
  private _bit: Float64Array
  private _heights: Float64Array
  private _length = 0
  private _total = 0

  constructor(initialCapacity = 16) {
    const cap = nextPowerOfTwo(Math.max(4, initialCapacity))
    this._bit = new Float64Array(cap + 1)
    this._heights = new Float64Array(cap)
  }

  get length(): number {
    return this._length
  }

  get totalHeight(): number {
    return this._total
  }

  get estimatedBytes(): number {
    return this._bit.byteLength + this._heights.byteLength
  }

  private ensureCapacity(required: number): void {
    const currentCap = this._heights.length
    if (required <= currentCap) return
    const nextCap = nextPowerOfTwo(required)

    const nextHeights = new Float64Array(nextCap)
    nextHeights.set(this._heights.subarray(0, this._length), 0)
    this._heights = nextHeights

    // Rebuild BIT cleanly in O(N) on rare doubling
    const nextBit = new Float64Array(nextCap + 1)
    for (let i = 1; i <= this._length; i++) {
      nextBit[i] += this._heights[i - 1]
      const parent = i + (i & -i)
      if (parent <= nextCap) {
        nextBit[parent] += nextBit[i]
      }
    }
    this._bit = nextBit
  }

  push(height: number): number {
    const idx = this._length
    this.ensureCapacity(idx + 1)
    this._length = idx + 1
    this._heights[idx] = height
    this._total += height
    this.addInternal(idx + 1, height)
    return idx
  }

  private addInternal(oneBasedIdx: number, delta: number): void {
    const limit = this._heights.length
    let i = oneBasedIdx
    while (i <= limit) {
      this._bit[i] += delta
      i += i & -i
    }
  }

  pointAdd(index: number, delta: number): void {
    if (index < 0 || index >= this._length || delta === 0) return
    this._heights[index] += delta
    this._total += delta
    this.addInternal(index + 1, delta)
  }

  pointSet(index: number, height: number): void {
    if (index < 0 || index >= this._length) return
    const delta = height - this._heights[index]
    if (delta === 0) return
    this._heights[index] = height
    this._total += delta
    this.addInternal(index + 1, delta)
  }

  getHeight(index: number): number {
    if (index < 0 || index >= this._length) return 0
    return this._heights[index]
  }

  prefixSum(endExclusive: number): number {
    if (endExclusive <= 0) return 0
    let i = endExclusive > this._length ? this._length : endExclusive
    let sum = 0
    while (i > 0) {
      sum += this._bit[i]
      i -= i & -i
    }
    return sum
  }

  /**
   * O(log N) binary lifting search returning the 0-based index of the block
   * whose vertical interval [prefixSum(i), prefixSum(i + 1)) contains targetY.
   */
  findOffset(targetY: number): number {
    if (this._length === 0) return 0
    if (targetY <= 0) return 0
    if (targetY >= this._total) return this._length - 1

    let idx = 0
    let bitMask = this._heights.length // Always a power of 2
    let remaining = targetY

    while (bitMask > 0) {
      const next = idx + bitMask
      if (next <= this._length && this._bit[next] <= remaining) {
        remaining -= this._bit[next]
        idx = next
      }
      bitMask >>= 1
    }
    return idx >= this._length ? this._length - 1 : idx
  }

  snapshot(): FenwickHeightSnapshot {
    return {
      length: this._length,
      totalHeight: this._total,
      prefixData: this._bit.slice(),
      heights: this._heights.slice()
    }
  }

  static fromSnapshot(snap: FenwickHeightSnapshot): FenwickTree {
    const ft = new FenwickTree(Math.max(4, snap.heights.length))
    ft._bit = snap.prefixData.slice()
    ft._heights = snap.heights.slice()
    ft._length = snap.length
    ft._total = snap.totalHeight
    return ft
  }
}
