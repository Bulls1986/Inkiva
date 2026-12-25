import { randomUUID } from 'node:crypto'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { shell } from 'electron'
import { toLocalMediaUrl } from '@shared/media/localMediaUrl'

import type {
  OrphanImageCandidate,
  OrphanImageOpenTabInput,
  OrphanImageScanRequest,
  OrphanImageScanResult,
  OrphanImageSkippedReference,
  OrphanImageTrashOutcome,
  OrphanImageTrashRequest,
  OrphanImageTrashResult
} from '@shared/types/orphanImages'
import { canonicalDocumentPath } from '../documentIntelligence/markdownLinkIndex'
import { isMarkdownPath } from '../documentIntelligence/markdownLinks'
import { inspectPhysicalFile, type PhysicalFileIdentity } from '../filesystem/atomicSaveReceipt'
import { extractMarkdownAssetReferences } from './assetReferenceScanner'

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
  '.avif'
])
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])
const MAX_SCAN_DIRECTORIES = 10_000
const MAX_SCAN_MARKDOWN_FILES = 20_000
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/

export interface OtherWindowOpenTabsResult {
  tabs: OrphanImageOpenTabInput[]
  unreadableSources?: string[]
}

export interface OtherWindowPreflightFile {
  id: string
  pathname?: string
  markdown: string
}

export interface EditorWindowEntryLike {
  id: number
  win: {
    browserWindow: {
      isDestroyed(): boolean
      webContents: { id: number }
    } | null
  }
}

export const collectOtherWindowOpenTabs = async(
  editors: readonly EditorWindowEntryLike[],
  requestPreflight: (browserWin: NonNullable<EditorWindowEntryLike['win']['browserWindow']>) => Promise<readonly OtherWindowPreflightFile[]>,
  excludeScopeId?: number,
  logger?: { warn: (...args: unknown[]) => void }
): Promise<OtherWindowOpenTabsResult> => {
  const tabs: OrphanImageOpenTabInput[] = []
  const unreadableSources: string[] = []
  for (const { id, win } of editors) {
    const browserWin = win.browserWindow
    if (!browserWin || browserWin.isDestroyed()) continue
    if (excludeScopeId !== undefined && browserWin.webContents.id === excludeScopeId) {
      continue
    }
    try {
      const unsavedFiles = await requestPreflight(browserWin)
      for (const file of unsavedFiles) {
        if (!file.pathname) continue
        tabs.push({
          windowId: id,
          tabId: file.id,
          pathname: file.pathname,
          markdown: file.markdown,
          isSaved: false
        })
      }
    } catch (error) {
      logger?.warn(`Unable to query unsaved tabs for editor window ${id}:`, error)
      unreadableSources.push(`editor-window:${id}`)
    }
  }
  return { tabs, unreadableSources }
}

export interface OrphanImageServiceOptions {
  getOtherWindowOpenTabs?: (
    excludeScopeId?: number
  ) =>
    | Promise<OrphanImageOpenTabInput[] | OtherWindowOpenTabsResult>
    | OrphanImageOpenTabInput[]
    | OtherWindowOpenTabsResult
  trashItem?: (filePath: string) => Promise<void>
  readTextFile?: (filePath: string) => Promise<string>
  readDirectory?: typeof readdir
  inspectFile?: (pathname: string) => Promise<PhysicalFileIdentity | null>
  maxScanDirectories?: number
  maxScanMarkdownFiles?: number
}

interface AssetEntry {
  filePath: string
  realpath: string
  canonicalPath: string
  nfcCanonicalPath: string
  identityKey: string | null
  relativePath: string
  fileName: string
  ext: string
  sizeBytes: number
  previewUrl: string
}

interface MarkdownDocEntry {
  sourcePath: string
  relativePath: string
  isDirtyBuffer: boolean
  dirtyMarkdown?: string
}

const isWithinOrEqual = (rootReal: string, candidateReal: string): boolean => {
  const rel = path.relative(rootReal, candidateReal)
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  )
}

const isStrictSubdirectory = (rootReal: string, candidateReal: string): boolean => {
  const rel = path.relative(rootReal, candidateReal)
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  )
}

const toPosixRelative = (baseDir: string, targetPath: string): string => {
  const rel = path.relative(baseDir, targetPath).split(path.sep).join('/')
  if (!rel) return `./${path.basename(targetPath)}`
  return rel.startsWith('.') ? rel : `./${rel}`
}

const nfcCanonical = (pathname: string): string =>
  canonicalDocumentPath(pathname.normalize('NFC'))

const safeDecodeURIComponent = (value: string): string => {
  let current = value
  for (let pass = 0; pass < 2; pass += 1) {
    try {
      const next = decodeURIComponent(current)
      if (next === current) break
      current = next
    } catch {
      break
    }
  }
  return current
}

const stripQueryAndFragment = (destination: string): string => {
  const queryIndex = destination.indexOf('?')
  const hashIndex = destination.indexOf('#')
  let end = destination.length
  if (queryIndex !== -1 && queryIndex < end) end = queryIndex
  if (hashIndex !== -1 && hashIndex < end) end = hashIndex
  return destination.slice(0, end)
}

export class OrphanImageService {
  private readonly _getOtherWindowOpenTabs?: OrphanImageServiceOptions['getOtherWindowOpenTabs']
  private readonly _trashItem: NonNullable<OrphanImageServiceOptions['trashItem']>
  private readonly _readTextFile: NonNullable<OrphanImageServiceOptions['readTextFile']>
  private readonly _readDirectory: typeof readdir
  private readonly _inspectFile: NonNullable<OrphanImageServiceOptions['inspectFile']>
  private readonly _maxScanDirectories: number
  private readonly _maxScanMarkdownFiles: number

  constructor(options: OrphanImageServiceOptions = {}) {
    this._getOtherWindowOpenTabs = options.getOtherWindowOpenTabs
    this._trashItem = options.trashItem ?? ((filePath) => shell.trashItem(filePath))
    this._readTextFile = options.readTextFile ?? ((filePath) => readFile(filePath, 'utf8'))
    this._readDirectory = options.readDirectory ?? readdir
    this._inspectFile = options.inspectFile ?? inspectPhysicalFile
    this._maxScanDirectories = options.maxScanDirectories ?? MAX_SCAN_DIRECTORIES
    this._maxScanMarkdownFiles = options.maxScanMarkdownFiles ?? MAX_SCAN_MARKDOWN_FILES
  }

  async scan(
    request: OrphanImageScanRequest,
    scopeId?: number
  ): Promise<OrphanImageScanResult> {
    const scanId = randomUUID()
    const currentFilePath = request.currentFilePath
      ? path.resolve(request.currentFilePath)
      : null
    const rootReal = request.rootPath ? await this._safeRealpath(request.rootPath) : null

    if (!currentFilePath && !rootReal) {
      return {
        scanId,
        mode: 'no-document',
        rootPath: null,
        documentPath: null,
        scannedDirectories: [],
        checkedDocumentCount: 0,
        dirtyBufferCount: 0,
        unreadableFiles: [],
        orphans: [],
        skippedReferenced: [],
        warnings: []
      }
    }

    const mode = rootReal ? 'folder' : 'single-file'
    const docReal = currentFilePath
      ? ((await this._safeRealpath(currentFilePath)) ?? currentFilePath)
      : null
    const docDir = docReal ? path.dirname(docReal) : (rootReal ?? '')
    const displayBase = rootReal ?? docDir

    const assetDirs = await this._resolveAssetDirectories(request, docReal, docDir, rootReal)
    const scannedDirectories = assetDirs.map((dir) => {
      const rel = toPosixRelative(displayBase, dir)
      return rel.endsWith('/') ? rel : `${rel}/`
    })

    const assets = await this._collectAssetFiles(assetDirs, displayBase)
    const warnings: string[] = []
    const collectionUnreadableFiles: string[] = []

    const [currentTabs, otherTabOutcome] = await Promise.all([
      this._indexOpenTabs(request.openTabs ?? []),
      (async() => {
        if (!this._getOtherWindowOpenTabs) {
          return { tabs: [] as OrphanImageOpenTabInput[], unreadableSources: [] as string[] }
        }
        try {
          const raw = await this._getOtherWindowOpenTabs(scopeId)
          if (Array.isArray(raw)) {
            return { tabs: raw, unreadableSources: [] as string[] }
          }
          return {
            tabs: raw?.tabs ?? [],
            unreadableSources: raw?.unreadableSources ?? []
          }
        } catch (error) {
          warnings.push(`Unable to query other editor windows: ${String(error)}`)
          return {
            tabs: [] as OrphanImageOpenTabInput[],
            unreadableSources: ['other-editor-windows']
          }
        }
      })()
    ])

    for (const source of otherTabOutcome.unreadableSources) {
      collectionUnreadableFiles.push(source)
      warnings.push(`Failed to inspect unsaved buffers in ${source}`)
    }
    const otherTabs = await this._indexOpenTabs(otherTabOutcome.tabs)

    const docsToCheck = await this._collectMarkdownDocuments(
      mode,
      docReal,
      rootReal,
      displayBase,
      currentTabs,
      otherTabs,
      warnings,
      collectionUnreadableFiles
    )

    let dirtyBufferCount = 0
    for (const doc of docsToCheck) {
      if (doc.isDirtyBuffer) dirtyBufferCount += 1
    }

    if (assets.length === 0) {
      return {
        scanId,
        mode,
        rootPath: rootReal,
        documentPath: docReal,
        scannedDirectories,
        checkedDocumentCount: docsToCheck.length,
        dirtyBufferCount,
        unreadableFiles: collectionUnreadableFiles,
        orphans: [],
        skippedReferenced: [],
        warnings
      }
    }

    const {
      referencedByAssetPath,
      dynamicGuardByAssetPath,
      unreadableFiles: evalUnreadableFiles
    } = await this._evaluateReferences(docsToCheck, assets, rootReal, warnings)
    const unreadableFiles = [...collectionUnreadableFiles, ...evalUnreadableFiles]

    // Fail-closed rule: if any document could not be read safely, treat all candidate assets as protected.
    if (unreadableFiles.length > 0) {
      const skippedReferenced: OrphanImageSkippedReference[] = assets.map((asset) => ({
        filePath: asset.filePath,
        relativePath: asset.relativePath,
        fileName: asset.fileName,
        sizeBytes: asset.sizeBytes,
        reason: 'unreadable-document',
        referencedBy: unreadableFiles
      }))
      return {
        scanId,
        mode,
        rootPath: rootReal,
        documentPath: docReal,
        scannedDirectories,
        checkedDocumentCount: docsToCheck.length,
        dirtyBufferCount,
        unreadableFiles,
        orphans: [],
        skippedReferenced,
        warnings
      }
    }

    const orphans: OrphanImageCandidate[] = []
    const skippedReferenced: OrphanImageSkippedReference[] = []

    for (const asset of assets) {
      const refs = referencedByAssetPath.get(asset.filePath)
      const dynamicRefs = dynamicGuardByAssetPath.get(asset.filePath)
      if (refs && refs.size > 0) {
        skippedReferenced.push({
          filePath: asset.filePath,
          relativePath: asset.relativePath,
          fileName: asset.fileName,
          sizeBytes: asset.sizeBytes,
          reason: 'referenced',
          referencedBy: [...refs].sort()
        })
      } else if (dynamicRefs && dynamicRefs.size > 0) {
        skippedReferenced.push({
          filePath: asset.filePath,
          relativePath: asset.relativePath,
          fileName: asset.fileName,
          sizeBytes: asset.sizeBytes,
          reason: 'dynamic-path-guard',
          referencedBy: [...dynamicRefs].sort()
        })
      } else {
        orphans.push({
          filePath: asset.filePath,
          relativePath: asset.relativePath,
          fileName: asset.fileName,
          ext: asset.ext,
          sizeBytes: asset.sizeBytes,
          previewUrl: asset.previewUrl
        })
      }
    }

    return {
      scanId,
      mode,
      rootPath: rootReal,
      documentPath: docReal,
      scannedDirectories,
      checkedDocumentCount: docsToCheck.length,
      dirtyBufferCount,
      unreadableFiles,
      orphans,
      skippedReferenced,
      warnings
    }
  }

  async trash(
    request: OrphanImageTrashRequest,
    scopeId?: number
  ): Promise<OrphanImageTrashResult> {
    const freshScan = await this.scan(request, scopeId)
    const orphanMap = new Map<string, OrphanImageCandidate>()
    for (const candidate of freshScan.orphans) {
      orphanMap.set(nfcCanonical(candidate.filePath), candidate)
    }

    const skippedMap = new Map<string, OrphanImageSkippedReference>()
    for (const skipped of freshScan.skippedReferenced) {
      skippedMap.set(nfcCanonical(skipped.filePath), skipped)
    }

    const outcomes: OrphanImageTrashOutcome[] = []
    let trashedCount = 0
    let skippedCount = 0
    let failedCount = 0
    const seen = new Set<string>()

    for (const requestedPath of request.filePaths) {
      const resolvedRequested = path.resolve(requestedPath)
      const key = nfcCanonical(resolvedRequested)
      if (seen.has(key)) continue
      seen.add(key)

      const newlySkipped = skippedMap.get(key)
      if (newlySkipped) {
        skippedCount += 1
        outcomes.push({
          filePath: newlySkipped.filePath,
          relativePath: newlySkipped.relativePath,
          fileName: newlySkipped.fileName,
          status: 'skipped-newly-referenced',
          reason: newlySkipped.reason,
          referencedBy: newlySkipped.referencedBy
        })
        continue
      }

      const verifiedOrphan = orphanMap.get(key)
      if (!verifiedOrphan) {
        skippedCount += 1
        outcomes.push({
          filePath: resolvedRequested,
          relativePath: path.basename(resolvedRequested),
          fileName: path.basename(resolvedRequested),
          status: 'skipped-blocked',
          reason: freshScan.unreadableFiles.length > 0 ? 'unreadable-document' : 'not-verified-orphan'
        })
        continue
      }

      try {
        const entryLstat = await lstat(verifiedOrphan.filePath)
        if (entryLstat.isSymbolicLink() || !entryLstat.isFile()) {
          skippedCount += 1
          outcomes.push({
            filePath: verifiedOrphan.filePath,
            relativePath: verifiedOrphan.relativePath,
            fileName: verifiedOrphan.fileName,
            status: 'skipped-blocked',
            reason: 'symlink-or-non-file'
          })
          continue
        }

        // Trash only via system recycle bin — NEVER fall back to permanent fs.unlink.
        await this._trashItem(verifiedOrphan.filePath)
        trashedCount += 1
        outcomes.push({
          filePath: verifiedOrphan.filePath,
          relativePath: verifiedOrphan.relativePath,
          fileName: verifiedOrphan.fileName,
          status: 'trashed'
        })
      } catch (error) {
        failedCount += 1
        outcomes.push({
          filePath: verifiedOrphan.filePath,
          relativePath: verifiedOrphan.relativePath,
          fileName: verifiedOrphan.fileName,
          status: 'failed-skipped',
          reason: error instanceof Error ? error.message : String(error)
        })
      }
    }

    return {
      trashedCount,
      skippedCount,
      failedCount,
      outcomes
    }
  }

  private async _resolveAssetDirectories(
    request: OrphanImageScanRequest,
    docReal: string | null,
    docDir: string,
    rootReal: string | null
  ): Promise<string[]> {
    const allowedParent = rootReal ?? docDir
    const docStem = docReal ? path.basename(docReal, path.extname(docReal)) : null
    const docAssetsPath = docStem ? path.resolve(docDir, `${docStem}.assets`) : null
    const candidates: string[] = []

    if (request.explicitAssetDirectories?.length) {
      candidates.push(...request.explicitAssetDirectories.map((dir) => path.resolve(dir)))
    } else {
      // 1. Standard sibling `<docName>.assets` directory when an active doc exists.
      if (docAssetsPath) {
        candidates.push(docAssetsPath)
      }

      // 2. User-configured relative asset directory (strictly inside document/folder root).
      if (request.imageRelativeDirectoryName) {
        const hasFilenameVar = /\$\{filename\}/.test(request.imageRelativeDirectoryName)
        if (!hasFilenameVar || docStem) {
          const resolvedName = docStem
            ? request.imageRelativeDirectoryName.replace(/\$\{filename\}/g, () => docStem)
            : request.imageRelativeDirectoryName
          if (resolvedName && resolvedName !== '.' && resolvedName !== '..') {
            const baseDir =
              (request.imageRelativeDirectoryBase === 'folder' || !docReal) && rootReal
                ? rootReal
                : docDir
            candidates.push(path.resolve(baseDir, resolvedName))
          }
        }
      }
    }

    const result: string[] = []
    const seen = new Set<string>()
    for (const candidate of candidates) {
      const candidateReal = await this._safeRealpath(candidate)
      if (!candidateReal) continue
      if (!isStrictSubdirectory(allowedParent, candidateReal) && candidateReal !== docAssetsPath) {
        continue
      }
      try {
        const st = await stat(candidateReal)
        if (!st.isDirectory()) continue
      } catch {
        continue
      }
      const key = nfcCanonical(candidateReal)
      if (seen.has(key)) continue
      seen.add(key)
      result.push(candidateReal)
    }
    return result
  }

  private async _collectAssetFiles(
    assetDirs: string[],
    displayBase: string
  ): Promise<AssetEntry[]> {
    const assets: AssetEntry[] = []
    const seen = new Set<string>()

    for (const dirPath of assetDirs) {
      let entries
      try {
        entries = await readdir(dirPath, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
        const fullPath = path.join(dirPath, entry.name)
        let lst
        try {
          lst = await lstat(fullPath)
        } catch {
          continue
        }
        if (lst.isSymbolicLink() || !lst.isFile()) continue
        const rawExt = path.extname(entry.name)
        const lowerExt = rawExt.toLowerCase()
        if (!IMAGE_EXTENSIONS.has(lowerExt)) continue

        const real = await this._safeRealpath(fullPath)
        if (!real || !isWithinOrEqual(dirPath, real)) continue
        const key = nfcCanonical(real)
        if (seen.has(key)) continue
        seen.add(key)

        const identity = await this._inspectFile(real)
        assets.push({
          filePath: real,
          realpath: real,
          canonicalPath: canonicalDocumentPath(real),
          nfcCanonicalPath: key,
          identityKey: identity?.key ?? null,
          relativePath: toPosixRelative(displayBase, real),
          fileName: entry.name,
          ext: lowerExt.slice(1).toUpperCase(),
          sizeBytes: lst.size,
          previewUrl: toLocalMediaUrl(real)
        })
      }
    }

    return assets
  }

  private async _indexOpenTabs(
    tabs: OrphanImageOpenTabInput[]
  ): Promise<Array<{ tab: OrphanImageOpenTabInput; nfcKey: string; identityKey: string | null }>> {
    return Promise.all(
      tabs
        .filter((tab) => Boolean(tab.pathname))
        .map(async(tab) => {
          const resolved = (await this._safeRealpath(tab.pathname)) ?? path.resolve(tab.pathname)
          const identityKey =
            tab.identityKey ?? (await this._inspectFile(resolved))?.key ?? null
          return {
            tab,
            nfcKey: nfcCanonical(resolved),
            identityKey
          }
        })
    )
  }

  private _findOpenTab(
    indexed: Array<{ tab: OrphanImageOpenTabInput; nfcKey: string; identityKey: string | null }>,
    nfcKey: string,
    identityKey: string | null
  ): OrphanImageOpenTabInput | undefined {
    if (identityKey) {
      const byId = indexed.find(
        (entry) => entry.identityKey !== null && entry.identityKey === identityKey
      )
      if (byId) return byId.tab
    }
    return indexed.find((entry) => entry.nfcKey === nfcKey)?.tab
  }

  private async _collectMarkdownDocuments(
    mode: 'folder' | 'single-file',
    docReal: string | null,
    rootReal: string | null,
    displayBase: string,
    currentTabs: Array<{ tab: OrphanImageOpenTabInput; nfcKey: string; identityKey: string | null }>,
    otherTabs: Array<{ tab: OrphanImageOpenTabInput; nfcKey: string; identityKey: string | null }>,
    warnings: string[],
    unreadableFiles: string[]
  ): Promise<MarkdownDocEntry[]> {
    const docs: MarkdownDocEntry[] = []
    const seenKeys = new Set<string>()

    const addDoc = async(candidatePath: string): Promise<void> => {
      const real = (await this._safeRealpath(candidatePath)) ?? candidatePath
      const key = nfcCanonical(real)
      if (seenKeys.has(key)) return
      seenKeys.add(key)

      const identityKey = (await this._inspectFile(real))?.key ?? null
      const liveCurrent = this._findOpenTab(currentTabs, key, identityKey)
      const liveOther = this._findOpenTab(otherTabs, key, identityKey)
      const dirtyTab =
        liveCurrent && !liveCurrent.isSaved
          ? liveCurrent
          : liveOther && !liveOther.isSaved
            ? liveOther
            : undefined

      docs.push({
        sourcePath: real,
        relativePath: toPosixRelative(displayBase, real),
        isDirtyBuffer: Boolean(dirtyTab),
        ...(dirtyTab ? { dirtyMarkdown: dirtyTab.markdown } : {})
      })
    }

    if (mode === 'single-file' || !rootReal) {
      if (docReal) {
        await addDoc(docReal)
      }
      return docs
    }

    const dirQueue: string[] = [rootReal]
    let visitedDirs = 0
    let markdownLimitReached = false
    while (dirQueue.length > 0 && visitedDirs < this._maxScanDirectories) {
      const currentDir = dirQueue.shift()
      if (!currentDir) continue
      visitedDirs += 1

      let entries
      try {
        entries = await this._readDirectory(currentDir, { withFileTypes: true })
      } catch (error) {
        const relDir = toPosixRelative(displayBase, currentDir)
        unreadableFiles.push(relDir)
        warnings.push(`Unable to read directory ${currentDir}: ${String(error)}`)
        continue
      }

      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (IGNORED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue
        if (entry.isSymbolicLink()) continue

        const fullPath = path.join(currentDir, entry.name)
        let st
        try {
          st = await lstat(fullPath)
        } catch {
          continue
        }
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) {
          dirQueue.push(fullPath)
          continue
        }
        if (!st.isFile() || !isMarkdownPath(fullPath)) continue

        const fileReal = await this._safeRealpath(fullPath)
        if (!fileReal || !isWithinOrEqual(rootReal, fileReal)) continue
        await addDoc(fileReal)
        if (docs.length >= this._maxScanMarkdownFiles) {
          markdownLimitReached = true
          dirQueue.length = 0
          unreadableFiles.push(`scan-limit:markdown-files:${this._maxScanMarkdownFiles}`)
          warnings.push(`Reached markdown document scan limit (${this._maxScanMarkdownFiles})`)
          break
        }
      }
    }

    if (!markdownLimitReached && dirQueue.length > 0) {
      unreadableFiles.push(`scan-limit:directories:${this._maxScanDirectories}`)
      warnings.push(`Reached directory scan limit (${this._maxScanDirectories})`)
    }

    // Ensure current document is included even if outside root or dirty.
    if (docReal) {
      await addDoc(docReal)
    }

    // Also include any dirty open tab buffers whose file belongs inside root or wasn't yet discovered on disk.
    for (const entry of [...currentTabs, ...otherTabs]) {
      if (!entry.tab.isSaved && isWithinOrEqual(rootReal, path.resolve(entry.tab.pathname))) {
        await addDoc(entry.tab.pathname)
      }
    }

    return docs
  }

  private async _evaluateReferences(
    docs: MarkdownDocEntry[],
    assets: AssetEntry[],
    rootReal: string | null,
    warnings: string[]
  ): Promise<{
    referencedByAssetPath: Map<string, Set<string>>
    dynamicGuardByAssetPath: Map<string, Set<string>>
    unreadableFiles: string[]
  }> {
    const assetByNfcPath = new Map<string, AssetEntry>()
    const assetByIdentity = new Map<string, AssetEntry[]>()
    for (const asset of assets) {
      assetByNfcPath.set(asset.nfcCanonicalPath, asset)
      if (asset.identityKey) {
        const list = assetByIdentity.get(asset.identityKey) ?? []
        list.push(asset)
        assetByIdentity.set(asset.identityKey, list)
      }
    }

    const referencedByAssetPath = new Map<string, Set<string>>()
    const dynamicGuardByAssetPath = new Map<string, Set<string>>()
    const unreadableFiles: string[] = []

    const markReference = (
      targetMap: Map<string, Set<string>>,
      asset: AssetEntry,
      docLabel: string
    ): void => {
      let refs = targetMap.get(asset.filePath)
      if (!refs) {
        refs = new Set<string>()
        targetMap.set(asset.filePath, refs)
      }
      refs.add(docLabel)
    }

    for (const doc of docs) {
      let markdown: string
      if (doc.isDirtyBuffer && doc.dirtyMarkdown !== undefined) {
        markdown = doc.dirtyMarkdown
      } else {
        try {
          markdown = await this._readTextFile(doc.sourcePath)
        } catch (error) {
          unreadableFiles.push(doc.relativePath)
          warnings.push(`Failed to read ${doc.relativePath}: ${String(error)}`)
          continue
        }
      }

      const extracted = extractMarkdownAssetReferences(markdown)
      if (extracted.hasDynamicPath) {
        // Fail-Closed: any dynamic asset expression conservatively guards matching or same-scope assets.
        for (const asset of assets) {
          const folderName = path.basename(path.dirname(asset.filePath)).toLowerCase()
          const matchesHint =
            extracted.dynamicHints.length === 0 ||
            extracted.dynamicHints.some((hint) => {
              const lower = hint.toLowerCase()
              return lower.includes(folderName) || lower.includes(asset.fileName.toLowerCase()) || !lower.includes('.')
            })
          if (matchesHint) {
            markReference(dynamicGuardByAssetPath, asset, doc.relativePath)
          }
        }
      }

      const sourceDir = path.dirname(doc.sourcePath)
      for (const rawDest of extracted.staticDestinations) {
        const candidatePaths = await this._resolveDestinationCandidates(
          rawDest,
          sourceDir,
          rootReal
        )
        for (const candidatePath of candidatePaths) {
          const direct = assetByNfcPath.get(nfcCanonical(candidatePath))
          if (direct) {
            markReference(referencedByAssetPath, direct, doc.relativePath)
            continue
          }

          const resolvedReal = await this._safeRealpath(candidatePath)
          if (resolvedReal) {
            const byReal = assetByNfcPath.get(nfcCanonical(resolvedReal))
            if (byReal) {
              markReference(referencedByAssetPath, byReal, doc.relativePath)
              continue
            }
          }

          const identity = await this._inspectFile(candidatePath)
          if (identity?.key) {
            const byId = assetByIdentity.get(identity.key)
            if (byId) {
              for (const asset of byId) {
                markReference(referencedByAssetPath, asset, doc.relativePath)
              }
            }
          }
        }
      }
    }

    return { referencedByAssetPath, dynamicGuardByAssetPath, unreadableFiles }
  }

  private async _resolveDestinationCandidates(
    rawDestination: string,
    sourceDir: string,
    rootReal: string | null
  ): Promise<string[]> {
    const trimmed = rawDestination.trim()
    if (!trimmed || trimmed.startsWith('#')) return []

    const cleaned = stripQueryAndFragment(trimmed).trim()
    if (!cleaned) return []

    const lower = cleaned.toLowerCase()
    if (lower.startsWith('file://')) {
      try {
        return [fileURLToPath(cleaned).normalize('NFC')]
      } catch {
        return []
      }
    }
    if (URI_SCHEME_RE.test(cleaned) && !/^[A-Za-z]:[\\/]/.test(cleaned)) {
      return []
    }

    const decoded = safeDecodeURIComponent(cleaned).normalize('NFC')
    if (!decoded) return []

    const results: string[] = []
    if (path.isAbsolute(decoded)) {
      results.push(path.resolve(decoded))
      if (rootReal && decoded.startsWith('/')) {
        results.push(path.resolve(rootReal, decoded.slice(1)))
      }
      return results
    }

    results.push(path.resolve(sourceDir, decoded))
    if (rootReal && rootReal !== sourceDir) {
      results.push(path.resolve(rootReal, decoded))
    }
    return results
  }

  private async _safeRealpath(targetPath: string): Promise<string | null> {
    try {
      return await realpath(targetPath)
    } catch {
      return null
    }
  }
}
