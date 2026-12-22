import type { EditorHostPort } from './EditorHostPort'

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
}

const IMAGE_SYNTAX_RE = /!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g
const HTML_IMG_SINGLE_RE = /^<img\b([^>]*?)\/?\s*>$/i
const HTML_ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript):/i
const DATA_IMAGE_RE = /^data:image\//i
const HTTP_SCHEME_RE = /^https?:\/\//i
const FILE_SCHEME_RE = /^file:\/\//i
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
  style.textContent = [
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image {',
    '  display: inline-block;',
    '  position: relative;',
    '  vertical-align: middle;',
    '  max-width: 100%;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-standalone-image {',
    '  display: block;',
    '  text-align: center;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-container {',
    '  display: inline-block;',
    '  max-width: 100%;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-container img {',
    '  max-width: 100%;',
    '  height: auto;',
    '  vertical-align: middle;',
    '  cursor: pointer;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-selected .mu-image-container img {',
    '  outline: 2px solid var(--theme-color, #409eff);',
    '  outline-offset: 2px;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-caption {',
    '  display: block;',
    '  margin-top: 8px;',
    '  font-size: 13px;',
    '  line-height: 1.5;',
    '  color: var(--figure-caption-text, #59636e);',
    '  cursor: pointer;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image[data-image-lazy="pending"] {',
    '  min-width: 1px;',
    '  min-height: 1px;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-fail {',
    '  height: auto;',
    '  min-height: 0;',
    '  background: transparent;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-fail::before {',
    '  content: none;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image.mu-image-fail .mu-image-container img {',
    '  display: none;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-text {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '  padding: 8px 12px;',
    '  border: 1px dashed var(--border-default, var(--float-border-color, rgba(128, 128, 128, 0.35)));',
    '  border-radius: 6px;',
    '  font-size: 13px;',
    '  line-height: 1.4;',
    '  color: var(--text-secondary, #59636e);',
    '  background: var(--surface-elevated, var(--float-bg-color, rgba(128, 128, 128, 0.06)));',
    '  cursor: pointer;',
    '  user-select: none;',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-text:hover {',
    '  border-color: var(--color-danger, rgba(207, 34, 46, 0.55));',
    '  color: var(--text-primary, inherit);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-inline-image .mu-image-fail-icon {',
    '  flex-shrink: 0;',
    '  color: var(--color-danger, #cf222e);',
    '}',
    '.editor-component[data-inkiva-kernel="inkivaya"] .mu-remote-image-placeholder {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  gap: 6px;',
    '  padding: 6px 10px;',
    '  border: 1px dashed var(--float-border-color, rgba(128, 128, 128, 0.45));',
    '  border-radius: 6px;',
    '  font-size: 13px;',
    '  line-height: 1.4;',
    '  color: var(--text-secondary, #59636e);',
    '  background: var(--float-bg-color, rgba(128, 128, 128, 0.08));',
    '  user-select: none;',
    '}'
  ].join('\n')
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

const encodeFilePathSegments = (posixPath: string): string =>
  posixPath
    .split('/')
    .map((segment) => {
      if (!segment || /^[a-zA-Z]:$/.test(segment)) return segment
      try {
        return encodeURIComponent(decodeURIComponent(segment))
      } catch {
        return encodeURIComponent(segment)
      }
    })
    .join('/')

// Preserve Inkiva's trailing ?mucache= cache-buster while still encoding #, spaces, and CJK in path segments.
const encodeFileUrlPath = (posixPath: string): string => {
  const mucacheMatch = /(\?mucache=[^&#]*)$/.exec(posixPath)
  if (!mucacheMatch) return encodeFilePathSegments(posixPath)
  return `${encodeFilePathSegments(posixPath.slice(0, mucacheMatch.index))}${mucacheMatch[1]}`
}

export function appendLocalImageCacheBust(url: string | null, version: number): string | null {
  if (!url || version <= 0 || !FILE_SCHEME_RE.test(url)) return url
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

export function resolveInkivayaImageSrc(rawSrc: string, dirname: string): string | null {
  const trimmed = rawSrc.trim()
  if (!trimmed) return null
  if (UNSAFE_SCHEME_RE.test(trimmed)) return null
  if (DATA_IMAGE_RE.test(trimmed)) return trimmed
  if (HTTP_SCHEME_RE.test(trimmed)) return trimmed
  if (FILE_SCHEME_RE.test(trimmed)) {
    // Guard against malformed double file://file:// prefixes and encode unsafe segments
    const stripped = trimmed.replace(/^(?:file:\/\/)+/i, '')
    return `file://${encodeFileUrlPath(stripped)}`
  }
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed) && !WINDOWS_ABS_RE.test(trimmed)) {
    return null
  }
  const normalizedRaw = trimmed.replace(/\\/g, '/')
  if (normalizedRaw.startsWith('/') || WINDOWS_ABS_RE.test(trimmed)) {
    const absPath = normalizedRaw.startsWith('/')
      ? normalizePosixPath(normalizedRaw)
      : `/${normalizePosixPath(normalizedRaw)}`
    return `file://${encodeFileUrlPath(absPath)}`
  }
  const normalizedDir = dirname.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!normalizedDir) return normalizedRaw
  const combined = normalizePosixPath(`${normalizedDir}/${normalizedRaw}`)
  const prefixed = combined.startsWith('/') ? combined : `/${combined}`
  return `file://${encodeFileUrlPath(prefixed)}`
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
  }
  if (!src) return null
  return {
    src,
    alt,
    title,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {})
  }
}

const escapeMarkdownImageField = (val: string): string => val.replace(/["\r\n]/g, '')

const formatImageMarkdown = (alt: string, src: string, title: string): string => {
  const safeAlt = alt.replace(/[\r\n\]]/g, '')
  const safeSrc = src.trim()
  const safeTitle = escapeMarkdownImageField(title.trim())
  return safeTitle ? `![${safeAlt}](${safeSrc} "${safeTitle}")` : `![${safeAlt}](${safeSrc})`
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
    recordRemoteDimension
  } = options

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

  let disposed = false
  let isDecorating = false
  let cacheBustVersion = 0
  let selectedImageEl: HTMLElement | null = null
  let selectedImageUrl: string | null = null
  let selectedImageAlt: string | null = null
  let floatWrapper: HTMLDivElement | null = null
  let activeEditContext: {
    rawMatch: string | null
    blockEl: HTMLElement | null
    originalSrc: string
    originalAlt: string
    originalTitle: string
  } | null = null

  const rawByBlock = new WeakMap<HTMLElement, string>()
  const decoratedBlocks = new Set<HTMLElement>()
  const htmlRawByFigure = new WeakMap<HTMLElement, string>()
  const decoratedFigures = new Set<HTMLElement>()

  const clearSelection = (): void => {
    if (selectedImageEl) {
      selectedImageEl.classList.remove('mu-image-selected')
    }
    selectedImageEl = null
    selectedImageUrl = null
    selectedImageAlt = null
  }

  const closeImageEditTool = (): void => {
    if (floatWrapper) {
      floatWrapper.style.opacity = '0'
      floatWrapper.remove()
      floatWrapper = null
    }
    activeEditContext = null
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
    const replacement = formatImageMarkdown(nextAlt, nextSrc, nextTitle)
    const markdown = readHostMarkdown(host)
    if (ctx.rawMatch && markdown.includes(ctx.rawMatch)) {
      const updated = markdown.replace(ctx.rawMatch, () => replacement)
      if (updated !== markdown) {
        host.replaceContent(updated)
      }
    } else if (markdown.includes('![]()')) {
      host.replaceContent(markdown.replace('![]()', () => replacement))
    }
    closeImageEditTool()
  }

  const positionFloat = (wrapper: HTMLDivElement, anchor: HTMLElement | null): void => {
    const vw = doc.defaultView?.innerWidth || 1280
    const vh = doc.defaultView?.innerHeight || 720
    const rect = anchor?.getBoundingClientRect?.() ?? container.getBoundingClientRect?.()
    const top = rect ? Math.min(Math.max(12, rect.bottom + 8), Math.max(12, vh - 160)) : 80
    const left = rect ? Math.min(Math.max(12, rect.left), Math.max(12, vw - 360)) : 80
    wrapper.style.top = `${Math.round(top)}px`
    wrapper.style.left = `${Math.round(left)}px`
  }

  const openImageEditTool = (openOpts: OpenImageEditToolOptions = {}): boolean => {
    if (disposed || isReadOnly()) return false
    closeImageEditTool()

    let initialSrc = openOpts.src ?? ''
    let initialAlt = openOpts.alt ?? ''
    let initialTitle = openOpts.title ?? ''
    let rawMatch = openOpts.rawMatch ?? null

    if (openOpts.isNew) {
      initialSrc = ''
      initialAlt = ''
      initialTitle = ''
      rawMatch = '![]()'
      const current = readHostMarkdown(host)
      const trimmed = current.replace(/\r?\n$/, '')
      const next = trimmed ? `${trimmed}\n![]()\n` : '![]()\n'
      host.replaceContent(next)
    }

    const wrapper = doc.createElement('div')
    wrapper.className = 'mu-float-wrapper'
    wrapper.style.position = 'fixed'
    wrapper.style.zIndex = '10000'
    wrapper.style.opacity = '1'
    wrapper.style.pointerEvents = 'auto'
    wrapper.style.background = 'var(--float-bg-color, var(--surface-elevated, #ffffff))'
    wrapper.style.border = '1px solid var(--float-border-color, rgba(128, 128, 128, 0.25))'
    wrapper.style.borderRadius = '8px'
    wrapper.style.padding = '10px 12px'
    wrapper.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.16)'
    wrapper.style.minWidth = '300px'

    const selector = doc.createElement('div')
    selector.className = 'mu-image-selector'
    const fields = doc.createElement('div')
    fields.className = 'input-container'
    fields.style.display = 'flex'
    fields.style.flexDirection = 'column'
    fields.style.gap = '6px'

    const makeInput = (className: string, placeholder: string, value: string): HTMLInputElement => {
      const input = doc.createElement('input')
      input.type = 'text'
      input.className = className
      input.placeholder = placeholder
      input.value = value
      input.style.padding = '6px 8px'
      input.style.borderRadius = '4px'
      input.style.border = '1px solid var(--float-border-color, rgba(128, 128, 128, 0.35))'
      input.style.background = 'var(--el-bg-color, #fff)'
      input.style.color = 'var(--el-text-color-primary, inherit)'
      return input
    }

    const srcInput = makeInput('src', 'Image URL or path', initialSrc)
    const altInput = makeInput('alt', 'Alt text', initialAlt)
    const titleInput = makeInput('title', 'Title / caption', initialTitle)

    const onInputKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        commitImageEdit(srcInput.value, altInput.value, titleInput.value)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeImageEditTool()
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
      closeImageEditTool()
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
    fields.append(srcInput, altInput, titleInput)
    selector.append(fields, actions)
    wrapper.appendChild(selector)
    wrapper.addEventListener('click', (ev) => {
      ev.stopPropagation()
    })

    activeEditContext = {
      rawMatch,
      blockEl: openOpts.blockEl ?? null,
      originalSrc: initialSrc,
      originalAlt: initialAlt,
      originalTitle: initialTitle
    }
    floatWrapper = wrapper
    positionFloat(wrapper, openOpts.anchorEl ?? null)
    doc.body.appendChild(wrapper)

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
    precomputedBlockTop?: number
  ): HTMLElement => {
    const resolved = appendLocalImageCacheBust(
      resolveInkivayaImageSrc(rawSrc, getDirname()),
      cacheBustVersion
    )
    if (resolved && HTTP_SCHEME_RE.test(resolved) && isRemoteImageBlocked(resolved)) {
      return createPlaceholderNode(resolved, alt)
    }

    const wrapper = doc.createElement('span')
    wrapper.className = standalone ? 'mu-inline-image mu-standalone-image' : 'mu-inline-image'
    wrapper.setAttribute('data-inkivaya-image', 'true')
    wrapper.setAttribute('data-raw-src', rawSrc)
    wrapper.setAttribute('contenteditable', 'false')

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
        const isOsx = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
        const ctrlOrMeta = (isOsx && event.metaKey) || (!isOsx && event.ctrlKey)
        if (ctrlOrMeta && onPreviewImage) {
          event.preventDefault()
          onPreviewImage(resolved, alt)
          return
        }
        clearSelection()
        selectedImageEl = wrapper
        selectedImageUrl = resolved
        selectedImageAlt = alt
        wrapper.classList.add('mu-image-selected')
      })

      inner.appendChild(img)
    }

    if (resolved) {
      const win = doc.defaultView
      const viewportHeight = win?.innerHeight ?? 0
      // Local file:// and data: images mount immediately so offscreen local images never stall.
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
                precomputedBlockTop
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
        precomputedBlockTop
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
    if (event.key === 'Escape' && floatWrapper) {
      closeImageEditTool()
      return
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
    if (disposed || !floatWrapper) return
    closeImageEditTool()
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
        const encoded = rawPath.includes(' ') ? `<${rawPath}>` : rawPath
        return `![](${encoded})`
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
    if (floatWrapper && target && !floatWrapper.contains(target)) {
      closeImageEditTool()
    }
    if (
      selectedImageEl &&
      (!target || !selectedImageEl.contains(target))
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
      decoratedBlocks.clear()
      decoratedFigures.clear()
    }
  }
}
