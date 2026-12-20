import type { PieceBTree } from '../buffer/pieceTree'
import { sharedTextDecoder } from '../buffer/utf8'
import { BlockFlag, BlockKind, type BlockIndexTree } from './blockTree'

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
  const blk = index.getBlock(blockIndex)
  if (blk.kind !== BlockKind.Heading || (blk.flags & BlockFlag.SetextHeading) === 0) {
    return false
  }
  const prev = index.getBlock(blockIndex - 1)
  if (prev.kind !== BlockKind.Heading || (prev.flags & BlockFlag.SetextHeading) === 0) {
    return false
  }
  if (prev.level !== blk.level) return false
  const raw = sharedTextDecoder.decode(tree.readSlice(blk.byteStart, blk.byteEnd))
  return isSetextUnderlineText(raw)
}

export function extractHeadingTitle(raw: string, flags: BlockFlag): string {
  if ((flags & BlockFlag.SetextHeading) !== 0) {
    return raw.replace(/\r?\n$/, '')
  }
  return stripHeadingPrefix(raw)
}

/**
 * Incremental heading index backed by `BlockIndexTree` + Fenwick heights.
 * - Maintains headings sorted by `blockIndex` so `findActiveHeadingAtY(scrollTop)`
 *   runs in strict `O(log H)` binary search without scanning every block.
 * - Single-block edits patch only the affected heading slot (`O(log H)` lookup),
 *   skipping full-document rescans and returning `false` when the outline is unchanged.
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
    const blk = index.getBlock(blockIndex)
    if (blk.kind !== BlockKind.Heading) return null
    if (isSetextUnderlineCompanion(index, tree, blockIndex)) return null
    const raw = sharedTextDecoder.decode(tree.readSlice(blk.byteStart, blk.byteEnd))
    const content = extractHeadingTitle(raw, blk.flags)
    return {
      blockIndex,
      blockId: blk.id,
      content,
      lvl: blk.level,
      slug: slugifyHeading(content)
    }
  }

  rebuild(index: BlockIndexTree, tree: PieceBTree, docVersion: number): boolean {
    const next: InternalOutlineEntry[] = []
    const total = index.count
    for (let i = 0; i < total; i++) {
      const blk = index.getBlock(i)
      if (blk.kind === BlockKind.Heading) {
        if (isSetextUnderlineCompanion(index, tree, i)) continue
        const raw = sharedTextDecoder.decode(tree.readSlice(blk.byteStart, blk.byteEnd))
        const content = extractHeadingTitle(raw, blk.flags)
        next.push({
          blockIndex: i,
          blockId: blk.id,
          content,
          lvl: blk.level,
          slug: slugifyHeading(content)
        })
      }
    }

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
      const nextBlk = index.getBlock(blockIndex + 1)
      if (nextBlk.kind === BlockKind.Heading && (nextBlk.flags & BlockFlag.SetextHeading) !== 0) {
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
