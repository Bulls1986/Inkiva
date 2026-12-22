export type ImageAlignment = 'inline' | 'left' | 'center' | 'right'
export type ImageSourceKind = 'remote' | 'local' | 'base64' | 'empty'

export interface ImageMarkupState {
  readonly src: string
  readonly alt: string
  readonly title: string
  readonly width?: string
  readonly height?: string
  readonly align?: ImageAlignment
}

export interface AnchorRect {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
  readonly width: number
  readonly height: number
}

export interface ToolbarSize {
  readonly width: number
  readonly height: number
}

export interface ViewportSize {
  readonly width: number
  readonly height: number
}

export interface AnchoredToolbarPosition {
  readonly top: number
  readonly left: number
  readonly placement: 'top' | 'bottom' | 'inside-top'
}

export interface AnchoredToolbarOptions {
  readonly preferInside?: boolean
  readonly insideInsetTop?: number
}

export interface ResizeWidthResult {
  readonly widthPx: number
  readonly percent: number
}

export interface ImageUploaderPrefsLike {
  readonly currentUploader?: string
  readonly picgoAppPath?: string
  readonly piclistMode?: 'http' | 'cli' | string
  readonly piclistPort?: number
  readonly piclistAppPath?: string
  readonly cliCommand?: string
  readonly cliScript?: string
}

const HTTP_SCHEME_RE = /^https?:\/\//i
const DATA_IMAGE_RE = /^data:image\//i

export const IMAGE_TOOLBAR_SAFE_MARGIN_PX = 12
export const IMAGE_TOOLBAR_GAP_PX = 6
export const IMAGE_TOOLBAR_HOVER_DELAY_MS = 250
export const IMAGE_TOOLBAR_SCROLL_DISMISS_PX = 24
export const IMAGE_RESIZE_MIN_WIDTH_PX = 48

export function classifyImageSource(rawSrc: string): ImageSourceKind {
  const trimmed = rawSrc.trim()
  if (!trimmed) return 'empty'
  if (HTTP_SCHEME_RE.test(trimmed)) return 'remote'
  if (DATA_IMAGE_RE.test(trimmed)) return 'base64'
  return 'local'
}

export function normalizeImageAlignment(raw: string | undefined | null): ImageAlignment | undefined {
  if (!raw) return undefined
  const lower = raw.trim().toLowerCase()
  if (lower === 'inline' || lower === 'left' || lower === 'center' || lower === 'right') {
    return lower
  }
  return undefined
}

export function extractStyleTextAlign(styleAttr: string | undefined | null): ImageAlignment | undefined {
  if (!styleAttr) return undefined
  const match = /(?:^|;)\s*text-align\s*:\s*(left|center|right)\b/i.exec(styleAttr)
  if (!match) return undefined
  return normalizeImageAlignment(match[1])
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

const escapeMarkdownImageField = (val: string): string => val.replace(/["\r\n]/g, '')

export function formatStandardImageMarkdown(alt: string, src: string, title: string): string {
  const safeAlt = alt.replace(/[\r\n\]]/g, '')
  const trimmedSrc = src.trim()
  const safeSrc = /\s/.test(trimmedSrc) && !trimmedSrc.startsWith('<') ? `<${trimmedSrc}>` : trimmedSrc
  const safeTitle = escapeMarkdownImageField(title.trim())
  return safeTitle ? `![${safeAlt}](${safeSrc} "${safeTitle}")` : `![${safeAlt}](${safeSrc})`
}

export function serializeImageMarkup(state: ImageMarkupState): string {
  const src = state.src.trim()
  const alt = state.alt
  const title = state.title.trim()
  const width = state.width?.trim()
  const height = state.height?.trim()
  const align = state.align

  const needsHtmlWidth = Boolean(width)
  const needsHtmlHeight = Boolean(height)
  const needsHtmlAlign = align === 'left' || align === 'right'

  if (!needsHtmlWidth && !needsHtmlHeight && !needsHtmlAlign) {
    return formatStandardImageMarkdown(alt, src, title)
  }

  const attrs: string[] = [
    `src="${escapeHtmlAttr(src)}"`,
    `alt="${escapeHtmlAttr(alt)}"`
  ]
  if (title) attrs.push(`title="${escapeHtmlAttr(title)}"`)
  if (width) attrs.push(`width="${escapeHtmlAttr(width)}"`)
  if (height) attrs.push(`height="${escapeHtmlAttr(height)}"`)
  if (align) attrs.push(`data-align="${escapeHtmlAttr(align)}"`)
  return `<img ${attrs.join(' ')}>`
}

export function computeAnchoredToolbarPosition(
  anchorRect: AnchorRect,
  toolbarSize: ToolbarSize,
  viewport: ViewportSize,
  margin: number = IMAGE_TOOLBAR_SAFE_MARGIN_PX,
  gap: number = IMAGE_TOOLBAR_GAP_PX,
  options?: AnchoredToolbarOptions
): AnchoredToolbarPosition {
  const tw = Math.max(0, toolbarSize.width)
  const th = Math.max(0, toolbarSize.height)
  const vw = Math.max(margin * 2, viewport.width)
  const vh = Math.max(margin * 2, viewport.height)
  const maxTop = Math.max(margin, vh - th - margin)
  const idealLeft = anchorRect.left + anchorRect.width / 2 - tw / 2
  const maxLeft = Math.max(margin, vw - tw - margin)
  const left = Math.round(Math.min(Math.max(margin, idealLeft), maxLeft))

  if (options?.preferInside) {
    const insetTop = options.insideInsetTop ?? 8
    const minHeightForInside = th + insetTop * 2 + 12
    if (anchorRect.height >= minHeightForInside) {
      const top = Math.round(Math.min(Math.max(margin, anchorRect.top + insetTop), maxTop))
      return { top, left, placement: 'inside-top' }
    }
  }

  const canPlaceAbove = anchorRect.top - th - gap >= margin
  const placement: 'top' | 'bottom' = canPlaceAbove ? 'top' : 'bottom'

  const rawTop = canPlaceAbove
    ? anchorRect.top - th - gap
    : anchorRect.bottom + gap
  const top = Math.round(Math.min(Math.max(margin, rawTop), maxTop))

  return { top, left, placement }
}

export function computeImageEditPopupPosition(
  anchorRect: AnchorRect,
  popupSize: ToolbarSize,
  viewport: ViewportSize,
  margin: number = IMAGE_TOOLBAR_SAFE_MARGIN_PX,
  gap: number = 8
): AnchoredToolbarPosition {
  const pw = Math.max(0, popupSize.width)
  const ph = Math.max(0, popupSize.height)
  const vw = Math.max(margin * 2, viewport.width)
  const vh = Math.max(margin * 2, viewport.height)
  const maxLeft = Math.max(margin, vw - pw - margin)
  const maxTop = Math.max(margin, vh - ph - margin)
  const left = Math.round(Math.min(Math.max(margin, anchorRect.left), maxLeft))

  const spaceBelow = vh - margin - (anchorRect.bottom + gap)
  const spaceAbove = anchorRect.top - gap - margin
  let placement: 'top' | 'bottom'
  if (spaceBelow >= ph) {
    placement = 'bottom'
  } else if (spaceAbove >= ph) {
    placement = 'top'
  } else {
    placement = spaceAbove > spaceBelow ? 'top' : 'bottom'
  }

  const rawTop = placement === 'bottom'
    ? anchorRect.bottom + gap
    : anchorRect.top - gap - ph
  const top = Math.round(Math.min(Math.max(margin, rawTop), maxTop))
  return { top, left, placement }
}

export function computeResizeWidth(
  startWidth: number,
  deltaX: number,
  direction: -1 | 1,
  containerWidth: number,
  minWidth: number = IMAGE_RESIZE_MIN_WIDTH_PX
): ResizeWidthResult {
  const maxWidth = Math.max(minWidth, Math.round(containerWidth))
  const raw = startWidth + deltaX * direction
  const widthPx = Math.round(Math.min(maxWidth, Math.max(minWidth, raw)))
  const percent = Math.round((widthPx / maxWidth) * 100)
  return { widthPx, percent }
}

export function formatResizeBadgeText(widthPx: number, percent: number): string {
  return `${Math.round(widthPx)} px · ${Math.max(0, Math.min(100, Math.round(percent)))}%`
}

export function isImageUploaderConfigured(prefs: ImageUploaderPrefsLike | null | undefined): boolean {
  if (!prefs) return false
  const id = (prefs.currentUploader ?? '').trim()
  if (!id || id === 'none') return false
  if (id === 'picgoApp') {
    return Boolean(prefs.picgoAppPath?.trim())
  }
  if (id === 'picgo') {
    return true
  }
  if (id === 'piclist') {
    if (prefs.piclistMode === 'cli') {
      return Boolean(prefs.piclistAppPath?.trim())
    }
    return typeof prefs.piclistPort === 'number'
      ? Number.isFinite(prefs.piclistPort) && prefs.piclistPort > 0
      : true
  }
  if (id === 'cliScript') {
    return Boolean(prefs.cliCommand?.trim() || prefs.cliScript?.trim())
  }
  return false
}

export function replaceRawOccurrence(markdown: string, rawMatch: string, replacement: string): string {
  if (!rawMatch || !markdown.includes(rawMatch)) return markdown
  const idx = markdown.indexOf(rawMatch)
  if (idx === -1) return markdown
  if (replacement === '') {
    // Clean up redundant empty line when removing a standalone image line
    let start = idx
    let end = idx + rawMatch.length
    const prevNl = start > 0 && markdown[start - 1] === '\n'
    const nextNl = end < markdown.length && markdown[end] === '\n'
    if (prevNl && nextNl) {
      end += 1
    } else if (start === 0 && nextNl) {
      end += 1
    } else if (prevNl && end === markdown.length) {
      start -= 1
    }
    return `${markdown.slice(0, start)}${markdown.slice(end)}`
  }
  return `${markdown.slice(0, idx)}${replacement}${markdown.slice(idx + rawMatch.length)}`
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
