import type {
  ExportCenterOpenPayload,
  ExportScope,
  ExportTargetFormat,
  PdfEngine
} from './types'

export const EXPORT_TARGET_FORMATS: readonly ExportTargetFormat[] = [
  'pdf',
  'html',
  'png',
  'epub',
  'pandoc',
  'archive'
] as const

export const EXPORT_SCOPES: readonly ExportScope[] = [
  'current',
  'batch',
  'book'
] as const

export interface ExportFormatRule {
  scopes: readonly ExportScope[]
  defaultScope: ExportScope
  disabledReasonKeys: Partial<Record<ExportScope, string>>
}

export const EXPORT_FORMAT_MATRIX: Record<ExportTargetFormat, ExportFormatRule> = {
  pdf: {
    scopes: ['current', 'batch', 'book'],
    defaultScope: 'current',
    disabledReasonKeys: {}
  },
  html: {
    scopes: ['current', 'batch'],
    defaultScope: 'current',
    disabledReasonKeys: {
      book: 'exportCenter.disabledReasons.htmlBook'
    }
  },
  png: {
    scopes: ['current'],
    defaultScope: 'current',
    disabledReasonKeys: {
      batch: 'exportCenter.disabledReasons.pngOnlyCurrent',
      book: 'exportCenter.disabledReasons.pngOnlyCurrent'
    }
  },
  epub: {
    scopes: ['book'],
    defaultScope: 'book',
    disabledReasonKeys: {
      current: 'exportCenter.disabledReasons.epubOnlyBook',
      batch: 'exportCenter.disabledReasons.epubNoBatch'
    }
  },
  pandoc: {
    scopes: ['current'],
    defaultScope: 'current',
    disabledReasonKeys: {
      batch: 'exportCenter.disabledReasons.pandocOnlyCurrent',
      book: 'exportCenter.disabledReasons.pandocOnlyCurrent'
    }
  },
  archive: {
    scopes: ['current'],
    defaultScope: 'current',
    disabledReasonKeys: {
      batch: 'exportCenter.disabledReasons.archiveOnlyCurrent',
      book: 'exportCenter.disabledReasons.archiveOnlyCurrent'
    }
  }
}

export const isScopeAllowed = (
  format: ExportTargetFormat,
  scope: ExportScope
): boolean => EXPORT_FORMAT_MATRIX[format].scopes.includes(scope)

export const getDisabledReasonKey = (
  format: ExportTargetFormat,
  scope: ExportScope
): string | null => {
  if (isScopeAllowed(format, scope)) return null
  return EXPORT_FORMAT_MATRIX[format].disabledReasonKeys[scope] ?? null
}

export interface FormatTransitionResult {
  format: ExportTargetFormat
  scope: ExportScope
  autoFallback: boolean
  noticeKind: 'notice' | null
  noticeKey: string | null
  reasonKey: string | null
  preselectCurrentDoc: boolean
}

export const resolveFormatTransition = (
  nextFormat: ExportTargetFormat,
  prevScope: ExportScope
): FormatTransitionResult => {
  const rule = EXPORT_FORMAT_MATRIX[nextFormat]
  if (nextFormat === 'epub') {
    const autoFallback = prevScope !== 'book'
    return {
      format: 'epub',
      scope: 'book',
      autoFallback,
      noticeKind: autoFallback ? 'notice' : null,
      noticeKey: autoFallback ? 'exportCenter.autoFallback.epubBook' : null,
      reasonKey: null,
      preselectCurrentDoc: true
    }
  }

  if (!rule.scopes.includes(prevScope)) {
    return {
      format: nextFormat,
      scope: rule.defaultScope,
      autoFallback: true,
      noticeKind: 'notice',
      noticeKey: 'exportCenter.autoFallback.switched',
      reasonKey: rule.disabledReasonKeys[prevScope] ?? null,
      preselectCurrentDoc: false
    }
  }

  return {
    format: nextFormat,
    scope: prevScope,
    autoFallback: false,
    noticeKind: null,
    noticeKey: null,
    reasonKey: null,
    preselectCurrentDoc: false
  }
}

export interface ScopeTransitionResult {
  allowed: boolean
  scope?: ExportScope
  noticeKind: 'warn' | null
  reasonKey: string | null
}

export const resolveScopeTransition = (
  format: ExportTargetFormat,
  nextScope: ExportScope
): ScopeTransitionResult => {
  if (isScopeAllowed(format, nextScope)) {
    return {
      allowed: true,
      scope: nextScope,
      noticeKind: null,
      reasonKey: null
    }
  }
  return {
    allowed: false,
    noticeKind: 'warn',
    reasonKey: getDisabledReasonKey(format, nextScope)
  }
}

export interface NormalizedOpenState {
  format: ExportTargetFormat
  scope: ExportScope
  pdfEngine: PdfEngine
  preselectCurrentDoc: boolean
}

export const resolveInitialPayload = (
  payload?: ExportCenterOpenPayload | null
): NormalizedOpenState => {
  const format: ExportTargetFormat =
    payload?.format && EXPORT_TARGET_FORMATS.includes(payload.format)
      ? payload.format
      : 'pdf'
  const rule = EXPORT_FORMAT_MATRIX[format]
  const requestedScope: ExportScope =
    payload?.scope && EXPORT_SCOPES.includes(payload.scope)
      ? payload.scope
      : rule.defaultScope
  const scope = rule.scopes.includes(requestedScope) ? requestedScope : rule.defaultScope
  const pdfEngine: PdfEngine = payload?.pdfEngine === 'typst' ? 'typst' : 'standard'
  return {
    format,
    scope,
    pdfEngine,
    preselectCurrentDoc: format === 'epub'
  }
}
