import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { Context, type ForkHandle } from '@inkiva/kernel'
import type { CitationEntry, CitationLibrarySnapshot } from '@shared/citation/types'
import {
  BIBTEX_CITATION_SERVICE_NAME,
  createBibtexCitationPlugin,
  type BibtexCitationServiceApi
} from '@shared/plugins/bibtex/citationPlugin'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'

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

  let kernelCtx: Context | null = null
  let kernelHandle: ForkHandle | null = null
  let unbindUpdateListener: (() => void) | null = null
  let loadSeq = 0

  const enabled = computed(() => Boolean(preferencesStore.bibtexPluginEnabled))
  const globalBibPath = computed(() => preferencesStore.bibtexLibraryPath ?? '')
  const globalCslPath = computed(() => preferencesStore.bibtexCslPath ?? '')
  const entries = computed<CitationEntry[]>(() => snapshot.value.entries)

  const getService = (): BibtexCitationServiceApi | null => {
    if (!kernelCtx) return null
    return kernelCtx.get<BibtexCitationServiceApi>(BIBTEX_CITATION_SERVICE_NAME) ?? null
  }

  const disposePlugin = (): void => {
    loadSeq += 1
    loading.value = false
    if (unbindUpdateListener) {
      unbindUpdateListener()
      unbindUpdateListener = null
    }
    if (kernelHandle) {
      kernelHandle.dispose()
      kernelHandle = null
    }
    if (kernelCtx) {
      kernelCtx.scope.dispose()
      kernelCtx = null
    }
    snapshot.value = { ...EMPTY_SNAPSHOT }
    if (typeof window !== 'undefined') {
      window.citation?.unwatch?.().catch(() => undefined)
    }
  }

  const mountPlugin = (): BibtexCitationServiceApi => {
    if (kernelHandle) {
      kernelHandle.dispose()
      kernelHandle = null
    }
    if (!kernelCtx) {
      kernelCtx = new Context()
    }
    kernelHandle = kernelCtx.plugin(
      createBibtexCitationPlugin({
        initialConfig: {
          globalBibPath: globalBibPath.value,
          globalCslPath: globalCslPath.value
        }
      })
    )
    if (!unbindUpdateListener && typeof window !== 'undefined' && window.citation?.onLibraryUpdated) {
      unbindUpdateListener = window.citation.onLibraryUpdated((nextSnapshot) => {
        if (!enabled.value) return
        snapshot.value = nextSnapshot
        getService()?.setSnapshot(nextSnapshot)
      })
    }
    return getService() as BibtexCitationServiceApi
  }

  const refreshLibrary = async(): Promise<void> => {
    if (!enabled.value) {
      disposePlugin()
      return
    }
    const service = mountPlugin()
    const file = editorStore.currentFile
    const seq = ++loadSeq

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
    return service ? service.search(query, limit) : []
  }

  const getByKey = (key: string): CitationEntry | null => {
    if (!enabled.value) return null
    const service = getService()
    return service ? service.getEntryByKey(key) : null
  }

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
