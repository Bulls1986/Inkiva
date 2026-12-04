import { describe, expect, it } from 'vitest'

import { checkPathExcludePattern } from 'common/filesystem/paths'

describe('checkPathExcludePattern', () => {
  it('returns false for empty or invalid paths and empty pattern lists', () => {
    expect(checkPathExcludePattern('', ['*.md'])).toBe(false)
    expect(checkPathExcludePattern('D:\\docs\\note.md', [])).toBe(false)
  })

  it('matches Windows backslash paths containing brackets and parentheses accurately', () => {
    const winPath = 'D:\\docs\\[2026]\\note(1).md'
    expect(checkPathExcludePattern(winPath, ['*.tmp'])).toBe(false)
    expect(checkPathExcludePattern(winPath, ['*.md'])).toBe(true)
    expect(checkPathExcludePattern(winPath, ['**/[[]2026[]]/*'])).toBe(true)
    expect(checkPathExcludePattern(winPath, ['note(1).md'])).toBe(true)
  })

  it('treats backslashes in Windows exclude patterns as path separators instead of escapes', () => {
    const draftPath = 'D:\\docs\\drafts\\note(1).md'
    expect(checkPathExcludePattern(draftPath, ['**\\drafts\\**'])).toBe(true)
    expect(checkPathExcludePattern('D:\\docs\\published\\note(1).md', ['**\\drafts\\**'])).toBe(false)
  })

  it('matches macOS NFD filenames against NFC exclude patterns', () => {
    const nfdPath = '/Users/a/Café/résumé.md'.normalize('NFD')
    const nfcPattern = 'résumé.md'.normalize('NFC')
    expect(checkPathExcludePattern(nfdPath, [nfcPattern])).toBe(true)
  })

  it('safely ignores empty or non-string exclude pattern entries', () => {
    const malformedPatterns = [undefined, null, 123, '', '*.tmp'] as unknown as string[]
    expect(checkPathExcludePattern('D:\\docs\\note.md', malformedPatterns)).toBe(false)
    expect(checkPathExcludePattern('D:\\docs\\note.tmp', malformedPatterns)).toBe(true)
  })
})
