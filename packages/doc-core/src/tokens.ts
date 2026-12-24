import type { TokenEstimateResult } from './types'

// 0=sym 1=word 2=ws 3=nl
const K = new Uint8Array(128)
for (let c = 48; c <= 57; c++) K[c] = 1
for (let c = 65; c <= 90; c++) K[c] = 1
for (let c = 97; c <= 122; c++) K[c] = 1
K[95] = 1; K[32] = K[9] = K[13] = 2; K[10] = 3
const isCjk = (c: number) => c >= 0x3000 && (c <= 0x30ff || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef))

function scan(s: string, st: number[]): number {
  let w = st[4]
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    const k = c < 128 ? K[c] : -1
    if (k >= 2) { if (k === 3) st[5]++; if (!w) { st[3]++; w = 1 } } else { w = 0; st[k === 1 ? 1 : k === 0 || !isCjk(c) ? 2 : 0]++ }
  }
  st[4] = w
  return st[0] * 6 + st[1] + st[2] * 2 + st[3]
}

export function lineTokenPrefix(lines: readonly string[]): (a: number, b: number) => number {
  const n = lines.length
  const pq = new Int32Array(n + 1)
  const sw = new Uint8Array(n)
  const sep = new Uint8Array(n)
  const st = [0, 0, 0, 0, 0, 1]
  for (let i = 0; i < n; i++) {
    if (i && !st[4]) { st[3]++; st[4] = 1; sep[i] = 1 }
    const s = lines[i]
    const c0 = s.charCodeAt(0)
    if (s.length && c0 < 128 && K[c0] >= 2) sw[i] = 1
    pq[i + 1] = scan(s, st)
  }
  return (a, b) => a > b || (a === b && !lines[a].length) ? 0 : Math.ceil((pq[b + 1] - pq[a] - sep[a] + (a && (sw[a] || (!lines[a].length && a < b)) ? 1 : 0)) / 4)
}

export function estimateTokensHeuristic(text: string): TokenEstimateResult {
  const st = [0, 0, 0, 0, 0, 1]
  const q = text.length ? scan(text, st) : 0
  return { tokens: Math.ceil(q / 4), method: 'heuristic-v1', breakdown: { cjkChars: st[0], asciiWordChars: st[1], symbolChars: st[2], totalChars: text.length, lineCount: text.length ? st[5] : 0 } }
}
