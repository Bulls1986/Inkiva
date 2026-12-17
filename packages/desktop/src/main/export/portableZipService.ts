import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { extractMarkdownAssetReferences } from '../orphanImages/assetReferenceScanner'
import { buildMiniZip, type MiniZipEntry } from './miniZipWriter'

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

const sanitizeEntryBasename = (raw: string): string => {
  const base = path.win32.basename(raw.replace(/\\/g, '/'))
  const cleaned = base.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').trim()
  return cleaned || 'image'
}

const withHashSuffix = (name: string, hash: string): string => {
  const ext = path.extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  return `${stem}-${hash}${ext}`
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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
    const data = await fsPromises.readFile(realPath)
    totalUncompressed += data.length
    if (totalUncompressed > maxTotalBytes) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `Packaged images exceed the ${maxTotalBytes}-byte archive limit.`,
        imageCount: 0,
        skippedRemote,
        missingImages
      }
    }

    let entryName = `assets/${sanitizeEntryBasename(dest)}`
    if (usedNames.has(entryName)) {
      const hash = createHash('sha1').update(realPath).digest('hex').slice(0, 8)
      entryName = `assets/${withHashSuffix(path.basename(entryName), hash)}`
      let counter = 1
      while (usedNames.has(entryName)) {
        entryName = `assets/${withHashSuffix(
          path.basename(entryName, path.extname(entryName)),
          `${hash}${counter}`
        )}`
        counter += 1
      }
    }
    usedNames.add(entryName)
    imageEntries.push({ name: entryName, data, method: 'store' })
    replacements.push({ dest, entryName })
  }

  // 2. Rewrite local references to the flattened `./assets/<name>` layout.
  let rewritten = options.markdown
  for (const { dest, entryName } of replacements) {
    const boundaryAware = new RegExp(
      `(^|[\\s(=:"'\`<])(${escapeRegExp(dest)})(?=[\\s)\\]:"'\`>]|$)`,
      'g'
    )
    rewritten = rewritten.replace(boundaryAware, `$1./${entryName}`)
  }

  const markdownEntryName = options.markdownEntryName
    ? sanitizeEntryBasename(options.markdownEntryName)
    : deriveMarkdownEntryName(targetPath)

  // 3. Build the archive and land it atomically.
  const zip = buildMiniZip(
    [
      { name: markdownEntryName, data: Buffer.from(rewritten, 'utf8'), method: 'deflate' },
      ...imageEntries
    ],
    { maxOutputBytes: maxTotalBytes + 1024 * 1024 }
  )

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
