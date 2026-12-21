import assert from 'node:assert/strict'
import { test } from 'node:test'

import { countUnchangedByteDrift } from './fast-byte-drift.js'

test('countUnchangedByteDrift returns 0 when only inserted token was added', () => {
  const before = '# Title\n\nFirst paragraph.\n\nSecond paragraph with 中文.\n'
  const token = 'fast-gate-input-0'
  const after = '# Title\n\nFirst paragraph.' + token + '\n\nSecond paragraph with 中文.\n'

  assert.equal(countUnchangedByteDrift(before, after, token), 0)
})

test('countUnchangedByteDrift detects single-byte drift in an untouched paragraph', () => {
  const before = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n'
  const token = 'fast-gate-input-1'
  const after = '# Title\n\nFirst paragraph.' + token + '\n\nSecond paragraph.\n\nThird paragrapX.\n'

  assert.equal(countUnchangedByteDrift(before, after, token) >= 1, true)
})

test('countUnchangedByteDrift detects EOL drift in untouched paragraph separator', () => {
  const before = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n'
  const token = 'fast-gate-input-2'
  const after = '# Title\n\nFirst paragraph.' + token + '\n\nSecond paragraph.\r\n'

  assert.equal(countUnchangedByteDrift(before, after, token) >= 1, true)
})

test('countUnchangedByteDrift returns non-zero when inserted token is missing or duplicated', () => {
  const before = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n'
  const token = 'fast-gate-input-3'

  assert.equal(countUnchangedByteDrift(before, before, token) >= 1, true)
  const duplicated = '# Title\n\nFirst paragraph.' + token + '\n\nSecond paragraph.' + token + '\n'
  assert.equal(countUnchangedByteDrift(before, duplicated, token) >= 1, true)
})

test('countUnchangedByteDrift detects trailing newline added outside edited paragraph', () => {
  const before = '# Title\n\nFirst paragraph.\n\nLast paragraphxxxxxxxx'
  const token = 'fast-gate-input-4'
  const after = '# Title\n\nFirst paragraph.' + token + '\n\nLast paragraphxxxxxxxx\n'

  assert.equal(countUnchangedByteDrift(before, after, token) >= 1, true)
})

test('countUnchangedByteDrift preserves exact byte comparison for Buffer inputs', () => {
  const before = Buffer.from('# Title\n\n段落一。\n\n段落二。\n', 'utf8')
  const token = 'fast-gate-input-5'
  const cleanAfter = Buffer.from('# Title\n\n段落一。' + token + '\n\n段落二。\n', 'utf8')
  const driftedAfter = Buffer.from('# Title\n\n段落一。' + token + '\n\n段落三。\n', 'utf8')

  assert.equal(countUnchangedByteDrift(before, cleanAfter, token), 0)
  assert.equal(countUnchangedByteDrift(before, driftedAfter, token) >= 1, true)
})
