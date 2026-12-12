import type { TokenEstimateResult } from './types'

// 0 = symbol, 1 = asciiWord, 2 = ws (space/tab/cr), 3 = newline
const ASCII_KIND = new Uint8Array(128)
for (let c = 0x30; c <= 0x39; c++) ASCII_KIND[c] = 1
for (let c = 0x41; c <= 0x5a; c++) ASCII_KIND[c] = 1
for (let c = 0x61; c <= 0x7a; c++) ASCII_KIND[c] = 1
ASCII_KIND[0x5f] = 1
ASCII_KIND[0x20] = 2
ASCII_KIND[0x09] = 2
ASCII_KIND[0x0d] = 2
ASCII_KIND[0x0a] = 3

export function estimateTokensHeuristic(text: string): TokenEstimateResult {
  const totalChars = text.length
  if (totalChars === 0) {
    return {
      tokens: 0,
      method: 'heuristic-v1',
      breakdown: { cjkChars: 0, asciiWordChars: 0, symbolChars: 0, totalChars: 0, lineCount: 0 }
    }
  }

  let cjkChars = 0
  let asciiWordChars = 0
  let symbolChars = 0
  let wsRuns = 0
  let lineCount = 1
  let inWs = false

  for (let i = 0; i < totalChars; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      const kind = ASCII_KIND[code]
      if (kind === 1) {
        if (inWs) inWs = false
        asciiWordChars++
      } else if (kind === 0) {
        if (inWs) inWs = false
        symbolChars++
      } else {
        if (kind === 3) lineCount++
        if (!inWs) {
          wsRuns++
          inWs = true
        }
      }
    } else {
      if (inWs) inWs = false
      if (
        code >= 0x3000 &&
        ((code <= 0x30ff) ||
          (code >= 0x3400 && code <= 0x4dbf) ||
          (code >= 0x4e00 && code <= 0x9fff) ||
          (code >= 0xac00 && code <= 0xd7af) ||
          (code >= 0xf900 && code <= 0xfaff) ||
          (code >= 0xff00 && code <= 0xffef))
      ) {
        cjkChars++
      } else {
        symbolChars++
      }
    }
  }

  const raw = cjkChars * 1.5 + asciiWordChars * 0.25 + symbolChars * 0.5 + wsRuns * 0.25
  return {
    tokens: Math.ceil(raw),
    method: 'heuristic-v1',
    breakdown: { cjkChars, asciiWordChars, symbolChars, totalChars, lineCount }
  }
}
