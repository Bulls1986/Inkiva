import { ref } from 'vue'
import type { ExportBackgroundToastState } from './types'

const toastState = ref<ExportBackgroundToastState | null>(null)
let autoDismissTimer: ReturnType<typeof setTimeout> | null = null
let toastSeq = 0

const clearTimer = (): void => {
  if (autoDismissTimer) {
    clearTimeout(autoDismissTimer)
    autoDismissTimer = null
  }
}

const scheduleAutoDismiss = (ms = 8000): void => {
  clearTimer()
  autoDismissTimer = setTimeout(() => {
    toastState.value = null
    autoDismissTimer = null
  }, ms)
}

export const showExportProgressToast = (input: {
  formatLabel: string
  description: string
  progressPercent?: number
}): void => {
  clearTimer()
  toastSeq += 1
  toastState.value = {
    id: `ec-toast-${toastSeq}`,
    kind: 'progress',
    formatLabel: input.formatLabel,
    description: input.description,
    progressPercent: input.progressPercent
  }
}

export const showExportSuccessToast = (input: {
  formatLabel: string
  description: string
  filePath?: string
}): void => {
  toastSeq += 1
  toastState.value = {
    id: `ec-toast-${toastSeq}`,
    kind: 'success',
    formatLabel: input.formatLabel,
    description: input.description,
    filePath: input.filePath
  }
  scheduleAutoDismiss()
}

export const showExportErrorToast = (input: {
  formatLabel: string
  description: string
}): void => {
  toastSeq += 1
  toastState.value = {
    id: `ec-toast-${toastSeq}`,
    kind: 'error',
    formatLabel: input.formatLabel,
    description: input.description
  }
  scheduleAutoDismiss(10000)
}

export const dismissExportBackgroundToast = (): void => {
  clearTimer()
  toastState.value = null
}

export const pauseExportBackgroundToast = (): void => {
  clearTimer()
}

export const resumeExportBackgroundToast = (): void => {
  if (toastState.value && toastState.value.kind !== 'progress') {
    scheduleAutoDismiss()
  }
}

export const useExportBackgroundToast = () => ({
  toastState,
  showExportProgressToast,
  showExportSuccessToast,
  showExportErrorToast,
  dismissExportBackgroundToast,
  pauseExportBackgroundToast,
  resumeExportBackgroundToast
})
