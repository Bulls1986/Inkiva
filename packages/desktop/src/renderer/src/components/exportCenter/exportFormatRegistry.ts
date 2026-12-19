import type {
  ExportCenterFormatId,
  ExportCenterGroupId,
  ExportCenterOpenPayload,
  ExportFormatAdapter,
  ExportFormatGroup
} from './types'

export const EXPORT_FORMAT_ADAPTERS: readonly ExportFormatAdapter[] = [
  {
    id: 'pdf',
    group: 'single',
    nameKey: 'exportCenter.formats.pdf.name',
    descKey: 'exportCenter.formats.pdf.desc',
    primaryActionKey: 'exportCenter.formats.pdf.action'
  },
  {
    id: 'html',
    group: 'single',
    nameKey: 'exportCenter.formats.html.name',
    descKey: 'exportCenter.formats.html.desc',
    primaryActionKey: 'exportCenter.formats.html.action'
  },
  {
    id: 'png',
    group: 'single',
    nameKey: 'exportCenter.formats.png.name',
    descKey: 'exportCenter.formats.png.desc',
    primaryActionKey: 'exportCenter.formats.png.action'
  },
  {
    id: 'batch',
    group: 'batchBook',
    nameKey: 'exportCenter.formats.batch.name',
    descKey: 'exportCenter.formats.batch.desc',
    primaryActionKey: 'exportCenter.formats.batch.action'
  },
  {
    id: 'book',
    group: 'batchBook',
    nameKey: 'exportCenter.formats.book.name',
    descKey: 'exportCenter.formats.book.desc',
    primaryActionKey: 'exportCenter.formats.book.action'
  },
  {
    id: 'pandoc',
    group: 'proArchive',
    nameKey: 'exportCenter.formats.pandoc.name',
    descKey: 'exportCenter.formats.pandoc.desc',
    primaryActionKey: 'exportCenter.formats.pandoc.action'
  },
  {
    id: 'typst',
    group: 'proArchive',
    nameKey: 'exportCenter.formats.typst.name',
    descKey: 'exportCenter.formats.typst.desc',
    primaryActionKey: 'exportCenter.formats.typst.action'
  },
  {
    id: 'archive',
    group: 'proArchive',
    nameKey: 'exportCenter.formats.archive.name',
    descKey: 'exportCenter.formats.archive.desc',
    primaryActionKey: 'exportCenter.formats.archive.action'
  },
  {
    id: 'print',
    group: 'proArchive',
    nameKey: 'exportCenter.formats.print.name',
    descKey: 'exportCenter.formats.print.desc',
    primaryActionKey: 'exportCenter.formats.print.action'
  }
] as const

const GROUP_ORDER: readonly { id: ExportCenterGroupId; labelKey: string }[] = [
  { id: 'single', labelKey: 'exportCenter.groups.single' },
  { id: 'batchBook', labelKey: 'exportCenter.groups.batchBook' },
  { id: 'proArchive', labelKey: 'exportCenter.groups.proArchive' }
] as const

const ADAPTER_BY_ID = new Map<ExportCenterFormatId, ExportFormatAdapter>(
  EXPORT_FORMAT_ADAPTERS.map((adapter) => [adapter.id, adapter])
)

export const getExportFormatAdapter = (id: ExportCenterFormatId): ExportFormatAdapter =>
  ADAPTER_BY_ID.get(id) ?? EXPORT_FORMAT_ADAPTERS[0]!

export const getExportFormatGroups = (): ExportFormatGroup[] =>
  GROUP_ORDER.map((group) => ({
    id: group.id,
    labelKey: group.labelKey,
    items: EXPORT_FORMAT_ADAPTERS.filter((item) => item.group === group.id)
  }))

export type LegacyExportTrigger =
  | 'show-export-dialog'
  | 'open-batch-export'
  | 'open-book-export'
  | 'open-typst-export'
  | 'export-document'

const mapTypeStringToPayload = (
  rawType: string,
  extra?: { reuseLastPath?: boolean; pageNumbers?: boolean }
): ExportCenterOpenPayload => {
  switch (rawType) {
    case 'pdf':
      return {
        format: 'pdf',
        ...(extra?.reuseLastPath ? { reuseLastPath: true } : {}),
        ...(typeof extra?.pageNumbers === 'boolean' ? { pageNumbers: extra.pageNumbers } : {})
      }
    case 'styledHtml':
    case 'html':
      return { format: 'html', subFormat: rawType }
    case 'longPng':
    case 'png':
      return { format: 'png' }
    case 'print':
      return { format: 'print' }
    case 'docx':
    case 'odt':
      return { format: 'pandoc', subFormat: rawType }
    case 'portableZip':
    case 'textbundle':
    case 'textpack':
      return { format: 'archive', subFormat: rawType }
    case 'typst':
      return { format: 'typst' }
    case 'batch':
      return { format: 'batch' }
    case 'book':
      return { format: 'book' }
    default:
      return { format: 'pdf' }
  }
}

export const mapLegacyTriggerToExportCenter = (
  trigger: LegacyExportTrigger,
  payload?: unknown
): ExportCenterOpenPayload => {
  switch (trigger) {
    case 'open-batch-export':
      return { format: 'batch' }
    case 'open-book-export': {
      const dirPath =
        payload && typeof payload === 'object' && 'dirPath' in payload
          ? (payload as { dirPath?: string }).dirPath
          : undefined
      return dirPath ? { format: 'book', dirPath } : { format: 'book' }
    }
    case 'open-typst-export':
      return { format: 'typst' }
    case 'export-document': {
      const fmt = typeof payload === 'string' ? payload : ''
      if (fmt === 'docx' || fmt === 'odt') {
        return { format: 'pandoc', subFormat: fmt }
      }
      if (fmt === 'portableZip' || fmt === 'textbundle' || fmt === 'textpack') {
        return { format: 'archive', subFormat: fmt }
      }
      return { format: 'pandoc' }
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
        }
        return mapTypeStringToPayload(String(obj.type ?? 'pdf'), {
          reuseLastPath: obj.reuseLastPath === true,
          pageNumbers: obj.pageNumbers
        })
      }
      return { format: 'pdf' }
    }
  }
}
