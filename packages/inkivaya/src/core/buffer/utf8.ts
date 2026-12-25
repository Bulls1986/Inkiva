export const sharedTextEncoder = new TextEncoder()
export const sharedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true })

// Scratch buffer for zero-allocation dual measurements ([utf16Len, lineCount])
const scratchMeasure = new Uint32Array(2)

const isCont = (b: number): boolean => (b & 0xc0) === 0x80

/**
 * Returns [byteStep, utf16Units] for the UTF-8 sequence starting at bytes[i]
 * without reading past `end`. Truncated or invalid bytes advance by 1 byte.
 */
function utf8SequenceStep(bytes: Uint8Array, i: number, end: number): readonly [number, number] {
  const b = bytes[i]
  if (b < 0x80) return [1, 1]
  if (b >= 0xc2 && b < 0xe0) {
    if (i + 2 <= end && isCont(bytes[i + 1])) return [2, 1]
    return [1, 1]
  }
  if (b >= 0xe0 && b < 0xf0) {
    if (i + 3 <= end && isCont(bytes[i + 1]) && isCont(bytes[i + 2])) return [3, 1]
    return [1, 1]
  }
  if (b >= 0xf0 && b <= 0xf4) {
    if (
      i + 4 <= end &&
      isCont(bytes[i + 1]) &&
      isCont(bytes[i + 2]) &&
      isCont(bytes[i + 3])
    ) {
      return [4, 2]
    }
    return [1, 1]
  }
  return [1, 1]
}

/**
 * Counts UTF-16 code units and newlines (LF, CRLF as one, standalone CR) in bytes[start..end)
 * without allocating any string or result object.
 * Result is written to `out[0] = utf16Len`, `out[1] = lineCount`.
 */
export function measureUtf8Range(
  bytes: Uint8Array,
  start: number,
  end: number,
  out: Uint32Array = scratchMeasure
): Uint32Array {
  let utf16 = 0
  let lines = 0
  let i = start
  while (i < end) {
    const b = bytes[i]
    if (b < 0x80) {
      utf16++
      if (b === 0x0a) {
        lines++
      } else if (b === 0x0d && (i + 1 >= end || bytes[i + 1] !== 0x0a)) {
        lines++
      }
      i++
    } else {
      const [step, units] = utf8SequenceStep(bytes, i, end)
      utf16 += units
      i += step
    }
  }
  out[0] = utf16
  out[1] = lines
  return out
}

/**
 * Converts a slice-relative UTF-8 byte offset to UTF-16 code units.
 */
export function sliceByteToUtf16(bytes: Uint8Array, start: number, relByte: number): number {
  const end = start + relByte
  let utf16 = 0
  let i = start
  while (i < end) {
    const b = bytes[i]
    if (b < 0x80) {
      utf16++
      i++
    } else {
      const [step, units] = utf8SequenceStep(bytes, i, end)
      utf16 += units
      i += step
    }
  }
  return utf16
}

/**
 * Converts a slice-relative UTF-16 code unit offset to UTF-8 byte offset.
 */
export function sliceUtf16ToByte(bytes: Uint8Array, start: number, end: number, targetUtf16: number): number {
  if (targetUtf16 <= 0) return 0
  let utf16 = 0
  let i = start
  while (i < end && utf16 < targetUtf16) {
    const b = bytes[i]
    if (b < 0x80) {
      utf16++
      i++
    } else {
      const [step, units] = utf8SequenceStep(bytes, i, end)
      utf16 += units
      i += step
    }
  }
  return i - start
}

/**
 * Counts LF ('\n') bytes in bytes[start..end).
 */
export function countLineFeeds(bytes: Uint8Array, start: number, end: number): number {
  let lines = 0
  for (let i = start; i < end; i++) {
    if (bytes[i] === 0x0a) lines++
  }
  return lines
}

/**
 * Finds the relative byte offset right after the targetLine-th LF (0-based within slice).
 * Assumes targetLine >= 1 and at least targetLine LFs exist in the slice.
 */
export function sliceLineToByte(bytes: Uint8Array, start: number, end: number, targetLine: number): number {
  if (targetLine <= 0) return 0
  let seen = 0
  for (let i = start; i < end; i++) {
    if (bytes[i] === 0x0a) {
      seen++
      if (seen === targetLine) return i - start + 1
    }
  }
  return end - start
}
