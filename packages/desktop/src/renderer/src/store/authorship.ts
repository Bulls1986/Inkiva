import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  DecorationGutterChangeType,
  Disposer,
  GutterDecoration
} from '@shared/types/contracts'
import type {
  AuthorshipExportReportResult,
  AuthorshipReportFormat,
  AuthorshipSegment,
  AuthorshipSource,
  AuthorshipSummary
} from '@shared/types/authorship'
import {
  applyAttributionDiff,
  approveAllSegmentsAsHuman,
  computeAuthorshipSummary,
  reconcileAuthorshipWithMarkdown,
  toPlainAuthorshipExportRequest,
  toPlainAuthorshipSaveInput
} from '@shared/authorship/authorshipEngine'
import { sharedReadOnlyDecorations } from '@/services/editor/readOnlyDecorations'

const AUTHORSHIP_PROVIDER_ID = 'bl062-authorship'
const HUMAN_DIFF_DEBOUNCE_MS = 600
const SAVE_DEBOUNCE_MS = 350
const COMPANION_PREF_KEY = 'inkiva.authorship.companionEnabled'

const EMPTY_SUMMARY: AuthorshipSummary = {
  hasTrackedEdits: false,
  totalChars: 0,
  humanChars: 0,
  pasteChars: 0,
  aiChars: 0,
  humanPct: 0,
  pastePct: 0,
  aiPct: 0,
  segmentCount: 0
}

export type AuthorshipFilter = 'all' | AuthorshipSource

export interface AttributionRecordInput {
  documentKey?: string
  beforeMarkdown: string
  afterMarkdown: string
  source: AuthorshipSource
  note?: string
  now?: number
}

const toGutterChangeType = (source: AuthorshipSource): DecorationGutterChangeType => {
  if (source === 'ai') return 'ai'
  if (source === 'paste') return 'agent'
  return 'human'
}

const segmentsToGutterDecorations = (
  segments: readonly AuthorshipSegment[],
  filter: AuthorshipFilter
): GutterDecoration[] => {
  const visible = filter === 'all' ? segments : segments.filter((s) => s.source === filter)
  return visible.map((seg) => ({
    id: seg.id,
    kind: 'gutter',
    lane: 'authorship',
    changeType: toGutterChangeType(seg.source),
    startLine: seg.startLine,
    endLine: seg.endLine,
    ...(seg.note ? { label: seg.note } : {})
  }))
}

const readInitialCompanionPref = (): boolean => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(COMPANION_PREF_KEY) === 'true'
  } catch {
    return false
  }
}

export const useAuthorshipStore = defineStore('authorship', () => {
  const reviewModeEnabled = ref(false)
  const reviewDrawerOpen = ref(false)
  const sourceFilter = ref<AuthorshipFilter>('all')
  const companionEnabled = ref(readInitialCompanionPref())

  const activeDocumentId = ref<string | null>(null)
  const activeFilePath = ref<string | null>(null)
  const activeDocumentKey = ref<string | null>(null)
  const lastOperationMessage = ref<string | null>(null)

  const segmentsByKey = ref<Record<string, AuthorshipSegment[]>>({})
  const markdownByKey = ref<Record<string, string>>({})
  const filePathByKey = ref<Record<string, string | null>>({})

  const humanDiffTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const dirtySaveKeys = new Set<string>()
  const hydrateSerialByKey = new Map<string, number>()
  let providerDisposer: Disposer | null = null

  const activeSegments = computed<AuthorshipSegment[]>(() => {
    const key = activeDocumentKey.value
    if (!key) return []
    return segmentsByKey.value[key] ?? []
  })

  const filteredSegments = computed<AuthorshipSegment[]>(() => {
    if (sourceFilter.value === 'all') return activeSegments.value
    return activeSegments.value.filter((seg) => seg.source === sourceFilter.value)
  })

  const activeMarkdown = computed<string>(() => {
    const key = activeDocumentKey.value
    if (!key) return ''
    return markdownByKey.value[key] ?? ''
  })

  const activeSummary = computed<AuthorshipSummary>(() =>
    computeAuthorshipSummary(activeMarkdown.value, activeSegments.value)
  )

  const activeGutterDecorations = computed<GutterDecoration[]>(() => {
    if (!reviewModeEnabled.value || !activeDocumentId.value) return []
    return segmentsToGutterDecorations(activeSegments.value, sourceFilter.value)
  })

  const resolveKey = (documentId: string | null, filePath: string | null): string | null =>
    filePath && filePath.trim() ? filePath : documentId

  const syncPortDecorations = (): void => {
    const docId = activeDocumentId.value
    if (!reviewModeEnabled.value || !docId) {
      if (providerDisposer) {
        sharedReadOnlyDecorations.clearDecorations(AUTHORSHIP_PROVIDER_ID)
        providerDisposer()
        providerDisposer = null
      }
      return
    }
    if (!providerDisposer) {
      providerDisposer = sharedReadOnlyDecorations.registerProvider({
        id: AUTHORSHIP_PROVIDER_ID,
        lane: 'authorship'
      })
    }
    const decorations = segmentsToGutterDecorations(activeSegments.value, sourceFilter.value)
    sharedReadOnlyDecorations.setDecorations(AUTHORSHIP_PROVIDER_ID, docId, decorations)
  }

  const persistSegmentsDebounced = (key: string): void => {
    const targetPath = filePathByKey.value[key] ?? (key.includes('/') || key.includes('\\') ? key : null)
    if (!targetPath || !window.authorship?.save) return

    dirtySaveKeys.add(key)
    const prevTimer = saveTimers.get(key)
    if (prevTimer) clearTimeout(prevTimer)

    const timer = setTimeout(() => {
      saveTimers.delete(key)
      dirtySaveKeys.delete(key)
      const segments = segmentsByKey.value[key] ?? []
      const payload = toPlainAuthorshipSaveInput(
        companionEnabled.value
          ? { segments, companionEnabled: true }
          : { segments }
      )
      window.authorship.save(targetPath, payload).catch(() => undefined)
    }, SAVE_DEBOUNCE_MS)
    saveTimers.set(key, timer)
  }

  const flushPendingSaveSync = (): void => {
    if (!window.authorship?.saveSync) return
    for (const [key, timer] of saveTimers.entries()) {
      clearTimeout(timer)
      saveTimers.delete(key)
      dirtySaveKeys.add(key)
      void key
    }
    for (const key of dirtySaveKeys) {
      const targetPath = filePathByKey.value[key] ?? (key.includes('/') || key.includes('\\') ? key : null)
      if (!targetPath) continue
      const segments = segmentsByKey.value[key] ?? []
      const payload = toPlainAuthorshipSaveInput(
        companionEnabled.value
          ? { segments, companionEnabled: true }
          : { segments }
      )
      try {
        window.authorship.saveSync(targetPath, payload)
      } catch {
        // Ignore best-effort shutdown flush error.
      }
    }
    dirtySaveKeys.clear()
  }

  const cancelHumanDiffTimer = (key: string): void => {
    const existing = humanDiffTimers.get(key)
    if (existing) {
      clearTimeout(existing)
      humanDiffTimers.delete(key)
    }
  }

  const updateKeyState = (
    key: string,
    segments: AuthorshipSegment[],
    markdown: string,
    persist = true
  ): void => {
    segmentsByKey.value = {
      ...segmentsByKey.value,
      [key]: segments
    }
    markdownByKey.value = {
      ...markdownByKey.value,
      [key]: markdown
    }
    if (key === activeDocumentKey.value) {
      syncPortDecorations()
    }
    if (persist) {
      persistSegmentsDebounced(key)
    }
  }

  async function hydrateDocument(
    documentId: string | null,
    filePath: string | null,
    markdown: string
  ): Promise<void> {
    const prevDocId = activeDocumentId.value
    const key = resolveKey(documentId, filePath)
    activeDocumentId.value = documentId
    activeFilePath.value = filePath
    activeDocumentKey.value = key

    if (prevDocId && prevDocId !== documentId && providerDisposer) {
      sharedReadOnlyDecorations.clearDecorations(AUTHORSHIP_PROVIDER_ID, prevDocId)
    }

    if (!key) {
      syncPortDecorations()
      return
    }

    filePathByKey.value = {
      ...filePathByKey.value,
      [key]: filePath
    }
    markdownByKey.value = {
      ...markdownByKey.value,
      [key]: markdown
    }

    // Re-sync existing in-memory state first for snappy tab switches.
    syncPortDecorations()

    if (!filePath || !window.authorship?.load) return

    const serial = (hydrateSerialByKey.get(key) ?? 0) + 1
    hydrateSerialByKey.set(key, serial)

    let loaded: Awaited<ReturnType<typeof window.authorship.load>>
    try {
      loaded = await window.authorship.load(filePath)
    } catch {
      loaded = null
    }

    if (hydrateSerialByKey.get(key) !== serial) return

    if (loaded && Array.isArray(loaded.segments) && loaded.segments.length > 0) {
      const reconciled = reconcileAuthorshipWithMarkdown(
        loaded.segments,
        markdownByKey.value[key] ?? markdown,
        'paste'
      )
      updateKeyState(key, reconciled, markdownByKey.value[key] ?? markdown, false)
    } else if (!(key in segmentsByKey.value)) {
      updateKeyState(key, [], markdownByKey.value[key] ?? markdown, false)
    } else {
      syncPortDecorations()
    }
  }

  function setBaselineMarkdown(documentKey: string, markdown: string): void {
    cancelHumanDiffTimer(documentKey)
    markdownByKey.value = {
      ...markdownByKey.value,
      [documentKey]: markdown
    }
  }

  function recordAttribution(input: AttributionRecordInput): AuthorshipSegment[] {
    const key = input.documentKey ?? activeDocumentKey.value
    if (!key) return []

    cancelHumanDiffTimer(key)
    const prevSegments = segmentsByKey.value[key] ?? []
    const nextSegments = applyAttributionDiff(
      prevSegments,
      input.beforeMarkdown,
      input.afterMarkdown,
      input.source,
      {
        ...(input.now !== undefined ? { now: input.now } : {}),
        ...(input.note ? { note: input.note } : {})
      }
    )
    updateKeyState(key, nextSegments, input.afterMarkdown, true)
    return nextSegments
  }

  // Unified attribution entrypoint shared by BL-041 / BL-029 / Wave 4 BL-066 AI assistant.
  function markRangeSource(input: AttributionRecordInput): AuthorshipSegment[] {
    return recordAttribution(input)
  }

  function scheduleHumanDiff(documentKey: string, nextMarkdown: string): void {
    if (!documentKey) return
    const baseline = markdownByKey.value[documentKey]
    if (baseline === nextMarkdown) return

    cancelHumanDiffTimer(documentKey)
    const prevMarkdown = baseline ?? nextMarkdown
    const timer = setTimeout(() => {
      humanDiffTimers.delete(documentKey)
      const latestBefore = markdownByKey.value[documentKey] ?? prevMarkdown
      if (latestBefore === nextMarkdown) return
      recordAttribution({
        documentKey,
        beforeMarkdown: latestBefore,
        afterMarkdown: nextMarkdown,
        source: 'human',
        note: 'manual-edit'
      })
    }, HUMAN_DIFF_DEBOUNCE_MS)
    humanDiffTimers.set(documentKey, timer)
  }

  function handleExternalReload(documentKey: string | null | undefined, nextMarkdown: string): void {
    const key = documentKey ?? activeDocumentKey.value
    if (!key) return
    cancelHumanDiffTimer(key)
    const existingSegments = segmentsByKey.value[key] ?? []
    if (existingSegments.length === 0) {
      const beforeMarkdown = markdownByKey.value[key] ?? nextMarkdown
      if (beforeMarkdown !== nextMarkdown) {
        recordAttribution({
          documentKey: key,
          beforeMarkdown,
          afterMarkdown: nextMarkdown,
          source: 'paste',
          note: 'external-reload'
        })
      } else {
        markdownByKey.value = { ...markdownByKey.value, [key]: nextMarkdown }
      }
      return
    }
    const reconciled = reconcileAuthorshipWithMarkdown(existingSegments, nextMarkdown, 'paste')
    updateKeyState(key, reconciled, nextMarkdown, true)
  }

  function setReviewModeEnabled(enabled: boolean): void {
    reviewModeEnabled.value = enabled
    syncPortDecorations()
  }

  function setReviewDrawerOpen(open: boolean): void {
    reviewDrawerOpen.value = open
    if (open && !reviewModeEnabled.value) {
      reviewModeEnabled.value = true
      syncPortDecorations()
    }
  }

  function toggleReviewDrawer(): void {
    const next = !reviewDrawerOpen.value
    reviewDrawerOpen.value = next
    reviewModeEnabled.value = next
    syncPortDecorations()
  }

  function setSourceFilter(filter: AuthorshipFilter): void {
    sourceFilter.value = filter
    if (reviewModeEnabled.value) {
      syncPortDecorations()
    }
  }

  function setCompanionEnabled(enabled: boolean): void {
    companionEnabled.value = enabled
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(COMPANION_PREF_KEY, String(enabled))
      }
    } catch {
      // Ignore storage availability issues in headless environments.
    }
  }

  function approveAllAsHuman(documentKey?: string, markdown?: string): AuthorshipSegment[] {
    const key = documentKey ?? activeDocumentKey.value
    if (!key) return []
    const content = markdown ?? markdownByKey.value[key] ?? ''
    const nextSegments = approveAllSegmentsAsHuman(content)
    updateKeyState(key, nextSegments, content, true)
    return nextSegments
  }

  async function resetDocument(documentKey?: string): Promise<void> {
    const key = documentKey ?? activeDocumentKey.value
    if (!key) return
    cancelHumanDiffTimer(key)
    const pendingTimer = saveTimers.get(key)
    if (pendingTimer) {
      clearTimeout(pendingTimer)
      saveTimers.delete(key)
    }
    dirtySaveKeys.delete(key)
    const targetPath = filePathByKey.value[key] ?? (key.includes('/') || key.includes('\\') ? key : null)
    const currentMd = markdownByKey.value[key] ?? ''
    updateKeyState(key, [], currentMd, false)

    if (targetPath && window.authorship?.clear) {
      try {
        if (companionEnabled.value) {
          await window.authorship.clear(targetPath, { companionEnabled: true })
        } else {
          await window.authorship.clear(targetPath)
        }
      } catch {
        // Ignore clear errors.
      }
    }
  }

  async function exportProvenanceReport(
    documentKey?: string,
    markdown?: string,
    format: AuthorshipReportFormat = 'markdown',
    saveToFile = false
  ): Promise<AuthorshipExportReportResult | null> {
    if (!window.authorship?.exportReport) return null
    const key = documentKey ?? activeDocumentKey.value
    const filePath =
      (key ? filePathByKey.value[key] : null) ??
      (key && (key.includes('/') || key.includes('\\')) ? key : activeFilePath.value)
    const content = markdown ?? (key ? markdownByKey.value[key] : '') ?? ''
    const segments = key ? (segmentsByKey.value[key] ?? []) : []

    const res = await window.authorship.exportReport(
      toPlainAuthorshipExportRequest({
        filePath: filePath ?? null,
        markdown: content,
        segments,
        format,
        saveToFile
      })
    )
    return res
  }

  function getActiveGutterDecorations(documentId: string): GutterDecoration[] {
    if (!reviewModeEnabled.value || activeDocumentId.value !== documentId) {
      return []
    }
    return activeGutterDecorations.value
  }

  function getEmptySummary(): AuthorshipSummary {
    return EMPTY_SUMMARY
  }

  return {
    reviewModeEnabled,
    reviewDrawerOpen,
    sourceFilter,
    companionEnabled,
    activeDocumentId,
    activeFilePath,
    activeDocumentKey,
    lastOperationMessage,
    activeSegments,
    filteredSegments,
    activeMarkdown,
    activeSummary,
    activeGutterDecorations,
    hydrateDocument,
    setBaselineMarkdown,
    recordAttribution,
    markRangeSource,
    scheduleHumanDiff,
    handleExternalReload,
    setReviewModeEnabled,
    setReviewDrawerOpen,
    toggleReviewDrawer,
    setSourceFilter,
    setCompanionEnabled,
    approveAllAsHuman,
    resetDocument,
    exportProvenanceReport,
    flushPendingSaveSync,
    getActiveGutterDecorations,
    getEmptySummary
  }
})
