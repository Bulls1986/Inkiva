export type RepeatableExportType = 'pdf' | 'styledHtml'

/** BL-014a: Pandoc-backed binary export formats produced via the local CLI. */
export type PandocExportFormat = 'docx' | 'odt'

export const PANDOC_EXPORT_EXTENSIONS: Record<PandocExportFormat, string> = {
  docx: '.docx',
  odt: '.odt'
}

/** BL-014b: the portable archive is a standards-compliant `.zip`. */
export const PORTABLE_ZIP_EXTENSION = '.zip'

export const isPandocExportFormat = (value: string): value is PandocExportFormat =>
  value === 'docx' || value === 'odt'

const sanitizeFileNameSegment = (name: string): string => {
  const cleaned = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').trim()
  return cleaned || 'Untitled'
}

/** Derive a cross-platform-safe default export file name (e.g. `My Doc` + `.docx`). */
export const deriveExportFileName = (baseName: string, extension: string): string =>
  `${sanitizeFileNameSegment(baseName)}${extension}`

/** Append `extension` only when the path does not already end with it (case-insensitive). */
export const ensureExportExtension = (filePath: string, extension: string): string =>
  filePath.toLowerCase().endsWith(extension.toLowerCase()) ? filePath : `${filePath}${extension}`

export const derivePortableZipFileName = (baseName: string): string =>
  deriveExportFileName(baseName, PORTABLE_ZIP_EXTENSION)

export interface LastExportTarget {
  type: string
  filePath: string
}

export const isRepeatableExportType = (type: string): type is RepeatableExportType =>
  type === 'pdf' || type === 'styledHtml'

/**
 * Return a prior target only when it belongs to the same file-export mode.
 * Keeping this as a pure guard makes the repeat-export path explicit and
 * prevents a PDF target from being accidentally reused for HTML (or print).
 */
export const getReusableExportPath = (
  target: LastExportTarget | null | undefined,
  type: string
): string | undefined => {
  if (!target || !isRepeatableExportType(type) || target.type !== type || !target.filePath) {
    return undefined
  }

  return target.filePath
}
