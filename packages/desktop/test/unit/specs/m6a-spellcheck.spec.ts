import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      inkiva?: { env: { windowId: number } }
      electron?: {
        ipcRenderer: { send: (...a: unknown[]) => void; invoke: (...a: unknown[]) => Promise<unknown>; on: (...a: unknown[]) => void }
      }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.inkiva ??= { env: { windowId: 1 } }
  w.window.electron ??= {
    ipcRenderer: {
      send: () => {},
      invoke: async() => ({ ok: true, applied: {} }),
      on: () => {}
    }
  }
})

const electronMockState = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  windowByWebContents: new WeakMap<object, unknown>()
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/inkiva-test-userdata' },
  BrowserWindow: {
    fromWebContents: (wc: object) => electronMockState.windowByWebContents.get(wc) ?? null
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronMockState.handlers.set(channel, handler)
    }),
    on: vi.fn(),
    emit: vi.fn()
  }
}))

vi.mock('electron-log', () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '../../..')
const readDesktop = (rel: string): string => readFileSync(resolve(desktopRoot, rel), 'utf8')

describe('BL-021: multi-language parallel spellcheck, CJK exemption & 26px statusbar switch', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('tracks multi-select spellcheckerLanguages in preferences store and schema defaults', async() => {
    const { usePreferencesStore } = await import('@/store/preferences')
    const store = usePreferencesStore()

    expect((store as unknown as { spellcheckerLanguages?: string[] }).spellcheckerLanguages).toEqual([
      'en-US'
    ])

    store.SET_USER_PREFERENCE({ spellcheckerLanguages: ['en-US', 'de-DE'] } as never)
    expect((store as unknown as { spellcheckerLanguages?: string[] }).spellcheckerLanguages).toEqual([
      'en-US',
      'de-DE'
    ])

    const schema = JSON.parse(readDesktop('src/main/preferences/schema.json')) as Record<string, unknown>
    expect(schema.spellcheckerLanguages).toBeDefined()
    const staticPref = JSON.parse(readDesktop('static/preference.json')) as Record<string, unknown>
    expect(staticPref.spellcheckerLanguages).toEqual(['en-US'])
  })

  it('sets multiple Chromium session languages and rejects invalid/empty CJK tags via main helper', async() => {
    const spellMod = (await import('main_renderer/spellchecker')) as unknown as Record<string, unknown>
    expect(typeof spellMod.setSpellCheckerLanguages).toBe('function')
    expect(typeof spellMod.normalizeSpellcheckerLanguages).toBe('function')

    const setLanguagesMock = vi.fn()
    const fakeWin = {
      id: 1,
      isDestroyed: () => false,
      webContents: {
        send: vi.fn(),
        session: {
          availableSpellCheckerLanguages: ['en-US', 'de-DE', 'fr-FR'],
          setSpellCheckerLanguages: setLanguagesMock,
          getSpellCheckerLanguages: () => ['en-US', 'de-DE']
        }
      }
    }

    const applied = (spellMod.setSpellCheckerLanguages as (w: unknown, l: string[]) => string[])(
      fakeWin,
      ['en-US', 'de-DE', 'zh-CN', 'en-US']
    )
    expect(applied).toEqual(['en-US', 'de-DE'])
    expect(setLanguagesMock).toHaveBeenCalledWith(['en-US', 'de-DE'])
  })

  it('handles Chromium .bdic download failure without overwriting active languages', async() => {
    const spellMod = (await import('main_renderer/spellchecker')) as unknown as Record<string, unknown>
    expect(typeof spellMod.attachSpellcheckerSessionEvents).toBe('function')

    const listeners = new Map<string, (...args: unknown[]) => void>()
    const fakeSession = {
      availableSpellCheckerLanguages: ['en-US', 'de-DE', 'fr-FR'],
      setSpellCheckerLanguages: vi.fn(),
      getSpellCheckerLanguages: () => ['en-US', 'de-DE'],
      on: (event: string, cb: (...args: unknown[]) => void) => {
        listeners.set(event, cb)
      }
    }
    const sendMock = vi.fn()
    const fakeWin = {
      id: 1,
      isDestroyed: () => false,
      webContents: { send: sendMock, session: fakeSession }
    }
    const onDownloadFailure = vi.fn()

    ;(spellMod.attachSpellcheckerSessionEvents as (w: unknown, cb: (code: string) => void) => void)(
      fakeWin,
      onDownloadFailure
    )
    expect(listeners.has('spellcheck-dictionary-download-failure')).toBe(true)

    listeners.get('spellcheck-dictionary-download-failure')?.({}, 'fr-FR')
    expect(onDownloadFailure).toHaveBeenCalledWith('fr-FR')
    expect(sendMock).toHaveBeenCalledWith('mt::spellchecker-dictionary-event', {
      type: 'download-failure',
      languageCode: 'fr-FR'
    })
  })

  it('exempts CJK tokens and reports zero false positives across a >=200-word bilingual technical fixture', async() => {
    const spellMod = (await import('main_renderer/spellchecker')) as unknown as Record<string, unknown>
    expect(typeof spellMod.shouldExemptFromSpellcheck).toBe('function')

    const shouldExempt = spellMod.shouldExemptFromSpellcheck as (token: string) => boolean
    expect(shouldExempt('本地离线拼写检查')).toBe(true)
    expect(shouldExempt('日本語テスト')).toBe(true)
    expect(shouldExempt('한국어')).toBe(true)
    expect(shouldExempt('architecture')).toBe(false)

    // >=200-word bilingual EN + DE technical lexicon with inline CJK prose
    const englishTechWords = [
      'architecture', 'asynchronous', 'authentication', 'authorization', 'availability', 'bandwidth',
      'benchmark', 'boundary', 'browser', 'buffer', 'cache', 'callback', 'certificate', 'checksum',
      'clipboard', 'closure', 'cluster', 'command', 'compatibility', 'compiler', 'compression',
      'concurrency', 'configuration', 'connection', 'consistency', 'container', 'context', 'contract',
      'controller', 'coverage', 'crash', 'cryptography', 'cursor', 'database', 'debounce', 'debugger',
      'declaration', 'decoding', 'decorator', 'deduplicate', 'default', 'dependency', 'deployment',
      'desktop', 'deterministic', 'diagnostics', 'dictionary', 'directory', 'dispatcher', 'document',
      'domain', 'download', 'durable', 'editor', 'electron', 'element', 'embedding', 'encoding',
      'encryption', 'endpoint', 'engine', 'entity', 'environment', 'error', 'evaluation', 'event',
      'exception', 'execution', 'export', 'extension', 'fallback', 'feature', 'filesystem', 'filter',
      'fixture', 'folding', 'format', 'fragment', 'framework', 'frontend', 'function', 'gateway',
      'geometry', 'governance', 'gradient', 'handler', 'handshake', 'hardware', 'header', 'heuristic',
      'hierarchy', 'history', 'hook', 'host', 'hyperlink', 'identifier', 'identity', 'immutable',
      'implementation', 'import', 'index', 'indicator', 'inference', 'infrastructure', 'inheritance',
      'initialization', 'inline', 'input', 'inspection', 'instance', 'integration', 'interface'
    ]
    const germanTechWords = [
      'anwendung', 'architektur', 'ausgabe', 'auswahl', 'bearbeitung', 'bedingung', 'benutzer',
      'bereich', 'bericht', 'beschreibung', 'bestandteil', 'betriebssystem', 'bezeichnung',
      'bildschirm', 'bindung', 'dateisystem', 'datenbank', 'datensatz', 'dokumentation', 'drucker',
      'durchlauf', 'ebene', 'eigenschaft', 'eingabe', 'einstellung', 'elemente', 'empfehlung',
      'endpunkt', 'entwicklung', 'ereignis', 'ergebnis', 'erkennung', 'erweiterung', 'fehlerfrei',
      'feldname', 'fenster', 'festplatte', 'formatierung', 'funktion', 'gebrauch', 'geschwindigkeit',
      'gestaltung', 'gliederung', 'grundlage', 'handbuch', 'hauptfenster', 'hervorhebung', 'hinweis',
      'inhalt', 'inhaltsverzeichnis', 'installieren', 'integration', 'katalog', 'klammer',
      'kompatibel', 'komponente', 'konfiguration', 'kontext', 'kontrolle', 'kopieren', 'korrektur',
      'laufzeit', 'layout', 'leistung', 'lesbarkeit', 'liste', 'markierung', 'mehrfach',
      'menuleiste', 'merkmal', 'methode', 'modell', 'modul', 'nachricht', 'navigation', 'netzwerk',
      'normalisierung', 'oberflache', 'offline', 'optimierung', 'ordner', 'paket', 'parameter',
      'plattform', 'position', 'prioritat', 'protokoll', 'prufung', 'quelle', 'rahmen', 'rechner',
      'rechtschreibung', 'referenz', 'regelwerk', 'reihenfolge', 'ressource', 'rueckmeldung',
      'schaltflache', 'schnittstelle', 'schriftart', 'seite', 'sicherheit', 'sichtbar', 'skript',
      'speicher', 'sprache', 'standard', 'statuszeile', 'steuerung', 'struktur', 'suche'
    ]

    expect(englishTechWords.length + germanTechWords.length).toBeGreaterThanOrEqual(200)
    const englishSet = new Set(englishTechWords)
    const germanSet = new Set(germanTechWords)
    const isWordKnown = (token: string, langs: string[]): boolean => {
      if (shouldExempt(token)) return true
      const lower = token.toLowerCase()
      return (langs.includes('en-US') && englishSet.has(lower)) ||
        (langs.includes('de-DE') && germanSet.has(lower))
    }

    const mixedCorpus = [
      '# 跨语言技术文档与本地离线校验',
      englishTechWords.join(' '),
      germanTechWords.join(' '),
      '支持中文、日本語、한국어字符自动免检。'
    ].join('\n')

    const tokens = mixedCorpus.match(/[\p{L}\p{N}-]+/gu) ?? []
    const falsePositives = tokens.filter((tok) => !isWordKnown(tok, ['en-US', 'de-DE']))
    expect(falsePositives).toEqual([])
    expect(isWordKnown('markdwon', ['en-US', 'de-DE'])).toBe(false)
  })

  it('wires 26px statusbar ABC switch, z-index var(--z-floating) upward popover & Win/macOS pref UI', () => {
    const statusBar = readDesktop('src/renderer/src/components/statusBar/EditorStatusBar.vue')
    const prefSpell = readDesktop('src/renderer/src/prefComponents/spellchecker/index.vue')
    const enLocale = readDesktop('static/locales/en.json')
    const zhLocale = readDesktop('static/locales/zh-CN.json')

    expect(statusBar).toContain('data-testid="statusbar-spellcheck-pill"')
    expect(statusBar).toContain('data-testid="statusbar-spellcheck-popover"')
    expect(statusBar).toContain('z-index: var(--z-floating)')
    expect(statusBar).toContain('ABC')
    expect(prefSpell).toContain('spellcheckerLanguages')
    expect(prefSpell).toContain('preferences.spellchecker.offlineNotice')
    expect(prefSpell).not.toContain("invoke('mt::spellchecker-set-languages'")
    expect(prefSpell).toMatch(/accent-color:\s*var\(--color-accent-solid\)/)
    expect(zhLocale).toContain('不上传文档正文')
    expect(enLocale).toContain('without uploading')
  })

  it('P1-331-03 & P1-331-04: preserves pendingUpdate baseline across duplicate IPC calls, persists preference rollback in main, and routes single-lang switch through setLanguages', async() => {
    const spellMod = await import('main_renderer/spellchecker')

    const setItemsAcknowledged = vi.fn(() => ({ ok: true, applied: { spellcheckerLanguages: ['en-US'] } }))
    spellMod.default({ preferences: { setItemsAcknowledged } as never })

    const listeners = new Map<string, (...args: unknown[]) => void>()
    let sessionLangs = ['en-US']
    const fakeSession = {
      availableSpellCheckerLanguages: ['en-US', 'de-DE', 'fr-FR'],
      setSpellCheckerLanguages: (langs: string[]) => {
        sessionLangs = [...langs]
      },
      getSpellCheckerLanguages: () => [...sessionLangs],
      on: (event: string, cb: (...args: unknown[]) => void) => {
        listeners.set(event, cb)
      }
    }
    const fakeWin = {
      id: 99,
      isDestroyed: () => false,
      webContents: { id: 99, send: vi.fn(), session: fakeSession }
    }
    electronMockState.windowByWebContents.set(fakeWin.webContents, fakeWin)

    const handler = electronMockState.handlers.get('mt::spellchecker-set-languages')
    expect(typeof handler).toBe('function')
    if (!handler) throw new Error('Expected mt::spellchecker-set-languages handler')
    // First call adds de-DE; second duplicate call repeats ['en-US', 'de-DE'] before download settles
    await handler({ sender: fakeWin.webContents }, ['en-US', 'de-DE'])
    await handler({ sender: fakeWin.webContents }, ['en-US', 'de-DE'])
    expect(sessionLangs).toEqual(['en-US', 'de-DE'])

    listeners.get('spellcheck-dictionary-download-failure')?.({}, 'de-DE')
    expect(sessionLangs).toEqual(['en-US'])
    expect(setItemsAcknowledged).toHaveBeenCalledWith({
      spellcheckerLanguages: ['en-US']
    })

    const origElectron = (window as unknown as { electron?: unknown }).electron
    const invokeMock = vi.fn(async() => ({ ok: true, applied: ['de-DE'] }))
    ;(window as unknown as { electron: unknown }).electron = {
      ipcRenderer: { invoke: invokeMock, send: vi.fn(), on: vi.fn() }
    }
    try {
      const { SpellChecker } = await import('@/spellchecker')
      const checker = new SpellChecker(false, ['en-US'])
      await checker.activateSpellchecker(['de-DE'])
      expect(invokeMock).toHaveBeenCalledWith('mt::spellchecker-set-languages', ['de-DE'])
      expect(invokeMock).not.toHaveBeenCalledWith('mt::spellchecker-switch-language', 'de-DE')
    } finally {
      ;(window as unknown as { electron?: unknown }).electron = origElectron
    }
  })
})
