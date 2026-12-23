import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest'

interface MockI18nUtils {
  loadTranslations: Mock
}

// Window.i18nUtils is required in the runtime contextBridge typing, but in
// this unit test we install a mock with `vi.fn` and remove it between specs.
const win = window as unknown as { i18nUtils?: MockI18nUtils }

describe('Simplified Chinese menu translations', () => {
  it('uses a clean Theme menu label without a literal mnemonic suffix', () => {
    const localePath = resolve(process.cwd(), 'static/locales/zh-CN.json')
    const locale = JSON.parse(readFileSync(localePath, 'utf8')) as {
      menu: { theme: { theme: string } }
    }

    expect(locale.menu.theme.theme).toBe('主题')
    expect(locale.menu.theme.theme).not.toMatch(/\(&[A-Za-z]\)$/)
  })
})

describe('renderer i18n language loading', () => {
  beforeEach(() => {
    vi.resetModules()
    win.i18nUtils = {
      loadTranslations: vi.fn((locale: string) => ({
        locale,
        menu: {
          file: {
            file: 'File'
          }
        }
      }))
    }
  })

  afterEach(() => {
    delete win.i18nUtils
  })

  it('does not reload the default English locale', async() => {
    const { setLanguage, getCurrentLanguage } = await import('../../../src/renderer/src/i18n')

    setLanguage('en')

    expect(win.i18nUtils!.loadTranslations).not.toHaveBeenCalled()
    expect(getCurrentLanguage()).to.equal('en')
  })

  it('loads an unavailable locale only once', async() => {
    const { setLanguage } = await import('../../../src/renderer/src/i18n')

    setLanguage('zh-CN')
    setLanguage('zh-CN')

    expect(win.i18nUtils!.loadTranslations).toHaveBeenCalledTimes(1)
    expect(win.i18nUtils!.loadTranslations).toHaveBeenCalledWith('zh-CN')
  })
})

// Issue #4046: exporting HTML/PDF surfaced an "Unexpected renderer process
// error" — a vue-i18n message-compiler SyntaxError (code 9,
// NOT_ALLOW_NEST_PLACEHOLDER) thrown while lazily compiling a translation whose
// value contained a nested placeholder (e.g. literal `{{type}}`). A single
// malformed translation must degrade to raw text, never crash the renderer.
describe('renderer i18n malformed-message resilience (issue #4046)', () => {
  beforeEach(() => {
    vi.resetModules()
    win.i18nUtils = { loadTranslations: vi.fn() }
  })

  afterEach(() => {
    delete win.i18nUtils
  })

  interface TestComposer {
    setLocaleMessage: (locale: string, message: Record<string, unknown>) => void
    locale: { value: string }
    t: (key: string, named?: Record<string, unknown>) => string
  }

  it('does not throw when a registered message contains a nested placeholder', async() => {
    const { i18n } = await import('../../../src/renderer/src/i18n')
    const composer = i18n.global as unknown as TestComposer

    composer.setLocaleMessage('xx', { export: { failed: 'Failed {{type}} export' } })
    composer.locale.value = 'xx'

    expect(() => composer.t('export.failed', { type: 'PDF' })).not.toThrow()
    expect(composer.t('export.failed', { type: 'PDF' })).toBe('Failed {{type}} export')
  })

  it('still interpolates well-formed messages', async() => {
    const { i18n } = await import('../../../src/renderer/src/i18n')
    const composer = i18n.global as unknown as TestComposer

    composer.setLocaleMessage('xx', { greeting: 'Hello {name}' })
    composer.locale.value = 'xx'

    expect(composer.t('greeting', { name: 'World' })).toBe('Hello World')
  })
})

const flattenLocale = (
  obj: Record<string, unknown>,
  prefix = '',
  out = new Map<string, unknown>()
): Map<string, unknown> => {
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenLocale(value as Record<string, unknown>, fullKey, out)
    } else {
      out.set(fullKey, value)
    }
  }
  return out
}

const extractPlaceholders = (value: string): string[] =>
  Array.from(value.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort()

describe('locale key and placeholder alignment', () => {
  const localesDir = resolve(process.cwd(), 'static/locales')
  const readLocaleJson = (file: string): Record<string, unknown> =>
    JSON.parse(readFileSync(resolve(localesDir, file), 'utf8')) as Record<string, unknown>

  it('keeps en.json and zh-CN.json leaf keys, non-empty values, and placeholders aligned', () => {
    const enMap = flattenLocale(readLocaleJson('en.json'))
    const zhMap = flattenLocale(readLocaleJson('zh-CN.json'))

    const missingInZh = [...enMap.keys()].filter((key) => !zhMap.has(key))
    const missingInEn = [...zhMap.keys()].filter((key) => !enMap.has(key))
    expect(missingInZh, 'keys missing in zh-CN.json').toEqual([])
    expect(missingInEn, 'extra keys in zh-CN.json missing from en.json').toEqual([])

    const emptyValues: string[] = []
    const placeholderMismatches: Array<{ key: string; en: string[]; zh: string[] }> = []

    for (const [key, enVal] of enMap.entries()) {
      const zhVal = zhMap.get(key)
      if (typeof enVal !== 'string' || enVal.trim().length === 0) emptyValues.push(`en:${key}`)
      if (typeof zhVal !== 'string' || zhVal.trim().length === 0) emptyValues.push(`zh-CN:${key}`)
      if (typeof enVal === 'string' && typeof zhVal === 'string') {
        const enPh = extractPlaceholders(enVal)
        const zhPh = extractPlaceholders(zhVal)
        if (enPh.join(',') !== zhPh.join(',')) {
          placeholderMismatches.push({ key, en: enPh, zh: zhPh })
        }
      }
    }

    expect(emptyValues, 'empty or non-string locale values').toEqual([])
    expect(placeholderMismatches, 'placeholder mismatches between en.json and zh-CN.json').toEqual([])
  })

  it('ships welcome copy with {shortcut} placeholder for every supported locale', () => {
    const localeFiles = readdirSync(localesDir).filter(
      (entry) => entry.endsWith('.json') && !entry.endsWith('.min.json')
    )
    expect(localeFiles.length).toBeGreaterThanOrEqual(10)

    for (const file of localeFiles) {
      const locale = readLocaleJson(file) as { recent?: Record<string, string> }
      expect(locale.recent?.welcomeTitle, file).toBeTruthy()
      expect(locale.recent?.welcomeDescription, file).toBeTruthy()
      expect(locale.recent?.openFile, file).toBeTruthy()
      expect(locale.recent?.quickOpen, file).toContain('{shortcut}')
      expect(locale.recent?.missingAction, file).toBeTruthy()
    }
  })
})

describe('common i18n unpackaged locale fallback', () => {
  const originalCwd = process.cwd()
  const originalNodeEnv = process.env.NODE_ENV
  const originalPerfTesting = process.env.PERF_TESTING
  const originalResourcesPathDescriptor = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  const tempDirs: string[] = []

  const makeTempDir = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  const setResourcesPath = (value: string | undefined): void => {
    Object.defineProperty(process, 'resourcesPath', {
      value,
      configurable: true,
      writable: true
    })
  }

  const loadCommonI18n = async() => {
    const mod = await import('../../../src/common/i18n')
    mod.clearCache()
    return mod
  }

  beforeEach(() => {
    vi.resetModules()
    delete process.env.NODE_ENV
    delete process.env.PERF_TESTING
    process.chdir(originalCwd)
    setResourcesPath(undefined)
  })

  afterEach(() => {
    process.chdir(originalCwd)
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = originalNodeEnv
    }
    if (originalPerfTesting === undefined) {
      delete process.env.PERF_TESTING
    } else {
      process.env.PERF_TESTING = originalPerfTesting
    }
    if (originalResourcesPathDescriptor) {
      Object.defineProperty(process, 'resourcesPath', originalResourcesPathDescriptor)
    } else {
      delete (process as { resourcesPath?: string }).resourcesPath
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('falls back to local static/locales when NODE_ENV is not development and resourcesPath lacks locales', async() => {
    const emptyResources = makeTempDir('inkiva-empty-resources-')
    setResourcesPath(emptyResources)
    const { getTranslation } = await loadCommonI18n()

    expect(getTranslation('menu.file.file', 'zh-CN')).toBe('文件')
  })

  it('prefers packaged process.resourcesPath/static/locales/<lang>.min.json when present', async() => {
    const packagedResources = makeTempDir('inkiva-packaged-resources-')
    const localesDir = join(packagedResources, 'static', 'locales')
    mkdirSync(localesDir, { recursive: true })
    writeFileSync(
      join(localesDir, 'zh-CN.min.json'),
      JSON.stringify({ menu: { file: { file: '打包文件' } } }),
      'utf8'
    )
    setResourcesPath(packagedResources)
    const { getTranslation } = await loadCommonI18n()

    expect(getTranslation('menu.file.file', 'zh-CN')).toBe('打包文件')
  })

  it('resolves local static/locales when launched from repository root or an unrelated cwd', async() => {
    const emptyResources = makeTempDir('inkiva-empty-resources-')
    const repoRoot = resolve(originalCwd, '../..')
    const unrelatedCwd = makeTempDir('inkiva-unrelated-cwd-')
    setResourcesPath(emptyResources)

    process.chdir(repoRoot)
    const fromRoot = await loadCommonI18n()
    expect(fromRoot.getTranslation('menu.file.file', 'zh-CN')).toBe('文件')

    process.chdir(unrelatedCwd)
    const fromUnrelated = await loadCommonI18n()
    expect(fromUnrelated.getTranslation('menu.file.file', 'zh-CN')).toBe('文件')
  })

  it('prefers <lang>.min.json over <lang>.json in local fallback directories', async() => {
    const emptyResources = makeTempDir('inkiva-empty-resources-')
    const localCwd = makeTempDir('inkiva-local-cwd-')
    const localesDir = join(localCwd, 'static', 'locales')
    mkdirSync(localesDir, { recursive: true })
    writeFileSync(
      join(localesDir, 'zh-CN.min.json'),
      JSON.stringify({ menu: { file: { file: '压缩文件' } } }),
      'utf8'
    )
    writeFileSync(
      join(localesDir, 'zh-CN.json'),
      JSON.stringify({ menu: { file: { file: '原始文件' } } }),
      'utf8'
    )
    setResourcesPath(emptyResources)
    process.chdir(localCwd)

    const { getTranslation } = await loadCommonI18n()
    expect(getTranslation('menu.file.file', 'zh-CN')).toBe('压缩文件')
  })

  it('handles undefined process.resourcesPath without throwing TypeError', async() => {
    setResourcesPath(undefined)
    const { getTranslation } = await loadCommonI18n()

    expect(getTranslation('menu.file.file', 'zh-CN')).toBe('文件')
  })
})
