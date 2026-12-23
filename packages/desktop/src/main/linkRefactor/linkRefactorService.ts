import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import iconv from 'iconv-lite'
import {
  applyMarkdownLinkRefactorEdits,
  planMarkdownLinkRefactorForContent
} from '@shared/linkRefactor/linkRefactorEngine'

const MARKDOWN_DOC_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mdown',
  '.mkdn',
  '.mkd',
  '.mdwn',
  '.mdtxt',
  '.mdtext',
  '.mdx'
])

const isMarkdownDocumentName = (name: string): boolean =>
  MARKDOWN_DOC_EXTENSIONS.has(path.extname(name).toLowerCase())
import type { LocalHistoryCreateRequest, LocalHistoryEntry } from '@shared/types/documentIntelligence'
import type {
  LinkRefactorApplyRequest,
  LinkRefactorApplyResult,
  LinkRefactorFilePlan,
  LinkRefactorInspectRequest,
  LinkRefactorInspectResult,
  LinkRefactorOpenTabInput,
  LinkRefactorUpdatedFile
} from '@shared/types/linkRefactor'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { guessEncoding } from '../filesystem/encoding'
import { writeFile } from '../filesystem'
import { isIgnoredByInkivaIgnore, loadInkivaIgnoreRules } from '../tagsTasks/tagsTasksService'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const LINK_REFACTOR_MAX_FILES = 5000
export const LINK_REFACTOR_MAX_FILE_BYTES = 10 * 1024 * 1024

const HARD_IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])

export interface LinkRefactorServiceDeps {
  createSnapshot: (request: LocalHistoryCreateRequest) => Promise<LocalHistoryEntry>
  writeMarkdownFile?: (filePath: string, markdown: string, meta?: {
    adjustLineEndingOnSave?: boolean
    lineEnding?: 'lf' | 'crlf'
    encoding?: { encoding: string; isBom: boolean }
  }) => Promise<void>
  maxFiles?: number
}

const normalizeComparePath = (candidate: string): string =>
  process.platform === 'win32' ? candidate.toLowerCase() : candidate

const resolveCanonicalWithExistingAncestor = async(candidatePath: string): Promise<string> => {
  const resolved = path.resolve(candidatePath)
  const trailingSegments: string[] = []
  let current = resolved

  while (true) {
    try {
      const real = await fs.realpath(current)
      return trailingSegments.length === 0
        ? real
        : path.join(real, ...trailingSegments.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) {
        return resolved
      }
      trailingSegments.push(path.basename(current))
      current = parent
    }
  }
}

const resolveWorkspaceRealRoot = async(workspaceRoot: unknown): Promise<string | null> => {
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || workspaceRoot.includes('\0')) {
    return null
  }
  try {
    const realRoot = await fs.realpath(path.resolve(workspaceRoot))
    const stat = await fs.stat(realRoot)
    return stat.isDirectory() ? realRoot : null
  } catch {
    return null
  }
}

const isSameOrUnderCanonicalPath = (
  candidate: string,
  root: string
): boolean => {
  const cmpCandidate = normalizeComparePath(candidate)
  const cmpRoot = normalizeComparePath(root)
  return cmpCandidate === cmpRoot || cmpCandidate.startsWith(`${cmpRoot}${path.sep}`)
}

const defaultWriteMarkdownFile = async(
  filePath: string,
  markdown: string,
  meta?: {
    adjustLineEndingOnSave?: boolean
    lineEnding?: 'lf' | 'crlf'
    encoding?: { encoding: string; isBom: boolean }
  }
): Promise<void> => {
  const encodingName = meta?.encoding?.encoding || 'utf8'
  const addBOM = Boolean(meta?.encoding?.isBom)
  const encoded = iconv.encode(markdown, iconv.encodingExists(encodingName) ? encodingName : 'utf8', {
    addBOM
  })
  await writeFile(filePath, encoded)
}

const readFileRawAndMeta = async(filePath: string): Promise<{
  content: string
  lineEnding: 'lf' | 'crlf'
  isBom: boolean
  encoding: string
  adjustLineEndingOnSave: boolean
}> => {
  const buffer = await fs.readFile(filePath)
  const detected = guessEncoding(buffer, true)
  const encodingName = iconv.encodingExists(detected.encoding) ? detected.encoding : 'utf8'
  const content = iconv.decode(buffer, encodingName)
  return {
    content,
    lineEnding: content.includes('\r\n') ? 'crlf' : 'lf',
    isBom: Boolean(detected.isBom),
    encoding: encodingName,
    adjustLineEndingOnSave: false
  }
}

export class LinkRefactorService {
  private readonly createSnapshot: (request: LocalHistoryCreateRequest) => Promise<LocalHistoryEntry>
  private readonly writeDiskFile: NonNullable<LinkRefactorServiceDeps['writeMarkdownFile']>
  private readonly maxFiles: number

  constructor(deps: LinkRefactorServiceDeps) {
    this.createSnapshot = deps.createSnapshot
    this.writeDiskFile = deps.writeMarkdownFile ?? defaultWriteMarkdownFile
    this.maxFiles =
      typeof deps.maxFiles === 'number' && deps.maxFiles > 0
        ? deps.maxFiles
        : LINK_REFACTOR_MAX_FILES
  }

  private async buildOpenTabMap(
    openTabs: readonly LinkRefactorOpenTabInput[] | undefined
  ): Promise<Map<string, LinkRefactorOpenTabInput>> {
    const map = new Map<string, LinkRefactorOpenTabInput>()
    if (!Array.isArray(openTabs)) return map
    for (const tab of openTabs) {
      if (!tab?.pathname || typeof tab.markdown !== 'string') continue
      const canonical = await resolveCanonicalWithExistingAncestor(tab.pathname)
      map.set(normalizeComparePath(canonical), tab)
    }
    return map
  }

  async inspect(request: LinkRefactorInspectRequest): Promise<LinkRefactorInspectResult> {
    const realRoot = await resolveWorkspaceRealRoot(request?.workspaceRoot)
    const emptyResult: LinkRefactorInspectResult = {
      workspaceRoot: realRoot,
      fromPath: request?.fromPath ?? '',
      toPath: request?.toPath ?? '',
      pathKind: request?.pathKind === 'directory' ? 'directory' : 'file',
      files: [],
      totalFiles: 0,
      totalLinks: 0,
      truncated: false
    }
    if (!realRoot || !request?.fromPath || !request?.toPath) {
      return emptyResult
    }

    const canonicalFrom = await resolveCanonicalWithExistingAncestor(request.fromPath)
    const canonicalTo = await resolveCanonicalWithExistingAncestor(request.toPath)
    if (normalizeComparePath(canonicalFrom) === normalizeComparePath(canonicalTo)) {
      return emptyResult
    }

    const { rules: ignoreRules } = await loadInkivaIgnoreRules(realRoot)
    const openTabMap = await this.buildOpenTabMap(request.openTabs)

    const files: LinkRefactorFilePlan[] = []
    let scannedCount = 0
    let truncated = false
    let totalLinks = 0

    const queue: string[] = [realRoot]
    while (queue.length > 0 && !truncated) {
      const currentDir = queue.shift()
      if (!currentDir) continue
      let entries: Dirent[]
      try {
        entries = await fs.readdir(currentDir, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))

      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const fullPath = path.join(currentDir, entry.name)
        const relPath = path.relative(realRoot, fullPath).split(path.sep).join('/')

        if (entry.isDirectory()) {
          if (HARD_IGNORED_DIRECTORIES.has(entry.name)) continue
          if (isIgnoredByInkivaIgnore(relPath, true, ignoreRules)) continue
          queue.push(fullPath)
          continue
        }

        if (!entry.isFile() || !isMarkdownDocumentName(entry.name)) continue
        if (isIgnoredByInkivaIgnore(relPath, false, ignoreRules)) continue

        scannedCount += 1
        if (scannedCount > this.maxFiles) {
          truncated = true
          break
        }

        let realFile: string
        try {
          realFile = await fs.realpath(fullPath)
        } catch {
          continue
        }
        if (!isPathWithinRealRoot(realRoot, realFile)) continue
        if (
          documentEncryptionSessions.isEncryptedPath(fullPath) ||
          documentEncryptionSessions.isEncryptedPath(realFile)
        ) {
          continue
        }

        // Only inspect inbound references outside the moved/renamed target itself
        if (
          request.pathKind === 'file'
            ? normalizeComparePath(realFile) === normalizeComparePath(canonicalTo)
            : isSameOrUnderCanonicalPath(realFile, canonicalTo)
        ) {
          continue
        }

        const openTab = openTabMap.get(normalizeComparePath(realFile))
        let content: string
        let isDirtyOpenTab = false
        if (openTab && !openTab.isSaved) {
          content = openTab.markdown
          isDirtyOpenTab = true
        } else {
          try {
            const stat = await fs.stat(realFile)
            if (stat.size > LINK_REFACTOR_MAX_FILE_BYTES) continue
            const loaded = await readFileRawAndMeta(realFile)
            content = loaded.content
          } catch {
            continue
          }
        }
        if (isEncryptedDocumentContent(content)) continue

        const plan = planMarkdownLinkRefactorForContent({
          docPath: realFile,
          content,
          fromPath: canonicalFrom,
          toPath: canonicalTo,
          pathKind: request.pathKind
        })

        if (plan.occurrences.length > 0) {
          totalLinks += plan.occurrences.length
          files.push({
            filePath: realFile,
            relativePath: relPath,
            matchCount: plan.occurrences.length,
            occurrences: plan.occurrences,
            selectedByDefault: true,
            isDirtyOpenTab
          })
        }
      }
    }

    return {
      workspaceRoot: realRoot,
      fromPath: canonicalFrom,
      toPath: canonicalTo,
      pathKind: request.pathKind === 'directory' ? 'directory' : 'file',
      files,
      totalFiles: files.length,
      totalLinks,
      truncated
    }
  }

  async apply(request: LinkRefactorApplyRequest): Promise<LinkRefactorApplyResult> {
    const realRoot = await resolveWorkspaceRealRoot(request?.workspaceRoot)
    if (
      !realRoot ||
      !request?.fromPath ||
      !request?.toPath ||
      !Array.isArray(request.selectedFilePaths) ||
      request.selectedFilePaths.length === 0
    ) {
      return {
        updatedFiles: [],
        skippedFiles: [],
        totalUpdatedFiles: 0,
        totalUpdatedLinks: 0,
        snapshotCount: 0
      }
    }

    const canonicalFrom = await resolveCanonicalWithExistingAncestor(request.fromPath)
    const canonicalTo = await resolveCanonicalWithExistingAncestor(request.toPath)
    const openTabMap = await this.buildOpenTabMap(request.openTabs)
    const pathKind = request.pathKind === 'directory' ? 'directory' : 'file'

    const updatedFiles: LinkRefactorUpdatedFile[] = []
    const skippedFiles: string[] = []
    const seen = new Set<string>()
    let totalUpdatedLinks = 0
    let snapshotCount = 0

    for (const rawSelected of request.selectedFilePaths) {
      if (!rawSelected || typeof rawSelected !== 'string' || rawSelected.includes('\0')) continue
      let realFile: string
      try {
        const lstat = await fs.lstat(path.resolve(rawSelected))
        if (lstat.isSymbolicLink() || !lstat.isFile()) {
          skippedFiles.push(rawSelected)
          continue
        }
        realFile = await fs.realpath(path.resolve(rawSelected))
      } catch {
        skippedFiles.push(rawSelected)
        continue
      }

      if (
        !isPathWithinRealRoot(realRoot, realFile) ||
        !isMarkdownDocumentName(realFile) ||
        documentEncryptionSessions.isEncryptedPath(rawSelected) ||
        documentEncryptionSessions.isEncryptedPath(realFile)
      ) {
        skippedFiles.push(rawSelected)
        continue
      }

      const cmpKey = normalizeComparePath(realFile)
      if (seen.has(cmpKey)) continue
      seen.add(cmpKey)

      const relPath = path.relative(realRoot, realFile).split(path.sep).join('/')
      const openTab = openTabMap.get(cmpKey)
      const isDirtyOpenTab = Boolean(openTab && !openTab.isSaved)

      let originalContent: string
      let lineEnding: 'lf' | 'crlf'
      let isBom = false
      let encoding = 'utf8'
      let adjustLineEndingOnSave = false

      if (isDirtyOpenTab && openTab) {
        originalContent = openTab.markdown
        lineEnding = originalContent.includes('\r\n') ? 'crlf' : 'lf'
      } else {
        try {
          const stat = await fs.stat(realFile)
          if (stat.size > LINK_REFACTOR_MAX_FILE_BYTES) {
            skippedFiles.push(realFile)
            continue
          }
          const loaded = await readFileRawAndMeta(realFile)
          originalContent = loaded.content
          lineEnding = loaded.lineEnding
          isBom = loaded.isBom
          encoding = loaded.encoding
          adjustLineEndingOnSave = loaded.adjustLineEndingOnSave
        } catch {
          skippedFiles.push(realFile)
          continue
        }
      }
      if (isEncryptedDocumentContent(originalContent)) {
        skippedFiles.push(realFile)
        continue
      }

      const applied = applyMarkdownLinkRefactorEdits({
        docPath: realFile,
        content: originalContent,
        fromPath: canonicalFrom,
        toPath: canonicalTo,
        pathKind
      })

      if (applied.updatedCount === 0 || applied.markdown === originalContent) {
        skippedFiles.push(realFile)
        continue
      }

      try {
        await this.createSnapshot({
          filePath: realFile,
          content: originalContent,
          reason: 'before-external-change',
          label: 'BL-078 link refactor',
          encoding,
          isBom,
          lineEnding
        })
        snapshotCount += 1
      } catch {
        skippedFiles.push(realFile)
        continue
      }

      if (!isDirtyOpenTab) {
        try {
          await this.writeDiskFile(realFile, applied.markdown, {
            adjustLineEndingOnSave,
            lineEnding,
            encoding: { encoding, isBom }
          })
        } catch {
          skippedFiles.push(realFile)
          continue
        }
      }

      totalUpdatedLinks += applied.updatedCount
      updatedFiles.push({
        filePath: realFile,
        relativePath: relPath,
        updatedCount: applied.updatedCount,
        updatedMarkdown: applied.markdown,
        writtenToDisk: !isDirtyOpenTab
      })
    }

    return {
      updatedFiles,
      skippedFiles,
      totalUpdatedFiles: updatedFiles.length,
      totalUpdatedLinks,
      snapshotCount
    }
  }
}
