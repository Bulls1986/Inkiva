import { describe, expect, it } from 'vitest'
import {
  clampLineNumber,
  resolveBlockTargetForLine
} from '../../../src/renderer/src/util/lineNavigation'

describe('BL-026 sourceLineStart -> blockIndex navigation mapping', () => {
  it('maps lines across frontmatter, headings, paragraphs, and fenced code blocks', () => {
    const md = [
      '---',
      'title: Spec',
      '---',
      '',
      '# Title One',
      '',
      'First paragraph line 1',
      'First paragraph line 2',
      '',
      '```ts',
      'const a = 1',
      'const b = 2',
      '```',
      '',
      '## Section Two'
    ].join('\n')

    expect(resolveBlockTargetForLine(md, 5)).toMatchObject({
      blockIndex: 1,
      line: 5,
      intraBlockLineOffset: 0
    })
    expect(resolveBlockTargetForLine(md, 8)).toMatchObject({
      blockIndex: 2,
      line: 8,
      intraBlockLineOffset: 1
    })
    expect(resolveBlockTargetForLine(md, 11)).toMatchObject({
      blockIndex: 3,
      line: 11,
      intraBlockLineOffset: 1
    })
    expect(resolveBlockTargetForLine(md, 15)).toMatchObject({
      blockIndex: 4,
      line: 15,
      intraBlockLineOffset: 0
    })
  })

  it('clamps out-of-range lines to the last line and block without throwing', () => {
    const md = '# A\n\nParagraph\n\n## B'
    expect(clampLineNumber(999999, 5)).toBe(5)
    expect(resolveBlockTargetForLine(md, 999999)).toMatchObject({
      blockIndex: 2,
      line: 5
    })
  })

  it('resolves distant blocks in a 220-heading virtualized long document', () => {
    const sections = Array.from({ length: 220 }, (_, i) => `# Heading ${i + 1}\n\nBody ${i + 1}`)
    const md = sections.join('\n\n')
    // Each section has 4 lines (`# H`, empty, `Body`, empty); Heading 200 starts at line 199*4 + 1 = 797
    const target = resolveBlockTargetForLine(md, 797)
    expect(target?.line).toBe(797)
    expect(target?.blockIndex).toBe(199 * 2)
  })
})
