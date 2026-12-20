import { describe, expect, it } from 'vitest'
import {
  TOKEN_STRIDE,
  TokenKind,
  createFlatTokenBuffer,
  unpackTokenKind
} from '../src/core/parser/flatTokens'
import { scanInlineTokens } from '../src/core/parser/inlineScanner'

const extractKinds = (input: string): Array<{ kind: TokenKind; text: string }> => {
  const buf = createFlatTokenBuffer(32)
  scanInlineTokens(input, buf)
  const out: Array<{ kind: TokenKind; text: string }> = []
  for (let i = 0; i < buf.count; i++) {
    const off = i * TOKEN_STRIDE
    out.push({
      kind: unpackTokenKind(buf.data[off]),
      text: input.slice(buf.data[off + 1], buf.data[off + 2])
    })
  }
  return out
}

describe('CommonMark §6.2 intraword underscore guard', () => {
  it('does not emphasize intraword single or double underscores', () => {
    for (const sample of [
      'foo_bar_baz',
      'snake_case_name',
      'my_var_1_test',
      'foo__bar__baz',
      'a_b_',
      '_a_b'
    ]) {
      const tokens = extractKinds(sample)
      expect(tokens.some((t) => t.kind === TokenKind.Em || t.kind === TokenKind.Strong), sample).toBe(
        false
      )
    }
  })

  it('still emphasizes valid word-bounded underscore delimiters', () => {
    const emTokens = extractKinds('_hello_')
    expect(emTokens.some((t) => t.kind === TokenKind.Em && t.text === 'hello')).toBe(true)

    const strongTokens = extractKinds('__world__')
    expect(strongTokens.some((t) => t.kind === TokenKind.Strong && t.text === 'world')).toBe(true)

    const parenTokens = extractKinds('(_foo_bar_)')
    expect(parenTokens.some((t) => t.kind === TokenKind.Em && t.text === 'foo_bar')).toBe(true)

    const spacedTokens = extractKinds('a _b_ c')
    expect(spacedTokens.some((t) => t.kind === TokenKind.Em && t.text === 'b')).toBe(true)
  })
})
