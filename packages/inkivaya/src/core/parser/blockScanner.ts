import { type PieceBTree } from '../buffer/pieceTree'
import { measureUtf8Range } from '../buffer/utf8'
import { BlockIndexTree, BlockKind } from '../index/blockTree'

export const DEFAULT_INITIAL_SCAN_BYTES = 48 * 1024

export interface ScanProgress {
  readonly scannedBytes: number
  readonly blockCount: number
  readonly complete: boolean
  readonly cursorByte: number
  readonly inFence: boolean
}

const HEADING_HEIGHTS = [0, 44, 38, 32, 28, 26, 24]
const measureScratch = new Uint32Array(2)

function estimateHeight(kind: BlockKind, level: number, byteLen: number): number {
  switch (kind) {
    case BlockKind.Heading:
      return HEADING_HEIGHTS[level] ?? 28
    case BlockKind.Blank:
      return 12
    case BlockKind.ThematicBreak:
      return 24
    case BlockKind.Code:
      return 22
    case BlockKind.Table:
      return 34
    default: {
      // Rough line estimate without layout: ~72 bytes/line average for mixed CJK/ASCII
      const lines = Math.max(1, Math.ceil(byteLen / 72))
      return lines * 26
    }
  }
}

export class LazyBlockScanner {
  private readonly _index: BlockIndexTree
  private _cursorByte = 0
  private _cursorUtf16 = 0
  private _inFence = false
  private _fenceChar = 0
  private _fenceLen = 0
  private _complete = false

  constructor(index?: BlockIndexTree) {
    this._index = index ?? new BlockIndexTree(128)
  }

  get index(): BlockIndexTree {
    return this._index
  }

  get progress(): ScanProgress {
    return {
      scannedBytes: this._cursorByte,
      blockCount: this._index.count,
      complete: this._complete,
      cursorByte: this._cursorByte,
      inFence: this._inFence
    }
  }

  scanInitialSync(tree: PieceBTree, maxBytes = DEFAULT_INITIAL_SCAN_BYTES): ScanProgress {
    return this.scanRange(tree, maxBytes, Infinity)
  }

  scanTailSlice(tree: PieceBTree, budgetMs = 4, maxBytes = 64 * 1024): ScanProgress {
    if (this._complete) return this.progress
    const deadline = performance.now() + budgetMs
    return this.scanRange(tree, maxBytes, deadline)
  }

  private scanRange(tree: PieceBTree, maxBytes: number, deadline: number): ScanProgress {
    const docLen = tree.byteLength
    if (docLen === 0) {
      this._complete = true
      return this.progress
    }

    const startByte = this._cursorByte
    if (startByte >= docLen) {
      this._complete = true
      return this.progress
    }

    const targetEnd = Math.min(docLen, startByte + maxBytes)
    let lineBuf = new Uint8Array(256)
    let lineLen = 0
    let lineStartByte = startByte
    let lineStartUtf16 = this._cursorUtf16

    const flushLine = (contentEndByte: number, totalEndByte: number): void => {
      // Trim trailing \r from CRLF lines for classification while keeping raw byte bounds intact
      let trimmedEnd = lineLen
      if (trimmedEnd > 0 && lineBuf[trimmedEnd - 1] === 0x0d) trimmedEnd--

      let kind = BlockKind.Paragraph
      let level = 0

      // Skip up to 3 leading spaces (CommonMark indentation rule)
      let pos = 0
      while (pos < trimmedEnd && pos < 3 && lineBuf[pos] === 0x20) pos++

      if (this._inFence) {
        kind = BlockKind.Code
        // Check closing fence
        if (pos < trimmedEnd && lineBuf[pos] === this._fenceChar) {
          let run = 0
          while (pos + run < trimmedEnd && lineBuf[pos + run] === this._fenceChar) run++
          let restBlank = true
          for (let k = pos + run; k < trimmedEnd; k++) {
            const c = lineBuf[k]
            if (c !== 0x20 && c !== 0x09) {
              restBlank = false
              break
            }
          }
          if (run >= this._fenceLen && restBlank) {
            this._inFence = false
            this._fenceChar = 0
            this._fenceLen = 0
          }
        }
      } else if (pos >= trimmedEnd) {
        kind = BlockKind.Blank
      } else {
        const ch = lineBuf[pos]
        if (ch === 0x60 || ch === 0x7e) {
          // Fenced code opening: ``` or ~~~
          let run = 0
          while (pos + run < trimmedEnd && lineBuf[pos + run] === ch) run++
          if (run >= 3) {
            kind = BlockKind.Code
            level = run
            this._inFence = true
            this._fenceChar = ch
            this._fenceLen = run
          }
        } else if (ch === 0x23) {
          // ATX Heading
          let run = 0
          while (pos + run < trimmedEnd && run <= 6 && lineBuf[pos + run] === 0x23) run++
          if (
            run >= 1 &&
            run <= 6 &&
            (pos + run === trimmedEnd || lineBuf[pos + run] === 0x20 || lineBuf[pos + run] === 0x09)
          ) {
            kind = BlockKind.Heading
            level = run
          }
        } else if (ch === 0x3e) {
          kind = BlockKind.BlockQuote
        } else if (ch === 0x7c) {
          kind = BlockKind.Table
        } else if (ch === 0x2d || ch === 0x2a || ch === 0x5f) {
          // Thematic break or unordered list item
          if (pos + 1 < trimmedEnd && (lineBuf[pos + 1] === 0x20 || lineBuf[pos + 1] === 0x09) && ch !== 0x5f) {
            kind = BlockKind.ListItem
          } else {
            let count = 0
            let valid = true
            for (let k = pos; k < trimmedEnd; k++) {
              const c = lineBuf[k]
              if (c === ch) count++
              else if (c !== 0x20 && c !== 0x09) {
                valid = false
                break
              }
            }
            if (valid && count >= 3) {
              kind = BlockKind.ThematicBreak
            }
          }
        } else if (ch === 0x2b && pos + 1 < trimmedEnd && lineBuf[pos + 1] === 0x20) {
          kind = BlockKind.ListItem
        } else if (ch >= 0x30 && ch <= 0x39) {
          let k = pos
          while (k < trimmedEnd && lineBuf[k] >= 0x30 && lineBuf[k] <= 0x39) k++
          if (
            k > pos &&
            k + 1 < trimmedEnd &&
            (lineBuf[k] === 0x2e || lineBuf[k] === 0x29) &&
            (lineBuf[k + 1] === 0x20 || lineBuf[k + 1] === 0x09)
          ) {
            kind = BlockKind.ListItem
          }
        }
      }

      const lineByteLen = totalEndByte - lineStartByte
      const lineUtf16 = measureUtf8Range(lineBuf, 0, lineLen, measureScratch)[0]
      const hasLf = totalEndByte > contentEndByte ? 1 : 0
      const blockUtf16End = lineStartUtf16 + lineUtf16 + hasLf
      this._index.appendBlock(
        kind,
        level,
        lineStartByte,
        totalEndByte,
        lineStartUtf16,
        blockUtf16End,
        estimateHeight(kind, level, lineByteLen)
      )

      lineStartByte = totalEndByte
      lineStartUtf16 = blockUtf16End
      lineLen = 0
    }

    let docCursor = startByte
    let stoppedEarly = false

    tree.forEachChunk(startByte, docLen, (buf, s, e) => {
      for (let i = s; i < e; i++) {
        const b = buf[i]
        docCursor++
        if (b === 0x0a) {
          flushLine(docCursor - 1, docCursor)
          if (docCursor >= targetEnd || (deadline !== Infinity && (docCursor & 0xfff) === 0 && performance.now() >= deadline)) {
            stoppedEarly = true
            return false
          }
        } else {
          if (lineLen >= lineBuf.length) {
            const next = new Uint8Array(lineBuf.length * 2)
            next.set(lineBuf)
            lineBuf = next
          }
          lineBuf[lineLen++] = b
        }
      }
      return true
    })

    if (!stoppedEarly && lineLen > 0) {
      flushLine(docCursor, docCursor)
    }

    this._cursorByte = lineStartByte
    this._cursorUtf16 = lineStartUtf16
    this._complete = this._cursorByte >= docLen
    return this.progress
  }
}
