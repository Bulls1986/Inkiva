import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { EventEmitter } from 'node:events'
import { isPathCaseInsensitive } from '../filesystem/pathCaseSensitivity'
import {
  extractAuthorImageUrls,
  fileUrlToLocalPath
} from '@shared/pdf/authorImageHtml'
import type { PdfPageSizeOptions } from './pageOptions'
import { PdfPreviewError } from './pdfPreviewService'
import type {
  PdfKnownImageDimensionHint,
  PdfPreviewMissingImageSummary,
  RemoteImagePolicy
} from '@shared/types/pdfPreview'

export const PDF_PRINT_PARTITION = 'inkiva-pdf-print'
export const DEFAULT_SINGLE_IMAGE_TIMEOUT_MS = 8000
export const DEFAULT_IMAGE_STAGE_TIMEOUT_MS = 15000
export const DEFAULT_MAX_IMAGE_CONCURRENCY = 8
export const DEFAULT_FONTS_READY_TIMEOUT_MS = 5000
const MAX_OBSERVER_RECORDS = 1000
const MM_PER_INCH = 25.4
const CSS_PX_PER_INCH = 96

const STANDARD_PAGE_MM: Record<string, { width: number, height: number }> = {
  A3: { width: 297, height: 420 },
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  A6: { width: 105, height: 148 },
  B5: { width: 176, height: 250 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
  Tabloid: { width: 279.4, height: 431.8 }
}

const mmToCssPx = (mm: number): number => Math.max(160, Math.round((mm / MM_PER_INCH) * CSS_PX_PER_INCH))

/**
 * Align the hidden print window viewport to the active `pageOptions` so
 * `sizes="...vw"` and responsive media queries choose the same candidate
 * image as `printToPDF` (C-06 / S-03).
 */
export const computePrintViewportSize = (
  pageOptions?: PdfPageSizeOptions
): { width: number, height: number } => {
  const sizeName = pageOptions?.pageSize ?? 'A4'
  let widthMm: number
  let heightMm: number
  if (
    sizeName === 'custom' &&
    typeof pageOptions?.pageSizeWidth === 'number' &&
    pageOptions.pageSizeWidth > 0 &&
    typeof pageOptions?.pageSizeHeight === 'number' &&
    pageOptions.pageSizeHeight > 0
  ) {
    widthMm = pageOptions.pageSizeWidth
    heightMm = pageOptions.pageSizeHeight
  } else {
    const preset = STANDARD_PAGE_MM[sizeName] ?? STANDARD_PAGE_MM.A4
    widthMm = preset.width
    heightMm = preset.height
  }

  let width = mmToCssPx(widthMm)
  let height = mmToCssPx(heightMm)
  if (pageOptions?.isLandscape) {
    const tmp = width
    width = height
    height = tmp
  }
  return { width, height }
}

export const computePrintableBodyHeightPx = (pageOptions?: PdfPageSizeOptions): number => {
  const { height } = computePrintViewportSize(pageOptions)
  const topMm =
    typeof pageOptions?.pageMarginTop === 'number' && Number.isFinite(pageOptions.pageMarginTop)
      ? Math.max(0, pageOptions.pageMarginTop)
      : 20
  const bottomMm =
    typeof pageOptions?.pageMarginBottom === 'number' && Number.isFinite(pageOptions.pageMarginBottom)
      ? Math.max(0, pageOptions.pageMarginBottom)
      : 20
  const marginPx = Math.round(((topMm + bottomMm) / MM_PER_INCH) * CSS_PX_PER_INCH)
  return Math.max(240, height - marginPx)
}

export const normalizeAuthorizedLocalPath = (rawPath: string): string => {
  const resolved = path.resolve(rawPath)
  let canonical: string
  try {
    canonical = realpathSync(resolved)
  } catch {
    const parent = path.dirname(resolved)
    try {
      canonical = path.join(realpathSync(parent), path.basename(resolved))
    } catch {
      canonical = resolved
    }
  }
  return isPathCaseInsensitive(canonical)
    ? canonical.toLowerCase()
    : canonical
}

export interface PrintRequestRecord {
  url: string
  statusCode?: number
  error?: string
}

export interface PrintRequestObserver {
  records: PrintRequestRecord[]
}

export interface WebRequestLike {
  onBeforeRequest: (
    cb: ((
      details: { webContentsId?: number, url: string },
      callback: (response: { cancel: boolean }) => void
    ) => void) | null
  ) => void
  onCompleted: (
    cb: ((details: { webContentsId?: number, url: string, statusCode: number }) => void) | null
  ) => void
  onErrorOccurred: (
    cb: ((details: { webContentsId?: number, url: string, error: string }) => void) | null
  ) => void
}

export interface SessionLike {
  webRequest: WebRequestLike
}

interface PartitionRegistration {
  allowedLocalPaths: Set<string>
  shellHtmlPath: string
  observer: PrintRequestObserver
  blockRemoteImages: boolean
}

export interface PartitionRegistrationOptions {
  blockRemoteImages?: boolean
}

export interface PartitionRequestRouter {
  register: (
    webContentsId: number,
    allowedLocalPaths: Set<string>,
    shellHtmlPath: string,
    options?: PartitionRegistrationOptions
  ) => { observer: PrintRequestObserver, dispose: () => void }
  isUrlAuthorized: (webContentsId: number, url: string) => boolean
  activeCount: () => number
}

const isAllowedForRegistration = (reg: PartitionRegistration, rawUrl: string): boolean => {
  let protocol: string
  try {
    protocol = new URL(rawUrl).protocol.toLowerCase()
  } catch {
    return false
  }
  if (protocol === 'http:' || protocol === 'https:') {
    return !reg.blockRemoteImages
  }
  if (protocol === 'data:' || protocol === 'about:') {
    return true
  }
  if (protocol === 'file:') {
    const localPath = fileUrlToLocalPath(rawUrl)
    if (!localPath) return false
    const normalized = normalizeAuthorizedLocalPath(localPath)
    return normalized === reg.shellHtmlPath || reg.allowedLocalPaths.has(normalized)
  }
  return false
}

/**
 * Attach ONE central webRequest router per dedicated non-persistent print
 * partition (`inkiva-pdf-print`) so concurrent windows never clobber single-slot
 * `session.webRequest` callbacks and destroyed closures are immediately freed
 * in `finally` (C-05 / S-02).
 */
export const createPartitionRequestRouter = (sessionLike: SessionLike): PartitionRequestRouter => {
  const registrations = new Map<number, PartitionRegistration>()

  sessionLike.webRequest.onBeforeRequest((details, respond) => {
    const wcId = details.webContentsId
    if (typeof wcId !== 'number') {
      respond({ cancel: true })
      return
    }
    const reg = registrations.get(wcId)
    if (!reg) {
      respond({ cancel: true })
      return
    }
    respond({ cancel: !isAllowedForRegistration(reg, details.url) })
  })

  sessionLike.webRequest.onCompleted((details) => {
    if (typeof details.webContentsId !== 'number') return
    const reg = registrations.get(details.webContentsId)
    if (!reg) return
    if (reg.observer.records.length < MAX_OBSERVER_RECORDS) {
      reg.observer.records.push({ url: details.url, statusCode: details.statusCode })
    }
  })

  sessionLike.webRequest.onErrorOccurred((details) => {
    if (typeof details.webContentsId !== 'number') return
    const reg = registrations.get(details.webContentsId)
    if (!reg) return
    if (reg.observer.records.length < MAX_OBSERVER_RECORDS) {
      reg.observer.records.push({ url: details.url, error: details.error })
    }
  })

  return {
    register(webContentsId, allowedLocalPaths, shellHtmlPath, options) {
      const normalizedAllowed = new Set<string>()
      for (const p of allowedLocalPaths) {
        normalizedAllowed.add(normalizeAuthorizedLocalPath(p))
      }
      const reg: PartitionRegistration = {
        allowedLocalPaths: normalizedAllowed,
        shellHtmlPath: normalizeAuthorizedLocalPath(shellHtmlPath),
        observer: { records: [] },
        blockRemoteImages: Boolean(options?.blockRemoteImages)
      }
      registrations.set(webContentsId, reg)
      return {
        observer: reg.observer,
        dispose: () => {
          registrations.delete(webContentsId)
        }
      }
    },
    isUrlAuthorized(webContentsId, url) {
      const reg = registrations.get(webContentsId)
      return reg ? isAllowedForRegistration(reg, url) : false
    },
    activeCount() {
      return registrations.size
    }
  }
}

const DIAGRAM_CLASS_REG = /\b(?:mermaid|vega-lite|plantuml|flowchart|sequence)\b/i

const deferAttr = (tag: string, attrName: 'src' | 'srcset'): string => {
  const re = new RegExp(`(\\s)(${attrName})(\\s*=\\s*(?:"[^"]*"|'[^']*'))`, 'i')
  return tag.replace(re, (_full, ws: string, name: string, rest: string) =>
    `${ws}data-inkiva-${name.toLowerCase()}${rest}`
  )
}

/**
 * Move author `<img src/srcset>` and `<source srcset>` into lazy `data-inkiva-*`
 * attributes before injecting into the blank shell so Chromium never starts
 * loading author resources before `print` media emulation and timers are armed
 * (C-06 / S-03). Diagram subtrees are left intact.
 */
export const prepareDeferAuthorImagesHtml = (html: string): string => {
  if (!html) return html
  const tokenRe = /(?:<\/?div|<img|<source)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi
  let out = ''
  let cursor = 0
  let diagramDepth = 0
  let match: RegExpExecArray | null

  while ((match = tokenRe.exec(html)) !== null) {
    const token = match[0]
    const lower = token.toLowerCase()

    if (lower.startsWith('</div')) {
      if (diagramDepth > 0) diagramDepth -= 1
      continue
    }
    if (lower.startsWith('<div')) {
      if (diagramDepth > 0) {
        diagramDepth += 1
      } else {
        const classMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(token)
        const classes = classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : ''
        if (DIAGRAM_CLASS_REG.test(classes)) diagramDepth = 1
      }
      continue
    }

    if (diagramDepth > 0) continue

    let updated = token
    if (lower.startsWith('<img')) {
      updated = deferAttr(updated, 'src')
      updated = deferAttr(updated, 'srcset')
    } else if (lower.startsWith('<source')) {
      updated = deferAttr(updated, 'srcset')
    }

    if (updated !== token) {
      out += html.slice(cursor, match.index) + updated
      cursor = tokenRe.lastIndex
    }
  }
  out += html.slice(cursor)
  return out
}

export const buildBlankShellHtml = (fullHtml: string): { shellHtml: string, articleHtml: string } => {
  const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(fullHtml)
  const rawBody = bodyMatch ? bodyMatch[1] : fullHtml
  const articleHtml = prepareDeferAuthorImagesHtml(rawBody)

  if (bodyMatch) {
    const shellHtml =
      fullHtml.slice(0, bodyMatch.index) +
      '<body>\n  <main id="inkiva-print-root"></main>\n</body>' +
      fullHtml.slice(bodyMatch.index + bodyMatch[0].length)
    return { shellHtml, articleHtml }
  }

  const shellHtml =
    '<!DOCTYPE html>\n<html lang="en"><head><meta charset="UTF-8"></head>' +
    '<body><main id="inkiva-print-root"></main></body></html>'
  return { shellHtml, articleHtml }
}

/**
 * Race any async print-page operation (notably `webContents.executeJavaScript`,
 * which Electron 42 leaves permanently pending after `win.destroy()`) against
 * window `closed`, `webContents` `destroyed`, and `AbortSignal`, cleaning up
 * all listeners in `finally` (C-07 / S-04).
 */
export const raceWithPageLifecycle = async<T>(
  win: Pick<EventEmitter, 'once' | 'off'>,
  webContents: Pick<EventEmitter, 'once' | 'off'>,
  signal: AbortSignal | undefined,
  task: Promise<T>
): Promise<T> => {
  let onClosed: (() => void) | undefined
  let onDestroyed: (() => void) | undefined
  let onAbort: (() => void) | undefined

  const lifecycleReject = new Promise<never>((_resolve, reject) => {
    const fail = (): void => {
      reject(new PdfPreviewError('stale', 'The isolated print page was closed or canceled.'))
    }
    if (signal?.aborted) {
      fail()
      return
    }
    onClosed = fail
    onDestroyed = fail
    win.once('closed', onClosed)
    webContents.once('destroyed', onDestroyed)
    if (signal) {
      onAbort = fail
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })

  try {
    return await Promise.race([task, lifecycleReject])
  } finally {
    if (onClosed) win.off('closed', onClosed)
    if (onDestroyed) webContents.off('destroyed', onDestroyed)
    if (signal && onAbort) signal.removeEventListener('abort', onAbort)
    task.catch(() => {})
  }
}

export interface AuthorImageSettlementPayload {
  articleHtml: string
  singleTimeoutMs: number
  totalTimeoutMs: number
  maxConcurrency: number
  fontsTimeoutMs: number
  knownDimensions: Record<string, PdfKnownImageDimensionHint>
  expectedImageSources: Array<{ sourceIdentity?: string, rawSrc?: string }>
  missingLabel: string
  usablePageHeightPx: number
  remoteImagePolicy: RemoteImagePolicy
  blockRemoteImages: boolean
}

const parsePositiveEnvInt = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

export const buildAuthorImageSettlementPayload = (input: {
  articleHtml: string
  singleTimeoutMs?: number
  totalTimeoutMs?: number
  maxConcurrency?: number
  fontsTimeoutMs?: number
  knownDimensions?: Record<string, PdfKnownImageDimensionHint>
  expectedImageSources?: Array<{ sourceIdentity?: string, rawSrc?: string }>
  missingLabel?: string
  usablePageHeightPx?: number
  remoteImagePolicy?: RemoteImagePolicy
  blockRemoteImages?: boolean
}): AuthorImageSettlementPayload => ({
  articleHtml: input.articleHtml,
  singleTimeoutMs:
    input.singleTimeoutMs ??
    parsePositiveEnvInt(process.env.INKIVA_PDF_IMAGE_TIMEOUT_MS) ??
    DEFAULT_SINGLE_IMAGE_TIMEOUT_MS,
  totalTimeoutMs:
    input.totalTimeoutMs ??
    parsePositiveEnvInt(process.env.INKIVA_PDF_IMAGE_STAGE_TIMEOUT_MS) ??
    DEFAULT_IMAGE_STAGE_TIMEOUT_MS,
  maxConcurrency: Math.min(
    DEFAULT_MAX_IMAGE_CONCURRENCY,
    Math.max(1, input.maxConcurrency ?? DEFAULT_MAX_IMAGE_CONCURRENCY)
  ),
  fontsTimeoutMs: input.fontsTimeoutMs ?? DEFAULT_FONTS_READY_TIMEOUT_MS,
  knownDimensions: input.knownDimensions ?? {},
  expectedImageSources: input.expectedImageSources ?? [],
  missingLabel: input.missingLabel ?? '图片缺失',
  usablePageHeightPx:
    typeof input.usablePageHeightPx === 'number' && Number.isFinite(input.usablePageHeightPx) && input.usablePageHeightPx > 0
      ? Math.max(240, Math.round(input.usablePageHeightPx))
      : computePrintableBodyHeightPx(),
  remoteImagePolicy: input.remoteImagePolicy === 'allow-once' ? 'allow-once' : 'respect',
  blockRemoteImages: input.blockRemoteImages === true
})

export interface PrintPageSettlementResult {
  missingImages: PdfPreviewMissingImageSummary[]
  selectedLocalPaths: string[]
  resolvedDimensions: Array<{
    index: number
    sourceUrl: string
    naturalWidth: number
    naturalHeight: number
    boxWidth: number
    boxHeight: number
  }>
}

/**
 * Self-contained renderer evaluation script invoked with a serialized JSON
 * payload (zero raw HTML template string interpolation, S-03).
 */
export const buildSettlementEvalScript = (payload: AuthorImageSettlementPayload): string => {
  const serialized = JSON.stringify(payload)
  return `(async (payload) => {
    const root = document.getElementById('inkiva-print-root') || document.body;
    root.innerHTML = payload.articleHtml;

    const styleId = 'inkiva-missing-placeholder-style';
    if (!document.getElementById(styleId)) {
      const style = document.createElement('style');
      style.id = styleId;
      style.textContent = [
        '.inkiva-missing-image-box { display: inline-block; vertical-align: baseline; box-sizing: border-box; border: 1px dashed #9ca3af; background: #f8fafc; color: #475569; text-align: center; font-size: 12px; line-height: 1.4; overflow: hidden; break-inside: avoid; }',
        '.inkiva-missing-image-box[data-align="center"] { display: block; margin: 0 auto; }',
        '.inkiva-missing-image-box[data-align="right"] { display: block; margin: 0 0 0 auto; }',
        '.inkiva-missing-image-box-inner { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; height: 100%; padding: 8px; box-sizing: border-box; }',
        '.inkiva-missing-image-block { display: flex; flex-direction: column; justify-content: center; box-sizing: border-box; border: 1px dashed #9ca3af; background: #f8fafc; color: #475569; padding: 8px 12px; margin: 8px 0; font-size: 12px; line-height: 1.4; min-height: calc(2.8em + 16px); break-inside: avoid; }',
        '.inkiva-missing-image-inline { display: inline-flex; align-items: center; gap: 4px; border: 1px dashed #9ca3af; background: #f8fafc; color: #475569; padding: 1px 6px; border-radius: 3px; font-size: 0.85em; vertical-align: baseline; }',
        '.inkiva-missing-image-title { font-weight: 600; }',
        '.inkiva-missing-image-alt { opacity: 0.85; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }'
      ].join('\\n');
      (document.head || document.documentElement).appendChild(style);
    }

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready.catch(() => {}), delay(payload.fontsTimeoutMs)]);
    }

    const isDiagramNode = (el) => !!el.closest('.mermaid, .vega-lite, .plantuml, .flowchart, .sequence');
    const allImgs = Array.from(root.querySelectorAll('img')).filter((img) => !isDiagramNode(img));
    const missingImages = [];
    const missingPlaceholderNodes = new Map();
    const selectedLocalPaths = [];
    const resolvedDimensions = [];
    const deadline = Date.now() + payload.totalTimeoutMs;

    const sanitizeAlt = (raw) => {
      if (!raw) return '';
      const trimmed = String(raw).replace(/\\s+/g, ' ').trim();
      if (/^(?:file:\\/\\/|https?:\\/\\/|data:image)/i.test(trimmed)) return '';
      return trimmed.slice(0, 64);
    };

    const firstSrcsetUrl = (srcset) => {
      const trimmed = String(srcset || '').trim();
      if (!trimmed) return '';
      if (/^data:/i.test(trimmed)) return trimmed.split(/\\s+/)[0] || '';
      const firstCandidate = trimmed.split(',')[0].trim();
      return firstCandidate.split(/\\s+/)[0] || '';
    };

    const normSourceUrl = (url) => {
      const trimmed = String(url || '').trim();
      if (!trimmed || !/^file:/i.test(trimmed)) return trimmed;
      let normalized = trimmed.replace(/\\\\/g, '/').split('#')[0].split('?')[0];
      try {
        normalized = decodeURIComponent(normalized);
      } catch {}
      normalized = normalized.replace(/\\\\/g, '/');
      if (/^file:\\/\\/localhost\\//i.test(normalized)) {
        normalized = 'file:///' + normalized.slice('file://localhost/'.length);
      }
      const winMatch = /^file:\\/\\/\\/?([a-zA-Z]:\\/.*)$/i.exec(normalized);
      if (winMatch) {
        return 'file://' + winMatch[1][0].toLowerCase() + winMatch[1].slice(1);
      }
      const uncFour = /^file:\\/\\/\\/{2,}([^/]+)(\\/.*)?$/i.exec(normalized);
      if (uncFour) {
        return 'file://' + uncFour[1].toLowerCase() + (uncFour[2] || '');
      }
      const uncTwo = /^file:\\/\\/([^/]+)(\\/.*)?$/i.exec(normalized);
      if (uncTwo && uncTwo[1].toLowerCase() !== 'localhost') {
        return 'file://' + uncTwo[1].toLowerCase() + (uncTwo[2] || '');
      }
      return normalized;
    };

    const safeDisplayName = (rawUrl, altText) => {
      const trimmed = rawUrl ? String(rawUrl).trim() : '';
      if (trimmed) {
        const lower = trimmed.toLowerCase();
        if (lower.startsWith('data:') || lower.startsWith('blob:')) {
          return altText || '';
        }
        let pathCandidate = trimmed.split('#')[0].split('?')[0].replace(/\\\\/g, '/');
        if (/^[a-z][a-z0-9+.-]*:\\/\\//i.test(pathCandidate)) {
          const afterScheme = pathCandidate.replace(/^[a-z][a-z0-9+.-]*:\\/\\//i, '');
          if (/^file:\\/\\//i.test(pathCandidate)) {
            if (/^\\/+[a-zA-Z]:\\//.test(afterScheme) || /^[a-zA-Z]:\\//.test(afterScheme)) {
              pathCandidate = afterScheme;
            } else if (/^localhost\\//i.test(afterScheme)) {
              pathCandidate = afterScheme.slice('localhost'.length);
            } else if (afterScheme.startsWith('//')) {
              const uncRest = afterScheme.replace(/^\\/+/, '');
              const firstSlash = uncRest.indexOf('/');
              pathCandidate = firstSlash === -1 ? '' : uncRest.slice(firstSlash);
            } else if (afterScheme.startsWith('/')) {
              pathCandidate = afterScheme;
            } else {
              const firstSlash = afterScheme.indexOf('/');
              pathCandidate = firstSlash === -1 ? '' : afterScheme.slice(firstSlash);
            }
          } else {
            const firstSlash = afterScheme.indexOf('/');
            pathCandidate = firstSlash === -1 ? '' : afterScheme.slice(firstSlash);
          }
        } else if (pathCandidate.startsWith('//')) {
          const afterHost = pathCandidate.slice(2);
          const firstSlash = afterHost.indexOf('/');
          pathCandidate = firstSlash === -1 ? '' : afterHost.slice(firstSlash);
        }
        const parts = pathCandidate.split('/').filter(Boolean);
        const tail = parts.length > 0 ? parts[parts.length - 1] : '';
        let decoded = tail;
        try {
          decoded = decodeURIComponent(tail);
        } catch {}
        const clean = decoded.replace(/[\\r\\n\\t]+/g, ' ').trim();
        if (clean && !/^[a-zA-Z]:$/.test(clean) && clean !== 'localhost') {
          return clean.slice(0, 64);
        }
      }
      return altText || '';
    };

    const fileUrlToPath = (url) => {
      if (!url || !url.toLowerCase().startsWith('file://')) return null;
      const clean = url.split('#')[0].split('?')[0];
      let pathPart = clean.slice('file://'.length);
      if (/^localhost(?::[0-9]+)?\\//i.test(pathPart)) pathPart = pathPart.slice(pathPart.indexOf("/"));
      let p;
      try {
        p = decodeURIComponent(pathPart);
      } catch {
        p = pathPart;
      }
      if (/^\\/[a-zA-Z]:[\\\\/]/.test(p)) p = p.slice(1);
      return p || null;
    };

    const parseDim = (val) => {
      if (val == null) return 0;
      const n = Number.parseFloat(String(val));
      return Number.isFinite(n) && n > 0 ? n : 0;
    };

    const isBlockContext = (img) => {
      const pic = img.closest('picture');
      const host = pic || img;
      const parent = host.parentElement;
      if (!parent) return true;
      const siblings = Array.from(parent.childNodes).filter((n) => {
        if (n.nodeType === Node.TEXT_NODE) return (n.textContent || '').trim().length > 0;
        return n !== host;
      });
      return siblings.length === 0 && /^(P|DIV|FIGURE|LI|TD|TH|BLOCKQUOTE)$/i.test(parent.tagName);
    };

    const replaceWithPlaceholder = (img, index, explicitReason) => {
      const pic = img.closest('picture');
      if (pic) {
        Array.from(pic.querySelectorAll('source')).forEach((s) => {
          s.removeAttribute('srcset');
          s.removeAttribute('data-inkiva-srcset');
        });
      }
      const rawSrc = img.getAttribute('data-inkiva-src') || img.getAttribute('src') || '';
      const rawSrcset = img.getAttribute('data-inkiva-srcset') || img.getAttribute('srcset') || '';
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.removeAttribute('src');
      img.removeAttribute('data-inkiva-src');
      img.removeAttribute('data-inkiva-srcset');

      const altText = sanitizeAlt(img.getAttribute('alt'));
      const effectiveSrc = rawSrc || firstSrcsetUrl(rawSrcset);
      const isRemote = /^https?:\\/\\//i.test(effectiveSrc);
      const reason = explicitReason || (isRemote ? 'offline-or-failed' : 'missing-local');
      const displayName = safeDisplayName(effectiveSrc, altText);
      const declW = parseDim(img.getAttribute('width'));
      const declH = parseDim(img.getAttribute('height'));
      const alignAttr = img.getAttribute('data-align');
      const candidateKnown = payload.knownDimensions[String(index)] || (rawSrc ? payload.knownDimensions[rawSrc] : undefined);
      const expectedRef = (payload.expectedImageSources && payload.expectedImageSources[index]) || null;
      let known = null;
      if (candidateKnown && candidateKnown.width > 0 && candidateKnown.height > 0) {
        const domNorm = normSourceUrl(effectiveSrc);
        const refSourceIdentity = candidateKnown.sourceIdentity || (expectedRef && expectedRef.sourceIdentity) || '';
        const refRawSrc = candidateKnown.rawSrc || (expectedRef && expectedRef.rawSrc) || '';
        const candNorm = refSourceIdentity ? normSourceUrl(refSourceIdentity) : '';
        const compatible = candNorm && domNorm
          ? candNorm === domNorm
          : (refRawSrc && effectiveSrc ? refRawSrc.trim() === effectiveSrc.trim() : true);
        if (compatible) known = candidateKnown;
      }
      let boxW = 0;
      let boxH = 0;
      if (declW > 0 && declH > 0) {
        boxW = declW;
        boxH = declH;
      } else if (known && known.width > 0 && known.height > 0) {
        if (declW > 0) {
          boxW = declW;
          boxH = Math.round((declW * known.height) / known.width);
        } else if (declH > 0) {
          boxH = declH;
          boxW = Math.round((declH * known.width) / known.height);
        } else {
          boxW = known.width;
          boxH = known.height;
        }
      }

      const knownSize = boxW > 0 && boxH > 0;
      const blockMode = isBlockContext(img);
      const layoutKind = blockMode ? 'block' : 'inline';
      const target = pic || img;
      const isCenteredOrRight = alignAttr === 'center' || alignAttr === 'right';
      const node = document.createElement(!knownSize && blockMode ? 'div' : 'span');
      node.setAttribute('role', 'img');
      node.setAttribute('data-inkiva-missing-image', 'true');
      node.setAttribute('aria-label', altText ? payload.missingLabel + ': ' + altText : payload.missingLabel);
      if (alignAttr) {
        node.setAttribute('data-align', alignAttr);
      }

      if (knownSize) {
        node.className = 'inkiva-missing-image-box';
        node.style.width = boxW + 'px';
        node.style.maxWidth = '100%';
        node.style.height = 'auto';
        node.style.aspectRatio = boxW + ' / ' + boxH;
        if (isCenteredOrRight) {
          node.style.display = 'block';
        }
      } else if (blockMode) {
        node.className = 'inkiva-missing-image-block';
      } else {
        node.className = 'inkiva-missing-image-inline';
      }

      const contentHost = knownSize ? document.createElement('span') : node;
      if (knownSize) {
        contentHost.className = 'inkiva-missing-image-box-inner';
        node.appendChild(contentHost);
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'inkiva-missing-image-title';
      titleSpan.textContent = payload.missingLabel;
      contentHost.appendChild(titleSpan);

      if (altText && (knownSize || blockMode)) {
        const altSpan = document.createElement('span');
        altSpan.className = 'inkiva-missing-image-alt';
        altSpan.textContent = altText;
        contentHost.appendChild(altSpan);
      }

      target.replaceWith(node);
      missingPlaceholderNodes.set(index, node);
      missingImages.push({
        index,
        alt: altText,
        displayName,
        knownSize,
        layoutKind,
        isRemote,
        reason
      });
    };

    const freezeSelectedImage = (img, index) => {
      const chosen = img.currentSrc || img.src || '';
      const pic = img.closest('picture');
      if (pic) {
        Array.from(pic.querySelectorAll('source')).forEach((s) => s.remove());
      }
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.removeAttribute('data-inkiva-src');
      img.removeAttribute('data-inkiva-srcset');
      if (chosen && img.getAttribute('src') !== chosen) {
        img.src = chosen;
      }
      const localPath = fileUrlToPath(chosen);
      if (localPath && !selectedLocalPaths.includes(localPath)) {
        selectedLocalPaths.push(localPath);
      }
      const rect = img.getBoundingClientRect();
      resolvedDimensions.push({
        index,
        sourceUrl: chosen,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        boxWidth: rect.width || img.width || img.naturalWidth,
        boxHeight: rect.height || img.height || img.naturalHeight
      });
    };

    const settleOne = async (img, index) => {
      const remainingTotal = Math.max(10, deadline - Date.now());
      const budget = Math.min(payload.singleTimeoutMs, remainingTotal);

      const deferredSrcset = img.getAttribute('data-inkiva-srcset');
      const deferredSrc = img.getAttribute('data-inkiva-src');
      const candidateSrc = deferredSrc || firstSrcsetUrl(deferredSrcset || '') || img.getAttribute('src') || '';
      const isRemote = /^https?:\\/\\//i.test(candidateSrc);

      if (isRemote && payload.blockRemoteImages && payload.remoteImagePolicy !== 'allow-once') {
        replaceWithPlaceholder(img, index, 'privacy-blocked');
        return;
      }

      const pic = img.closest('picture');
      if (pic) {
        Array.from(pic.querySelectorAll('source[data-inkiva-srcset]')).forEach((source) => {
          const val = source.getAttribute('data-inkiva-srcset');
          if (val !== null) source.setAttribute('srcset', val);
          source.removeAttribute('data-inkiva-srcset');
        });
      }

      const ok = await new Promise((resolve) => {
        let done = false;
        let timer;
        const finish = (val) => {
          if (done) return;
          done = true;
          if (timer) clearTimeout(timer);
          img.removeEventListener('load', onLoad);
          img.removeEventListener('error', onError);
          resolve(val);
        };
        const onLoad = async () => {
          try {
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              if (typeof img.decode === 'function') await img.decode();
              finish(img.naturalWidth > 0 && img.naturalHeight > 0);
              return;
            }
          } catch {}
          finish(false);
        };
        const onError = () => finish(false);
        timer = setTimeout(() => finish(false), budget);
        img.addEventListener('load', onLoad, { once: true });
        img.addEventListener('error', onError, { once: true });

        if (deferredSrcset !== null) {
          img.setAttribute('srcset', deferredSrcset);
        }
        if (deferredSrc !== null) {
          img.setAttribute('src', deferredSrc);
        }
        if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
          void onLoad();
        } else if (
          !deferredSrc &&
          !deferredSrcset &&
          !(pic && Array.from(pic.querySelectorAll("source")).some((source) => source.hasAttribute("srcset")))
        ) {
          finish(false);
        }
      });

      if (ok) {
        freezeSelectedImage(img, index);
      } else {
        replaceWithPlaceholder(img, index);
      }
    };

    let cursor = 0;
    const workers = Array.from({ length: Math.min(payload.maxConcurrency, allImgs.length) }, async () => {
      while (cursor < allImgs.length) {
        const idx = cursor++;
        await settleOne(allImgs[idx], idx);
      }
    });
    await Promise.all(workers);

    // Annotate blocks taller than a single printable page so CSS break-inside: avoid
    // never forces a blank gap page or truncates oversized blocks (BL-001 / BL-032).
    const maxSinglePageHeight = (payload.usablePageHeightPx || 900) * 0.96;
    const splittableCandidates = Array.from(
      root.querySelectorAll(
        'pre, table, div.mermaid, div.flowchart, div.sequence, div.vega-lite, div.plantuml, .katex-display, .mu-math-block, figure'
      )
    );
    for (const block of splittableCandidates) {
      if (block.classList.contains('front-matter')) continue;
      const rect = block.getBoundingClientRect();
      if (rect && rect.height > maxSinglePageHeight) {
        block.setAttribute('data-inkiva-tall-block', 'true');
      }
    }

    // Record final rendered CSS box sizes in PDF points (96 DPI -> 72 DPI) and sort
    // deterministically by document index for preview-panel highlight sizing (BL-004a).
    missingImages.sort((a, b) => a.index - b.index);
    for (const item of missingImages) {
      const node = missingPlaceholderNodes.get(item.index);
      if (!node || typeof node.getBoundingClientRect !== 'function') continue;
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        item.boxWidthPt = Math.round(rect.width * 0.75 * 100) / 100;
        item.boxHeightPt = Math.round(rect.height * 0.75 * 100) / 100;
      }
    }

    return { missingImages, selectedLocalPaths, resolvedDimensions };
  })(${serialized})`
}

/**
 * Helper used by main to extract normalized authorized local paths from full
 * exported HTML (ignoring diagram subtrees, C-04 / S-01).
 */
export const collectAuthorizedLocalPathsFromHtml = (html: string): Set<string> => {
  const paths = new Set<string>()
  for (const url of extractAuthorImageUrls(html)) {
    const localPath = fileUrlToLocalPath(url)
    if (localPath) paths.add(normalizeAuthorizedLocalPath(localPath))
  }
  return paths
}

/**
 * Write the blank shell HTML to disk BEFORE registering it with the print
 * partition router so realpath normalization resolves the concrete file (P0).
 */
export const prepareAndRegisterPrintShell = async(input: {
  html: string
  htmlPath: string
  webContentsId: number
  router: Pick<PartitionRequestRouter, 'register'>
  mkdir: (dirPath: string) => Promise<unknown>
  writeFile: (filePath: string, content: string) => Promise<unknown>
  blockRemoteImages?: boolean
}): Promise<{
  articleHtml: string
  allowedPaths: Set<string>
  registration: ReturnType<PartitionRequestRouter['register']>
}> => {
  const allowedPaths = collectAuthorizedLocalPathsFromHtml(input.html)
  const { shellHtml, articleHtml } = buildBlankShellHtml(input.html)
  await input.mkdir(path.dirname(input.htmlPath))
  await input.writeFile(input.htmlPath, shellHtml)
  const registration = input.router.register(
    input.webContentsId,
    allowedPaths,
    input.htmlPath,
    { blockRemoteImages: input.blockRemoteImages }
  )
  return { articleHtml, allowedPaths, registration }
}
