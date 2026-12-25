import { type ImmutableDocumentSnapshot, type PieceTreeNode } from '../buffer/pieceTree'
import { measureUtf8Range, sharedTextDecoder, sharedTextEncoder } from '../buffer/utf8'

export interface BufferSearchOptions {
  readonly query: string
  readonly caseSensitive?: boolean
  readonly wholeWord?: boolean
  readonly regexp?: boolean
  readonly maxHits?: number
  readonly priorityByteRange?: readonly [start: number, end: number]
}

export interface SearchHit {
  readonly byteStart: number
  readonly byteEnd: number
  readonly utf16Start: number
  readonly utf16End: number
  readonly blockIndex: number
}

export interface BufferSearchScanner {
  step(budgetMs: number): { hits: SearchHit[]; done: boolean; totalMatched: number }
  cancel(): void
}

export interface BufferSearchEngine {
  searchImmediate(snapshot: ImmutableDocumentSnapshot, opts: BufferSearchOptions): SearchHit[]
  createScanner(snapshot: ImmutableDocumentSnapshot, opts: BufferSearchOptions): BufferSearchScanner
}

function toAsciiLower(b: number): number {
  return b >= 0x41 && b <= 0x5a ? b + 32 : b
}

export const DEFAULT_MAX_SEARCH_HITS = 10_000
const MAX_REGEX_PATTERN_LENGTH = 1024
const REGEX_TIME_BUDGET_MS = 500
const UNICODE_WORD_CHAR_RE = /[\p{L}\p{N}_]/u

function isWordByte(b: number): boolean {
  return (
    (b >= 0x30 && b <= 0x39) ||
    (b >= 0x41 && b <= 0x5a) ||
    (b >= 0x61 && b <= 0x7a) ||
    b === 0x5f
  )
}

function isUnsafeRegexPattern(rawPattern: string): boolean {
  if (rawPattern.length > MAX_REGEX_PATTERN_LENGTH) return true
  // Strip escaped literals and character classes before checking nested quantifiers.
  const stripped = rawPattern
    .replace(/\\./g, 'a')
    .replace(/\[[^\]]*\]/g, 'a')
  const stack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = []
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i]
    if (ch === '(') {
      stack.push({ hasQuantifier: false, hasAlternation: false })
      continue
    }
    if (ch === '|') {
      if (stack.length > 0) stack[stack.length - 1].hasAlternation = true
      continue
    }
    if (ch === ')') {
      const top = stack.pop()
      const next = stripped[i + 1]
      const isQuantifiedGroup = next === '+' || next === '*' || next === '{'
      if (top && isQuantifiedGroup && (top.hasQuantifier || top.hasAlternation)) {
        return true
      }
      if (stack.length > 0 && isQuantifiedGroup) {
        stack[stack.length - 1].hasQuantifier = true
      }
      continue
    }
    if (ch === '+' || ch === '*') {
      if (stack.length > 0) stack[stack.length - 1].hasQuantifier = true
      continue
    }
    if (ch === '{') {
      const close = stripped.indexOf('}', i + 1)
      if (close > i && /^\{\d+,?\d*\}$/.test(stripped.slice(i, close + 1))) {
        if (stack.length > 0) stack[stack.length - 1].hasQuantifier = true
        i = close
      }
    }
  }
  return false
}

type SearchChunk = { buf: Uint8Array; start: number; end: number; docStart: number }

function readByteAtDocOffset(chunks: readonly SearchChunk[], docByte: number, hintChunkIdx: number): number {
  if (docByte < 0) return -1
  // Fast check on hint chunk and immediate neighbors (common case at chunk boundaries)
  for (let d = 0; d <= 1; d++) {
    const k = d === 0 ? hintChunkIdx : hintChunkIdx + 1
    if (k >= 0 && k < chunks.length) {
      const c = chunks[k]
      const len = c.end - c.start
      if (docByte >= c.docStart && docByte < c.docStart + len) {
        return c.buf[c.start + (docByte - c.docStart)]
      }
    }
  }
  if (hintChunkIdx > 0) {
    const c = chunks[hintChunkIdx - 1]
    const len = c.end - c.start
    if (docByte >= c.docStart && docByte < c.docStart + len) {
      return c.buf[c.start + (docByte - c.docStart)]
    }
  }
  let lo = 0
  let hi = chunks.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const c = chunks[mid]
    const len = c.end - c.start
    if (docByte < c.docStart) {
      hi = mid - 1
    } else if (docByte >= c.docStart + len) {
      lo = mid + 1
    } else {
      return c.buf[c.start + (docByte - c.docStart)]
    }
  }
  return -1
}

function isUnicodeWordCharBefore(
  chunks: readonly SearchChunk[],
  byteStart: number,
  hintChunkIdx: number
): boolean {
  const prevByte = readByteAtDocOffset(chunks, byteStart - 1, hintChunkIdx)
  if (prevByte === -1) return false
  if (prevByte < 0x80) return isWordByte(prevByte)
  // Collect up to 4 bytes backward to decode the preceding UTF-8 code point.
  const collected: number[] = []
  for (let offset = 1; offset <= 4; offset++) {
    const b = readByteAtDocOffset(chunks, byteStart - offset, hintChunkIdx)
    if (b === -1) break
    collected.unshift(b)
    if ((b & 0xc0) !== 0x80) break
  }
  const ch = sharedTextDecoder.decode(Uint8Array.from(collected))
  return ch.length > 0 && UNICODE_WORD_CHAR_RE.test(ch)
}

function isUnicodeWordCharAfter(
  chunks: readonly SearchChunk[],
  byteEnd: number,
  hintChunkIdx: number
): boolean {
  const nextByte = readByteAtDocOffset(chunks, byteEnd, hintChunkIdx)
  if (nextByte === -1) return false
  if (nextByte < 0x80) return isWordByte(nextByte)
  const collected: number[] = [nextByte]
  const expectedLen =
    nextByte < 0xe0 ? 2 : nextByte < 0xf0 ? 3 : nextByte <= 0xf4 ? 4 : 1
  for (let offset = 1; offset < expectedLen; offset++) {
    const b = readByteAtDocOffset(chunks, byteEnd + offset, hintChunkIdx)
    if (b === -1 || (b & 0xc0) !== 0x80) break
    collected.push(b)
  }
  const ch = sharedTextDecoder.decode(Uint8Array.from(collected))
  return ch.length > 0 && UNICODE_WORD_CHAR_RE.test(ch)
}

function isWordBoundaryAt(
  chunks: readonly SearchChunk[],
  byteStart: number,
  byteEnd: number,
  hintChunkIdx: number
): boolean {
  if (isUnicodeWordCharBefore(chunks, byteStart, hintChunkIdx)) return false
  if (isUnicodeWordCharAfter(chunks, byteEnd, hintChunkIdx)) return false
  return true
}

function collectChunksInOrder(
  node: PieceTreeNode,
  origBuf: Uint8Array,
  addBuf: Uint8Array,
  out: Array<{ buf: Uint8Array; start: number; end: number; docStart: number }>,
  docStartRef: { val: number }
): void {
  if (node.isLeaf) {
    const leaf = node as unknown as {
      count: number
      bufferIds: Uint8Array
      starts: Uint32Array
      lengths: Uint32Array
    }
    for (let i = 0; i < leaf.count; i++) {
      const len = leaf.lengths[i]
      if (len === 0) continue
      const buf = leaf.bufferIds[i] === 0 ? origBuf : addBuf
      const start = leaf.starts[i]
      out.push({ buf, start, end: start + len, docStart: docStartRef.val })
      docStartRef.val += len
    }
    return
  }
  const internal = node as unknown as { count: number; children: PieceTreeNode[] }
  for (let i = 0; i < internal.count; i++) {
    collectChunksInOrder(internal.children[i], origBuf, addBuf, out, docStartRef)
  }
}

interface SearchState {
  readonly chunks: Array<{ buf: Uint8Array; start: number; end: number; docStart: number }>
  readonly pattern: Uint8Array
  readonly patternUtf16: number
  readonly caseSensitive: boolean
  readonly wholeWord: boolean
  readonly maxHits: number
  readonly skipTable: Uint16Array
  chunkIdx: number
  cursorInChunk: number
  overlap: Uint8Array
  overlapLen: number
  overlapDocStart: number
  runningUtf16: number
  runningLine: number
  totalMatched: number
  done: boolean
  cancelled: boolean
}

function buildSkipTable(pattern: Uint8Array, caseSensitive: boolean): Uint16Array {
  const len = pattern.byteLength
  const table = new Uint16Array(256)
  table.fill(len)
  for (let i = 0; i < len - 1; i++) {
    const b = caseSensitive ? pattern[i] : toAsciiLower(pattern[i])
    table[b] = len - 1 - i
  }
  return table
}

function createSearchState(
  snapshot: ImmutableDocumentSnapshot,
  opts: BufferSearchOptions
): SearchState {
  const caseSensitive = opts.caseSensitive ?? true
  const rawPattern = sharedTextEncoder.encode(opts.query)
  const pattern = caseSensitive
    ? rawPattern
    : rawPattern.map((b) => toAsciiLower(b))
  const chunks: Array<{ buf: Uint8Array; start: number; end: number; docStart: number }> = []
  collectChunksInOrder(snapshot.rootRef, snapshot.originalBuf, snapshot.addBuf, chunks, { val: 0 })

  const patLen = pattern.byteLength
  const mScratch = new Uint32Array(2)
  const patternUtf16 = measureUtf8Range(pattern, 0, patLen, mScratch)[0]

  return {
    chunks,
    pattern,
    patternUtf16,
    caseSensitive,
    wholeWord: opts.wholeWord ?? false,
    maxHits: opts.maxHits ?? DEFAULT_MAX_SEARCH_HITS,
    skipTable: patLen > 0 ? buildSkipTable(pattern, caseSensitive) : new Uint16Array(256),
    chunkIdx: 0,
    cursorInChunk: 0,
    overlap: new Uint8Array(Math.max(0, patLen - 1)),
    overlapLen: 0,
    overlapDocStart: 0,
    runningUtf16: 0,
    runningLine: 0,
    totalMatched: 0,
    done: patLen === 0 || chunks.length === 0 || (opts.maxHits ?? Infinity) <= 0,
    cancelled: false
  }
}

function stepSearchState(state: SearchState, deadline: number): SearchHit[] {
  const hits: SearchHit[] = []
  if (state.done || state.cancelled) return hits

  const pat = state.pattern
  const patLen = pat.byteLength
  const firstByte = pat[0]
  const lastByte = pat[patLen - 1]
  const skip = state.skipTable
  const cs = state.caseSensitive
  const mScratch = new Uint32Array(2)

  while (state.chunkIdx < state.chunks.length) {
    const chunk = state.chunks[state.chunkIdx]
    const buf = chunk.buf
    const cStart = chunk.start
    const cEnd = chunk.end
    const cLen = cEnd - cStart

    // 1. Check matches spanning the previous overlap tail + start of this chunk
    if (state.cursorInChunk === 0 && state.overlapLen > 0) {
      const ovLen = state.overlapLen
      const needFromChunk = patLen - 1
      const bridgeLen = ovLen + Math.min(cLen, needFromChunk)
      if (bridgeLen >= patLen) {
        const bridge = new Uint8Array(bridgeLen)
        bridge.set(state.overlap.subarray(0, ovLen), 0)
        bridge.set(buf.subarray(cStart, cStart + Math.min(cLen, needFromChunk)), ovLen)
        for (let b = 0; b + patLen <= bridgeLen && b < ovLen; b++) {
          let matched = true
          for (let j = 0; j < patLen; j++) {
            const val = cs ? bridge[b + j] : toAsciiLower(bridge[b + j])
            if (val !== pat[j]) {
              matched = false
              break
            }
          }
          if (matched) {
            const byteStart = state.overlapDocStart + b
            const byteEnd = byteStart + patLen
            if (state.wholeWord && !isWordBoundaryAt(state.chunks, byteStart, byteEnd, state.chunkIdx)) {
              continue
            }
            // Back-adjust utf16/line from chunk start using overlap slice
            const tailUtf16 = measureUtf8Range(state.overlap, b, ovLen, mScratch)
            const utf16Start = state.runningUtf16 - tailUtf16[0]
            const blockIndex = state.runningLine - tailUtf16[1]
            hits.push({
              byteStart,
              byteEnd,
              utf16Start,
              utf16End: utf16Start + state.patternUtf16,
              blockIndex
            })
            state.totalMatched++
            if (state.totalMatched >= state.maxHits) {
              state.done = true
              return hits
            }
          }
        }
      }
    }

    // 2. Fast inner scan inside the contiguous chunk slice
    let pos = state.cursorInChunk
    let utf16 = state.runningUtf16
    let line = state.runningLine
    let countedPos = pos

    const advanceCountersTo = (targetRel: number): void => {
      if (targetRel <= countedPos) return
      const absStart = cStart + countedPos
      const absEnd = cStart + targetRel
      let i = absStart
      while (i < absEnd) {
        const byte = buf[i]
        if (byte < 0x80) {
          utf16++
          if (byte === 0x0a) line++
          i++
        } else if (byte < 0xe0) {
          utf16++
          i += 2
        } else if (byte < 0xf0) {
          utf16++
          i += 3
        } else {
          utf16 += 2
          i += 4
        }
      }
      countedPos = targetRel
    }

    if (cs) {
      // V8 native SIMD Uint8Array.indexOf fast path for case-sensitive exact UTF-8 match
      while (pos + patLen <= cLen) {
        const foundAbs = buf.indexOf(firstByte, cStart + pos)
        if (foundAbs === -1 || foundAbs - cStart + patLen > cLen) break
        const rel = foundAbs - cStart
        let matched = true
        for (let j = 1; j < patLen; j++) {
          if (buf[foundAbs + j] !== pat[j]) {
            matched = false
            break
          }
        }
        if (matched) {
          const byteStart = chunk.docStart + rel
          const okWord =
            !state.wholeWord ||
            (rel > 0 && rel + patLen < cLen && buf[foundAbs - 1] < 0x80 && buf[foundAbs + patLen] < 0x80
              ? !isWordByte(buf[foundAbs - 1]) && !isWordByte(buf[foundAbs + patLen])
              : isWordBoundaryAt(state.chunks, byteStart, byteStart + patLen, state.chunkIdx))
          if (okWord) {
            advanceCountersTo(rel)
            hits.push({
              byteStart,
              byteEnd: byteStart + patLen,
              utf16Start: utf16,
              utf16End: utf16 + state.patternUtf16,
              blockIndex: line
            })
            state.totalMatched++
            if (state.totalMatched >= state.maxHits) {
              state.cursorInChunk = rel + patLen
              state.runningUtf16 = utf16
              state.runningLine = line
              advanceCountersTo(Math.min(cLen, rel + patLen))
              state.runningUtf16 = utf16
              state.runningLine = line
              state.done = true
              return hits
            }
          }
          pos = rel + patLen
        } else {
          pos = rel + 1
        }
        if (deadline !== Infinity && performance.now() >= deadline) {
          advanceCountersTo(pos)
          state.cursorInChunk = pos
          state.runningUtf16 = utf16
          state.runningLine = line
          return hits
        }
      }
    } else {
      // Boyer-Moore-Horspool ASCII case-insensitive fast loop
      while (pos + patLen <= cLen) {
        const abs = cStart + pos
        if (toAsciiLower(buf[abs + patLen - 1]) === lastByte) {
          let matched = true
          for (let j = 0; j < patLen - 1; j++) {
            if (toAsciiLower(buf[abs + j]) !== pat[j]) {
              matched = false
              break
            }
          }
          if (matched) {
            const byteStart = chunk.docStart + pos
            const okWord =
              !state.wholeWord ||
              (pos > 0 && pos + patLen < cLen && buf[abs - 1] < 0x80 && buf[abs + patLen] < 0x80
                ? !isWordByte(buf[abs - 1]) && !isWordByte(buf[abs + patLen])
                : isWordBoundaryAt(state.chunks, byteStart, byteStart + patLen, state.chunkIdx))
            if (okWord) {
              advanceCountersTo(pos)
              hits.push({
                byteStart,
                byteEnd: byteStart + patLen,
                utf16Start: utf16,
                utf16End: utf16 + state.patternUtf16,
                blockIndex: line
              })
              state.totalMatched++
              if (state.totalMatched >= state.maxHits) {
                advanceCountersTo(Math.min(cLen, pos + patLen))
                state.cursorInChunk = pos + patLen
                state.runningUtf16 = utf16
                state.runningLine = line
                state.done = true
                return hits
              }
            }
            pos += patLen
            continue
          }
        }
        pos += skip[toAsciiLower(buf[abs + patLen - 1])]
        if (deadline !== Infinity && (pos & 0x3fff) === 0 && performance.now() >= deadline) {
          advanceCountersTo(pos)
          state.cursorInChunk = pos
          state.runningUtf16 = utf16
          state.runningLine = line
          return hits
        }
      }
    }

    // Advance counters to end of chunk and save tail overlap for cross-chunk matches
    advanceCountersTo(cLen)
    const keepLen = Math.min(patLen - 1, cLen)
    if (keepLen > 0) {
      if (keepLen < patLen - 1 && state.overlapLen > 0) {
        const combined = new Uint8Array(Math.min(patLen - 1, state.overlapLen + keepLen))
        const fromOld = combined.byteLength - keepLen
        combined.set(state.overlap.subarray(state.overlapLen - fromOld, state.overlapLen), 0)
        combined.set(buf.subarray(cEnd - keepLen, cEnd), fromOld)
        state.overlap.set(combined, 0)
        state.overlapLen = combined.byteLength
        state.overlapDocStart = chunk.docStart + cLen - state.overlapLen
      } else {
        state.overlap.set(buf.subarray(cEnd - keepLen, cEnd), 0)
        state.overlapLen = keepLen
        state.overlapDocStart = chunk.docStart + cLen - keepLen
      }
    }

    state.chunkIdx++
    state.cursorInChunk = 0
    state.runningUtf16 = utf16
    state.runningLine = line
  }

  state.done = true
  return hits
}

function searchRegexImmediate(
  snapshot: ImmutableDocumentSnapshot,
  opts: BufferSearchOptions
): SearchHit[] {
  if (!opts.query || (opts.maxHits ?? DEFAULT_MAX_SEARCH_HITS) <= 0) return []
  if (isUnsafeRegexPattern(opts.query)) return []
  const caseSensitive = opts.caseSensitive ?? true
  const flags = caseSensitive ? 'gu' : 'giu'
  const pattern = opts.wholeWord ? `\\b(?:${opts.query})\\b` : opts.query
  let regex: RegExp
  try {
    regex = new RegExp(pattern, flags)
  } catch {
    return []
  }

  const chunks: Array<{ buf: Uint8Array; start: number; end: number; docStart: number }> = []
  collectChunksInOrder(snapshot.rootRef, snapshot.originalBuf, snapshot.addBuf, chunks, { val: 0 })
  if (chunks.length === 0) return []

  const totalBytes = chunks[chunks.length - 1].docStart + (chunks[chunks.length - 1].end - chunks[chunks.length - 1].start)
  const fullBytes = new Uint8Array(totalBytes)
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]
    fullBytes.set(c.buf.subarray(c.start, c.end), c.docStart)
  }
  const text = sharedTextDecoder.decode(fullBytes)

  const hits: SearchHit[] = []
  const maxHits = opts.maxHits ?? DEFAULT_MAX_SEARCH_HITS
  const deadline = performance.now() + REGEX_TIME_BUDGET_MS
  let prevUtf16 = 0
  let prevByte = 0
  let prevLine = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    if (performance.now() >= deadline) break
    const matched = match[0]
    if (matched.length === 0) {
      // Advance safely across surrogate pairs to prevent infinite loops on nullable regexes.
      const code = text.charCodeAt(regex.lastIndex)
      const isSurrogatePair =
        code >= 0xd800 &&
        code <= 0xdbff &&
        regex.lastIndex + 1 < text.length &&
        text.charCodeAt(regex.lastIndex + 1) >= 0xdc00 &&
        text.charCodeAt(regex.lastIndex + 1) <= 0xdfff
      regex.lastIndex += isSurrogatePair ? 2 : 1
      if (regex.lastIndex > text.length) break
      continue
    }

    const utf16Start = match.index
    const utf16End = utf16Start + matched.length
    const gapText = text.slice(prevUtf16, utf16Start)
    const gapBytes = sharedTextEncoder.encode(gapText)
    const matchBytes = sharedTextEncoder.encode(matched)
    const byteStart = prevByte + gapBytes.byteLength
    const byteEnd = byteStart + matchBytes.byteLength

    let line = prevLine
    for (let i = 0; i < gapText.length; i++) {
      if (gapText.charCodeAt(i) === 0x0a) line++
    }

    hits.push({
      byteStart,
      byteEnd,
      utf16Start,
      utf16End,
      blockIndex: line
    })
    if (hits.length >= maxHits) break

    prevUtf16 = utf16Start
    prevByte = byteStart
    prevLine = line
  }

  return hits
}

function lowerBoundHitByte(hits: readonly SearchHit[], targetByte: number): number {
  let lo = 0
  let hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (hits[mid].byteStart < targetByte) lo = mid + 1
    else hi = mid
  }
  return lo
}

function upperBoundHitByte(hits: readonly SearchHit[], targetByte: number): number {
  let lo = 0
  let hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (hits[mid].byteStart <= targetByte) lo = mid + 1
    else hi = mid
  }
  return lo
}

export class ContiguousBufferSearch implements BufferSearchEngine {
  searchImmediate(snapshot: ImmutableDocumentSnapshot, opts: BufferSearchOptions): SearchHit[] {
    const hits = opts.regexp
      ? searchRegexImmediate(snapshot, opts)
      : stepSearchState(createSearchState(snapshot, opts), Infinity)
    if (opts.priorityByteRange && hits.length > 1) {
      const [pStart, pEnd] = opts.priorityByteRange
      if (pStart <= pEnd) {
        const lo = lowerBoundHitByte(hits, pStart)
        const hi = upperBoundHitByte(hits, pEnd)
        if (lo > 0 && lo < hi) {
          const reordered = new Array<SearchHit>(hits.length)
          let outIdx = 0
          for (let i = lo; i < hi; i++) reordered[outIdx++] = hits[i]
          for (let i = 0; i < lo; i++) reordered[outIdx++] = hits[i]
          for (let i = hi; i < hits.length; i++) reordered[outIdx++] = hits[i]
          return reordered
        }
      }
    }
    return hits
  }

  createScanner(
    snapshot: ImmutableDocumentSnapshot,
    opts: BufferSearchOptions
  ): BufferSearchScanner {
    const state = createSearchState(snapshot, opts)
    return {
      step(budgetMs: number) {
        const hits = stepSearchState(state, performance.now() + budgetMs)
        return {
          hits,
          done: state.done || state.cancelled,
          totalMatched: state.totalMatched
        }
      },
      cancel() {
        state.cancelled = true
        state.done = true
      }
    }
  }
}
