import { describe, expect, it } from 'vitest'
import { createFlatTokenBuffer, TokenKind, unpackTokenKind } from '../src/core/parser/flatTokens'
import {
  scanInlineTokens,
  rescanInlineRegion
} from '../src/core/parser/inlineScanner'
import {
  compileAutoReplaceConfig,
  matchAutoReplaceBeforeSpace
} from '../src/core/input/autoReplace'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function collectKinds(text: string, strictDoubleTildeStrikethrough = false): Array<{ kind: TokenKind; raw: string }> {
  const buf = createFlatTokenBuffer(64)
  scanInlineTokens(text, buf, { strictDoubleTildeStrikethrough })
  const out: Array<{ kind: TokenKind; raw: string }> = []
  for (let i = 0; i < buf.count; i++) {
    const off = i * 4
    out.push({
      kind: unpackTokenKind(buf.data[off]),
      raw: text.slice(buf.data[off + 1], buf.data[off + 2])
    })
  }
  return out
}

describe('v0.17.0 hardening: inlineScanner & delimiterStack', () => {
  it('strictDoubleTilde rejects ~~~foo~~ asymmetric strikethrough', () => {
    const tokens = collectKinds('~~~foo~~', true)
    expect(tokens.some((t) => t.kind === TokenKind.Strike || t.kind === TokenKind.StrikeOpen)).toBe(false)
  })

  it('default mode does not misparse ~~~foo~~~ as Subscript ~foo~', () => {
    const tokens = collectKinds('~~~foo~~~', false)
    expect(tokens.some((t) => t.kind === TokenKind.Sub || t.kind === TokenKind.SubOpen)).toBe(false)
  })

  it('delimiterStack skips origdelims > 2 in default mode so ~~~~ does not poison openersBottom', () => {
    const tokens = collectKinds('~~~~a~b~c~', false)
    // Expect ~b~ to still parse as Sub, while ~~~~ is kept as plain text (never Strike)
    const subs = tokens.filter((t) => t.kind === TokenKind.Sub)
    expect(subs.length).toBeGreaterThanOrEqual(1)
    expect(tokens.some((t) => t.kind === TokenKind.Strike)).toBe(false)
  })

  it('rescanInlineRegion inserting a space inside ~~strike~~ does not leave orphaned StrikeOpen/StrikeClose', () => {
    const prev = '~~strike~~'
    const next = '~ ~strike~~'
    const buf = createFlatTokenBuffer(64)
    scanInlineTokens(prev, buf)
    rescanInlineRegion(prev, next, 1, 1, 2, buf)

    const expected = createFlatTokenBuffer(64)
    scanInlineTokens(next, expected)

    const actualKinds: number[] = []
    for (let i = 0; i < buf.count; i++) actualKinds.push(unpackTokenKind(buf.data[i * 4]))
    const expectedKinds: number[] = []
    for (let i = 0; i < expected.count; i++) expectedKinds.push(unpackTokenKind(expected.data[i * 4]))
    expect(actualKinds).toEqual(expectedKinds)
  })

  it('rescanInlineRegion inserting a space inside ~sub~ matches full rescan', () => {
    const prev = 'H~2~O'
    const next = 'H~ 2~O'
    const buf = createFlatTokenBuffer(64)
    scanInlineTokens(prev, buf)
    rescanInlineRegion(prev, next, 2, 2, 3, buf)

    const expected = createFlatTokenBuffer(64)
    scanInlineTokens(next, expected)

    const actualKinds: number[] = []
    for (let i = 0; i < buf.count; i++) actualKinds.push(unpackTokenKind(buf.data[i * 4]))
    const expectedKinds: number[] = []
    for (let i = 0; i < expected.count; i++) expectedKinds.push(unpackTokenKind(expected.data[i * 4]))
    expect(actualKinds).toEqual(expectedKinds)
  })
})

describe('v0.17.0 hardening: autoReplace boundaries', () => {
  const cfg = compileAutoReplaceConfig(['dash', 'arrow', 'notEqual', 'ellipsis', 'smartQuotes'])

  it('does not replace HTML comment open <!-- with <!—', () => {
    expect(matchAutoReplaceBeforeSpace('<!--', cfg)).toBeNull()
  })

  it('matches backtick run length properly so ``a ` b`` does not suppress replacement afterwards', () => {
    const m = matchAutoReplaceBeforeSpace('``a ` b`` ->', cfg)
    expect(m?.replacement).toBe('→')
  })

  it('does not treat a single currency $5 as opening inline math', () => {
    const m = matchAutoReplaceBeforeSpace('cost $5 ->', cfg)
    expect(m?.replacement).toBe('→')
  })

  it('does not suppress replacement after inline code containing ]( or nested parens in closed link', () => {
    const m1 = matchAutoReplaceBeforeSpace('`a](b` ->', cfg)
    expect(m1?.replacement).toBe('→')
    const m2 = matchAutoReplaceBeforeSpace('[doc](dir/(1)/a.md) ->', cfg)
    expect(m2?.replacement).toBe('→')
  })

  it('converts smart quote after escaped backslash \\\\" and CJK opening punctuation', () => {
    const m1 = matchAutoReplaceBeforeSpace('\\\\"hi', cfg)
    expect(m1?.replacement).toBe('\\\\\u201chi')
    const m2 = matchAutoReplaceBeforeSpace('说："你好"', cfg)
    expect(m2?.replacement).toBe('说：\u201c你好\u201d')
  })

  it('checks word boundary by Unicode code point for surrogate-pair emoji triggers', () => {
    const customCfg = compileAutoReplaceConfig([], [{ id: 'e1', trigger: '😀x', replacement: 'SMILE' }])
    const m = matchAutoReplaceBeforeSpace('a😀x', customCfg)
    expect(m?.replacement).toBe('SMILE')
    // Also verify a word-char trigger preceded by a non-word surrogate-pair emoji matches
    const customCfg2 = compileAutoReplaceConfig([], [{ id: 'e2', trigger: 'ok', replacement: 'OK!' }])
    const m2 = matchAutoReplaceBeforeSpace('😀ok', customCfg2)
    expect(m2?.replacement).toBe('OK!')
  })
})

describe('v0.17.0 hardening: editorView source contracts', () => {
  const editorViewSrc = readFileSync(
    resolve(__dirname, '../src/view/editorView.ts'),
    'utf-8'
  )

  it('sets data-content-offset / baseOffset in renderTaskListItemContent and renderFootnoteDefContent', () => {
    const taskFnIdx = editorViewSrc.indexOf('renderTaskListItemContent(')
    const taskBody = editorViewSrc.slice(taskFnIdx, taskFnIdx + 1600)
    expect(taskBody).toContain('data-content-offset')

    const fnDefIdx = editorViewSrc.indexOf('renderFootnoteDefContent(')
    const fnDefBody = editorViewSrc.slice(fnDefIdx, fnDefIdx + 1600)
    expect(fnDefBody).toContain('data-content-offset')
  })

  it('shouldSkipAutoReplace skips BlockKind.HtmlBlock', () => {
    const fnIdx = editorViewSrc.indexOf('shouldSkipAutoReplace(')
    const body = editorViewSrc.slice(fnIdx, fnIdx + 600)
    expect(body).toContain('BlockKind.HtmlBlock')
  })

  it('excludes .mu-table-cell-content and .mu-codeblock-content in copy/cut but preserves paste', () => {
    const copyIdx = editorViewSrc.indexOf("bindContainer('copy'")
    const pasteIdx = editorViewSrc.indexOf("bindContainer('paste'")
    const copyCutBlock = editorViewSrc.slice(copyIdx, pasteIdx)
    expect(copyCutBlock).toContain('.mu-table-cell-content')
    expect(copyCutBlock).toContain('.mu-codeblock-content')
    expect(copyCutBlock).toContain('text/html')

    const pasteBlock = editorViewSrc.slice(pasteIdx, pasteIdx + 800)
    expect(pasteBlock).not.toContain('.mu-table-cell-content')
    expect(pasteBlock).not.toContain('.mu-codeblock-content')
  })
})
