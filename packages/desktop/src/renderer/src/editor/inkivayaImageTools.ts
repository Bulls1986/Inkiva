import type { EditorHostPort } from './EditorHostPort'
import {
  formatMarkdownImageDestination,
  lineChToUtf16Offset,
  replaceMarkdownRange
} from './inkivayaEditorCommands'
import { toLocalMediaUrl } from '@shared/media/localMediaUrl'
import type {
  ExtractBase64ImageRequest,
  ExtractBase64ImageResult,
  LocalizeRemoteImageRequest,
  LocalizeRemoteImageResult,
  ReadLocalImageForBase64Request,
  ReadLocalImageForBase64Result
} from '@shared/types/imageLocalize'
import {
  IMAGE_TOOLBAR_HOVER_DELAY_MS,
  IMAGE_TOOLBAR_SCROLL_DISMISS_PX,
  classifyImageSource,
  computeImageEditPopupPosition,
  extractStyleTextAlign,
  formatBytesCompact,
  normalizeImageAlignment,
  replaceRawOccurrence,
  serializeImageMarkup,
  type ImageAlignment
} from './inkivayaImageToolsModel'
import {
  buildImageToolbarElement,
  createPickerIcon,
  createSpinnerIcon,
  createUploadIcon,
  getImageToolsStyleText,
  mountImageResizeHandles,
  positionImageToolbarElement,
  type ImageProcessOp,
  type ResizeHandlesHandle
} from './inkivayaImageOverlays'

export interface BlockedRemoteImageItem {
  readonly src: string
  readonly alt?: string
  readonly host: string
}

export interface InkivayaImageDecodedEvidence {
  readonly sourceUrl: string
  readonly rawSrc: string
  readonly naturalWidth: number
  readonly naturalHeight: number
  readonly alt?: string
  readonly width?: string
  readonly height?: string
}

export interface InkivayaImageToolsOptions {
  readonly container: HTMLElement
  readonly host: EditorHostPort
  readonly isReadOnly: () => boolean
  readonly getDirname: () => string
  readonly isRemoteImageBlocked: (src: string) => boolean
  readonly onRemoteImageBlocked?: (item: BlockedRemoteImageItem) => void
  readonly showImageCaption?: () => boolean
  readonly fallbackImageCaptionToAlt?: () => boolean
  readonly onPreviewImage?: (url: string, alt?: string) => void
  readonly onDropImageFiles?: (files: File[]) => void | Promise<void>
  readonly onImageDecoded?: (evidence: InkivayaImageDecodedEvidence) => void
  readonly getCachedDimension?: (url: string) => { width: number; height: number } | null
  readonly probeRemoteDimension?: (url: string) => Promise<{ width: number; height: number } | null>
  readonly recordRemoteDimension?: (url: string, width: number, height: number) => void
  readonly getDocumentPath?: () => string | null
  readonly getImageOutputDir?: () => string | null
  readonly getPreferRelative?: () => boolean
  readonly isUploaderConfigured?: () => boolean
  readonly pickLocalImage?: () => Promise<string>
  readonly resolvePickedImagePath?: (absPath: string) => Promise<string>
  readonly uploadLocalImage?: (localPath: string) => Promise<string>
  readonly localizeRemoteImage?: (req: LocalizeRemoteImageRequest) => Promise<LocalizeRemoteImageResult>
  readonly readLocalImageForBase64?: (req: ReadLocalImageForBase64Request) => Promise<ReadLocalImageForBase64Result>
  readonly extractBase64Image?: (req: ExtractBase64ImageRequest) => Promise<ExtractBase64ImageResult>
  readonly confirmOfflineLocalize?: (host: string) => Promise<boolean>
  readonly confirmBase64Bloat?: (sizeLabel: string, estimatedLabel: string) => Promise<boolean>
  readonly onOpenImageSettings?: () => void
  readonly onNotify?: (payload: { type: 'success' | 'warning' | 'error' | 'info'; message: string }) => void
  readonly onImageCommitted?: (payload: { src: string; alt: string; isNew: boolean; committed: boolean }) => void
  readonly onMissingImagesChange?: (items: Array<{ rawSrc: string; fileName: string; alt?: string }>) => void
  readonly onRelocateMissingImage?: (item: { rawSrc: string; fileName: string; alt?: string; rawMatch: string }) => void | Promise<void>
  readonly onOpenBatchFixMissingImages?: () => void
  readonly onRemoveMissingImage?: (item: { rawSrc: string; rawMatch: string }) => void
  readonly getMissingImageLabels?: () => {
    title: string
    altPrefix: string
    reason: string
    copyPath: string
    relocate: string
    batchFix: string
    removeRef: string
  }
}

export interface OpenImageEditToolOptions {
  readonly isNew?: boolean
  readonly src?: string
  readonly alt?: string
  readonly title?: string
  readonly focusField?: 'src' | 'title' | 'alt'
  readonly anchorEl?: HTMLElement | null
  readonly rawMatch?: string
  readonly blockEl?: HTMLElement | null
}

export interface InkivayaImageToolsHandle {
  readonly openImageEditTool: (options?: OpenImageEditToolOptions) => boolean
  readonly closeImageEditTool: () => void
  readonly invalidateImageCache: () => void
  readonly refresh: () => void
  readonly dispose: () => void
}

export type InlineImageSegment =
  | { readonly kind: 'text'; readonly text: string }
  | {
    readonly kind: 'image'
    readonly raw: string
    readonly alt: string
    readonly src: string
    readonly title: string
  }

export interface ParsedHtmlImg {
  readonly src: string
  readonly alt: string
  readonly title: string
  readonly width?: string
  readonly height?: string
  readonly align?: ImageAlignment
}

const IMAGE_SYNTAX_RE = /!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g
const HTML_IMG_SINGLE_RE = /^<img\b([^>]*?)\/?\s*>$/i
const HTML_ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript):/i
const DATA_IMAGE_RE = /^data:image\//i
const HTTP_SCHEME_RE = /^https?:\/\//i
const FILE_SCHEME_RE = /^file:\/\//i
const INKIVA_MEDIA_SCHEME_RE = /^inkiva-media:\/\//i
const MUCACHE_SUFFIX_RE = /\?mucache=([^&#]*)$/
const WINDOWS_ABS_RE = /^[a-zA-Z]:[\\/]/
const INLINE_IMG_TAG_RE = /<img\b[^>]*?\/?\s*>/gi
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i

const isImageFile = (file: File): boolean =>
  file.type.startsWith('image/') || IMAGE_FILE_EXT_RE.test(file.name)

const isImageDragOverEvent = (dt: DataTransfer | null): boolean => {
  if (!dt) return false
  if (dt.items && dt.items.length > 0) {
    const items = Array.from(dt.items)
    if (items.every((item) => item.kind === 'file' && item.type.startsWith('image/'))) {
      return true
    }
  }
  if (dt.files && dt.files.length > 0) {
    const files = Array.from(dt.files)
    return files.every(isImageFile)
  }
  return false
}

const extractDroppedImageFiles = (dt: DataTransfer | null): File[] => {
  if (!dt || !dt.files || dt.files.length === 0) return []
  const allFiles = Array.from(dt.files)
  const imageFiles = allFiles.filter(isImageFile)
  return imageFiles.length > 0 && imageFiles.length === allFiles.length ? imageFiles : []
}

const STYLE_ELEMENT_ID = 'inkivaya-image-tools-style'

const ensureImageToolStyles = (doc: Document): void => {
  if (doc.getElementById(STYLE_ELEMENT_ID)) return
  const head = doc.head ?? doc.documentElement
  if (!head) return
  const style = doc.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = getImageToolsStyleText()
  head.appendChild(style)
}

const normalizePosixPath = (input: string): string => {
  const isAbs = input.startsWith('/')
  const parts = input.split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop()
      } else if (!isAbs) {
        stack.push('..')
      }
    } else {
      stack.push(part)
    }
  }
  return `${isAbs ? '/' : ''}${stack.join('/')}`
}

export function appendLocalImageCacheBust(url: string | null, version: number): string | null {
  if (!url || version <= 0 || (!FILE_SCHEME_RE.test(url) && !INKIVA_MEDIA_SCHEME_RE.test(url))) return url
  const hashIdx = url.indexOf('#')
  const hash = hashIdx === -1 ? '' : url.slice(hashIdx)
  const withoutHash = hashIdx === -1 ? url : url.slice(0, hashIdx)
  const qIdx = withoutHash.indexOf('?')
  if (qIdx === -1) {
    return `${withoutHash}?mucache=${version}${hash}`
  }
  const base = withoutHash.slice(0, qIdx)
  const query = withoutHash.slice(qIdx + 1)
  const kept = query
    .split('&')
    .filter((part) => part.length > 0 && !part.startsWith('mucache='))
  kept.push(`mucache=${version}`)
  return `${base}?${kept.join('&')}${hash}`
}

const decodePathSegmentsOnce = (rawPath: string): string =>
  rawPath
    .split(/([\\/])/)
    .map((part) => {
      if (!part || part === '/' || part === '\\') return part
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
    .join('')

export function resolveInkivayaImageSrc(rawSrc: string, dirname: string): string | null {
  const trimmed = rawSrc.trim()
  if (!trimmed) return null
  if (UNSAFE_SCHEME_RE.test(trimmed)) return null
  if (DATA_IMAGE_RE.test(trimmed)) return trimmed
  if (HTTP_SCHEME_RE.test(trimmed)) return trimmed
  if (INKIVA_MEDIA_SCHEME_RE.test(trimmed)) return trimmed
  if (FILE_SCHEME_RE.test(trimmed)) {
    // Convert legacy file:// URLs (including malformed double file://file:// prefixes)
    // to canonical read-only inkiva-media:// URLs.
    return toLocalMediaUrl(trimmed)
  }
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed) && !WINDOWS_ABS_RE.test(trimmed)) {
    return null
  }
  const mucacheMatch = MUCACHE_SUFFIX_RE.exec(trimmed)
  const pathPart = mucacheMatch ? trimmed.slice(0, mucacheMatch.index) : trimmed
  const mucacheSuffix = mucacheMatch ? `&mucache=${encodeURIComponent(mucacheMatch[1])}` : ''
  if (WINDOWS_ABS_RE.test(pathPart)) {
    return `${toLocalMediaUrl(decodePathSegmentsOnce(pathPart))}${mucacheSuffix}`
  }
  const normalizedRaw = pathPart.replace(/\\/g, '/')
  if (normalizedRaw.startsWith('/')) {
    return `${toLocalMediaUrl(normalizePosixPath(decodePathSegmentsOnce(normalizedRaw)))}${mucacheSuffix}`
  }
  const normalizedDir = dirname.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!normalizedDir) return `${normalizedRaw}${mucacheMatch ? `?mucache=${mucacheMatch[1]}` : ''}`
  const combined = normalizePosixPath(`${normalizedDir}/${decodePathSegmentsOnce(normalizedRaw)}`)
  const prefixed = WINDOWS_ABS_RE.test(combined) || combined.startsWith('/') ? combined : `/${combined}`
  return `${toLocalMediaUrl(prefixed)}${mucacheSuffix}`
}

const extractHost = (src: string): string => {
  try {
    return new URL(src).host || src
  } catch {
    return src
  }
}

export function parseInlineImageSegments(text: string): InlineImageSegment[] {
  const segments: InlineImageSegment[] = []
  IMAGE_SYNTAX_RE.lastIndex = 0
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = IMAGE_SYNTAX_RE.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ kind: 'text', text: text.slice(cursor, match.index) })
    }
    const raw = match[0]
    const alt = match[1] ?? ''
    const src = (match[2] ?? match[3] ?? '').trim()
    const title = (match[4] ?? match[5] ?? '').trim()
    segments.push({ kind: 'image', raw, alt, src, title })
    cursor = match.index + raw.length
  }
  if (cursor < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursor) })
  }
  return segments
}

export function parseHtmlImgTag(rawHtml: string): ParsedHtmlImg | null {
  const trimmed = rawHtml.trim()
  const m = HTML_IMG_SINGLE_RE.exec(trimmed)
  if (!m) return null
  const attrText = m[1] ?? ''
  let src = ''
  let alt = ''
  let title = ''
  let width: string | undefined
  let height: string | undefined
  let align: ImageAlignment | undefined
  HTML_ATTR_RE.lastIndex = 0
  let am: RegExpExecArray | null
  while ((am = HTML_ATTR_RE.exec(attrText)) !== null) {
    const key = am[1].toLowerCase()
    const val = am[2] ?? am[3] ?? am[4] ?? ''
    if (key === 'src') src = val.trim()
    else if (key === 'alt') alt = val
    else if (key === 'title') title = val
    else if (key === 'width' && val.trim()) width = val.trim()
    else if (key === 'height' && val.trim()) height = val.trim()
    else if (key === 'data-align' || key === 'align') align = normalizeImageAlignment(val) ?? align
    else if (key === 'style' && !align) align = extractStyleTextAlign(val)
  }
  if (!src) return null
  return {
    src,
    alt,
    title,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(align !== undefined ? { align } : {})
  }
}

const readHostMarkdown = (host: EditorHostPort): string => {
  const snap = host.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

const hasImageSyntax = (text: string): boolean =>
  text.includes('![') || INLINE_IMG_TAG_RE.test(text)

const resetInlineImgRegex = (): void => {
  INLINE_IMG_TAG_RE.lastIndex = 0
}

export function attachInkivayaImageTools(
  options: InkivayaImageToolsOptions
): InkivayaImageToolsHandle {
  const {
    container,
    host,
    isReadOnly,
    getDirname,
    isRemoteImageBlocked,
    onRemoteImageBlocked,
    showImageCaption = () => true,
    fallbackImageCaptionToAlt = () => false,
    onPreviewImage,
    onDropImageFiles,
    onImageDecoded,
    getCachedDimension,
    probeRemoteDimension,
    recordRemoteDimension,
    getDocumentPath = () => null,
    getImageOutputDir = () => null,
    getPreferRelative = () => true,
    isUploaderConfigured = () => false,
    pickLocalImage,
    resolvePickedImagePath,
    uploadLocalImage,
    localizeRemoteImage,
    readLocalImageForBase64,
    extractBase64Image,
    confirmOfflineLocalize,
    confirmBase64Bloat,
    onOpenImageSettings,
    onNotify,
    onImageCommitted,
    onMissingImagesChange,
    onRelocateMissingImage,
    onOpenBatchFixMissingImages,
    onRemoveMissingImage,
    getMissingImageLabels
  } = options

  const activeMissingLocalImages = new Map<string, { rawSrc: string; fileName: string; alt?: string }>()
  const emitMissingImages = (): void => {
    const items = Array.from(activeMissingLocalImages.values())
    onMissingImagesChange?.(items)
    const count = items.length
    const batchButtons = container.querySelectorAll<HTMLButtonElement>('[data-missing-action="batch-fix"]')
    batchButtons.forEach((btn) => {
      btn.style.display = count >= 2 ? 'inline-flex' : 'none'
    })
  }

  const REMOTE_DIM_LRU_LIMIT = 2000
  const rendererRemoteDimLru = new Map<string, { width: number; height: number }>()
  const parseCssDimensionPx = (raw: string | undefined): number | null => {
    if (!raw) return null
    const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw)
    if (!match) return null
    const val = Number.parseFloat(match[1])
    return Number.isFinite(val) && val > 0 ? val : null
  }
  const getRendererCachedDim = (url: string): { width: number; height: number } | null => {
    const hit = rendererRemoteDimLru.get(url)
    if (!hit) return null
    rendererRemoteDimLru.delete(url)
    rendererRemoteDimLru.set(url, hit)
    return hit
  }
  const setRendererCachedDim = (url: string, width: number, height: number): void => {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
    rendererRemoteDimLru.delete(url)
    rendererRemoteDimLru.set(url, { width: Math.round(width), height: Math.round(height) })
    while (rendererRemoteDimLru.size > REMOTE_DIM_LRU_LIMIT) {
      const oldest = rendererRemoteDimLru.keys().next().value
      if (oldest === undefined) break
      rendererRemoteDimLru.delete(oldest)
    }
  }
  const preloadMediaApi = (() => {
    const w = globalThis as unknown as {
      __inkivaMediaDimension?: {
        probeDimension?: (req: { source: string; isRemote?: boolean }) => Promise<{ width: number; height: number } | null>
        recordDimension?: (req: { url: string; width: number; height: number }) => Promise<void>
      }
    }
    const api = w.__inkivaMediaDimension
    if (api && typeof api.probeDimension === 'function' && typeof api.recordDimension === 'function') {
      return api as {
        probeDimension: (req: { source: string; isRemote?: boolean }) => Promise<{ width: number; height: number } | null>
        recordDimension: (req: { url: string; width: number; height: number }) => Promise<void>
      }
    }
    return null
  })()
  const resolveCachedDim = (url: string): { width: number; height: number } | null =>
    getCachedDimension?.(url) ?? getRendererCachedDim(url)
  const inFlightRemoteProbes = new Map<string, Promise<{ width: number; height: number } | null>>()
  const runProbeDim = (url: string): Promise<{ width: number; height: number } | null> => {
    const existing = inFlightRemoteProbes.get(url)
    if (existing) return existing
    const pending = (
      probeRemoteDimension
        ? probeRemoteDimension(url)
        : preloadMediaApi
          ? preloadMediaApi.probeDimension({ source: url, isRemote: true })
          : Promise.resolve(null)
    ).finally(() => {
      inFlightRemoteProbes.delete(url)
    })
    inFlightRemoteProbes.set(url, pending)
    return pending
  }
  const runRecordDim = (url: string, width: number, height: number): void => {
    setRendererCachedDim(url, width, height)
    if (recordRemoteDimension) {
      recordRemoteDimension(url, width, height)
      return
    }
    if (preloadMediaApi) {
      void preloadMediaApi.recordDimension({ url, width, height }).catch(() => {})
    }
  }
  const applyDimensionPlaceholder = (
    wrapper: HTMLElement,
    width: number,
    height: number,
    source: 'explicit' | 'cache' | 'probe'
  ): void => {
    // Use aspect-ratio + width (clamped by max-width: 100%) without raw minHeight,
    // otherwise wide images leave permanent blank vertical space in narrower editors.
    wrapper.style.aspectRatio = `${Math.round(width)} / ${Math.round(height)}`
    wrapper.style.width = `${Math.round(width)}px`
    wrapper.style.minHeight = ''
    wrapper.setAttribute('data-dimension-source', source)
  }
  const clearDimensionPlaceholder = (wrapper: HTMLElement): void => {
    wrapper.style.aspectRatio = ''
    wrapper.style.minHeight = ''
    if (wrapper.getAttribute('data-dimension-source') !== 'explicit') {
      wrapper.style.width = ''
    }
  }

  const stripMucacheQuery = (url: string): string => {
    const qIdx = url.indexOf('?')
    if (qIdx === -1) return url
    const hashIdx = url.indexOf('#', qIdx)
    const query = hashIdx === -1 ? url.slice(qIdx + 1) : url.slice(qIdx + 1, hashIdx)
    const hash = hashIdx === -1 ? '' : url.slice(hashIdx)
    const kept = query
      .split('&')
      .filter((part) => part.length > 0 && !part.startsWith('mucache='))
    return `${url.slice(0, qIdx)}${kept.length > 0 ? `?${kept.join('&')}` : ''}${hash}`
  }

  const doc = container.ownerDocument ?? document
  ensureImageToolStyles(doc)

  interface ActiveImageMeta {
    readonly wrapper: HTMLElement
    readonly rawMatch: string
    readonly rawSrc: string
    readonly resolvedUrl: string
    readonly alt: string
    readonly title: string
    readonly width?: string
    readonly height?: string
    readonly align: ImageAlignment
    readonly explicitAlign?: ImageAlignment
    readonly standalone: boolean
    readonly blockEl: HTMLElement
  }

  let disposed = false
  let isDecorating = false
  let cacheBustVersion = 0
  let selectedImageEl: HTMLElement | null = null
  let selectedImageUrl: string | null = null
  let selectedImageAlt: string | null = null
  let floatWrapper: HTMLDivElement | null = null
  let imageEditPreviousFocus: HTMLElement | null = null
  let imageFieldSeq = 0
  let toolbarEl: HTMLDivElement | null = null
  let toolbarOwnerEl: HTMLElement | null = null
  let toolbarIsHover = false
  let toolbarDropdownOpen = false
  let toolbarOpenScrollTop = 0
  let isResizing = false
  let resolvePickInFlight = 0
  let hoverShowTimer: ReturnType<typeof setTimeout> | null = null
  let hoverHideTimer: ReturnType<typeof setTimeout> | null = null
  let toastEl: HTMLDivElement | null = null
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  let resizeHandleCtrl: ResizeHandlesHandle | null = null
  let activeEditContext: {
    isNew: boolean
    insertCursorOffset: number | null
    rawMatch: string | null
    blockEl: HTMLElement | null
    originalSrc: string
    originalAlt: string
    originalTitle: string
    originalWidth?: string
    originalHeight?: string
    originalAlign?: ImageAlignment
  } | null = null

  const EXTERNAL_IMAGE_MODAL_SELECTOR =
    '[data-testid="image-storage-guide-modal"], .ink-modal-backdrop, .img-guide-undo-toast'

  const isExternalImageModalTarget = (target: EventTarget | null): boolean => {
    if (!target || typeof (target as HTMLElement).closest !== 'function') return false
    return Boolean((target as HTMLElement).closest(EXTERNAL_IMAGE_MODAL_SELECTOR))
  }

  const isExternalImageModalOpen = (): boolean =>
    Boolean(doc.querySelector?.('[data-testid="image-storage-guide-modal"], .ink-modal-backdrop'))

  const getCurrentCursorUtf16Offset = (): number | null => {
    const cursor = (host as {
      getCursorOffset?: () => { anchor: { line: number; ch: number }; focus: { line: number; ch: number } } | null
    }).getCursorOffset?.()
    if (!cursor) return null
    const markdown = readHostMarkdown(host)
    return lineChToUtf16Offset(markdown, cursor.focus.line, cursor.focus.ch)
  }

  const rawByBlock = new WeakMap<HTMLElement, string>()
  const decoratedBlocks = new Set<HTMLElement>()
  const htmlRawByFigure = new WeakMap<HTMLElement, string>()
  const decoratedFigures = new Set<HTMLElement>()
  const metaByWrapper = new WeakMap<HTMLElement, ActiveImageMeta>()

  const notifyUser = (type: 'success' | 'warning' | 'error' | 'info', message: string): void => {
    if (onNotify) {
      onNotify({ type, message })
      return
    }
    if (!doc.body) return
    if (!toastEl) {
      toastEl = doc.createElement('div')
      toastEl.className = 'mu-image-toast'
      toastEl.setAttribute('role', 'status')
      toastEl.setAttribute('aria-live', 'polite')
      toastEl.setAttribute('data-inkiva-ui-chrome', 'true')
      toastEl.setAttribute('data-inkiva-print-hide', 'true')
      doc.body.appendChild(toastEl)
    }
    toastEl.textContent = message
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toastEl?.remove()
      toastEl = null
      toastTimer = null
    }, 2400)
  }

  const clearHoverTimers = (): void => {
    if (hoverShowTimer) {
      clearTimeout(hoverShowTimer)
      hoverShowTimer = null
    }
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer)
      hoverHideTimer = null
    }
  }

  const removeToolbar = (): void => {
    if (toolbarEl) {
      toolbarEl.remove()
      toolbarEl = null
    }
    toolbarOwnerEl = null
    toolbarIsHover = false
    toolbarDropdownOpen = false
  }

  const removeResizeHandles = (): void => {
    resizeHandleCtrl?.dispose()
    resizeHandleCtrl = null
  }

  const clearSelection = (): void => {
    clearHoverTimers()
    removeToolbar()
    removeResizeHandles()
    if (selectedImageEl) {
      selectedImageEl.classList.remove('mu-image-selected')
    }
    selectedImageEl = null
    selectedImageUrl = null
    selectedImageAlt = null
  }

  const getDialogFocusableElements = (root: HTMLElement): HTMLElement[] => {
    const selector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
      if (el.hasAttribute('disabled')) return false
      if (el.style.display === 'none' || el.style.visibility === 'hidden') return false
      if (typeof el.closest === 'function' && el.closest('[hidden], [style*="display: none"], [style*="display:none"]')) {
        return false
      }
      return true
    })
  }

  const trapDialogTabKey = (root: HTMLElement, event: KeyboardEvent): void => {
    const focusables = getDialogFocusableElements(root)
    if (focusables.length === 0) {
      event.preventDefault()
      return
    }
    const active = doc.activeElement as HTMLElement | null
    const idx = active ? focusables.indexOf(active) : -1
    if (event.shiftKey) {
      if (idx <= 0) {
        event.preventDefault()
        focusables[focusables.length - 1].focus()
      }
    } else if (idx === -1 || idx >= focusables.length - 1) {
      event.preventDefault()
      focusables[0].focus()
    }
  }

  const closeImageEditTool = (restoreFocus = false, skipCommittedNotify = false): void => {
    const prevFocus = imageEditPreviousFocus
    const prevCtx = activeEditContext
    imageEditPreviousFocus = null
    if (floatWrapper) {
      floatWrapper.style.opacity = '0'
      floatWrapper.remove()
      floatWrapper = null
    }
    activeEditContext = null
    if (!skipCommittedNotify && prevCtx) {
      onImageCommitted?.({
        src: '',
        alt: prevCtx.originalAlt,
        isNew: prevCtx.isNew,
        committed: false
      })
    }
    if (
      restoreFocus &&
      prevFocus &&
      prevFocus.isConnected &&
      !(typeof prevFocus.closest === 'function' && prevFocus.closest('.mu-float-wrapper'))
    ) {
      prevFocus.focus?.()
    }
  }

  const replaceImageRaw = (rawMatch: string, replacement: string): boolean => {
    if (isReadOnly()) return false
    const markdown = readHostMarkdown(host)
    const updated = replaceRawOccurrence(markdown, rawMatch, replacement)
    if (updated === markdown) return false
    host.replaceContent(updated)
    return true
  }

  const commitImageMeta = (meta: ActiveImageMeta, patch: {
    src?: string
    alt?: string
    title?: string
    width?: string | undefined
    height?: string | undefined
    align?: ImageAlignment
  }): void => {
    if (isReadOnly()) return
    const nextSrc = patch.src !== undefined ? patch.src : meta.rawSrc
    const nextAlt = patch.alt !== undefined ? patch.alt : meta.alt
    const nextTitle = patch.title !== undefined ? patch.title : meta.title
    const hasWidthKey = Object.prototype.hasOwnProperty.call(patch, 'width')
    const hasHeightKey = Object.prototype.hasOwnProperty.call(patch, 'height')
    const nextWidth = hasWidthKey ? patch.width : meta.width
    const nextHeight = hasHeightKey ? patch.height : meta.height
    const hasAlignKey = Object.prototype.hasOwnProperty.call(patch, 'align')
    const nextAlign = hasAlignKey && patch.align ? patch.align : meta.align
    const nextExplicitAlign = hasAlignKey ? patch.align : meta.explicitAlign
    const replacement = serializeImageMarkup({
      src: nextSrc,
      alt: nextAlt,
      title: nextTitle,
      width: nextWidth,
      height: nextHeight,
      align: nextExplicitAlign
    })
    const changed = replaceImageRaw(meta.rawMatch, replacement)
    if (!changed) return

    const updatedMeta: ActiveImageMeta = {
      ...meta,
      rawMatch: replacement,
      rawSrc: nextSrc,
      alt: nextAlt,
      title: nextTitle,
      width: nextWidth,
      height: nextHeight,
      align: nextAlign,
      explicitAlign: nextExplicitAlign
    }
    metaByWrapper.set(meta.wrapper, updatedMeta)
    meta.wrapper.setAttribute('data-raw-src', nextSrc)
    meta.wrapper.classList.remove(
      'mu-image-align-inline',
      'mu-image-align-left',
      'mu-image-align-center',
      'mu-image-align-right'
    )
    meta.wrapper.classList.add(`mu-image-align-${nextAlign}`)
    if (nextAlign === 'inline') {
      meta.wrapper.classList.remove('mu-standalone-image')
    } else if (meta.standalone) {
      meta.wrapper.classList.add('mu-standalone-image')
    }
    const imgEl = meta.wrapper.querySelector('img') as HTMLImageElement | null
    if (nextWidth) {
      meta.wrapper.style.width = `${nextWidth}px`
      if (imgEl) {
        imgEl.style.width = `${nextWidth}px`
        imgEl.style.height = 'auto'
      }
    } else {
      meta.wrapper.style.width = ''
      meta.wrapper.style.aspectRatio = ''
      if (imgEl) {
        imgEl.style.width = ''
        imgEl.style.height = ''
      }
    }
    if (toolbarOwnerEl === meta.wrapper) {
      showToolbarForWrapper(meta.wrapper, toolbarIsHover)
    }
  }

  const handleImageProcessOp = async(meta: ActiveImageMeta, op: ImageProcessOp): Promise<void> => {
    if (disposed || isReadOnly()) return
    const documentPath = getDocumentPath()
    const outputDir = getImageOutputDir()
    const preferRelative = getPreferRelative()
    const winLocalize = (globalThis as unknown as {
      imageLocalize?: {
        localizeRemote?: (req: LocalizeRemoteImageRequest) => Promise<LocalizeRemoteImageResult>
        readLocalForBase64?: (req: ReadLocalImageForBase64Request) => Promise<ReadLocalImageForBase64Result>
        extractBase64?: (req: ExtractBase64ImageRequest) => Promise<ExtractBase64ImageResult>
      }
    }).imageLocalize

    const isZh = (typeof document !== 'undefined' ? document.documentElement?.lang : 'en')
      ?.trim()
      .toLowerCase()
      .startsWith('zh') ?? false

    try {
      if (op === 'localize') {
        const fn = localizeRemoteImage ?? winLocalize?.localizeRemote
        if (!fn) {
          notifyUser('error', isZh ? '当前环境不支持远端图片本地化' : 'Remote image localization is unavailable')
          return
        }
        let res = await fn({
          url: meta.rawSrc,
          documentPath,
          outputDir,
          preferRelative,
          baseNameHint: meta.alt || undefined
        })
        if (!res.ok && res.code === 'OFFLINE_GUARD_REQUIRED' && confirmOfflineLocalize) {
          const allowed = await confirmOfflineLocalize(res.host || extractHost(meta.rawSrc))
          if (!allowed) return
          res = await fn({
            url: meta.rawSrc,
            documentPath,
            outputDir,
            preferRelative,
            baseNameHint: meta.alt || undefined,
            userConfirmedOfflineBypass: true
          })
        }
        if (!res.ok) {
          notifyUser('error', isZh ? `下载图片失败：${res.message}` : `Failed to download image: ${res.message}`)
          return
        }
        commitImageMeta(meta, { src: res.markdownSrc })
        notifyUser('success', isZh ? `已转存本地路径：${res.markdownSrc}` : `Saved locally: ${res.markdownSrc}`)
        return
      }

      if (op === 'toBase64') {
        const fn = readLocalImageForBase64 ?? winLocalize?.readLocalForBase64
        if (!fn) {
          notifyUser('error', isZh ? '当前环境不支持转为 Base64 内嵌' : 'Base64 inline conversion is unavailable')
          return
        }
        let res = await fn({ src: meta.rawSrc, documentPath })
        if (!res.ok && res.code === 'NEEDS_CONFIRMATION' && confirmBase64Bloat) {
          const sizeLabel = formatBytesCompact(res.byteLength ?? 0)
          const estLabel = formatBytesCompact(res.estimatedBase64Bytes ?? 0)
          const allowed = await confirmBase64Bloat(sizeLabel, estLabel)
          if (!allowed) return
          res = await fn({ src: meta.rawSrc, documentPath, allowLarge: true })
        }
        if (!res.ok) {
          notifyUser('error', `转换 Base64 失败：${res.message}`)
          return
        }
        commitImageMeta(meta, { src: res.dataUrl })
        notifyUser('success', '已将本地图片转为内嵌 Base64')
        return
      }

      if (op === 'extractLocal') {
        const fn = extractBase64Image ?? winLocalize?.extractBase64
        if (!fn) {
          notifyUser('error', '当前环境不支持提取 Base64 图片')
          return
        }
        const res = await fn({
          dataUrl: meta.rawSrc,
          documentPath,
          outputDir,
          preferRelative,
          baseNameHint: meta.alt || undefined
        })
        if (!res.ok) {
          notifyUser('error', `提取本地文件失败：${res.message}`)
          return
        }
        commitImageMeta(meta, { src: res.markdownSrc })
        notifyUser('success', `已将 Base64 还原为本地文件：${res.markdownSrc}`)
      }
    } catch (err) {
      notifyUser('error', err instanceof Error ? err.message : String(err))
    }
  }

  const showToolbarForWrapper = (wrapper: HTMLElement, isHover: boolean): void => {
    if (disposed || isReadOnly() || isResizing || floatWrapper) return
    const meta = metaByWrapper.get(wrapper)
    if (!meta) return
    removeToolbar()

    const bar = buildImageToolbarElement(
      doc,
      {
        rawSrc: meta.rawSrc,
        align: meta.align,
        hasCustomWidth: Boolean(meta.width),
        sourceKind: classifyImageSource(meta.rawSrc)
      },
      {
        onEdit: () => {
          removeToolbar()
          openImageEditTool({
            src: meta.rawSrc,
            alt: meta.alt,
            title: meta.title,
            rawMatch: meta.rawMatch,
            blockEl: meta.blockEl,
            anchorEl: meta.wrapper,
            focusField: 'src'
          })
        },
        onAlign: (align) => {
          commitImageMeta(meta, { align })
        },
        onResetWidth: () => {
          commitImageMeta(meta, { width: undefined, height: undefined })
        },
        onProcess: (op) => {
          void handleImageProcessOp(meta, op)
        },
        onDelete: () => {
          if (isReadOnly()) return
          replaceImageRaw(meta.rawMatch, '')
          clearSelection()
        },
        onDropdownToggle: (open) => {
          toolbarDropdownOpen = open
        }
      }
    )

    bar.addEventListener('mouseenter', () => {
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer)
        hoverHideTimer = null
      }
    })
    bar.addEventListener('mouseleave', () => {
      if (toolbarIsHover && !toolbarDropdownOpen && selectedImageEl !== wrapper) {
        hoverHideTimer = setTimeout(() => {
          if (toolbarIsHover && !toolbarDropdownOpen) removeToolbar()
        }, 120)
      }
    })

    doc.body.appendChild(bar)
    const anchorTarget = (wrapper.querySelector('img') as HTMLElement | null) ?? wrapper
    positionImageToolbarElement(doc, bar, anchorTarget)
    toolbarEl = bar
    toolbarOwnerEl = wrapper
    toolbarIsHover = isHover
    toolbarOpenScrollTop = container.scrollTop || 0
  }

  const selectImageWrapper = (wrapper: HTMLElement, resolved: string, alt: string): void => {
    if (isReadOnly()) {
      onPreviewImage?.(resolved, alt)
      return
    }
    clearSelection()
    selectedImageEl = wrapper
    selectedImageUrl = resolved
    selectedImageAlt = alt
    wrapper.classList.add('mu-image-selected')

    const meta = metaByWrapper.get(wrapper)
    if (meta) {
      resizeHandleCtrl = mountImageResizeHandles({
        doc,
        wrapper,
        getContainerWidth: () => container.clientWidth || wrapper.parentElement?.clientWidth || 800,
        onDragStart: () => {
          isResizing = true
          removeToolbar()
        },
        onDragEnd: (committedWidthPx) => {
          isResizing = false
          const latestMeta = metaByWrapper.get(wrapper) ?? meta
          if (committedWidthPx !== null && !isReadOnly()) {
            commitImageMeta(latestMeta, {
              width: String(committedWidthPx),
              height: undefined
            })
          }
          if (!disposed && !isReadOnly() && selectedImageEl === wrapper) {
            showToolbarForWrapper(wrapper, false)
          }
        },
        onResetWidth: () => {
          const latestMeta = metaByWrapper.get(wrapper) ?? meta
          commitImageMeta(latestMeta, { width: undefined, height: undefined })
        }
      })
      showToolbarForWrapper(wrapper, false)
    }
  }

  const commitImageEdit = (nextSrc: string, nextAlt: string, nextTitle: string): void => {
    if (isReadOnly()) {
      closeImageEditTool()
      return
    }
    const ctx = activeEditContext
    if (!ctx) {
      closeImageEditTool()
      return
    }
    const trimmedSrc = nextSrc.trim()
    if (ctx.isNew && !trimmedSrc) {
      closeImageEditTool(false, true)
      onImageCommitted?.({
        src: '',
        alt: nextAlt,
        isNew: true,
        committed: false
      })
      return
    }
    const needsHtmlMarkup =
      Boolean(ctx.originalWidth?.trim()) ||
      Boolean(ctx.originalHeight?.trim()) ||
      ctx.originalAlign === 'left' ||
      ctx.originalAlign === 'right'
    const replacement = serializeImageMarkup({
      src: needsHtmlMarkup ? trimmedSrc : formatMarkdownImageDestination(trimmedSrc),
      alt: nextAlt,
      title: nextTitle,
      width: ctx.originalWidth,
      height: ctx.originalHeight,
      align: ctx.originalAlign
    })
    const markdown = readHostMarkdown(host)
    let didWrite = false
    if (ctx.isNew) {
      let nextMarkdown: string
      if (ctx.insertCursorOffset !== null) {
        nextMarkdown = replaceMarkdownRange(
          markdown,
          ctx.insertCursorOffset,
          ctx.insertCursorOffset,
          replacement
        ).markdown
      } else {
        const trimmed = markdown.replace(/\r?\n$/, '')
        nextMarkdown = trimmed ? `${trimmed}\n${replacement}\n` : `${replacement}\n`
      }
      if (nextMarkdown !== markdown) {
        host.replaceContent(nextMarkdown)
        didWrite = readHostMarkdown(host).includes(replacement)
      }
    } else if (ctx.rawMatch && markdown.includes(ctx.rawMatch)) {
      const updated = replaceRawOccurrence(markdown, ctx.rawMatch, replacement)
      if (updated !== markdown) {
        host.replaceContent(updated)
        didWrite = readHostMarkdown(host) !== markdown
      }
    } else if (markdown.includes('![]()')) {
      host.replaceContent(markdown.replace('![]()', () => replacement))
      didWrite = readHostMarkdown(host).includes(replacement)
    }
    closeImageEditTool(false, true)
    if (didWrite) {
      if (ctx.blockEl) {
        rawByBlock.delete(ctx.blockEl)
        htmlRawByFigure.delete(ctx.blockEl)
      }
      scanAndDecorate(false)
      onImageCommitted?.({
        src: trimmedSrc,
        alt: nextAlt,
        isNew: ctx.isNew,
        committed: true
      })
    } else {
      onImageCommitted?.({
        src: trimmedSrc,
        alt: nextAlt,
        isNew: ctx.isNew,
        committed: false
      })
    }
  }

  const positionFloat = (wrapper: HTMLDivElement, anchor: HTMLElement | null): void => {
    const vw = doc.defaultView?.innerWidth || 1280
    const vh = doc.defaultView?.innerHeight || 720
    const anchorRect = anchor?.getBoundingClientRect?.() ?? container.getBoundingClientRect?.()
    const wrapperRect = wrapper.getBoundingClientRect?.()
    const popupSize = {
      width: wrapperRect?.width || wrapper.offsetWidth || 360,
      height: wrapperRect?.height || wrapper.offsetHeight || 260
    }
    if (anchorRect) {
      const pos = computeImageEditPopupPosition(anchorRect, popupSize, { width: vw, height: vh })
      wrapper.style.top = `${pos.top}px`
      wrapper.style.left = `${pos.left}px`
      wrapper.setAttribute('data-placement', pos.placement)
    } else {
      const top = Math.min(Math.max(12, 80), Math.max(12, vh - popupSize.height - 12))
      const left = Math.min(Math.max(12, 80), Math.max(12, vw - popupSize.width - 12))
      wrapper.style.top = `${Math.round(top)}px`
      wrapper.style.left = `${Math.round(left)}px`
    }
  }

  const openImageEditTool = (openOpts: OpenImageEditToolOptions = {}): boolean => {
    if (disposed || isReadOnly()) return false
    const activeBeforeOpen = doc.activeElement as HTMLElement | null
    const savedFocus =
      activeBeforeOpen &&
      !(typeof activeBeforeOpen.closest === 'function' && activeBeforeOpen.closest('.mu-float-wrapper'))
        ? activeBeforeOpen
        : null
    closeImageEditTool()
    imageEditPreviousFocus = savedFocus
    removeToolbar()

    let initialSrc = openOpts.src ?? ''
    let initialAlt = openOpts.alt ?? ''
    let initialTitle = openOpts.title ?? ''
    let rawMatch = openOpts.rawMatch ?? null
    const isNew = Boolean(openOpts.isNew)
    const insertCursorOffset = isNew ? getCurrentCursorUtf16Offset() : null

    if (isNew) {
      initialSrc = ''
      initialAlt = ''
      initialTitle = ''
      rawMatch = null
    }

    const parsedExisting = rawMatch ? parseHtmlImgTag(rawMatch) : null

    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper'
    wrapper.setAttribute('role', 'dialog')
    wrapper.setAttribute('aria-modal', 'true')
    wrapper.setAttribute('aria-label', '编辑图片')
    wrapper.setAttribute('data-inkiva-ui-chrome', 'true')
    wrapper.setAttribute('data-inkiva-print-hide', 'true')
    wrapper.style.position = 'fixed'
    wrapper.style.zIndex = 'var(--z-floating, 10000)'
    wrapper.style.opacity = '1'
    wrapper.style.pointerEvents = 'auto'
    wrapper.style.background = 'var(--surface-elevated)'
    wrapper.style.border = '1px solid var(--border-default)'
    wrapper.style.borderRadius = 'var(--radius-lg, 8px)'
    wrapper.style.padding = '12px 14px'
    wrapper.style.boxShadow = 'var(--elevation-floating)'
    wrapper.style.minWidth = '360px'
    wrapper.style.maxHeight = 'calc(100vh - 24px)'
    wrapper.style.overflowY = 'auto'

    const selector = doc.createElement('div')
    selector.className = 'mu-image-selector'
    selector.setAttribute('data-inkiva-ui-chrome', 'true')
    selector.setAttribute('data-inkiva-print-hide', 'true')

    const fields = doc.createElement('div')
    fields.className = 'input-container'
    fields.style.display = 'flex'
    fields.style.flexDirection = 'column'
    fields.style.gap = '6px'

    const makeInput = (className: string, id: string, ariaLabel: string, placeholder: string, value: string): HTMLInputElement => {
      const input = doc.createElement('input')
      input.type = 'text'
      input.id = id
      input.className = className
      input.setAttribute('aria-label', ariaLabel)
      input.placeholder = placeholder
      input.value = value
      input.style.height = '30px'
      input.style.padding = '0 8px'
      input.style.borderRadius = 'var(--radius-sm, 4px)'
      input.style.border = '1px solid var(--border-default)'
      input.style.background = 'var(--surface-editor)'
      input.style.color = 'var(--text-primary)'
      return input
    }

    imageFieldSeq += 1
    const srcInputId = `mu-image-field-src-${imageFieldSeq}`
    const altInputId = `mu-image-field-alt-${imageFieldSeq}`
    const titleInputId = `mu-image-field-title-${imageFieldSeq}`

    const srcLabel = doc.createElement('label')
    srcLabel.className = 'mu-image-field-label'
    srcLabel.htmlFor = srcInputId
    srcLabel.textContent = '图片路径 / URL (src)'

    const srcRow = doc.createElement('div')
    srcRow.className = 'mu-image-src-row'

    const srcInput = makeInput('src', srcInputId, '图片路径 / URL (src)', 'Image URL or path', initialSrc)
    const altLabel = doc.createElement('label')
    altLabel.className = 'mu-image-field-label'
    altLabel.htmlFor = altInputId
    altLabel.textContent = '替代文本 (Alt)'
    const altInput = makeInput('alt', altInputId, '替代文本 (Alt)', 'Alt text', initialAlt)
    const titleLabel = doc.createElement('label')
    titleLabel.className = 'mu-image-field-label'
    titleLabel.htmlFor = titleInputId
    titleLabel.textContent = '标题 / 说明 (Title)'
    const titleInput = makeInput('title', titleInputId, '标题 / 说明 (Title)', 'Title / caption', initialTitle)

    // Preview box
    const previewBox = doc.createElement('div')
    previewBox.className = 'mu-image-preview-box'
    previewBox.style.display = 'none'
    const previewImg = doc.createElement('img')
    previewImg.alt = initialAlt || 'Image preview'
    previewBox.appendChild(previewImg)

    const refreshPreview = (): void => {
      const resolved = resolveInkivayaImageSrc(srcInput.value, getDirname())
      if (resolved) {
        previewImg.setAttribute('src', resolved)
        previewImg.alt = altInput.value || 'Image preview'
        previewBox.style.display = 'flex'
      } else {
        previewImg.removeAttribute('src')
        previewBox.style.display = 'none'
      }
      if (!disposed && floatWrapper === wrapper && wrapper.isConnected) {
        positionFloat(wrapper, openOpts.anchorEl ?? null)
      }
    }
    previewImg.addEventListener('load', () => {
      if (!disposed && floatWrapper === wrapper && wrapper.isConnected) {
        positionFloat(wrapper, openOpts.anchorEl ?? null)
      }
    })
    refreshPreview()
    srcInput.addEventListener('input', refreshPreview)
    altInput.addEventListener('input', () => {
      previewImg.alt = altInput.value || 'Image preview'
    })

    const errorEl = doc.createElement('div')
    errorEl.className = 'mu-image-edit-error'
    errorEl.style.display = 'none'
    const showError = (msg: string | null): void => {
      if (!msg) {
        errorEl.textContent = ''
        errorEl.style.display = 'none'
        return
      }
      errorEl.textContent = msg
      errorEl.style.display = 'block'
    }

    // imagePicker button (mt::ask-for-image-path)
    const pickBtn = doc.createElement('button')
    pickBtn.type = 'button'
    pickBtn.className = 'mu-image-edit-btn'
    pickBtn.setAttribute('data-action', 'pick-local')
    pickBtn.setAttribute('aria-label', '浏览本地图片')
    pickBtn.setAttribute('title', '浏览本地图片')
    pickBtn.appendChild(createPickerIcon(doc))
    const pickText = doc.createElement('span')
    pickText.textContent = '浏览本地'
    pickBtn.appendChild(pickText)

    pickBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      showError(null)
      const pickerFn =
        pickLocalImage ??
        (() => {
          const w = globalThis as unknown as {
            electron?: { commands?: { askForImagePath?: () => Promise<string> } }
          }
          const fn = w.electron?.commands?.askForImagePath
          return typeof fn === 'function' ? fn() : Promise.resolve('')
        })
      void Promise.resolve(pickerFn())
        .then(async(picked) => {
          if (!picked || disposed || !floatWrapper) return
          let finalPath = picked
          if (resolvePickedImagePath) {
            resolvePickInFlight += 1
            try {
              finalPath = await resolvePickedImagePath(picked)
            } finally {
              resolvePickInFlight = Math.max(0, resolvePickInFlight - 1)
            }
          }
          if (!finalPath || disposed || !floatWrapper) return
          srcInput.value = finalPath
          refreshPreview()
          srcInput.focus()
        })
        .catch((err) => {
          showError(err instanceof Error ? err.message : String(err))
        })
    })

    // Upload to image bed button
    const uploaderReady = isUploaderConfigured()
    const uploadBtn = doc.createElement('button')
    uploadBtn.type = 'button'
    uploadBtn.className = 'mu-image-edit-btn'
    uploadBtn.setAttribute('data-action', 'upload-image')
    uploadBtn.setAttribute('aria-label', '上传至图床')
    const renderUploadIdle = (): void => {
      uploadBtn.replaceChildren(createUploadIcon(doc))
      const label = doc.createElement('span')
      label.textContent = '上传图床'
      uploadBtn.appendChild(label)
      uploadBtn.disabled = !uploaderReady
      uploadBtn.setAttribute(
        'title',
        uploaderReady
          ? '上传当前本地图片至图床'
          : '前往偏好设置 → 图片配置图床'
      )
    }
    renderUploadIdle()

    uploadBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      if (!uploaderReady || uploadBtn.disabled) return
      const currentSrc = srcInput.value.trim()
      if (!currentSrc) {
        showError('请先填写或选择本地图片路径')
        return
      }
      if (!uploadLocalImage) {
        showError('当前环境未接入图床上传能力')
        return
      }
      showError(null)
      uploadBtn.disabled = true
      uploadBtn.replaceChildren(createSpinnerIcon(doc))
      const busyLabel = doc.createElement('span')
      busyLabel.textContent = '上传中…'
      uploadBtn.appendChild(busyLabel)

      void Promise.resolve(uploadLocalImage(currentSrc))
        .then((remoteUrl) => {
          if (disposed || !floatWrapper) return
          if (!remoteUrl) {
            showError('上传失败：未返回有效的图片 URL')
            return
          }
          srcInput.value = remoteUrl
          refreshPreview()
        })
        .catch((err) => {
          if (disposed || !floatWrapper) return
          showError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!disposed && floatWrapper) renderUploadIdle()
        })
    })

    srcRow.append(srcInput, pickBtn, uploadBtn)

    const onInputKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        commitImageEdit(srcInput.value, altInput.value, titleInput.value)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeImageEditTool(true)
      }
    }
    srcInput.addEventListener('keydown', onInputKeyDown)
    altInput.addEventListener('keydown', onInputKeyDown)
    titleInput.addEventListener('keydown', onInputKeyDown)

    const actions = doc.createElement('div')
    actions.className = 'image-edit-actions'
    actions.style.display = 'flex'
    actions.style.justifyContent = 'flex-end'
    actions.style.gap = '6px'
    actions.style.marginTop = '8px'

    const cancelBtn = doc.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'role-button'
    cancelBtn.textContent = 'Cancel'
    cancelBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      closeImageEditTool(true)
    })

    const confirmBtn = doc.createElement('button')
    confirmBtn.type = 'button'
    confirmBtn.className = 'role-button primary'
    confirmBtn.textContent = 'OK'
    confirmBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      commitImageEdit(srcInput.value, altInput.value, titleInput.value)
    })

    actions.append(cancelBtn, confirmBtn)
    fields.append(srcLabel, srcRow)
    if (!uploaderReady) {
      const hint = doc.createElement('div')
      hint.className = 'mu-image-uploader-hint'
      hint.setAttribute('role', 'button')
      hint.setAttribute('tabindex', '0')
      hint.textContent = '未配置图床：前往偏好设置 → 图片配置图床'
      const openPrefs = (ev: Event): void => {
        ev.stopPropagation()
        onOpenImageSettings?.()
      }
      hint.addEventListener('click', openPrefs)
      hint.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') openPrefs(ev)
      })
      fields.appendChild(hint)
    }
    fields.append(errorEl, previewBox, altLabel, altInput, titleLabel, titleInput)
    selector.append(fields, actions)
    wrapper.appendChild(selector)
    wrapper.addEventListener('click', (ev) => {
      ev.stopPropagation()
    })

    activeEditContext = {
      isNew,
      insertCursorOffset,
      rawMatch,
      blockEl: openOpts.blockEl ?? null,
      originalSrc: initialSrc,
      originalAlt: initialAlt,
      originalTitle: initialTitle,
      originalWidth: parsedExisting?.width,
      originalHeight: parsedExisting?.height,
      originalAlign: parsedExisting?.align
    }
    floatWrapper = wrapper
    doc.body.appendChild(wrapper)
    positionFloat(wrapper, openOpts.anchorEl ?? null)

    const targetInput =
      openOpts.focusField === 'title'
        ? titleInput
        : openOpts.focusField === 'alt'
          ? altInput
          : srcInput
    targetInput.focus()
    return true
  }

  const createPlaceholderNode = (src: string, alt: string): HTMLSpanElement => {
    const hostLabel = extractHost(src)
    const el = doc.createElement('span')
    el.className = 'mu-remote-image-placeholder'
    el.setAttribute('data-testid', 'remote-image-placeholder')
    el.setAttribute('data-remote-src', src)
    el.setAttribute('contenteditable', 'false')
    el.setAttribute('role', 'img')
    el.setAttribute('aria-label', alt || `Blocked remote image from ${hostLabel}`)
    el.textContent = `Remote image blocked (${hostLabel})`
    onRemoteImageBlocked?.({
      src,
      ...(alt ? { alt } : {}),
      host: hostLabel
    })
    return el
  }

  const createImageNode = (
    rawSrc: string,
    alt: string,
    title: string,
    rawMatch: string,
    blockEl: HTMLElement,
    standalone: boolean,
    declaredWidth?: string,
    declaredHeight?: string,
    precomputedBlockTop?: number,
    declaredAlign?: ImageAlignment
  ): HTMLElement => {
    const resolved = appendLocalImageCacheBust(
      resolveInkivayaImageSrc(rawSrc, getDirname()),
      cacheBustVersion
    )
    if (resolved && HTTP_SCHEME_RE.test(resolved) && isRemoteImageBlocked(resolved)) {
      return createPlaceholderNode(resolved, alt)
    }

    const effectiveAlign: ImageAlignment =
      declaredAlign ?? (standalone ? 'center' : 'inline')

    const wrapper = doc.createElement('span')
    const classes = ['mu-inline-image', `mu-image-align-${effectiveAlign}`]
    if (standalone && effectiveAlign !== 'inline') {
      classes.push('mu-standalone-image')
    }
    wrapper.className = classes.join(' ')
    wrapper.setAttribute('data-inkivaya-image', 'true')
    wrapper.setAttribute('data-raw-src', rawSrc)
    wrapper.setAttribute('contenteditable', 'false')

    metaByWrapper.set(wrapper, {
      wrapper,
      rawMatch,
      rawSrc,
      resolvedUrl: resolved ?? '',
      alt,
      title,
      ...(declaredWidth !== undefined ? { width: declaredWidth } : {}),
      ...(declaredHeight !== undefined ? { height: declaredHeight } : {}),
      align: effectiveAlign,
      ...(declaredAlign !== undefined ? { explicitAlign: declaredAlign } : {}),
      standalone,
      blockEl
    })

    wrapper.addEventListener('mouseenter', () => {
      if (disposed || isReadOnly() || isResizing || floatWrapper) return
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer)
        hoverHideTimer = null
      }
      if (selectedImageEl === wrapper || toolbarOwnerEl === wrapper) return
      if (hoverShowTimer) clearTimeout(hoverShowTimer)
      hoverShowTimer = setTimeout(() => {
        hoverShowTimer = null
        if (!disposed && !isReadOnly() && !isResizing && !floatWrapper && wrapper.isConnected) {
          showToolbarForWrapper(wrapper, true)
        }
      }, IMAGE_TOOLBAR_HOVER_DELAY_MS)
    })

    wrapper.addEventListener('mouseleave', () => {
      if (hoverShowTimer) {
        clearTimeout(hoverShowTimer)
        hoverShowTimer = null
      }
      if (toolbarIsHover && toolbarOwnerEl === wrapper && !toolbarDropdownOpen && selectedImageEl !== wrapper) {
        hoverHideTimer = setTimeout(() => {
          if (toolbarIsHover && toolbarOwnerEl === wrapper && !toolbarDropdownOpen) {
            removeToolbar()
          }
        }, 120)
      }
    })

    const inner = doc.createElement('span')
    inner.className = 'mu-image-container'

    const cleanResolvedUrl = resolved ? stripMucacheQuery(resolved) : ''
    const isRemoteUrl = Boolean(cleanResolvedUrl && HTTP_SCHEME_RE.test(cleanResolvedUrl))
    const explicitW = parseCssDimensionPx(declaredWidth)
    const explicitH = parseCssDimensionPx(declaredHeight)
    let dimensionLocked = false
    if (explicitW !== null && explicitH !== null) {
      // Layer (a): explicit HTML/Markdown width & height lock placeholder with zero network probe.
      applyDimensionPlaceholder(wrapper, explicitW, explicitH, 'explicit')
      dimensionLocked = true
    } else if (explicitW !== null) {
      wrapper.style.width = `${Math.round(explicitW)}px`
      wrapper.setAttribute('data-dimension-source', 'explicit')
    } else if (isRemoteUrl) {
      // Layer (b): synchronous in-memory/persistent LRU hit locks placeholder with zero request.
      const cachedDim = resolveCachedDim(cleanResolvedUrl)
      if (cachedDim) {
        applyDimensionPlaceholder(wrapper, cachedDim.width, cachedDim.height, 'cache')
        dimensionLocked = true
      }
    }

    let probeStarted = false
    const triggerRemoteProbeIfNeeded = (): void => {
      if (
        !isRemoteUrl ||
        dimensionLocked ||
        probeStarted ||
        isRemoteImageBlocked(cleanResolvedUrl)
      ) {
        return
      }
      // Layer (c): in-viewport unknown remote URL triggers Range probe backfill.
      probeStarted = true
      void runProbeDim(cleanResolvedUrl)
        .then((dim) => {
          if (!dim || dim.width <= 0 || dim.height <= 0) return
          setRendererCachedDim(cleanResolvedUrl, dim.width, dim.height)
          if (!wrapper.isConnected || dimensionLocked) return
          applyDimensionPlaceholder(wrapper, dim.width, dim.height, 'probe')
          dimensionLocked = true
        })
        .catch(() => {})
    }

    const mountImageElement = (markLoadStart: boolean): void => {
      if (!resolved || inner.querySelector('img')) return
      if (markLoadStart) {
        wrapper.removeAttribute('data-image-lazy')
        wrapper.setAttribute('data-image-load-start', String(performance.now()))
      }
      triggerRemoteProbeIfNeeded()
      const img = doc.createElement('img')
      img.setAttribute('src', resolved)
      img.setAttribute('alt', alt)
      if (title) img.setAttribute('title', title)
      img.draggable = false

      let reportedDecoded = false
      const markSuccess = (): void => {
        wrapper.classList.remove('mu-image-loading', 'mu-image-fail')
        wrapper.classList.add('mu-image-success')
        wrapper.removeAttribute('data-fail-text')
        inner.querySelector('.mu-image-fail-text')?.remove()
        inner.querySelector('.img-missing-card')?.remove()
        if (activeMissingLocalImages.delete(rawSrc)) {
          emitMissingImages()
        }
        clearDimensionPlaceholder(wrapper)
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          // Layer (d): decoded dimensions write back into cache for subsequent opens.
          if (isRemoteUrl) {
            runRecordDim(cleanResolvedUrl, img.naturalWidth, img.naturalHeight)
          }
          dimensionLocked = true
        }
        if (
          !reportedDecoded &&
          onImageDecoded &&
          img.naturalWidth > 0 &&
          img.naturalHeight > 0
        ) {
          reportedDecoded = true
          onImageDecoded({
            sourceUrl: stripMucacheQuery(resolved),
            rawSrc,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            ...(alt ? { alt } : {}),
            ...(declaredWidth !== undefined ? { width: declaredWidth } : {}),
            ...(declaredHeight !== undefined ? { height: declaredHeight } : {})
          })
        }
      }
      const markFail = (): void => {
        const failText = `图片加载失败：${rawSrc}`
        wrapper.classList.remove('mu-image-loading', 'mu-image-success')
        wrapper.classList.add('mu-image-fail')
        wrapper.setAttribute('data-fail-text', failText)
        const isLocalMissing =
          !HTTP_SCHEME_RE.test(rawSrc.trim()) &&
          !DATA_IMAGE_RE.test(rawSrc.trim()) &&
          !/^blob:/i.test(rawSrc.trim())

        if (isLocalMissing) {
          const fileName = rawSrc.replace(/\\/g, '/').split(/[?#]/)[0].split('/').pop() || rawSrc
          activeMissingLocalImages.set(rawSrc, {
            rawSrc,
            fileName,
            ...(alt ? { alt } : {})
          })
          inner.querySelector('.mu-image-fail-text')?.remove()
          let card = inner.querySelector('.img-missing-card') as HTMLDivElement | null
          if (!card) {
            const labels = getMissingImageLabels?.() ?? {
              title: '找不到此图片',
              altPrefix: '图片说明：',
              reason: '原路径文件可能已被移动、重命名或删除。',
              copyPath: '复制路径',
              relocate: '重新定位图片…',
              batchFix: '批量修复路径…',
              removeRef: '移除引用'
            }
            card = doc.createElement('div')
            card.className = 'img-missing-card mu-image-fail-text'
            card.setAttribute('data-testid', 'missing-image-card')
            card.setAttribute('data-missing-src', rawSrc)
            card.setAttribute('role', 'group')
            card.setAttribute('aria-label', `${labels.title}: ${rawSrc}`)
            card.addEventListener('click', (event) => {
              event.preventDefault()
              event.stopPropagation()
              clearSelection()
              selectedImageEl = wrapper
              selectedImageUrl = resolved
              selectedImageAlt = alt
              wrapper.classList.add('mu-image-selected')
              openImageEditTool({
                src: rawSrc,
                alt,
                title,
                rawMatch,
                blockEl,
                anchorEl: card,
                focusField: 'src'
              })
            })

            const iconBox = doc.createElement('div')
            iconBox.className = 'img-missing-card__icon'
            iconBox.setAttribute('aria-hidden', 'true')
            const svgNS = 'http://www.w3.org/2000/svg'
            const icon = doc.createElementNS(svgNS, 'svg')
            icon.setAttribute('viewBox', '0 0 24 24')
            icon.setAttribute('width', '16')
            icon.setAttribute('height', '16')
            icon.setAttribute('fill', 'none')
            icon.setAttribute('stroke', 'currentColor')
            icon.setAttribute('stroke-width', '1.8')
            const rect = doc.createElementNS(svgNS, 'rect')
            rect.setAttribute('x', '3')
            rect.setAttribute('y', '4')
            rect.setAttribute('width', '18')
            rect.setAttribute('height', '16')
            rect.setAttribute('rx', '2')
            const slash = doc.createElementNS(svgNS, 'path')
            slash.setAttribute('d', 'M4 20L20 4')
            icon.append(rect, slash)
            iconBox.appendChild(icon)

            const body = doc.createElement('div')
            body.className = 'img-missing-card__body'

            const headRow = doc.createElement('div')
            headRow.className = 'img-missing-card__head'

            const titleEl = doc.createElement('span')
            titleEl.className = 'img-missing-card__title'
            titleEl.textContent = labels.title
            headRow.appendChild(titleEl)

            if (alt) {
              const altEl = doc.createElement('span')
              altEl.className = 'img-missing-card__alt'
              altEl.textContent = `${labels.altPrefix}${alt}`
              headRow.appendChild(altEl)
            }

            const pathRow = doc.createElement('span')
            pathRow.className = 'img-missing-card__path-row'
            const pathCode = doc.createElement('code')
            pathCode.className = 'img-missing-card__path'
            pathCode.textContent = rawSrc
            pathCode.setAttribute('title', rawSrc)
            const copyBtn = doc.createElement('button')
            copyBtn.type = 'button'
            copyBtn.className = 'img-missing-card__copy'
            copyBtn.setAttribute('aria-label', labels.copyPath)
            copyBtn.setAttribute('title', labels.copyPath)
            copyBtn.textContent = '⧉'
            copyBtn.addEventListener('click', (event) => {
              event.preventDefault()
              event.stopPropagation()
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(rawSrc).catch(() => undefined)
              }
            })
            pathRow.append(pathCode, copyBtn)
            headRow.appendChild(pathRow)
            body.appendChild(headRow)

            const subRow = doc.createElement('div')
            subRow.className = 'img-missing-card__subrow'

            const reasonEl = doc.createElement('span')
            reasonEl.className = 'img-missing-card__desc'
            reasonEl.textContent = labels.reason
            subRow.appendChild(reasonEl)

            const actions = doc.createElement('div')
            actions.className = 'img-missing-card__actions'

            const relocateBtn = doc.createElement('button')
            relocateBtn.type = 'button'
            relocateBtn.className = 'img-missing-card__btn img-missing-card__btn--primary'
            relocateBtn.setAttribute('data-missing-action', 'relocate')
            relocateBtn.textContent = labels.relocate
            relocateBtn.addEventListener('click', (event) => {
              event.preventDefault()
              event.stopPropagation()
              if (onRelocateMissingImage) {
                void Promise.resolve(onRelocateMissingImage({ rawSrc, fileName, ...(alt ? { alt } : {}), rawMatch }))
                  .then(() => {
                    if (disposed) return
                    const currentMd = readHostMarkdown(host)
                    if (!currentMd.includes(rawMatch)) {
                      rawByBlock.delete(blockEl)
                      htmlRawByFigure.delete(blockEl)
                      if (activeMissingLocalImages.delete(rawSrc)) {
                        emitMissingImages()
                      }
                      scanAndDecorate(false)
                    }
                  })
                return
              }
              openImageEditTool({
                src: rawSrc,
                alt,
                title,
                rawMatch,
                blockEl,
                anchorEl: relocateBtn,
                focusField: 'src'
              })
            })

            const batchBtn = doc.createElement('button')
            batchBtn.type = 'button'
            batchBtn.className = 'img-missing-card__btn'
            batchBtn.setAttribute('data-missing-action', 'batch-fix')
            batchBtn.style.display = activeMissingLocalImages.size >= 2 ? 'inline-flex' : 'none'
            batchBtn.textContent = labels.batchFix
            batchBtn.addEventListener('click', (event) => {
              event.preventDefault()
              event.stopPropagation()
              onOpenBatchFixMissingImages?.()
            })

            const removeBtn = doc.createElement('button')
            removeBtn.type = 'button'
            removeBtn.className = 'img-missing-card__btn img-missing-card__btn--ghost'
            removeBtn.setAttribute('data-missing-action', 'remove')
            removeBtn.textContent = labels.removeRef
            removeBtn.addEventListener('click', (event) => {
              event.preventDefault()
              event.stopPropagation()
              if (onRemoveMissingImage) {
                onRemoveMissingImage({ rawSrc, rawMatch })
              } else {
                replaceImageRaw(rawMatch, '')
              }
            })

            actions.append(relocateBtn, batchBtn, removeBtn)
            subRow.appendChild(actions)
            body.appendChild(subRow)
            card.append(iconBox, body)
            inner.appendChild(card)
          }
          emitMissingImages()
          return
        }

        let failHint = inner.querySelector('.mu-image-fail-text') as HTMLSpanElement | null
        if (!failHint) {
          failHint = doc.createElement('span')
          failHint.className = 'mu-image-fail-text'
          failHint.setAttribute('role', 'button')
          failHint.setAttribute('tabindex', '0')
          const svgNS = 'http://www.w3.org/2000/svg'
          const icon = doc.createElementNS(svgNS, 'svg')
          icon.setAttribute('class', 'mu-image-fail-icon')
          icon.setAttribute('viewBox', '0 0 16 16')
          icon.setAttribute('width', '14')
          icon.setAttribute('height', '14')
          icon.setAttribute('fill', 'none')
          icon.setAttribute('stroke', 'currentColor')
          icon.setAttribute('stroke-width', '1.4')
          icon.setAttribute('aria-hidden', 'true')
          const frame = doc.createElementNS(svgNS, 'rect')
          frame.setAttribute('x', '1.5')
          frame.setAttribute('y', '2.5')
          frame.setAttribute('width', '13')
          frame.setAttribute('height', '11')
          frame.setAttribute('rx', '1.5')
          const slash = doc.createElementNS(svgNS, 'path')
          slash.setAttribute('d', 'M2 14L14 2')
          icon.appendChild(frame)
          icon.appendChild(slash)
          const label = doc.createElement('span')
          label.className = 'mu-image-fail-label'
          failHint.appendChild(icon)
          failHint.appendChild(label)
          const openFixTool = (event: Event): void => {
            event.preventDefault()
            event.stopPropagation()
            clearSelection()
            selectedImageEl = wrapper
            selectedImageUrl = resolved
            selectedImageAlt = alt
            wrapper.classList.add('mu-image-selected')
            openImageEditTool({
              src: rawSrc,
              alt,
              title,
              rawMatch,
              blockEl,
              anchorEl: failHint,
              focusField: 'src'
            })
          }
          failHint.addEventListener('click', openFixTool)
          failHint.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key === 'Enter' || event.key === ' ') {
              openFixTool(event)
            }
          })
          inner.appendChild(failHint)
        }
        const label = failHint.querySelector('.mu-image-fail-label')
        if (label) label.textContent = failText
      }

      wrapper.classList.add('mu-image-loading')
      img.addEventListener('load', markSuccess)
      img.addEventListener('error', markFail)
      if (DATA_IMAGE_RE.test(resolved) || (img.complete && img.naturalWidth > 0)) {
        markSuccess()
      }

      img.addEventListener('click', (event: MouseEvent) => {
        event.stopPropagation()
        if (isReadOnly()) {
          if (onPreviewImage) {
            event.preventDefault()
            onPreviewImage(resolved, alt)
          }
          return
        }
        const isOsx = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
        const ctrlOrMeta = (isOsx && event.metaKey) || (!isOsx && event.ctrlKey)
        if (ctrlOrMeta && onPreviewImage) {
          event.preventDefault()
          onPreviewImage(resolved, alt)
          return
        }
        selectImageWrapper(wrapper, resolved, alt)
      })

      img.addEventListener('dblclick', (event: MouseEvent) => {
        event.stopPropagation()
        if (onPreviewImage) {
          event.preventDefault()
          onPreviewImage(resolved, alt)
        }
      })

      inner.appendChild(img)
    }

    if (resolved) {
      const win = doc.defaultView
      const viewportHeight = win?.innerHeight ?? 0
      // Local inkiva-media://, file://, and data: images mount immediately so offscreen local images never stall.
      const isRemoteForLazy = HTTP_SCHEME_RE.test(resolved)
      const canLazyDefer =
        isRemoteForLazy &&
        typeof IntersectionObserver !== 'undefined' &&
        viewportHeight > 0 &&
        blockEl.isConnected
      const blockTop =
        precomputedBlockTop !== undefined
          ? precomputedBlockTop
          : canLazyDefer
            ? blockEl.getBoundingClientRect().top
            : 0
      if (canLazyDefer && blockTop > viewportHeight) {
        wrapper.setAttribute('data-image-lazy', 'pending')
        lazyImageMountFns.set(wrapper, () => mountImageElement(true))
        getLazyImageObserver()?.observe(wrapper)
      } else {
        mountImageElement(false)
      }
    }

    wrapper.appendChild(inner)

    if (standalone && showImageCaption()) {
      const captionText = title || (fallbackImageCaptionToAlt() ? alt : '')
      if (captionText) {
        const caption = doc.createElement('span')
        caption.className = 'mu-image-caption'
        caption.setAttribute('contenteditable', 'false')
        caption.textContent = captionText
        caption.addEventListener('click', (event: MouseEvent) => {
          event.stopPropagation()
          openImageEditTool({
            src: rawSrc,
            alt,
            title,
            rawMatch,
            blockEl,
            anchorEl: caption,
            focusField: 'title'
          })
        })
        wrapper.appendChild(caption)
      }
    }

    return wrapper
  }

  const decorateParagraph = (
    el: HTMLElement,
    force = false,
    precomputedBlockTop?: number
  ): void => {
    // Only read raw text from DOM if we haven't decorated this exact element yet,
    // or if Inkivaya replaced our decorated nodes with fresh text.
    const alreadyHasOurNodes = Boolean(
      el.querySelector('[data-inkivaya-image="true"], [data-testid="remote-image-placeholder"]')
    )
    if (alreadyHasOurNodes && !force) {
      return
    }
    let rawText: string | undefined
    if (alreadyHasOurNodes && rawByBlock.has(el)) {
      rawText = rawByBlock.get(el)
    } else {
      rawText = el.textContent ?? ''
      resetInlineImgRegex()
      if (!hasImageSyntax(rawText)) {
        rawByBlock.delete(el)
        decoratedBlocks.delete(el)
        return
      }
      rawByBlock.set(el, rawText)
    }
    if (!rawText) return

    // Build segments mixing markdown images and inline HTML <img> tags
    const mdSegments = parseInlineImageSegments(rawText)
    const nodes: Node[] = []
    let imageCount = 0
    let nonWhitespaceText = false

    for (const seg of mdSegments) {
      if (seg.kind === 'image') {
        imageCount += 1
        nodes.push(doc.createTextNode('')) // placeholder replaced below once standalone is known
        void seg
      } else if (seg.text) {
        resetInlineImgRegex()
        let last = 0
        let hm: RegExpExecArray | null
        while ((hm = INLINE_IMG_TAG_RE.exec(seg.text)) !== null) {
          if (hm.index > last) {
            const chunk = seg.text.slice(last, hm.index)
            if (chunk.trim()) nonWhitespaceText = true
          }
          const parsed = parseHtmlImgTag(hm[0])
          if (parsed) imageCount += 1
          last = hm.index + hm[0].length
        }
        if (last < seg.text.length && seg.text.slice(last).trim()) {
          nonWhitespaceText = true
        }
      }
    }
    void nodes
    if (imageCount === 0) return

    const standalone = imageCount === 1 && !nonWhitespaceText
    const frag = doc.createDocumentFragment()
    for (const seg of mdSegments) {
      if (seg.kind === 'image') {
        frag.appendChild(
          createImageNode(
            seg.src,
            seg.alt,
            seg.title,
            seg.raw,
            el,
            standalone,
            undefined,
            undefined,
            precomputedBlockTop
          )
        )
      } else if (seg.text) {
        resetInlineImgRegex()
        let last = 0
        let hm: RegExpExecArray | null
        while ((hm = INLINE_IMG_TAG_RE.exec(seg.text)) !== null) {
          if (hm.index > last) {
            frag.appendChild(doc.createTextNode(seg.text.slice(last, hm.index)))
          }
          const parsed = parseHtmlImgTag(hm[0])
          if (parsed) {
            frag.appendChild(
              createImageNode(
                parsed.src,
                parsed.alt,
                parsed.title,
                hm[0],
                el,
                standalone,
                parsed.width,
                parsed.height,
                precomputedBlockTop,
                parsed.align
              )
            )
          } else {
            frag.appendChild(doc.createTextNode(hm[0]))
          }
          last = hm.index + hm[0].length
        }
        if (last < seg.text.length) {
          frag.appendChild(doc.createTextNode(seg.text.slice(last)))
        }
      }
    }

    while (el.firstChild) el.removeChild(el.firstChild)
    el.appendChild(frag)
    decoratedBlocks.add(el)
  }

  const decorateHtmlFigure = (
    figure: HTMLElement,
    force = false,
    precomputedBlockTop?: number
  ): void => {
    const alreadyDecorated = Boolean(
      figure.querySelector('[data-inkivaya-image="true"], [data-testid="remote-image-placeholder"]')
    )
    if (alreadyDecorated && !force) {
      return
    }
    let rawHtml: string | undefined
    if (alreadyDecorated && htmlRawByFigure.has(figure)) {
      rawHtml = htmlRawByFigure.get(figure)
    } else {
      const codeEl = figure.querySelector('.mu-html-preview code')
      rawHtml = (codeEl?.textContent ?? figure.textContent ?? '').trim()
      if (!parseHtmlImgTag(rawHtml)) {
        htmlRawByFigure.delete(figure)
        decoratedFigures.delete(figure)
        return
      }
      htmlRawByFigure.set(figure, rawHtml)
    }
    if (!rawHtml) return
    const parsed = parseHtmlImgTag(rawHtml)
    if (!parsed) return

    const preview = figure.querySelector('.mu-html-preview') as HTMLElement | null
    const target = preview ?? figure
    while (target.firstChild) target.removeChild(target.firstChild)
    target.appendChild(
      createImageNode(
        parsed.src,
        parsed.alt,
        parsed.title,
        rawHtml,
        figure,
        true,
        parsed.width,
        parsed.height,
        precomputedBlockTop,
        parsed.align
      )
    )
    decoratedFigures.add(figure)
  }

  let observer: MutationObserver | null = null
  let lazyImageObserver: IntersectionObserver | null = null
  const lazyImageMountFns = new WeakMap<Element, () => void>()

  const getLazyImageObserver = (): IntersectionObserver | null => {
    if (lazyImageObserver) return lazyImageObserver
    if (typeof IntersectionObserver === 'undefined') return null
    lazyImageObserver = new IntersectionObserver(
      (entries) => {
        if (disposed) return
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const target = entry.target
          lazyImageObserver?.unobserve(target)
          const mount = lazyImageMountFns.get(target)
          if (mount) {
            lazyImageMountFns.delete(target)
            mount()
          }
        }
      },
      { root: container, rootMargin: '300px 0px', threshold: 0 }
    )
    return lazyImageObserver
  }

  const PARAGRAPH_SELECTOR = 'p.mu-paragraph, [data-block-kind="paragraph"]'
  const HTML_FIGURE_SELECTOR = 'figure.mu-html-block'

  const collectMatchingTargets = (
    records: MutationRecord[],
    selector: string,
    out: Set<HTMLElement>
  ): void => {
    for (let r = 0; r < records.length; r++) {
      const record = records[r]
      if (record.type === 'childList') {
        const added = record.addedNodes
        for (let i = 0; i < added.length; i++) {
          const node = added[i]
          if (node.nodeType !== 1) continue
          const el = node as Element
          if (el.matches?.(selector)) out.add(el as HTMLElement)
          const nested = el.querySelectorAll?.(selector)
          if (nested) {
            for (let j = 0; j < nested.length; j++) out.add(nested[j] as HTMLElement)
          }
        }
        const parent =
          record.target.nodeType === 1
            ? (record.target as Element)
            : record.target.parentElement
        const ancestor = parent?.closest?.(selector)
        if (ancestor && container.contains(ancestor)) out.add(ancestor as HTMLElement)
      } else if (record.type === 'characterData') {
        const ancestor = record.target.parentElement?.closest?.(selector)
        if (ancestor && container.contains(ancestor)) out.add(ancestor as HTMLElement)
      }
    }
  }

  const scanAndDecorate = (
    force = false,
    targetParagraphs?: Iterable<HTMLElement>,
    targetFigures?: Iterable<HTMLElement>
  ): void => {
    if (disposed || isDecorating) return
    isDecorating = true
    try {
      const paragraphList = targetParagraphs
        ? Array.from(targetParagraphs)
        : (Array.from(container.querySelectorAll(PARAGRAPH_SELECTOR)) as HTMLElement[])
      const figureList = targetFigures
        ? Array.from(targetFigures)
        : (Array.from(container.querySelectorAll(HTML_FIGURE_SELECTOR)) as HTMLElement[])

      // Phase 1: filter candidates that actually contain images and batch all
      // layout reads (getBoundingClientRect) BEFORE any DOM mutation so N image
      // paragraphs trigger at most one layout pass instead of N forced reflows.
      const paragraphsToDecorate: HTMLElement[] = []
      const figuresToDecorate: HTMLElement[] = []

      for (let i = 0; i < paragraphList.length; i++) {
        const el = paragraphList[i]
        const alreadyHasOurNodes = Boolean(
          el.querySelector('[data-inkivaya-image="true"], [data-testid="remote-image-placeholder"]')
        )
        if (alreadyHasOurNodes && !force) continue
        const cachedRaw = alreadyHasOurNodes ? rawByBlock.get(el) : undefined
        const rawText = cachedRaw !== undefined ? cachedRaw : (el.textContent ?? '')
        resetInlineImgRegex()
        if (!hasImageSyntax(rawText)) {
          rawByBlock.delete(el)
          decoratedBlocks.delete(el)
          continue
        }
        paragraphsToDecorate.push(el)
      }

      for (let i = 0; i < figureList.length; i++) {
        const figure = figureList[i]
        const alreadyDecorated = Boolean(
          figure.querySelector('[data-inkivaya-image="true"], [data-testid="remote-image-placeholder"]')
        )
        if (alreadyDecorated && !force) continue
        const cachedHtml = alreadyDecorated ? htmlRawByFigure.get(figure) : undefined
        const rawHtml =
          cachedHtml !== undefined
            ? cachedHtml
            : (figure.querySelector('.mu-html-preview code')?.textContent ?? figure.textContent ?? '').trim()
        if (!parseHtmlImgTag(rawHtml)) {
          htmlRawByFigure.delete(figure)
          decoratedFigures.delete(figure)
          continue
        }
        figuresToDecorate.push(figure)
      }

      const blockTopMap = new Map<HTMLElement, number>()
      const viewportHeight = doc.defaultView?.innerHeight ?? 0
      const canBatchGeometry =
        typeof IntersectionObserver !== 'undefined' && viewportHeight > 0
      if (canBatchGeometry) {
        for (let i = 0; i < paragraphsToDecorate.length; i++) {
          const el = paragraphsToDecorate[i]
          if (el.isConnected) blockTopMap.set(el, el.getBoundingClientRect().top)
        }
        for (let i = 0; i < figuresToDecorate.length; i++) {
          const figure = figuresToDecorate[i]
          if (figure.isConnected) blockTopMap.set(figure, figure.getBoundingClientRect().top)
        }
      }

      // Phase 2: apply DOM mutations with zero interleaved layout reads.
      for (let i = 0; i < paragraphsToDecorate.length; i++) {
        const el = paragraphsToDecorate[i]
        decorateParagraph(el, force, blockTopMap.get(el))
      }
      for (let i = 0; i < figuresToDecorate.length; i++) {
        const figure = figuresToDecorate[i]
        decorateHtmlFigure(figure, force, blockTopMap.get(figure))
      }
    } finally {
      observer?.takeRecords()
      isDecorating = false
    }
  }

  const invalidateImageCache = (): void => {
    if (disposed) return
    cacheBustVersion += 1
    refresh()
  }

  const refresh = (): void => {
    if (disposed) return
    lazyImageObserver?.disconnect()
    lazyImageObserver = null
    clearSelection()
    scanAndDecorate(true)
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (disposed) return
    if (resolvePickInFlight > 0 || isExternalImageModalOpen()) {
      return
    }
    if (event.key === 'Tab' && floatWrapper) {
      trapDialogTabKey(floatWrapper, event)
      return
    }
    if (event.key === 'Escape') {
      if (floatWrapper) {
        event.preventDefault()
        event.stopPropagation()
        closeImageEditTool(true)
        return
      }
      if (toolbarEl || selectedImageEl) {
        clearSelection()
        return
      }
    }
    if (event.key === ' ' && selectedImageUrl && onPreviewImage) {
      const active = doc.activeElement as HTMLElement | null
      const tag = active?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      event.preventDefault()
      event.stopPropagation()
      onPreviewImage(selectedImageUrl, selectedImageAlt ?? '')
    }
  }

  const onContainerScroll = (): void => {
    if (disposed) return
    if (floatWrapper && resolvePickInFlight === 0 && !isExternalImageModalOpen()) {
      closeImageEditTool()
    }
    if (toolbarEl) {
      const currentTop = container.scrollTop || 0
      if (Math.abs(currentTop - toolbarOpenScrollTop) > IMAGE_TOOLBAR_SCROLL_DISMISS_PX) {
        removeToolbar()
      }
    }
  }

  const onDragOver = (event: DragEvent): void => {
    if (disposed || isReadOnly()) return
    if (!isImageDragOverEvent(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  const onDrop = (event: DragEvent): void => {
    if (disposed || isReadOnly()) return
    const imageFiles = extractDroppedImageFiles(event.dataTransfer)
    if (imageFiles.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    if (onDropImageFiles) {
      void Promise.resolve(onDropImageFiles(imageFiles)).catch(() => {})
      return
    }
    const inserted = imageFiles
      .map((file) => {
        const rawPath = (file as { path?: string }).path || file.name
        return `![](${formatMarkdownImageDestination(rawPath)})`
      })
      .join('\n\n')
    const current = readHostMarkdown(host)
    const trimmed = current.replace(/\r?\n$/, '')
    const next = trimmed ? `${trimmed}\n\n${inserted}\n` : `${inserted}\n`
    host.replaceContent(next)
  }

  const onDocClick = (event: MouseEvent): void => {
    if (disposed) return
    const target = event.target as HTMLElement | null
    if (resolvePickInFlight > 0 || isExternalImageModalTarget(target)) {
      return
    }
    if (floatWrapper && target && !floatWrapper.contains(target)) {
      closeImageEditTool()
    }
    if (toolbarEl && target && toolbarEl.contains(target)) {
      return
    }
    if (
      (selectedImageEl || toolbarEl) &&
      (!target || (!selectedImageEl?.contains(target) && !toolbarOwnerEl?.contains(target)))
    ) {
      clearSelection()
    }
  }

  const cleanupRemovedLazyImages = (records: MutationRecord[]): void => {
    for (let r = 0; r < records.length; r++) {
      const removed = records[r].removedNodes
      for (let i = 0; i < removed.length; i++) {
        const node = removed[i]
        if (node.nodeType !== 1) continue
        const el = node as Element
        if (el.matches?.('[data-image-lazy="pending"]')) {
          lazyImageObserver?.unobserve(el)
          lazyImageMountFns.delete(el)
        }
        const nested = el.querySelectorAll?.('[data-image-lazy="pending"]')
        if (nested) {
          for (let j = 0; j < nested.length; j++) {
            const target = nested[j]
            lazyImageObserver?.unobserve(target)
            lazyImageMountFns.delete(target)
          }
        }
      }
    }
  }

  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver((records) => {
      if (isDecorating || disposed) return
      cleanupRemovedLazyImages(records)
      const touchedParagraphs = new Set<HTMLElement>()
      const touchedFigures = new Set<HTMLElement>()
      collectMatchingTargets(records, PARAGRAPH_SELECTOR, touchedParagraphs)
      collectMatchingTargets(records, HTML_FIGURE_SELECTOR, touchedFigures)
      if (touchedParagraphs.size === 0 && touchedFigures.size === 0) return
      scanAndDecorate(false, touchedParagraphs, touchedFigures)
    })
    observer.observe(container, { childList: true, subtree: true, characterData: true })
  }

  container.addEventListener('scroll', onContainerScroll, { passive: true })
  container.addEventListener('dragover', onDragOver)
  container.addEventListener('drop', onDrop)
  doc.addEventListener?.('keydown', onKeyDown, true)
  doc.addEventListener?.('click', onDocClick)

  scanAndDecorate(false)

  return {
    openImageEditTool,
    closeImageEditTool,
    invalidateImageCache,
    refresh,
    dispose: () => {
      if (disposed) return
      disposed = true
      observer?.disconnect()
      observer = null
      lazyImageObserver?.disconnect()
      lazyImageObserver = null
      container.removeEventListener('scroll', onContainerScroll)
      container.removeEventListener('dragover', onDragOver)
      container.removeEventListener('drop', onDrop)
      doc.removeEventListener?.('keydown', onKeyDown, true)
      doc.removeEventListener?.('click', onDocClick)
      closeImageEditTool()
      clearSelection()
      if (toastTimer) {
        clearTimeout(toastTimer)
        toastTimer = null
      }
      toastEl?.remove()
      toastEl = null
      decoratedBlocks.clear()
      decoratedFigures.clear()
      activeMissingLocalImages.clear()
    }
  }
}
