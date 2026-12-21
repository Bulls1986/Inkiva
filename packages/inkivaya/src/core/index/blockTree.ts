import type { FenwickHeightSnapshot } from '../layout/fenwick'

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
  readonly entryState?: number
}

export interface BlockIndexSnapshot {
  readonly docVersion: number
  readonly count: number
  readonly scannedBytes: number
  readonly complete: boolean
  readonly heights: FenwickHeightSnapshot
  readonly estimatedBytes: number
}

export const LEAF_MAX = 64
export const LEAF_MIN = 32
export const INTERNAL_MAX = 32
export const INTERNAL_MIN = 16

const LEAF_BUFFER_BYTES = LEAF_MAX * 32 // 2048 bytes per leaf in a single contiguous ArrayBuffer
const LEAF_OBJECT_OVERHEAD = 256
const INTERNAL_BUFFER_BYTES = INTERNAL_MAX * 24 // 4*u32 + f64 = 24B/child
const INTERNAL_REF_ARRAY_BYTES = INTERNAL_MAX * 8
const INTERNAL_OBJECT_OVERHEAD = 160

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

interface BTreeLeaf {
  readonly isLeaf: true
  count: number
  totalBytes: number
  totalUtf16: number
  totalHeight: number
  headingCount: number
  readonly buffer: ArrayBuffer
  readonly heights: Float64Array
  readonly ids: Uint32Array
  readonly byteLens: Uint32Array
  readonly utf16Lens: Uint32Array
  readonly versions: Uint32Array
  readonly entryStates: Uint32Array
  readonly flags: Uint16Array
  readonly kinds: Uint8Array
  readonly levels: Uint8Array
}

interface BTreeInternal {
  readonly isLeaf: false
  count: number
  totalBlocks: number
  totalBytes: number
  totalUtf16: number
  totalHeight: number
  headingCount: number
  readonly childBlocks: Uint32Array
  readonly childBytes: Uint32Array
  readonly childUtf16: Uint32Array
  readonly childHeights: Float64Array
  readonly childHeadings: Uint32Array
  readonly children: BTreeNode[]
}

type BTreeNode = BTreeLeaf | BTreeInternal

function createLeaf(): BTreeLeaf {
  const buffer = new ArrayBuffer(LEAF_BUFFER_BYTES)
  // Layout inside 2048-byte buffer (strict alignment: 8B -> 4B -> 2B -> 1B)
  return {
    isLeaf: true,
    count: 0,
    totalBytes: 0,
    totalUtf16: 0,
    totalHeight: 0,
    headingCount: 0,
    buffer,
    heights: new Float64Array(buffer, 0, LEAF_MAX),
    ids: new Uint32Array(buffer, 512, LEAF_MAX),
    byteLens: new Uint32Array(buffer, 768, LEAF_MAX),
    utf16Lens: new Uint32Array(buffer, 1024, LEAF_MAX),
    versions: new Uint32Array(buffer, 1280, LEAF_MAX),
    entryStates: new Uint32Array(buffer, 1536, LEAF_MAX),
    flags: new Uint16Array(buffer, 1792, LEAF_MAX),
    kinds: new Uint8Array(buffer, 1920, LEAF_MAX),
    levels: new Uint8Array(buffer, 1984, LEAF_MAX)
  }
}

function createInternal(): BTreeInternal {
  return {
    isLeaf: false,
    count: 0,
    totalBlocks: 0,
    totalBytes: 0,
    totalUtf16: 0,
    totalHeight: 0,
    headingCount: 0,
    childBlocks: new Uint32Array(INTERNAL_MAX),
    childBytes: new Uint32Array(INTERNAL_MAX),
    childUtf16: new Uint32Array(INTERNAL_MAX),
    childHeights: new Float64Array(INTERNAL_MAX),
    childHeadings: new Uint32Array(INTERNAL_MAX),
    children: new Array<BTreeNode>(INTERNAL_MAX)
  }
}

function nodeBlockCount(node: BTreeNode): number {
  return node.isLeaf ? node.count : node.totalBlocks
}

function recomputeLeaf(leaf: BTreeLeaf): void {
  let bytes = 0
  let utf16 = 0
  let height = 0
  let headings = 0
  const n = leaf.count
  const bl = leaf.byteLens
  const ul = leaf.utf16Lens
  const hs = leaf.heights
  const ks = leaf.kinds
  for (let i = 0; i < n; i++) {
    bytes += bl[i]
    utf16 += ul[i]
    height += hs[i]
    if (ks[i] === BlockKind.Heading) headings++
  }
  leaf.totalBytes = bytes
  leaf.totalUtf16 = utf16
  leaf.totalHeight = height
  leaf.headingCount = headings
}

function setInternalChild(parent: BTreeInternal, slot: number, child: BTreeNode): void {
  parent.children[slot] = child
  parent.childBlocks[slot] = nodeBlockCount(child)
  parent.childBytes[slot] = child.totalBytes
  parent.childUtf16[slot] = child.totalUtf16
  parent.childHeights[slot] = child.totalHeight
  parent.childHeadings[slot] = child.headingCount
}

function recomputeInternal(node: BTreeInternal): void {
  let blocks = 0
  let bytes = 0
  let utf16 = 0
  let height = 0
  let headings = 0
  const n = node.count
  const cb = node.childBlocks
  const cy = node.childBytes
  const cu = node.childUtf16
  const ch = node.childHeights
  const ck = node.childHeadings
  for (let i = 0; i < n; i++) {
    blocks += cb[i]
    bytes += cy[i]
    utf16 += cu[i]
    height += ch[i]
    headings += ck[i]
  }
  node.totalBlocks = blocks
  node.totalBytes = bytes
  node.totalUtf16 = utf16
  node.totalHeight = height
  node.headingCount = headings
}

function copyLeafSlice(
  src: BTreeLeaf,
  srcStart: number,
  dst: BTreeLeaf,
  dstStart: number,
  len: number
): void {
  if (len <= 0) return
  const srcEnd = srcStart + len
  dst.ids.set(src.ids.subarray(srcStart, srcEnd), dstStart)
  dst.byteLens.set(src.byteLens.subarray(srcStart, srcEnd), dstStart)
  dst.utf16Lens.set(src.utf16Lens.subarray(srcStart, srcEnd), dstStart)
  dst.heights.set(src.heights.subarray(srcStart, srcEnd), dstStart)
  dst.kinds.set(src.kinds.subarray(srcStart, srcEnd), dstStart)
  dst.levels.set(src.levels.subarray(srcStart, srcEnd), dstStart)
  dst.flags.set(src.flags.subarray(srcStart, srcEnd), dstStart)
  dst.versions.set(src.versions.subarray(srcStart, srcEnd), dstStart)
  dst.entryStates.set(src.entryStates.subarray(srcStart, srcEnd), dstStart)
}

function shiftLeafRight(leaf: BTreeLeaf, from: number, to: number, end: number): void {
  if (from >= end || from === to) return
  leaf.ids.copyWithin(to, from, end)
  leaf.byteLens.copyWithin(to, from, end)
  leaf.utf16Lens.copyWithin(to, from, end)
  leaf.heights.copyWithin(to, from, end)
  leaf.kinds.copyWithin(to, from, end)
  leaf.levels.copyWithin(to, from, end)
  leaf.flags.copyWithin(to, from, end)
  leaf.versions.copyWithin(to, from, end)
  leaf.entryStates.copyWithin(to, from, end)
}

function copyInternalChildren(
  src: BTreeInternal,
  srcStart: number,
  dst: BTreeInternal,
  dstStart: number,
  len: number
): void {
  if (len <= 0) return
  const srcEnd = srcStart + len
  dst.childBlocks.set(src.childBlocks.subarray(srcStart, srcEnd), dstStart)
  dst.childBytes.set(src.childBytes.subarray(srcStart, srcEnd), dstStart)
  dst.childUtf16.set(src.childUtf16.subarray(srcStart, srcEnd), dstStart)
  dst.childHeights.set(src.childHeights.subarray(srcStart, srcEnd), dstStart)
  dst.childHeadings.set(src.childHeadings.subarray(srcStart, srcEnd), dstStart)
  for (let i = 0; i < len; i++) {
    dst.children[dstStart + i] = src.children[srcStart + i]
  }
}

function shiftInternalRight(node: BTreeInternal, from: number, to: number, end: number): void {
  if (from >= end || from === to) return
  node.childBlocks.copyWithin(to, from, end)
  node.childBytes.copyWithin(to, from, end)
  node.childUtf16.copyWithin(to, from, end)
  node.childHeights.copyWithin(to, from, end)
  node.childHeadings.copyWithin(to, from, end)
  node.children.copyWithin(to, from, end)
}

function buildInternalFromRange(children: BTreeNode[], start: number, end: number): BTreeNode | null {
  const len = end - start
  if (len <= 0) return null
  if (len === 1) return children[start]
  const node = createInternal()
  for (let i = 0; i < len; i++) {
    setInternalChild(node, i, children[start + i])
  }
  node.count = len
  recomputeInternal(node)
  return node
}

function splitLeafNode(leaf: BTreeLeaf, index: number): { left: BTreeLeaf | null; right: BTreeLeaf | null } {
  if (index <= 0) return { left: null, right: leaf }
  if (index >= leaf.count) return { left: leaf, right: null }
  const left = createLeaf()
  const right = createLeaf()
  copyLeafSlice(leaf, 0, left, 0, index)
  left.count = index
  recomputeLeaf(left)
  const rightLen = leaf.count - index
  copyLeafSlice(leaf, index, right, 0, rightLen)
  right.count = rightLen
  recomputeLeaf(right)
  return { left, right }
}

function splitNode(
  node: BTreeNode,
  index: number,
  height: number
): { left: BTreeNode | null; leftH: number; right: BTreeNode | null; rightH: number } {
  if (node.isLeaf) {
    const s = splitLeafNode(node, index)
    return { left: s.left, leftH: 0, right: s.right, rightH: 0 }
  }
  if (index <= 0) {
    return { left: null, leftH: 0, right: node, rightH: height }
  }
  if (index >= node.totalBlocks) {
    return { left: node, leftH: height, right: null, rightH: 0 }
  }

  let prefix = 0
  for (let c = 0; c < node.count; c++) {
    const cb = node.childBlocks[c]
    if (index === prefix) {
      const l = buildInternalFromRange(node.children, 0, c)
      const r = buildInternalFromRange(node.children, c, node.count)
      return {
        left: l,
        leftH: c === 1 ? height - 1 : height,
        right: r,
        rightH: node.count - c === 1 ? height - 1 : height
      }
    }
    if (index < prefix + cb) {
      const sub = splitNode(node.children[c], index - prefix, height - 1)
      const lSlice = buildInternalFromRange(node.children, 0, c)
      const rSlice = buildInternalFromRange(node.children, c + 1, node.count)
      const leftRes = joinOptional(
        lSlice,
        c === 1 ? height - 1 : height,
        sub.left,
        sub.leftH
      )
      const rightRes = joinOptional(
        sub.right,
        sub.rightH,
        rSlice,
        node.count - (c + 1) === 1 ? height - 1 : height
      )
      return {
        left: leftRes.node,
        leftH: leftRes.height,
        right: rightRes.node,
        rightH: rightRes.height
      }
    }
    prefix += cb
  }

  return { left: node, leftH: height, right: null, rightH: 0 }
}

function joinOptional(
  a: BTreeNode | null,
  ha: number,
  b: BTreeNode | null,
  hb: number
): { node: BTreeNode | null; height: number } {
  if (!a || nodeBlockCount(a) === 0) return { node: b && nodeBlockCount(b) > 0 ? b : null, height: hb }
  if (!b || nodeBlockCount(b) === 0) return { node: a, height: ha }
  return joinTrees(a, ha, b, hb)
}

function mergeTwoLeaves(a: BTreeLeaf, b: BTreeLeaf): { node: BTreeNode; height: number } {
  const total = a.count + b.count
  if (total <= LEAF_MAX) {
    copyLeafSlice(b, 0, a, a.count, b.count)
    a.count = total
    recomputeLeaf(a)
    return { node: a, height: 0 }
  }
  const leftCount = total >> 1
  const rightCount = total - leftCount
  const left = createLeaf()
  const right = createLeaf()
  if (a.count >= leftCount) {
    copyLeafSlice(a, 0, left, 0, leftCount)
    const carry = a.count - leftCount
    copyLeafSlice(a, leftCount, right, 0, carry)
    copyLeafSlice(b, 0, right, carry, b.count)
  } else {
    copyLeafSlice(a, 0, left, 0, a.count)
    const take = leftCount - a.count
    copyLeafSlice(b, 0, left, a.count, take)
    copyLeafSlice(b, take, right, 0, b.count - take)
  }
  left.count = leftCount
  right.count = rightCount
  recomputeLeaf(left)
  recomputeLeaf(right)
  const root = createInternal()
  setInternalChild(root, 0, left)
  setInternalChild(root, 1, right)
  root.count = 2
  recomputeInternal(root)
  return { node: root, height: 1 }
}

function mergeTwoInternals(a: BTreeInternal, b: BTreeInternal, h: number): { node: BTreeNode; height: number } {
  const total = a.count + b.count
  if (total <= INTERNAL_MAX) {
    copyInternalChildren(b, 0, a, a.count, b.count)
    a.count = total
    recomputeInternal(a)
    return { node: a, height: h }
  }
  const leftCount = total >> 1
  const rightCount = total - leftCount
  const left = createInternal()
  const right = createInternal()
  if (a.count >= leftCount) {
    copyInternalChildren(a, 0, left, 0, leftCount)
    const carry = a.count - leftCount
    copyInternalChildren(a, leftCount, right, 0, carry)
    copyInternalChildren(b, 0, right, carry, b.count)
  } else {
    copyInternalChildren(a, 0, left, 0, a.count)
    const take = leftCount - a.count
    copyInternalChildren(b, 0, left, a.count, take)
    copyInternalChildren(b, take, right, 0, b.count - take)
  }
  left.count = leftCount
  right.count = rightCount
  recomputeInternal(left)
  recomputeInternal(right)
  const root = createInternal()
  setInternalChild(root, 0, left)
  setInternalChild(root, 1, right)
  root.count = 2
  recomputeInternal(root)
  return { node: root, height: h + 1 }
}

function joinTrees(
  a: BTreeNode,
  ha: number,
  b: BTreeNode,
  hb: number
): { node: BTreeNode; height: number } {
  if (ha === hb) {
    if (a.isLeaf && b.isLeaf) {
      return mergeTwoLeaves(a, b)
    }
    return mergeTwoInternals(a as BTreeInternal, b as BTreeInternal, ha)
  }

  if (ha > hb) {
    const intA = a as BTreeInternal
    const lastIdx = intA.count - 1
    const last = intA.children[lastIdx]
    if (intA.count === 1) {
      return joinTrees(last, ha - 1, b, hb)
    }
    const merged = joinTrees(last, ha - 1, b, hb)
    if (merged.height === ha - 1) {
      setInternalChild(intA, lastIdx, merged.node)
      recomputeInternal(intA)
      return { node: intA, height: ha }
    }
    // merged.height === ha: merged.node is a 2-child wrapper of height ha - 1
    const wrap = merged.node as BTreeInternal
    setInternalChild(intA, lastIdx, wrap.children[0])
    if (intA.count < INTERNAL_MAX) {
      setInternalChild(intA, intA.count, wrap.children[1])
      intA.count++
      recomputeInternal(intA)
      return { node: intA, height: ha }
    }
    recomputeInternal(intA)
    const single = createInternal()
    setInternalChild(single, 0, wrap.children[1])
    single.count = 1
    recomputeInternal(single)
    return mergeTwoInternals(intA, single, ha)
  }

  // ha < hb
  const intB = b as BTreeInternal
  const first = intB.children[0]
  if (intB.count === 1) {
    return joinTrees(a, ha, first, hb - 1)
  }
  const merged = joinTrees(a, ha, first, hb - 1)
  if (merged.height === hb - 1) {
    setInternalChild(intB, 0, merged.node)
    recomputeInternal(intB)
    return { node: intB, height: hb }
  }
  const wrap = merged.node as BTreeInternal
  setInternalChild(intB, 0, wrap.children[1])
  if (intB.count < INTERNAL_MAX) {
    shiftInternalRight(intB, 0, 1, intB.count)
    setInternalChild(intB, 0, wrap.children[0])
    intB.count++
    recomputeInternal(intB)
    return { node: intB, height: hb }
  }
  recomputeInternal(intB)
  const single = createInternal()
  setInternalChild(single, 0, wrap.children[0])
  single.count = 1
  recomputeInternal(single)
  return mergeTwoInternals(single, intB, hb)
}

function buildBalancedTreeFromRecords(
  records: readonly RawBlockRecord[],
  allocateId: () => number
): { node: BTreeNode | null; height: number } {
  const n = records.length
  if (n === 0) return { node: null, height: 0 }

  // Pack records into leaves of size <= LEAF_MAX; balance last two leaves if tail < LEAF_MIN
  const leaves: BTreeLeaf[] = []
  let offset = 0
  while (offset < n) {
    const remaining = n - offset
    let chunkSize = remaining > LEAF_MAX ? LEAF_MAX : remaining
    if (remaining > LEAF_MAX && remaining - LEAF_MAX < LEAF_MIN) {
      chunkSize = remaining >> 1
    }
    const leaf = createLeaf()
    for (let i = 0; i < chunkSize; i++) {
      const r = records[offset + i]
      leaf.ids[i] = allocateId()
      leaf.kinds[i] = r.kind
      leaf.levels[i] = r.level
      leaf.flags[i] = r.rawFlags
      leaf.versions[i] = 1
      leaf.entryStates[i] = r.entryState ?? 0
      leaf.byteLens[i] = Math.max(0, r.byteEnd - r.byteStart)
      leaf.utf16Lens[i] = Math.max(0, r.utf16End - r.utf16Start)
      leaf.heights[i] = r.height
    }
    leaf.count = chunkSize
    recomputeLeaf(leaf)
    leaves.push(leaf)
    offset += chunkSize
  }

  let level: BTreeNode[] = leaves
  let height = 0
  while (level.length > 1) {
    const next: BTreeInternal[] = []
    let pos = 0
    const len = level.length
    while (pos < len) {
      const remaining = len - pos
      let groupSize = remaining > INTERNAL_MAX ? INTERNAL_MAX : remaining
      if (remaining > INTERNAL_MAX && remaining - INTERNAL_MAX < INTERNAL_MIN) {
        groupSize = remaining >> 1
      }
      const parent = createInternal()
      for (let i = 0; i < groupSize; i++) {
        setInternalChild(parent, i, level[pos + i])
      }
      parent.count = groupSize
      recomputeInternal(parent)
      next.push(parent)
      pos += groupSize
    }
    level = next
    height++
  }

  return { node: level[0], height }
}

function estimateSubtreeBytes(node: BTreeNode): number {
  if (node.isLeaf) {
    return LEAF_BUFFER_BYTES + LEAF_OBJECT_OVERHEAD
  }
  let total = INTERNAL_BUFFER_BYTES + INTERNAL_REF_ARRAY_BYTES + INTERNAL_OBJECT_OVERHEAD
  for (let i = 0; i < node.count; i++) {
    total += estimateSubtreeBytes(node.children[i])
  }
  return total
}

function nextPowerOfTwo(n: number): number {
  let p = 1
  while (p < n) p <<= 1
  return p
}

export class BlockIndexTree {
  private _root: BTreeNode
  private _height = 0
  private _count = 0
  private _nextId = 1

  constructor(_initialCapacity = 64) {
    void _initialCapacity
    this._root = createLeaf()
  }

  get count(): number {
    return this._count
  }

  get scannedBytes(): number {
    return this._root.totalBytes
  }

  get totalHeight(): number {
    return this._root.totalHeight
  }

  getHeadingCount(): number {
    return this._root.headingCount
  }

  private allocateId = (): number => this._nextId++

  private locateLeaf(index: number): {
    leaf: BTreeLeaf
    localIdx: number
    byteStart: number
    utf16Start: number
  } {
    let node = this._root
    let idx = index
    let byteStart = 0
    let utf16Start = 0
    while (!node.isLeaf) {
      const cb = node.childBlocks
      const cy = node.childBytes
      const cu = node.childUtf16
      let c = 0
      const limit = node.count - 1
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        byteStart += cy[c]
        utf16Start += cu[c]
        c++
      }
      node = node.children[c]
    }
    const bl = node.byteLens
    const ul = node.utf16Lens
    for (let i = 0; i < idx; i++) {
      byteStart += bl[i]
      utf16Start += ul[i]
    }
    return { leaf: node, localIdx: idx, byteStart, utf16Start }
  }

  appendBlock(
    kind: BlockKind,
    level: number,
    byteStart: number,
    byteEnd: number,
    utf16Start: number,
    utf16End: number,
    height: number,
    rawFlags = 0,
    entryState = 0
  ): number {
    const idx = this._count
    const id = this._nextId++
    const byteLen = Math.max(0, byteEnd - byteStart)
    const utf16Len = Math.max(0, utf16End - utf16Start)
    const split = this.appendToNode(
      this._root,
      id,
      kind,
      level,
      byteLen,
      utf16Len,
      height,
      rawFlags,
      entryState
    )
    if (split) {
      const newRoot = createInternal()
      setInternalChild(newRoot, 0, this._root)
      setInternalChild(newRoot, 1, split)
      newRoot.count = 2
      recomputeInternal(newRoot)
      this._root = newRoot
      this._height++
    }
    this._count = idx + 1
    return idx
  }

  private appendToNode(
    node: BTreeNode,
    id: number,
    kind: BlockKind,
    level: number,
    byteLen: number,
    utf16Len: number,
    height: number,
    rawFlags: number,
    entryState: number
  ): BTreeNode | null {
    if (node.isLeaf) {
      if (node.count < LEAF_MAX) {
        const slot = node.count
        node.ids[slot] = id
        node.kinds[slot] = kind
        node.levels[slot] = level
        node.flags[slot] = rawFlags
        node.versions[slot] = 1
        node.entryStates[slot] = entryState
        node.byteLens[slot] = byteLen
        node.utf16Lens[slot] = utf16Len
        node.heights[slot] = height
        node.count = slot + 1
        node.totalBytes += byteLen
        node.totalUtf16 += utf16Len
        node.totalHeight += height
        if (kind === BlockKind.Heading) node.headingCount++
        return null
      }
      const right = createLeaf()
      copyLeafSlice(node, LEAF_MIN, right, 0, LEAF_MAX - LEAF_MIN)
      node.count = LEAF_MIN
      recomputeLeaf(node)
      const rSlot = LEAF_MAX - LEAF_MIN
      right.ids[rSlot] = id
      right.kinds[rSlot] = kind
      right.levels[rSlot] = level
      right.flags[rSlot] = rawFlags
      right.versions[rSlot] = 1
      right.entryStates[rSlot] = entryState
      right.byteLens[rSlot] = byteLen
      right.utf16Lens[rSlot] = utf16Len
      right.heights[rSlot] = height
      right.count = rSlot + 1
      recomputeLeaf(right)
      return right
    }

    const lastIdx = node.count - 1
    const last = node.children[lastIdx]
    const splitChild = this.appendToNode(
      last,
      id,
      kind,
      level,
      byteLen,
      utf16Len,
      height,
      rawFlags,
      entryState
    )
    setInternalChild(node, lastIdx, last)
    if (!splitChild) {
      recomputeInternal(node)
      return null
    }
    if (node.count < INTERNAL_MAX) {
      setInternalChild(node, node.count, splitChild)
      node.count++
      recomputeInternal(node)
      return null
    }
    const right = createInternal()
    copyInternalChildren(node, INTERNAL_MIN, right, 0, INTERNAL_MAX - INTERNAL_MIN)
    node.count = INTERNAL_MIN
    recomputeInternal(node)
    setInternalChild(right, INTERNAL_MAX - INTERNAL_MIN, splitChild)
    right.count = INTERNAL_MAX - INTERNAL_MIN + 1
    recomputeInternal(right)
    return right
  }

  private mutateSingleBlock(
    index: number,
    fn: (leaf: BTreeLeaf, localIdx: number) => void
  ): void {
    const stack: BTreeInternal[] = []
    const slots: number[] = []
    let node = this._root
    let idx = index
    while (!node.isLeaf) {
      const cb = node.childBlocks
      let c = 0
      const limit = node.count - 1
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        c++
      }
      stack.push(node)
      slots.push(c)
      node = node.children[c]
    }
    fn(node, idx)
    recomputeLeaf(node)
    let child: BTreeNode = node
    for (let i = stack.length - 1; i >= 0; i--) {
      const parent = stack[i]
      setInternalChild(parent, slots[i], child)
      recomputeInternal(parent)
      child = parent
    }
  }

  updateBlockClassification(
    index: number,
    kind: BlockKind,
    level: number,
    rawFlags: number,
    height?: number
  ): void {
    if (index < 0 || index >= this._count) return
    this.mutateSingleBlock(index, (leaf, slot) => {
      leaf.kinds[slot] = kind
      leaf.levels[slot] = level
      leaf.flags[slot] = rawFlags
      leaf.versions[slot]++
      if (height !== undefined) {
        leaf.heights[slot] = height
      }
    })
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
    this.mutateSingleBlock(index, (leaf, slot) => {
      leaf.kinds[slot] = kind
      leaf.levels[slot] = level
      leaf.flags[slot] = rawFlags
      leaf.byteLens[slot] = Math.max(0, byteEnd - byteStart)
      leaf.utf16Lens[slot] = Math.max(0, utf16End - utf16Start)
      leaf.heights[slot] = height
      leaf.versions[slot]++
    })
  }

  /**
   * Replace `[startIndex, startIndex + deleteCount)` with `replacements`.
   * Relative lengths in leaves shift all trailing block offsets in O(log N) with zero tail copying.
   */
  replaceRange(
    startIndex: number,
    deleteCount: number,
    replacements: readonly RawBlockRecord[],
    _tailByteDelta: number,
    _tailUtf16Delta: number
  ): void {
    void _tailByteDelta
    void _tailUtf16Delta
    const start = Math.max(0, Math.min(this._count, startIndex))
    const delEnd = Math.min(this._count, start + Math.max(0, deleteCount))
    const removed = delEnd - start
    const added = replacements.length
    if (added === 0 && removed === 0) {
      return
    }

    // Fast path 1: 1-to-1 in-place update preserving id & bumping version
    if (added === 1 && removed === 1) {
      const r = replacements[0]
      this.mutateSingleBlock(start, (leaf, slot) => {
        leaf.kinds[slot] = r.kind
        leaf.levels[slot] = r.level
        leaf.flags[slot] = r.rawFlags
        leaf.byteLens[slot] = Math.max(0, r.byteEnd - r.byteStart)
        leaf.utf16Lens[slot] = Math.max(0, r.utf16End - r.utf16Start)
        leaf.heights[slot] = r.height
        leaf.versions[slot]++
        if (r.entryState !== undefined) {
          leaf.entryStates[slot] = r.entryState
        }
      })
      return
    }

    // Fast path 2: N-to-N update preserving ids & bumping versions
    if (added === removed) {
      this.replaceSameCountRange(this._root, start, replacements, 0)
      return
    }

    // Fast path 3: small single-leaf splice (avoid split/join overhead for typical edits)
    if (this.trySingleLeafSplice(start, removed, replacements)) {
      this._count = this._count - removed + added
      return
    }

    // General path: O(log N + added) split + bulk-build + join
    const leftSplit = splitNode(this._root, start, this._height)
    const rightSplit =
      removed > 0 && leftSplit.right
        ? splitNode(leftSplit.right, removed, leftSplit.rightH)
        : { left: null, leftH: 0, right: leftSplit.right, rightH: leftSplit.rightH }

    const mid = buildBalancedTreeFromRecords(replacements, this.allocateId)
    const lm = joinOptional(leftSplit.left, leftSplit.leftH, mid.node, mid.height)
    const full = joinOptional(lm.node, lm.height, rightSplit.right, rightSplit.rightH)

    if (full.node) {
      this._root = full.node
      this._height = full.height
    } else {
      this._root = createLeaf()
      this._height = 0
    }
    this._count = this._count - removed + added
  }

  private replaceSameCountRange(
    node: BTreeNode,
    startOffset: number,
    replacements: readonly RawBlockRecord[],
    repOffset: number
  ): void {
    const total = replacements.length
    if (node.isLeaf) {
      const len = Math.min(node.count - startOffset, total - repOffset)
      for (let i = 0; i < len; i++) {
        const slot = startOffset + i
        const r = replacements[repOffset + i]
        node.kinds[slot] = r.kind
        node.levels[slot] = r.level
        node.flags[slot] = r.rawFlags
        node.byteLens[slot] = Math.max(0, r.byteEnd - r.byteStart)
        node.utf16Lens[slot] = Math.max(0, r.utf16End - r.utf16Start)
        node.heights[slot] = r.height
        node.versions[slot]++
        if (r.entryState !== undefined) {
          node.entryStates[slot] = r.entryState
        }
      }
      recomputeLeaf(node)
      return
    }

    let prefix = 0
    let remaining = total - repOffset
    let curRep = repOffset
    for (let c = 0; c < node.count && remaining > 0; c++) {
      const child = node.children[c]
      const cb = node.childBlocks[c]
      const childEnd = prefix + cb
      const rangeStart = startOffset + (curRep - repOffset)
      if (childEnd > rangeStart) {
        const localStart = Math.max(0, rangeStart - prefix)
        const take = Math.min(cb - localStart, remaining)
        this.replaceSameCountRange(child, localStart, replacements, curRep)
        setInternalChild(node, c, child)
        curRep += take
        remaining -= take
      }
      prefix = childEnd
    }
    recomputeInternal(node)
  }

  private trySingleLeafSplice(
    start: number,
    removed: number,
    replacements: readonly RawBlockRecord[]
  ): boolean {
    const added = replacements.length
    const stack: BTreeInternal[] = []
    const slots: number[] = []
    let node = this._root
    let idx = start
    while (!node.isLeaf) {
      const cb = node.childBlocks
      let c = 0
      const limit = node.count - 1
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        c++
      }
      stack.push(node)
      slots.push(c)
      node = node.children[c]
    }

    if (idx + removed > node.count) return false
    const nextLeafCount = node.count - removed + added
    const isRoot = stack.length === 0
    if (nextLeafCount > LEAF_MAX) return false
    if (!isRoot && nextLeafCount < LEAF_MIN) return false

    const tailStart = idx + removed
    const tailDest = idx + added
    if (tailStart < node.count && tailStart !== tailDest) {
      shiftLeafRight(node, tailStart, tailDest, node.count)
    }
    for (let i = 0; i < added; i++) {
      const slot = idx + i
      const r = replacements[i]
      node.ids[slot] = this._nextId++
      node.kinds[slot] = r.kind
      node.levels[slot] = r.level
      node.flags[slot] = r.rawFlags
      node.versions[slot] = 1
      node.entryStates[slot] = r.entryState ?? 0
      node.byteLens[slot] = Math.max(0, r.byteEnd - r.byteStart)
      node.utf16Lens[slot] = Math.max(0, r.utf16End - r.utf16Start)
      node.heights[slot] = r.height
    }
    node.count = nextLeafCount
    recomputeLeaf(node)

    let child: BTreeNode = node
    for (let i = stack.length - 1; i >= 0; i--) {
      const parent = stack[i]
      setInternalChild(parent, slots[i], child)
      recomputeInternal(parent)
      child = parent
    }
    return true
  }

  getBlock(index: number): BlockEntry {
    const { leaf, localIdx, byteStart, utf16Start } = this.locateLeaf(index)
    const kind = leaf.kinds[localIdx] as BlockKind
    const rawFlags = leaf.flags[localIdx]
    const subtype = unpackBlockSubtype(rawFlags)
    return {
      id: leaf.ids[localIdx],
      index,
      kind,
      level: leaf.levels[localIdx],
      flags: unpackBlockFlags(rawFlags),
      rawFlags,
      quoteDepth: kind === BlockKind.BlockQuote ? subtype : 0,
      calloutType: kind === BlockKind.Callout ? (subtype as CalloutType) : CalloutType.None,
      indent: unpackBlockIndent(rawFlags),
      version: leaf.versions[localIdx],
      byteStart,
      byteEnd: byteStart + leaf.byteLens[localIdx],
      utf16Start,
      utf16End: utf16Start + leaf.utf16Lens[localIdx],
      height: leaf.heights[localIdx]
    }
  }

  getBlockId(index: number): number {
    if (index < 0 || index >= this._count) return 0
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.ids[localIdx]
  }

  getBlockKind(index: number): BlockKind {
    if (index < 0 || index >= this._count) return BlockKind.Blank
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.kinds[localIdx] as BlockKind
  }

  getBlockLevel(index: number): number {
    if (index < 0 || index >= this._count) return 0
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.levels[localIdx]
  }

  getBlockHeight(index: number): number {
    if (index < 0 || index >= this._count) return 0
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.heights[localIdx]
  }

  getBlockByteStart(index: number): number {
    if (index < 0 || index >= this._count) return this._root.totalBytes
    return this.locateLeaf(index).byteStart
  }

  getBlockByteEnd(index: number): number {
    if (index < 0 || index >= this._count) return this._root.totalBytes
    const { leaf, localIdx, byteStart } = this.locateLeaf(index)
    return byteStart + leaf.byteLens[localIdx]
  }

  getBlockUtf16Start(index: number): number {
    if (index < 0 || index >= this._count) return this._root.totalUtf16
    return this.locateLeaf(index).utf16Start
  }

  getBlockUtf16End(index: number): number {
    if (index < 0 || index >= this._count) return this._root.totalUtf16
    const { leaf, localIdx, utf16Start } = this.locateLeaf(index)
    return utf16Start + leaf.utf16Lens[localIdx]
  }

  getEntryState(index: number): number {
    if (index < 0 || index >= this._count) return 0
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.entryStates[localIdx]
  }

  setEntryState(index: number, packed: number): void {
    if (index < 0 || index >= this._count) return
    let node = this._root
    let idx = index
    while (!node.isLeaf) {
      const cb = node.childBlocks
      let c = 0
      const limit = node.count - 1
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        c++
      }
      node = node.children[c]
    }
    node.entryStates[idx] = packed
  }

  getBlockRawFlags(index: number): number {
    if (index < 0 || index >= this._count) return 0
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.flags[localIdx]
  }

  getBlockVersion(index: number): number {
    if (index < 0 || index >= this._count) return 0
    const { leaf, localIdx } = this.locateLeaf(index)
    return leaf.versions[localIdx]
  }

  setBlockFlags(index: number, rawFlags: number): void {
    if (index < 0 || index >= this._count) return
    let node = this._root
    let idx = index
    while (!node.isLeaf) {
      const cb = node.childBlocks
      let c = 0
      const limit = node.count - 1
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        c++
      }
      node = node.children[c]
    }
    if (node.flags[idx] !== rawFlags) {
      node.flags[idx] = rawFlags
      node.versions[idx]++
    }
  }

  bumpBlockVersion(index: number): number {
    if (index < 0 || index >= this._count) return 0
    let node = this._root
    let idx = index
    while (!node.isLeaf) {
      const cb = node.childBlocks
      let c = 0
      const limit = node.count - 1
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        c++
      }
      node = node.children[c]
    }
    return ++node.versions[idx]
  }

  forEachHeadingInRange(startIdx: number, endIdx: number, cb: (blockIndex: number) => void): void {
    if (this._root.headingCount === 0 || this._count === 0) return
    const lo = Math.max(0, startIdx)
    const hi = Math.min(this._count, endIdx)
    if (lo >= hi) return
    this.visitHeadings(this._root, 0, lo, hi, cb)
  }

  private visitHeadings(
    node: BTreeNode,
    nodeStart: number,
    lo: number,
    hi: number,
    cb: (blockIndex: number) => void
  ): void {
    if (node.headingCount === 0) return
    if (node.isLeaf) {
      const from = lo > nodeStart ? lo - nodeStart : 0
      const to = hi < nodeStart + node.count ? hi - nodeStart : node.count
      const ks = node.kinds
      for (let i = from; i < to; i++) {
        if (ks[i] === BlockKind.Heading) {
          cb(nodeStart + i)
        }
      }
      return
    }
    let pos = nodeStart
    const n = node.count
    const cBlocks = node.childBlocks
    const cHeadings = node.childHeadings
    for (let c = 0; c < n; c++) {
      const childLen = cBlocks[c]
      const childEnd = pos + childLen
      if (childEnd > lo && pos < hi && cHeadings[c] > 0) {
        this.visitHeadings(node.children[c], pos, lo, hi, cb)
      }
      if (childEnd >= hi) break
      pos = childEnd
    }
  }

  findBlockAtY(y: number): number {
    if (this._count === 0 || y <= 0) return 0
    if (y >= this._root.totalHeight) return this._count - 1
    let node = this._root
    let remaining = y
    let blockIdx = 0
    while (!node.isLeaf) {
      const ch = node.childHeights
      const cb = node.childBlocks
      const limit = node.count - 1
      let c = 0
      while (c < limit && ch[c] <= remaining) {
        remaining -= ch[c]
        blockIdx += cb[c]
        c++
      }
      node = node.children[c]
    }
    const hs = node.heights
    const limit = node.count - 1
    let i = 0
    while (i < limit && hs[i] <= remaining) {
      remaining -= hs[i]
      blockIdx++
      i++
    }
    return blockIdx
  }

  findBlockAtByte(byteOffset: number): number {
    if (this._count === 0) return 0
    if (byteOffset >= this._root.totalBytes) return this._count - 1
    let node = this._root
    let remaining = byteOffset
    let blockIdx = 0
    while (!node.isLeaf) {
      const cy = node.childBytes
      const cb = node.childBlocks
      const limit = node.count - 1
      let c = 0
      while (c < limit && cy[c] <= remaining) {
        remaining -= cy[c]
        blockIdx += cb[c]
        c++
      }
      node = node.children[c]
    }
    const bl = node.byteLens
    const limit = node.count - 1
    let i = 0
    while (i < limit && bl[i] <= remaining) {
      remaining -= bl[i]
      blockIdx++
      i++
    }
    return blockIdx
  }

  findBlockAtUtf16(utf16Offset: number): number {
    if (this._count === 0) return 0
    if (utf16Offset >= this._root.totalUtf16) return this._count - 1
    let node = this._root
    let remaining = utf16Offset
    let blockIdx = 0
    while (!node.isLeaf) {
      const cu = node.childUtf16
      const cb = node.childBlocks
      const limit = node.count - 1
      let c = 0
      while (c < limit && cu[c] <= remaining) {
        remaining -= cu[c]
        blockIdx += cb[c]
        c++
      }
      node = node.children[c]
    }
    const ul = node.utf16Lens
    const limit = node.count - 1
    let i = 0
    while (i < limit && ul[i] <= remaining) {
      remaining -= ul[i]
      blockIdx++
      i++
    }
    return blockIdx
  }

  setBlockHeight(index: number, height: number): void {
    if (index < 0 || index >= this._count) return
    this.mutateSingleBlock(index, (leaf, slot) => {
      leaf.heights[slot] = height
    })
  }

  getBlockOffsetY(index: number): number {
    if (index <= 0 || this._count === 0) return 0
    if (index >= this._count) return this._root.totalHeight
    let node = this._root
    let idx = index
    let y = 0
    while (!node.isLeaf) {
      const cb = node.childBlocks
      const ch = node.childHeights
      const limit = node.count - 1
      let c = 0
      while (c < limit && idx >= cb[c]) {
        idx -= cb[c]
        y += ch[c]
        c++
      }
      node = node.children[c]
    }
    const hs = node.heights
    for (let i = 0; i < idx; i++) {
      y += hs[i]
    }
    return y
  }

  /**
   * O(log N) relative length delta applied directly to the edited block leaf
   * and propagated up the spine. All subsequent block offsets shift automatically.
   */
  applyEditDelta(blockIndex: number, byteDelta: number, utf16Delta: number): void {
    if (blockIndex < 0 || blockIndex >= this._count) return
    if (byteDelta === 0 && utf16Delta === 0) return
    this.mutateSingleBlock(blockIndex, (leaf, slot) => {
      leaf.byteLens[slot] = Math.max(0, leaf.byteLens[slot] + byteDelta)
      leaf.utf16Lens[slot] = Math.max(0, leaf.utf16Lens[slot] + utf16Delta)
      leaf.versions[slot]++
    })
  }

  private collectHeightsInto(node: BTreeNode, out: Float64Array, offset: number): number {
    if (node.isLeaf) {
      out.set(node.heights.subarray(0, node.count), offset)
      return offset + node.count
    }
    let pos = offset
    for (let c = 0; c < node.count; c++) {
      pos = this.collectHeightsInto(node.children[c], out, pos)
    }
    return pos
  }

  snapshot(docVersion: number, scannedBytes: number, complete: boolean): BlockIndexSnapshot {
    const cap = nextPowerOfTwo(Math.max(4, this._count))
    const flatHeights = new Float64Array(cap)
    if (this._count > 0) {
      this.collectHeightsInto(this._root, flatHeights, 0)
    }
    const prefixData = new Float64Array(cap + 1)
    for (let i = 1; i <= this._count; i++) {
      prefixData[i] += flatHeights[i - 1]
      const parent = i + (i & -i)
      if (parent <= cap) {
        prefixData[parent] += prefixData[i]
      }
    }
    const heights: FenwickHeightSnapshot = {
      length: this._count,
      totalHeight: this._root.totalHeight,
      prefixData,
      heights: flatHeights
    }
    const estimatedBytes = estimateSubtreeBytes(this._root)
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
