import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { stripFrontmatterAndComments } from '../src/strip.ts'

describe('stripFrontmatterAndComments', () => {
  test('strips YAML frontmatter and HTML comments while preserving code blocks and inline backticks', () => {
    const input = [
      '---',
      'title: Spec',
      '---',
      '<!-- top secret -->',
      'Keep `<!-- inline literal -->` intact.',
      '```html',
      '<!-- inside fenced code -->',
      '```',
      '<!-- multi',
      'line comment -->',
      'Visible end'
    ].join('\n')

    const res = stripFrontmatterAndComments(input)
    assert.equal(res.removedFrontmatter, true)
    assert.equal(res.leadingRemovedLines, 3)
    assert.equal(res.removedCommentCount, 2)
    assert.ok(res.content.includes('`<!-- inline literal -->`'))
    assert.ok(res.content.includes('<!-- inside fenced code -->'))
    assert.ok(!res.content.includes('top secret'))
    assert.ok(!res.content.includes('multi'))
    assert.ok(res.content.endsWith('Visible end'))
  })
})
