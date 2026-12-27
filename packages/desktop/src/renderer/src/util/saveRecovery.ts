import type {
  MarkdownDocument,
  SaveFailureCode,
  SaveFailureDetail,
  TabOptions
} from '@shared/types/files'

export type TabReadOnlySource = 'none' | 'user' | 'os-readonly'
export type TabReadOnlyReason = 'fs-readonly' | 'dir-readonly'

export interface ResolvedReadOnlyState {
  isReadOnly: boolean
  readOnlySource: TabReadOnlySource
  readOnlyReason: TabReadOnlyReason | undefined
}

export interface SaveFailureRecord {
  tabId: string
  pathname: string
  filename: string
  code: SaveFailureCode
  summary: string
  trigger: 'manual' | 'autosave'
  revision: number
}

const isFailureCode = (code: unknown): code is SaveFailureCode =>
  typeof code === 'string' &&
  /^(EACCES|EPERM|EROFS|EBUSY|ENOSPC|CONFLICT_OTHER_WINDOW|CONFLICT_EXTERNAL|RECOVERED_COPY_TARGET|UNKNOWN)$/.test(code)

export const isSaveConflictCode = (
  code: unknown
): code is 'CONFLICT_OTHER_WINDOW' | 'CONFLICT_EXTERNAL' =>
  code === 'CONFLICT_OTHER_WINDOW' || code === 'CONFLICT_EXTERNAL'

const osReadOnlyState = (readOnlyReason?: TabReadOnlyReason): ResolvedReadOnlyState => ({
  isReadOnly: true,
  readOnlySource: 'os-readonly',
  readOnlyReason
})

/**
 * Normalize an incoming IPC save-failure payload into a known SaveFailureDetail,
 * falling back cleanly for legacy callers or uncategorized errors.
 */
export const normalizeSaveFailureDetail = (
  failure: unknown,
  fallbackMessage = ''
): SaveFailureDetail => {
  const obj = typeof failure === 'object' && failure !== null ? (failure as { code?: unknown; summary?: unknown }) : null
  const code = isFailureCode(obj?.code) ? obj.code : 'UNKNOWN'
  const summary =
    typeof obj?.summary === 'string' && obj.summary.trim()
      ? obj.summary
      : fallbackMessage
  return { code, summary }
}

/**
 * Map a SaveFailureCode to its localized modal description key.
 */
export const getSaveFailureDescriptionKey = (code: SaveFailureCode): string =>
  code === 'RECOVERED_COPY_TARGET'
    ? 'editor.recoveredCopy.chooseNewPath'
    : `saveFailure.reasons.${isFailureCode(code) ? code : 'UNKNOWN'}`

/**
 * Map a SaveFailureCode to its localized autosave banner message key.
 */
export const getAutosaveBannerKey = (code: SaveFailureCode): string =>
  `saveFailure.autosaveBanner.${isFailureCode(code) ? code : 'UNKNOWN'}`

/**
 * Derive initial read-only state when opening a document tab.
 * OS-level read-only detection always takes priority so a user cannot silently
 * bypass disk write protection.
 */
export const resolveOpenedReadOnlyState = (
  doc: Pick<MarkdownDocument, 'isFileReadOnly' | 'readOnlySource' | 'readOnlyReason'>,
  options: TabOptions | { isReadOnly?: unknown },
  pathname: string | null | undefined,
  openFilesReadOnlyByDefault: boolean
): ResolvedReadOnlyState => {
  if (doc.isFileReadOnly === true || doc.readOnlySource === 'os-readonly') {
    return osReadOnlyState(doc.readOnlyReason)
  }

  if (typeof options.isReadOnly === 'boolean') {
    return {
      isReadOnly: options.isReadOnly,
      readOnlySource: options.isReadOnly ? 'user' : 'none',
      readOnlyReason: undefined
    }
  }

  if (Boolean(pathname) && openFilesReadOnlyByDefault) {
    return {
      isReadOnly: true,
      readOnlySource: 'user',
      readOnlyReason: undefined
    }
  }

  return {
    isReadOnly: false,
    readOnlySource: 'none',
    readOnlyReason: undefined
  }
}

/**
 * Reconcile read-only state after a disk reload or external file sync.
 * Restoring disk write permissions clears `os-readonly` while preserving
 * explicit manual read-only locks.
 */
export const resolveReloadedReadOnlyState = (
  current: {
    isReadOnly?: boolean
    readOnlySource?: TabReadOnlySource
    readOnlyReason?: TabReadOnlyReason
  },
  incoming: Pick<MarkdownDocument, 'isFileReadOnly' | 'readOnlySource' | 'readOnlyReason'>
): ResolvedReadOnlyState => {
  if (incoming.isFileReadOnly === true || incoming.readOnlySource === 'os-readonly') {
    return osReadOnlyState(incoming.readOnlyReason)
  }

  if (incoming.isFileReadOnly === false || incoming.readOnlySource === 'none') {
    if (current.readOnlySource === 'os-readonly') {
      return {
        isReadOnly: false,
        readOnlySource: 'none',
        readOnlyReason: undefined
      }
    }
    const isManualReadOnly = Boolean(current.isReadOnly)
    return {
      isReadOnly: isManualReadOnly,
      readOnlySource: current.readOnlySource ?? (isManualReadOnly ? 'user' : 'none'),
      readOnlyReason: undefined
    }
  }

  const isReadOnly = Boolean(current.isReadOnly)
  return {
    isReadOnly,
    readOnlySource: current.readOnlySource ?? (isReadOnly ? 'user' : 'none'),
    readOnlyReason: current.readOnlyReason
  }
}
