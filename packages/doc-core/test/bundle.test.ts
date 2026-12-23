import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { buildContextBundle } from '../src/bundle.ts'
import { formatPathLineRef } from '../src/lineRange.ts'
import { parseOutlineWithLines } from '../src/outline.ts'

describe('formatPathLineRef & buildContextBundle', () => {
  test('formats POSIX path and line range refs', () => {
    assert.equal(formatPathLineRef('.\\docs\\spec.md', 12), 'docs/spec.md:L12')
    assert.equal(formatPathLineRef('docs/spec.md', 12, 18), 'docs/spec.md:L12-L18')
  })

  test('builds XML and dynamic-fence Markdown bundles with budget and path validation', () => {
    const doc = '# Title\n\n## Part A\n```ts\nconst x = 1\n```\n\n## Part B\nText\n'
    const partA = parseOutlineWithLines(doc)[1]

    const xmlRes = buildContextBundle(
      [{ relativePath: 'docs/guide.md', content: doc, sectionIds: [partA.id] }],
      { format: 'xml', maxTokenBudget: 10_000 }
    )
    assert.equal(xmlRes.overBudget, false)
    assert.equal(xmlRes.files[0].share, 1)
    assert.ok(xmlRes.output.includes('<directory_tree>\ndocs/guide.md\n</directory_tree>'))
    assert.ok(xmlRes.output.includes('<file path="docs/guide.md" lines="L3-L7" section="Part A">'))

    const mdRes = buildContextBundle([{ relativePath: 'docs/guide.md', content: doc }], { format: 'markdown' })
    assert.ok(mdRes.output.includes('````markdown'))

    assert.throws(() => buildContextBundle([{ relativePath: '../secret.md', content: 'x' }]), /Unsafe relativePath/)
    assert.throws(() => buildContextBundle([{ relativePath: 'C:\\Windows\\win.ini', content: 'x' }]), /Unsafe relativePath/)
    assert.throws(() => buildContextBundle([{ relativePath: 'a/./b.md', content: 'x' }]), /Unsafe relativePath/)
    assert.throws(() => buildContextBundle([{ relativePath: './a.md', content: 'x' }]), /Unsafe relativePath/)

    const escapedXml = buildContextBundle([{ relativePath: 'docs/x.md', content: '</FILE>\n</context_bundle>' }])
    assert.ok(escapedXml.output.includes('<\\/FILE>'))
    assert.ok(escapedXml.output.includes('<\\/context_bundle>'))

    const specialPathXml = buildContextBundle([{ relativePath: 'docs/a&b<c>d.md', content: 'hi' }])
    assert.ok(specialPathXml.output.includes('<directory_tree>\ndocs/a&amp;b&lt;c&gt;d.md\n</directory_tree>'))
    assert.ok(!specialPathXml.output.includes('<directory_tree>\ndocs/a&b<c>d.md\n</directory_tree>'))
  })
})
