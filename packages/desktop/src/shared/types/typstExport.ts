export type TypstTemplateId = 'clean' | 'academic' | 'whitepaper'

export type TypstPaperSize = 'a4' | 'us-letter'

export type TypstMarginPreset = 'normal' | 'compact'

export const TYPST_INSTALL_URL = 'https://typst.app/open-source/#download'

export interface TypstCliProbeResult {
  available: boolean
  executablePath: string | null
  version: string | null
  source: 'explicit' | 'env' | 'path' | 'missing'
  installUrl: string
}

export interface TypstPdfExportRequest {
  tabId: string
  markdown: string
  pathname?: string | null
  title?: string | null
  template: TypstTemplateId
  paperSize: TypstPaperSize
  margin: TypstMarginPreset
  fontSizePt?: number
  fontFamily?: string
}

export type TypstPdfExportErrorCode =
  | 'typst-missing'
  | 'timeout'
  | 'nonzero-exit'
  | 'permission'
  | 'busy'
  | 'io-error'
  | 'unknown'

export interface TypstPdfExportResponse {
  ok: boolean
  canceled?: boolean
  filePath?: string
  errorCode?: TypstPdfExportErrorCode
  message?: string
  stderr?: string
  stderrTruncated?: boolean
  exitCode?: number | null
  sizeBytes?: number
}

export const TYPST_EXPORT_CHANNELS = {
  probe: 'mt::typst-export::probe',
  exportPdf: 'mt::typst-export::export-pdf'
} as const

export function toPlainTypstPdfExportRequest(
  request: TypstPdfExportRequest
): TypstPdfExportRequest {
  const plain: TypstPdfExportRequest = {
    tabId: String(request.tabId),
    markdown: String(request.markdown ?? ''),
    pathname: request.pathname ? String(request.pathname) : null,
    title: request.title ? String(request.title) : null,
    template:
      request.template === 'academic' || request.template === 'whitepaper'
        ? request.template
        : 'clean',
    paperSize: request.paperSize === 'us-letter' ? 'us-letter' : 'a4',
    margin: request.margin === 'compact' ? 'compact' : 'normal'
  }
  if (typeof request.fontSizePt === 'number' && Number.isFinite(request.fontSizePt)) {
    plain.fontSizePt = request.fontSizePt
  }
  if (typeof request.fontFamily === 'string' && request.fontFamily.trim()) {
    plain.fontFamily = request.fontFamily.trim()
  }
  return plain
}
