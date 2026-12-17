import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import {
  ARCHIVE_DEFAULT_MAX_IMAGE_BYTES,
  ARCHIVE_DEFAULT_MAX_TOTAL_BYTES,
  packageMarkdownAssets,
  sanitizeArchiveEntryBasename
} from './markdownAssetPackager'
import { buildMiniZip, MiniZipOverflowError, type MiniZipBuildResult } from './miniZipWriter'

/**
 * BL-014b: portable archive export — a standards-compliant `.zip` holding the
 * (rewritten) Markdown plus every locally referenced image, so the folder can
 * be double-clicked open anywhere with zero external dependencies.
 */

export const PORTABLE_ZIP_MAX_IMAGE_BYTES = ARCHIVE_DEFAULT_MAX_IMAGE_BYTES
export const PORTABLE_ZIP_MAX_TOTAL_BYTES = ARCHIVE_DEFAULT_MAX_TOTAL_BYTES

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

const mapWriteErrorCode = (err: NodeJS.ErrnoException): PortableZipErrorCode => {
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  if (err.code === 'EBUSY') return 'busy'
  return 'io-error'
}

const deriveMarkdownEntryName = (targetPath: string): string => {
  const base = path.basename(targetPath, path.extname(targetPath))
  return sanitizeArchiveEntryBasename(`${base}.md`)
}

export const exportPortableZip = async(
  options: PortableZipExportOptions
): Promise<PortableZipExportResult> => {
  const targetPath = path.resolve(options.targetPath)
  const maxTotalBytes = options.maxTotalBytes ?? PORTABLE_ZIP_MAX_TOTAL_BYTES

  const packaged = await packageMarkdownAssets({
    markdown: options.markdown,
    baseDir: options.baseDir,
    maxImageBytes: options.maxImageBytes ?? PORTABLE_ZIP_MAX_IMAGE_BYTES,
    maxTotalBytes,
    rewritePrefix: './',
    requireRelativeWithinBaseDir: false
  })

  if (!packaged.ok) {
    return {
      ok: false,
      errorCode: packaged.errorCode ?? 'unknown',
      message: packaged.message,
      imageCount: 0,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages
    }
  }

  const markdownEntryName = options.markdownEntryName
    ? sanitizeArchiveEntryBasename(options.markdownEntryName, 'document.md')
    : deriveMarkdownEntryName(targetPath)

  let zip: MiniZipBuildResult
  try {
    zip = buildMiniZip(
      [
        {
          name: markdownEntryName,
          data: Buffer.from(packaged.rewrittenMarkdown, 'utf8'),
          method: 'deflate'
        },
        ...packaged.imageEntries
      ],
      { maxOutputBytes: maxTotalBytes + 1024 * 1024 }
    )
  } catch (err) {
    if (err instanceof MiniZipOverflowError) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `The portable archive exceeds the ${maxTotalBytes}-byte limit.`,
        imageCount: packaged.imageEntries.length,
        skippedRemote: packaged.skippedRemote,
        missingImages: packaged.missingImages
      }
    }
    return {
      ok: false,
      errorCode: 'unknown',
      message: `Failed to build the archive: ${(err as Error).message}`,
      imageCount: packaged.imageEntries.length,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages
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
      imageCount: packaged.imageEntries.length,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages
    }
  }

  const finalStat = await fsPromises.stat(targetPath).catch(() => null)
  return {
    ok: true,
    filePath: targetPath,
    sizeBytes: finalStat?.size,
    imageCount: packaged.imageEntries.length,
    skippedRemote: packaged.skippedRemote,
    missingImages: packaged.missingImages
  }
}
