/**
 * Zero-dependency offset mapping (`StepMap` & `StepMapping`) for byte, UTF-16,
 * or line/block coordinates. Supports non-overlapping proposal anchor rebasing
 * and strict overlap detection so stale edits fail closed.
 */

export interface StepMapRange {
  readonly from: number
  readonly oldSize: number
  readonly newSize: number
}

export interface StepMapResult {
  readonly pos: number
  readonly deleted: boolean
}

export interface MappedSpan {
  readonly start: number
  readonly end: number
  readonly overlapped: boolean
}

export interface StepMapPatchLike {
  readonly byteOffset: number
  readonly deleteLength: number
  readonly insertBytes: { readonly byteLength: number }
}

/**
 * Immutable sorted list of non-overlapping edit ranges `(from, oldSize, newSize)`.
 */
export class StepMap {
  static readonly EMPTY = new StepMap([])

  readonly ranges: readonly StepMapRange[]

  constructor(ranges: readonly StepMapRange[]) {
    if (ranges.length <= 1) {
      this.ranges = ranges.length === 1
        ? [{ from: ranges[0].from, oldSize: ranges[0].oldSize, newSize: ranges[0].newSize }]
        : []
      return
    }
    const sorted = ranges
      .map((r) => ({ from: r.from, oldSize: r.oldSize, newSize: r.newSize }))
      .sort((a, b) => a.from - b.from)
    this.ranges = sorted
  }

  static fromRange(from: number, oldSize: number, newSize: number): StepMap {
    if (oldSize === 0 && newSize === 0) return StepMap.EMPTY
    return new StepMap([{ from, oldSize, newSize }])
  }

  static fromPatches(patches: readonly StepMapPatchLike[]): StepMap {
    if (patches.length === 0) return StepMap.EMPTY
    const ranges: StepMapRange[] = []
    for (let i = 0; i < patches.length; i++) {
      const p = patches[i]
      if (p.deleteLength === 0 && p.insertBytes.byteLength === 0) continue
      ranges.push({
        from: p.byteOffset,
        oldSize: p.deleteLength,
        newSize: p.insertBytes.byteLength
      })
    }
    return ranges.length === 0 ? StepMap.EMPTY : new StepMap(ranges)
  }

  get isEmpty(): boolean {
    return this.ranges.length === 0
  }

  map(pos: number, assoc: -1 | 1 = 1): number {
    return this.mapResult(pos, assoc).pos
  }

  mapResult(pos: number, assoc: -1 | 1 = 1): StepMapResult {
    let diff = 0
    for (let i = 0; i < this.ranges.length; i++) {
      const r = this.ranges[i]
      const end = r.from + r.oldSize
      if (end < pos) {
        diff += r.newSize - r.oldSize
        continue
      }
      if (r.from > pos) {
        break
      }
      // pos is within [r.from, r.from + r.oldSize]
      if (r.oldSize === 0) {
        const mapped = assoc < 0 ? r.from + diff : r.from + r.newSize + diff
        return { pos: mapped, deleted: false }
      }
      const deleted = pos > r.from && pos < end
      const mapped = assoc < 0 ? r.from + diff : r.from + r.newSize + diff
      return { pos: mapped, deleted }
    }
    return { pos: pos + diff, deleted: false }
  }

  /**
   * Returns true if any edit intersects the interior of `[start, end]`, or
   * touches an empty span `start === end`.
   * Pure insertions at the outer boundaries (`from === start` or `from === end`)
   * of a non-empty span do NOT overlap — they cleanly shift or leave the span intact.
   */
  overlaps(start: number, end: number): boolean {
    const s = Math.min(start, end)
    const e = Math.max(start, end)
    for (let i = 0; i < this.ranges.length; i++) {
      const r = this.ranges[i]
      const rEnd = r.from + r.oldSize
      if (r.oldSize === 0) {
        if (s === e) {
          if (r.from === s) return true
        } else if (r.from > s && r.from < e) {
          return true
        }
      } else if (s === e) {
        if (r.from <= s && rEnd >= s) return true
      } else if (r.from < e && rEnd > s) {
        return true
      }
    }
    return false
  }

  mapSpan(start: number, end: number): MappedSpan {
    const s = Math.min(start, end)
    const e = Math.max(start, end)
    const overlapped = this.overlaps(s, e)
    const mappedStart = this.map(s, 1)
    const mappedEnd = Math.max(mappedStart, this.map(e, -1))
    return { start: mappedStart, end: mappedEnd, overlapped }
  }

  invert(): StepMap {
    if (this.ranges.length === 0) return StepMap.EMPTY
    let diff = 0
    const inverted: StepMapRange[] = []
    for (let i = 0; i < this.ranges.length; i++) {
      const r = this.ranges[i]
      inverted.push({
        from: r.from + diff,
        oldSize: r.newSize,
        newSize: r.oldSize
      })
      diff += r.newSize - r.oldSize
    }
    return new StepMap(inverted)
  }

  forEach(fn: (oldStart: number, oldEnd: number, newStart: number, newEnd: number) => void): void {
    let diff = 0
    for (let i = 0; i < this.ranges.length; i++) {
      const r = this.ranges[i]
      const oldStart = r.from
      const oldEnd = r.from + r.oldSize
      const newStart = r.from + diff
      const newEnd = newStart + r.newSize
      fn(oldStart, oldEnd, newStart, newEnd)
      diff += r.newSize - r.oldSize
    }
  }
}

/**
 * Composable sequence of `StepMap` instances (`PositionMapper`).
 */
export class StepMapping {
  readonly maps: StepMap[]

  constructor(maps: readonly StepMap[] = []) {
    this.maps = maps.slice()
  }

  appendMap(map: StepMap): void {
    if (!map.isEmpty) {
      this.maps.push(map)
    }
  }

  map(pos: number, assoc: -1 | 1 = 1): number {
    return this.mapResult(pos, assoc).pos
  }

  mapResult(pos: number, assoc: -1 | 1 = 1): StepMapResult {
    let cur = pos
    let deleted = false
    for (let i = 0; i < this.maps.length; i++) {
      const res = this.maps[i].mapResult(cur, assoc)
      cur = res.pos
      if (res.deleted) deleted = true
    }
    return { pos: cur, deleted }
  }

  mapSpan(start: number, end: number): MappedSpan {
    let curStart = Math.min(start, end)
    let curEnd = Math.max(start, end)
    let overlapped = false
    for (let i = 0; i < this.maps.length; i++) {
      const next = this.maps[i].mapSpan(curStart, curEnd)
      if (next.overlapped) overlapped = true
      curStart = next.start
      curEnd = next.end
    }
    return { start: curStart, end: curEnd, overlapped }
  }

  slice(fromIndex = 0, toIndex = this.maps.length): StepMapping {
    return new StepMapping(this.maps.slice(fromIndex, toIndex))
  }

  invert(): StepMapping {
    const inverted: StepMap[] = []
    for (let i = this.maps.length - 1; i >= 0; i--) {
      inverted.push(this.maps[i].invert())
    }
    return new StepMapping(inverted)
  }
}
