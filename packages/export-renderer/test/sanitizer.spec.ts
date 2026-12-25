import { describe, expect, it } from 'vitest'
import { sanitizeUrl } from '../src/sanitizer'

describe('sanitizeUrl protocol-relative hardening (A3-10)', () => {
  it('rejects protocol-relative URLs for links and images', () => {
    expect(sanitizeUrl('//evil.example/tracker.png', 'image')).toBe('')
    expect(sanitizeUrl('//evil.example/login', 'link')).toBe('')
    expect(sanitizeUrl('  //evil.example/x', 'link')).toBe('')
  })

  it('keeps single-slash root-relative and hash URLs', () => {
    expect(sanitizeUrl('/docs/guide.md', 'link')).toBe('/docs/guide.md')
    expect(sanitizeUrl('#section-1', 'link')).toBe('#section-1')
  })
})
