import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { extractMarkdownAssetReferences } from '../orphanImages/assetReferenceScanner'
import type { MiniZipEntry } from './miniZipWriter'

export const ARCHIVE_DEFAULT_MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const ARCHIVE_DEFAULT_MAX_TOTAL_BYTES = 200 * 1024 * 1024

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif',
  '.ico'
])

export type AssetPackageErrorCode =
  | 'limit-exceeded'
  | 'permission'
  | 'busy'
  | 'io-error'
  | 'unknown'

export interface PackageMarkdownAssetsOptions {
  markdown: string
  baseDir?: string | null
  maxImageBytes?: number
  maxTotalBytes?: number
  /** Rewrite prefix before `assets/<name>`, e.g. `./` for portableZip or `` for TextBundle v2. */
  rewritePrefix?: string
  /**
   * When true, only relative local image references whose realpath stays inside
   * `realpath(baseDir)` are packaged; absolute paths and escaping paths are skipped.
   */
  requireRelativeWithinBaseDir?: boolean
}

export interface PackageMarkdownAssetsResult {
  ok: boolean
  errorCode?: AssetPackageErrorCode
  message?: string
  rewrittenMarkdown: string
  imageEntries: MiniZipEntry[]
  skippedRemote: string[]
  missingImages: string[]
  skippedOutOfBounds: string[]
}

export const stripQueryAndHash = (value: string): string => {
  const withoutHash = value.split('#')[0] ?? value
  const qIndex = withoutHash.indexOf('?')
  return qIndex === -1 ? withoutHash : withoutHash.slice(0, qIndex)
}

const isRemoteHttpUrl = (src: string): boolean => /^https?:\/\//i.test(src.trim())

const isDataUri = (src: string): boolean => /^data:/i.test(src.trim())

export const sanitizeArchiveEntryBasename = (raw: string, fallback = 'image'): string => {
  const base = path.win32.basename(raw.replace(/\\/g, '/'))
  const cleaned = base.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback
  return cleaned
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const isEscaped = (value: string, offset: number): boolean => {
  let slashes = 0
  for (let index = offset - 1; index >= 0 && value[index] === '\\'; index -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}

export const isPathWithinRoot = (candidateRealPath: string, rootRealPath: string): boolean => {
  const rel = path.relative(rootRealPath, candidateRealPath)
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

const computeCodeProtectedMask = (markdown: string): Uint8Array => {
  const mask = new Uint8Array(markdown.length)
  const markRange = (start: number, end: number): void => {
    for (let index = start; index < end; index += 1) mask[index] = 1
  }

  const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
  let openFence: { marker: string; length: number } | null = null
  let lineStart = 0
  while (lineStart <= markdown.length) {
    const newline = markdown.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? markdown.length : newline
    const line = markdown.slice(lineStart, lineEnd)
    const fence = FENCE_RE.exec(line)
    if (!openFence && fence) {
      openFence = { marker: fence[1][0], length: fence[1].length }
      markRange(lineStart, lineEnd)
    } else if (openFence) {
      markRange(lineStart, lineEnd)
      const closing = new RegExp(
        `^ {0,3}${openFence.marker}{${openFence.length},}\\s*$`
      ).test(line)
      if (closing) openFence = null
    } else if (/^(?: {4}|\t)/.test(line)) {
      markRange(lineStart, lineEnd)
    }
    if (newline === -1) break
    lineStart = newline + 1
  }

  let index = 0
  while (index < markdown.length) {
    if (mask[index] === 1 || markdown[index] !== '`' || isEscaped(markdown, index)) {
      index += 1
      continue
    }
    let length = 1
    while (markdown[index + length] === '`') length += 1
    let close = index + length
    let closed = false
    while (close < markdown.length) {
      if (
        markdown[close] === '`' &&
        markdown.slice(close, close + length) === '`'.repeat(length) &&
        !isEscaped(markdown, close)
      ) {
        close += length
        closed = true
        break
      }
      close += 1
    }
    const end = closed ? close : markdown.length
    markRange(index, end)
    index = end
  }

  return mask
}

const isAbsoluteOrSchemePath = (clean: string): boolean =>
  path.isAbsolute(clean) ||
  /^[a-zA-Z]:[\\/]/.test(clean) ||
  clean.startsWith('\\\\') ||
  /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean)

const resolveLocalPath = (
  dest: string,
  baseDir: string | null,
  requireRelativeWithinBaseDir: boolean
): { path: string | null; outOfBounds: boolean } => {
  const trimmed = dest.trim()
  if (!trimmed || isRemoteHttpUrl(trimmed) || isDataUri(trimmed)) {
    return { path: null, outOfBounds: false }
  }

  if (requireRelativeWithinBaseDir && /^file:\/\//i.test(trimmed)) {
    return { path: null, outOfBounds: true }
  }

  const isFileUrl = /^file:\/\//i.test(trimmed)
  let candidate = trimmed
  if (isFileUrl) {
    try {
      candidate = fileURLToPath(candidate)
    } catch {
      return { path: null, outOfBounds: false }
    }
  }

  const rawClean = stripQueryAndHash(candidate)
  if (!rawClean) return { path: null, outOfBounds: false }
  let clean = rawClean
  if (!isFileUrl) {
    try {
      clean = decodeURIComponent(rawClean)
    } catch {
      clean = rawClean
    }
  }
  if (clean.includes('\u0000')) {
    return { path: null, outOfBounds: requireRelativeWithinBaseDir }
  }

  if (isAbsoluteOrSchemePath(clean)) {
    if (requireRelativeWithinBaseDir) {
      return { path: null, outOfBounds: true }
    }
    return { path: path.resolve(clean), outOfBounds: false }
  }

  if (!baseDir) {
    return { path: null, outOfBounds: false }
  }

  const resolved = path.resolve(baseDir, clean)
  if (requireRelativeWithinBaseDir && !isPathWithinRoot(resolved, baseDir)) {
    return { path: null, outOfBounds: true }
  }
  return { path: resolved, outOfBounds: false }
}

export const packageMarkdownAssets = async(
  options: PackageMarkdownAssetsOptions
): Promise<PackageMarkdownAssetsResult> => {
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : null
  const realBaseDir = baseDir
    ? await fsPromises.realpath(baseDir).catch(() => baseDir)
    : null
  const maxImageBytes = options.maxImageBytes ?? ARCHIVE_DEFAULT_MAX_IMAGE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? ARCHIVE_DEFAULT_MAX_TOTAL_BYTES
  const rewritePrefix = options.rewritePrefix ?? './'
  const strictRelative = options.requireRelativeWithinBaseDir === true

  const { staticDestinations } = extractMarkdownAssetReferences(options.markdown)
  const uniqueDests: string[] = []
  const seen = new Set<string>()
  for (const dest of staticDestinations) {
    const trimmed = dest.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    uniqueDests.push(trimmed)
  }

  const skippedRemote: string[] = []
  const missingImages: string[] = []
  const skippedOutOfBounds: string[] = []
  const replacements: Array<{ dest: string; entryName: string }> = []
  const imageEntries: MiniZipEntry[] = []
  const usedNames = new Set<string>()
  const entryByRealPath = new Map<string, string>()
  let totalUncompressed = 0

  for (const dest of uniqueDests) {
    if (isRemoteHttpUrl(dest)) {
      skippedRemote.push(dest)
      continue
    }
    if (isDataUri(dest)) continue
    const ext = path.extname(stripQueryAndHash(dest)).toLowerCase()
    if (!IMAGE_EXTENSIONS.has(ext)) continue

    const resolved = resolveLocalPath(dest, baseDir, strictRelative)
    if (resolved.outOfBounds) {
      skippedOutOfBounds.push(dest)
      continue
    }
    if (!resolved.path) {
      missingImages.push(dest)
      continue
    }

    let realPath: string
    try {
      realPath = await fsPromises.realpath(resolved.path)
    } catch {
      missingImages.push(dest)
      continue
    }

    if (strictRelative && realBaseDir && !isPathWithinRoot(realPath, realBaseDir)) {
      skippedOutOfBounds.push(dest)
      continue
    }

    const stat = await fsPromises.stat(realPath).catch(() => null)
    if (!stat || !stat.isFile()) {
      missingImages.push(dest)
      continue
    }
    if (stat.size > maxImageBytes) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `Image "${dest}" is ${stat.size} bytes, exceeding the ${maxImageBytes}-byte per-image limit.`,
        rewrittenMarkdown: options.markdown,
        imageEntries: [],
        skippedRemote,
        missingImages,
        skippedOutOfBounds
      }
    }

    const existingEntry = entryByRealPath.get(realPath)
    if (existingEntry) {
      replacements.push({ dest, entryName: existingEntry })
      continue
    }

    if (totalUncompressed + stat.size > maxTotalBytes) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `Packaged images exceed the ${maxTotalBytes}-byte archive limit.`,
        rewrittenMarkdown: options.markdown,
        imageEntries: [],
        skippedRemote,
        missingImages,
        skippedOutOfBounds
      }
    }

    let data: Buffer
    try {
      data = await fsPromises.readFile(realPath)
    } catch {
      missingImages.push(dest)
      continue
    }
    totalUncompressed += data.length

    const baseName = sanitizeArchiveEntryBasename(stripQueryAndHash(dest))
    let entryName = `assets/${baseName}`
    if (usedNames.has(entryName)) {
      const hash = createHash('sha1').update(realPath).digest('hex').slice(0, 8)
      const extName = path.extname(baseName)
      const stem = extName ? baseName.slice(0, -extName.length) : baseName
      let candidate = `${stem}-${hash}${extName}`
      let counter = 1
      while (usedNames.has(`assets/${candidate}`)) {
        candidate = `${stem}-${hash}-${counter}${extName}`
        counter += 1
      }
      entryName = `assets/${candidate}`
    }
    usedNames.add(entryName)
    entryByRealPath.set(realPath, entryName)
    imageEntries.push({ name: entryName, data, method: 'store' })
    replacements.push({ dest, entryName })
  }

  let rewrittenMarkdown = options.markdown
  if (replacements.length > 0) {
    const protectedMask = computeCodeProtectedMask(options.markdown)
    const entryByDest = new Map(
      replacements.map(({ dest, entryName }) => [dest, entryName] as const)
    )
    const boundaryAware = new RegExp(
      `(^|[\\s(=:"'\`<])(${replacements
        .map(({ dest }) => escapeRegExp(dest))
        .join('|')})(?=[\\s)\\]:"'\`>]|$)`,
      'g'
    )
    rewrittenMarkdown = options.markdown.replace(
      boundaryAware,
      (match: string, prefix: string, dest: string, offset: number) => {
        const destStart = offset + prefix.length
        if (protectedMask[destStart] === 1) return match
        const entryName = entryByDest.get(dest)
        return entryName ? `${prefix}${rewritePrefix}${entryName}` : match
      }
    )
  }

  return {
    ok: true,
    rewrittenMarkdown,
    imageEntries,
    skippedRemote,
    missingImages,
    skippedOutOfBounds
  }
}
