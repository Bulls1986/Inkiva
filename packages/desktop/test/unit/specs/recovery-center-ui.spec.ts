import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const readDesktop = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8')

const readLocale = (rel: string): Record<string, unknown> =>
  JSON.parse(readDesktop(rel)) as Record<string, unknown>

const resolvePath = (obj: Record<string, unknown>, dottedKey: string): unknown =>
  dottedKey.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object' && seg in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[seg]
    }
    return undefined
  }, obj)

describe('UX-71-01: recoveryCenter i18n completeness and long-path header layout', () => {
  it('contains zero hardcoded Chinese strings inside recoveryCenter/index.vue', () => {
    const vueSrc = readDesktop('src/renderer/src/components/recoveryCenter/index.vue')
    expect(vueSrc).toContain('useI18n')
    expect(vueSrc).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('provides matching en.json and zh-CN.json entries for all keys referenced by recoveryCenter', () => {
    const vueSrc = readDesktop('src/renderer/src/components/recoveryCenter/index.vue')
    const enLocale = readLocale('static/locales/en.json')
    const zhLocale = readLocale('static/locales/zh-CN.json')

    const keyMatches = Array.from(vueSrc.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g), (m) => m[1] ?? '').filter(Boolean)
    expect(keyMatches.length).toBeGreaterThan(20)

    for (const key of new Set(keyMatches)) {
      const enVal = resolvePath(enLocale, key)
      const zhVal = resolvePath(zhLocale, key)
      expect(typeof enVal === 'string' && enVal.length > 0, `en.json missing ${key}`).toBe(true)
      expect(typeof zhVal === 'string' && zhVal.length > 0, `zh-CN.json missing ${key}`).toBe(true)

      const enPlaceholders = Array.from(String(enVal).matchAll(/\{([^}]+)\}/g), (m) => m[1]).sort()
      const zhPlaceholders = Array.from(String(zhVal).matchAll(/\{([^}]+)\}/g), (m) => m[1]).sort()
      expect(enPlaceholders, `placeholder mismatch on ${key}`).toEqual(zhPlaceholders)
    }

    // Preserve zh-CN copy anchored by existing recovery E2E and visual regression tests.
    expect(resolvePath(zhLocale, 'recoveryCenter.reviewAction')).toBe('查看恢复内容')
    expect(resolvePath(zhLocale, 'recoveryCenter.currentFile')).toBe('当前文件')
    expect(resolvePath(zhLocale, 'recoveryCenter.recoveredVersion')).toBe('恢复版本')
    expect(resolvePath(zhLocale, 'recoveryCenter.openAsNewDocument')).toBe('作为新文档打开恢复稿')
    expect(String(resolvePath(zhLocale, 'recoveryCenter.documentNoteUntitled'))).toContain('尚未另存为')
  })

  it('constrains the recovery preview header path with min-width: 0, ellipsis, tooltip, and non-wrapping toggle buttons', () => {
    const vueSrc = readDesktop('src/renderer/src/components/recoveryCenter/index.vue')

    expect(vueSrc).toMatch(/class="recovery-preview-title"/)
    expect(vueSrc).toMatch(/\.recovery-preview-title\s*\{[^}]*min-width:\s*0[^}]*flex:\s*1/)
    expect(vueSrc).toMatch(/\.recovery-preview-toggle\s*\{[^}]*(flex-shrink:\s*0|flex:\s*0\s+0\s+auto)/)
    expect(vueSrc).toMatch(/<p\s+:title=/)
  })
})
