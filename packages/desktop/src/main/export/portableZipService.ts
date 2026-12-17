import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { extractMarkdownAssetReferences } from '../orphanImages/assetReferenceScanner'
import { buildMiniZip, MiniZipOverflowError, type MiniZipBuildResult, type MiniZipEntry } from './miniZipWriter'

/**
 * BL-014b: portable archive export — a standards-compliant `.zip` holding the
 * (rewritten) Markdown plus every locally referenced image, so the folder can
 * be double-clicked open anywhere with zero external dependencies.
 *
 * Security rails:
 * - zip-slip impossible: every image entry is flattened to `assets/<basename>`
 *   with a short content hash on basename collision;
 * - `realpath` + `stat.isFile()` guards against special files and broken links;
 * - per-image (50MB) and total (200MB) caps prevent OOM;
 * - remote `http(s)` images are never fetched (BL-057 privacy policy) and are
 *   reported as skipped; missing local images degrade to a reported list;
 * - the archive is written to a temp file and atomically renamed.
 */

export const PORTABLE_ZIP_MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const PORTABLE_ZIP_MAX_TOTAL_BYTES = 200 * 1024 * 1024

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

export type PortableZipErrorCode = 'limit-exceeded' | 'permission' | 'busy' | 'io-error' | 'unknown'

export interface PortableZipExportOptions {
  /** Latest Markdown content, including unsaved drafts. */
  markdown: string
  /** Absolute (or cwd-relative) path of the `.zip` target. */
  targetPath: string
  /** Source document directory used to resolve relative image paths. */
  baseDir?: string | null
  /** Entry name for the Markdown file inside the archive (default: derived from the target). */
  markdownEntryName?: string
  /** Test/injection override of the single-image cap. */
  maxImageBytes?: number
  /** Test/injection override of the total-archive cap. */
  maxTotalBytes?: number
}

export interface PortableZipExportResult {
  ok: boolean
  filePath?: string
  errorCode?: PortableZipErrorCode
  message?: string
  /** Number of local images packaged. */
  imageCount: number
  /** Remote `http(s)` destinations skipped without fetching. */
  skippedRemote: string[]
  /** Local destinations referenced but not found (or unresolvable) on disk. */
  missingImages: string[]
  sizeBytes?: number
}

const stripQueryAndHash = (value: string): string => {
  const withoutHash = value.split('#')[0] ?? value
  const qIndex = withoutHash.indexOf('?')
  return qIndex === -1 ? withoutHash : withoutHash.slice(0, qIndex)
}

const isRemoteHttpUrl = (src: string): boolean => /^https?:\/\//i.test(src.trim())

const isDataUri = (src: string): boolean => /^data:/i.test(src.trim())

const sanitizeEntryBasename = (raw: string, fallback = 'image'): string => {
  const base = path.win32.basename(raw.replace(/\\/g, '/'))
  const cleaned = base.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').trim()
  // `.` and `..` are valid filenames but invalid ZIP entry names; fall back
  // instead of letting buildMiniZip throw an uncaught InvalidZipEntryNameError.
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback
  return cleaned
}

const withHashSuffix = (stem: string, ext: string, suffix: string): string =>
  `${stem}-${suffix}${ext}`

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const isEscaped = (value: string, offset: number): boolean => {
  let slashes = 0
  for (let index = offset - 1; index >= 0 && value[index] === '\\'; index -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}

/**
 * Per-character protection mask aligned with `assetReferenceScanner`'s masking
 * semantics: fenced code blocks, indented code blocks and inline code spans
 * keep their literal paths — the portable-ZIP reference rewrite must not
 * touch examples inside them.
 */
const computeCodeProtectedMask = (markdown: string): Uint8Array => {
  const mask = new Uint8Array(markdown.length)
  const markRange = (start: number, end: number): void => {
    for (let index = start; index < end; index += 1) mask[index] = 1
  }

  // 1. Fence-delimited and indented code lines (line-based, like the scanner).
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

  // 2. Inline code spans (backtick runs), skipping already-protected regions.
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
    // An unterminated span protects the rest of the document, like the scanner.
    const end = closed ? close : markdown.length
    markRange(index, end)
    index = end
  }

  return mask
}

const resolveLocalPath = (dest: string, baseDir: string | null): string | null => {
  const trimmed = dest.trim()
  if (!trimmed || isRemoteHttpUrl(trimmed) || isDataUri(trimmed)) return null
  let candidate = trimmed
  if (/^file:\/\//i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate)
    } catch {
      return null
    }
  }
  const clean = stripQueryAndHash(candidate)
  if (!clean) return null
  if (path.isAbsolute(clean) || /^[a-zA-Z]:[\\/]/.test(clean) || clean.startsWith('\\\\')) {
    return path.resolve(clean)
  }
  if (baseDir) {
    return path.resolve(baseDir, clean)
  }
  return null
}

const mapWriteErrorCode = (err: NodeJS.ErrnoException): PortableZipErrorCode => {
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  if (err.code === 'EBUSY') return 'busy'
  return 'io-error'
}

const deriveMarkdownEntryName = (targetPath: string): string => {
  const base = path.basename(targetPath, path.extname(targetPath))
  return sanitizeEntryBasename(`${base}.md`)
}

export const exportPortableZip = async(
  options: PortableZipExportOptions
): Promise<PortableZipExportResult> => {
  const targetPath = path.resolve(options.targetPath)
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : null
  const maxImageBytes = options.maxImageBytes ?? PORTABLE_ZIP_MAX_IMAGE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? PORTABLE_ZIP_MAX_TOTAL_BYTES

  // 1. Scan referenced destinations (markdown syntax, reference defs and HTML tags).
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
  const replacements: Array<{ dest: string; entryName: string }> = []
  const imageEntries: MiniZipEntry[] = []
  const usedNames = new Set<string>()
  // The same physical file referenced via different path forms (pic.png,
  // ./pic.png, sub/../pic.png) is packaged exactly once, under one entry.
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

    const resolved = resolveLocalPath(dest, baseDir)
    if (!resolved) {
      missingImages.push(dest)
      continue
    }
    let realPath: string
    try {
      realPath = await fsPromises.realpath(resolved)
    } catch {
      missingImages.push(dest)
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
        imageCount: 0,
        skippedRemote,
        missingImages
      }
    }

    const existingEntry = entryByRealPath.get(realPath)
    if (existingEntry) {
      replacements.push({ dest, entryName: existingEntry })
      continue
    }

    // Check the archive budget before reading, so an oversized payload never
    // gets allocated into memory just to be rejected afterwards.
    if (totalUncompressed + stat.size > maxTotalBytes) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `Packaged images exceed the ${maxTotalBytes}-byte archive limit.`,
        imageCount: 0,
        skippedRemote,
        missingImages
      }
    }

    let data: Buffer
    try {
      data = await fsPromises.readFile(realPath)
    } catch {
      // TOCTOU: the file vanished or became unreadable between stat and read.
      missingImages.push(dest)
      continue
    }
    totalUncompressed += data.length

    // Derive the entry name from the query/hash-stripped destination so
    // `img/pic.png?v=1` lands as `assets/pic.png`, never `assets/pic.png_v=1`.
    const baseName = sanitizeEntryBasename(stripQueryAndHash(dest))
    let entryName = `assets/${baseName}`
    if (usedNames.has(entryName)) {
      const hash = createHash('sha1').update(realPath).digest('hex').slice(0, 8)
      const ext = path.extname(baseName)
      const stem = ext ? baseName.slice(0, -ext.length) : baseName
      let candidate = withHashSuffix(stem, ext, hash)
      let counter = 1
      while (usedNames.has(`assets/${candidate}`)) {
        candidate = withHashSuffix(stem, ext, `${hash}-${counter}`)
        counter += 1
      }
      entryName = `assets/${candidate}`
    }
    usedNames.add(entryName)
    entryByRealPath.set(realPath, entryName)
    imageEntries.push({ name: entryName, data, method: 'store' })
    replacements.push({ dest, entryName })
  }

  // 2. Rewrite local references to the flattened `./assets/<name>` layout.
  // One pass over the original text keeps every match offset valid for the
  // protection mask, and the callback replacement avoids JS `$` template
  // expansion when file names contain `$1`, `$&` and friends.
  let rewritten = options.markdown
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
    rewritten = options.markdown.replace(
      boundaryAware,
      (match: string, prefix: string, dest: string, offset: number) => {
        const destStart = offset + prefix.length
        if (protectedMask[destStart] === 1) return match
        const entryName = entryByDest.get(dest)
        return entryName ? `${prefix}./${entryName}` : match
      }
    )
  }

  const markdownEntryName = options.markdownEntryName
    ? sanitizeEntryBasename(options.markdownEntryName, 'document.md')
    : deriveMarkdownEntryName(targetPath)

  // 3. Build the archive and land it atomically.
  let zip: MiniZipBuildResult
  try {
    zip = buildMiniZip(
      [
        { name: markdownEntryName, data: Buffer.from(rewritten, 'utf8'), method: 'deflate' },
        ...imageEntries
      ],
      { maxOutputBytes: maxTotalBytes + 1024 * 1024 }
    )
  } catch (err) {
    // Converge build failures into the structured result contract instead of
    // letting them reject the promise at the UI boundary.
    if (err instanceof MiniZipOverflowError) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `The portable archive exceeds the ${maxTotalBytes}-byte limit.`,
        imageCount: imageEntries.length,
        skippedRemote,
        missingImages
      }
    }
    return {
      ok: false,
      errorCode: 'unknown',
      message: `Failed to build the archive: ${(err as Error).message}`,
      imageCount: imageEntries.length,
      skippedRemote,
      missingImages
    }
  }

  const tmpPath = path.join(
    path.dirname(targetPath),
    `.inkiva-portable-zip-${randomUUID()}.tmp`
  )
  try {
    await fsPromises.writeFile(tmpPath, zip.buffer)
    await fsPromises.rename(tmpPath, targetPath)
  } catch (err) {
    await fsPromises.rm(tmpPath, { force: true }).catch(() => undefined)
    const errorCode = mapWriteErrorCode(err as NodeJS.ErrnoException)
    return {
      ok: false,
      errorCode,
      message:
        errorCode === 'busy'
          ? 'The target file may be open in another program. Close it and try again, or pick another file name.'
          : `Failed to write the archive: ${(err as Error).message}`,
      imageCount: imageEntries.length,
      skippedRemote,
      missingImages
    }
  }

  const finalStat = await fsPromises.stat(targetPath).catch(() => null)
  return {
    ok: true,
    filePath: targetPath,
    sizeBytes: finalStat?.size,
    imageCount: imageEntries.length,
    skippedRemote,
    missingImages
  }
}
