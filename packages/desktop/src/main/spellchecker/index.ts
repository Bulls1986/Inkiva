import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, type Session } from 'electron'
import log from 'electron-log'
import { isOsx } from '../config'
import type {
  SpellcheckerDictionaryEventPayload,
  SpellcheckerDictionaryStatus,
  SpellcheckerSetLanguagesResult
} from '@shared/types/ipc'

const CJK_LANG_TAG_RE = /^(?:zh|ja|ko)(?:-|$)/i
const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const ASCII_TOKEN_LETTER_RE = /\p{L}/u

interface PendingLanguageUpdate {
  previousLanguages: string[]
  addedLanguages: Set<string>
}

interface AttachedSessionState {
  windows: Set<BrowserWindow>
  failureCallbacks: Set<(languageCode: string) => void>
  pendingUpdate: PendingLanguageUpdate | null
}

const sessionStateMap = new WeakMap<Session, AttachedSessionState>()

export interface SpellcheckerPreferencesAdapter {
  setItemsAcknowledged?: (settings: Record<string, unknown>) => unknown
}

export interface SpellcheckerListenerOptions {
  preferences?: SpellcheckerPreferencesAdapter
}

let registeredPreferences: SpellcheckerPreferencesAdapter | null = null

/**
 * Exclude CJK language codes from Chromium Hunspell list so mixed CJK/Latin
 * prose does not ask Hunspell for non-existent CJK `.bdic` packages.
 */
export const isCjkOrExcludedSpellcheckLanguage = (languageCode: string): boolean =>
  CJK_LANG_TAG_RE.test(languageCode.trim())

/**
 * Exempt CJK spans and pure numeric/punctuation tokens from spellchecking.
 */
export const shouldExemptFromSpellcheck = (token: string): boolean => {
  const trimmed = token.trim()
  if (!trimmed) return true
  if (CJK_SCRIPT_RE.test(trimmed)) return true
  return !ASCII_TOKEN_LETTER_RE.test(trimmed)
}

/**
 * Normalize multi-language spellchecker selections into a deduplicated,
 * Chromium-accepted array while filtering out CJK tags.
 */
export const normalizeSpellcheckerLanguages = (
  languages: unknown,
  availableLanguages?: readonly string[],
  fallback = 'en-US'
): string[] => {
  const rawList = Array.isArray(languages)
    ? languages.filter((item): item is string => typeof item === 'string')
    : typeof languages === 'string'
      ? [languages]
      : []

  const availableByLower = new Map<string, string>()
  if (availableLanguages && availableLanguages.length > 0) {
    for (const avail of availableLanguages) {
      availableByLower.set(avail.toLowerCase(), avail)
    }
  }

  const normalized: string[] = []
  const seen = new Set<string>()
  for (const candidate of rawList) {
    const trimmed = candidate.trim()
    if (!trimmed || isCjkOrExcludedSpellcheckLanguage(trimmed)) continue
    const lower = trimmed.toLowerCase()
    if (availableByLower.size > 0 && !availableByLower.has(lower)) continue
    const canonical = availableByLower.get(lower) ?? trimmed
    if (seen.has(lower)) continue
    seen.add(lower)
    normalized.push(canonical)
  }

  if (normalized.length > 0) {
    return normalized
  }

  const fallbackLower = fallback.toLowerCase()
  if (availableByLower.size > 0) {
    const matchedFallback = availableByLower.get(fallbackLower)
    if (matchedFallback) return [matchedFallback]
    const firstAvailable = availableLanguages?.[0]
    return firstAvailable ? [firstAvailable] : [fallback]
  }
  return [fallback]
}

/**
 * Resolve which `.bdic` dictionary files are already cached under Electron's
 * userData `Dictionaries` folder.
 */
export const getCachedSpellcheckLanguages = async(
  availableLanguages: readonly string[],
  userDataPath?: string
): Promise<string[]> => {
  if (isOsx) return []
  const dictDir = path.join(userDataPath ?? app.getPath('userData'), 'Dictionaries')
  let entries: string[]
  try {
    entries = await readdir(dictDir)
  } catch {
    return []
  }

  const bdicFiles = entries
    .filter((name) => name.toLowerCase().endsWith('.bdic'))
    .map((name) => name.toLowerCase())

  const cached: string[] = []
  for (const lang of availableLanguages) {
    const prefix = lang.toLowerCase()
    const base = prefix.split('-')[0]
    const matched = bdicFiles.some(
      (file) =>
        file.startsWith(`${prefix}-`) ||
        file === `${prefix}.bdic` ||
        (base ? file.startsWith(`${base}-`) : false)
    )
    if (matched) {
      cached.push(lang)
    }
  }
  return cached
}

/**
 * Attach Chromium session dictionary download lifecycle listeners once per
 * session so download failures revert pending uncached additions safely.
 */
export const attachSpellcheckerSessionEvents = (
  win: BrowserWindow,
  onDownloadFailure?: (languageCode: string) => void
): void => {
  if (isOsx) return
  const session = win?.webContents?.session
  if (!session || typeof session.on !== 'function') return

  let state = sessionStateMap.get(session)
  if (!state) {
    state = {
      windows: new Set<BrowserWindow>(),
      failureCallbacks: new Set<(languageCode: string) => void>(),
      pendingUpdate: null
    }
    sessionStateMap.set(session, state)

    const broadcast = (payload: SpellcheckerDictionaryEventPayload): void => {
      for (const targetWin of state?.windows ?? []) {
        if (typeof targetWin.isDestroyed === 'function' && targetWin.isDestroyed()) continue
        targetWin.webContents?.send('mt::spellchecker-dictionary-event', payload)
      }
    }

    session.on('spellcheck-dictionary-download-begin', (_event, languageCode: string) => {
      broadcast({ type: 'download-begin', languageCode })
    })

    session.on('spellcheck-dictionary-download-success', (_event, languageCode: string) => {
      if (state?.pendingUpdate) {
        state.pendingUpdate.addedLanguages.delete(languageCode.toLowerCase())
        if (state.pendingUpdate.addedLanguages.size === 0) {
          state.pendingUpdate = null
        }
      }
      broadcast({ type: 'download-success', languageCode })
    })

    session.on('spellcheck-dictionary-download-failure', (_event, languageCode: string) => {
      log.warn(`Spellcheck dictionary download failed for ${languageCode}`)
      let revertedTo: string[] | undefined
      const currentState = state
      const pending = currentState?.pendingUpdate
      if (currentState && pending && pending.addedLanguages.has(languageCode.toLowerCase())) {
        revertedTo = [...pending.previousLanguages]
        currentState.pendingUpdate = null
        try {
          session.setSpellCheckerLanguages(revertedTo)
        } catch (err) {
          log.warn('Failed to revert spellchecker languages after dictionary download error', err)
        }
        try {
          registeredPreferences?.setItemsAcknowledged?.({
            spellcheckerLanguages: revertedTo
          })
        } catch (err) {
          log.warn('Failed to persist spellchecker language rollback', err)
        }
      }
      for (const cb of state?.failureCallbacks ?? []) {
        cb(languageCode)
      }
      broadcast({
        type: 'download-failure',
        languageCode,
        ...(revertedTo ? { revertedTo } : {})
      })
    })
  }

  state.windows.add(win)
  if (onDownloadFailure) {
    state.failureCallbacks.add(onDownloadFailure)
  }
}

/**
 * Add the given word to the spellchecker dictionary.
 */
export const addToDictionary = (win: BrowserWindow, word: string): boolean => {
  return win.webContents.session.addWordToSpellCheckerDictionary(word)
}

/**
 * Remove the given word from the spellchecker dictionary.
 */
export const removeFromDictionary = (win: BrowserWindow, word: string): boolean => {
  return win.webContents.session.removeWordFromSpellCheckerDictionary(word)
}

/**
 * Returns a list of all words in the custom dictionary.
 */
export const getCustomDictionaryWords = async(win: BrowserWindow): Promise<string[]> => {
  return win.webContents.session.listWordsInSpellCheckerDictionary()
}

/**
 * Sets whether to enable the builtin spell checker.
 */
export const setSpellCheckerEnabled = (win: BrowserWindow, enabled: boolean): boolean => {
  win.webContents.session.setSpellCheckerEnabled(enabled)
  return win.webContents.session.isSpellCheckerEnabled() === enabled
}

/**
 * Apply multiple parallel spellchecker languages on Windows/Linux session.
 */
export const setSpellCheckerLanguages = (win: BrowserWindow, languages: string[]): string[] => {
  if (isOsx) return []
  const session = win.webContents.session
  const applied = normalizeSpellcheckerLanguages(
    languages,
    session.availableSpellCheckerLanguages
  )
  session.setSpellCheckerLanguages(applied)
  return applied
}

/**
 * Switch the spellchecker to a single language (legacy single-lang helper).
 */
export const switchLanguage = (win: BrowserWindow, lang: string): void => {
  setSpellCheckerLanguages(win, [lang])
}

/**
 * Returns the list of available spellchecker languages, or empty on macOS
 * where the OS spellchecker is used and language is auto-detected.
 */
export const getAvailableDictionaries = (win: BrowserWindow): string[] => {
  if (!win.webContents.session.isSpellCheckerEnabled) {
    console.warn('Spell Checker not available but dictionaries requested.')
    return []
  } else if (isOsx) {
    return []
  }

  const availableLanguages = win.webContents.session.availableSpellCheckerLanguages

  return availableLanguages.length > 0 ? availableLanguages : ['en-US']
}

export const getSpellcheckerDictionaryStatus = async(
  win: BrowserWindow
): Promise<SpellcheckerDictionaryStatus> => {
  if (isOsx) {
    return {
      isOsx: true,
      availableLanguages: [],
      cachedLanguages: [],
      activeLanguages: []
    }
  }
  const session = win.webContents.session
  const availableLanguages = getAvailableDictionaries(win)
  const cachedLanguages = await getCachedSpellcheckLanguages(availableLanguages)
  const activeLanguages =
    typeof session.getSpellCheckerLanguages === 'function'
      ? session.getSpellCheckerLanguages()
      : []

  return {
    isOsx: false,
    availableLanguages,
    cachedLanguages,
    activeLanguages
  }
}

const registerSpellcheckerHandlers = (options?: SpellcheckerListenerOptions): void => {
  registeredPreferences = options?.preferences ?? null
  ipcMain.handle('mt::spellchecker-remove-word', async(e, word: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    return removeFromDictionary(win, word)
  })
  ipcMain.handle('mt::spellchecker-switch-language', async(e, lang: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) switchLanguage(win, lang)
    return null
  })
  ipcMain.handle(
    'mt::spellchecker-set-languages',
    async(e, languages: unknown): Promise<SpellcheckerSetLanguagesResult> => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) {
        return { ok: false, applied: [], error: 'Window unavailable' }
      }
      if (!Array.isArray(languages)) {
        return { ok: false, applied: [], error: 'Languages must be an array' }
      }
      if (isOsx) {
        return { ok: true, applied: [] }
      }

      attachSpellcheckerSessionEvents(win)
      const session = win.webContents.session
      const state = sessionStateMap.get(session)
      const previous =
        typeof session.getSpellCheckerLanguages === 'function'
          ? session.getSpellCheckerLanguages()
          : []
      try {
        const applied = setSpellCheckerLanguages(
          win,
          languages.filter((item): item is string => typeof item === 'string')
        )
        if (state) {
          const existingPending = state.pendingUpdate
          const baseline = existingPending ? [...existingPending.previousLanguages] : [...previous]
          const baselineLower = new Set(baseline.map((item) => item.toLowerCase()))
          const added = new Set(
            applied.map((item) => item.toLowerCase()).filter((item) => !baselineLower.has(item))
          )
          state.pendingUpdate =
            added.size > 0
              ? {
                previousLanguages: baseline,
                addedLanguages: added
              }
              : null
        }
        return { ok: true, applied }
      } catch (error) {
        return {
          ok: false,
          applied: previous,
          error: error instanceof Error ? error.message : String(error)
        }
      }
    }
  )
  ipcMain.handle('mt::spellchecker-get-available-dictionaries', async(e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return []
    return getAvailableDictionaries(win)
  })
  ipcMain.handle('mt::spellchecker-get-dictionary-status', async(e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) {
      return {
        isOsx,
        availableLanguages: [],
        cachedLanguages: [],
        activeLanguages: []
      }
    }
    return getSpellcheckerDictionaryStatus(win)
  })
  // We have to set a language or call `switchLanguage` on Linux and Windows.
  ipcMain.handle('mt::spellchecker-set-enabled', async(e, enabled: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    if (!setSpellCheckerEnabled(win, enabled)) {
      log.warn(`Failed to (de-)activate spell checking on editor (id=${win.id}).`)
      return false
    }
    return true
  })
  ipcMain.handle('mt::spellchecker-get-custom-dictionary-words', async(e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return []
    return getCustomDictionaryWords(win)
  })
}

export default registerSpellcheckerHandlers
