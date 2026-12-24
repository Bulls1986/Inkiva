import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import {
  LANGUAGETOOL_DEFAULT_DEBOUNCE_MS,
  LANGUAGETOOL_DEFAULT_ENDPOINT,
  LANGUAGETOOL_DEFAULT_LANGUAGE,
  LANGUAGETOOL_SERVICE_NAME,
  type LanguagetoolDiagnostic,
  type LanguagetoolRawMatch,
  type LanguagetoolRuntimeStatus
} from '@shared/types/languagetool'
import type {
  LanguagetoolService,
  applyDiagnosticReplacement,
  extractParagraphSegments,
  mapMatchesToDiagnostics,
  prepareLanguageToolDocument
} from '@shared/plugins/languagetool'
import { sharedReadOnlyDecorations } from '@/services/editor/readOnlyDecorations'
import { pluginHost } from '@/services/pluginHost/pluginHost'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'

const LANGUAGETOOL_LAZY_PLUGIN_ID = 'builtin.languagetool'
const MAX_SEGMENT_CACHE_ENTRIES = 240

interface LanguageToolModule {
  applyDiagnosticReplacement: typeof applyDiagnosticReplacement
  extractParagraphSegments: typeof extractParagraphSegments
  mapMatchesToDiagnostics: typeof mapMatchesToDiagnostics
  prepareLanguageToolDocument: typeof prepareLanguageToolDocument
}

export interface LanguageToolChunkRange {
  segmentIndex: number
  start: number
  end: number
  cacheKey: string
}

/**
 * Maps each LanguageTool response match into its sorted, disjoint chunkRange in O(M log C).
 */
export function partitionMatchesIntoChunkRanges(
  matches: readonly LanguagetoolRawMatch[],
  chunkRanges: readonly LanguageToolChunkRange[],
  byChunk: Map<number, LanguagetoolRawMatch[]>
): void {
  if (chunkRanges.length === 0 || matches.length === 0) return
  for (const match of matches) {
    let lo = 0
    let hi = chunkRanges.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (chunkRanges[mid]!.start <= match.offset) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    const idx = lo - 1
    if (idx < 0) continue
    const range = chunkRanges[idx]!
    if (match.offset >= range.start && match.offset + match.length <= range.end) {
      byChunk.get(range.segmentIndex)?.push({
        ...match,
        offset: match.offset - range.start
      })
    }
  }
}

export const useLanguagetoolStore = defineStore('languagetool', () => {
  const preferencesStore = usePreferencesStore()
  const editorStore = useEditorStore()

  const diagnostics = ref<LanguagetoolDiagnostic[]>([])
  const status = ref<LanguagetoolRuntimeStatus>('disabled')
  const statusMessage = ref<string>('')
  const selectedDiagnosticId = ref<string | null>(null)
  const decorationPort = sharedReadOnlyDecorations

  const enabled = computed(() => Boolean(preferencesStore.languagetoolPluginEnabled))
  const endpoint = computed(
    () => (preferencesStore.languagetoolEndpoint || '').trim() || LANGUAGETOOL_DEFAULT_ENDPOINT
  )
  const language = computed(
    () => (preferencesStore.languagetoolLanguage || '').trim() || LANGUAGETOOL_DEFAULT_LANGUAGE
  )
  const ignoredRules = computed<string[]>(() =>
    Array.isArray(preferencesStore.languagetoolIgnoredRules)
      ? preferencesStore.languagetoolIgnoredRules.filter(
        (r): r is string => typeof r === 'string' && r.trim().length > 0
      )
      : []
  )

  let loadedModule: LanguageToolModule | null = null
  let unregisterPlugin: (() => void) | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let runSeq = 0
  let lastCheckedSignature = ''
  const segmentMatchCache = new Map<string, LanguagetoolRawMatch[]>()

  function getActiveDocumentId(): string {
    const file = editorStore.currentFile
    if (!file) return ''
    return file.pathname || file.id || file.filename || ''
  }

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  function cacheSet(key: string, matches: LanguagetoolRawMatch[]): void {
    if (segmentMatchCache.size >= MAX_SEGMENT_CACHE_ENTRIES) {
      const oldestKey = segmentMatchCache.keys().next().value
      if (oldestKey !== undefined) {
        segmentMatchCache.delete(oldestKey)
      }
    }
    segmentMatchCache.set(key, matches)
  }

  function getService(): LanguagetoolService | null {
    return pluginHost.ctx.get<LanguagetoolService>(LANGUAGETOOL_SERVICE_NAME) ?? null
  }

  function ensureRegistered(): void {
    if (unregisterPlugin) return
    unregisterPlugin = pluginHost.register({
      id: LANGUAGETOOL_LAZY_PLUGIN_ID,
      activationEvents: ['onCommand:languagetool.*', 'onView:languagetool-panel'],
      idleDisposeMs: 300_000,
      isBusy: () => status.value === 'checking' || (enabled.value && diagnostics.value.length > 0),
      config: () => ({
        decorationPort,
        initialIgnoredRules: ignoredRules.value
      }),
      load: async() => {
        const mod = await import('@shared/plugins/languagetool')
        loadedModule = mod
        return mod.languagetoolPlugin
      }
    })
  }

  async function ensureKernelMounted(): Promise<LanguagetoolService | null> {
    if (!enabled.value) return null
    ensureRegistered()
    await pluginHost.activate(LANGUAGETOOL_LAZY_PLUGIN_ID)
    pluginHost.touch(LANGUAGETOOL_LAZY_PLUGIN_ID)
    return getService()
  }

  function teardownKernel(): void {
    clearDebounce()
    runSeq += 1
    lastCheckedSignature = ''
    selectedDiagnosticId.value = null
    diagnostics.value = []
    status.value = 'disabled'
    statusMessage.value = ''
    if (unregisterPlugin) {
      unregisterPlugin()
      unregisterPlugin = null
    }
  }

  function setActiveDiagnostics(docId: string, list: LanguagetoolDiagnostic[]): void {
    const service = getService()
    if (service) {
      service.setDiagnostics(docId, list)
      diagnostics.value = [...service.getDiagnostics(docId)]
    } else {
      diagnostics.value = list
    }
  }

  async function runCheckForActiveDocument(): Promise<void> {
    if (!enabled.value) {
      teardownKernel()
      return
    }

    const file = editorStore.currentFile
    const docId = getActiveDocumentId()
    if (!file || !docId || typeof file.markdown !== 'string') {
      diagnostics.value = []
      selectedDiagnosticId.value = null
      status.value = 'idle'
      return
    }

    if (file.isEncrypted || isEncryptedDocumentContent(file.markdown)) {
      lastCheckedSignature = ''
      setActiveDiagnostics(docId, [])
      selectedDiagnosticId.value = null
      status.value = 'idle'
      statusMessage.value = ''
      return
    }

    const service = await ensureKernelMounted()
    const mod = loadedModule
    if (!service || !mod || !enabled.value) return

    const markdown = file.markdown
    const currentEndpoint = endpoint.value
    const currentLanguage = language.value
    const signature = `${docId}::${currentEndpoint}::${currentLanguage}::${markdown}`
    if (signature === lastCheckedSignature && status.value === 'ready') {
      return
    }

    const prepared = mod.prepareLanguageToolDocument(markdown)
    if (!prepared.plainText.trim()) {
      lastCheckedSignature = signature
      setActiveDiagnostics(docId, [])
      status.value = 'ready'
      statusMessage.value = ''
      return
    }

    const bridge = typeof window !== 'undefined' ? window.languagetool : undefined
    if (!bridge?.checkText) {
      status.value = 'idle'
      return
    }

    const segments = mod.extractParagraphSegments(markdown)
    const seq = ++runSeq
    status.value = 'checking'

    // Check only paragraphs whose text hash isn't cached yet for this endpoint+language.
    const uncoveredSegments: typeof segments = []
    for (const seg of segments) {
      const cacheKey = `${currentEndpoint}::${currentLanguage}::${seg.hash}`
      if (!segmentMatchCache.has(cacheKey)) {
        uncoveredSegments.push(seg)
      }
    }

    if (uncoveredSegments.length > 0) {
      const joinedChunks: string[] = []
      const chunkRanges: LanguageToolChunkRange[] = []
      let offsetCursor = 0

      for (let i = 0; i < uncoveredSegments.length; i += 1) {
        const seg = uncoveredSegments[i]!
        if (i > 0) {
          offsetCursor += 2
        }
        const start = offsetCursor
        const end = start + seg.plainText.length
        joinedChunks.push(seg.plainText)
        chunkRanges.push({
          segmentIndex: i,
          start,
          end,
          cacheKey: `${currentEndpoint}::${currentLanguage}::${seg.hash}`
        })
        offsetCursor = end
      }

      const payloadText = joinedChunks.join('\n\n')
      let response
      try {
        response = await bridge.checkText({
          endpoint: String(currentEndpoint),
          language: String(currentLanguage),
          text: String(payloadText)
        })
      } catch (err) {
        if (seq !== runSeq || !enabled.value) return
        status.value = 'unreachable'
        statusMessage.value = err instanceof Error ? err.message : 'Network error'
        return
      }

      if (seq !== runSeq || !enabled.value || getActiveDocumentId() !== docId) {
        return
      }

      if (!response.ok) {
        if (response.code === 'OFFLINE_BLOCKED') {
          status.value = 'offline-blocked'
          statusMessage.value = response.error || 'Offline mode blocked external endpoint'
          setActiveDiagnostics(docId, [])
        } else if (response.code === 'TIMEOUT' || response.code === 'NETWORK_ERROR') {
          status.value = 'unreachable'
          statusMessage.value = response.error || 'LanguageTool service unreachable'
        } else {
          status.value = 'error'
          statusMessage.value = response.error || 'LanguageTool check failed'
        }
        return
      }

      // Partition incoming matches back into per-segment caches so subsequent
      // edits in other paragraphs don't re-request unchanged paragraphs.
      const byChunk = new Map<number, LanguagetoolRawMatch[]>()
      for (const range of chunkRanges) {
        byChunk.set(range.segmentIndex, [])
      }
      partitionMatchesIntoChunkRanges(response.matches, chunkRanges, byChunk)
      for (const range of chunkRanges) {
        cacheSet(range.cacheKey, byChunk.get(range.segmentIndex) ?? [])
      }
    }

    // Reconstruct document-relative raw matches from cached paragraph slices.
    const docRawMatches: LanguagetoolRawMatch[] = []
    let scanPos = 0
    for (const seg of segments) {
      const segPos = prepared.plainText.indexOf(seg.plainText, scanPos)
      const cacheKey = `${currentEndpoint}::${currentLanguage}::${seg.hash}`
      const segMatches = segmentMatchCache.get(cacheKey) ?? []
      if (segPos !== -1) {
        for (const m of segMatches) {
          docRawMatches.push({
            ...m,
            offset: segPos + m.offset
          })
        }
        scanPos = segPos + seg.plainText.length
      }
    }

    lastCheckedSignature = signature
    status.value = 'ready'
    statusMessage.value = ''

    const mapped = mod.mapMatchesToDiagnostics(prepared, docRawMatches, service.getIgnoredRuleSet())
    setActiveDiagnostics(docId, mapped)
  }

  function scheduleCheckForActiveDocument(debounceMs = LANGUAGETOOL_DEFAULT_DEBOUNCE_MS): void {
    clearDebounce()
    if (!enabled.value) {
      return
    }
    const effectiveDelay = Math.max(LANGUAGETOOL_DEFAULT_DEBOUNCE_MS, debounceMs)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void runCheckForActiveDocument()
    }, effectiveDelay)
  }

  function selectDiagnostic(id: string | null): void {
    selectedDiagnosticId.value = id
  }

  async function ignoreRule(ruleId: string): Promise<void> {
    const trimmed = ruleId.trim()
    if (!trimmed) return
    const next = Array.from(new Set([...ignoredRules.value, trimmed]))
    const service = getService()
    service?.setIgnoredRules(next)
    const docId = getActiveDocumentId()
    if (service && docId) {
      diagnostics.value = [...service.getDiagnostics(docId)]
    } else {
      diagnostics.value = diagnostics.value.filter((d) => d.ruleId !== trimmed)
    }
    selectedDiagnosticId.value = null
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: [...next]
    })
  }

  async function unignoreRule(ruleId: string): Promise<void> {
    const trimmed = ruleId.trim()
    const next = ignoredRules.value.filter((r) => r !== trimmed)
    const service = getService()
    service?.setIgnoredRules(next)
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: [...next]
    })
    lastCheckedSignature = ''
    if (enabled.value) {
      scheduleCheckForActiveDocument()
    }
  }

  async function clearIgnoredRules(): Promise<void> {
    const service = getService()
    service?.setIgnoredRules([])
    await preferencesStore.SET_SINGLE_PREFERENCE({
      type: 'languagetoolIgnoredRules',
      value: []
    })
    lastCheckedSignature = ''
    if (enabled.value) {
      scheduleCheckForActiveDocument()
    }
  }

  function applyReplacement(
    diagnosticId: string,
    replacement: string,
    applyMarkdown: (nextMarkdown: string) => void
  ): boolean {
    const currentMd = editorStore.currentFile?.markdown
    if (typeof currentMd !== 'string' || !loadedModule) return false
    const diag = diagnostics.value.find((d) => d.id === diagnosticId)
    if (!diag) return false
    const nextMd = loadedModule.applyDiagnosticReplacement(currentMd, diag, replacement)
    if (nextMd === null) return false

    selectedDiagnosticId.value = null
    diagnostics.value = diagnostics.value.filter((d) => d.id !== diagnosticId)
    const docId = getActiveDocumentId()
    const service = getService()
    if (service && docId) {
      service.setDiagnostics(docId, diagnostics.value)
    }

    applyMarkdown(nextMd)
    scheduleCheckForActiveDocument()
    return true
  }

  ensureRegistered()

  watch(
    enabled,
    (isEnabled) => {
      if (!isEnabled) {
        teardownKernel()
        return
      }
      void ensureKernelMounted()
      scheduleCheckForActiveDocument()
    },
    { immediate: true, flush: 'sync' }
  )

  watch(
    [endpoint, language],
    () => {
      segmentMatchCache.clear()
      lastCheckedSignature = ''
      if (enabled.value) {
        scheduleCheckForActiveDocument()
      }
    }
  )

  watch(
    ignoredRules,
    (rules) => {
      const service = getService()
      if (service) {
        service.setIgnoredRules(rules)
        const docId = getActiveDocumentId()
        if (docId) {
          diagnostics.value = [...service.getDiagnostics(docId)]
        }
      }
    },
    { deep: true }
  )

  watch(
    () => getActiveDocumentId(),
    () => {
      selectedDiagnosticId.value = null
      diagnostics.value = []
      if (enabled.value) {
        scheduleCheckForActiveDocument()
      }
    }
  )

  watch(
    () => editorStore.currentFile?.markdown,
    () => {
      if (!enabled.value) return
      scheduleCheckForActiveDocument()
    }
  )

  function dispose(): void {
    teardownKernel()
  }

  return {
    diagnostics,
    status,
    statusMessage,
    selectedDiagnosticId,
    decorationPort,
    enabled,
    endpoint,
    language,
    ignoredRules,
    scheduleCheckForActiveDocument,
    runCheckForActiveDocument,
    selectDiagnostic,
    ignoreRule,
    unignoreRule,
    clearIgnoredRules,
    applyReplacement,
    dispose
  }
})
