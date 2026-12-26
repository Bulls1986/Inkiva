import type fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  canonicalizeFsPath,
  isCaseOnlyRenameOnVolume,
  isPathCaseInsensitive
} from '../filesystem/pathCaseSensitivity'
import { parseStandardRelativeMarkdownResources } from '../documentIntelligence/markdownLinks'
import type {
  AssetsRenameExecuteRequest,
  AssetsRenameExecuteResult,
  AssetsRenameInspectRequest,
  AssetsRenameInspectResult,
  AssetsRenameOpenTabInput
} from '@shared/types/assetsRename'

const MARKDOWN_EXT_RE = /\.(?:md|markdown|mdown|mkdn|mkd|mdwn|mdtxt|mdtext)$/i
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'out',
  '.worktrees'
])
const MAX_WALK_DEPTH = 32
const MAX_SCAN_FILES = 10_000
const MAX_FILE_BYTES = 10 * 1024 * 1024
const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif|tiff?)$/i

export interface OpenTabsProbeResult {
  ok: boolean
  tabs: AssetsRenameOpenTabInput[]
  reason?: string
}

export interface AssetsRenameServiceOptions {
  renamePath?: (src: string, dest: string) => Promise<void>
  readDirectory?: (dirPath: string) => Promise<fs.Dirent[]>
  readTextFile?: (filePath: string) => Promise<string>
  writeTextFile?: (filePath: string, content: string) => Promise<void>
  rewriteDiskFile?: (
    filePath: string,
    transform: (content: string) => { markdown: string; rewrittenCount: number }
  ) => Promise<{ markdown: string; rewrittenCount: number }>
  pathExists?: (targetPath: string) => Promise<boolean>
  isDirectory?: (targetPath: string) => Promise<boolean>
  statFileSize?: (filePath: string) => Promise<number>
  probeOpenTabs?: () => Promise<OpenTabsProbeResult>
  isCaseInsensitive?: (targetPath: string) => boolean
  /**
   * When true, delegate encrypted disk rewriting to `rewriteDiskFile` instead
   * of skipping encrypted files after moving their `.assets` directory.
   */
  rewriteEncryptedAssets?: boolean
}

interface ResourceSpan {
  start: number
  end: number
  rawDestination: string
  wrapAngleBrackets: boolean
}

const normalizeComparePath = (targetPath: string): string =>
  canonicalizeFsPath(targetPath, { nfc: true })

const isChildOrSamePath = (parentDir: string, candidate: string): boolean => {
  const normParent = normalizeComparePath(parentDir)
  const normCandidate = normalizeComparePath(candidate)
  if (normParent === normCandidate) return true
  const rel = path.relative(normParent, normCandidate)
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel))
}

const toPosixPath = (value: string): string => value.split(path.sep).join('/')

const splitQueryAndFragment = (destination: string): { pathPart: string; suffix: string } => {
  const qIdx = destination.indexOf('?')
  const hIdx = destination.indexOf('#')
  let cut = -1
  if (qIdx !== -1 && hIdx !== -1) cut = Math.min(qIdx, hIdx)
  else if (qIdx !== -1) cut = qIdx
  else if (hIdx !== -1) cut = hIdx
  if (cut === -1) return { pathPart: destination, suffix: '' }
  return {
    pathPart: destination.slice(0, cut),
    suffix: destination.slice(cut)
  }
}

const decodeSafe = (value: string): string => {
  try {
    return decodeURIComponent(value).normalize('NFC')
  } catch {
    return value.normalize('NFC')
  }
}

const maskCodeRegionsForHtmlAndRefs = (source: string): string => {
  const chars = Array.from(source)
  const maskRange = (start: number, end: number): void => {
    for (let i = start; i < end && i < chars.length; i += 1) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' '
    }
  }

  // Mask fenced code blocks ``` or ~~~
  const fenceRe = /^ {0,3}(`{3,}|~{3,})[^\n]*$/gm
  let match: RegExpExecArray | null
  while ((match = fenceRe.exec(source)) !== null) {
    const markerChar = match[1][0]
    const markerLen = match[1].length
    const bodyStart = match.index + match[0].length
    const closeRe = new RegExp(`^ {0,3}${markerChar}{${markerLen},}[ \\t]*$`, 'gm')
    closeRe.lastIndex = bodyStart
    const closeMatch = closeRe.exec(source)
    const end = closeMatch ? closeMatch.index + closeMatch[0].length : source.length
    maskRange(match.index, end)
    fenceRe.lastIndex = end
  }

  return chars.join('')
}

const extractFrontmatterSpans = (markdown: string): ResourceSpan[] => {
  const fmMatch = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/.exec(markdown)
  if (!fmMatch) return []
  const bodyStart = fmMatch[1].length
  const body = fmMatch[2]
  const spans: ResourceSpan[] = []
  const lineRe = /^([A-Za-z0-9_.-]+:\s*)(['"]?)([^\r\n'"]+)(\2)\s*$/gm
  let m: RegExpExecArray | null
  while ((m = lineRe.exec(body)) !== null) {
    const rawVal = m[3].trim()
    if (!rawVal || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawVal) || rawVal.startsWith('#')) {
      continue
    }
    const start = bodyStart + m.index + m[1].length + m[2].length
    const end = start + m[3].length
    spans.push({
      start,
      end,
      rawDestination: rawVal,
      wrapAngleBrackets: false
    })
  }
  return spans
}

const extractReferenceDefinitionSpans = (masked: string, source: string): ResourceSpan[] => {
  const spans: ResourceSpan[] = []
  const refRe = /^ {0,3}\[[^\]]+\]:[ \t]*(?:<([^>\r\n]+)>|([^\s\r\n]+))/gm
  let m: RegExpExecArray | null
  while ((m = refRe.exec(masked)) !== null) {
    const angleDest = m[1]
    const bareDest = m[2]
    const dest = angleDest ?? bareDest
    if (!dest) continue
    const offsetInMatch = m[0].lastIndexOf(dest)
    const start = m.index + offsetInMatch
    const end = start + dest.length
    spans.push({
      start,
      end,
      rawDestination: source.slice(start, end),
      wrapAngleBrackets: Boolean(angleDest)
    })
  }
  return spans
}

const extractHtmlImageSpans = (masked: string, source: string): ResourceSpan[] => {
  const spans: ResourceSpan[] = []
  const attrRe = /<(?:img|source)\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi
  let m: RegExpExecArray | null
  while ((m = attrRe.exec(masked)) !== null) {
    const dest = m[1] ?? m[2]
    if (!dest) continue
    const idxInMatch = m[0].lastIndexOf(dest)
    const start = m.index + idxInMatch
    const end = start + dest.length
    spans.push({
      start,
      end,
      rawDestination: source.slice(start, end),
      wrapAngleBrackets: false
    })
  }
  return spans
}

export const collectRelativeResourceSpans = (markdown: string): ResourceSpan[] => {
  const masked = maskCodeRegionsForHtmlAndRefs(markdown)
  const spans: ResourceSpan[] = []

  // 1. Standard inline markdown links & images (masked automatically against code & frontmatter)
  for (const item of parseStandardRelativeMarkdownResources(markdown)) {
    const rawSlice = markdown.slice(item.destinationStart, item.destinationEnd)
    const wrapAngleBrackets = rawSlice.startsWith('<') && rawSlice.endsWith('>')
    const start = wrapAngleBrackets ? item.destinationStart + 1 : item.destinationStart
    const end = wrapAngleBrackets ? item.destinationEnd - 1 : item.destinationEnd
    spans.push({
      start,
      end,
      rawDestination: markdown.slice(start, end),
      wrapAngleBrackets
    })
  }

  // 2. Reference-style definitions
  spans.push(...extractReferenceDefinitionSpans(masked, markdown))

  // 3. HTML <img> / <source>
  spans.push(...extractHtmlImageSpans(masked, markdown))

  // 4. Frontmatter properties
  spans.push(...extractFrontmatterSpans(markdown))

  // Deduplicate overlapping ranges, keeping earliest match
  spans.sort((a, b) => a.start - b.start || a.end - b.end)
  const deduped: ResourceSpan[] = []
  for (const span of spans) {
    const prev = deduped[deduped.length - 1]
    if (prev && span.start < prev.end) continue
    deduped.push(span)
  }
  return deduped
}

const doesSpanPointToAssetsDir = (
  rawDestination: string,
  docDir: string,
  oldAssetsDir: string
): boolean => {
  const { pathPart } = splitQueryAndFragment(rawDestination.trim())
  const cleaned = decodeSafe(pathPart.replace(/\\([\\()<>#\s])/g, '$1'))
  if (!cleaned || cleaned.startsWith('/') || cleaned.startsWith('//')) return false
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned)) return false
  const resolved = path.resolve(docDir, cleaned)
  return isChildOrSamePath(oldAssetsDir, resolved)
}

export const rewriteDocumentAssetLinks = (options: {
  markdown: string
  fromDocPath: string
  toDocPath: string
  oldAssetsDir: string
  targetAssetsDir: string
}): { markdown: string; rewrittenCount: number } => {
  const { markdown, fromDocPath, toDocPath, oldAssetsDir, targetAssetsDir } = options
  const fromDir = path.dirname(fromDocPath)
  const toDir = path.dirname(toDocPath)
  const sameParentDir = normalizeComparePath(fromDir) === normalizeComparePath(toDir)

  if (sameParentDir && normalizeComparePath(oldAssetsDir) === normalizeComparePath(targetAssetsDir) && path.resolve(oldAssetsDir) === path.resolve(targetAssetsDir)) {
    return { markdown, rewrittenCount: 0 }
  }

  const spans = collectRelativeResourceSpans(markdown)
  if (spans.length === 0) return { markdown, rewrittenCount: 0 }

  let rewrittenCount = 0
  let cursor = 0
  const chunks: string[] = []

  for (const span of spans) {
    const { pathPart, suffix } = splitQueryAndFragment(span.rawDestination.trim())
    const unescaped = pathPart.replace(/\\([\\()<>#\s])/g, '$1')
    const decoded = decodeSafe(unescaped)
    if (!decoded || decoded.startsWith('/') || decoded.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)) {
      continue
    }
    const resolvedTarget = path.resolve(fromDir, decoded)
    if (!isChildOrSamePath(oldAssetsDir, resolvedTarget)) {
      continue
    }

    const insideRel = path.relative(oldAssetsDir, resolvedTarget)
    const remappedAbsolute = path.resolve(targetAssetsDir, insideRel)
    let newRel = toPosixPath(path.relative(toDir, remappedAbsolute))

    const hadDotSlash = unescaped.startsWith('./') || unescaped.startsWith('.\\')
    if (hadDotSlash && !newRel.startsWith('./') && !newRel.startsWith('../')) {
      newRel = `./${newRel}`
    }

    // Preserve %20 encoding style if the original destination encoded spaces
    if (pathPart.includes('%20')) {
      newRel = newRel.replace(/ /g, '%20')
    }

    const replacement = `${newRel}${suffix}`
    if (replacement !== span.rawDestination) {
      chunks.push(markdown.slice(cursor, span.start))
      chunks.push(replacement)
      cursor = span.end
      rewrittenCount += 1
    }
  }

  if (rewrittenCount === 0) {
    return { markdown, rewrittenCount: 0 }
  }
  chunks.push(markdown.slice(cursor))
  return {
    markdown: chunks.join(''),
    rewrittenCount
  }
}

export interface AssetsRenameExecuteHooks {
  /**
   * Optional per-tab mutex wrapper applied strictly around the filesystem
   * mutation and commit steps (never around read-only `inspect`) so Save As
   * and assetsRename cannot race or deadlock each other.
   */
  runExclusiveCommit?: <T>(task: () => Promise<T>) => Promise<T>
  /**
   * Optional guard executed inside the mutation lock immediately before
   * renaming `.assets` or `.md`. Returning a string aborts without moving.
   */
  beforeMutate?: () => string | null
  /**
   * Optional async guard executed inside the mutation lock with full move context
   * (e.g. refusing to move `.assets` for a locked encrypted document).
   */
  checkBeforeMutate?: (ctx: {
    fromPath: string
    toPath: string
    shouldRenameAssets: boolean
  }) => Promise<string | null> | string | null
  /**
   * Optional guard executed inside the mutation lock before rolling back a
   * failed or retired rename. Returning a string refuses the rollback move or
   * byte restore so newer concurrent writes are never overwritten.
   */
  canRollback?: (ctx: {
    fromPath: string
    toPath: string
    oldAssetsDir: string | null
    newAssetsDir: string | null
  }) => string | null
  /**
   * Optional queue-serialized byte restore invoked when rolling back a
   * completed Step 3 rewrite due to late retirement before commit.
   */
  restoreFileBytes?: (filePath: string, originalBytes: Buffer) => Promise<void>
  /**
   * Optional commit hook executed inside the mutation lock after `.assets`,
   * `.md`, and link rewrites finish, before releasing the lock.
   */
  onCommitSuccess?: (result: AssetsRenameExecuteResult) => AssetsRenameExecuteResult | void
}

export class AssetsRenameService {
  private readonly _renamePath: (src: string, dest: string) => Promise<void>
  private readonly _readDirectory: (dirPath: string) => Promise<fs.Dirent[]>
  private readonly _readTextFile: (filePath: string) => Promise<string>
  private readonly _writeTextFile: (filePath: string, content: string) => Promise<void>
  private readonly _rewriteDiskFile?: (
    filePath: string,
    transform: (content: string) => { markdown: string; rewrittenCount: number }
  ) => Promise<{ markdown: string; rewrittenCount: number }>

  private readonly _rewriteEncryptedAssets: boolean

  private readonly _pathExists: (targetPath: string) => Promise<boolean>
  private readonly _isDirectory: (targetPath: string) => Promise<boolean>
  private readonly _statFileSize: (filePath: string) => Promise<number>
  private readonly _probeOpenTabs?: () => Promise<OpenTabsProbeResult>
  private readonly _isCaseInsensitive: (targetPath: string) => boolean

  constructor(options: AssetsRenameServiceOptions = {}) {
    this._renamePath = options.renamePath ?? ((src, dest) => fsPromises.rename(src, dest))
    this._readDirectory =
      options.readDirectory ?? ((dirPath) => fsPromises.readdir(dirPath, { withFileTypes: true }))
    this._readTextFile =
      options.readTextFile ?? ((filePath) => fsPromises.readFile(filePath, 'utf8'))
    this._writeTextFile =
      options.writeTextFile ??
      (async(filePath, content) => {
        let lastErr: unknown
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await writeFileAtomic(filePath, content, { encoding: 'utf8' })
            return
          } catch (err) {
            lastErr = err
            const code = (err as { code?: string })?.code
            if (code !== 'EPERM' && code !== 'EBUSY') throw err
            await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)))
          }
        }
        throw lastErr
      })
    this._rewriteDiskFile = options.rewriteDiskFile
    this._rewriteEncryptedAssets = Boolean(options.rewriteEncryptedAssets)
    this._pathExists =
      options.pathExists ??
      (async(targetPath) => {
        try {
          await fsPromises.lstat(targetPath)
          return true
        } catch {
          return false
        }
      })
    this._isDirectory =
      options.isDirectory ??
      (async(targetPath) => {
        try {
          const stat = await fsPromises.stat(targetPath)
          return stat.isDirectory()
        } catch {
          return false
        }
      })
    this._statFileSize =
      options.statFileSize ??
      (async(filePath) => {
        const stat = await fsPromises.stat(filePath)
        return stat.size
      })
    this._probeOpenTabs = options.probeOpenTabs
    this._isCaseInsensitive = options.isCaseInsensitive ?? isPathCaseInsensitive
  }

  private static computeCompanionAssetsDir(docPath: string): {
    dirPath: string
    dirName: string
  } {
    const parsed = path.parse(docPath)
    const dirName = `${parsed.name}.assets`
    return {
      dirPath: path.join(parsed.dir, dirName),
      dirName
    }
  }

  private async countFilesInAssetsDir(assetsDir: string): Promise<{ count: number; ok: boolean }> {
    let count = 0
    const walk = async(dir: string, depth: number): Promise<boolean> => {
      if (depth > MAX_WALK_DEPTH) return false
      let entries: fs.Dirent[]
      try {
        entries = await this._readDirectory(dir)
      } catch {
        return false
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) return false
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          const subOk = await walk(full, depth + 1)
          if (!subOk) return false
        } else if (entry.isFile()) {
          if (IMAGE_FILE_EXT_RE.test(entry.name) || !entry.name.startsWith('.')) {
            count += 1
          }
        }
      }
      return true
    }
    const ok = await walk(assetsDir, 0)
    return { count, ok }
  }

  private async collectWorkspaceMarkdownFiles(
    fromPath: string,
    rootPath?: string | null
  ): Promise<{ files: string[]; failClosedReason: string | null }> {
    const files: string[] = []
    if (!rootPath) {
      // Without a workspace root, probe immediate sibling markdown files in parent dir.
      const parentDir = path.dirname(fromPath)
      try {
        const entries = await this._readDirectory(parentDir)
        for (const entry of entries) {
          if (entry.isFile() && MARKDOWN_EXT_RE.test(entry.name)) {
            files.push(path.join(parentDir, entry.name))
          }
        }
        return { files, failClosedReason: null }
      } catch {
        return {
          files,
          failClosedReason: `Unable to read parent directory "${parentDir}"; treating .assets as shared.`
        }
      }
    }

    let walkCount = 0
    const walk = async(dir: string, depth: number): Promise<string | null> => {
      if (depth > MAX_WALK_DEPTH) {
        return 'Workspace scan exceeded max directory depth; treating .assets as shared.'
      }
      let entries: fs.Dirent[]
      try {
        entries = await this._readDirectory(dir)
      } catch {
        return `Unable to read directory "${dir}"; treating .assets as shared.`
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue
          const reason = await walk(full, depth + 1)
          if (reason) return reason
        } else if (entry.isFile() && MARKDOWN_EXT_RE.test(entry.name)) {
          walkCount += 1
          if (walkCount > MAX_SCAN_FILES) {
            return `Workspace scan exceeded ${MAX_SCAN_FILES} Markdown files; treating .assets as shared.`
          }
          files.push(full)
        }
      }
      return null
    }

    const failClosedReason = await walk(rootPath, 0)
    return { files, failClosedReason }
  }

  async inspect(request: AssetsRenameInspectRequest): Promise<AssetsRenameInspectResult> {
    const fromPath = path.resolve(request.fromPath)
    const toPath = path.resolve(request.toPath)
    const oldAssets = AssetsRenameService.computeCompanionAssetsDir(fromPath)
    const newAssets = AssetsRenameService.computeCompanionAssetsDir(toPath)

    const hasAssetsDir = await this._isDirectory(oldAssets.dirPath)
    if (!hasAssetsDir) {
      return {
        hasAssetsDir: false,
        oldAssetsDir: null,
        newAssetsDir: null,
        oldAssetsName: null,
        newAssetsName: null,
        imageCount: 0,
        isShared: false,
        isFailClosedShared: false,
        sharedByDocuments: [],
        referenceCountInSourceDoc: 0,
        warnings: []
      }
    }

    const warnings: string[] = []
    let isFailClosedShared = false

    const assetStats = await this.countFilesInAssetsDir(oldAssets.dirPath)
    if (!assetStats.ok) {
      isFailClosedShared = true
      warnings.push('Unable to inspect all entries in the companion .assets directory; treated as shared.')
    }

    // Gather open tabs across windows; keep all open tabs per path so dirty buffers
    // in one window are never masked by clean/other tabs for the same path.
    const openTabsByKey = new Map<string, AssetsRenameOpenTabInput[]>()
    const addOpenTab = (tab: AssetsRenameOpenTabInput): void => {
      if (!tab.pathname) return
      const key = normalizeComparePath(tab.pathname)
      const list = openTabsByKey.get(key)
      if (list) list.push(tab)
      else openTabsByKey.set(key, [tab])
    }
    if (request.openTabs) {
      for (const tab of request.openTabs) {
        addOpenTab(tab)
      }
    }
    if (this._probeOpenTabs) {
      try {
        const probe = await this._probeOpenTabs()
        if (!probe.ok) {
          isFailClosedShared = true
          warnings.push(
            probe.reason || 'Failed to probe all open editor windows; treated .assets as shared.'
          )
        }
        for (const tab of probe.tabs) {
          addOpenTab(tab)
        }
      } catch {
        isFailClosedShared = true
        warnings.push('Open editor window probe threw an error; treated .assets as shared.')
      }
    }

    // Count references in source document itself (dirty tab takes precedence)
    let referenceCountInSourceDoc = 0
    const fromKey = normalizeComparePath(fromPath)
    const sourceTabs = openTabsByKey.get(fromKey) ?? []
    const sourceOpenTab = sourceTabs.find((t) => !t.isSaved) ?? sourceTabs[0]
    try {
      const sourceMarkdown = sourceOpenTab
        ? sourceOpenTab.markdown
        : await this._readTextFile(fromPath)
      const sourceDir = path.dirname(fromPath)
      for (const span of collectRelativeResourceSpans(sourceMarkdown)) {
        if (doesSpanPointToAssetsDir(span.rawDestination, sourceDir, oldAssets.dirPath)) {
          referenceCountInSourceDoc += 1
        }
      }
    } catch {
      warnings.push(`Could not read source document "${path.basename(fromPath)}".`)
    }

    // Scan workspace files & cross-window open tabs for shared references
    const { files: diskFiles, failClosedReason } = await this.collectWorkspaceMarkdownFiles(
      fromPath,
      request.rootPath
    )
    if (failClosedReason) {
      isFailClosedShared = true
      warnings.push(failClosedReason)
    }

    const candidateDocsByKey = new Map<string, string>()
    for (const f of diskFiles) {
      const resolved = path.resolve(f)
      candidateDocsByKey.set(normalizeComparePath(resolved), resolved)
    }
    for (const tabs of openTabsByKey.values()) {
      for (const tab of tabs) {
        if (tab.pathname) {
          const resolved = path.resolve(tab.pathname)
          candidateDocsByKey.set(normalizeComparePath(resolved), resolved)
        }
      }
    }

    const sharedBySet = new Set<string>()
    for (const [docKey, docPath] of candidateDocsByKey.entries()) {
      if (docKey === fromKey) continue

      const docDir = path.dirname(docPath)
      const openTabsForDoc = openTabsByKey.get(docKey) ?? []
      const contentsToScan: string[] = []
      for (const tab of openTabsForDoc) {
        if (!tab.isSaved) contentsToScan.push(tab.markdown)
      }

      if (await this._pathExists(docPath)) {
        try {
          const size = await this._statFileSize(docPath)
          if (size > MAX_FILE_BYTES) {
            isFailClosedShared = true
            warnings.push(
              `Skipped oversized file "${path.basename(docPath)}" (>10 MB); treated .assets as shared.`
            )
          } else {
            contentsToScan.push(await this._readTextFile(docPath))
          }
        } catch {
          isFailClosedShared = true
          warnings.push(
            `Unable to read "${path.basename(docPath)}" during reference check; treated .assets as shared.`
          )
        }
      } else if (contentsToScan.length === 0) {
        for (const tab of openTabsForDoc) {
          contentsToScan.push(tab.markdown)
        }
      }

      const matchesAsset = contentsToScan.some((content) =>
        collectRelativeResourceSpans(content).some((span) =>
          doesSpanPointToAssetsDir(span.rawDestination, docDir, oldAssets.dirPath)
        )
      )
      if (matchesAsset) {
        const displayLabel = request.rootPath
          ? toPosixPath(path.relative(request.rootPath, docPath))
          : path.basename(docPath)
        sharedBySet.add(displayLabel || path.basename(docPath))
      }
    }

    const sharedByDocuments = Array.from(sharedBySet).sort()
    const isShared = isFailClosedShared || sharedByDocuments.length > 0

    return {
      hasAssetsDir: true,
      oldAssetsDir: oldAssets.dirPath,
      newAssetsDir: newAssets.dirPath,
      oldAssetsName: oldAssets.dirName,
      newAssetsName: newAssets.dirName,
      imageCount: assetStats.count,
      isShared,
      isFailClosedShared,
      sharedByDocuments,
      referenceCountInSourceDoc,
      warnings
    }
  }

  private isInsensitiveCaseOnlyRename(src: string, dest: string): boolean {
    return isCaseOnlyRenameOnVolume(src, dest, this._isCaseInsensitive)
  }

  private async renameWithCaseSupport(src: string, dest: string): Promise<void> {
    if (path.resolve(src) === path.resolve(dest)) return
    if (this.isInsensitiveCaseOnlyRename(src, dest)) {
      const parsed = path.parse(dest)
      const tempPath = path.join(
        parsed.dir,
        `.inkiva-case-tmp-${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2, 8)}${parsed.ext}`
      )
      await this._renamePath(src, tempPath)
      try {
        await this._renamePath(tempPath, dest)
      } catch (err) {
        try {
          await this._renamePath(tempPath, src)
        } catch {
          // Best-effort rollback
        }
        throw err
      }
      return
    }
    await this._renamePath(src, dest)
  }

  async execute(
    request: AssetsRenameExecuteRequest,
    hooks?: AssetsRenameExecuteHooks
  ): Promise<AssetsRenameExecuteResult> {
    const fromPath = path.resolve(request.fromPath)
    const toPath = path.resolve(request.toPath)

    // TOCTOU re-inspection immediately before mutating filesystem
    const inspection = await this.inspect({
      fromPath,
      toPath,
      rootPath: request.rootPath,
      openTabs: request.openTabs
    })

    const oldAssetsDir = inspection.oldAssetsDir
    const newAssetsDir = inspection.newAssetsDir
    const shouldRenameAssets =
      inspection.hasAssetsDir &&
      oldAssetsDir !== null &&
      newAssetsDir !== null &&
      request.renameAssetsDir &&
      !inspection.isShared &&
      path.resolve(oldAssetsDir) !== path.resolve(newAssetsDir)

    const performMutation = async(): Promise<AssetsRenameExecuteResult> => {
      const blockedError =
        hooks?.beforeMutate?.() ??
        (await hooks?.checkBeforeMutate?.({ fromPath, toPath, shouldRenameAssets })) ??
        null
      if (blockedError) {
        return {
          ok: false,
          error: blockedError,
          assetsRenamed: false,
          actualAssetsDir: oldAssetsDir,
          actualDocPath: fromPath,
          oldAssetsDir,
          newAssetsDir,
          fromPath,
          toPath,
          rewrittenCount: 0,
          isShared: inspection.isShared,
          sharedByDocuments: inspection.sharedByDocuments
        }
      }

      let assetsRenamed = false

      // Check target document collision unless case-only rename on a case-insensitive volume
      if (!this.isInsensitiveCaseOnlyRename(fromPath, toPath) && (await this._pathExists(toPath))) {
        return {
          ok: false,
          error: `Target document already exists: "${path.basename(toPath)}"`,
          assetsRenamed: false,
          actualAssetsDir: oldAssetsDir,
          actualDocPath: fromPath,
          oldAssetsDir,
          newAssetsDir,
          fromPath,
          toPath,
          rewrittenCount: 0,
          isShared: inspection.isShared,
          sharedByDocuments: inspection.sharedByDocuments
        }
      }

      // CE-05 Step 1: Rename .assets directory FIRST before touching .md
      if (shouldRenameAssets && oldAssetsDir && newAssetsDir) {
        if (
          !this.isInsensitiveCaseOnlyRename(oldAssetsDir, newAssetsDir) &&
          (await this._pathExists(newAssetsDir))
        ) {
          return {
            ok: false,
            error: `Target assets directory already exists: "${path.basename(newAssetsDir)}"`,
            assetsRenamed: false,
            actualAssetsDir: oldAssetsDir,
            actualDocPath: fromPath,
            oldAssetsDir,
            newAssetsDir,
            fromPath,
            toPath,
            rewrittenCount: 0,
            isShared: inspection.isShared,
            sharedByDocuments: inspection.sharedByDocuments
          }
        }

        try {
          await this.renameWithCaseSupport(oldAssetsDir, newAssetsDir)
          assetsRenamed = true
        } catch (error) {
          return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            assetsRenamed: false,
            actualAssetsDir: oldAssetsDir,
            actualDocPath: fromPath,
            oldAssetsDir,
            newAssetsDir,
            fromPath,
            toPath,
            rewrittenCount: 0,
            isShared: inspection.isShared,
            sharedByDocuments: inspection.sharedByDocuments
          }
        }
      }

      // Re-verify lifecycle right before moving .md in case caller paused during Step 1.
      const blockedBeforeDocMove = hooks?.beforeMutate?.() ?? null
      if (blockedBeforeDocMove) {
        let rollbackError: unknown = null
        if (assetsRenamed && oldAssetsDir && newAssetsDir) {
          try {
            await this.renameWithCaseSupport(newAssetsDir, oldAssetsDir)
            assetsRenamed = false
          } catch (rbErr) {
            rollbackError = rbErr
          }
        }
        const rollbackFailed = rollbackError !== null
        const actualAssetsDir = assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir
        const errorMsg = rollbackFailed
          ? `${blockedBeforeDocMove}; assets directory rollback also failed (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}). Recovery: document remains at "${fromPath}", assets directory is currently at "${actualAssetsDir}".`
          : blockedBeforeDocMove
        return {
          ok: false,
          error: errorMsg,
          assetsRenamed,
          actualAssetsDir,
          actualDocPath: fromPath,
          rollbackFailed,
          oldAssetsDir,
          newAssetsDir,
          fromPath,
          toPath,
          rewrittenCount: 0,
          isShared: inspection.isShared,
          sharedByDocuments: inspection.sharedByDocuments
        }
      }

      // CE-05 Step 2: Rename .md file
      try {
        await this.renameWithCaseSupport(fromPath, toPath)
      } catch (error) {
        let rollbackError: unknown = null
        if (assetsRenamed && oldAssetsDir && newAssetsDir) {
          try {
            await this.renameWithCaseSupport(newAssetsDir, oldAssetsDir)
            assetsRenamed = false
          } catch (rbErr) {
            rollbackError = rbErr
          }
        }
        const rollbackFailed = rollbackError !== null
        const actualAssetsDir = assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir
        const baseMsg = error instanceof Error ? error.message : String(error)
        const errorMsg = rollbackFailed
          ? `Document rename failed (${baseMsg}); assets directory rollback also failed (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}). Recovery: document remains at "${fromPath}", assets directory is currently at "${actualAssetsDir}" (original: "${oldAssetsDir}").`
          : baseMsg
        return {
          ok: false,
          error: errorMsg,
          assetsRenamed,
          actualAssetsDir,
          actualDocPath: fromPath,
          rollbackFailed,
          oldAssetsDir,
          newAssetsDir,
          fromPath,
          toPath,
          rewrittenCount: 0,
          isShared: inspection.isShared,
          sharedByDocuments: inspection.sharedByDocuments
        }
      }

      // CE-05 Step 3: Atomically update relative image references inside moved .md
      let rewrittenMarkdown: string | undefined
      let rewrittenCount = 0
      let preRewriteBytes: Buffer | null = null
      let didWriteRewrittenDisk = false

      const shouldAttemptRewrite =
        inspection.hasAssetsDir &&
        oldAssetsDir &&
        ((this._rewriteEncryptedAssets && Boolean(this._rewriteDiskFile)) ||
          (!documentEncryptionSessions.isEncryptedPath(fromPath) &&
            !documentEncryptionSessions.isEncryptedPath(toPath)))

      if (shouldAttemptRewrite && oldAssetsDir) {
        const targetAssetsDir = assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir
        if (hooks?.beforeMutate) {
          try {
            preRewriteBytes = await fsPromises.readFile(toPath)
          } catch (backupErr) {
            // Never rewrite links when we cannot back up original raw bytes for safe rollback.
            let docRolledBack = false
            let rollbackError: unknown = null
            const rollbackBlocked = hooks?.canRollback?.({
              fromPath,
              toPath,
              oldAssetsDir,
              newAssetsDir
            }) ?? null
            if (rollbackBlocked) {
              rollbackError = new Error(rollbackBlocked)
            } else if (
              !this.isInsensitiveCaseOnlyRename(toPath, fromPath) &&
              (await this._pathExists(fromPath))
            ) {
              rollbackError = new Error(
                `Original path "${path.basename(fromPath)}" was recreated concurrently; refusing to overwrite.`
              )
            } else {
              try {
                await this.renameWithCaseSupport(toPath, fromPath)
                docRolledBack = true
              } catch (rbDocErr) {
                rollbackError = rbDocErr
              }
            }
            if (!rollbackBlocked && assetsRenamed && oldAssetsDir && newAssetsDir) {
              if (
                !this.isInsensitiveCaseOnlyRename(newAssetsDir, oldAssetsDir) &&
                (await this._pathExists(oldAssetsDir))
              ) {
                const msg = `Original assets directory "${path.basename(oldAssetsDir)}" was recreated concurrently; refusing to overwrite.`
                rollbackError = rollbackError
                  ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${msg}`)
                  : new Error(msg)
              } else {
                try {
                  await this.renameWithCaseSupport(newAssetsDir, oldAssetsDir)
                  assetsRenamed = false
                } catch (rbAssetsErr) {
                  rollbackError = rollbackError
                    ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${rbAssetsErr instanceof Error ? rbAssetsErr.message : String(rbAssetsErr)}`)
                    : rbAssetsErr
                }
              }
            }
            const rollbackFailed = rollbackError !== null || !docRolledBack
            const actualDocPath = docRolledBack ? fromPath : toPath
            const actualAssetsDir = assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir
            const baseMsg = backupErr instanceof Error ? backupErr.message : String(backupErr)
            const errorMsg = rollbackFailed
              ? `Asset link rewrite aborted because raw backup failed (${baseMsg}); rollback incomplete (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}). Recovery: document is at "${actualDocPath}" (original: "${fromPath}"), assets directory is at "${actualAssetsDir}" (original: "${oldAssetsDir}").`
              : `Asset link rewrite aborted because raw backup failed (${baseMsg}); changes were rolled back to "${fromPath}" and "${oldAssetsDir}".`
            return {
              ok: false,
              error: errorMsg,
              assetsRenamed,
              actualAssetsDir,
              actualDocPath,
              rollbackFailed,
              rewriteFailed: true,
              oldAssetsDir,
              newAssetsDir,
              fromPath,
              toPath,
              rewrittenCount: 0,
              isShared: inspection.isShared,
              sharedByDocuments: inspection.sharedByDocuments
            }
          }
        }
        try {
          const diskRewrite = this._rewriteDiskFile
            ? await this._rewriteDiskFile(toPath, (diskContent) =>
              !this._rewriteEncryptedAssets && isEncryptedDocumentContent(diskContent)
                ? { markdown: diskContent, rewrittenCount: 0 }
                : rewriteDocumentAssetLinks({
                  markdown: diskContent,
                  fromDocPath: fromPath,
                  toDocPath: toPath,
                  oldAssetsDir,
                  targetAssetsDir
                })
            )
            : await (async() => {
              const diskContent = await this._readTextFile(toPath)
              if (isEncryptedDocumentContent(diskContent)) {
                return { markdown: diskContent, rewrittenCount: 0 }
              }
              const rewritten = rewriteDocumentAssetLinks({
                markdown: diskContent,
                fromDocPath: fromPath,
                toDocPath: toPath,
                oldAssetsDir,
                targetAssetsDir
              })
              if (rewritten.rewrittenCount > 0) {
                await this._writeTextFile(toPath, rewritten.markdown)
              }
              return rewritten
            })()
          didWriteRewrittenDisk = diskRewrite.rewrittenCount > 0

          const fromKey = normalizeComparePath(fromPath)
          const activeTab = request.openTabs?.find(
            (tab) => tab.pathname && normalizeComparePath(tab.pathname) === fromKey
          )
          if (activeTab && !activeTab.isSaved && !isEncryptedDocumentContent(activeTab.markdown)) {
            const bufferRewrite = rewriteDocumentAssetLinks({
              markdown: activeTab.markdown,
              fromDocPath: fromPath,
              toDocPath: toPath,
              oldAssetsDir,
              targetAssetsDir
            })
            rewrittenMarkdown = bufferRewrite.markdown
            rewrittenCount = bufferRewrite.rewrittenCount
          } else {
            rewrittenMarkdown = diskRewrite.markdown
            rewrittenCount = diskRewrite.rewrittenCount
          }
        } catch (err) {
          // Never report fake success when rewriting links fails: attempt safe rollback
          // without overwriting newer concurrent writes and report exact actual locations.
          let docRolledBack = false
          let rollbackError: unknown = null
          const rollbackBlocked = hooks?.canRollback?.({
            fromPath,
            toPath,
            oldAssetsDir,
            newAssetsDir
          }) ?? null
          if (rollbackBlocked) {
            rollbackError = new Error(rollbackBlocked)
          } else if (
            !this.isInsensitiveCaseOnlyRename(toPath, fromPath) &&
            (await this._pathExists(fromPath))
          ) {
            rollbackError = new Error(
              `Original path "${path.basename(fromPath)}" was recreated concurrently; refusing to overwrite.`
            )
          } else {
            try {
              await this.renameWithCaseSupport(toPath, fromPath)
              docRolledBack = true
            } catch (rbDocErr) {
              rollbackError = rbDocErr
            }
          }
          if (!rollbackBlocked && assetsRenamed && oldAssetsDir && newAssetsDir) {
            if (
              !this.isInsensitiveCaseOnlyRename(newAssetsDir, oldAssetsDir) &&
              (await this._pathExists(oldAssetsDir))
            ) {
              const msg = `Original assets directory "${path.basename(oldAssetsDir)}" was recreated concurrently; refusing to overwrite.`
              rollbackError = rollbackError
                ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${msg}`)
                : new Error(msg)
            } else {
              try {
                await this.renameWithCaseSupport(newAssetsDir, oldAssetsDir)
                assetsRenamed = false
              } catch (rbAssetsErr) {
                rollbackError = rollbackError
                  ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${rbAssetsErr instanceof Error ? rbAssetsErr.message : String(rbAssetsErr)}`)
                  : rbAssetsErr
              }
            }
          }
          const rollbackFailed = rollbackError !== null || !docRolledBack
          const actualDocPath = docRolledBack ? fromPath : toPath
          const actualAssetsDir = assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir
          const baseMsg = err instanceof Error ? err.message : String(err)
          const errorMsg = rollbackFailed
            ? `Asset link rewrite failed (${baseMsg}); rollback incomplete (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}). Recovery: document is at "${actualDocPath}" (original: "${fromPath}"), assets directory is at "${actualAssetsDir}" (original: "${oldAssetsDir}").`
            : `Asset link rewrite failed (${baseMsg}); changes were rolled back to "${fromPath}" and "${oldAssetsDir}".`
          return {
            ok: false,
            error: errorMsg,
            assetsRenamed,
            actualAssetsDir,
            actualDocPath,
            rollbackFailed,
            rewriteFailed: true,
            oldAssetsDir,
            newAssetsDir,
            fromPath,
            toPath,
            rewrittenCount: 0,
            isShared: inspection.isShared,
            sharedByDocuments: inspection.sharedByDocuments
          }
        }
      }

      // Final lifecycle/conflict check immediately before committing receipt:
      // if tab/window retired after Step 3 wrote links, cleanly roll back bytes, .md, and .assets.
      const blockedBeforeCommit = hooks?.beforeMutate?.() ?? null
      if (blockedBeforeCommit) {
        let rollbackError: unknown = null
        let docRolledBack = false
        const rollbackBlocked = hooks?.canRollback?.({
          fromPath,
          toPath,
          oldAssetsDir,
          newAssetsDir
        }) ?? null
        if (rollbackBlocked) {
          rollbackError = new Error(rollbackBlocked)
        } else {
          let bytesIntact = true
          if (didWriteRewrittenDisk) {
            if (preRewriteBytes === null) {
              bytesIntact = false
              rollbackError = new Error('Missing raw backup bytes; refusing to move rewritten document back to original path.')
            } else {
              try {
                if (hooks?.restoreFileBytes) {
                  await hooks.restoreFileBytes(toPath, preRewriteBytes)
                } else {
                  await writeFileAtomic(toPath, preRewriteBytes)
                }
              } catch (rbBytesErr) {
                bytesIntact = false
                rollbackError = rbBytesErr
              }
            }
          }
          // Only move doc and assets back when bytes are intact; otherwise keep
          // the rewritten document paired with its moved assets directory and
          // report rollbackFailed=true with accurate actual paths.
          if (bytesIntact) {
            if (
              !this.isInsensitiveCaseOnlyRename(toPath, fromPath) &&
              (await this._pathExists(fromPath))
            ) {
              const msg = `Original path "${path.basename(fromPath)}" was recreated concurrently; refusing to overwrite.`
              rollbackError = rollbackError
                ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${msg}`)
                : new Error(msg)
            } else {
              try {
                await this.renameWithCaseSupport(toPath, fromPath)
                docRolledBack = true
              } catch (rbDocErr) {
                rollbackError = rollbackError
                  ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${rbDocErr instanceof Error ? rbDocErr.message : String(rbDocErr)}`)
                  : rbDocErr
              }
            }
            if (assetsRenamed && oldAssetsDir && newAssetsDir) {
              if (
                !this.isInsensitiveCaseOnlyRename(newAssetsDir, oldAssetsDir) &&
                (await this._pathExists(oldAssetsDir))
              ) {
                const msg = `Original assets directory "${path.basename(oldAssetsDir)}" was recreated concurrently; refusing to overwrite.`
                rollbackError = rollbackError
                  ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${msg}`)
                  : new Error(msg)
              } else {
                try {
                  await this.renameWithCaseSupport(newAssetsDir, oldAssetsDir)
                  assetsRenamed = false
                } catch (rbAssetsErr) {
                  rollbackError = rollbackError
                    ? new Error(`${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}; ${rbAssetsErr instanceof Error ? rbAssetsErr.message : String(rbAssetsErr)}`)
                    : rbAssetsErr
                }
              }
            }
          }
        }
        const rollbackFailed = rollbackError !== null || !docRolledBack
        const actualDocPath = docRolledBack ? fromPath : toPath
        const actualAssetsDir = assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir
        const errorMsg = rollbackFailed
          ? `${blockedBeforeCommit}; rollback incomplete (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}). Recovery: document is at "${actualDocPath}" (original: "${fromPath}"), assets directory is at "${actualAssetsDir}" (original: "${oldAssetsDir}").`
          : blockedBeforeCommit
        return {
          ok: false,
          error: errorMsg,
          assetsRenamed,
          actualAssetsDir,
          actualDocPath,
          rollbackFailed,
          oldAssetsDir,
          newAssetsDir,
          fromPath,
          toPath,
          rewrittenCount: 0,
          isShared: inspection.isShared,
          sharedByDocuments: inspection.sharedByDocuments
        }
      }

      const finalResult: AssetsRenameExecuteResult = {
        ok: true,
        assetsRenamed,
        actualAssetsDir: assetsRenamed && newAssetsDir ? newAssetsDir : oldAssetsDir,
        actualDocPath: toPath,
        oldAssetsDir,
        newAssetsDir,
        fromPath,
        toPath,
        rewrittenMarkdown,
        rewrittenCount,
        isShared: inspection.isShared,
        sharedByDocuments: inspection.sharedByDocuments
      }
      return hooks?.onCommitSuccess?.(finalResult) ?? finalResult
    }

    return hooks?.runExclusiveCommit ? hooks.runExclusiveCommit(performMutation) : performMutation()
  }
}
