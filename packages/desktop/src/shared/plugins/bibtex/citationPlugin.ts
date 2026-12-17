import type { Context, PluginFunction } from '@inkiva/kernel'
import type { CitationEntry, CitationLibrarySnapshot } from '@shared/citation/types'
import { searchCitations } from '@shared/citation/citationSearch'
import { resolveEffectiveBibPaths, type ResolvedBibPaths } from '@shared/citation/frontmatterBib'

export const BIBTEX_CITATION_SERVICE_NAME = 'bibtex-citation'

export interface BibtexPluginConfig {
  globalBibPath?: string
  globalCslPath?: string
  homeDir?: string
}

export interface BibtexCitationServiceApi {
  setSnapshot(snapshot: CitationLibrarySnapshot): void
  getSnapshot(): CitationLibrarySnapshot
  getEntryByKey(key: string): CitationEntry | null
  search(query: string, limit?: number): CitationEntry[]
  resolvePathsForDocument(markdown: string, documentPath?: string | null): ResolvedBibPaths
  buildPandocArgsForDocument(markdown: string, documentPath?: string | null): string[]
}

export interface BibtexCitationPluginOptions {
  initialConfig?: BibtexPluginConfig
  onDispose?: () => void
}

const EMPTY_SNAPSHOT: CitationLibrarySnapshot = {
  sourcePath: null,
  cslPath: null,
  sourceOrigin: 'none',
  entries: []
}

/**
 * Official @inkiva/kernel plugin for BL-063 (.bib / CSL-JSON citations).
 * When disabled, the plugin is never registered or its EffectScope is disposed,
 * guaranteeing zero listeners, zero watchers, and zero editing hot-path overhead.
 */
export const createBibtexCitationPlugin = (
  options: BibtexCitationPluginOptions = {}
): PluginFunction<BibtexPluginConfig | void> => {
  return function bibtexCitationPlugin(ctx: Context, runtimeConfig?: BibtexPluginConfig | void) {
    const config: BibtexPluginConfig = {
      ...(options.initialConfig ?? {}),
      ...(runtimeConfig ?? {})
    }

    let snapshot: CitationLibrarySnapshot = { ...EMPTY_SNAPSHOT }
    let entryByKey = new Map<string, CitationEntry>()
    let entryByLowerKey = new Map<string, CitationEntry>()

    const rebuildIndex = (entries: CitationEntry[]): void => {
      entryByKey = new Map()
      entryByLowerKey = new Map()
      for (const entry of entries) {
        if (!entryByKey.has(entry.key)) {
          entryByKey.set(entry.key, entry)
        }
        const lower = entry.key.toLowerCase()
        if (!entryByLowerKey.has(lower)) {
          entryByLowerKey.set(lower, entry)
        }
      }
    }

    const api: BibtexCitationServiceApi = {
      setSnapshot(next: CitationLibrarySnapshot): void {
        snapshot = next
        rebuildIndex(next.entries)
      },

      getSnapshot(): CitationLibrarySnapshot {
        return snapshot
      },

      getEntryByKey(key: string): CitationEntry | null {
        const trimmed = key.trim()
        if (!trimmed) return null
        return entryByKey.get(trimmed) ?? entryByLowerKey.get(trimmed.toLowerCase()) ?? null
      },

      search(query: string, limit = 20): CitationEntry[] {
        return searchCitations(snapshot.entries, query, limit)
      },

      resolvePathsForDocument(markdown: string, documentPath?: string | null): ResolvedBibPaths {
        return resolveEffectiveBibPaths({
          markdown,
          documentPath,
          globalBibPath: config.globalBibPath,
          globalCslPath: config.globalCslPath,
          homeDir: config.homeDir
        })
      },

      buildPandocArgsForDocument(markdown: string, documentPath?: string | null): string[] {
        const resolved = resolveEffectiveBibPaths({
          markdown,
          documentPath,
          globalBibPath: config.globalBibPath,
          globalCslPath: config.globalCslPath,
          homeDir: config.homeDir
        })
        if (!resolved.bibPath) return []
        const args = ['--citeproc', `--bibliography=${resolved.bibPath}`]
        if (resolved.cslPath) {
          args.push(`--csl=${resolved.cslPath}`)
        }
        return args
      }
    }

    ctx.provide(BIBTEX_CITATION_SERVICE_NAME, api)

    ctx.effect(() => {
      snapshot = { ...EMPTY_SNAPSHOT }
      entryByKey.clear()
      entryByLowerKey.clear()
      options.onDispose?.()
    })
  }
}
