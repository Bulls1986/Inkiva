import type { IFileState } from '@shared/types/files'
import { isSaveConflictCode } from '@/util/saveRecovery'

export type SaveStatusKind = 'untitled' | 'dirty' | 'saving' | 'saved' | 'error'

export interface ExternalReloadRecord {
  tabId: string
  pathname: string
  filename: string
  snapshotId: string | null
  reloadedAt: number
  baselineMarkdown?: string
}

export interface SaveFailureLike {
  tabId: string
  pathname: string
  filename: string
  code: string
  summary: string
  trigger: 'manual' | 'autosave' | 'save-all' | 'close'
  revision: number
}

export interface DerivedSaveStatus {
  kind: SaveStatusKind
  recoveredCopy: boolean
  unlinked: boolean
  inConflict: boolean
  justSaved: boolean
  lastSavedAt: number | null
  lastExternalReload: ExternalReloadRecord | null
  failureSummary: string | null
  failureCode: string | null
}

export const JUST_SAVED_WINDOW_MS = 2000

export interface DeriveSaveStatusInput {
  tab: Pick<IFileState, 'id' | 'pathname' | 'isSaved' | 'recoveredCopy'> | null | undefined
  isSaving?: boolean
  isUnlinked?: boolean
  saveFailure?: SaveFailureLike | null
  lastSavedAt?: number | null
  lastExternalReload?: ExternalReloadRecord | null
  now?: number
}

export const deriveSaveStatus = ({
  tab,
  isSaving = false,
  isUnlinked = false,
  saveFailure = null,
  lastSavedAt = null,
  lastExternalReload = null,
  now = Date.now()
}: DeriveSaveStatusInput): DerivedSaveStatus => {
  const recoveredCopy = Boolean(tab?.recoveredCopy)
  const unlinked = Boolean(isUnlinked)
  const inConflict = Boolean(saveFailure && isSaveConflictCode(saveFailure.code))

  let kind: SaveStatusKind = 'saved'
  if (saveFailure) {
    kind = 'error'
  } else if (isSaving) {
    kind = 'saving'
  } else if (!tab?.pathname) {
    kind = 'untitled'
  } else if (!tab.isSaved || unlinked) {
    kind = 'dirty'
  } else {
    kind = 'saved'
  }

  const normalizedLastSavedAt = typeof lastSavedAt === 'number' && Number.isFinite(lastSavedAt)
    ? lastSavedAt
    : null
  const justSaved =
    kind === 'saved' &&
    normalizedLastSavedAt !== null &&
    now - normalizedLastSavedAt >= 0 &&
    now - normalizedLastSavedAt < JUST_SAVED_WINDOW_MS

  return {
    kind,
    recoveredCopy,
    unlinked,
    inConflict,
    justSaved,
    lastSavedAt: normalizedLastSavedAt,
    lastExternalReload: lastExternalReload ?? null,
    failureSummary: saveFailure?.summary ?? null,
    failureCode: saveFailure?.code ?? null
  }
}

export const isEncryptedExternalChange = (
  change: { data?: { isEncrypted?: boolean; isLocked?: boolean; markdown?: string } } | null | undefined
): boolean => {
  if (!change?.data) return false
  return Boolean(change.data.isEncrypted || change.data.isLocked)
}

export const truncateMiddlePath = (fullPath: string, maxLength = 46): string => {
  if (!fullPath || fullPath.length <= maxLength) return fullPath
  const keep = Math.max(8, Math.floor((maxLength - 1) / 2))
  return `${fullPath.slice(0, keep)}…${fullPath.slice(fullPath.length - keep)}`
}

export interface UnsavedCloseFileItem {
  id: string
  filename: string
  pathname: string
  isUntitled: boolean
  saveFailed: boolean
  failureSummary?: string
}

export interface UnsavedCloseModalState {
  files: UnsavedCloseFileItem[]
  returnFocusSelector?: string
}
