import { reactive } from 'vue'
import type {
  ImageCollisionMode,
  ImageStorageStrategy,
  MissingImageMatchResult,
  MissingImageRefInput
} from '@shared/types/imageAssets'
import {
  countAssetReferencesInMarkdown,
  type SessionCreatedAssetRegistry,
  sessionCreatedAssets as defaultCreatedAssets
} from './sessionCreatedAssets'
import { formatMarkdownImageDestination as formatDestForMarkdown } from '@/editor/inkivayaEditorCommands'

export interface ImagePreviewInput {
  strategy: ImageStorageStrategy
  fileName: string
  alt?: string
  documentPath: string | null
  relativeDirName?: string
  globalImageDir: string
  sourcePath: string
  existingFileNames: string[]
  collisionMode: ImageCollisionMode
}

export interface ImagePreviewResult {
  finalFileName: string
  hasCollision: boolean
  willOverwrite: boolean
  savedToLabel: string
  savedToFullPath: string
  markdownSrc: string
  markdownSnippet: string
}

export interface ImageStorageGuideChoice {
  strategy: ImageStorageStrategy
  collisionMode: ImageCollisionMode
  remember: boolean
  finalFileName: string
}

export interface MissingImageEntry {
  rawSrc: string
  fileName: string
  alt?: string
}

export interface ImageUndoToastState {
  visible: boolean
  savedLabel: string
  filePath: string
  allowedRootDir: string
  markdownSrc: string
  tabId: string
  createdNewCopy: boolean
}

export interface ImageGuideModalState {
  visible: boolean
  selectedStrategy: ImageStorageStrategy
  collisionMode: ImageCollisionMode
  rememberChoice: boolean
  fileName: string
  alt: string
  documentPath: string | null
  relativeDirName: string
  globalImageDir: string
  sourcePath: string
  existingFileNames: string[]
}

export interface UntitledMigrateModalState {
  visible: boolean
  tabId: string
  documentPath: string
  count: number
  selectedStrategy: 'assets' | 'global'
}

export interface BatchFixModalState {
  visible: boolean
  tabId: string
  documentPath: string | null
  relativeDirName: string
  selectedFolder: string
  copyToAssets: boolean
  scanning: boolean
  applying: boolean
  missingItems: MissingImageEntry[]
  matches: MissingImageMatchResult[]
  error: string
}

export interface StagedTempImageRef {
  tempPath: string
  fileName: string
}

const REMOTE_OR_INLINE_RE = /^(?:https?:|data:|blob:|mailto:|javascript:|vbscript:)/i
const FENCED_CODE_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g
const HTML_IMG_SRC_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>/gi
const WINDOWS_ABS_RE = /^[a-zA-Z]:[\\/]/

export const isRemoteOrInlineImageSrc = (rawSrc: string): boolean => {
  const trimmed = (rawSrc || '').trim()
  return REMOTE_OR_INLINE_RE.test(trimmed)
}

const normalizePosixPath = (input: string): string => {
  const norm = input.replace(/\\/g, '/')
  const isAbs = norm.startsWith('/')
  const parts = norm.split('/')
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

const getBaseName = (rawPath: string): string => {
  const cleaned = (rawPath || '').replace(/\\/g, '/').split(/[?#]/)[0]
  const parts = cleaned.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? 'image.png'
}

const getDirName = (rawPath: string): string => {
  const norm = normalizePosixPath(rawPath)
  const idx = norm.lastIndexOf('/')
  if (idx < 0) return ''
  if (idx === 0) return '/'
  return norm.slice(0, idx)
}

const splitNameAndExt = (fileName: string): { base: string; ext: string } => {
  const baseName = getBaseName(fileName)
  const dotIdx = baseName.lastIndexOf('.')
  if (dotIdx <= 0) {
    return { base: baseName || 'image', ext: '.png' }
  }
  return {
    base: baseName.slice(0, dotIdx),
    ext: baseName.slice(dotIdx)
  }
}

const resolveNumberedFileName = (fileName: string, existingFileNames: string[]): {
  hasCollision: boolean
  suggestedFileName: string
} => {
  const existingSet = new Set(existingFileNames.map((n) => n.toLowerCase()))
  const cleanName = getBaseName(fileName)
  if (!existingSet.has(cleanName.toLowerCase())) {
    return { hasCollision: false, suggestedFileName: cleanName }
  }
  const { base, ext } = splitNameAndExt(cleanName)
  for (let i = 2; i < 10_000; i += 1) {
    const candidate = `${base}-${i}${ext}`
    if (!existingSet.has(candidate.toLowerCase())) {
      return { hasCollision: true, suggestedFileName: candidate }
    }
  }
  return { hasCollision: true, suggestedFileName: `${base}-${Date.now()}${ext}` }
}

const sanitizeRelDir = (rawDir?: string): string => {
  const cleaned = (rawDir || 'assets')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/')
  return cleaned || 'assets'
}

export const buildImagePreview = (input: ImagePreviewInput): ImagePreviewResult => {
  const relDir = sanitizeRelDir(input.relativeDirName)
  const cleanFileName = getBaseName(input.fileName || input.sourcePath || 'image.png')
  const alt = (input.alt ?? '').trim() || splitNameAndExt(cleanFileName).base

  if (input.strategy === 'keep') {
    const src = input.sourcePath || cleanFileName
    return {
      finalFileName: cleanFileName,
      hasCollision: false,
      willOverwrite: false,
      savedToLabel: src,
      savedToFullPath: src,
      markdownSrc: src,
      markdownSnippet: `![${alt}](${formatDestForMarkdown(src)})`
    }
  }

  const collision = resolveNumberedFileName(cleanFileName, input.existingFileNames ?? [])
  const willOverwrite = collision.hasCollision && input.collisionMode === 'overwrite'
  const finalFileName = willOverwrite ? cleanFileName : collision.suggestedFileName

  if (input.strategy === 'global') {
    const baseDir = (input.globalImageDir || '').replace(/\\/g, '/').replace(/\/+$/, '')
    const fullPath = baseDir ? `${baseDir}/${finalFileName}` : finalFileName
    return {
      finalFileName,
      hasCollision: collision.hasCollision,
      willOverwrite,
      savedToLabel: fullPath,
      savedToFullPath: fullPath,
      markdownSrc: fullPath,
      markdownSnippet: `![${alt}](${formatDestForMarkdown(fullPath)})`
    }
  }

  const relSrc = `./${relDir}/${finalFileName}`
  const docDir = input.documentPath ? getDirName(input.documentPath) : ''
  const fullPath = docDir ? `${docDir}/${relDir}/${finalFileName}` : relSrc
  return {
    finalFileName,
    hasCollision: collision.hasCollision,
    willOverwrite,
    savedToLabel: relSrc,
    savedToFullPath: fullPath,
    markdownSrc: relSrc,
    markdownSnippet: `![${alt}](${formatDestForMarkdown(relSrc)})`
  }
}

export const extractLocalImageRefs = (markdown: string): MissingImageEntry[] => {
  if (!markdown) return []
  const stripped = markdown.replace(FENCED_CODE_RE, (block) => ' '.repeat(block.length))
  const seen = new Set<string>()
  const refs: MissingImageEntry[] = []

  MARKDOWN_IMAGE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MARKDOWN_IMAGE_RE.exec(stripped)) !== null) {
    const alt = match[1] ?? ''
    const rawSrc = (match[2] ?? match[3] ?? '').trim()
    if (!rawSrc || isRemoteOrInlineImageSrc(rawSrc) || seen.has(rawSrc)) continue
    seen.add(rawSrc)
    refs.push({
      rawSrc,
      fileName: getBaseName(rawSrc),
      ...(alt ? { alt } : {})
    })
  }

  HTML_IMG_SRC_RE.lastIndex = 0
  let hm: RegExpExecArray | null
  while ((hm = HTML_IMG_SRC_RE.exec(stripped)) !== null) {
    const rawSrc = (hm[1] ?? hm[2] ?? hm[3] ?? '').trim()
    if (!rawSrc || isRemoteOrInlineImageSrc(rawSrc) || seen.has(rawSrc)) continue
    seen.add(rawSrc)
    refs.push({
      rawSrc,
      fileName: getBaseName(rawSrc)
    })
  }

  return refs
}

const resolveLocalCandidate = (rawSrc: string, documentPath: string | null): string | null => {
  let cleaned = (rawSrc || '').trim().split(/[?#]/)[0]
  if (!cleaned || isRemoteOrInlineImageSrc(cleaned)) return null
  if (/^inkiva-media:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned)
      const p = parsed.searchParams.get('path')
      cleaned = p ? decodeURIComponent(p) : decodeURIComponent(`${parsed.host ? `/${parsed.host}` : ''}${parsed.pathname}`)
    } catch {
      return null
    }
  } else if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^file:\/\//i, '')
  }
  try {
    cleaned = decodeURIComponent(cleaned)
  } catch {
    // Keep original if invalid percent encoding
  }
  if (cleaned.startsWith('/') || WINDOWS_ABS_RE.test(cleaned)) {
    return normalizePosixPath(cleaned)
  }
  if (!documentPath) return null
  return normalizePosixPath(`${getDirName(documentPath)}/${cleaned}`)
}

export const detectMissingLocalImages = async(
  markdown: string,
  documentPath: string | null,
  existsFn: (resolvedPath: string) => Promise<boolean>
): Promise<MissingImageEntry[]> => {
  const localRefs = extractLocalImageRefs(markdown)
  const missing: MissingImageEntry[] = []
  for (const ref of localRefs) {
    const candidate = resolveLocalCandidate(ref.rawSrc, documentPath)
    if (!candidate) continue
    try {
      const exists = await existsFn(candidate)
      if (!exists) {
        missing.push(ref)
      }
    } catch {
      missing.push(ref)
    }
  }
  return missing
}

export const rewriteMarkdownImagePaths = (
  markdown: string,
  replacements: ReadonlyArray<{ rawSrc: string; newSrc: string }>
): string => {
  if (!markdown || replacements.length === 0) return markdown
  const replaceMap = new Map<string, string>()
  for (const item of replacements) {
    if (item.rawSrc && item.newSrc) {
      replaceMap.set(item.rawSrc, item.newSrc)
    }
  }
  if (replaceMap.size === 0) return markdown

  let next = markdown.replace(
    /!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^\s)]+))((?:\s+(?:"[^"]*"|'[^']*'))?\s*)\)/g,
    (full, alt: string, angleSrc: string | undefined, plainSrc: string | undefined, tail: string) => {
      const rawSrc = (angleSrc ?? plainSrc ?? '').trim()
      const replacement = replaceMap.get(rawSrc)
      if (!replacement) return full
      return `![${alt}](${formatDestForMarkdown(replacement)}${tail})`
    }
  )

  next = next.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
    (full, prefix: string, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
      const rawSrc = (dq ?? sq ?? bare ?? '').trim()
      const replacement = replaceMap.get(rawSrc)
      if (!replacement) return full
      const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '"'
      return `${prefix}${quote}${replacement}${quote}`
    }
  )

  return next
}

export const applyBatchImageFixes = rewriteMarkdownImagePaths

export const relocateSingleImage = (markdown: string, rawSrc: string, newSrc: string): string =>
  rewriteMarkdownImagePaths(markdown, [{ rawSrc, newSrc }])

export const removeImageReference = (markdown: string, rawSrc: string): string => {
  if (!markdown || !rawSrc) return markdown
  const next = markdown.replace(
    /!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)\r?\n?/g,
    (full, angleSrc: string | undefined, plainSrc: string | undefined) => {
      const candidate = (angleSrc ?? plainSrc ?? '').trim()
      return candidate === rawSrc ? '' : full
    }
  )
  return next.replace(
    /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*\/?\s*>\r?\n?/gi,
    (full, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
      const candidate = (dq ?? sq ?? bare ?? '').trim()
      return candidate === rawSrc ? '' : full
    }
  )
}

export interface UndoLastInsertionContext {
  getCurrentMarkdown: () => string
  getDocumentPath: () => string | null
  getOtherDocs?: () => Array<{ markdown: string; documentPath: string | null }>
  afterUndoFlush?: () => Promise<void> | void
}

export interface PersistGuidedLocalImageInput {
  strategy: 'assets' | 'global'
  collisionMode: ImageCollisionMode
  finalFileName: string
  preparedImage: string | File
  documentPath: string | null
  targetDir: string
  relativeDirName?: string
  deps?: {
    copyMatchedImage?: (req: {
      srcPath: string
      documentPath: string
      relativeDirName?: string
      overwrite?: boolean
    }) => Promise<{
      ok: boolean
      filePath?: string
      fileName?: string
      markdownSrc?: string
      allowedRootDir?: string
      createdNewCopy?: boolean
      error?: string
    }>
    copyImageUnique?: (input: {
      outputDir: string
      baseName: string
      ext?: string
      srcPath: string
    }) => Promise<{ filePath: string; fileName: string }>
    copy?: (src: string, dest: string) => Promise<void>
    saveImageUnique?: (input: {
      outputDir: string
      baseName: string
      ext?: string
      data: unknown
    }) => Promise<{ filePath: string; fileName: string }>
    writeFile?: (path: string, data: Uint8Array) => Promise<void>
    ensureDir?: (path: string) => Promise<void>
  }
}

export interface PersistGuidedLocalImageResult {
  markdownSrc: string
  filePath: string
  allowedRootDir: string
  createdNewCopy: boolean
}

const joinPath = (dir: string, fileName: string): string => {
  const cleanDir = (dir || '').replace(/\\/g, '/').replace(/\/+$/, '')
  return cleanDir ? `${cleanDir}/${fileName}` : fileName
}

export const persistGuidedLocalImage = async(
  input: PersistGuidedLocalImageInput
): Promise<PersistGuidedLocalImageResult> => {
  const relDir = sanitizeRelDir(input.relativeDirName)
  const { base, ext } = splitNameAndExt(input.finalFileName)
  const isOverwrite = input.collisionMode === 'overwrite'
  const copyMatchedImage = input.deps?.copyMatchedImage ?? window.imageAssets?.copyMatchedImage
  const copyImageUnique = input.deps?.copyImageUnique ?? window.fileUtils?.copyImageUnique
  const copyFile = input.deps?.copy ?? window.fileUtils?.copy
  const saveImageUnique = input.deps?.saveImageUnique ?? window.fileUtils?.saveImageUnique
  const writeFile = input.deps?.writeFile ?? window.fileUtils?.writeFile
  const ensureDir = input.deps?.ensureDir ?? window.fileUtils?.ensureDir

  const toMarkdownSrc = (savedFilePath: string, savedFileName: string): string =>
    input.strategy === 'assets' ? `./${relDir}/${savedFileName}` : savedFilePath

  if (typeof input.preparedImage === 'string') {
    if (input.strategy === 'assets' && input.documentPath && copyMatchedImage) {
      const copied = await copyMatchedImage({
        srcPath: input.preparedImage,
        documentPath: input.documentPath,
        relativeDirName: relDir,
        overwrite: isOverwrite
      })
      if (!copied.ok) {
        throw new Error(copied.error || 'Failed to copy image to assets directory')
      }
      if (!copied.filePath || !copied.markdownSrc || !copied.allowedRootDir) {
        throw new Error('Failed to copy image to assets directory')
      }
      return {
        markdownSrc: copied.markdownSrc,
        filePath: copied.filePath,
        allowedRootDir: copied.allowedRootDir,
        createdNewCopy: Boolean(copied.createdNewCopy)
      }
    }

    await ensureDir?.(input.targetDir)
    if (isOverwrite && copyFile) {
      const destPath = joinPath(input.targetDir, input.finalFileName)
      await copyFile(input.preparedImage, destPath)
      return {
        markdownSrc: toMarkdownSrc(destPath, input.finalFileName),
        filePath: destPath,
        allowedRootDir: input.targetDir,
        createdNewCopy: false
      }
    }
    if (!copyImageUnique) {
      throw new Error('copyImageUnique is unavailable')
    }
    const saved = await copyImageUnique({
      outputDir: input.targetDir,
      baseName: base,
      ext,
      srcPath: input.preparedImage
    })
    return {
      markdownSrc: toMarkdownSrc(saved.filePath, saved.fileName),
      filePath: saved.filePath,
      allowedRootDir: input.targetDir,
      createdNewCopy: true
    }
  }

  const buffer = new Uint8Array(await input.preparedImage.arrayBuffer())
  await ensureDir?.(input.targetDir)
  if (isOverwrite && writeFile) {
    const destPath = joinPath(input.targetDir, input.finalFileName)
    await writeFile(destPath, buffer)
    return {
      markdownSrc: toMarkdownSrc(destPath, input.finalFileName),
      filePath: destPath,
      allowedRootDir: input.targetDir,
      createdNewCopy: false
    }
  }
  if (!saveImageUnique) {
    throw new Error('saveImageUnique is unavailable')
  }
  const saved = await saveImageUnique({
    outputDir: input.targetDir,
    baseName: base,
    ext,
    data: buffer
  })
  return {
    markdownSrc: toMarkdownSrc(saved.filePath, saved.fileName),
    filePath: saved.filePath,
    allowedRootDir: input.targetDir,
    createdNewCopy: true
  }
}

export interface ImageInsertionCoordinatorDeps {
  getGuideCompleted?: () => boolean
  getCurrentStrategy?: () => ImageStorageStrategy
  setPreferences?: (partial: Record<string, unknown>) => void
  createdAssets?: SessionCreatedAssetRegistry
}

export const createImageInsertionCoordinator = (deps: ImageInsertionCoordinatorDeps = {}) => {
  const createdAssets = deps.createdAssets ?? defaultCreatedAssets
  let guideResolver: ((choice: ImageStorageGuideChoice | null) => void) | null = null
  let migrateResolver: ((strategy: 'assets' | 'global' | null) => void) | null = null
  let undoTimer: ReturnType<typeof setTimeout> | null = null
  let onUndoCallback: (() => void | Promise<void>) | null = null

  const tempImagesByTab = new Map<string, StagedTempImageRef[]>()
  const missingImagesByTab = reactive<Record<string, MissingImageEntry[]>>({})
  const dismissedBannerByTab = reactive<Record<string, boolean>>({})

  const state = reactive<{
    guideModal: ImageGuideModalState
    untitledMigrateModal: UntitledMigrateModalState
    batchFixModal: BatchFixModalState
    undoToast: ImageUndoToastState | null
  }>({
    guideModal: {
      visible: false,
      selectedStrategy: 'assets',
      collisionMode: 'rename',
      rememberChoice: false,
      fileName: '',
      alt: '',
      documentPath: null,
      relativeDirName: 'assets',
      globalImageDir: '',
      sourcePath: '',
      existingFileNames: []
    },
    untitledMigrateModal: {
      visible: false,
      tabId: '',
      documentPath: '',
      count: 0,
      selectedStrategy: 'assets'
    },
    batchFixModal: {
      visible: false,
      tabId: '',
      documentPath: null,
      relativeDirName: 'assets',
      selectedFolder: '',
      copyToAssets: true,
      scanning: false,
      applying: false,
      missingItems: [],
      matches: [],
      error: ''
    },
    undoToast: null
  })

  const clearUndoTimer = (): void => {
    if (undoTimer) {
      clearTimeout(undoTimer)
      undoTimer = null
    }
  }

  const requestStorageGuide = (input: {
    fileName: string
    alt?: string
    documentPath: string | null
    relativeDirName?: string
    globalImageDir: string
    sourcePath: string
    existingFileNames?: string[]
  }): Promise<ImageStorageGuideChoice | null> => {
    if (guideResolver) {
      guideResolver(null)
      guideResolver = null
    }
    const defaultStrategy = deps.getCurrentStrategy?.() ?? 'assets'
    state.guideModal = {
      visible: true,
      selectedStrategy: defaultStrategy,
      collisionMode: 'rename',
      rememberChoice: false,
      fileName: input.fileName,
      alt: input.alt ?? '',
      documentPath: input.documentPath,
      relativeDirName: input.relativeDirName || 'assets',
      globalImageDir: input.globalImageDir,
      sourcePath: input.sourcePath,
      existingFileNames: input.existingFileNames ?? []
    }
    return new Promise((resolve) => {
      guideResolver = resolve
    })
  }

  const confirmGuideModal = (): void => {
    if (!state.guideModal.visible) return
    const m = state.guideModal
    const preview = buildImagePreview({
      strategy: m.selectedStrategy,
      fileName: m.fileName,
      alt: m.alt,
      documentPath: m.documentPath,
      relativeDirName: m.relativeDirName,
      globalImageDir: m.globalImageDir,
      sourcePath: m.sourcePath,
      existingFileNames: m.existingFileNames,
      collisionMode: m.collisionMode
    })
    const choice: ImageStorageGuideChoice = {
      strategy: m.selectedStrategy,
      collisionMode: m.collisionMode,
      remember: m.rememberChoice,
      finalFileName: preview.finalFileName
    }
    if (m.rememberChoice && deps.setPreferences) {
      if (m.selectedStrategy === 'assets') {
        deps.setPreferences({
          imageStorageGuideCompleted: true,
          imageInsertAction: 'folder',
          imagePreferRelativeDirectory: true
        })
      } else if (m.selectedStrategy === 'global') {
        deps.setPreferences({
          imageStorageGuideCompleted: true,
          imageInsertAction: 'folder',
          imagePreferRelativeDirectory: false
        })
      } else {
        deps.setPreferences({
          imageStorageGuideCompleted: true,
          imageInsertAction: 'path',
          imagePreferRelativeDirectory: false
        })
      }
    }
    state.guideModal.visible = false
    const resolve = guideResolver
    guideResolver = null
    resolve?.(choice)
  }

  const cancelGuideModal = (): void => {
    state.guideModal.visible = false
    const resolve = guideResolver
    guideResolver = null
    resolve?.(null)
  }

  const recordTempImage = (tabId: string, tempPath: string, fileName: string): void => {
    if (!tabId || !tempPath) return
    const list = tempImagesByTab.get(tabId) ?? []
    list.push({ tempPath, fileName })
    tempImagesByTab.set(tabId, list)
  }

  const getTempImages = (tabId: string): StagedTempImageRef[] =>
    [...(tempImagesByTab.get(tabId) ?? [])]

  const hasTempImages = (tabId: string): boolean =>
    (tempImagesByTab.get(tabId)?.length ?? 0) > 0

  const requestUntitledMigrateChoice = (input: {
    tabId: string
    documentPath: string
    count: number
  }): Promise<'assets' | 'global' | null> => {
    if (migrateResolver) {
      migrateResolver(null)
      migrateResolver = null
    }
    state.untitledMigrateModal = {
      visible: true,
      tabId: input.tabId,
      documentPath: input.documentPath,
      count: input.count,
      selectedStrategy: 'assets'
    }
    return new Promise((resolve) => {
      migrateResolver = resolve
    })
  }

  const confirmUntitledMigrateModal = (): void => {
    if (!state.untitledMigrateModal.visible) return
    const picked = state.untitledMigrateModal.selectedStrategy
    state.untitledMigrateModal.visible = false
    const resolve = migrateResolver
    migrateResolver = null
    resolve?.(picked)
  }

  const cancelUntitledMigrateModal = (): void => {
    state.untitledMigrateModal.visible = false
    const resolve = migrateResolver
    migrateResolver = null
    resolve?.(null)
  }

  const handleFirstSaveMigration = async(input: {
    tabId: string
    documentPath: string
    relativeDirName?: string
    markdown: string
    autoStrategy?: 'assets' | 'global' | null
    onMarkdownRewritten?: (nextMarkdown: string, count: number, targetLabel: string) => void
  }): Promise<{ migratedCount: number; canceled: boolean }> => {
    const staged = getTempImages(input.tabId)
    if (staged.length === 0 || !window.imageAssets?.migrateTemp) {
      return { migratedCount: 0, canceled: false }
    }
    const strategy =
      input.autoStrategy ??
      (deps.getGuideCompleted?.()
        ? 'assets'
        : await requestUntitledMigrateChoice({
          tabId: input.tabId,
          documentPath: input.documentPath,
          count: staged.length
        }))
    if (!strategy) {
      return { migratedCount: 0, canceled: true }
    }
    const res = await window.imageAssets.migrateTemp({
      tabInstanceId: input.tabId,
      strategy,
      documentPath: input.documentPath,
      relativeDirName: input.relativeDirName || 'assets',
      filePaths: staged.map((s) => s.tempPath)
    })
    if (!res.ok || res.migrated.length === 0) {
      return { migratedCount: 0, canceled: false }
    }
    const replacements: Array<{ rawSrc: string; newSrc: string }> = []
    for (const item of res.migrated) {
      replacements.push({ rawSrc: item.originalPath, newSrc: item.markdownSrc })
      if (item.createdNewCopy) {
        createdAssets.registerCreatedAsset({
          filePath: item.newPath,
          allowedRootDir: item.allowedRootDir,
          tabId: input.tabId,
          markdownSrc: item.markdownSrc
        })
      }
    }
    const rewritten = rewriteMarkdownImagePaths(input.markdown, replacements)
    tempImagesByTab.delete(input.tabId)
    const targetLabel =
      strategy === 'assets'
        ? `./${sanitizeRelDir(input.relativeDirName)}/`
        : res.targetDir
    input.onMarkdownRewritten?.(rewritten, res.migrated.length, targetLabel)
    return { migratedCount: res.migrated.length, canceled: false }
  }

  const handleTabClosedCleanup = async(
    tabId: string,
    options: { retainedInDrafts: boolean }
  ): Promise<void> => {
    if (!tabId) return
    createdAssets.clearTab(tabId)
    delete missingImagesByTab[tabId]
    delete dismissedBannerByTab[tabId]
    if (!options.retainedInDrafts && hasTempImages(tabId)) {
      tempImagesByTab.delete(tabId)
      await window.imageAssets?.cleanupTemp({ tabInstanceId: tabId }).catch(() => undefined)
    }
  }

  const showUndoToast = (
    payload: Omit<ImageUndoToastState, 'visible'>,
    onUndo: () => void | Promise<void>
  ): void => {
    clearUndoTimer()
    onUndoCallback = onUndo
    state.undoToast = { ...payload, visible: true }
    undoTimer = setTimeout(() => {
      state.undoToast = null
      onUndoCallback = null
      undoTimer = null
    }, 5000)
  }

  const dismissUndoToast = (): void => {
    clearUndoTimer()
    state.undoToast = null
    onUndoCallback = null
  }

  const triggerUndoLastInsertion = async(
    context: UndoLastInsertionContext
  ): Promise<boolean> => {
    const toast = state.undoToast
    if (!toast) return false
    const cb = onUndoCallback
    dismissUndoToast()
    if (cb) await Promise.resolve(cb())
    await Promise.resolve(context.afterUndoFlush?.())

    if (!toast.createdNewCopy) return true
    const latestMarkdown = context.getCurrentMarkdown()
    const documentPath = context.getDocumentPath()
    const otherDocs = context.getOtherDocs?.() ?? []
    const check = createdAssets.canSafelyDelete(toast.filePath, latestMarkdown, documentPath, otherDocs)
    if (!check.allowed || !window.imageAssets?.deleteCreatedCopy) {
      return false
    }
    const otherReferenceCount = otherDocs.reduce(
      (sum, doc) => sum + countAssetReferencesInMarkdown(
        doc.markdown,
        toast.markdownSrc,
        toast.filePath,
        doc.documentPath
      ),
      0
    )
    if (otherReferenceCount > 0) {
      return false
    }
    const delRes = await window.imageAssets.deleteCreatedCopy({
      filePath: toast.filePath,
      allowedRootDir: toast.allowedRootDir,
      createdByInkiva: true,
      otherReferenceCount
    })
    if (delRes.deleted) {
      createdAssets.unregister(toast.filePath)
    }
    return Boolean(delRes.deleted)
  }

  const setMissingImagesForTab = (tabId: string, items: MissingImageEntry[]): void => {
    if (!tabId) return
    const filtered = items.filter((item) => !isRemoteOrInlineImageSrc(item.rawSrc))
    if (filtered.length === 0) {
      delete missingImagesByTab[tabId]
      delete dismissedBannerByTab[tabId]
      return
    }
    missingImagesByTab[tabId] = filtered
  }

  const getMissingImagesForTab = (tabId: string | null | undefined): MissingImageEntry[] =>
    tabId ? (missingImagesByTab[tabId] ?? []) : []

  const dismissMissingBanner = (tabId: string): void => {
    dismissedBannerByTab[tabId] = true
  }

  const isMissingBannerDismissed = (tabId: string | null | undefined): boolean =>
    Boolean(tabId && dismissedBannerByTab[tabId])

  const openBatchFixModal = (input: {
    tabId: string
    documentPath: string | null
    relativeDirName?: string
    missingItems?: MissingImageEntry[]
  }): void => {
    const items = input.missingItems ?? getMissingImagesForTab(input.tabId)
    state.batchFixModal = {
      visible: true,
      tabId: input.tabId,
      documentPath: input.documentPath,
      relativeDirName: sanitizeRelDir(input.relativeDirName),
      selectedFolder: '',
      copyToAssets: true,
      scanning: false,
      applying: false,
      missingItems: [...items],
      matches: items.map((item) => ({
        rawSrc: item.rawSrc,
        fileName: item.fileName,
        status: 'not-found' as const
      })),
      error: ''
    }
  }

  const closeBatchFixModal = (): void => {
    state.batchFixModal.visible = false
    state.batchFixModal.error = ''
  }

  const pickAndScanBatchFolder = async(explicitFolder?: string): Promise<void> => {
    const modal = state.batchFixModal
    const folder = explicitFolder ?? (await window.imageAssets?.pickFolder()) ?? ''
    if (!folder) return
    modal.selectedFolder = folder
    modal.scanning = true
    modal.error = ''
    try {
      const refs: MissingImageRefInput[] = modal.missingItems.map((i) => ({
        rawSrc: i.rawSrc,
        fileName: i.fileName,
        ...(i.alt ? { alt: i.alt } : {})
      }))
      const res = await window.imageAssets?.scanFolderMatches({
        folderPath: folder,
        missingItems: refs,
        documentPath: modal.documentPath,
        copyToAssets: modal.copyToAssets,
        relativeDirName: modal.relativeDirName
      })
      if (res?.ok) {
        modal.matches = res.matches
      } else {
        modal.error = res?.error || 'Scan failed'
      }
    } finally {
      modal.scanning = false
    }
  }

  const applyBatchFix = async(
    currentMarkdown: string,
    onApplied: (nextMarkdown: string, fixedCount: number) => void
  ): Promise<number> => {
    const modal = state.batchFixModal
    const matched = modal.matches.filter((m) => m.status === 'found' && m.matchedPath)
    if (matched.length === 0) return 0
    modal.applying = true
    try {
      const replacements: Array<{ rawSrc: string; newSrc: string }> = []
      for (const item of matched) {
        if (!item.matchedPath) continue
        if (modal.copyToAssets && modal.documentPath && window.imageAssets?.copyMatchedImage) {
          const copied = await window.imageAssets.copyMatchedImage({
            srcPath: item.matchedPath,
            documentPath: modal.documentPath,
            relativeDirName: modal.relativeDirName
          })
          if (copied.ok) {
            replacements.push({ rawSrc: item.rawSrc, newSrc: copied.markdownSrc })
            if (copied.createdNewCopy) {
              createdAssets.registerCreatedAsset({
                filePath: copied.filePath,
                allowedRootDir: copied.allowedRootDir,
                tabId: modal.tabId,
                markdownSrc: copied.markdownSrc
              })
            }
          }
        } else {
          replacements.push({ rawSrc: item.rawSrc, newSrc: item.newMarkdownSrc || item.matchedPath })
        }
      }
      if (replacements.length > 0) {
        const nextMd = applyBatchImageFixes(currentMarkdown, replacements)
        const fixedSet = new Set(replacements.map((r) => r.rawSrc))
        setMissingImagesForTab(
          modal.tabId,
          getMissingImagesForTab(modal.tabId).filter((entry) => !fixedSet.has(entry.rawSrc))
        )
        onApplied(nextMd, replacements.length)
      }
      closeBatchFixModal()
      return replacements.length
    } finally {
      modal.applying = false
    }
  }

  return {
    state,
    missingImagesByTab,
    createdAssets,
    requestStorageGuide,
    confirmGuideModal,
    cancelGuideModal,
    recordTempImage,
    getTempImages,
    hasTempImages,
    requestUntitledMigrateChoice,
    confirmUntitledMigrateModal,
    cancelUntitledMigrateModal,
    handleFirstSaveMigration,
    handleTabClosedCleanup,
    showUndoToast,
    dismissUndoToast,
    triggerUndoLastInsertion,
    setMissingImagesForTab,
    getMissingImagesForTab,
    dismissMissingBanner,
    isMissingBannerDismissed,
    openBatchFixModal,
    closeBatchFixModal,
    pickAndScanBatchFolder,
    applyBatchFix
  }
}

export const imageInsertionCoordinator = createImageInsertionCoordinator()
