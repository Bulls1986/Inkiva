/**
 * Zero-dependency pure TypeScript FIPS 180-4 SHA-256 and canonicalization helpers
 * for Inkivaya M3 AI Bridge Protocol (v1.1-freeze-final, P0-7).
 */
import { sharedTextEncoder } from '../core/buffer/utf8'
import { BlockKind } from '../core/index/blockTree'
import type { Sha256Digest } from './aiBridge'

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

const BLOCK_KIND_NAMES: Record<BlockKind, string> = {
  [BlockKind.Blank]: 'blank',
  [BlockKind.Paragraph]: 'paragraph',
  [BlockKind.Heading]: 'heading',
  [BlockKind.Code]: 'code',
  [BlockKind.BlockQuote]: 'blockquote',
  [BlockKind.ListItem]: 'list_item',
  [BlockKind.ThematicBreak]: 'thematic_break',
  [BlockKind.Table]: 'table',
  [BlockKind.MathBlock]: 'math_block',
  [BlockKind.Frontmatter]: 'frontmatter',
  [BlockKind.Callout]: 'callout',
  [BlockKind.FootnoteDef]: 'footnote_def',
  [BlockKind.HtmlBlock]: 'html_block'
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n))
}

export function sha256Hex(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? sharedTextEncoder.encode(input) : input
  const len = bytes.byteLength
  const bitLen = len * 8
  const paddedLen = Math.ceil((len + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(bytes, 0)
  padded[len] = 0x80

  const view = new DataView(padded.buffer)
  const highBits = Math.floor(bitLen / 0x100000000)
  const lowBits = bitLen >>> 0
  view.setUint32(paddedLen - 8, highBits, false)
  view.setUint32(paddedLen - 4, lowBits, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + s1 + ch + K[i] + w[i]) >>> 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (s0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('')
}

export function sha256Digest(input: string | Uint8Array): Sha256Digest {
  return `sha256:${sha256Hex(input)}`
}

export function normalizeLF(input: string): string {
  return input.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function stripTrailingLF(input: string): string {
  return input.endsWith('\n') ? input.slice(0, -1) : input
}

export function detectEol(rawDoc: string): '\r\n' | '\n' {
  return rawDoc.includes('\r\n') ? '\r\n' : '\n'
}

export function applyEol(text: string, eol: '\r\n' | '\n'): string {
  const lf = normalizeLF(text)
  return eol === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf
}

export function blockKindToName(kind: BlockKind): string {
  return BLOCK_KIND_NAMES[kind] ?? 'unknown'
}

export function computeDocFingerprint(rawDocUtf8: string): Sha256Digest {
  return sha256Digest(`doc:v1\n${normalizeLF(rawDocUtf8)}`)
}

export function computeBlockFingerprint(
  kind: BlockKind | string,
  rawBlockUtf8: string
): Sha256Digest {
  const kindName = typeof kind === 'string' ? kind : blockKindToName(kind)
  return sha256Digest(`blk:v1:${kindName}\n${stripTrailingLF(normalizeLF(rawBlockUtf8))}`)
}

export function computeHeadingFingerprint(
  level: number,
  rawHeadingBlockUtf8: string
): Sha256Digest {
  return sha256Digest(`hdg:v1:${level}\n${stripTrailingLF(normalizeLF(rawHeadingBlockUtf8))}`)
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

export function computePayloadHash(payload: unknown): Sha256Digest {
  return sha256Digest(`payload:v1\n${stableStringify(payload)}`)
}
