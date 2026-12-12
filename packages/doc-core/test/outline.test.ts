import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseOutlineWithLines, sliceSections } from '../src/outline.ts'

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
})
