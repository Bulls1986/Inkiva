import fs from 'fs'
import path from 'path'

export type Translations = Record<string, unknown>

const SUPPORTED_LANGUAGES = ['en', 'zh-CN', 'zh-TW', 'es', 'fr', 'de', 'ja', 'ko', 'pt', 'tr'] as const

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

let translationsCache: Record<string, Translations> = {}

/**
 * Collects candidate local translation file paths across cwd (desktop package
 * or monorepo root) and ancestors of `__dirname`, preferring `.min.json` over
 * raw `.json` within each directory.
 */
function collectLocalLocaleCandidates(language: string): string[] {
  const candidates: string[] = []
  const seen = new Set<string>()
  const addRoot = (localesDir: string): void => {
    for (const fileName of [`${language}.min.json`, `${language}.json`]) {
      const candidate = path.join(localesDir, fileName)
      if (!seen.has(candidate)) {
        seen.add(candidate)
        candidates.push(candidate)
      }
    }
  }

  const cwd = process.cwd()
  addRoot(path.join(cwd, 'static', 'locales'))
  addRoot(path.join(cwd, 'packages', 'desktop', 'static', 'locales'))

  if (typeof __dirname === 'string' && __dirname.length > 0) {
    let dir = __dirname
    for (let depth = 0; depth < 6; depth += 1) {
      addRoot(path.join(dir, 'static', 'locales'))
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }

  return candidates
}

/**
 * Resolves the translation file path for `language`.
 * Used in both main and preload processes, so it avoids main-only globals such
 * as `global.__static`. In non-dev environments it prefers the packaged
 * `process.resourcesPath/static/locales/<lang>.min.json`, and falls back to
 * local `static/locales` when running unpackaged (`electron .`, preview, etc.).
 */
function resolveLocalePath(language: string): string | null {
  const isDevLike = process.env.NODE_ENV === 'development' || process.env.PERF_TESTING === 'true'
  if (!isDevLike && typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    const packagedMinPath = path.join(
      process.resourcesPath,
      'static',
      'locales',
      `${language}.min.json`
    )
    if (fs.existsSync(packagedMinPath)) {
      return packagedMinPath
    }
  }

  for (const candidate of collectLocalLocaleCandidates(language)) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }

  return null
}

/**
 * Loads the translation file for the specified language. Falls back to English
 * on error; returns null if even the English fallback can't be loaded.
 */
function loadTranslations(language: string): Translations | null {
  if (translationsCache[language]) {
    return translationsCache[language]
  }

  try {
    const localePath = resolveLocalePath(language)

    if (!localePath) {
      throw new Error(`Translation file not found for language: ${language}`)
    }

    const content = fs.readFileSync(localePath, 'utf8')

    const translationData: Translations = JSON.parse(content)

    translationsCache[language] = translationData
    return translationData
  } catch (error) {
    console.error('Error loading translation:', error)
    if (language !== 'en') {
      return loadTranslations('en')
    }
    return null
  }
}

/**
 * Gets the translated text. Supports dot-separated nested keys; substitutes
 * `{param}` tokens with values from the optional `params` map.
 */
function getTranslation(
  key: string,
  language: string = 'en',
  params: Record<string, string | number> = {}
): string {
  const translations = loadTranslations(language)

  if (!translations) {
    return key
  }

  const keys = key.split('.')
  let probe: unknown = translations

  for (const segment of keys) {
    if (probe && typeof probe === 'object' && segment in (probe as Record<string, unknown>)) {
      probe = (probe as Record<string, unknown>)[segment]
    } else {
      return key
    }
  }

  if (typeof probe !== 'string') {
    return key
  }

  let result = probe
  for (const [param, replacement] of Object.entries(params)) {
    result = result.replace(new RegExp(`\\{${param}\\}`, 'g'), String(replacement))
  }

  return result
}

function getSupportedLanguages(): string[] {
  return [...SUPPORTED_LANGUAGES]
}

function isLanguageSupported(language: string): boolean {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language)
}

function clearCache(): void {
  translationsCache = {}
}

function getAllTranslations(language: string): Translations | null {
  return loadTranslations(language)
}

export {
  getTranslation,
  getSupportedLanguages,
  isLanguageSupported,
  clearCache,
  getAllTranslations,
  loadTranslations
}
