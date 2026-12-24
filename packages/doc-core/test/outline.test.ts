import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseOutlineWithLines, sliceSections } from '../src/outline.ts'
import { estimateTokensHeuristic, lineTokenPrefix } from '../src/tokens.ts'

const SAMPLE = [
  '---',
  'title: Demo',
  '---',
  '# Top',
  'Intro text',
  '```bash',
  '# not a heading inside fence',
  '~~~',
  '## also still inside backtick fence',
  '```',
  '## Architecture',
  'Overview',
  '### Storage',
  'Details',
  '## Testing',
  'Done'
].join('\n')

describe('parseOutlineWithLines & sliceSections', () => {
  test('skips frontmatter and fenced code blocks when parsing headings', () => {
    const outline = parseOutlineWithLines(SAMPLE)
    assert.deepEqual(
      outline.map((s) => ({ level: s.level, title: s.title, start: s.startLine, end: s.endLine })),
      [
        { level: 1, title: 'Top', start: 4, end: 16 },
        { level: 2, title: 'Architecture', start: 11, end: 14 },
        { level: 3, title: 'Storage', start: 13, end: 14 },
        { level: 2, title: 'Testing', start: 15, end: 16 }
      ]
    )
    assert.deepEqual(outline[2].headingPath, ['Top', 'Architecture', 'Storage'])
  })

  test('deduplicates nested subsections when includeSubsections is true', () => {
    const outline = parseOutlineWithLines(SAMPLE)
    const archId = outline[1].id
    const storageId = outline[2].id
    const sliced = sliceSections(SAMPLE, [archId, storageId], { includeSubsections: true })
    assert.equal(sliced.length, 1)
    assert.equal(sliced[0].title, 'Architecture')
    assert.ok(sliced[0].content.includes('### Storage'))
  })

  test('slices only own content when includeSubsections is false', () => {
    const outline = parseOutlineWithLines(SAMPLE)
    const sliced = sliceSections(SAMPLE, [outline[1].id], { includeSubsections: false })
    assert.equal(sliced.length, 1)
    assert.equal(sliced[0].endLine, 12)
    assert.ok(!sliced[0].content.includes('### Storage'))
  })

  test('matches reference tokenEstimate across whitespace/empty/CJK/CRLF edge cases and handles large docs linearly (R5-4-4)', () => {
    const tricky = [
      '---',
      'title: Tricky',
      '---',
      '',
      '#   Root Heading   ',
      '   leading spaces',
      '',
      '',
      '  ',
      '中文段落 with ASCII_123 & symbols!!   ',
      '## Child A',
      '',
      '   indented body',
      '### Grandchild',
      'line one',
      'line two',
      '#### Empty body',
      '## Child B',
      '```ts',
      '# fake heading',
      '```',
      'trailing   '
    ].join('\r\n')

    const lines = tricky.replace(/\r\n?/g, '\n').split('\n')
    const outline = parseOutlineWithLines(tricky)
    for (const sec of outline) {
      const expected = estimateTokensHeuristic(lines.slice(sec.startLine - 1, sec.endLine).join('\n')).tokens
      assert.equal(sec.tokenEstimate, expected, `tokenEstimate mismatch for ${sec.id}`)
    }

    // Large doc with 1,500 headings -> should finish comfortably well under 500ms in O(N)
    const bigParts: string[] = []
    for (let i = 0; i < 1500; i++) {
      bigParts.push(`## Section ${i}`)
      bigParts.push(`Body line ${i} with 中文 content and symbols #1!`)
      bigParts.push('')
    }
    const bigDoc = `# Master\n\n${bigParts.join('\n')}`
    const startMs = performance.now()
    const bigOutline = parseOutlineWithLines(bigDoc)
    const elapsedMs = performance.now() - startMs
    assert.equal(bigOutline.length, 1501)
    const bigLines = bigDoc.split('\n')
    const expectedRoot = estimateTokensHeuristic(bigLines.slice(0, bigOutline[0].endLine).join('\n')).tokens
    assert.equal(bigOutline[0].tokenEstimate, expectedRoot)
    const expectedMid = estimateTokensHeuristic(
      bigLines.slice(bigOutline[750].startLine - 1, bigOutline[750].endLine).join('\n')
    ).tokens
    assert.equal(bigOutline[750].tokenEstimate, expectedMid)
    assert.ok(elapsedMs < 500, `Expected O(N) outline parsing < 500ms, got ${elapsedMs.toFixed(1)}ms`)
  })

  test('lineTokenPrefix matches estimateTokensHeuristic for every (a, b) range across separator edge cases (R5-4-4)', () => {
    const simple = ['# A', 'foo', '# B', 'bar']
    const simpleOutline = parseOutlineWithLines(simple.join('\n'))
    assert.equal(simpleOutline[1].tokenEstimate, estimateTokensHeuristic('# B\nbar').tokens)
    const simpleEst = lineTokenPrefix(simple)
    assert.equal(simpleEst(2, 3), estimateTokensHeuristic('# B\nbar').tokens)

    const cases: string[][] = [
      ['# A', 'foo', '# B', 'bar'],
      ['', '# A', 'foo', '', '  ', '# B', '  bar', ''],
      ['', '', ''],
      ['a', '', 'b', ' ', 'c', '\t', 'd'],
      ['   ', '  x', 'y  ', '   z   ', ''],
      ['# H1', '中文', '## H2', 'end!', '  # H3  ', 'tail'],
      ['line\r', 'next', '', 'final']
    ]
    for (const lines of cases) {
      const est = lineTokenPrefix(lines)
      for (let a = 0; a < lines.length; a++) {
        for (let b = a; b < lines.length; b++) {
          const expected = estimateTokensHeuristic(lines.slice(a, b + 1).join('\n')).tokens
          assert.equal(est(a, b), expected, `mismatch on ${JSON.stringify(lines)} range (${a}, ${b})`)
        }
      }
    }
  })
})
