import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { CitationEntry, CitationLibrarySnapshot } from '@shared/citation/types'
import type { BibtexCitationServiceApi } from '@shared/plugins/bibtex/citationPlugin'
import { pluginHost } from '@/services/pluginHost/pluginHost'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'

const BIBTEX_PLUGIN_ID = 'builtin.bibtex-citation'
const BIBTEX_CITATION_SERVICE_NAME = 'bibtex-citation'

const EMPTY_SNAPSHOT: CitationLibrarySnapshot = {
  sourcePath: null,
  cslPath: null,
  sourceOrigin: 'none',
  entries: []
}

export const useCitationStore = defineStore('citation', () => {
  const preferencesStore = usePreferencesStore()
  const editorStore = useEditorStore()

  const snapshot = ref<CitationLibrarySnapshot>({ ...EMPTY_SNAPSHOT })
  const loading = ref(false)

  let unregisterPlugin: (() => void) | null = null
  let unbindUpdateListener: (() => void) | null = null
  let loadSeq = 0

  const enabled = computed(() => Boolean(preferencesStore.bibtexPluginEnabled))
  const globalBibPath = computed(() => preferencesStore.bibtexLibraryPath ?? '')
  const globalCslPath = computed(() => preferencesStore.bibtexCslPath ?? '')
  const entries = computed<CitationEntry[]>(() => snapshot.value.entries)

  const getService = (): BibtexCitationServiceApi | null => {
    return pluginHost.ctx.get<BibtexCitationServiceApi>(BIBTEX_CITATION_SERVICE_NAME) ?? null
  }

  const ensureRegistered = (): void => {
    if (unregisterPlugin) return
    unregisterPlugin = pluginHost.register({
      id: BIBTEX_PLUGIN_ID,
      activationEvents: [
        'onDocumentSyntax:citation',
        'onFileExtension:.bib',
        'onFileExtension:.csl',
        'onCommand:citation.*'
      ],
      idleDisposeMs: 300_000,
      isBusy: () => loading.value || (enabled.value && snapshot.value.entries.length > 0),
      load: async() => {
        const mod = await import('@shared/plugins/bibtex/citationPlugin')
        return mod.createBibtexCitationPlugin({
          initialConfig: {
            globalBibPath: globalBibPath.value,
            globalCslPath: globalCslPath.value
          }
        })
      }
    })
  }

  const disposePlugin = (): void => {
    loadSeq += 1
    loading.value = false
    if (unbindUpdateListener) {
      unbindUpdateListener()
      unbindUpdateListener = null
    }
    if (unregisterPlugin) {
      unregisterPlugin()
      unregisterPlugin = null
    }
    snapshot.value = { ...EMPTY_SNAPSHOT }
    if (typeof window !== 'undefined') {
      window.citation?.unwatch?.().catch(() => undefined)
    }
  }

  const ensureActivated = async(): Promise<BibtexCitationServiceApi | null> => {
    ensureRegistered()
    await pluginHost.activate(BIBTEX_PLUGIN_ID)
    pluginHost.touch(BIBTEX_PLUGIN_ID)
    if (!unbindUpdateListener && typeof window !== 'undefined' && window.citation?.onLibraryUpdated) {
      unbindUpdateListener = window.citation.onLibraryUpdated((nextSnapshot) => {
        if (!enabled.value) return
        snapshot.value = nextSnapshot
        const service = getService()
        if (service) {
          service.setSnapshot(nextSnapshot)
          return
        }
        // Re-activate after idle eviction so .bib updates never leave the
        // citation search service silently dead while the plugin stays enabled.
        void ensureActivated()
          .then((activated) => {
            if (enabled.value && activated) {
              activated.setSnapshot(snapshot.value)
            }
          })
          .catch((err) => {
            console.error('Failed to reactivate citation plugin on library update:', err)
          })
      })
    }
    return getService()
  }

  const refreshLibrary = async(): Promise<void> => {
    if (!enabled.value) {
      disposePlugin()
      return
    }
    const file = editorStore.currentFile
    const seq = ++loadSeq
    const service = await ensureActivated()
    if (seq !== loadSeq || !enabled.value || !service) {
      return
    }

    if (typeof window === 'undefined' || !window.citation?.loadLibrary) {
      return
    }

    loading.value = true
    try {
      const next = await window.citation.loadLibrary({
        markdown: file?.markdown ?? '',
        documentPath: file?.pathname ?? null,
        globalBibPath: globalBibPath.value,
        globalCslPath: globalCslPath.value
      })
      if (seq !== loadSeq || !enabled.value) return
      snapshot.value = next
      service.setSnapshot(next)
    } catch (error) {
      if (seq !== loadSeq) return
      snapshot.value = {
        ...EMPTY_SNAPSHOT,
        error: error instanceof Error ? error.message : String(error)
      }
      service.setSnapshot(snapshot.value)
    } finally {
      if (seq === loadSeq) {
        loading.value = false
      }
    }
  }

  const search = (query: string, limit = 20): CitationEntry[] => {
    if (!enabled.value) return []
    const service = getService()
    if (!service) return []
    pluginHost.touch(BIBTEX_PLUGIN_ID)
    return service.search(query, limit)
  }

  const getByKey = (key: string): CitationEntry | null => {
    if (!enabled.value) return null
    const service = getService()
    if (!service) return null
    pluginHost.touch(BIBTEX_PLUGIN_ID)
    return service.getEntryByKey(key)
  }

  // Register lazily so startup keeps active === 0 and load() === 0
  ensureRegistered()

  watch(
    [
      enabled,
      globalBibPath,
      globalCslPath,
      () => editorStore.currentFile?.id ?? '',
      () => editorStore.currentFile?.pathname ?? ''
    ],
    ([isEnabled]) => {
      if (!isEnabled) {
        disposePlugin()
        return
      }
      void refreshLibrary()
    },
    { immediate: true }
  )

  return {
    enabled,
    loading,
    snapshot,
    entries,
    refreshLibrary,
    disposePlugin,
    search,
    getByKey
  }
})
