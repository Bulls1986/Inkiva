import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { UpdateStatus } from '@shared/types/update'
import notice from '../services/notification'

export const UPDATE_CHECK_TOAST_KEY = 'update-check-status'

export type UpdateCardVariant =
  | 'downloading'
  | 'ready'
  | 'macos-available'
  | 'macos-restricted'
  | 'error'

const BYTES_PER_MIB = 1024 * 1024

export const formatUpdateByteProgress = (downloaded?: number, total?: number): string => {
  if (
    typeof downloaded !== 'number' ||
    typeof total !== 'number' ||
    !Number.isFinite(downloaded) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return ''
  }
  const downloadedMb = (Math.max(0, downloaded) / BYTES_PER_MIB).toFixed(1)
  const totalMb = (total / BYTES_PER_MIB).toFixed(1)
  return `${downloadedMb} MB / ${totalMb} MB`
}

const isSurfaceableError = (status: UpdateStatus): boolean => {
  if (status.state !== 'error-recoverable') return false
  if (
    status.errorCode === 'DOWNLOAD_ERROR' ||
    status.errorCode === 'VERIFICATION_ERROR' ||
    status.errorCode === 'INSTALL_ERROR'
  ) {
    return true
  }
  if (status.errorCode === 'DOWNLOAD_CANCELLED') {
    return true
  }
  return status.checkSource === 'manual'
}

const resolveCardVariant = (
  status: UpdateStatus,
  fallbackPlatform: NodeJS.Platform
): UpdateCardVariant | null => {
  const platform = status.platform ?? fallbackPlatform
  if (status.state === 'downloading') return 'downloading'
  if (status.state === 'ready' && (platform === 'win32' || platform === 'darwin')) return 'ready'
  if (
    platform === 'darwin' &&
    (status.state === 'available' || status.state === 'error-recoverable') &&
    (status.inAppInstallSupported === false ||
      Boolean(status.installRestriction) ||
      status.errorCode === 'ENVIRONMENT_RESTRICTED')
  ) {
    return 'macos-restricted'
  }
  if (status.state === 'available' && platform === 'darwin') return 'macos-available'
  if (isSurfaceableError(status)) return 'error'
  return null
}

const resolveDefaultStatus = (): UpdateStatus => ({
  state: 'idle',
  currentVersion: typeof INKIVA_VERSION !== 'undefined' ? INKIVA_VERSION : '0.0.0',
  platform:
    window.electron?.process?.platform === 'win32' ||
    window.electron?.process?.platform === 'darwin'
      ? window.electron.process.platform
      : 'linux'
})

export const useUpdaterStore = defineStore('updater', () => {
  const status = ref<UpdateStatus>(resolveDefaultStatus())
  const isCardVisible = ref(false)
  const initialized = ref(false)
  const userCancelledDownload = ref(false)

  let unbindStateChanged: (() => void) | null = null
  let unbindReopenCard: (() => void) | null = null

  const runtimePlatform = computed<NodeJS.Platform>(
    () => status.value.platform ?? window.electron?.process?.platform ?? 'win32'
  )

  const cardVariant = computed<UpdateCardVariant | null>(() =>
    resolveCardVariant(status.value, runtimePlatform.value)
  )

  const roundedPercent = computed<number>(() => {
    const raw = status.value.downloadProgress ?? 0
    if (!Number.isFinite(raw)) return 0
    return Math.min(100, Math.max(0, Math.round(raw)))
  })

  const byteProgressText = computed<string>(() =>
    formatUpdateByteProgress(status.value.downloadedBytes, status.value.totalBytes)
  )

  const hasStatusPill = computed<boolean>(() => {
    if (cardVariant.value === 'error' && userCancelledDownload.value && status.value.errorCode === 'DOWNLOAD_CANCELLED') {
      return false
    }
    return cardVariant.value !== null
  })

  const isCheckError = computed<boolean>(
    () =>
      status.value.errorCode === 'NETWORK_ERROR' ||
      status.value.errorCode === 'TIMEOUT' ||
      status.value.errorCode === 'RATE_LIMITED' ||
      status.value.errorCode === 'SERVER_ERROR' ||
      status.value.errorCode === 'INVALID_RELEASE'
  )

  const isVerifying = computed<boolean>(
    () => status.value.state === 'downloading' && roundedPercent.value >= 100
  )

  const applyStatus = (nextStatus: UpdateStatus): void => {
    const prevState = status.value.state
    const prevVariant = cardVariant.value
    status.value = { ...nextStatus }

    if (nextStatus.state !== 'error-recoverable') {
      userCancelledDownload.value = false
    }

    const nextVariant = resolveCardVariant(nextStatus, runtimePlatform.value)
    if (
      nextStatus.state === 'available' ||
      nextStatus.state === 'downloading' ||
      nextStatus.state === 'ready' ||
      nextStatus.state === 'error-recoverable'
    ) {
      notice.dismissByKey(UPDATE_CHECK_TOAST_KEY)
    }
    if (!nextVariant) {
      isCardVisible.value = false
      return
    }

    if (
      nextVariant === 'error' &&
      nextStatus.errorCode === 'DOWNLOAD_CANCELLED' &&
      userCancelledDownload.value
    ) {
      isCardVisible.value = false
      return
    }

    if (nextVariant === 'downloading') {
      if (prevState !== 'downloading' || prevVariant !== 'downloading') {
        isCardVisible.value = true
      }
      return
    }

    if (nextVariant !== prevVariant || prevState !== nextStatus.state) {
      isCardVisible.value = true
    }
  }

  const reopenCard = (): void => {
    userCancelledDownload.value = false
    if (cardVariant.value !== null) {
      isCardVisible.value = true
    }
  }

  const collapseCard = (): void => {
    isCardVisible.value = false
  }

  const startDownload = (): void => {
    if (
      cardVariant.value === 'macos-restricted' ||
      status.value.inAppInstallSupported === false ||
      Boolean(status.value.installRestriction)
    ) {
      return
    }
    userCancelledDownload.value = false
    window.electron?.updater?.startDownload()
  }

  const cancelDownload = (): void => {
    userCancelledDownload.value = true
    isCardVisible.value = false
    window.electron?.updater?.cancelDownload()
  }

  const retry = (): void => {
    userCancelledDownload.value = false
    window.electron?.updater?.retry()
  }

  const restartToUpdate = (): void => {
    window.electron?.updater?.restartToUpdate()
  }

  const openReleasePage = (): void => {
    window.electron?.updater?.openReleasePage()
  }

  const init = async(): Promise<void> => {
    const api = window.electron?.updater
    if (!api) return
    if (initialized.value) return
    initialized.value = true

    unbindStateChanged = api.onStateChanged((nextStatus) => {
      applyStatus(nextStatus)
    })
    unbindReopenCard = api.onReopenCard(() => {
      reopenCard()
    })

    try {
      const current = await api.getStatus()
      if (current) applyStatus(current)
    } catch {
      // Initial status sync failure leaves idle state intact until push events arrive.
    }
  }

  const dispose = (): void => {
    unbindStateChanged?.()
    unbindReopenCard?.()
    unbindStateChanged = null
    unbindReopenCard = null
    initialized.value = false
  }

  return {
    status,
    isCardVisible,
    cardVariant,
    roundedPercent,
    byteProgressText,
    hasStatusPill,
    isCheckError,
    isVerifying,
    applyStatus,
    reopenCard,
    collapseCard,
    startDownload,
    cancelDownload,
    retry,
    restartToUpdate,
    openReleasePage,
    init,
    dispose
  }
})
