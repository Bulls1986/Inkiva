import { computed, ref } from 'vue'
import { computeSettingsVersion } from '@/services/export/previewVersions'
import type { PdfPreviewSession, PdfPreviewStatus } from '@/services/pdfPreviewSession'

export interface UsePdfAutoPreviewDeps {
  isModalOpen: () => boolean
  isPdfTabActive: () => boolean
  isHiddenForNativeSave: () => boolean
  hasInvalidMargin: () => boolean
  collectOptions: () => Record<string, unknown>
  getDocumentVersion: () => string | null
  session: Pick<PdfPreviewSession, 'state' | 'invalidate' | 'teardown' | 'close'>
  requestPreview: (options: Record<string, unknown>) => Promise<void>
  cancelPendingRequests: () => void
  onInvalidMarginManual?: () => void
}

export const usePdfAutoPreview = (deps: UsePdfAutoPreviewDeps) => {
  const isPreparingPreview = ref(false)
  const activePreviewReason = ref<'manual' | 'auto' | null>(null)

  let autoPreviewTimer: ReturnType<typeof setTimeout> | null = null
  let previewRequestSeq = 0

  const previewSettingsVersion = computed(() => computeSettingsVersion(deps.collectOptions()))

  const effectivePreviewStatus = computed<PdfPreviewStatus>(() =>
    isPreparingPreview.value && deps.session.state.status !== 'saving'
      ? 'generating'
      : deps.session.state.status
  )

  const isBusy = computed(
    () =>
      isPreparingPreview.value ||
      deps.session.state.status === 'generating' ||
      deps.session.state.status === 'saving'
  )

  const canSave = computed(
    () =>
      !isPreparingPreview.value &&
      deps.session.state.status === 'ready' &&
      !deps.hasInvalidMargin() &&
      !deps.session.state.layoutProblem
  )

  const canGenerate = computed(
    () =>
      deps.session.state.status !== 'saving' &&
      !(isBusy.value && activePreviewReason.value === 'manual')
  )

  const clearAutoPreviewTimer = (): void => {
    if (autoPreviewTimer) {
      clearTimeout(autoPreviewTimer)
      autoPreviewTimer = null
    }
  }

  const triggerPreviewRequest = (reason: 'manual' | 'auto'): void => {
    clearAutoPreviewTimer()
    if (!deps.isModalOpen() || !deps.isPdfTabActive()) return
    if (deps.hasInvalidMargin()) {
      if (reason === 'manual') {
        deps.onInvalidMarginManual?.()
      }
      return
    }
    if (deps.session.state.status === 'saving') return
    if (reason === 'manual' && isBusy.value && activePreviewReason.value === 'manual') return

    const seq = (previewRequestSeq += 1)
    activePreviewReason.value = reason
    if (isPreparingPreview.value || deps.session.state.status === 'generating') {
      deps.cancelPendingRequests()
    }
    isPreparingPreview.value = true
    deps
      .requestPreview(deps.collectOptions())
      .catch((error: unknown) => {
        if (seq === previewRequestSeq) {
          console.error('Failed to start the PDF preview:', error)
        }
      })
      .finally(() => {
        if (seq === previewRequestSeq) {
          isPreparingPreview.value = false
          activePreviewReason.value = null
        }
      })
  }

  const scheduleAutoPreview = (delayMs: number): void => {
    clearAutoPreviewTimer()
    if (!deps.isModalOpen() || !deps.isPdfTabActive()) return
    if (deps.hasInvalidMargin() || deps.session.state.status === 'saving') return
    autoPreviewTimer = setTimeout(() => {
      autoPreviewTimer = null
      triggerPreviewRequest('auto')
    }, delayMs)
  }

  const isCachedPreviewStillValid = (): boolean => {
    const status = deps.session.state.status
    const versions = deps.session.state.versions
    if (!versions || (status !== 'ready' && status !== 'saved')) {
      return false
    }
    if (versions.settingsVersion !== previewSettingsVersion.value) {
      return false
    }
    const currentDoc = deps.getDocumentVersion()
    if (currentDoc !== null && versions.documentVersion !== currentDoc) {
      return false
    }
    return true
  }

  const onTabDeactivated = (): void => {
    clearAutoPreviewTimer()
    previewRequestSeq += 1
    deps.cancelPendingRequests()
    isPreparingPreview.value = false
    activePreviewReason.value = null
    if (deps.session.state.status === 'generating') {
      deps.session.invalidate('settings')
    }
  }

  const onTabActivated = (): void => {
    if (!deps.isModalOpen() || !deps.isPdfTabActive()) return
    if (isCachedPreviewStillValid()) {
      return
    }
    const versions = deps.session.state.versions
    const currentDoc = deps.getDocumentVersion()
    if (versions && currentDoc !== null && versions.documentVersion !== currentDoc) {
      deps.session.invalidate('document')
    } else if (versions && versions.settingsVersion !== previewSettingsVersion.value) {
      deps.session.invalidate('settings')
    }
    scheduleAutoPreview(120)
  }

  const onSettingsVersionChanged = (next: string): void => {
    const versions = deps.session.state.versions
    const changed =
      (Boolean(versions) && versions?.settingsVersion !== next) ||
      (!versions && (isPreparingPreview.value || deps.session.state.status === 'generating'))
    if (changed) {
      previewRequestSeq += 1
      deps.cancelPendingRequests()
      isPreparingPreview.value = false
      activePreviewReason.value = null
      deps.session.invalidate('settings')
    }
    if (deps.isModalOpen() && deps.isPdfTabActive() && deps.session.state.status !== 'saving') {
      if (deps.hasInvalidMargin()) {
        clearAutoPreviewTimer()
      } else if (
        changed ||
        deps.session.state.status === 'stale' ||
        deps.session.state.status === 'idle'
      ) {
        scheduleAutoPreview(650)
      }
    }
  }

  const onModalClosed = (): void => {
    if (deps.isHiddenForNativeSave()) return
    clearAutoPreviewTimer()
    previewRequestSeq += 1
    deps.cancelPendingRequests()
    isPreparingPreview.value = false
    activePreviewReason.value = null
    deps.session.teardown()
  }

  const onCancelAndClose = (): void => {
    clearAutoPreviewTimer()
    previewRequestSeq += 1
    deps.cancelPendingRequests()
    isPreparingPreview.value = false
    activePreviewReason.value = null
    deps.session.close()
  }

  const dispose = (): void => {
    clearAutoPreviewTimer()
    previewRequestSeq += 1
    deps.cancelPendingRequests()
    isPreparingPreview.value = false
    activePreviewReason.value = null
  }

  return {
    isPreparingPreview,
    activePreviewReason,
    previewSettingsVersion,
    effectivePreviewStatus,
    isBusy,
    canSave,
    canGenerate,
    getRequestSeq: () => previewRequestSeq,
    clearAutoPreviewTimer,
    scheduleAutoPreview,
    triggerPreviewRequest,
    isCachedPreviewStillValid,
    onTabDeactivated,
    onTabActivated,
    onSettingsVersionChanged,
    onModalClosed,
    onCancelAndClose,
    dispose
  }
}
