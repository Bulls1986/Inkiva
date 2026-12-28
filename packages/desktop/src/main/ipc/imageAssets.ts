import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'fs-extra'
import { dialog, ipcMain } from 'electron'
import { sanitizeImageBaseName, sanitizeImageExtension } from '../../shared/imageNaming'
import {
  IMAGE_ASSETS_CHANNELS,
  type CheckImageTargetExistsRequest,
  type CheckImageTargetExistsResult,
  type CheckMissingLocalImagesRequest,
  type CheckMissingLocalImagesResult,
  type CleanupStaleTempImagesRequest,
  type CleanupStaleTempImagesResult,
  type CleanupTempImagesRequest,
  type CleanupTempImagesResult,
  type CopyMatchedImageRequest,
  type CopyMatchedImageResult,
  type DeleteCreatedAssetCopyRequest,
  type DeleteCreatedAssetCopyResult,
  type MigrateTempImagesRequest,
  type MigrateTempImagesResult,
  type MigratedTempImageItem,
  type MissingImageMatchResult,
  type SaveImageToTempRequest,
  type SaveImageToTempResult,
  type ScanFolderMissingImagesRequest,
  type ScanFolderMissingImagesResult
} from '@shared/types/imageAssets'
import { copyImageUniqueToDir, saveImageUniqueToDir } from './imageFileOperations'

const SAFE_TAB_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/
const DEFAULT_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i
const MAX_SCAN_DEPTH = 3
const MAX_SCAN_FILES = 5000
const MAX_COLLISION_ATTEMPTS = 10_000
const WINDOWS_ABS_RE = /^[a-zA-Z]:[\\/]/

export interface ImageAssetsContext {
  userDataPath: string
  globalImageFolder: string
}

const currentContext: ImageAssetsContext = {
  userDataPath: '',
  globalImageFolder: ''
}

export const setImageAssetsContext = (ctx: {
  getUserDataPath: () => string
  getGlobalImageFolder: () => string
}): void => {
  Object.defineProperty(currentContext, 'userDataPath', {
    get: ctx.getUserDataPath,
    configurable: true,
    enumerable: true
  })
  Object.defineProperty(currentContext, 'globalImageFolder', {
    get: ctx.getGlobalImageFolder,
    configurable: true,
    enumerable: true
  })
}

const isValidTabId = (tabId: unknown): tabId is string =>
  typeof tabId === 'string' && SAFE_TAB_ID_RE.test(tabId)

const isStrictlyInside = (rootReal: string, targetPath: string): boolean => {
  const rel = path.relative(rootReal, targetPath)
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  )
}

const sanitizeRelativeAssetDir = (rawDirName?: string): string => {
  const cleaned = (rawDirName || 'assets')
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/')
  return cleaned || 'assets'
}

const resolveTempRoot = (userDataPath: string): string =>
  path.join(path.resolve(userDataPath), 'temp-images')

const resolveSafeTabTempDir = (
  userDataPath: string,
  tabInstanceId: string
): { tempRoot: string; tabDir: string } | null => {
  if (!userDataPath || !isValidTabId(tabInstanceId)) return null
  const tempRoot = resolveTempRoot(userDataPath)
  const tabDir = path.resolve(tempRoot, tabInstanceId)
  if (path.dirname(tabDir) !== tempRoot || !isStrictlyInside(tempRoot, tabDir)) {
    return null
  }
  return { tempRoot, tabDir }
}

const formatRelativeMarkdownSrc = (relDir: string, fileName: string): string => {
  const normalized = sanitizeRelativeAssetDir(relDir)
  return `./${normalized}/${fileName}`
}

const resolveLocalMediaCandidatePath = (
  rawSrc: string,
  documentPath: string | null
): string | null => {
  let trimmed = (rawSrc || '').trim()
  if (!trimmed) return null
  if (/^(?:https?:|data:|blob:|mailto:|javascript:|vbscript:)/i.test(trimmed)) {
    return null
  }

  // Strip query string / fragment cache-busters
  const hashIdx = trimmed.indexOf('#')
  if (hashIdx !== -1) trimmed = trimmed.slice(0, hashIdx)
  const qIdx = trimmed.indexOf('?')
  if (qIdx !== -1) trimmed = trimmed.slice(0, qIdx)
  if (!trimmed) return null

  if (/^inkiva-media:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      const p = parsed.searchParams.get('path')
      if (p) {
        trimmed = decodeURIComponent(p)
      } else {
        const hostPart = parsed.host ? `/${parsed.host}` : ''
        trimmed = decodeURIComponent(`${hostPart}${parsed.pathname}`)
      }
    } catch {
      return null
    }
  } else if (/^file:\/\//i.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed)
    } catch {
      return null
    }
  }

  if (trimmed.includes('\0')) return null

  try {
    trimmed = decodeURIComponent(trimmed)
  } catch {
    // Keep raw string when not percent-encoded
  }

  if (path.isAbsolute(trimmed) || WINDOWS_ABS_RE.test(trimmed)) {
    return path.normalize(trimmed)
  }
  if (!documentPath || !documentPath.trim()) return null
  return path.resolve(path.dirname(documentPath), trimmed)
}

export const saveImageToTempDir = async(
  request: SaveImageToTempRequest,
  ctx: ImageAssetsContext = currentContext
): Promise<SaveImageToTempResult> => {
  const safe = resolveSafeTabTempDir(ctx.userDataPath, request.tabInstanceId)
  if (!safe) {
    return { ok: false, error: 'Invalid tabInstanceId or userDataPath' }
  }
  try {
    if (await fs.pathExists(safe.tabDir)) {
      const existingStat = await fs.lstat(safe.tabDir)
      if (existingStat.isSymbolicLink() || !existingStat.isDirectory()) {
        return { ok: false, error: 'Refusing symlink or non-directory temp target' }
      }
    }
    await fs.ensureDir(safe.tabDir)
    const tempRootReal = await fs.realpath(safe.tempRoot)
    const tabDirReal = await fs.realpath(safe.tabDir)
    if (!isStrictlyInside(tempRootReal, tabDirReal)) {
      return { ok: false, error: 'Temp directory escaped temp-images root' }
    }
    if (request.srcPath) {
      const saved = await copyImageUniqueToDir({
        outputDir: safe.tabDir,
        baseName: sanitizeImageBaseName(request.baseName, 'image'),
        ext: sanitizeImageExtension(request.ext ?? path.extname(request.srcPath), '.png'),
        srcPath: request.srcPath
      })
      return { ok: true, filePath: saved.filePath, fileName: saved.fileName, tempRoot: safe.tempRoot }
    }
    const saved = await saveImageUniqueToDir({
      outputDir: safe.tabDir,
      baseName: sanitizeImageBaseName(request.baseName, 'image'),
      ext: sanitizeImageExtension(request.ext, '.png'),
      data: request.data
    })
    return { ok: true, filePath: saved.filePath, fileName: saved.fileName, tempRoot: safe.tempRoot }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const migrateTempImagesToTarget = async(
  request: MigrateTempImagesRequest,
  ctx: ImageAssetsContext = currentContext
): Promise<MigrateTempImagesResult> => {
  const safe = resolveSafeTabTempDir(ctx.userDataPath, request.tabInstanceId)
  if (!safe) {
    return { ok: false, error: 'Invalid tabInstanceId or userDataPath', migrated: [], failed: [] }
  }
  if (!request.documentPath || !path.isAbsolute(request.documentPath)) {
    return { ok: false, error: 'Invalid documentPath', migrated: [], failed: [] }
  }

  const relDir = sanitizeRelativeAssetDir(request.relativeDirName)
  const targetDir =
    request.strategy === 'assets'
      ? path.resolve(path.dirname(request.documentPath), relDir)
      : path.resolve(ctx.globalImageFolder || path.join(ctx.userDataPath, 'images'))

  const migrated: MigratedTempImageItem[] = []
  const failed: Array<{ originalPath: string; error: string }> = []

  try {
    await fs.ensureDir(targetDir)
    const tempRootReal = await fs.realpath(safe.tempRoot).catch(() => safe.tempRoot)
    const tabDirReal = await fs.realpath(safe.tabDir).catch(() => safe.tabDir)
    const targetRootReal = await fs.realpath(targetDir)

    for (const rawFile of request.filePaths) {
      try {
        if (!rawFile || rawFile.includes('\0')) {
          failed.push({ originalPath: rawFile, error: 'Invalid file path' })
          continue
        }
        const stat = await fs.lstat(rawFile)
        if (stat.isSymbolicLink() || !stat.isFile()) {
          failed.push({ originalPath: rawFile, error: 'Refusing non-regular file or symlink' })
          continue
        }
        const fileReal = await fs.realpath(rawFile)
        if (!isStrictlyInside(tempRootReal, fileReal) || !isStrictlyInside(tabDirReal, fileReal)) {
          failed.push({ originalPath: rawFile, error: 'File is outside this tab temp-images directory' })
          continue
        }
        const ext = path.extname(fileReal) || '.png'
        const base = path.basename(fileReal, ext)
        const copied = await copyImageUniqueToDir({
          outputDir: targetRootReal,
          baseName: sanitizeImageBaseName(base, 'image'),
          ext: sanitizeImageExtension(ext, '.png'),
          srcPath: fileReal
        })
        const markdownSrc =
          request.strategy === 'assets'
            ? formatRelativeMarkdownSrc(relDir, copied.fileName)
            : copied.filePath
        migrated.push({
          originalPath: rawFile,
          newPath: copied.filePath,
          fileName: copied.fileName,
          markdownSrc,
          allowedRootDir: targetRootReal,
          createdNewCopy: true
        })
      } catch (err) {
        failed.push({
          originalPath: rawFile,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    if (failed.length === 0) {
      await fs.remove(safe.tabDir).catch(() => undefined)
      return {
        ok: true,
        migrated,
        failed,
        targetDir: targetRootReal
      }
    }

    return {
      ok: false,
      error: failed[0]?.error ?? 'Failed to migrate one or more temporary images',
      migrated,
      failed
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      migrated,
      failed
    }
  }
}

export const cleanupTempImagesDir = async(
  request: CleanupTempImagesRequest,
  ctx: ImageAssetsContext = currentContext
): Promise<CleanupTempImagesResult> => {
  const safe = resolveSafeTabTempDir(ctx.userDataPath, request.tabInstanceId)
  if (!safe) {
    return { ok: false, removed: false, error: 'Invalid tabInstanceId or userDataPath' }
  }
  try {
    const exists = await fs.pathExists(safe.tabDir)
    if (!exists) return { ok: true, removed: false }
    const lstat = await fs.lstat(safe.tabDir)
    if (lstat.isSymbolicLink()) {
      return { ok: false, removed: false, error: 'Refusing to remove symlink directory' }
    }
    const tempRootReal = await fs.realpath(safe.tempRoot)
    const tabDirReal = await fs.realpath(safe.tabDir)
    if (!isStrictlyInside(tempRootReal, tabDirReal)) {
      return { ok: false, removed: false, error: 'Target outside temp-images root' }
    }
    await fs.remove(tabDirReal)
    return { ok: true, removed: true }
  } catch (err) {
    return { ok: false, removed: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const cleanupStaleTempImageDirs = async(
  request: CleanupStaleTempImagesRequest = {},
  ctx: ImageAssetsContext = currentContext
): Promise<CleanupStaleTempImagesResult> => {
  const tempRoot = resolveTempRoot(ctx.userDataPath)
  const retained = new Set(request.retainedTabIds ?? [])
  const maxAgeMs =
    typeof request.maxAgeMs === 'number' && Number.isFinite(request.maxAgeMs) && request.maxAgeMs >= 0
      ? request.maxAgeMs
      : DEFAULT_STALE_MAX_AGE_MS
  const now = Date.now()
  const removed: string[] = []
  const skipped: string[] = []

  try {
    if (!(await fs.pathExists(tempRoot))) {
      return { ok: true, removed, skipped }
    }
    const tempRootReal = await fs.realpath(tempRoot)
    const entries = await fs.readdir(tempRootReal)
    for (const entry of entries) {
      if (!isValidTabId(entry) || retained.has(entry)) {
        skipped.push(entry)
        continue
      }
      const entryPath = path.resolve(tempRootReal, entry)
      if (!isStrictlyInside(tempRootReal, entryPath)) {
        skipped.push(entry)
        continue
      }
      try {
        const lstat = await fs.lstat(entryPath)
        if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
          skipped.push(entry)
          continue
        }
        if (now - lstat.mtimeMs < maxAgeMs) {
          skipped.push(entry)
          continue
        }
        const entryReal = await fs.realpath(entryPath)
        if (!isStrictlyInside(tempRootReal, entryReal)) {
          skipped.push(entry)
          continue
        }
        await fs.remove(entryReal)
        removed.push(entry)
      } catch {
        skipped.push(entry)
      }
    }
    return { ok: true, removed, skipped }
  } catch {
    return { ok: false, removed, skipped }
  }
}

/**
 * Safety iron law for undo deletion:
 * Deletes a file ONLY when it was explicitly created by Inkiva in the current
 * session, lives inside the controlled allowedRootDir, is a regular non-symlink
 * file, and has zero remaining references across open documents.
 */
export const deleteCreatedAssetCopy = async(
  request: DeleteCreatedAssetCopyRequest
): Promise<DeleteCreatedAssetCopyResult> => {
  if (request.createdByInkiva !== true) {
    return { ok: false, deleted: false, reason: 'not-created-by-inkiva' }
  }
  if (typeof request.otherReferenceCount === 'number' && request.otherReferenceCount > 0) {
    return { ok: false, deleted: false, reason: 'still-referenced' }
  }
  if (
    !request.filePath ||
    !request.allowedRootDir ||
    request.filePath.includes('\0') ||
    request.allowedRootDir.includes('\0') ||
    !path.isAbsolute(request.filePath) ||
    !path.isAbsolute(request.allowedRootDir)
  ) {
    return { ok: false, deleted: false, reason: 'invalid-path' }
  }

  try {
    const resolvedTarget = path.resolve(request.filePath)
    let lstat
    try {
      lstat = await fs.lstat(resolvedTarget)
    } catch {
      return { ok: true, deleted: false, reason: 'not-found' }
    }
    if (lstat.isSymbolicLink()) {
      return { ok: false, deleted: false, reason: 'symlink-rejected' }
    }
    if (!lstat.isFile()) {
      return { ok: false, deleted: false, reason: 'invalid-path' }
    }
    const rootReal = await fs.realpath(request.allowedRootDir)
    const fileReal = await fs.realpath(resolvedTarget)
    if (!isStrictlyInside(rootReal, fileReal)) {
      return { ok: false, deleted: false, reason: 'outside-allowed-root' }
    }
    await fs.unlink(fileReal)
    return { ok: true, deleted: true }
  } catch (err) {
    return {
      ok: false,
      deleted: false,
      reason: 'io-error',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export const checkImageTargetExists = async(
  request: CheckImageTargetExistsRequest
): Promise<CheckImageTargetExistsResult> => {
  const safeName = path.basename(request.fileName || 'image.png')
  const ext = sanitizeImageExtension(path.extname(safeName), '.png')
  const base = sanitizeImageBaseName(path.basename(safeName, path.extname(safeName)), 'image')
  const defaultSuggested = `${base}${ext}`
  if (!request.outputDir || !path.isAbsolute(request.outputDir)) {
    return {
      exists: false,
      suggestedFileName: defaultSuggested,
      suggestedPath: path.join(request.outputDir || '', defaultSuggested),
      existingFileNames: []
    }
  }
  try {
    if (!(await fs.pathExists(request.outputDir))) {
      return {
        exists: false,
        suggestedFileName: defaultSuggested,
        suggestedPath: path.join(request.outputDir, defaultSuggested),
        existingFileNames: []
      }
    }
    const entries = await fs.readdir(request.outputDir)
    const entrySet = new Set(entries)
    const exists = entrySet.has(defaultSuggested)
    let suggestedFileName = defaultSuggested
    if (exists) {
      for (let i = 2; i <= MAX_COLLISION_ATTEMPTS; i += 1) {
        const candidate = `${base}-${i}${ext}`
        if (!entrySet.has(candidate)) {
          suggestedFileName = candidate
          break
        }
      }
    }
    return {
      exists,
      suggestedFileName,
      suggestedPath: path.join(request.outputDir, suggestedFileName),
      existingFileNames: entries.filter((name) => IMAGE_EXT_RE.test(name))
    }
  } catch {
    return {
      exists: false,
      suggestedFileName: defaultSuggested,
      suggestedPath: path.join(request.outputDir, defaultSuggested),
      existingFileNames: []
    }
  }
}

const indexImageFilesInFolder = async(
  folderReal: string
): Promise<Map<string, string>> => {
  const byLowerName = new Map<string, string>()
  let seen = 0

  const walk = async(dir: string, depth: number): Promise<void> => {
    if (depth > MAX_SCAN_DEPTH || seen >= MAX_SCAN_FILES) return
    let entries: string[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (seen >= MAX_SCAN_FILES) break
      if (entry.startsWith('.')) continue
      const fullPath = path.resolve(dir, entry)
      if (!isStrictlyInside(folderReal, fullPath)) continue
      try {
        const lstat = await fs.lstat(fullPath)
        if (lstat.isSymbolicLink()) continue
        if (lstat.isDirectory()) {
          await walk(fullPath, depth + 1)
        } else if (lstat.isFile() && IMAGE_EXT_RE.test(entry)) {
          seen += 1
          const key = entry.toLowerCase()
          if (!byLowerName.has(key)) {
            byLowerName.set(key, fullPath)
          }
        }
      } catch {
        // Ignore unreadable entry
      }
    }
  }

  await walk(folderReal, 0)
  return byLowerName
}

export const scanFolderForMissingImages = async(
  request: ScanFolderMissingImagesRequest
): Promise<ScanFolderMissingImagesResult> => {
  if (!request.folderPath || !path.isAbsolute(request.folderPath)) {
    return { ok: false, matches: [], error: 'Invalid folderPath' }
  }
  try {
    const stat = await fs.stat(request.folderPath)
    if (!stat.isDirectory()) {
      return { ok: false, matches: [], error: 'Selected path is not a directory' }
    }
    const folderReal = await fs.realpath(request.folderPath)
    const index = await indexImageFilesInFolder(folderReal)
    const relDir = sanitizeRelativeAssetDir(request.relativeDirName)
    const matches: MissingImageMatchResult[] = []

    for (const item of request.missingItems) {
      const targetName = path.basename(item.fileName || item.rawSrc || '').trim()
      const hit = targetName ? index.get(targetName.toLowerCase()) : undefined
      if (!hit) {
        matches.push({
          rawSrc: item.rawSrc,
          fileName: targetName || item.rawSrc,
          status: 'not-found'
        })
        continue
      }
      const newMarkdownSrc =
        request.copyToAssets && request.documentPath
          ? formatRelativeMarkdownSrc(relDir, path.basename(hit))
          : hit
      matches.push({
        rawSrc: item.rawSrc,
        fileName: targetName || path.basename(hit),
        status: 'found',
        matchedPath: hit,
        newMarkdownSrc
      })
    }

    return { ok: true, matches }
  } catch (err) {
    return { ok: false, matches: [], error: err instanceof Error ? err.message : String(err) }
  }
}

export const copyMatchedImageToAssets = async(
  request: CopyMatchedImageRequest
): Promise<CopyMatchedImageResult> => {
  if (
    !request.srcPath ||
    !request.documentPath ||
    !path.isAbsolute(request.srcPath) ||
    !path.isAbsolute(request.documentPath)
  ) {
    return { ok: false, error: 'Invalid srcPath or documentPath' }
  }
  const relDir = sanitizeRelativeAssetDir(request.relativeDirName)
  const targetDir = path.resolve(path.dirname(request.documentPath), relDir)
  try {
    await fs.ensureDir(targetDir)
    const targetReal = await fs.realpath(targetDir)
    const srcLstat = await fs.lstat(request.srcPath)
    if (srcLstat.isSymbolicLink() || !srcLstat.isFile()) {
      return { ok: false, error: 'Refusing non-regular source image or symlink' }
    }
    const srcReal = await fs.realpath(request.srcPath)
    if (path.dirname(srcReal) === targetReal) {
      const fileName = path.basename(srcReal)
      return {
        ok: true,
        filePath: srcReal,
        fileName,
        markdownSrc: formatRelativeMarkdownSrc(relDir, fileName),
        allowedRootDir: targetReal,
        createdNewCopy: false
      }
    }
    if (request.overwrite === true) {
      const fileName = path.basename(srcReal)
      const destPath = path.resolve(targetReal, fileName)
      if (!isStrictlyInside(targetReal, destPath)) {
        return { ok: false, error: 'Unsafe destination path' }
      }
      await fs.copy(srcReal, destPath, { overwrite: true })
      return {
        ok: true,
        filePath: destPath,
        fileName,
        markdownSrc: formatRelativeMarkdownSrc(relDir, fileName),
        allowedRootDir: targetReal,
        createdNewCopy: false
      }
    }
    const ext = path.extname(srcReal) || '.png'
    const base = path.basename(srcReal, ext)
    const copied = await copyImageUniqueToDir({
      outputDir: targetReal,
      baseName: sanitizeImageBaseName(base, 'image'),
      ext: sanitizeImageExtension(ext, '.png'),
      srcPath: srcReal
    })
    return {
      ok: true,
      filePath: copied.filePath,
      fileName: copied.fileName,
      markdownSrc: formatRelativeMarkdownSrc(relDir, copied.fileName),
      allowedRootDir: targetReal,
      createdNewCopy: true
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const checkMissingLocalImages = async(
  request: CheckMissingLocalImagesRequest
): Promise<CheckMissingLocalImagesResult> => {
  const missingRawSrcs: string[] = []
  for (const rawSrc of request.rawSrcList ?? []) {
    const resolved = resolveLocalMediaCandidatePath(rawSrc, request.documentPath)
    if (!resolved) continue
    try {
      const stat = await fs.stat(resolved)
      if (!stat.isFile()) {
        missingRawSrcs.push(rawSrc)
      }
    } catch {
      missingRawSrcs.push(rawSrc)
    }
  }
  return { missingRawSrcs }
}

export const registerImageAssetsHandlers = (): void => {
  ipcMain.handle(IMAGE_ASSETS_CHANNELS.saveToTemp, (_e, request: SaveImageToTempRequest) =>
    saveImageToTempDir(request)
  )
  ipcMain.handle(IMAGE_ASSETS_CHANNELS.migrateTemp, (_e, request: MigrateTempImagesRequest) =>
    migrateTempImagesToTarget(request)
  )
  ipcMain.handle(IMAGE_ASSETS_CHANNELS.cleanupTemp, (_e, request: CleanupTempImagesRequest) =>
    cleanupTempImagesDir(request)
  )
  ipcMain.handle(
    IMAGE_ASSETS_CHANNELS.cleanupStaleTemp,
    (_e, request?: CleanupStaleTempImagesRequest) => cleanupStaleTempImageDirs(request)
  )
  ipcMain.handle(
    IMAGE_ASSETS_CHANNELS.deleteCreatedCopy,
    (_e, request: DeleteCreatedAssetCopyRequest) => deleteCreatedAssetCopy(request)
  )
  ipcMain.handle(
    IMAGE_ASSETS_CHANNELS.checkTargetExists,
    (_e, request: CheckImageTargetExistsRequest) => checkImageTargetExists(request)
  )
  ipcMain.handle(IMAGE_ASSETS_CHANNELS.pickFolder, async() => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0] ?? null
  })
  ipcMain.handle(
    IMAGE_ASSETS_CHANNELS.scanFolderMatches,
    (_e, request: ScanFolderMissingImagesRequest) => scanFolderForMissingImages(request)
  )
  ipcMain.handle(
    IMAGE_ASSETS_CHANNELS.copyMatchedImage,
    (_e, request: CopyMatchedImageRequest) => copyMatchedImageToAssets(request)
  )
  ipcMain.handle(
    IMAGE_ASSETS_CHANNELS.checkMissingLocal,
    (_e, request: CheckMissingLocalImagesRequest) => checkMissingLocalImages(request)
  )
}
