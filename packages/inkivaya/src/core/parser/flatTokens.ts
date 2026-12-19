export const TOKEN_STRIDE = 4

export const enum TokenKind {
  Text = 0,
  Em = 1,
  Strong = 2,
  Code = 3,
  Strike = 4,
  Link = 5,
  Image = 6,
  Math = 7,
  SyntaxMark = 8,
  HardBreak = 9
}

export const enum TokenFlag {
  None = 0,
  HiddenSyntax = 1 << 0,
  ActiveReveal = 1 << 1,
  Dirty = 1 << 2
}

export interface FlatTokenBuffer {
  data: Uint32Array
  count: number
}

export function createFlatTokenBuffer(initialTokenCapacity = 64): FlatTokenBuffer {
  return { data: new Uint32Array(initialTokenCapacity * TOKEN_STRIDE), count: 0 }
}

export function packTokenMeta(kind: TokenKind, flags: TokenFlag, depth = 0): number {
  return (kind & 0xff) | ((flags & 0xff) << 8) | ((depth & 0xffff) << 16)
}

export function unpackTokenKind(meta: number): TokenKind {
  return (meta & 0xff) as TokenKind
}

export function unpackTokenFlags(meta: number): TokenFlag {
  return ((meta >>> 8) & 0xff) as TokenFlag
}

export function unpackTokenDepth(meta: number): number {
  return (meta >>> 16) & 0xffff
}

export function pushFlatToken(
  buf: FlatTokenBuffer,
  kind: TokenKind,
  flags: TokenFlag,
  depth: number,
  utf16Start: number,
  utf16End: number,
  auxIndex = 0
): void {
  const idx = buf.count * TOKEN_STRIDE
  if (idx + TOKEN_STRIDE > buf.data.length) {
    const next = new Uint32Array(Math.max(buf.data.length * 2, idx + TOKEN_STRIDE))
    next.set(buf.data)
    buf.data = next
  }
  buf.data[idx] = packTokenMeta(kind, flags, depth)
  buf.data[idx + 1] = utf16Start
  buf.data[idx + 2] = utf16End
  buf.data[idx + 3] = auxIndex
  buf.count++
}
