import { describe, expect, it } from 'vitest'
import path from 'node:path'
import parseArgs from '../../../src/main/cli/parser'
import { parseCliPathTarget } from '../../../src/main/cli/pathTarget'

describe('BL-026 CLI path target parser', () => {
  it('parses Windows drive paths with :line without misinterpreting the drive colon', () => {
    const target = parseCliPathTarget('C:\\repo\\docs\\spec.md:42', 'C:\\repo', () => false)
    expect(target).toEqual({
      filePath: 'C:\\repo\\docs\\spec.md',
      line: 42,
      column: undefined
    })
  })

  it('parses Windows drive paths without :line as plain file paths', () => {
    const target = parseCliPathTarget('C:\\repo\\docs\\spec.md', 'C:\\repo', () => false)
    expect(target).toEqual({
      filePath: 'C:\\repo\\docs\\spec.md',
      line: undefined,
      column: undefined
    })
  })

  it('parses relative paths with :line:col and spaces', () => {
    const cwd = path.resolve('C:\\workspace\\project')
    const target = parseCliPathTarget('./My Doc.md:12:5', cwd, () => false)
    expect(target).toEqual({
      filePath: path.resolve(cwd, 'My Doc.md'),
      line: 12,
      column: 5
    })
  })

  it('prefers an existing real file whose name contains :digits over stripping :line', () => {
    const cwd = path.resolve('C:\\workspace\\project')
    const literalPath = path.resolve(cwd, 'foo:12.md')
    const target = parseCliPathTarget('foo:12.md', cwd, (candidate) => candidate === literalPath)
    expect(target).toEqual({
      filePath: literalPath,
      line: undefined,
      column: undefined
    })
  })

  it('ignores non-positive line numbers and non-numeric suffixes without throwing', () => {
    const cwd = path.resolve('C:\\workspace\\project')
    expect(parseCliPathTarget('notes.md:0', cwd, () => false)).toEqual({
      filePath: path.resolve(cwd, 'notes.md'),
      line: undefined,
      column: undefined
    })
    expect(parseCliPathTarget('notes.md:abc', cwd, () => false)).toEqual({
      filePath: path.resolve(cwd, 'notes.md:abc'),
      line: undefined,
      column: undefined
    })
  })

  it('does not expose any 3-3b headless export flags in parseArgs', () => {
    expect(() => parseArgs(['--export', 'pdf'], false)).toThrow()
    expect(() => parseArgs(['--pdf'], false)).toThrow()
    expect(() => parseArgs(['--html'], false)).toThrow()
  })
})
