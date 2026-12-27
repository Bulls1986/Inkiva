import type { SaveFailureCode, SaveFailureDetail } from '@shared/types/files'

/**
 * Sanitized, path-free summaries for structured save failures (BL-058).
 * The renderer maps `code` to localized text; `summary` is a fallback that
 * must never leak raw error messages, file paths, or stack details.
 */
const SUMMARIES: Record<SaveFailureCode, string> = {
  EACCES: 'Permission denied: the file or its folder is read-only or protected by the system.',
  EPERM: 'Operation not permitted: the system blocked this write.',
  EROFS: 'Read-only volume: the disk holding this file is mounted read-only.',
  EBUSY: 'File busy: another program or the system is locking this file.',
  ENOSPC: 'Out of space: the destination disk is full.',
  CONFLICT_OTHER_WINDOW: 'Another window saved a newer version of this file.',
  CONFLICT_EXTERNAL: 'This file was updated externally on disk.',
  RECOVERED_COPY_TARGET: 'Choose a new file path to save this recovered copy.',
  UNKNOWN: 'The write failed for an unexpected reason.'
}

const isSaveFailureCode = (value: unknown): value is SaveFailureCode =>
  value === 'EACCES' ||
  value === 'EPERM' ||
  value === 'EROFS' ||
  value === 'EBUSY' ||
  value === 'ENOSPC' ||
  value === 'CONFLICT_OTHER_WINDOW' ||
  value === 'CONFLICT_EXTERNAL' ||
  value === 'RECOVERED_COPY_TARGET'

/**
 * Classify a filesystem/save error into a structured code plus a sanitized
 * summary for IPC passthrough. Unknown error shapes degrade to UNKNOWN.
 */
export const classifySaveError = (err: unknown): SaveFailureDetail => {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined
  if (isSaveFailureCode(code)) {
    return { code, summary: SUMMARIES[code] }
  }
  return { code: 'UNKNOWN', summary: SUMMARIES.UNKNOWN }
}

/**
 * Build a save-failure error carrying a structured `code` — e.g. the BL-058
 * read-only write guard rejects with `code: 'EACCES'` so every layer above
 * (write queue, menu actions, batch replace) sees one consistent shape.
 */
export const createSaveFailureError = (
  code: SaveFailureCode,
  message?: string
): NodeJS.ErrnoException => {
  const err = new Error(message ?? SUMMARIES[code]) as NodeJS.ErrnoException
  err.code = code
  return err
}
