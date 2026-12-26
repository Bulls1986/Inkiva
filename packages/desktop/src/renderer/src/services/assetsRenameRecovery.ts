import { ref } from 'vue'
import type { AssetsRenameExecuteResult } from '@shared/types/assetsRename'

export type AssetsRenamePathStatus = 'original' | 'moved' | 'unknown' | 'none'

export interface AssetsRenameRecoveryState {
  visible: boolean
  fromPath: string
  toPath: string
  actualDocPath: string | null
  docStatus: Exclude<AssetsRenamePathStatus, 'none'>
  oldAssetsDir: string | null
  newAssetsDir: string | null
  actualAssetsDir: string | null
  assetsStatus: AssetsRenamePathStatus
  isVerifiedPreserved: boolean
  primaryRevealPath: string | null
  errorMessage: string
}

export interface AssetsRenameConcurrentToastState {
  visible: boolean
  seq: number
}

const DEFAULT_RECOVERY_STATE: AssetsRenameRecoveryState = {
  visible: false,
  fromPath: '',
  toPath: '',
  actualDocPath: null,
  docStatus: 'unknown',
  oldAssetsDir: null,
  newAssetsDir: null,
  actualAssetsDir: null,
  assetsStatus: 'none',
  isVerifiedPreserved: false,
  primaryRevealPath: null,
  errorMessage: ''
}

export const assetsRenameRecoveryState = ref<AssetsRenameRecoveryState>({
  ...DEFAULT_RECOVERY_STATE
})

export const assetsRenameConcurrentToast = ref<AssetsRenameConcurrentToastState>({
  visible: false,
  seq: 0
})

const normalizeForCompare = (value: string): string => {
  const trimmed = value.trim()
  if (typeof window !== 'undefined' && typeof window.fileUtils?.isSamePathSync === 'function') {
    return trimmed
  }
  return trimmed.replace(/\\/g, '/').replace(/\/+$/, '')
}

const isSamePath = (a: string, b: string): boolean => {
  if (typeof window !== 'undefined' && typeof window.fileUtils?.isSamePathSync === 'function') {
    return Boolean(window.fileUtils.isSamePathSync(a, b))
  }
  return normalizeForCompare(a) === normalizeForCompare(b)
}

const nonEmptyPath = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

/**
 * Derive recovery modal state strictly from confirmed IPC result paths.
 * When any expected verification path is missing/unknown, `isVerifiedPreserved`
 * stays false so the UI never promises that document contents or images were preserved.
 */
export const buildAssetsRenameRecoveryState = (
  result: AssetsRenameExecuteResult
): AssetsRenameRecoveryState => {
  const fromPath = nonEmptyPath(result.fromPath) ?? ''
  const toPath = nonEmptyPath(result.toPath) ?? ''
  const actualDocPath = nonEmptyPath(result.actualDocPath)
  const docStatus: Exclude<AssetsRenamePathStatus, 'none'> = !actualDocPath
    ? 'unknown'
    : fromPath && isSamePath(actualDocPath, fromPath)
      ? 'original'
      : 'moved'

  const oldAssetsDir = nonEmptyPath(result.oldAssetsDir)
  const newAssetsDir = nonEmptyPath(result.newAssetsDir)
  const actualAssetsDir = nonEmptyPath(result.actualAssetsDir)
  const hasAssetsContext = Boolean(oldAssetsDir || newAssetsDir || actualAssetsDir || result.assetsRenamed)

  let assetsStatus: AssetsRenamePathStatus = 'none'
  if (hasAssetsContext) {
    if (!actualAssetsDir) {
      assetsStatus = 'unknown'
    } else if (oldAssetsDir && isSamePath(actualAssetsDir, oldAssetsDir)) {
      assetsStatus = 'original'
    } else {
      assetsStatus = 'moved'
    }
  }

  const isVerifiedPreserved =
    docStatus !== 'unknown' && (!hasAssetsContext || assetsStatus !== 'unknown')

  const primaryRevealPath =
    assetsStatus === 'moved' && actualAssetsDir
      ? actualAssetsDir
      : docStatus === 'moved' && actualDocPath
        ? actualDocPath
        : actualAssetsDir ?? actualDocPath ?? null

  return {
    visible: true,
    fromPath,
    toPath,
    actualDocPath,
    docStatus,
    oldAssetsDir,
    newAssetsDir,
    actualAssetsDir,
    assetsStatus,
    isVerifiedPreserved,
    primaryRevealPath,
    errorMessage: result.error ?? ''
  }
}

export const shouldShowAssetsRenameRecoveryModal = (
  result: AssetsRenameExecuteResult | undefined
): boolean => {
  if (!result || result.ok) return false
  if (result.rollbackFailed) return true
  const actualDoc = nonEmptyPath(result.actualDocPath)
  const fromPath = nonEmptyPath(result.fromPath)
  const docLeftMoved = Boolean(actualDoc && fromPath && !isSamePath(actualDoc, fromPath))
  const actualAssets = nonEmptyPath(result.actualAssetsDir)
  const oldAssets = nonEmptyPath(result.oldAssetsDir)
  const assetsLeftMoved = Boolean(
    result.assetsRenamed || (actualAssets && oldAssets && !isSamePath(actualAssets, oldAssets))
  )
  return docLeftMoved || assetsLeftMoved
}

export const openAssetsRenameRecoveryModal = (result: AssetsRenameExecuteResult): void => {
  assetsRenameRecoveryState.value = buildAssetsRenameRecoveryState(result)
}

export const closeAssetsRenameRecoveryModal = (): void => {
  assetsRenameRecoveryState.value = {
    ...DEFAULT_RECOVERY_STATE
  }
}

export const showAssetsRenameConcurrentToast = (): void => {
  assetsRenameConcurrentToast.value = {
    visible: true,
    seq: assetsRenameConcurrentToast.value.seq + 1
  }
}

export const dismissAssetsRenameConcurrentToast = (): void => {
  assetsRenameConcurrentToast.value = {
    ...assetsRenameConcurrentToast.value,
    visible: false
  }
}
