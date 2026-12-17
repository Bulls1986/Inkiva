import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import type { TextBundleErrorCode, TextBundleImportResult } from '@shared/types/textBundle'
import {
  ARCHIVE_DEFAULT_MAX_IMAGE_BYTES,
  ARCHIVE_DEFAULT_MAX_TOTAL_BYTES,
  isPathWithinRoot,
  packageMarkdownAssets,
  sanitizeArchiveEntryBasename
} from './markdownAssetPackager'
import {
  assertSafeArchiveRelativePath,
  parseMiniZip,
  UnsafeZipSymlinkError,
  ZipFormatError,
  ZipLimitExceededError
} from './miniZipReader'
import {
  buildMiniZip,
  InvalidZipEntryNameError,
  MiniZipOverflowError
} from './miniZipWriter'

export const TEXTBUNDLE_VERSION = 2
export const TEXTBUNDLE_TYPE_MARKDOWN = 'net.daringfireball.markdown'
export const TEXTBUNDLE_CREATOR_ID = 'app.inkiva.desktop'

export type TextBundleExportErrorCode =
  | 'limit-exceeded'
  | 'permission'
  | 'busy'
  | 'io-error'
  | 'unknown'

export interface TextBundleExportOptions {
  markdown: string
  targetPath: string
  baseDir?: string | null
  maxImageBytes?: number
  maxTotalBytes?: number
}

export interface TextBundleExportResult {
  ok: boolean
  filePath?: string
  errorCode?: TextBundleExportErrorCode
  message?: string
  imageCount: number
  skippedRemote: string[]
  missingImages: string[]
  skippedOutOfBounds: string[]
  sizeBytes?: number
}

export interface TextBundleImportOptions {
  sourcePath: string
  outputParentDir?: string
  outputDir?: string
  maxEntryBytes?: number
  maxTotalBytes?: number
}

interface BundleFileEntry {
  name: string
  data: Buffer
}

const buildInfoJsonBuffer = (): Buffer =>
  Buffer.from(
    JSON.stringify(
      {
        version: TEXTBUNDLE_VERSION,
        type: TEXTBUNDLE_TYPE_MARKDOWN,
        transient: false,
        creatorIdentifier: TEXTBUNDLE_CREATOR_ID
      },
      null,
      2
    ) + '\n',
    'utf8'
  )

const mapWriteErrorCode = (err: NodeJS.ErrnoException): TextBundleExportErrorCode => {
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  if (err.code === 'EBUSY') return 'busy'
  return 'io-error'
}

const mapImportFsErrorCode = (err: NodeJS.ErrnoException): TextBundleErrorCode => {
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission'
  return 'io-error'
}

export const exportTextBundle = async(
  options: TextBundleExportOptions
): Promise<TextBundleExportResult> => {
  const targetPath = path.resolve(options.targetPath)
  const maxTotalBytes = options.maxTotalBytes ?? ARCHIVE_DEFAULT_MAX_TOTAL_BYTES

  const packaged = await packageMarkdownAssets({
    markdown: options.markdown,
    baseDir: options.baseDir,
    maxImageBytes: options.maxImageBytes ?? ARCHIVE_DEFAULT_MAX_IMAGE_BYTES,
    maxTotalBytes,
    rewritePrefix: '',
    requireRelativeWithinBaseDir: true
  })

  if (!packaged.ok) {
    return {
      ok: false,
      errorCode: packaged.errorCode ?? 'unknown',
      message: packaged.message,
      imageCount: 0,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages,
      skippedOutOfBounds: packaged.skippedOutOfBounds
    }
  }

  const parentDir = path.dirname(targetPath)
  const stagingDir = path.join(parentDir, `.inkiva-textbundle-${randomUUID()}.tmp`)
  const backupDir = path.join(parentDir, `.inkiva-textbundle-bak-${randomUUID()}`)
  const infoBuffer = buildInfoJsonBuffer()
  const markdownBuffer = Buffer.from(packaged.rewrittenMarkdown, 'utf8')

  let sizeBytes = infoBuffer.length + markdownBuffer.length
  for (const asset of packaged.imageEntries) {
    sizeBytes += asset.data.length
  }

  try {
    await fsPromises.mkdir(stagingDir, { recursive: true })
    await fsPromises.mkdir(path.join(stagingDir, 'assets'), { recursive: true })
    await fsPromises.writeFile(path.join(stagingDir, 'info.json'), infoBuffer)
    await fsPromises.writeFile(path.join(stagingDir, 'text.markdown'), markdownBuffer)

    for (const asset of packaged.imageEntries) {
      const cleanRel = assertSafeArchiveRelativePath(asset.name)
      const destPath = path.join(stagingDir, ...cleanRel.split('/'))
      await fsPromises.mkdir(path.dirname(destPath), { recursive: true })
      await fsPromises.writeFile(destPath, asset.data)
    }

    const existingStat = await fsPromises.lstat(targetPath).catch(() => null)
    if (existingStat) {
      await fsPromises.rename(targetPath, backupDir)
      try {
        await fsPromises.rename(stagingDir, targetPath)
      } catch (err) {
        await fsPromises.rename(backupDir, targetPath).catch(() => undefined)
        throw err
      }
      await fsPromises.rm(backupDir, { recursive: true, force: true }).catch(() => undefined)
    } else {
      await fsPromises.rename(stagingDir, targetPath)
    }
  } catch (err) {
    await fsPromises.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    const errorCode = mapWriteErrorCode(err as NodeJS.ErrnoException)
    return {
      ok: false,
      errorCode,
      message: `Failed to write TextBundle: ${(err as Error).message}`,
      imageCount: packaged.imageEntries.length,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages,
      skippedOutOfBounds: packaged.skippedOutOfBounds
    }
  }

  return {
    ok: true,
    filePath: targetPath,
    sizeBytes,
    imageCount: packaged.imageEntries.length,
    skippedRemote: packaged.skippedRemote,
    missingImages: packaged.missingImages,
    skippedOutOfBounds: packaged.skippedOutOfBounds
  }
}

export const exportTextPack = async(
  options: TextBundleExportOptions
): Promise<TextBundleExportResult> => {
  const targetPath = path.resolve(options.targetPath)
  const maxTotalBytes = options.maxTotalBytes ?? ARCHIVE_DEFAULT_MAX_TOTAL_BYTES

  const packaged = await packageMarkdownAssets({
    markdown: options.markdown,
    baseDir: options.baseDir,
    maxImageBytes: options.maxImageBytes ?? ARCHIVE_DEFAULT_MAX_IMAGE_BYTES,
    maxTotalBytes,
    rewritePrefix: '',
    requireRelativeWithinBaseDir: true
  })

  if (!packaged.ok) {
    return {
      ok: false,
      errorCode: packaged.errorCode ?? 'unknown',
      message: packaged.message,
      imageCount: 0,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages,
      skippedOutOfBounds: packaged.skippedOutOfBounds
    }
  }

  let zipBuffer: Buffer
  try {
    const zip = buildMiniZip(
      [
        { name: 'info.json', data: buildInfoJsonBuffer(), method: 'deflate' },
        {
          name: 'text.markdown',
          data: Buffer.from(packaged.rewrittenMarkdown, 'utf8'),
          method: 'deflate'
        },
        ...packaged.imageEntries
      ],
      { maxOutputBytes: maxTotalBytes + 1024 * 1024 }
    )
    zipBuffer = zip.buffer
  } catch (err) {
    if (err instanceof MiniZipOverflowError) {
      return {
        ok: false,
        errorCode: 'limit-exceeded',
        message: `TextPack archive exceeds the ${maxTotalBytes}-byte limit.`,
        imageCount: packaged.imageEntries.length,
        skippedRemote: packaged.skippedRemote,
        missingImages: packaged.missingImages,
        skippedOutOfBounds: packaged.skippedOutOfBounds
      }
    }
    return {
      ok: false,
      errorCode: 'unknown',
      message: `Failed to build TextPack archive: ${(err as Error).message}`,
      imageCount: packaged.imageEntries.length,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages,
      skippedOutOfBounds: packaged.skippedOutOfBounds
    }
  }

  const tmpPath = path.join(path.dirname(targetPath), `.inkiva-textpack-${randomUUID()}.tmp`)
  try {
    await fsPromises.writeFile(tmpPath, zipBuffer)
    await fsPromises.rename(tmpPath, targetPath)
  } catch (err) {
    await fsPromises.rm(tmpPath, { force: true }).catch(() => undefined)
    const errorCode = mapWriteErrorCode(err as NodeJS.ErrnoException)
    return {
      ok: false,
      errorCode,
      message: `Failed to write TextPack archive: ${(err as Error).message}`,
      imageCount: packaged.imageEntries.length,
      skippedRemote: packaged.skippedRemote,
      missingImages: packaged.missingImages,
      skippedOutOfBounds: packaged.skippedOutOfBounds
    }
  }

  const finalStat = await fsPromises.stat(targetPath).catch(() => null)
  return {
    ok: true,
    filePath: targetPath,
    sizeBytes: finalStat?.size ?? zipBuffer.length,
    imageCount: packaged.imageEntries.length,
    skippedRemote: packaged.skippedRemote,
    missingImages: packaged.missingImages,
    skippedOutOfBounds: packaged.skippedOutOfBounds
  }
}

const collectDirectoryBundleEntries = async(
  bundleDir: string,
  maxEntryBytes: number,
  maxTotalBytes: number
): Promise<BundleFileEntry[]> => {
  const bundleLstat = await fsPromises.lstat(bundleDir)
  if (bundleLstat.isSymbolicLink()) {
    throw new UnsafeZipSymlinkError(bundleDir)
  }
  if (!bundleLstat.isDirectory()) {
    throw new ZipFormatError('TextBundle path is not a directory.')
  }

  const bundleRealRoot = await fsPromises.realpath(bundleDir)
  const files: BundleFileEntry[] = []
  let totalBytes = 0

  const walk = async(currentDir: string, relPrefix: string): Promise<void> => {
    const dirEntries = await fsPromises.readdir(currentDir, { withFileTypes: false })
    for (const entryName of dirEntries) {
      if (entryName.includes('\u0000') || entryName === '.' || entryName === '..') {
        throw new InvalidZipEntryNameError(entryName)
      }
      const absPath = path.join(currentDir, entryName)
      const relPosix = relPrefix ? `${relPrefix}/${entryName}` : entryName
      const st = await fsPromises.lstat(absPath)
      if (st.isSymbolicLink()) {
        throw new UnsafeZipSymlinkError(relPosix)
      }
      const realEntryPath = await fsPromises.realpath(absPath)
      if (!isPathWithinRoot(realEntryPath, bundleRealRoot)) {
        throw new InvalidZipEntryNameError(relPosix)
      }

      if (st.isDirectory()) {
        await walk(absPath, relPosix)
      } else if (st.isFile()) {
        if (st.size > maxEntryBytes) {
          throw new ZipLimitExceededError(
            `Bundle entry "${relPosix}" exceeds the ${maxEntryBytes}-byte limit.`
          )
        }
        if (totalBytes + st.size > maxTotalBytes) {
          throw new ZipLimitExceededError(
            `Bundle exceeds the ${maxTotalBytes}-byte total limit.`
          )
        }
        const safeRel = assertSafeArchiveRelativePath(relPosix)
        const data = await fsPromises.readFile(realEntryPath)
        totalBytes += data.length
        files.push({ name: safeRel, data })
      }
    }
  }

  await walk(bundleDir, '')
  return files
}

const unwrapSingleBundleRoot = (entries: BundleFileEntry[]): BundleFileEntry[] => {
  const hasRootInfo = entries.some((entry) => entry.name === 'info.json')
  if (hasRootInfo || entries.length === 0) return entries

  const firstSlash = entries[0].name.indexOf('/')
  if (firstSlash <= 0) return entries
  const prefix = entries[0].name.slice(0, firstSlash + 1)
  if (!entries.every((entry) => entry.name.startsWith(prefix))) return entries
  if (!entries.some((entry) => entry.name === `${prefix}info.json`)) return entries

  return entries
    .map((entry) => ({
      name: entry.name.slice(prefix.length),
      data: entry.data
    }))
    .filter((entry) => entry.name.length > 0)
}

const validateInfoJson = (raw: Buffer | undefined): void => {
  if (!raw) {
    throw new ZipFormatError('Missing required TextBundle info.json manifest.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new ZipFormatError('Malformed TextBundle info.json manifest.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ZipFormatError('TextBundle info.json must be a JSON object.')
  }
  const info = parsed as Record<string, unknown>
  if (info.version !== 1 && info.version !== 2) {
    throw new ZipFormatError(`Unsupported TextBundle version: ${String(info.version)}`)
  }
  if (
    typeof info.type === 'string' &&
    info.type.length > 0 &&
    !/markdown|plain-text/i.test(info.type)
  ) {
    throw new ZipFormatError(`Unsupported TextBundle document type: ${info.type}`)
  }
}

const findPrimaryTextEntry = (entries: BundleFileEntry[]): BundleFileEntry => {
  const preferred = ['text.markdown', 'text.md', 'text.txt']
  for (const name of preferred) {
    const match = entries.find((entry) => entry.name === name)
    if (match) return match
  }
  const anyText = entries.find((entry) => /^text\.[^/]+$/i.test(entry.name))
  if (anyText) return anyText
  throw new ZipFormatError('Missing text.markdown inside TextBundle archive.')
}

const allocateUniqueOutputDir = async(parentDir: string, stem: string): Promise<string> => {
  const safeStem = sanitizeArchiveEntryBasename(stem, 'Imported Note')
  let candidate = path.join(parentDir, safeStem)
  let counter = 1
  while (await fsPromises.lstat(candidate).then(() => true, () => false)) {
    candidate = path.join(parentDir, `${safeStem}-${counter}`)
    counter += 1
  }
  return candidate
}

const sanitizeBundleAssetSubpath = (assetPath: string): string => {
  const segments = assertSafeArchiveRelativePath(assetPath).split('/')
  if (segments[0] !== 'assets' || segments.length < 2) {
    throw new InvalidZipEntryNameError(assetPath)
  }
  const safeSegments = segments.map((seg) => sanitizeArchiveEntryBasename(seg))
  return safeSegments.join('/')
}

export const importTextBundleOrTextPack = async(
  options: TextBundleImportOptions
): Promise<TextBundleImportResult> => {
  const sourcePath = path.resolve(options.sourcePath)
  const maxEntryBytes = options.maxEntryBytes ?? ARCHIVE_DEFAULT_MAX_IMAGE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? ARCHIVE_DEFAULT_MAX_TOTAL_BYTES

  let rawEntries: BundleFileEntry[]
  try {
    const stat = await fsPromises.lstat(sourcePath)
    if (stat.isSymbolicLink()) {
      return {
        ok: false,
        sourcePath,
        imageCount: 0,
        errorCode: 'symlink-blocked',
        message: 'Symbolic link bundles are rejected for security reasons.'
      }
    }
    if (stat.isDirectory()) {
      rawEntries = await collectDirectoryBundleEntries(sourcePath, maxEntryBytes, maxTotalBytes)
    } else if (stat.isFile()) {
      if (stat.size > maxTotalBytes + 2 * 1024 * 1024) {
        return {
          ok: false,
          sourcePath,
          imageCount: 0,
          errorCode: 'limit-exceeded',
          message: `TextPack file exceeds maximum allowed size (${maxTotalBytes} bytes).`
        }
      }
      const zipBuffer = await fsPromises.readFile(sourcePath)
      rawEntries = parseMiniZip(zipBuffer, { maxEntryBytes, maxTotalBytes })
        .filter((entry) => !entry.isDirectory)
        .map((entry) => ({ name: entry.name, data: entry.data }))
    } else {
      return {
        ok: false,
        sourcePath,
        imageCount: 0,
        errorCode: 'invalid-bundle',
        message: 'Selected path is neither a .textbundle directory nor a .textpack file.'
      }
    }

    const entries = unwrapSingleBundleRoot(rawEntries)
    const infoEntry = entries.find((entry) => entry.name === 'info.json')
    validateInfoJson(infoEntry?.data)
    const textEntry = findPrimaryTextEntry(entries)

    const assetEntries: Array<{ relPath: string; data: Buffer }> = []
    for (const entry of entries) {
      if (entry.name === 'info.json' || entry.name === textEntry.name) continue
      if (entry.name.startsWith('assets/')) {
        const cleanAssetRel = sanitizeBundleAssetSubpath(entry.name)
        assetEntries.push({ relPath: cleanAssetRel, data: entry.data })
      }
    }

    const stem = path.basename(sourcePath, path.extname(sourcePath)) || 'Imported Note'
    const safeStem = sanitizeArchiveEntryBasename(stem, 'Imported Note')
    const targetOutputDir = options.outputDir
      ? path.resolve(options.outputDir)
      : await allocateUniqueOutputDir(
        options.outputParentDir ? path.resolve(options.outputParentDir) : path.dirname(sourcePath),
        safeStem
      )

    const targetParent = path.dirname(targetOutputDir)
    const stagingDir = path.join(targetParent, `.inkiva-textbundle-import-${randomUUID()}.tmp`)
    const markdownFilename = `${safeStem}.md`

    try {
      await fsPromises.mkdir(stagingDir, { recursive: true })
      const stagingReal = await fsPromises.realpath(stagingDir)

      for (const asset of assetEntries) {
        const destFile = path.join(stagingReal, ...asset.relPath.split('/'))
        if (!isPathWithinRoot(destFile, stagingReal)) {
          throw new InvalidZipEntryNameError(asset.relPath)
        }
        await fsPromises.mkdir(path.dirname(destFile), { recursive: true })
        await fsPromises.writeFile(destFile, asset.data)
      }

      const mdDest = path.join(stagingReal, markdownFilename)
      await fsPromises.writeFile(mdDest, textEntry.data)
      await fsPromises.mkdir(targetParent, { recursive: true })
      await fsPromises.rename(stagingDir, targetOutputDir)
    } catch (err) {
      await fsPromises.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
      throw err
    }

    return {
      ok: true,
      sourcePath,
      outputDir: targetOutputDir,
      markdownPath: path.join(targetOutputDir, markdownFilename),
      imageCount: assetEntries.length
    }
  } catch (err) {
    if (err instanceof InvalidZipEntryNameError) {
      return {
        ok: false,
        sourcePath,
        imageCount: 0,
        errorCode: 'unsafe-path',
        message: err.message
      }
    }
    if (err instanceof UnsafeZipSymlinkError) {
      return {
        ok: false,
        sourcePath,
        imageCount: 0,
        errorCode: 'symlink-blocked',
        message: err.message
      }
    }
    if (err instanceof ZipLimitExceededError) {
      return {
        ok: false,
        sourcePath,
        imageCount: 0,
        errorCode: 'limit-exceeded',
        message: err.message
      }
    }
    if (err instanceof ZipFormatError) {
      return {
        ok: false,
        sourcePath,
        imageCount: 0,
        errorCode: 'invalid-bundle',
        message: err.message
      }
    }
    return {
      ok: false,
      sourcePath,
      imageCount: 0,
      errorCode: mapImportFsErrorCode(err as NodeJS.ErrnoException),
      message: err instanceof Error ? err.message : String(err)
    }
  }
}
