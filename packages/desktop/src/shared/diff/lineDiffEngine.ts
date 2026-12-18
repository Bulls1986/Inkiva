import fastDiff from 'fast-diff'

export interface DiffInlinePart {
  text: string
  changed: boolean
}

export interface DiffLineRow {
  id: string
  type: 'context' | 'add' | 'del'
  oldLineNumber: number | null
  newLineNumber: number | null
  text: string
  inlineParts?: DiffInlinePart[]
}

export interface DiffHunk {
  id: string
  firstRowIndex: number
  removedText: string
  addedText: string
}

export interface DiffResult {
  rows: DiffLineRow[]
  hunks: DiffHunk[]
  addedLines: number
  removedLines: number
}

export type DiffDisplayEntry =
  | { kind: 'line'; row: DiffLineRow; hunkId: string | null }
  | { kind: 'collapsed'; id: string; startRowIndex: number; hiddenCount: number }

const MAX_BMP_UNIQUE_LINES = 63_359
const MAX_INLINE_PAIR_LINES = 16
const MAX_INLINE_LINE_LENGTH = 2_000
const DEFAULT_CONTEXT_LINES = 3

const splitNormalizedLines = (text: string): string[] => {
  if (!text) return []
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')
  // Drop only the sentinel empty element after a final trailing newline so a
  // newline-terminated document does not appear to end with an extra blank line.
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

// 32-bit FNV-1a pre-hash lets large documents deduplicate repeated lines into
// compact single-code-unit tokens before passing the encoded strings to fast-diff.
const hashLineFnv1a = (line: string): number => {
  let hash = 0x811c9dc5
  for (let i = 0; i < line.length; i += 1) {
    hash ^= line.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

const indexToBmpChar = (index: number): string => {
  const codePoint = index < 0xd780 ? 0x20 + index : 0xe000 + (index - 0xd780)
  return String.fromCharCode(codePoint)
}

interface LineInterner {
  lines: string[]
  buckets: Map<number, number[]>
  intern: (line: string) => number | null
}

const createLineInterner = (): LineInterner => {
  const lines: string[] = []
  const buckets = new Map<number, number[]>()

  return {
    lines,
    buckets,
    intern: (line: string): number | null => {
      const hash = hashLineFnv1a(line)
      const candidates = buckets.get(hash)
      if (candidates) {
        for (const id of candidates) {
          if (lines[id] === line) return id
        }
      }
      if (lines.length >= MAX_BMP_UNIQUE_LINES) return null
      const id = lines.length
      lines.push(line)
      if (candidates) candidates.push(id)
      else buckets.set(hash, [id])
      return id
    }
  }
}

const encodeLines = (
  slice: readonly string[],
  interner: LineInterner
): { encoded: string; idToLine: string[] } | null => {
  let encoded = ''
  for (let i = 0; i < slice.length; i += 1) {
    const id = interner.intern(slice[i]!)
    if (id === null) return null
    encoded += indexToBmpChar(id)
  }
  return { encoded, idToLine: interner.lines }
}

const charToLineIndex = (ch: string): number => {
  const code = ch.charCodeAt(0)
  return code < 0xd800 ? code - 0x20 : 0xd780 + (code - 0xe000)
}

const computeInlinePartsPair = (
  oldLine: string,
  newLine: string
): { oldParts: DiffInlinePart[]; newParts: DiffInlinePart[] } | null => {
  if (
    oldLine.length > MAX_INLINE_LINE_LENGTH ||
    newLine.length > MAX_INLINE_LINE_LENGTH
  ) {
    return null
  }
  const raw = fastDiff(oldLine, newLine)
  const oldParts: DiffInlinePart[] = []
  const newParts: DiffInlinePart[] = []
  for (const [op, segment] of raw) {
    if (!segment) continue
    if (op === fastDiff.EQUAL) {
      oldParts.push({ text: segment, changed: false })
      newParts.push({ text: segment, changed: false })
    } else if (op === fastDiff.DELETE) {
      oldParts.push({ text: segment, changed: true })
    } else if (op === fastDiff.INSERT) {
      newParts.push({ text: segment, changed: true })
    }
  }
  return { oldParts, newParts }
}

type DiffOp = { type: 'context' | 'add' | 'del'; text: string }

const diffTrimmedMiddle = (oldMid: readonly string[], newMid: readonly string[]): DiffOp[] => {
  if (oldMid.length === 0 && newMid.length === 0) return []
  if (oldMid.length === 0) return newMid.map((text) => ({ type: 'add', text }))
  if (newMid.length === 0) return oldMid.map((text) => ({ type: 'del', text }))

  const interner = createLineInterner()
  const oldEncoded = encodeLines(oldMid, interner)
  const newEncoded = oldEncoded ? encodeLines(newMid, interner) : null

  if (oldEncoded && newEncoded) {
    const diffs = fastDiff(oldEncoded.encoded, newEncoded.encoded)
    const ops: DiffOp[] = []
    for (const [op, tokenChunk] of diffs) {
      const mappedType: DiffOp['type'] =
        op === fastDiff.DELETE ? 'del' : op === fastDiff.INSERT ? 'add' : 'context'
      for (let i = 0; i < tokenChunk.length; i += 1) {
        ops.push({
          type: mappedType,
          text: oldEncoded.idToLine[charToLineIndex(tokenChunk[i]!)]!
        })
      }
    }
    return ops
  }

  // Fallback for extreme >63K unique-line diffs in a single edit: compare directly
  // without token truncation so no text or lines are dropped.
  const ops: DiffOp[] = []
  for (const text of oldMid) ops.push({ type: 'del', text })
  for (const text of newMid) ops.push({ type: 'add', text })
  return ops
}

export const computeLineDiff = (oldText: string, newText: string): DiffResult => {
  const oldLines = splitNormalizedLines(oldText)
  const newLines = splitNormalizedLines(newText)

  let prefix = 0
  const maxPrefix = Math.min(oldLines.length, newLines.length)
  while (prefix < maxPrefix && oldLines[prefix] === newLines[prefix]) {
    prefix += 1
  }

  let suffix = 0
  const maxSuffix = Math.min(oldLines.length - prefix, newLines.length - prefix)
  while (
    suffix < maxSuffix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix)
  const newMid = newLines.slice(prefix, newLines.length - suffix)
  const middleOps = diffTrimmedMiddle(oldMid, newMid)

  const rows: DiffLineRow[] = []
  let oldLineNo = 1
  let newLineNo = 1
  let addedLines = 0
  let removedLines = 0

  for (let i = 0; i < prefix; i += 1) {
    rows.push({
      id: `row-${rows.length}`,
      type: 'context',
      oldLineNumber: oldLineNo++,
      newLineNumber: newLineNo++,
      text: oldLines[i]!
    })
  }

  for (const op of middleOps) {
    if (op.type === 'context') {
      rows.push({
        id: `row-${rows.length}`,
        type: 'context',
        oldLineNumber: oldLineNo++,
        newLineNumber: newLineNo++,
        text: op.text
      })
    } else if (op.type === 'del') {
      removedLines += 1
      rows.push({
        id: `row-${rows.length}`,
        type: 'del',
        oldLineNumber: oldLineNo++,
        newLineNumber: null,
        text: op.text
      })
    } else {
      addedLines += 1
      rows.push({
        id: `row-${rows.length}`,
        type: 'add',
        oldLineNumber: null,
        newLineNumber: newLineNo++,
        text: op.text
      })
    }
  }

  for (let i = oldLines.length - suffix; i < oldLines.length; i += 1) {
    rows.push({
      id: `row-${rows.length}`,
      type: 'context',
      oldLineNumber: oldLineNo++,
      newLineNumber: newLineNo++,
      text: oldLines[i]!
    })
  }

  const hunks: DiffHunk[] = []
  let idx = 0
  while (idx < rows.length) {
    if (rows[idx]!.type === 'context') {
      idx += 1
      continue
    }

    const firstRowIndex = idx
    const delIndices: number[] = []
    const addIndices: number[] = []

    while (idx < rows.length && rows[idx]!.type !== 'context') {
      if (rows[idx]!.type === 'del') delIndices.push(idx)
      else addIndices.push(idx)
      idx += 1
    }

    const pairCount = Math.min(delIndices.length, addIndices.length)
    if (
      delIndices.length <= MAX_INLINE_PAIR_LINES &&
      addIndices.length <= MAX_INLINE_PAIR_LINES
    ) {
      for (let pair = 0; pair < pairCount; pair += 1) {
        const delRow = rows[delIndices[pair]!]!
        const addRow = rows[addIndices[pair]!]!
        const inline = computeInlinePartsPair(delRow.text, addRow.text)
        if (inline) {
          delRow.inlineParts = inline.oldParts
          addRow.inlineParts = inline.newParts
        }
      }
    }

    hunks.push({
      id: `hunk-${hunks.length}`,
      firstRowIndex,
      removedText: delIndices.map((rowIndex) => rows[rowIndex]!.text).join('\n'),
      addedText: addIndices.map((rowIndex) => rows[rowIndex]!.text).join('\n')
    })
  }

  return { rows, hunks, addedLines, removedLines }
}

export const buildDiffDisplayEntries = (
  result: DiffResult,
  options: {
    onlyChanged: boolean
    expandedCollapsedIds?: ReadonlySet<string>
    contextLines?: number
  }
): DiffDisplayEntry[] => {
  const { rows, hunks } = result
  const hunkByRow = new Map<number, string>()
  for (const hunk of hunks) {
    hunkByRow.set(hunk.firstRowIndex, hunk.id)
  }

  if (!options.onlyChanged) {
    return rows.map((row, idx) => ({
      kind: 'line',
      row,
      hunkId: hunkByRow.get(idx) ?? null
    }))
  }

  if (hunks.length === 0) return []

  const contextLines = options.contextLines ?? DEFAULT_CONTEXT_LINES
  const visible = new Uint8Array(rows.length)

  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i]!.type === 'context') continue
    const start = Math.max(0, i - contextLines)
    const end = Math.min(rows.length - 1, i + contextLines)
    for (let j = start; j <= end; j += 1) visible[j] = 1
  }

  const entries: DiffDisplayEntry[] = []
  let i = 0
  while (i < rows.length) {
    if (visible[i]) {
      entries.push({
        kind: 'line',
        row: rows[i]!,
        hunkId: hunkByRow.get(i) ?? null
      })
      i += 1
      continue
    }

    const startRowIndex = i
    while (i < rows.length && !visible[i]) i += 1
    const hiddenCount = i - startRowIndex
    const collapsedId = `collapsed-${startRowIndex}-${i}`
    if (options.expandedCollapsedIds?.has(collapsedId)) {
      for (let j = startRowIndex; j < i; j += 1) {
        entries.push({
          kind: 'line',
          row: rows[j]!,
          hunkId: hunkByRow.get(j) ?? null
        })
      }
    } else {
      entries.push({
        kind: 'collapsed',
        id: collapsedId,
        startRowIndex,
        hiddenCount
      })
    }
  }

  return entries
}
