import type { PieceBTree } from '../buffer/pieceTree'
import { sharedTextDecoder } from '../buffer/utf8'
import { BlockFlag, BlockKind, unpackBlockFlags, type BlockIndexTree } from './blockTree'

export interface ActiveOutlineHeading {
  readonly blockIndex: number
  readonly slug: string
  readonly lvl: number
  readonly offsetY: number
}

export interface OutlineHeadingEntry {
  readonly content: string
  readonly lvl: number
  readonly slug: string
  readonly blockIndex: number
}

interface InternalOutlineEntry {
  blockIndex: number
  blockId: number
  content: string
  lvl: number
  slug: string
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
}

export function stripHeadingPrefix(raw: string): string {
  let i = 0
  while (i < raw.length && raw[i] === ' ') i++
  while (i < raw.length && raw[i] === '#') i++
  while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++
  return raw.slice(i).replace(/\r?\n$/, '')
}

/**
 * Returns true if raw line text matches a Setext heading underline (`===` / `---`).
 */
export function isSetextUnderlineText(raw: string): boolean {
  const line = raw.replace(/\r?\n$/, '')
  return /^ {0,3}(?:=+|-+)[ \t]*$/.test(line)
}

/**
 * Returns true if `blockIndex` is the Setext underline companion block immediately
 * following a promoted Setext heading text block of the same level.
 */
export function isSetextUnderlineCompanion(
  index: BlockIndexTree,
  tree: PieceBTree,
  blockIndex: number
): boolean {
  if (blockIndex <= 0 || blockIndex >= index.count) return false
  if (index.getBlockKind(blockIndex) !== BlockKind.Heading) return false
  if ((unpackBlockFlags(index.getBlockRawFlags(blockIndex)) & BlockFlag.SetextHeading) === 0) {
    return false
  }
  if (index.getBlockKind(blockIndex - 1) !== BlockKind.Heading) return false
  if ((unpackBlockFlags(index.getBlockRawFlags(blockIndex - 1)) & BlockFlag.SetextHeading) === 0) {
    return false
  }
  if (index.getBlockLevel(blockIndex - 1) !== index.getBlockLevel(blockIndex)) return false
  const raw = sharedTextDecoder.decode(
    tree.readSlice(index.getBlockByteStart(blockIndex), index.getBlockByteEnd(blockIndex))
  )
  return isSetextUnderlineText(raw)
}

/**
 * O(L) linear stripper removing paired inline Markdown delimiters (`**`, `__`, `*`,
 * `~~`, `==`, backticks) and link syntax (`[label](url)` -> `label`) from heading text.
 */
export function stripInlineMarkdownMarkers(input: string): string {
  const len = input.length
  if (len === 0) return ''
  const drop = new Uint8Array(len)
  const openTwo: Record<string, number[]> = { '**': [], __: [], '~~': [], '==': [] }
  const openStar: number[] = []
  let i = 0
  while (i < len) {
    const ch = input[i]
    if (ch === '`') {
      const close = input.indexOf('`', i + 1)
      if (close > i) {
        drop[i] = 1
        drop[close] = 1
        i = close + 1
        continue
      }
      i++
      continue
    }
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1)
      if (closeBracket > i && closeBracket + 1 < len && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2)
        if (closeParen > closeBracket + 1) {
          drop[i] = 1
          for (let k = closeBracket; k <= closeParen; k++) drop[k] = 1
          i = closeParen + 1
          continue
        }
      }
      i++
      continue
    }
    const two = i + 1 < len ? input[i] + input[i + 1] : ''
    if (two === '**' || two === '__' || two === '~~' || two === '==') {
      const stack = openTwo[two]
      if (stack.length > 0) {
        const start = stack.pop()!
        drop[start] = 1
        drop[start + 1] = 1
        drop[i] = 1
        drop[i + 1] = 1
      } else {
        stack.push(i)
      }
      i += 2
      continue
    }
    if (ch === '*') {
      if (openStar.length > 0) {
        const start = openStar.pop()!
        drop[start] = 1
        drop[i] = 1
      } else {
        openStar.push(i)
      }
      i++
      continue
    }
    i++
  }
  let out = ''
  for (let k = 0; k < len; k++) {
    if (drop[k] === 0) out += input[k]
  }
  return out
}

export function extractHeadingTitle(raw: string, flags: BlockFlag): string {
  const base = (flags & BlockFlag.SetextHeading) !== 0
    ? raw.replace(/\r?\n$/, '')
    : stripHeadingPrefix(raw)
  return stripInlineMarkdownMarkers(base)
}

/**
 * Incremental heading index backed by `BlockIndexTree` B-Tree prefix sums.
 * - Maintains headings sorted by `blockIndex` so `findActiveHeadingAtY(scrollTop)`
 *   runs in strict `O(log H)` binary search without scanning every block.
 * - Range and single-block edits patch only affected heading slots using `headingCount`
 *   subtree pruning, shifting tail `blockIndex` values in place without full rebuilds.
 */
export class OutlineIndex {
  private _entries: InternalOutlineEntry[] = []
  private _synced = false
  private _docVersion = -1
  private _blockCount = -1
  private _scannedBytes = -1
  private _revision = 0

  get count(): number {
    return this._entries.length
  }

  get revision(): number {
    return this._revision
  }

  get synced(): boolean {
    return this._synced
  }

  reset(): void {
    this._entries = []
    this._synced = false
    this._docVersion = -1
    this._blockCount = -1
    this._scannedBytes = -1
    this._revision += 1
  }

  invalidate(): void {
    this._synced = false
  }

  isSynced(index: BlockIndexTree, docVersion: number): boolean {
    return (
      this._synced &&
      this._docVersion === docVersion &&
      this._blockCount === index.count &&
      this._scannedBytes === index.scannedBytes
    )
  }

  private lowerBoundByBlockIndex(blockIndex: number): number {
    let lo = 0
    let hi = this._entries.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this._entries[mid].blockIndex < blockIndex) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  private readHeadingEntry(
    index: BlockIndexTree,
    tree: PieceBTree,
    blockIndex: number
  ): InternalOutlineEntry | null {
    if (blockIndex < 0 || blockIndex >= index.count) return null
    if (index.getBlockKind(blockIndex) !== BlockKind.Heading) return null
    if (isSetextUnderlineCompanion(index, tree, blockIndex)) return null
    const flags = unpackBlockFlags(index.getBlockRawFlags(blockIndex))
    const raw = sharedTextDecoder.decode(
      tree.readSlice(index.getBlockByteStart(blockIndex), index.getBlockByteEnd(blockIndex))
    )
    const content = extractHeadingTitle(raw, flags)
    return {
      blockIndex,
      blockId: index.getBlockId(blockIndex),
      content,
      lvl: index.getBlockLevel(blockIndex),
      slug: slugifyHeading(content)
    }
  }

  rebuild(index: BlockIndexTree, tree: PieceBTree, docVersion: number): boolean {
    const next: InternalOutlineEntry[] = []
    index.forEachHeadingInRange(0, index.count, (i) => {
      if (isSetextUnderlineCompanion(index, tree, i)) return
      const flags = unpackBlockFlags(index.getBlockRawFlags(i))
      const raw = sharedTextDecoder.decode(
        tree.readSlice(index.getBlockByteStart(i), index.getBlockByteEnd(i))
      )
      const content = extractHeadingTitle(raw, flags)
      next.push({
        blockIndex: i,
        blockId: index.getBlockId(i),
        content,
        lvl: index.getBlockLevel(i),
        slug: slugifyHeading(content)
      })
    })

    let changed = next.length !== this._entries.length
    if (!changed) {
      for (let i = 0; i < next.length; i++) {
        const a = next[i]
        const b = this._entries[i]
        if (
          a.blockIndex !== b.blockIndex ||
          a.lvl !== b.lvl ||
          a.slug !== b.slug ||
          a.content !== b.content
        ) {
          changed = true
          break
        }
      }
    }

    this._entries = next
    this._synced = true
    this._docVersion = docVersion
    this._blockCount = index.count
    this._scannedBytes = index.scannedBytes
    if (changed) {
      this._revision += 1
    }
    return changed
  }

  ensureSynced(index: BlockIndexTree, tree: PieceBTree, docVersion: number): boolean {
    if (this.isSynced(index, docVersion)) return false
    return this.rebuild(index, tree, docVersion)
  }

  private patchBlockSlot(index: BlockIndexTree, tree: PieceBTree, blockIndex: number): boolean {
    const pos = this.lowerBoundByBlockIndex(blockIndex)
    const existing = pos < this._entries.length && this._entries[pos].blockIndex === blockIndex
      ? this._entries[pos]
      : null
    const nextEntry = this.readHeadingEntry(index, tree, blockIndex)

    if (!existing && !nextEntry) {
      return false
    }
    if (existing && !nextEntry) {
      this._entries.splice(pos, 1)
      return true
    }
    if (!existing && nextEntry) {
      this._entries.splice(pos, 0, nextEntry)
      return true
    }

    if (
      existing!.lvl === nextEntry!.lvl &&
      existing!.slug === nextEntry!.slug &&
      existing!.content === nextEntry!.content &&
      existing!.blockId === nextEntry!.blockId
    ) {
      return false
    }

    this._entries[pos] = nextEntry!
    return true
  }

  /**
   * Incrementally patch headings after replacing `[startBlock, startBlock + deletedCount)`
   * with `insertedCount` blocks. Only rescans the edited range (plus adjacent Setext
   * companion blocks) via B-Tree `headingCount` pruning and shifts tail indices in place.
   */
  patchRange(
    index: BlockIndexTree,
    tree: PieceBTree,
    startBlock: number,
    deletedCount: number,
    insertedCount: number,
    docVersion: number
  ): boolean {
    const del = Math.max(0, deletedCount)
    const ins = Math.max(0, insertedCount)
    if (!this._synced || this._blockCount - del + ins !== index.count) {
      return this.rebuild(index, tree, docVersion)
    }
    if (startBlock < 0 || startBlock > this._blockCount) {
      return this.rebuild(index, tree, docVersion)
    }

    const delta = ins - del
    const oldEnd = startBlock + del
    const newEnd = startBlock + ins

    let winStart = startBlock
    if (
      winStart > 0 &&
      index.getBlockKind(winStart - 1) === BlockKind.Heading &&
      (unpackBlockFlags(index.getBlockRawFlags(winStart - 1)) & BlockFlag.SetextHeading) !== 0
    ) {
      winStart -= 1
    }

    let winOldEnd = oldEnd
    let winNewEnd = newEnd
    if (
      winNewEnd < index.count &&
      index.getBlockKind(winNewEnd) === BlockKind.Heading &&
      (unpackBlockFlags(index.getBlockRawFlags(winNewEnd)) & BlockFlag.SetextHeading) !== 0
    ) {
      winOldEnd += 1
      winNewEnd += 1
    }

    const removeStart = this.lowerBoundByBlockIndex(winStart)
    const removeEnd = this.lowerBoundByBlockIndex(winOldEnd)
    const oldCount = removeEnd - removeStart

    const nextSlice: InternalOutlineEntry[] = []
    index.forEachHeadingInRange(winStart, winNewEnd, (bi) => {
      if (isSetextUnderlineCompanion(index, tree, bi)) return
      const flags = unpackBlockFlags(index.getBlockRawFlags(bi))
      const raw = sharedTextDecoder.decode(
        tree.readSlice(index.getBlockByteStart(bi), index.getBlockByteEnd(bi))
      )
      const content = extractHeadingTitle(raw, flags)
      nextSlice.push({
        blockIndex: bi,
        blockId: index.getBlockId(bi),
        content,
        lvl: index.getBlockLevel(bi),
        slug: slugifyHeading(content)
      })
    })

    let changed = delta !== 0 && removeEnd < this._entries.length
    if (!changed) {
      changed = nextSlice.length !== oldCount
    }
    if (!changed) {
      for (let i = 0; i < nextSlice.length; i++) {
        const a = nextSlice[i]
        const b = this._entries[removeStart + i]
        if (
          a.blockIndex !== b.blockIndex ||
          a.lvl !== b.lvl ||
          a.slug !== b.slug ||
          a.content !== b.content ||
          a.blockId !== b.blockId
        ) {
          changed = true
          break
        }
      }
    }

    if (delta !== 0) {
      for (let i = removeEnd; i < this._entries.length; i++) {
        this._entries[i].blockIndex += delta
      }
    }

    if (oldCount > 0 || nextSlice.length > 0) {
      this._entries.splice(removeStart, oldCount, ...nextSlice)
    }

    this._docVersion = docVersion
    this._blockCount = index.count
    this._scannedBytes = index.scannedBytes
    if (changed) {
      this._revision += 1
    }
    return changed
  }

  /**
   * Incrementally update a single block in the sorted heading list.
   * Returns `true` iff the observable outline snapshot changed.
   */
  patchSingleBlock(
    index: BlockIndexTree,
    tree: PieceBTree,
    blockIndex: number,
    docVersion: number
  ): boolean {
    if (!this._synced || this._blockCount !== index.count) {
      return this.rebuild(index, tree, docVersion)
    }
    if (blockIndex < 0 || blockIndex >= index.count) {
      return this.rebuild(index, tree, docVersion)
    }

    let changed = this.patchBlockSlot(index, tree, blockIndex)
    if (blockIndex + 1 < index.count) {
      if (
        index.getBlockKind(blockIndex + 1) === BlockKind.Heading &&
        (unpackBlockFlags(index.getBlockRawFlags(blockIndex + 1)) & BlockFlag.SetextHeading) !== 0
      ) {
        if (this.patchBlockSlot(index, tree, blockIndex + 1)) {
          changed = true
        }
      }
    }

    this._docVersion = docVersion
    this._blockCount = index.count
    this._scannedBytes = index.scannedBytes
    if (changed) {
      this._revision += 1
    }
    return changed
  }

  /**
   * O(log H) binary search returning the last heading whose vertical offset
   * satisfies `offsetY <= scrollTop + 1`, or `null` if none applies.
   */
  findActiveHeadingAtY(index: BlockIndexTree, scrollTop: number): ActiveOutlineHeading | null {
    const len = this._entries.length
    if (len === 0) return null

    const target = scrollTop + 1
    let lo = 0
    let hi = len - 1
    let found = -1

    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const entry = this._entries[mid]
      const offsetY = index.getBlockOffsetY(entry.blockIndex)
      if (offsetY <= target) {
        found = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    if (found < 0) return null
    const active = this._entries[found]
    return {
      blockIndex: active.blockIndex,
      slug: active.slug,
      lvl: active.lvl,
      offsetY: index.getBlockOffsetY(active.blockIndex)
    }
  }

  getSnapshot(): OutlineHeadingEntry[] {
    return this._entries.map((e) => ({
      content: e.content,
      lvl: e.lvl,
      slug: e.slug,
      blockIndex: e.blockIndex
    }))
  }
}
