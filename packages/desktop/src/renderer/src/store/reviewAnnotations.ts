import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import bus from '@/bus'
import type {
  ReviewAnchorSnapshot,
  ReviewAnnotation,
  ReviewPromptBuildResult,
  ReviewPromptFormat,
  ReviewPromptLanguage
} from '@shared/types/reviewAnnotation'

export type ReviewAnnotationFilter = 'all' | 'open' | 'resolved' | 'orphaned'
export type ReviewAnnotationKind = 'edit' | 'delete' | 'question'

export const DEFAULT_ANNOTATION_KIND_PREFIX_MAP: Record<ReviewAnnotationKind, string> = {
  edit: '[修改]',
  delete: '[删除]',
  question: '[疑问]'
}
const KIND_PREFIX_MAP = DEFAULT_ANNOTATION_KIND_PREFIX_MAP

const KIND_PATTERN = /^\[(修改|删除|疑问|Edit|Delete|Question)\]\s*/i

export const parseAnnotationKind = (
  comment: string
): { kind: ReviewAnnotationKind; body: string } => {
  const match = comment.match(KIND_PATTERN)
  if (!match) {
    return { kind: 'edit', body: comment }
  }
  const tag = match[1].toLowerCase()
  const body = comment.slice(match[0].length)
  if (tag === '删除' || tag === 'delete') return { kind: 'delete', body }
  if (tag === '疑问' || tag === 'question') return { kind: 'question', body }
  return { kind: 'edit', body }
}

export const formatAnnotationComment = (kind: ReviewAnnotationKind, body: string): string => {
  const trimmed = body.trim()
  return `${KIND_PREFIX_MAP[kind]} ${trimmed}`.trim()
}

export const formatAnnotationLineLabel = (annotation: ReviewAnnotation): string => {
  const start =
    annotation.anchorState === 'orphaned'
      ? annotation.lastKnownStartLine
      : annotation.anchor.startLine
  const end =
    annotation.anchorState === 'orphaned' ? annotation.lastKnownEndLine : annotation.anchor.endLine
  const safeStart = Math.max(1, Math.trunc(start || 1))
  const safeEnd = Math.max(safeStart, Math.trunc(end || safeStart))
  return safeStart === safeEnd ? `L${safeStart}` : `L${safeStart}–L${safeEnd}`
}

const generateId = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

const copyTextToClipboard = async(text: string): Promise<void> => {
  if (window.electron?.clipboard?.writeText) {
    window.electron.clipboard.writeText(text)
    return
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  }
}

export const useReviewAnnotationsStore = defineStore('reviewAnnotations', () => {
  const panelOpen = ref(false)
  const composerOpen = ref(false)
  const activePathname = ref<string | null>(null)
  const activeDocumentId = ref<string | null>(null)
  const annotations = ref<ReviewAnnotation[]>([])
  const selectedAnnotationId = ref<string | null>(null)
  const filter = ref<ReviewAnnotationFilter>('all')
  const loading = ref(false)
  const saving = ref(false)
  const promptFormat = ref<ReviewPromptFormat>('markdown')
  const promptLanguage = ref<ReviewPromptLanguage>('zh-CN')
  const copySuccess = ref(false)
  const lastPrompt = ref<string>('')
  const error = ref<string | null>(null)
  const draftAnchor = ref<ReviewAnchorSnapshot | null>(null)

  let copyTimer: ReturnType<typeof setTimeout> | undefined
  let commandsRegistered = false

  const openCount = computed(
    () => annotations.value.filter((item) => item.status === 'open').length
  )
  const resolvedCount = computed(
    () => annotations.value.filter((item) => item.status === 'resolved').length
  )
  const orphanedCount = computed(
    () => annotations.value.filter((item) => item.anchorState === 'orphaned').length
  )
  const filteredAnnotations = computed(() => {
    switch (filter.value) {
      case 'open':
        return annotations.value.filter((item) => item.status === 'open')
      case 'resolved':
        return annotations.value.filter((item) => item.status === 'resolved')
      case 'orphaned':
        return annotations.value.filter((item) => item.anchorState === 'orphaned')
      default:
        return annotations.value
    }
  })

  async function loadForDocument(
    pathname: string | null | undefined,
    documentId: string | null | undefined,
    currentContent?: string
  ): Promise<void> {
    const normalizedPath = pathname?.trim() || null
    activePathname.value = normalizedPath
    activeDocumentId.value = documentId ?? null
    selectedAnnotationId.value = null
    composerOpen.value = false
    draftAnchor.value = null
    error.value = null

    if (!normalizedPath || !window.reviewAnnotations?.load) {
      annotations.value = []
      return
    }

    loading.value = true
    try {
      const record = await window.reviewAnnotations.load(normalizedPath, currentContent)
      if (activePathname.value !== normalizedPath) return
      annotations.value = Array.isArray(record?.annotations) ? record.annotations : []
    } catch (err) {
      if (activePathname.value !== normalizedPath) return
      annotations.value = []
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      if (activePathname.value === normalizedPath) {
        loading.value = false
      }
    }
  }

  async function reanchorForDocument(
    pathname: string | null | undefined,
    currentContent: string
  ): Promise<void> {
    const normalizedPath = pathname?.trim() || null
    if (!normalizedPath || activePathname.value !== normalizedPath) return
    if (!window.reviewAnnotations?.reanchor || annotations.value.length === 0) return

    try {
      const record = await window.reviewAnnotations.reanchor(normalizedPath, currentContent)
      if (activePathname.value !== normalizedPath) return
      if (record && Array.isArray(record.annotations)) {
        annotations.value = record.annotations
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function persistAnnotations(next: ReviewAnnotation[], currentContent?: string): Promise<void> {
    const pathname = activePathname.value
    if (!pathname) {
      annotations.value = next
      return
    }
    saving.value = true
    error.value = null
    try {
      const saved = await window.reviewAnnotations?.save(pathname, next, currentContent)
      if (activePathname.value !== pathname) return
      annotations.value = Array.isArray(saved?.annotations) ? saved.annotations : next
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      saving.value = false
    }
  }

  async function createAnnotation(input: {
    kind: ReviewAnnotationKind
    body: string
    anchor: ReviewAnchorSnapshot
    currentContent?: string
  }): Promise<ReviewAnnotation | null> {
    const trimmed = input.body.trim()
    if (!trimmed) return null

    const now = Date.now()
    const item: ReviewAnnotation = {
      id: generateId(),
      comment: formatAnnotationComment(input.kind, trimmed),
      status: 'open',
      anchorState: 'exact',
      anchor: {
        ...input.anchor,
        startLine: Math.max(1, Math.trunc(input.anchor.startLine || 1)),
        endLine: Math.max(
          Math.max(1, Math.trunc(input.anchor.startLine || 1)),
          Math.trunc(input.anchor.endLine || input.anchor.startLine || 1)
        )
      },
      lastKnownStartLine: Math.max(1, Math.trunc(input.anchor.startLine || 1)),
      lastKnownEndLine: Math.max(
        Math.max(1, Math.trunc(input.anchor.startLine || 1)),
        Math.trunc(input.anchor.endLine || input.anchor.startLine || 1)
      ),
      createdAt: now,
      updatedAt: now
    }

    const next = [...annotations.value, item]
    await persistAnnotations(next, input.currentContent)
    selectedAnnotationId.value = item.id
    composerOpen.value = false
    draftAnchor.value = null
    return item
  }

  async function updateAnnotation(
    id: string,
    kind: ReviewAnnotationKind,
    body: string,
    currentContent?: string
  ): Promise<void> {
    const trimmed = body.trim()
    if (!trimmed) return
    const now = Date.now()
    const next = annotations.value.map((item) =>
      item.id === id
        ? { ...item, comment: formatAnnotationComment(kind, trimmed), updatedAt: now }
        : item
    )
    await persistAnnotations(next, currentContent)
  }

  async function toggleResolved(id: string, currentContent?: string): Promise<void> {
    const now = Date.now()
    const next = annotations.value.map((item) =>
      item.id === id
        ? {
          ...item,
          status: (item.status === 'open' ? 'resolved' : 'open') as ReviewAnnotation['status'],
          updatedAt: now
        }
        : item
    )
    await persistAnnotations(next, currentContent)
  }

  async function deleteAnnotation(id: string, currentContent?: string): Promise<void> {
    const next = annotations.value.filter((item) => item.id !== id)
    if (selectedAnnotationId.value === id) {
      selectedAnnotationId.value = null
    }
    await persistAnnotations(next, currentContent)
  }

  async function clearAll(): Promise<void> {
    const pathname = activePathname.value
    if (pathname && window.reviewAnnotations?.clear) {
      await window.reviewAnnotations.clear(pathname)
    }
    annotations.value = []
    selectedAnnotationId.value = null
  }

  async function buildAndCopyPrompt(): Promise<ReviewPromptBuildResult | null> {
    if (!window.reviewAnnotations?.buildPrompt) return null
    const result = await window.reviewAnnotations.buildPrompt(annotations.value, {
      filePath: activePathname.value ?? undefined,
      format: promptFormat.value,
      language: promptLanguage.value
    })
    lastPrompt.value = result.prompt
    if (result.prompt) {
      await copyTextToClipboard(result.prompt)
      copySuccess.value = true
      if (copyTimer) clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        copySuccess.value = false
      }, 2000)
    }
    return result
  }

  function jumpToAnnotation(annotation: ReviewAnnotation): void {
    selectedAnnotationId.value = annotation.id
    if (!activePathname.value || !activeDocumentId.value) return
    const targetLine =
      annotation.anchorState === 'orphaned'
        ? annotation.lastKnownStartLine
        : annotation.anchor.startLine
    bus.emit('navigate-document-line', {
      pathname: activePathname.value,
      documentId: activeDocumentId.value,
      line: Math.max(1, Math.trunc(targetLine || 1))
    })
  }

  function openPanel(): void {
    bus.emit('preflight-close-drawer')
    panelOpen.value = true
  }

  function closePanel(): void {
    panelOpen.value = false
    composerOpen.value = false
  }

  bus.on('review-annotations:close-panel', closePanel)

  function togglePanel(): void {
    const next = !panelOpen.value
    if (next) {
      bus.emit('preflight-close-drawer')
    }
    panelOpen.value = next
    if (!panelOpen.value) {
      composerOpen.value = false
    }
  }

  function openComposer(anchor?: ReviewAnchorSnapshot): void {
    bus.emit('preflight-close-drawer')
    panelOpen.value = true
    draftAnchor.value = anchor ?? {
      startLine: 1,
      endLine: 1,
      quote: ''
    }
    composerOpen.value = true
  }

  function closeComposer(): void {
    composerOpen.value = false
    draftAnchor.value = null
  }

  function registerCommands(labels: { togglePanel: string; addAnnotation: string }): void {
    if (commandsRegistered) return
    commandsRegistered = true

    bus.emit('cmd::register-command', {
      id: 'review-annotations.toggle-panel',
      description: labels.togglePanel,
      execute: () => {
        togglePanel()
      }
    } as { id: string })
    bus.emit('cmd::register-command', {
      id: 'review-annotations.add-annotation',
      description: labels.addAnnotation,
      execute: () => {
        const selected = window.getSelection?.()?.toString().trim() ?? ''
        openComposer({
          startLine: 1,
          endLine: 1,
          quote: selected.slice(0, 2000)
        })
      }
    } as { id: string })
  }

  return {
    panelOpen,
    composerOpen,
    activePathname,
    activeDocumentId,
    annotations,
    selectedAnnotationId,
    filter,
    loading,
    saving,
    promptFormat,
    promptLanguage,
    copySuccess,
    lastPrompt,
    error,
    draftAnchor,
    openCount,
    resolvedCount,
    orphanedCount,
    filteredAnnotations,
    loadForDocument,
    reanchorForDocument,
    createAnnotation,
    updateAnnotation,
    toggleResolved,
    deleteAnnotation,
    clearAll,
    buildAndCopyPrompt,
    jumpToAnnotation,
    openPanel,
    closePanel,
    togglePanel,
    openComposer,
    closeComposer,
    registerCommands
  }
})
