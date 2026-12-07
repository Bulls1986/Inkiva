import { isOsx } from '@/util'
import type {
  SpellcheckerDictionaryStatus,
  SpellcheckerSetLanguagesResult
} from '@shared/types/ipc'

/**
 * High level spell checker API based on Chromium built-in spell checker.
 */
export class SpellChecker {
  enabled: boolean
  currentSpellcheckerLanguage: string
  currentSpellcheckerLanguages: string[]
  isProviderAvailable: boolean

  constructor(enabled = true, lang: string | string[] = '') {
    this.enabled = enabled
    if (Array.isArray(lang)) {
      this.currentSpellcheckerLanguages = lang.length > 0 ? [...lang] : ['en-US']
      this.currentSpellcheckerLanguage = this.currentSpellcheckerLanguages[0] ?? 'en-US'
    } else {
      this.currentSpellcheckerLanguage = lang
      this.currentSpellcheckerLanguages = lang ? [lang] : []
    }

    // Helper to forbid the usage of the spell checker (e.g. failed to create
    // native spell checker), even if spell checker is enabled in settings.
    this.isProviderAvailable = true
  }

  /**
   * Whether the spell checker is available and enabled.
   */
  get isEnabled(): boolean {
    return this.isProviderAvailable && this.enabled
  }

  /**
   * Enable the spell checker and apply language list (or fallback).
   */
  async activateSpellchecker(lang?: string | string[]): Promise<boolean> {
    try {
      this.enabled = true
      this.isProviderAvailable = true
      if (isOsx) {
        await window.electron.ipcRenderer.invoke('mt::spellchecker-set-enabled', true)
        return true
      }
      const rawNext = Array.isArray(lang)
        ? lang
        : lang
          ? [lang]
          : this.currentSpellcheckerLanguages.length > 0
            ? this.currentSpellcheckerLanguages
            : [this.currentSpellcheckerLanguage]
      const nextLangs = Array.from(rawNext, (item) => String(item)).filter(Boolean)
      if (nextLangs.length <= 1 && nextLangs[0]) {
        return await this.switchLanguage(nextLangs[0])
      }
      const result = await this.setLanguages(nextLangs)
      return result.ok
    } catch (error) {
      this.deactivateSpellchecker()
      throw error
    }
  }

  /**
   * Disables the native spell checker.
   */
  deactivateSpellchecker(): void {
    this.enabled = false
    this.isProviderAvailable = false
    window.electron.ipcRenderer.invoke('mt::spellchecker-set-enabled', false)
  }

  /**
   * Return the primary language.
   */
  get lang(): string {
    if (this.isEnabled) {
      return this.currentSpellcheckerLanguage
    }
    return ''
  }

  set lang(lang: string) {
    this.currentSpellcheckerLanguage = lang
    if (lang) {
      this.currentSpellcheckerLanguages = [lang]
    }
  }

  get languages(): string[] {
    return this.isEnabled ? [...this.currentSpellcheckerLanguages] : []
  }

  set languages(langs: string[]) {
    this.currentSpellcheckerLanguages = [...langs]
    if (langs[0]) {
      this.currentSpellcheckerLanguage = langs[0]
    }
  }

  /**
   * Apply multiple parallel spellchecker languages on Windows/Linux.
   */
  async setLanguages(langs: string[]): Promise<SpellcheckerSetLanguagesResult> {
    if (isOsx) {
      return { ok: true, applied: [] }
    }
    if (!Array.isArray(langs) || langs.length === 0) {
      throw new Error('Expected at least one language for spell checker.')
    }
    if (!this.isEnabled) {
      return { ok: false, applied: this.currentSpellcheckerLanguages }
    }
    const plainLanguages = Array.from(langs, (item) => String(item))
    const result = (await window.electron.ipcRenderer.invoke(
      'mt::spellchecker-set-languages',
      plainLanguages
    )) as SpellcheckerSetLanguagesResult
    if (result?.ok) {
      this.languages = result.applied
    }
    return result
  }

  /**
   * Explicitly switch the language to a single specific language.
   */
  async switchLanguage(lang: string): Promise<boolean> {
    if (isOsx) {
      return true
    } else if (!lang) {
      throw new Error('Expected non-empty language for spell checker.')
    } else if (this.isEnabled) {
      await window.electron.ipcRenderer.invoke('mt::spellchecker-switch-language', lang)
      this.lang = lang
      return true
    }
    return false
  }

  /**
   * Returns a list of available dictionaries.
   */
  static async getAvailableDictionaries(): Promise<string[]> {
    if (isOsx) {
      return []
    }
    return window.electron.ipcRenderer.invoke('mt::spellchecker-get-available-dictionaries')
  }

  /**
   * Returns available, cached (.bdic), and active dictionary status.
   */
  static async getDictionaryStatus(): Promise<SpellcheckerDictionaryStatus> {
    if (isOsx) {
      return {
        isOsx: true,
        availableLanguages: [],
        cachedLanguages: [],
        activeLanguages: []
      }
    }
    return window.electron.ipcRenderer.invoke('mt::spellchecker-get-dictionary-status')
  }
}
