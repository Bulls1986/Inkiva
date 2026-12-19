import type {
  ExportCenterOpenPayload,
  ExportFormatAdapter,
  ExportTargetFormat
} from './types'

export const EXPORT_FORMAT_ADAPTERS: readonly ExportFormatAdapter[] = [
  {
    id: 'pdf',
    section: 'primary',
    nameKey: 'exportCenter.formats.pdf.name',
    extLabel: '.pdf',
    primaryActionKey: 'exportCenter.formats.pdf.action'
  },
  {
    id: 'html',
    section: 'primary',
    nameKey: 'exportCenter.formats.html.name',
    extLabel: '.html',
    primaryActionKey: 'exportCenter.formats.html.action'
  },
  {
    id: 'png',
    section: 'primary',
    nameKey: 'exportCenter.formats.png.name',
    extLabel: '.png',
    primaryActionKey: 'exportCenter.formats.png.action'
  },
  {
    id: 'epub',
    section: 'secondary',
    nameKey: 'exportCenter.formats.epub.name',
    extLabel: '.epub',
    primaryActionKey: 'exportCenter.formats.epub.action'
  },
  {
    id: 'pandoc',
    section: 'secondary',
    nameKey: 'exportCenter.formats.pandoc.name',
    extLabel: '.docx · .odt',
    primaryActionKey: 'exportCenter.formats.pandoc.action'
  },
  {
    id: 'archive',
    section: 'secondary',
    nameKey: 'exportCenter.formats.archive.name',
    extLabel: '.zip · TextBundle',
    primaryActionKey: 'exportCenter.formats.archive.action'
  }
] as const

const ADAPTER_BY_ID = new Map<ExportTargetFormat, ExportFormatAdapter>(
  EXPORT_FORMAT_ADAPTERS.map((adapter) => [adapter.id, adapter])
)

export const getExportFormatAdapter = (id: ExportTargetFormat): ExportFormatAdapter =>
  ADAPTER_BY_ID.get(id) ?? EXPORT_FORMAT_ADAPTERS[0]!

export type LegacyExportTrigger =
  | 'show-export-dialog'
  | 'open-batch-export'
  | 'open-book-export'
  | 'open-typst-export'
  | 'export-document'

const extractShowDialogType = (payload: unknown): string => {
  if (typeof payload === 'string') return payload
  if (payload && typeof payload === 'object' && 'type' in payload) {
    return String((payload as { type?: unknown }).type ?? 'pdf')
  }
  return 'pdf'
}

export const isNativePrintTrigger = (
  trigger: LegacyExportTrigger,
  payload?: unknown
): boolean => trigger === 'show-export-dialog' && extractShowDialogType(payload) === 'print'

export const buildNativePrintExportOptions = (
  saved: Record<string, unknown>
): Record<string, unknown> => {
  const options: Record<string, unknown> = {
    ...saved,
    theme: saved.theme === 'default' ? null : saved.theme,
    type: 'print',
    avoidPageBreakInside:
      typeof saved.avoidPageBreakInside === 'boolean' ? saved.avoidPageBreakInside : true
  }
  delete options.pageNumbers
  delete options.pageNumberPattern

  if (!options.header && typeof saved.headerType === 'number' && saved.headerType !== 0) {
    options.header = {
      type: saved.headerType,
      left: typeof saved.headerTextLeft === 'string' ? saved.headerTextLeft : '',
      center: typeof saved.headerTextCenter === 'string' ? saved.headerTextCenter : '',
      right: typeof saved.headerTextRight === 'string' ? saved.headerTextRight : ''
    }
  }

  if (!options.footer) {
    if (typeof saved.footerType === 'number' && saved.footerType !== 0) {
      options.footer = {
        type: saved.footerType,
        left: typeof saved.footerTextLeft === 'string' ? saved.footerTextLeft : '',
        center: typeof saved.footerTextCenter === 'string' ? saved.footerTextCenter : '',
        right: typeof saved.footerTextRight === 'string' ? saved.footerTextRight : ''
      }
    } else if (
      saved.footerType !== 0 &&
      typeof saved.footerTextCenter === 'string' &&
      saved.footerTextCenter.length > 0
    ) {
      options.footer = {
        type: 1,
        left: '',
        center: saved.footerTextCenter,
        right: ''
      }
    }
  }

  return options
}

const mapTypeStringToPayload = (
  rawType: string,
  extra?: { reuseLastPath?: boolean; pageNumbers?: boolean; subFormat?: string }
): ExportCenterOpenPayload => {
  switch (rawType) {
    case 'pdf':
      return {
        format: 'pdf',
        scope: 'current',
        pdfEngine: 'standard',
        ...(extra?.reuseLastPath ? { reuseLastPath: true } : {}),
        ...(typeof extra?.pageNumbers === 'boolean' ? { pageNumbers: extra.pageNumbers } : {})
      }
    case 'typst':
    case 'typstPdf':
      return { format: 'pdf', scope: 'current', pdfEngine: 'typst' }
    case 'styledHtml':
    case 'html':
      return { format: 'html', scope: 'current', subFormat: rawType }
    case 'longPng':
    case 'png':
      return { format: 'png', scope: 'current' }
    case 'epub':
      return { format: 'epub', scope: 'book' }
    case 'docx':
    case 'odt':
      return { format: 'pandoc', scope: 'current', subFormat: rawType }
    case 'portableZip':
    case 'textbundle':
    case 'textpack':
      return { format: 'archive', scope: 'current', subFormat: rawType }
    case 'batch':
      return { format: 'pdf', scope: 'batch' }
    case 'book':
      return {
        format: extra?.subFormat === 'pdf' ? 'pdf' : 'epub',
        scope: 'book'
      }
    default:
      return { format: 'pdf', scope: 'current', pdfEngine: 'standard' }
  }
}

export const mapLegacyTriggerToExportCenter = (
  trigger: LegacyExportTrigger,
  payload?: unknown
): ExportCenterOpenPayload => {
  switch (trigger) {
    case 'open-batch-export':
      return { format: 'pdf', scope: 'batch' }
    case 'open-book-export': {
      const obj =
        payload && typeof payload === 'object'
          ? (payload as { dirPath?: string; subFormat?: string })
          : undefined
      return {
        format: obj?.subFormat === 'pdf' ? 'pdf' : 'epub',
        scope: 'book',
        ...(obj?.dirPath ? { dirPath: obj.dirPath } : {})
      }
    }
    case 'open-typst-export':
      return { format: 'pdf', scope: 'current', pdfEngine: 'typst' }
    case 'export-document': {
      const fmt = typeof payload === 'string' ? payload : ''
      if (fmt === 'docx' || fmt === 'odt') {
        return { format: 'pandoc', scope: 'current', subFormat: fmt }
      }
      if (fmt === 'portableZip' || fmt === 'textbundle' || fmt === 'textpack') {
        return { format: 'archive', scope: 'current', subFormat: fmt }
      }
      return { format: 'pandoc', scope: 'current' }
    }
    case 'show-export-dialog': {
      if (typeof payload === 'string') {
        return mapTypeStringToPayload(payload)
      }
      if (payload && typeof payload === 'object') {
        const obj = payload as {
          type?: unknown
          reuseLastPath?: boolean
          pageNumbers?: boolean
          subFormat?: string
        }
        return mapTypeStringToPayload(String(obj.type ?? 'pdf'), {
          reuseLastPath: obj.reuseLastPath === true,
          pageNumbers: obj.pageNumbers,
          subFormat: obj.subFormat
        })
      }
      return { format: 'pdf', scope: 'current', pdfEngine: 'standard' }
    }
  }
}
