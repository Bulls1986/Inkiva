/**
 * Typed contract for the v0.7.0 PDF preview flow.
 *
 * The renderer serializes the current document once and asks main to generate
 * a PDF; main owns the artifact and the isolated print page. The renderer then
 * renders those exact bytes with PDF.js, and a save writes the same bytes
 * without re-rendering. See docs/architecture and the v0.7.0 design review
 * (P1-P4, P7).
 */

export const PDF_PREVIEW_CHANNELS = {
  generate: 'mt::pdf-preview::generate',
  read: 'mt::pdf-preview::read',
  save: 'mt::pdf-preview::save',
  prepareSave: 'mt::pdf-preview::prepare-save',
  commitSave: 'mt::pdf-preview::commit-save',
  cancel: 'mt::pdf-preview::cancel',
  release: 'mt::pdf-preview::release',
  invalidate: 'mt::pdf-preview::invalidate',
  recordImageDimension: 'mt::pdf-preview::record-image-dimension',
  resolveImageDimensions: 'mt::pdf-preview::resolve-image-dimensions'
} as const

export type PdfPreviewInvalidateReason = 'settings' | 'document' | 'resources'

export type RemoteImagePolicy = 'respect' | 'allow-once'

export type MissingImageReason = 'missing-local' | 'offline-or-failed' | 'privacy-blocked'

export interface PdfPreviewMissingImageSummary {
  index: number
  alt: string
  displayName?: string
  knownSize: boolean
  layoutKind: 'block' | 'inline'
  /** Whether the missing image originates from a remote http(s) URL. */
  isRemote?: boolean
  /** Normalized reason for failure (BL-032 / BL-057). */
  reason?: MissingImageReason
  /** Placeholder rendered size in PDF points (72 DPI), used by preview locate highlight. */
  boxWidthPt?: number
  boxHeightPt?: number
  /** Resolved 1-based page number & normalized box ratios populated after PDF.js opens the preview. */
  pageNumber?: number
  leftRatio?: number
  topRatio?: number
  widthRatio?: number
  heightRatio?: number
}

export interface PdfMissingImageLocation {
  index: number
  pageNumber: number
  leftRatio: number
  topRatio: number
  widthRatio: number
  heightRatio: number
}

export interface PdfDimensionRecordReference {
  occurrenceKey: string
  syntaxKind: 'markdown' | 'reference' | 'html'
  rawSrc: string
  sourceIdentity: string
  refLabel?: string
  declaredWidth?: string | number | null
  declaredHeight?: string | number | null
  blockContainerKind: string
  prevContext: string
  nextContext: string
}

export interface PdfDimensionRecordContext {
  documentPath?: string | null
  ephemeralDocId?: string
  snapshotHash?: string | null
  layoutSignature?: string
  refs: PdfDimensionRecordReference[]
}

export interface PdfImageDimensionReport {
  documentPath?: string | null
  ephemeralDocId?: string
  snapshotHash?: string | null
  origin: 'editor' | 'pdf'
  occurrenceKey?: string
  syntaxKind: 'markdown' | 'reference' | 'html'
  rawSrc: string
  sourceIdentity: string
  refLabel?: string
  declaredWidth?: string | number | null
  declaredHeight?: string | number | null
  blockContainerKind: string
  prevContext: string
  nextContext: string
  naturalWidth: number
  naturalHeight: number
  lastBoxWidth?: number
  lastBoxHeight?: number
  layoutSignature?: string
}

export interface PdfImageDimensionLookupRequest {
  documentPath?: string | null
  ephemeralDocId?: string
  snapshotHash?: string | null
  refs: Array<{
    syntaxKind: 'markdown' | 'reference' | 'html'
    rawSrc: string
    sourceIdentity?: string
    refLabel?: string
    declaredWidth?: string | number | null
    declaredHeight?: string | number | null
    blockContainerKind: string
    prevContext: string
    nextContext: string
  }>
}

export interface PdfResolvedImageDimension {
  naturalWidth: number
  naturalHeight: number
  origin: 'editor' | 'pdf'
  lastBoxWidth?: number
  lastBoxHeight?: number
  layoutSignature?: string
  sourceIdentity?: string
  rawSrc?: string
}

export interface PdfKnownImageDimensionHint {
  width: number
  height: number
  sourceIdentity?: string
  rawSrc?: string
}

export interface PdfPreviewPageOptions {
  pageSize?: string
  pageSizeWidth?: number
  pageSizeHeight?: number
  isLandscape?: boolean
  pageMarginTop?: number
  pageMarginBottom?: number
  /**
   * Draw "第 N / M 页" in Chromium's footer band (P5). Off by default, and off
   * must produce exactly the PDF the app produced before P5.
   */
  pageNumbers?: boolean
  /**
   * Localized label for the band. `%page%` and `%total%` are replaced by the
   * two numbers; every other character is treated as literal text.
   */
  pageNumberPattern?: string
}

export interface PdfPreviewVersionKey {
  /** Renderer document revision the HTML was serialized from. */
  documentVersion: string
  /** Export settings revision (paper, margins, theme, header/footer, ...). */
  settingsVersion: string
  /** Snapshot of the resources the HTML references (images, theme CSS). */
  resourceVersion: string
}

export interface PdfPreviewGenerateRequest extends PdfPreviewVersionKey {
  html: string
  pageOptions?: PdfPreviewPageOptions
  /** Localized short placeholder label ("图片缺失" / "Missing image") for printed PDF output. */
  missingLabel?: string
  /** Policy for remote images during export (BL-032 / BL-057). */
  remoteImagePolicy?: RemoteImagePolicy
  /** Whether privacy mode blocks remote images by default (BL-057 hook). */
  blockRemoteImages?: boolean
  /** Known natural or box dimensions keyed by image index/source for missing placeholders. */
  knownDimensions?: Record<string, PdfKnownImageDimensionHint>
  /** Context for recording settled PDF image frames after successful non-superseded generation. */
  dimensionRecordContext?: PdfDimensionRecordContext
  /**
   * Local images the HTML embeds, with the SHA-256 of their bytes at generation
   * time (`null` = unreadable then). Main re-hashes them right before writing,
   * after the native save dialog returns.
   */
  resources?: PdfPreviewResourceIdentity[]
}

export interface PdfPreviewResourceIdentity {
  path: string
  hash: string | null
}

export type PdfPreviewFailureCode =
  | 'stale'
  | 'timeout'
  | 'generation-failed'
  | 'save-failed'
  /** The renderer never confirmed the P5 layout check for a numbered artifact. */
  | 'layout-unverified'

export type PdfPreviewGenerateResponse =
  | {
    ok: true
    previewId: string
    byteLength: number
    missingImageCount?: number
    missingImages?: PdfPreviewMissingImageSummary[]
  }
  | { ok: false, code: PdfPreviewFailureCode, message: string }

export interface PdfPreviewSaveRequest extends PdfPreviewVersionKey {
  previewId: string
  /**
   * P5: the renderer confirms it measured this artifact and found no overlap.
   * Main requires it for an artifact generated with page numbers, so a renderer
   * regression cannot silently write an unmeasured numbered PDF.
   */
  layoutChecked?: boolean
  defaultPath: string
  /** Export Again keeps the last confirmed target instead of prompting again. */
  reuseLastPath?: boolean
  /** Live versions read after the native save dialog returns (legacy single-phase save). */
  currentDocumentVersion?: string
  currentSettingsVersion?: string
}

export type PdfPreviewSaveResponse =
  | {
    ok: true
    status: 'saved'
    filePath: string
    byteLength: number
    missingImageCount?: number
    missingImages?: PdfPreviewMissingImageSummary[]
  }
  | { ok: true, status: 'canceled' }
  | { ok: false, code: PdfPreviewFailureCode, message: string }

/** Phase 1 of the two-phase save: pick the target and re-hash, write nothing. */
export type PdfPreviewPrepareSaveResponse =
  | { ok: true, status: 'prepared', token: string }
  | { ok: true, status: 'canceled' }
  | { ok: false, code: PdfPreviewFailureCode, message: string }

/** Phase 2: commit with the versions read *after* phase 1 returned. */
export interface PdfPreviewCommitSaveRequest extends PdfPreviewVersionKey {
  token: string
  previewId: string
  currentDocumentVersion?: string
  currentSettingsVersion?: string
}
