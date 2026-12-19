import {
  countLineFeeds,
  measureUtf8Range,
  sharedTextDecoder,
  sharedTextEncoder,
  sliceByteToUtf16,
  sliceLineToByte,
  sliceUtf16ToByte
} from './utf8'

const BRANCHING = 32
const HALF = BRANCHING >> 1 // 16
const INITIAL_ADD_CAPACITY = 64 * 1024
const BUF_ORIGINAL = 0
const BUF_ADD = 1

export interface PieceTreeNode {
  readonly isLeaf: boolean
  owner: number
  count: number
  byteTotal: number
  utf16Total: number
  lineTotal: number
}

interface PieceLeaf extends PieceTreeNode {
  readonly isLeaf: true
  bufferIds: Uint8Array
  starts: Uint32Array
  lengths: Uint32Array
  utf16Lens: Uint32Array
  lineCounts: Uint32Array
}

interface PieceInternal extends PieceTreeNode {
  readonly isLeaf: false
  children: PieceTreeNode[]
  byteSums: Uint32Array
  utf16Sums: Uint32Array
  lineSums: Uint32Array
}

export interface ImmutableDocumentSnapshot {
  readonly docVersion: number
  readonly byteLength: number
  readonly utf16Length: number
  readonly rootRef: PieceTreeNode
  readonly originalBuf: Uint8Array
  readonly addBuf: Uint8Array
  readonly addBufLimit: number
  iterateChunks(): IterableIterator<Uint8Array>
  release(): void
}

const statScratch = new Uint32Array(2)
const textEncodeScratch = new Uint8Array(64)

function createLeaf(owner: number): PieceLeaf {
  return {
    isLeaf: true,
    owner,
    count: 0,
    byteTotal: 0,
    utf16Total: 0,
    lineTotal: 0,
    bufferIds: new Uint8Array(BRANCHING),
    starts: new Uint32Array(BRANCHING),
    lengths: new Uint32Array(BRANCHING),
    utf16Lens: new Uint32Array(BRANCHING),
    lineCounts: new Uint32Array(BRANCHING)
  }
}

function cloneLeaf(src: PieceLeaf, owner: number): PieceLeaf {
  return {
    isLeaf: true,
    owner,
    count: src.count,
    byteTotal: src.byteTotal,
    utf16Total: src.utf16Total,
    lineTotal: src.lineTotal,
    bufferIds: src.bufferIds.slice(),
    starts: src.starts.slice(),
    lengths: src.lengths.slice(),
    utf16Lens: src.utf16Lens.slice(),
    lineCounts: src.lineCounts.slice()
  }
}

function createInternal(owner: number): PieceInternal {
  return {
    isLeaf: false,
    owner,
    count: 0,
    byteTotal: 0,
    utf16Total: 0,
    lineTotal: 0,
    children: new Array<PieceTreeNode>(BRANCHING),
    byteSums: new Uint32Array(BRANCHING),
    utf16Sums: new Uint32Array(BRANCHING),
    lineSums: new Uint32Array(BRANCHING)
  }
}

function cloneInternal(src: PieceInternal, owner: number): PieceInternal {
  const children = new Array<PieceTreeNode>(BRANCHING)
  for (let i = 0; i < src.count; i++) {
    children[i] = src.children[i]
  }
  return {
    isLeaf: false,
    owner,
    count: src.count,
    byteTotal: src.byteTotal,
    utf16Total: src.utf16Total,
    lineTotal: src.lineTotal,
    children,
    byteSums: src.byteSums.slice(),
    utf16Sums: src.utf16Sums.slice(),
    lineSums: src.lineSums.slice()
  }
}

function recomputeLeafTotals(leaf: PieceLeaf): void {
  let b = 0
  let u = 0
  let l = 0
  for (let i = 0; i < leaf.count; i++) {
    b += leaf.lengths[i]
    u += leaf.utf16Lens[i]
    l += leaf.lineCounts[i]
  }
  leaf.byteTotal = b
  leaf.utf16Total = u
  leaf.lineTotal = l
}

function recomputeInternalTotals(node: PieceInternal): void {
  let b = 0
  let u = 0
  let l = 0
  for (let i = 0; i < node.count; i++) {
    const child = node.children[i]
    node.byteSums[i] = child.byteTotal
    node.utf16Sums[i] = child.utf16Total
    node.lineSums[i] = child.lineTotal
    b += child.byteTotal
    u += child.utf16Total
    l += child.lineTotal
  }
  node.byteTotal = b
  node.utf16Total = u
  node.lineTotal = l
}

function insertPieceAtLeaf(
  leaf: PieceLeaf,
  index: number,
  bufId: number,
  start: number,
  len: number,
  utf16: number,
  lines: number
): PieceLeaf | null {
  if (leaf.count < BRANCHING) {
    for (let i = leaf.count; i > index; i--) {
      leaf.bufferIds[i] = leaf.bufferIds[i - 1]
      leaf.starts[i] = leaf.starts[i - 1]
      leaf.lengths[i] = leaf.lengths[i - 1]
      leaf.utf16Lens[i] = leaf.utf16Lens[i - 1]
      leaf.lineCounts[i] = leaf.lineCounts[i - 1]
    }
    leaf.bufferIds[index] = bufId
    leaf.starts[index] = start
    leaf.lengths[index] = len
    leaf.utf16Lens[index] = utf16
    leaf.lineCounts[index] = lines
    leaf.count++
    leaf.byteTotal += len
    leaf.utf16Total += utf16
    leaf.lineTotal += lines
    return null
  }

  // Split leaf (32 existing + 1 new => 16 on left, 17 on right)
  const right = createLeaf(leaf.owner)
  const total = BRANCHING + 1
  const bufIds = new Uint8Array(total)
  const starts = new Uint32Array(total)
  const lengths = new Uint32Array(total)
  const utf16Lens = new Uint32Array(total)
  const lineCounts = new Uint32Array(total)

  for (let i = 0; i < index; i++) {
    bufIds[i] = leaf.bufferIds[i]
    starts[i] = leaf.starts[i]
    lengths[i] = leaf.lengths[i]
    utf16Lens[i] = leaf.utf16Lens[i]
    lineCounts[i] = leaf.lineCounts[i]
  }
  bufIds[index] = bufId
  starts[index] = start
  lengths[index] = len
  utf16Lens[index] = utf16
  lineCounts[index] = lines
  for (let i = index; i < BRANCHING; i++) {
    bufIds[i + 1] = leaf.bufferIds[i]
    starts[i + 1] = leaf.starts[i]
    lengths[i + 1] = leaf.lengths[i]
    utf16Lens[i + 1] = leaf.utf16Lens[i]
    lineCounts[i + 1] = leaf.lineCounts[i]
  }

  leaf.count = HALF
  for (let i = 0; i < HALF; i++) {
    leaf.bufferIds[i] = bufIds[i]
    leaf.starts[i] = starts[i]
    leaf.lengths[i] = lengths[i]
    leaf.utf16Lens[i] = utf16Lens[i]
    leaf.lineCounts[i] = lineCounts[i]
  }
  recomputeLeafTotals(leaf)

  right.count = total - HALF
  for (let i = 0; i < right.count; i++) {
    right.bufferIds[i] = bufIds[HALF + i]
    right.starts[i] = starts[HALF + i]
    right.lengths[i] = lengths[HALF + i]
    right.utf16Lens[i] = utf16Lens[HALF + i]
    right.lineCounts[i] = lineCounts[HALF + i]
  }
  recomputeLeafTotals(right)
  return right
}

function removePieceFromLeaf(leaf: PieceLeaf, index: number): void {
  const b = leaf.lengths[index]
  const u = leaf.utf16Lens[index]
  const l = leaf.lineCounts[index]
  for (let i = index; i < leaf.count - 1; i++) {
    leaf.bufferIds[i] = leaf.bufferIds[i + 1]
    leaf.starts[i] = leaf.starts[i + 1]
    leaf.lengths[i] = leaf.lengths[i + 1]
    leaf.utf16Lens[i] = leaf.utf16Lens[i + 1]
    leaf.lineCounts[i] = leaf.lineCounts[i + 1]
  }
  leaf.count--
  leaf.byteTotal -= b
  leaf.utf16Total -= u
  leaf.lineTotal -= l
}

function insertChildAtInternal(
  node: PieceInternal,
  index: number,
  child: PieceTreeNode
): PieceInternal | null {
  if (node.count < BRANCHING) {
    for (let i = node.count; i > index; i--) {
      node.children[i] = node.children[i - 1]
      node.byteSums[i] = node.byteSums[i - 1]
      node.utf16Sums[i] = node.utf16Sums[i - 1]
      node.lineSums[i] = node.lineSums[i - 1]
    }
    node.children[index] = child
    node.byteSums[index] = child.byteTotal
    node.utf16Sums[index] = child.utf16Total
    node.lineSums[index] = child.lineTotal
    node.count++
    node.byteTotal += child.byteTotal
    node.utf16Total += child.utf16Total
    node.lineTotal += child.lineTotal
    return null
  }

  const right = createInternal(node.owner)
  const total = BRANCHING + 1
  const all = new Array<PieceTreeNode>(total)
  for (let i = 0; i < index; i++) all[i] = node.children[i]
  all[index] = child
  for (let i = index; i < BRANCHING; i++) all[i + 1] = node.children[i]

  node.count = HALF
  for (let i = 0; i < HALF; i++) node.children[i] = all[i]
  recomputeInternalTotals(node)

  right.count = total - HALF
  for (let i = 0; i < right.count; i++) right.children[i] = all[HALF + i]
  recomputeInternalTotals(right)
  return right
}

function removeChildFromInternal(node: PieceInternal, index: number): void {
  const b = node.byteSums[index]
  const u = node.utf16Sums[index]
  const l = node.lineSums[index]
  for (let i = index; i < node.count - 1; i++) {
    node.children[i] = node.children[i + 1]
    node.byteSums[i] = node.byteSums[i + 1]
    node.utf16Sums[i] = node.utf16Sums[i + 1]
    node.lineSums[i] = node.lineSums[i + 1]
  }
  node.count--
  node.byteTotal -= b
  node.utf16Total -= u
  node.lineTotal -= l
}

function visitChunks(
  node: PieceTreeNode,
  origBuf: Uint8Array,
  addBuf: Uint8Array,
  byteStart: number,
  byteEnd: number,
  nodeDocStart: number,
  visitor: (buf: Uint8Array, start: number, end: number, docByteOffset: number) => boolean | void
): boolean {
  if (nodeDocStart >= byteEnd || nodeDocStart + node.byteTotal <= byteStart) {
    return true
  }
  if (node.isLeaf) {
    const leaf = node as PieceLeaf
    let cursor = nodeDocStart
    for (let i = 0; i < leaf.count; i++) {
      const len = leaf.lengths[i]
      const pieceEnd = cursor + len
      if (pieceEnd > byteStart && cursor < byteEnd) {
        const clipStart = byteStart > cursor ? byteStart - cursor : 0
        const clipEnd = byteEnd < pieceEnd ? byteEnd - cursor : len
        const buf = leaf.bufferIds[i] === BUF_ORIGINAL ? origBuf : addBuf
        const absStart = leaf.starts[i] + clipStart
        const absEnd = leaf.starts[i] + clipEnd
        const cont = visitor(buf, absStart, absEnd, cursor + clipStart)
        if (cont === false) return false
      }
      cursor = pieceEnd
      if (cursor >= byteEnd) break
    }
    return true
  }
  const internal = node as PieceInternal
  let cursor = nodeDocStart
  for (let i = 0; i < internal.count; i++) {
    const child = internal.children[i]
    const childEnd = cursor + internal.byteSums[i]
    if (childEnd > byteStart && cursor < byteEnd) {
      const cont = visitChunks(child, origBuf, addBuf, byteStart, byteEnd, cursor, visitor)
      if (!cont) return false
    }
    cursor = childEnd
    if (cursor >= byteEnd) break
  }
  return true
}

function * yieldSnapshotChunks(
  node: PieceTreeNode,
  origBuf: Uint8Array,
  addBuf: Uint8Array
): IterableIterator<Uint8Array> {
  if (node.isLeaf) {
    const leaf = node as PieceLeaf
    for (let i = 0; i < leaf.count; i++) {
      const len = leaf.lengths[i]
      if (len === 0) continue
      const buf = leaf.bufferIds[i] === BUF_ORIGINAL ? origBuf : addBuf
      const start = leaf.starts[i]
      yield buf.subarray(start, start + len)
    }
    return
  }
  const internal = node as PieceInternal
  for (let i = 0; i < internal.count; i++) {
    yield * yieldSnapshotChunks(internal.children[i], origBuf, addBuf)
  }
}

export class PieceBTree {
  private _originalBuf: Uint8Array
  private _addBuf: Uint8Array
  private _addLen = 0
  private _root: PieceTreeNode
  private _owner = 1
  private _version = 0

  // Zero-allocation sequential typing coalescing cache
  private _lastAppendByteOffset = -1
  private _lastAppendAddEnd = -1

  // Chunk large original buffers into 64 KB aligned slices so piece splits stay bounded O(1)
  private constructor(originalBuf: Uint8Array) {
    this._originalBuf = originalBuf
    this._addBuf = new Uint8Array(INITIAL_ADD_CAPACITY)
    const INITIAL_CHUNK_BYTES = 64 * 1024
    if (originalBuf.byteLength === 0) {
      this._root = createLeaf(this._owner)
      return
    }
    if (originalBuf.byteLength <= INITIAL_CHUNK_BYTES) {
      const leaf = createLeaf(this._owner)
      measureUtf8Range(originalBuf, 0, originalBuf.byteLength, statScratch)
      leaf.bufferIds[0] = BUF_ORIGINAL
      leaf.starts[0] = 0
      leaf.lengths[0] = originalBuf.byteLength
      leaf.utf16Lens[0] = statScratch[0]
      leaf.lineCounts[0] = statScratch[1]
      leaf.count = 1
      leaf.byteTotal = originalBuf.byteLength
      leaf.utf16Total = statScratch[0]
      leaf.lineTotal = statScratch[1]
      this._root = leaf
      return
    }

    // Build initial balanced 32-way leaves on UTF-8 code-point boundaries (~64 KB per piece)
    const leaves: PieceLeaf[] = []
    let currentLeaf = createLeaf(this._owner)
    let pos = 0
    const totalLen = originalBuf.byteLength
    while (pos < totalLen) {
      let end = Math.min(totalLen, pos + INITIAL_CHUNK_BYTES)
      // Do not split inside a multi-byte UTF-8 sequence (continuation bytes are 0x80..0xBF)
      while (end < totalLen && (originalBuf[end] & 0xc0) === 0x80) end++
      const len = end - pos
      measureUtf8Range(originalBuf, pos, end, statScratch)
      if (currentLeaf.count === BRANCHING) {
        leaves.push(currentLeaf)
        currentLeaf = createLeaf(this._owner)
      }
      const k = currentLeaf.count
      currentLeaf.bufferIds[k] = BUF_ORIGINAL
      currentLeaf.starts[k] = pos
      currentLeaf.lengths[k] = len
      currentLeaf.utf16Lens[k] = statScratch[0]
      currentLeaf.lineCounts[k] = statScratch[1]
      currentLeaf.count = k + 1
      currentLeaf.byteTotal += len
      currentLeaf.utf16Total += statScratch[0]
      currentLeaf.lineTotal += statScratch[1]
      pos = end
    }
    leaves.push(currentLeaf)

    let level: PieceTreeNode[] = leaves
    while (level.length > 1) {
      const parents: PieceTreeNode[] = []
      let parent = createInternal(this._owner)
      for (let i = 0; i < level.length; i++) {
        if (parent.count === BRANCHING) {
          parents.push(parent)
          parent = createInternal(this._owner)
        }
        const child = level[i]
        const k = parent.count
        parent.children[k] = child
        parent.byteSums[k] = child.byteTotal
        parent.utf16Sums[k] = child.utf16Total
        parent.lineSums[k] = child.lineTotal
        parent.count = k + 1
        parent.byteTotal += child.byteTotal
        parent.utf16Total += child.utf16Total
        parent.lineTotal += child.lineTotal
      }
      parents.push(parent)
      level = parents
    }
    this._root = level[0]
  }

  static fromBytes(bytes: Uint8Array): PieceBTree {
    // Store an immutable copy only if caller might mutate input?
    // Contract: caller hands over immutable original buffer; avoid copying 1M on cold open.
    return new PieceBTree(bytes)
  }

  static fromText(text: string): PieceBTree {
    return new PieceBTree(sharedTextEncoder.encode(text))
  }

  get byteLength(): number {
    return this._root.byteTotal
  }

  get utf16Length(): number {
    return this._root.utf16Total
  }

  get lineCount(): number {
    return this._root.lineTotal + 1
  }

  get version(): number {
    return this._version
  }

  get root(): PieceTreeNode {
    return this._root
  }

  get originalBuf(): Uint8Array {
    return this._originalBuf
  }

  get addBuf(): Uint8Array {
    return this._addBuf
  }

  get addBufLimit(): number {
    return this._addLen
  }

  private getBuf(bufId: number): Uint8Array {
    return bufId === BUF_ORIGINAL ? this._originalBuf : this._addBuf
  }

  private ensureAddCapacity(extra: number): void {
    const required = this._addLen + extra
    if (required <= this._addBuf.byteLength) return
    let nextCap = this._addBuf.byteLength * 2
    while (nextCap < required) nextCap *= 2
    // Allocate a new backing array so previously captured snapshots remain strictly immutable
    const next = new Uint8Array(nextCap)
    next.set(this._addBuf.subarray(0, this._addLen), 0)
    this._addBuf = next
  }

  private appendToAddBuf(bytes: Uint8Array): number {
    this.ensureAddCapacity(bytes.byteLength)
    const start = this._addLen
    this._addBuf.set(bytes, start)
    this._addLen += bytes.byteLength
    return start
  }

  private ensureMutable(node: PieceTreeNode): PieceTreeNode {
    if (node.owner === this._owner) return node
    return node.isLeaf
      ? cloneLeaf(node as PieceLeaf, this._owner)
      : cloneInternal(node as PieceInternal, this._owner)
  }

  insertBytes(byteOffset: number, bytes: Uint8Array): void {
    const len = bytes.byteLength
    if (len === 0) return
    const clamped = byteOffset < 0 ? 0 : byteOffset > this._root.byteTotal ? this._root.byteTotal : byteOffset

    measureUtf8Range(bytes, 0, len, statScratch)
    const insUtf16 = statScratch[0]
    const insLines = statScratch[1]
    const addStart = this.appendToAddBuf(bytes)

    const canCoalesce =
      clamped === this._lastAppendByteOffset && addStart === this._lastAppendAddEnd

    if (canCoalesce) {
      const updated = this.tryCoalesceAppend(this._root, clamped, len, insUtf16, insLines, addStart)
      if (updated !== null) {
        this._root = updated
        this._lastAppendByteOffset = clamped + len
        this._lastAppendAddEnd = addStart + len
        this._version++
        return
      }
    }

    const split = this.insertRec(this._root, clamped, BUF_ADD, addStart, len, insUtf16, insLines)
    this._root = split.node
    if (split.right !== null) {
      const newRoot = createInternal(this._owner)
      newRoot.children[0] = split.node
      newRoot.byteSums[0] = split.node.byteTotal
      newRoot.utf16Sums[0] = split.node.utf16Total
      newRoot.lineSums[0] = split.node.lineTotal
      newRoot.children[1] = split.right
      newRoot.byteSums[1] = split.right.byteTotal
      newRoot.utf16Sums[1] = split.right.utf16Total
      newRoot.lineSums[1] = split.right.lineTotal
      newRoot.count = 2
      newRoot.byteTotal = split.node.byteTotal + split.right.byteTotal
      newRoot.utf16Total = split.node.utf16Total + split.right.utf16Total
      newRoot.lineTotal = split.node.lineTotal + split.right.lineTotal
      this._root = newRoot
    }

    this._lastAppendByteOffset = clamped + len
    this._lastAppendAddEnd = addStart + len
    this._version++
  }

  private tryCoalesceAppend(
    node: PieceTreeNode,
    byteOffset: number,
    addLen: number,
    addUtf16: number,
    addLines: number,
    expectedAddEnd: number
  ): PieceTreeNode | null {
    if (node.isLeaf) {
      const origLeaf = node as PieceLeaf
      let cursor = 0
      for (let i = 0; i < origLeaf.count; i++) {
        const len = origLeaf.lengths[i]
        const pieceEnd = cursor + len
        if (pieceEnd === byteOffset) {
          if (
            origLeaf.bufferIds[i] === BUF_ADD &&
            origLeaf.starts[i] + len === expectedAddEnd
          ) {
            const leaf = this.ensureMutable(origLeaf) as PieceLeaf
            leaf.lengths[i] += addLen
            leaf.utf16Lens[i] += addUtf16
            leaf.lineCounts[i] += addLines
            leaf.byteTotal += addLen
            leaf.utf16Total += addUtf16
            leaf.lineTotal += addLines
            return leaf
          }
          return null
        }
        cursor = pieceEnd
      }
      return null
    }

    const origInternal = node as PieceInternal
    let cursor = 0
    for (let i = 0; i < origInternal.count; i++) {
      const childSum = origInternal.byteSums[i]
      if (cursor + childSum >= byteOffset) {
        const nextChild = this.tryCoalesceAppend(
          origInternal.children[i],
          byteOffset - cursor,
          addLen,
          addUtf16,
          addLines,
          expectedAddEnd
        )
        if (nextChild === null) return null
        const internal = this.ensureMutable(origInternal) as PieceInternal
        internal.children[i] = nextChild
        internal.byteSums[i] += addLen
        internal.utf16Sums[i] += addUtf16
        internal.lineSums[i] += addLines
        internal.byteTotal += addLen
        internal.utf16Total += addUtf16
        internal.lineTotal += addLines
        return internal
      }
      cursor += childSum
    }
    return null
  }

  private insertRec(
    rawNode: PieceTreeNode,
    byteOffset: number,
    bufId: number,
    addStart: number,
    addLen: number,
    addUtf16: number,
    addLines: number
  ): { node: PieceTreeNode; right: PieceTreeNode | null } {
    if (rawNode.isLeaf) {
      const leaf = this.ensureMutable(rawNode) as PieceLeaf
      let cursor = 0
      for (let i = 0; i < leaf.count; i++) {
        const len = leaf.lengths[i]
        if (byteOffset === cursor) {
          const right = insertPieceAtLeaf(leaf, i, bufId, addStart, addLen, addUtf16, addLines)
          return { node: leaf, right }
        }
        if (byteOffset < cursor + len) {
          // Split piece i at localOffset
          const localOffset = byteOffset - cursor
          const pBufId = leaf.bufferIds[i]
          const pBuf = this.getBuf(pBufId)
          const pStart = leaf.starts[i]
          const pLen = len
          const pUtf16 = leaf.utf16Lens[i]
          const pLines = leaf.lineCounts[i]

          const rightStart = pStart + localOffset
          const rightLen = pLen - localOffset
          let leftUtf16: number
          let leftLines: number
          let rightUtf16: number
          let rightLines: number
          // Measure only the shorter half and derive the other via subtraction
          if (localOffset <= rightLen) {
            measureUtf8Range(pBuf, pStart, pStart + localOffset, statScratch)
            leftUtf16 = statScratch[0]
            leftLines = statScratch[1]
            rightUtf16 = pUtf16 - leftUtf16
            rightLines = pLines - leftLines
          } else {
            measureUtf8Range(pBuf, rightStart, rightStart + rightLen, statScratch)
            rightUtf16 = statScratch[0]
            rightLines = statScratch[1]
            leftUtf16 = pUtf16 - rightUtf16
            leftLines = pLines - rightLines
          }

          leaf.lengths[i] = localOffset
          leaf.utf16Lens[i] = leftUtf16
          leaf.lineCounts[i] = leftLines
          recomputeLeafTotals(leaf)

          // Insert new piece at i + 1, then right half at i + 2
          let rightSplit = insertPieceAtLeaf(leaf, i + 1, bufId, addStart, addLen, addUtf16, addLines)
          if (rightSplit === null) {
            rightSplit = insertPieceAtLeaf(
              leaf,
              i + 2,
              pBufId,
              rightStart,
              rightLen,
              rightUtf16,
              rightLines
            )
            return { node: leaf, right: rightSplit }
          }
          // Left leaf overflowed when inserting new piece; insert right half into the right split leaf
          if (i + 2 <= leaf.count) {
            insertPieceAtLeaf(leaf, i + 2, pBufId, rightStart, rightLen, rightUtf16, rightLines)
          } else {
            insertPieceAtLeaf(
              rightSplit,
              i + 2 - leaf.count,
              pBufId,
              rightStart,
              rightLen,
              rightUtf16,
              rightLines
            )
          }
          return { node: leaf, right: rightSplit }
        }
        cursor += len
      }
      const right = insertPieceAtLeaf(leaf, leaf.count, bufId, addStart, addLen, addUtf16, addLines)
      return { node: leaf, right }
    }

    const internal = this.ensureMutable(rawNode) as PieceInternal
    let cursor = 0
    let childIdx = internal.count - 1
    for (let i = 0; i < internal.count; i++) {
      if (byteOffset <= cursor + internal.byteSums[i]) {
        childIdx = i
        break
      }
      cursor += internal.byteSums[i]
    }
    const res = this.insertRec(
      internal.children[childIdx],
      byteOffset - cursor,
      bufId,
      addStart,
      addLen,
      addUtf16,
      addLines
    )
    internal.children[childIdx] = res.node
    internal.byteSums[childIdx] = res.node.byteTotal
    internal.utf16Sums[childIdx] = res.node.utf16Total
    internal.lineSums[childIdx] = res.node.lineTotal
    recomputeInternalTotals(internal)

    if (res.right !== null) {
      const splitParent = insertChildAtInternal(internal, childIdx + 1, res.right)
      return { node: internal, right: splitParent }
    }
    return { node: internal, right: null }
  }

  deleteBytes(byteOffset: number, length: number): Uint8Array {
    if (length <= 0 || this._root.byteTotal === 0) return new Uint8Array(0)
    const start = byteOffset < 0 ? 0 : byteOffset
    const end = start + length > this._root.byteTotal ? this._root.byteTotal : start + length
    if (start >= end) return new Uint8Array(0)

    const deleted = this.readSlice(start, end)
    const res = this.deleteRec(this._root, start, end)
    this._root = res.node
    if (res.right !== null) {
      const newRoot = createInternal(this._owner)
      newRoot.children[0] = res.node
      newRoot.children[1] = res.right
      newRoot.count = 2
      recomputeInternalTotals(newRoot)
      this._root = newRoot
    }

    while (!this._root.isLeaf && (this._root as PieceInternal).count === 1) {
      this._root = (this._root as PieceInternal).children[0]
    }
    if (!this._root.isLeaf && (this._root as PieceInternal).count === 0) {
      this._root = createLeaf(this._owner)
    }

    this._lastAppendByteOffset = -1
    this._lastAppendAddEnd = -1
    this._version++
    return deleted
  }

  private deleteRec(
    rawNode: PieceTreeNode,
    delStart: number,
    delEnd: number
  ): { node: PieceTreeNode; right: PieceTreeNode | null } {
    if (delStart <= 0 && delEnd >= rawNode.byteTotal) {
      return { node: createLeaf(this._owner), right: null }
    }

    if (rawNode.isLeaf) {
      const leaf = this.ensureMutable(rawNode) as PieceLeaf
      let cursor = 0
      let i = 0
      while (i < leaf.count && cursor < delEnd) {
        const len = leaf.lengths[i]
        const pieceEnd = cursor + len
        if (pieceEnd <= delStart) {
          cursor = pieceEnd
          i++
          continue
        }
        if (cursor >= delStart && pieceEnd <= delEnd) {
          // Fully deleted piece
          removePieceFromLeaf(leaf, i)
          cursor = pieceEnd
          continue
        }
        // Partially overlapped piece
        const pBufId = leaf.bufferIds[i]
        const pBuf = this.getBuf(pBufId)
        const pStart = leaf.starts[i]
        const cutStart = delStart > cursor ? delStart - cursor : 0
        const cutEnd = delEnd < pieceEnd ? delEnd - cursor : len

        if (cutStart === 0) {
          // Trim left
          measureUtf8Range(pBuf, pStart, pStart + cutEnd, statScratch)
          leaf.starts[i] = pStart + cutEnd
          leaf.lengths[i] = len - cutEnd
          leaf.utf16Lens[i] -= statScratch[0]
          leaf.lineCounts[i] -= statScratch[1]
          i++
        } else if (cutEnd === len) {
          // Trim right
          measureUtf8Range(pBuf, pStart + cutStart, pStart + len, statScratch)
          leaf.lengths[i] = cutStart
          leaf.utf16Lens[i] -= statScratch[0]
          leaf.lineCounts[i] -= statScratch[1]
          i++
        } else {
          // Middle cut: propagate any full-leaf split up to parent to preserve B-Tree equal height
          measureUtf8Range(pBuf, pStart, pStart + cutStart, statScratch)
          const leftUtf16 = statScratch[0]
          const leftLines = statScratch[1]
          const rightStart = pStart + cutEnd
          const rightLen = len - cutEnd
          measureUtf8Range(pBuf, rightStart, rightStart + rightLen, statScratch)
          const rightUtf16 = statScratch[0]
          const rightLines = statScratch[1]

          leaf.lengths[i] = cutStart
          leaf.utf16Lens[i] = leftUtf16
          leaf.lineCounts[i] = leftLines
          recomputeLeafTotals(leaf)

          const rightLeaf = insertPieceAtLeaf(
            leaf,
            i + 1,
            pBufId,
            rightStart,
            rightLen,
            rightUtf16,
            rightLines
          )
          // A middle cut strictly encloses [delStart, delEnd), so no later sibling overlaps
          return { node: leaf, right: rightLeaf }
        }
        cursor = pieceEnd
      }
      recomputeLeafTotals(leaf)
      return { node: leaf, right: null }
    }

    const internal = this.ensureMutable(rawNode) as PieceInternal
    let cursor = 0
    let i = 0
    while (i < internal.count && cursor < delEnd) {
      const childSum = internal.byteSums[i]
      const childEnd = cursor + childSum
      if (childEnd <= delStart) {
        cursor = childEnd
        i++
        continue
      }
      if (cursor >= delStart && childEnd <= delEnd) {
        removeChildFromInternal(internal, i)
        cursor = childEnd
        continue
      }
      const res = this.deleteRec(internal.children[i], delStart - cursor, delEnd - cursor)
      if (res.node.byteTotal === 0 && res.right === null) {
        removeChildFromInternal(internal, i)
      } else {
        internal.children[i] = res.node
        internal.byteSums[i] = res.node.byteTotal
        internal.utf16Sums[i] = res.node.utf16Total
        internal.lineSums[i] = res.node.lineTotal
        if (res.right !== null) {
          recomputeInternalTotals(internal)
          const splitParent = insertChildAtInternal(internal, i + 1, res.right)
          // Propagate split up; middle cut already consumed the entire [delStart, delEnd) range
          return { node: internal, right: splitParent }
        }
        i++
      }
      cursor = childEnd
    }
    recomputeInternalTotals(internal)
    return { node: internal, right: null }
  }

  replaceBytes(byteOffset: number, deleteLength: number, insert: Uint8Array): Uint8Array {
    const deleted = deleteLength > 0 ? this.deleteBytes(byteOffset, deleteLength) : new Uint8Array(0)
    if (insert.byteLength > 0) {
      this.insertBytes(byteOffset, insert)
    }
    return deleted
  }

  insertText(utf16Offset: number, text: string): void {
    if (text.length === 0) return
    const byteOffset = this.utf16ToByte(utf16Offset)
    if (text.length <= 16) {
      const written = sharedTextEncoder.encodeInto(text, textEncodeScratch)
      if (written.read === text.length) {
        this.insertBytes(byteOffset, textEncodeScratch.subarray(0, written.written))
        return
      }
    }
    this.insertBytes(byteOffset, sharedTextEncoder.encode(text))
  }

  deleteUtf16(utf16Offset: number, utf16Length: number): string {
    if (utf16Length <= 0) return ''
    const byteStart = this.utf16ToByte(utf16Offset)
    const byteEnd = this.utf16ToByte(utf16Offset + utf16Length)
    const deleted = this.deleteBytes(byteStart, byteEnd - byteStart)
    return sharedTextDecoder.decode(deleted)
  }

  byteToUtf16(byteOffset: number): number {
    if (byteOffset <= 0) return 0
    if (byteOffset >= this._root.byteTotal) return this._root.utf16Total
    let node = this._root
    let remBytes = byteOffset
    let utf16Acc = 0
    while (!node.isLeaf) {
      const internal = node as PieceInternal
      for (let i = 0; i < internal.count; i++) {
        const b = internal.byteSums[i]
        if (remBytes < b) {
          node = internal.children[i]
          break
        }
        remBytes -= b
        utf16Acc += internal.utf16Sums[i]
      }
    }
    const leaf = node as PieceLeaf
    for (let i = 0; i < leaf.count; i++) {
      const b = leaf.lengths[i]
      if (remBytes < b) {
        if (remBytes === 0) return utf16Acc
        const buf = this.getBuf(leaf.bufferIds[i])
        return utf16Acc + sliceByteToUtf16(buf, leaf.starts[i], remBytes)
      }
      remBytes -= b
      utf16Acc += leaf.utf16Lens[i]
    }
    return utf16Acc
  }

  utf16ToByte(utf16Offset: number): number {
    if (utf16Offset <= 0) return 0
    if (utf16Offset >= this._root.utf16Total) return this._root.byteTotal
    let node = this._root
    let remUtf16 = utf16Offset
    let byteAcc = 0
    while (!node.isLeaf) {
      const internal = node as PieceInternal
      for (let i = 0; i < internal.count; i++) {
        const u = internal.utf16Sums[i]
        if (remUtf16 < u) {
          node = internal.children[i]
          break
        }
        remUtf16 -= u
        byteAcc += internal.byteSums[i]
      }
    }
    const leaf = node as PieceLeaf
    for (let i = 0; i < leaf.count; i++) {
      const u = leaf.utf16Lens[i]
      if (remUtf16 < u) {
        if (remUtf16 === 0) return byteAcc
        const buf = this.getBuf(leaf.bufferIds[i])
        return byteAcc + sliceUtf16ToByte(buf, leaf.starts[i], leaf.starts[i] + leaf.lengths[i], remUtf16)
      }
      remUtf16 -= u
      byteAcc += leaf.lengths[i]
    }
    return byteAcc
  }

  byteToLine(byteOffset: number): number {
    if (byteOffset <= 0) return 0
    if (byteOffset >= this._root.byteTotal) return this._root.lineTotal
    let node = this._root
    let remBytes = byteOffset
    let lineAcc = 0
    while (!node.isLeaf) {
      const internal = node as PieceInternal
      for (let i = 0; i < internal.count; i++) {
        const b = internal.byteSums[i]
        if (remBytes < b) {
          node = internal.children[i]
          break
        }
        remBytes -= b
        lineAcc += internal.lineSums[i]
      }
    }
    const leaf = node as PieceLeaf
    for (let i = 0; i < leaf.count; i++) {
      const b = leaf.lengths[i]
      if (remBytes < b) {
        if (remBytes === 0) return lineAcc
        const buf = this.getBuf(leaf.bufferIds[i])
        return lineAcc + countLineFeeds(buf, leaf.starts[i], leaf.starts[i] + remBytes)
      }
      remBytes -= b
      lineAcc += leaf.lineCounts[i]
    }
    return lineAcc
  }

  lineToByte(lineIndex: number): number {
    if (lineIndex <= 0) return 0
    if (lineIndex > this._root.lineTotal) return this._root.byteTotal
    let node = this._root
    let remLines = lineIndex
    let byteAcc = 0
    while (!node.isLeaf) {
      const internal = node as PieceInternal
      for (let i = 0; i < internal.count; i++) {
        const l = internal.lineSums[i]
        if (remLines <= l) {
          node = internal.children[i]
          break
        }
        remLines -= l
        byteAcc += internal.byteSums[i]
      }
    }
    const leaf = node as PieceLeaf
    for (let i = 0; i < leaf.count; i++) {
      const l = leaf.lineCounts[i]
      if (remLines <= l) {
        const buf = this.getBuf(leaf.bufferIds[i])
        return byteAcc + sliceLineToByte(buf, leaf.starts[i], leaf.starts[i] + leaf.lengths[i], remLines)
      }
      remLines -= l
      byteAcc += leaf.lengths[i]
    }
    return byteAcc
  }

  readSlice(byteStart: number, byteEnd: number): Uint8Array {
    const start = byteStart < 0 ? 0 : byteStart
    const end = byteEnd > this._root.byteTotal ? this._root.byteTotal : byteEnd
    if (start >= end) return new Uint8Array(0)
    const out = new Uint8Array(end - start)
    let outOff = 0
    visitChunks(this._root, this._originalBuf, this._addBuf, start, end, 0, (buf, s, e) => {
      out.set(buf.subarray(s, e), outOff)
      outOff += e - s
    })
    return out
  }

  toBytes(): Uint8Array {
    return this.readSlice(0, this._root.byteTotal)
  }

  toText(): string {
    return sharedTextDecoder.decode(this.toBytes())
  }

  forEachChunk(
    byteStart: number,
    byteEnd: number,
    visitor: (buf: Uint8Array, start: number, end: number, docByteOffset: number) => boolean | void
  ): void {
    const start = byteStart < 0 ? 0 : byteStart
    const end = byteEnd > this._root.byteTotal ? this._root.byteTotal : byteEnd
    if (start >= end) return
    visitChunks(this._root, this._originalBuf, this._addBuf, start, end, 0, visitor)
  }

  /**
   * O(1) immutable snapshot capture for main-thread / Worker save handoff.
   * Bumping `_owner` ensures copy-on-write on subsequent edits without touching frozen nodes.
   */
  captureSnapshot(): ImmutableDocumentSnapshot {
    this._owner++
    const frozenRoot = this._root
    const origBuf = this._originalBuf
    const addBuf = this._addBuf
    const addBufLimit = this._addLen
    const byteLength = frozenRoot.byteTotal
    const utf16Length = frozenRoot.utf16Total
    const docVersion = this._version
    let released = false

    const snap: ImmutableDocumentSnapshot = {
      docVersion,
      byteLength,
      utf16Length,
      get rootRef(): PieceTreeNode {
        return frozenRoot
      },
      originalBuf: origBuf,
      addBuf,
      addBufLimit,
      * iterateChunks(): IterableIterator<Uint8Array> {
        if (released) return
        yield * yieldSnapshotChunks(frozenRoot, origBuf, addBuf)
      },
      release(): void {
        released = true
      }
    }
    return snap
  }
}
