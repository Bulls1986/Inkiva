import { randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { detectFrontmatterEnd, isFenceClose, matchFenceOpen } from '@inkiva/doc-core'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { applyMarkdownLinkRefactorEdits } from '@shared/linkRefactor/linkRefactorEngine'
import type {
  BatchRefactorBrokenImageLink,
  BatchRefactorExecuteResult,
  BatchRefactorPreviewEntry,
  BatchRefactorRenameEntry,
  BatchRefactorRollbackResult,
  BatchRefactorRule,
  BatchRefactorSnapshotManifest
} from '@shared/types/workspaceExt'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { extractMarkdownAssetReferences } from '../orphanImages/assetReferenceScanner'
import { isIgnoredByInkivaIgnore, loadInkivaIgnoreRules } from '../tagsTasks/tagsTasksService'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const BATCH_REFACTOR_MAX_FILES = 2000
const IGNORED_DIRS = new Set(['.git', 'node_modules'])
const MARKDOWN_EXTS = new Set(['.md', '.markdown'])
const IMAGE_EXTS = new Set([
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
const SAFE_SNAPSHOT_ID_RE = /^[A-Za-z0-9_-]{4,80}$/
const NOTION_HEX_ID_SUFFIX_RE = /^(.*?)[ \-_]+[0-9a-fA-F]{32}$/
const EXTERNAL_URL_RE = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|\/|\\|#)/
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[/\\]/
const DOUBLE_ENCODED_BYTE_RE = /%25([0-9a-fA-F]{2})/gi
const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin'

export interface BatchRefactorExecuteOptions {
  workspaceRoot: string | null
  rules: readonly BatchRefactorRule[]
  snapshotBaseDir?: string
  readOnlyPaths?: readonly string[]
  dryRun?: boolean
  createSnapshotHook?: (manifest: BatchRefactorSnapshotManifest) => Promise<void>
}

export interface BatchRefactorRollbackOptions {
  workspaceRoot: string | null
  snapshotId: string
  snapshotBaseDir?: string
}

async function atomicWriteFile(targetPath: string, data: string | Buffer, mode?: number): Promise<void> {
  const dir = path.dirname(targetPath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = path.join(dir, `.inkiva-refactor-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmpPath, data, mode !== undefined ? { mode } : undefined)
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

function getDefaultSnapshotBaseDir(): string {
  // Lazy require keeps unit tests isolated from Electron startup
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as { app: { getPath: (name: string) => string } }
  return path.join(electron.app.getPath('userData'), 'sidecar', 'batch-refactor-snapshots')
}

function fsKey(targetPath: string): string {
  const normalized = path.resolve(targetPath)
  return CASE_INSENSITIVE_FS ? normalized.toLowerCase() : normalized
}

function toPosixRelative(fromDir: string, toTarget: string): string {
  const rel = path.relative(fromDir, toTarget).replace(/\\/g, '/')
  if (!rel) return '.'
  return rel.startsWith('../') || rel.startsWith('./') ? rel : `./${rel}`
}

function splitDestSuffix(rawDest: string): { targetPart: string; suffix: string } {
  const qIdx = rawDest.indexOf('?')
  const hIdx = rawDest.indexOf('#')
  const splitAt = qIdx !== -1 && hIdx !== -1 ? Math.min(qIdx, hIdx) : Math.max(qIdx, hIdx)
  if (splitAt === -1) return { targetPart: rawDest, suffix: '' }
  return { targetPart: rawDest.slice(0, splitAt), suffix: rawDest.slice(splitAt) }
}

function isExternalOrAbsoluteDest(rawDest: string): boolean {
  const trimmed = rawDest.trim()
  if (!trimmed) return true
  if (WINDOWS_DRIVE_RE.test(trimmed)) return true
  return EXTERNAL_URL_RE.test(trimmed)
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function stripNotionHexStem(stem: string): string | null {
  const match = NOTION_HEX_ID_SUFFIX_RE.exec(stem)
  if (!match) return null
  const cleaned = match[1].trim()
  return cleaned.length > 0 ? cleaned : null
}

function stripNotionHexFromBasename(name: string, kind: 'file' | 'directory'): {
  cleanStem: string
  ext: string
} | null {
  if (kind === 'directory') {
    const clean = stripNotionHexStem(name)
    return clean ? { cleanStem: clean, ext: '' } : null
  }
  const ext = path.extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  const clean = stripNotionHexStem(stem)
  return clean ? { cleanStem: clean, ext } : null
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function pathDepth(p: string): number {
  return p.split(path.sep).filter(Boolean).length
}

/**
 * Compute collision-free bottom-up renames (files first, deepest dirs last).
 * Reversing this list yields the exact safe rollback order (shallowest dirs first, files last).
 */
function planNotionHexIdRenames(input: {
  allDirs: readonly string[]
  allEntriesByParent: ReadonlyMap<string, readonly string[]>
  renamableFiles: ReadonlySet<string>
  realRoot: string
}): BatchRefactorRenameEntry[] {
  const fileRenames: BatchRefactorRenameEntry[] = []
  const dirRenames: BatchRefactorRenameEntry[] = []

  const parents = Array.from(input.allEntriesByParent.keys()).sort((a, b) => a.localeCompare(b))
  for (const parent of parents) {
    const children = [...(input.allEntriesByParent.get(parent) ?? [])].sort((a, b) =>
      a.localeCompare(b)
    )
    const occupied = new Set<string>()
    for (const childPath of children) {
      occupied.add(fsKey(childPath))
    }

    for (const childPath of children) {
      const isDir = input.allDirs.includes(childPath)
      const isFile = !isDir && input.renamableFiles.has(childPath)
      if (!isDir && !isFile) continue

      const baseName = path.basename(childPath)
      const stripped = stripNotionHexFromBasename(baseName, isDir ? 'directory' : 'file')
      if (!stripped) continue

      let targetName = `${stripped.cleanStem}${stripped.ext}`
      let candidate = path.join(parent, targetName)
      let suffix = 2
      while (fsKey(candidate) !== fsKey(childPath) && occupied.has(fsKey(candidate))) {
        targetName = `${stripped.cleanStem} (${suffix})${stripped.ext}`
        candidate = path.join(parent, targetName)
        suffix += 1
      }
      if (fsKey(candidate) === fsKey(childPath)) continue
      if (!isPathWithinRealRoot(input.realRoot, childPath)) continue
      if (!isPathWithinRealRoot(input.realRoot, candidate)) continue

      occupied.delete(fsKey(childPath))
      occupied.add(fsKey(candidate))

      const entry: BatchRefactorRenameEntry = {
        fromPath: childPath,
        toPath: candidate,
        kind: isDir ? 'directory' : 'file'
      }
      if (isDir) dirRenames.push(entry)
      else fileRenames.push(entry)
    }
  }

  dirRenames.sort((a, b) => {
    const depthDiff = pathDepth(b.fromPath) - pathDepth(a.fromPath)
    return depthDiff !== 0 ? depthDiff : a.fromPath.localeCompare(b.fromPath)
  })
  fileRenames.sort((a, b) => a.fromPath.localeCompare(b.fromPath))

  return [...fileRenames, ...dirRenames]
}

async function resolveExistingLocalFile(
  realRoot: string,
  baseDir: string,
  rawTargetPart: string,
  knownFileKeys: ReadonlySet<string>
): Promise<string | null> {
  const decoded = safeDecodeUri(rawTargetPart).replace(/\\/g, '/')
  if (!decoded || decoded.includes('\0')) return null
  const candidate = path.resolve(baseDir, decoded)
  if (!isPathWithinRealRoot(realRoot, candidate)) return null
  if (knownFileKeys.has(fsKey(candidate))) return candidate
  try {
    const st = await fs.lstat(candidate)
    if (st.isSymbolicLink() || !st.isFile()) return null
    const real = await fs.realpath(candidate)
    return isPathWithinRealRoot(realRoot, real) ? real : null
  } catch {
    return null
  }
}

async function fixDoubleEncodedLinksInMarkdown(input: {
  originalText: string
  docPath: string
  realRoot: string
  knownFileKeys: ReadonlySet<string>
}): Promise<{ nextText: string; changeCount: number }> {
  if (!input.originalText.includes('%25')) {
    return { nextText: input.originalText, changeCount: 0 }
  }
  const eol = input.originalText.includes('\r\n') ? '\r\n' : '\n'
  const lines = input.originalText.split(/\r\n|\n/)
  const fmEnd = detectFrontmatterEnd(lines)
  const docDir = path.dirname(input.docPath)
  const bodyStart = fmEnd >= 0 ? fmEnd + 1 : 0
  let fence: { char: string; len: number } | null = null
  let changeCount = 0

  const mdLinkDestRe = /(!?\[[^\]]*\]\()([^)\s]+)((?:\s+["'][^"']*["'])?\))/g

  for (let i = bodyStart; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (fence) {
      if (isFenceClose(line, fence.char, fence.len)) fence = null
      continue
    }
    const opened = matchFenceOpen(line)
    if (opened) {
      fence = opened
      continue
    }
    if (!line.includes('%25')) continue

    const matches = Array.from(line.matchAll(mdLinkDestRe))
    if (matches.length === 0) continue

    let updatedLine = ''
    let cursor = 0
    for (const m of matches) {
      const fullStart = m.index ?? 0
      const prefix = m[1]
      const rawDest = m[2]
      const closing = m[3]
      // Skip inline code spans (odd count of unescaped backticks before match)
      const backticksBefore = (line.slice(0, fullStart).match(/(?<!\\)`/g) ?? []).length
      if (
        backticksBefore % 2 === 1 ||
        !rawDest.includes('%25') ||
        isExternalOrAbsoluteDest(rawDest)
      ) {
        continue
      }
      const { targetPart, suffix } = splitDestSuffix(rawDest)
      const singleUnescaped = targetPart.replace(DOUBLE_ENCODED_BYTE_RE, '%$1')
      if (singleUnescaped === targetPart) continue

      const exists = await resolveExistingLocalFile(
        input.realRoot,
        docDir,
        singleUnescaped,
        input.knownFileKeys
      )
      if (!exists) continue

      const destStart = fullStart + prefix.length
      updatedLine += line.slice(cursor, destStart) + `${singleUnescaped}${suffix}`
      cursor = destStart + rawDest.length
      changeCount += 1
      void closing
    }
    if (cursor > 0) {
      updatedLine += line.slice(cursor)
      lines[i] = updatedLine
    }
  }

  return {
    nextText: changeCount > 0 ? lines.join(eol) : input.originalText,
    changeCount
  }
}

function buildImageLookupIndex(imagePaths: readonly string[]): {
  byExactBase: Map<string, string[]>
  byLowerBase: Map<string, string[]>
  byStrippedLowerBase: Map<string, string[]>
} {
  const byExactBase = new Map<string, string[]>()
  const byLowerBase = new Map<string, string[]>()
  const byStrippedLowerBase = new Map<string, string[]>()

  const push = (map: Map<string, string[]>, key: string, value: string): void => {
    const list = map.get(key)
    if (list) list.push(value)
    else map.set(key, [value])
  }

  for (const imgPath of imagePaths) {
    const base = path.basename(imgPath)
    push(byExactBase, base, imgPath)
    push(byLowerBase, base.toLowerCase(), imgPath)
    const stripped = stripNotionHexFromBasename(base, 'file')
    if (stripped) {
      push(byStrippedLowerBase, `${stripped.cleanStem}${stripped.ext}`.toLowerCase(), imgPath)
    }
  }

  return { byExactBase, byLowerBase, byStrippedLowerBase }
}

function replaceLinkDestinationOutsideCode(
  markdown: string,
  oldDest: string,
  newDest: string
): { nextText: string; count: number } {
  if (oldDest === newDest) return { nextText: markdown, count: 0 }
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.split(/\r\n|\n/)
  const fmEnd = detectFrontmatterEnd(lines)
  const bodyStart = fmEnd >= 0 ? fmEnd + 1 : 0
  let fence: { char: string; len: number } | null = null
  let count = 0
  const destRe = new RegExp(`(!\\[[^\\]]*\\]\\()${escapeRegExp(oldDest)}(?=[\\s)])`, 'g')

  for (let i = bodyStart; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (fence) {
      if (isFenceClose(line, fence.char, fence.len)) fence = null
      continue
    }
    const opened = matchFenceOpen(line)
    if (opened) {
      fence = opened
      continue
    }
    if (!line.includes(oldDest)) continue
    destRe.lastIndex = 0
    lines[i] = line.replace(destRe, (_m, prefix: string) => {
      count += 1
      return `${prefix}${newDest}`
    })
  }

  return {
    nextText: count > 0 ? lines.join(eol) : markdown,
    count
  }
}

async function repairBrokenImageLinksInMarkdown(input: {
  originalText: string
  docPath: string
  realRoot: string
  knownFileKeys: ReadonlySet<string>
  imageIndex: ReturnType<typeof buildImageLookupIndex>
}): Promise<{
  nextText: string
  changeCount: number
  unresolved: BatchRefactorBrokenImageLink[]
}> {
  const refs = extractMarkdownAssetReferences(input.originalText)
  const docDir = path.dirname(input.docPath)
  const seen = new Set<string>()
  let curText = input.originalText
  let changeCount = 0
  const unresolved: BatchRefactorBrokenImageLink[] = []

  for (const rawDest of refs.staticDestinations) {
    if (seen.has(rawDest) || isExternalOrAbsoluteDest(rawDest)) continue
    seen.add(rawDest)

    const { targetPart, suffix } = splitDestSuffix(rawDest)
    const decoded = safeDecodeUri(targetPart)
    const ext = path.extname(decoded).toLowerCase()
    if (!IMAGE_EXTS.has(ext)) continue

    const existing = await resolveExistingLocalFile(
      input.realRoot,
      docDir,
      targetPart,
      input.knownFileKeys
    )
    if (existing) continue

    const baseName = path.posix.basename(decoded.replace(/\\/g, '/'))
    const strippedObj = stripNotionHexFromBasename(baseName, 'file')
    const strippedKey = strippedObj
      ? `${strippedObj.cleanStem}${strippedObj.ext}`.toLowerCase()
      : baseName.toLowerCase()

    const exactMatches = input.imageIndex.byExactBase.get(baseName) ?? []
    const lowerMatches = input.imageIndex.byLowerBase.get(baseName.toLowerCase()) ?? []
    const strippedMatches = input.imageIndex.byStrippedLowerBase.get(strippedKey) ?? []

    const uniqueMatch =
      exactMatches.length === 1
        ? exactMatches[0]
        : lowerMatches.length === 1
          ? lowerMatches[0]
          : strippedMatches.length === 1
            ? strippedMatches[0]
            : null

    if (uniqueMatch && isPathWithinRealRoot(input.realRoot, uniqueMatch)) {
      const rel = toPosixRelative(docDir, uniqueMatch).replaceAll(' ', '%20')
      const replaced = replaceLinkDestinationOutsideCode(curText, rawDest, `${rel}${suffix}`)
      if (replaced.count > 0) {
        curText = replaced.nextText
        changeCount += replaced.count
        continue
      }
    }

    unresolved.push({ filePath: input.docPath, destination: rawDest })
  }

  return { nextText: curText, changeCount, unresolved }
}

function applyLegacyRulesToMarkdown(
  originalText: string,
  rules: readonly BatchRefactorRule[]
): { nextText: string; changeCount: number } {
  const eol = originalText.includes('\r\n') ? '\r\n' : '\n'
  const lines = originalText.split(/\r\n|\n/)
  const fmEnd = detectFrontmatterEnd(lines)
  let changeCount = 0

  // 1. Line-level frontmatter key renames preserving body byte-for-byte
  const fmRenameRules = rules.filter(
    (r): r is Extract<BatchRefactorRule, { kind: 'frontmatter-rename-key' }> =>
      r.kind === 'frontmatter-rename-key' && Boolean(r.fromKey.trim()) && Boolean(r.toKey.trim())
  )
  if (fmEnd > 0 && fmRenameRules.length > 0) {
    for (let i = 1; i < fmEnd; i += 1) {
      let line = lines[i] ?? ''
      for (const rule of fmRenameRules) {
        const escaped = escapeRegExp(rule.fromKey)
        const keyRe = new RegExp(`^(\\s*)${escaped}(\\s*:)`)
        if (keyRe.test(line)) {
          line = line.replace(keyRe, (_m, lead: string, sep: string) => `${lead}${rule.toKey}${sep}`)
          changeCount += 1
        }
      }
      lines[i] = line
    }
  }

  // 2. Body rules outside YAML frontmatter & fenced code blocks
  const hasWikiRule = rules.some((r) => r.kind === 'wikilink-to-markdown')
  const prefixRules = rules.filter(
    (r): r is Extract<BatchRefactorRule, { kind: 'replace-link-prefix' }> =>
      r.kind === 'replace-link-prefix' && Boolean(r.fromPrefix)
  )

  if (hasWikiRule || prefixRules.length > 0) {
    let fence: { char: string; len: number } | null = null
    const bodyStart = fmEnd >= 0 ? fmEnd + 1 : 0
    for (let i = bodyStart; i < lines.length; i += 1) {
      let line = lines[i] ?? ''
      if (fence) {
        if (isFenceClose(line, fence.char, fence.len)) {
          fence = null
        }
        continue
      }
      const opened = matchFenceOpen(line)
      if (opened) {
        fence = opened
        continue
      }

      if (hasWikiRule) {
        line = line.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, rawTarget, rawAlias) => {
          const target = String(rawTarget).trim().replace(/^\/+/, '')
          const alias = String(rawAlias ?? path.posix.basename(target)).trim()
          const relTarget = target.startsWith('./') || target.startsWith('../') ? target : `./${target}`
          changeCount += 1
          return `![${alias}](${relTarget})`
        })
        line = line.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, rawTarget, rawAlias) => {
          const targetClean = String(rawTarget).trim().replace(/^\/+/, '')
          const alias = String(rawAlias ?? targetClean).trim()
          const withExt = targetClean.includes('.') ? targetClean : `${targetClean}.md`
          const relTarget = withExt.startsWith('./') || withExt.startsWith('../') ? withExt : `./${withExt}`
          changeCount += 1
          return `[${alias}](${relTarget})`
        })
      }

      for (const rule of prefixRules) {
        const escaped = escapeRegExp(rule.fromPrefix)
        const linkRe = new RegExp(`(\\]\\()${escaped}`, 'g')
        if (linkRe.test(line)) {
          linkRe.lastIndex = 0
          line = line.replace(linkRe, () => {
            changeCount += 1
            return `](${rule.toPrefix}`
          })
        }
      }

      lines[i] = line
    }
  }

  return {
    nextText: lines.join(eol),
    changeCount
  }
}

async function normalizeReadOnlySet(paths: readonly string[] | undefined): Promise<Set<string>> {
  const out = new Set<string>()
  if (!paths) return out
  for (const p of paths) {
    if (!p) continue
    out.add(path.resolve(p))
    try {
      out.add(await fs.realpath(p))
    } catch {
      // ignore nonexistent path
    }
  }
  return out
}

export async function executeBatchRefactor(
  options: BatchRefactorExecuteOptions
): Promise<BatchRefactorExecuteResult> {
  if (!options.workspaceRoot || typeof options.workspaceRoot !== 'string' || options.workspaceRoot.includes('\0')) {
    return {
      ok: false,
      snapshotId: null,
      modifiedFiles: [],
      skippedEncryption: [],
      skippedReadOnly: [],
      skippedSymlinks: [],
      previews: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is required'
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(options.workspaceRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return {
        ok: false,
        snapshotId: null,
        modifiedFiles: [],
        skippedEncryption: [],
        skippedReadOnly: [],
        skippedSymlinks: [],
        previews: [],
        errorCode: 'INVALID_WORKSPACE',
        message: 'Workspace root must be a directory'
      }
    }
  } catch {
    return {
      ok: false,
      snapshotId: null,
      modifiedFiles: [],
      skippedEncryption: [],
      skippedReadOnly: [],
      skippedSymlinks: [],
      previews: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is inaccessible'
    }
  }

  const readOnlySet = await normalizeReadOnlySet(options.readOnlyPaths)
  const { rules: ignoreRules } = await loadInkivaIgnoreRules(realRoot)
  const skippedEncryption: string[] = []
  const skippedReadOnly: string[] = []
  const skippedSymlinks: string[] = []
  const previews: BatchRefactorPreviewEntry[] = []
  const brokenImageLinks: BatchRefactorBrokenImageLink[] = []

  const hasStripHexRule = options.rules.some((r) => r.kind === 'notion-strip-hex-id')
  const hasDoubleEncodedRule = options.rules.some((r) => r.kind === 'fix-double-encoded-links')
  const hasBrokenImageRule = options.rules.some((r) => r.kind === 'repair-broken-image-links')

  interface ScannedMdDoc {
    realTarget: string
    mode: number
    rawText: string
  }

  const mdDocs: ScannedMdDoc[] = []
  const imageFiles: string[] = []
  const knownFileKeys = new Set<string>()
  const allDirs: string[] = []
  const allEntriesByParent = new Map<string, string[]>()
  const renamableFiles = new Set<string>()

  const stack: string[] = [realRoot]
  let scannedCount = 0

  while (stack.length > 0 && scannedCount < BATCH_REFACTOR_MAX_FILES) {
    const dir = stack.pop()
    if (!dir) continue
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    const parentChildren: string[] = []

    for (const entry of entries) {
      if (scannedCount >= BATCH_REFACTOR_MAX_FILES) break
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue

      const candidate = path.join(dir, entry.name)
      const relPosix = path.relative(realRoot, candidate).replace(/\\/g, '/')

      let lstat: Awaited<ReturnType<typeof fs.lstat>>
      try {
        lstat = await fs.lstat(candidate)
      } catch {
        continue
      }

      if (lstat.isSymbolicLink()) {
        try {
          const realTarget = await fs.realpath(candidate)
          if (!isPathWithinRealRoot(realRoot, realTarget)) {
            skippedSymlinks.push(candidate)
          } else {
            skippedSymlinks.push(realTarget)
          }
        } catch {
          skippedSymlinks.push(candidate)
        }
        continue
      }

      if (isIgnoredByInkivaIgnore(relPosix, lstat.isDirectory(), ignoreRules)) {
        continue
      }

      if (lstat.isDirectory()) {
        allDirs.push(candidate)
        parentChildren.push(candidate)
        stack.push(candidate)
        continue
      }

      if (!lstat.isFile()) continue
      const realTarget = await fs.realpath(candidate)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        skippedSymlinks.push(candidate)
        continue
      }
      parentChildren.push(realTarget)
      knownFileKeys.add(fsKey(realTarget))

      const ext = path.extname(entry.name).toLowerCase()
      if (IMAGE_EXTS.has(ext)) {
        imageFiles.push(realTarget)
        const mode = lstat.mode & 0o777
        if (!readOnlySet.has(candidate) && !readOnlySet.has(realTarget) && (mode & 0o200) !== 0) {
          renamableFiles.add(realTarget)
        }
        continue
      }

      if (!MARKDOWN_EXTS.has(ext)) continue
      scannedCount += 1

      const mode = lstat.mode & 0o777
      if (readOnlySet.has(candidate) || readOnlySet.has(realTarget) || (mode & 0o200) === 0) {
        skippedReadOnly.push(realTarget)
        continue
      }

      const lexicalPath = path.resolve(options.workspaceRoot, path.relative(realRoot, realTarget))
      if (
        documentEncryptionSessions.isEncryptedPath(candidate) ||
        documentEncryptionSessions.isEncryptedPath(realTarget) ||
        documentEncryptionSessions.isEncryptedPath(lexicalPath)
      ) {
        skippedEncryption.push(realTarget)
        continue
      }

      let rawText: string
      try {
        rawText = await fs.readFile(realTarget, 'utf8')
      } catch {
        continue
      }

      if (isEncryptedDocumentContent(rawText)) {
        skippedEncryption.push(realTarget)
        continue
      }

      mdDocs.push({ realTarget, mode, rawText })
      renamableFiles.add(realTarget)
    }

    if (parentChildren.length > 0) {
      allEntriesByParent.set(dir, parentChildren)
    }
  }

  const plannedRenames = hasStripHexRule
    ? planNotionHexIdRenames({ allDirs, allEntriesByParent, renamableFiles, realRoot })
    : []
  const fileRenameMap = new Map<string, string>()
  for (const r of plannedRenames) {
    if (r.kind === 'file') fileRenameMap.set(r.fromPath, r.toPath)
  }

  const imageIndex = hasBrokenImageRule ? buildImageLookupIndex(imageFiles) : null

  interface PendingEdit {
    realTarget: string
    mode: number
    originalText: string
    nextText: string
  }
  const pendingEdits: PendingEdit[] = []

  for (const doc of mdDocs) {
    let curText = doc.rawText
    let changeCount = 0
    const diagnostics: string[] = []

    if (hasDoubleEncodedRule) {
      const fixed = await fixDoubleEncodedLinksInMarkdown({
        originalText: curText,
        docPath: doc.realTarget,
        realRoot,
        knownFileKeys
      })
      curText = fixed.nextText
      changeCount += fixed.changeCount
    }

    if (hasBrokenImageRule && imageIndex) {
      const imgRes = await repairBrokenImageLinksInMarkdown({
        originalText: curText,
        docPath: doc.realTarget,
        realRoot,
        knownFileKeys,
        imageIndex
      })
      curText = imgRes.nextText
      changeCount += imgRes.changeCount
      for (const item of imgRes.unresolved) {
        brokenImageLinks.push(item)
        diagnostics.push(`Missing image: ${item.destination}`)
      }
    }

    if (hasStripHexRule && plannedRenames.length > 0) {
      for (const r of plannedRenames) {
        if (r.kind === 'directory' && isPathWithinRealRoot(r.fromPath, doc.realTarget)) {
          continue
        }
        const rewritten = applyMarkdownLinkRefactorEdits({
          docPath: doc.realTarget,
          content: curText,
          fromPath: r.fromPath,
          toPath: r.toPath,
          pathKind: r.kind
        })
        if (rewritten.updatedCount > 0) {
          curText = rewritten.markdown
          changeCount += rewritten.updatedCount
        }
      }
    }

    const legacy = applyLegacyRulesToMarkdown(curText, options.rules)
    curText = legacy.nextText
    changeCount += legacy.changeCount

    const renameTo = fileRenameMap.get(doc.realTarget)
    const contentChanged = changeCount > 0 && curText !== doc.rawText
    const changed = contentChanged || Boolean(renameTo)
    const totalCount = contentChanged ? changeCount + (renameTo ? 1 : 0) : renameTo ? 1 : 0

    previews.push({
      filePath: doc.realTarget,
      changed,
      changeCount: totalCount,
      ...(renameTo ? { renameTo } : {}),
      ...(diagnostics.length > 0 ? { diagnostics } : {})
    })
    if (contentChanged) {
      pendingEdits.push({
        realTarget: doc.realTarget,
        mode: doc.mode,
        originalText: doc.rawText,
        nextText: curText
      })
    }
  }

  if (options.dryRun || (pendingEdits.length === 0 && plannedRenames.length === 0)) {
    return {
      ok: true,
      snapshotId: null,
      modifiedFiles: [],
      renamedPaths: plannedRenames,
      brokenImageLinks,
      skippedEncryption,
      skippedReadOnly,
      skippedSymlinks,
      previews
    }
  }

  // Mandatory pre-write atomic directory snapshot (content preimage + rename manifest)
  const snapshotBase = options.snapshotBaseDir ?? getDefaultSnapshotBaseDir()
  const snapshotId = `snap_${Date.now()}_${randomUUID().slice(0, 8)}`
  const snapshotDir = path.join(snapshotBase, snapshotId)
  const manifest: BatchRefactorSnapshotManifest = {
    snapshotId,
    workspaceRoot: realRoot,
    createdAt: Date.now(),
    files: pendingEdits.map((edit, idx) => ({
      filePath: edit.realTarget,
      backupRelPath: `${idx}.bak`,
      mode: edit.mode
    })),
    ...(plannedRenames.length > 0 ? { renames: plannedRenames } : {})
  }

  try {
    await fs.mkdir(snapshotDir, { recursive: true })
    for (let idx = 0; idx < pendingEdits.length; idx += 1) {
      await atomicWriteFile(path.join(snapshotDir, `${idx}.bak`), pendingEdits[idx].originalText)
    }
    await atomicWriteFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
    if (options.createSnapshotHook) {
      await options.createSnapshotHook(manifest)
    }
  } catch (err) {
    // Abort completely before touching or renaming any workspace file
    await fs.rm(snapshotDir, { recursive: true, force: true }).catch(() => undefined)
    return {
      ok: false,
      snapshotId: null,
      modifiedFiles: [],
      renamedPaths: [],
      brokenImageLinks,
      skippedEncryption,
      skippedReadOnly,
      skippedSymlinks,
      previews,
      errorCode: 'SNAPSHOT_FAILED',
      message: err instanceof Error ? err.message : 'Failed to create mandatory atomic snapshot'
    }
  }

  const modifiedFiles: string[] = []
  const renamedPaths: BatchRefactorRenameEntry[] = []
  try {
    for (const edit of pendingEdits) {
      await atomicWriteFile(edit.realTarget, edit.nextText, edit.mode)
      modifiedFiles.push(edit.realTarget)
    }
    for (const rename of plannedRenames) {
      if (
        !isPathWithinRealRoot(realRoot, rename.fromPath) ||
        !isPathWithinRealRoot(realRoot, rename.toPath)
      ) {
        continue
      }
      await fs.rename(rename.fromPath, rename.toPath)
      renamedPaths.push(rename)
    }
  } catch (err) {
    return {
      ok: false,
      snapshotId,
      modifiedFiles,
      renamedPaths,
      brokenImageLinks,
      skippedEncryption,
      skippedReadOnly,
      skippedSymlinks,
      previews,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed writing batch refactor changes'
    }
  }

  return {
    ok: true,
    snapshotId,
    modifiedFiles,
    renamedPaths,
    brokenImageLinks,
    skippedEncryption,
    skippedReadOnly,
    skippedSymlinks,
    previews
  }
}

export async function rollbackBatchRefactor(
  options: BatchRefactorRollbackOptions
): Promise<BatchRefactorRollbackResult> {
  if (!options.workspaceRoot || !SAFE_SNAPSHOT_ID_RE.test(options.snapshotId ?? '')) {
    return {
      ok: false,
      snapshotId: options.snapshotId ?? '',
      restoredFiles: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Invalid workspace root or snapshotId'
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(options.workspaceRoot)
  } catch {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is inaccessible'
    }
  }

  const snapshotBase = options.snapshotBaseDir ?? getDefaultSnapshotBaseDir()
  const snapshotDir = path.join(snapshotBase, options.snapshotId)
  const manifestPath = path.join(snapshotDir, 'manifest.json')

  let manifest: BatchRefactorSnapshotManifest
  try {
    const rawManifest = await fs.readFile(manifestPath, 'utf8')
    manifest = JSON.parse(rawManifest) as BatchRefactorSnapshotManifest
  } catch {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles: [],
      errorCode: 'SNAPSHOT_NOT_FOUND',
      message: 'Snapshot manifest not found'
    }
  }

  if (path.resolve(manifest.workspaceRoot) !== path.resolve(realRoot)) {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles: [],
      errorCode: 'OUTSIDE_WORKSPACE',
      message: 'Snapshot does not belong to target workspace root'
    }
  }

  const restoredRenames: BatchRefactorRenameEntry[] = []
  const restoredFiles: string[] = []
  try {
    // 1. Reverse renames (shallowest dirs first, deeper dirs next, files last)
    if (Array.isArray(manifest.renames) && manifest.renames.length > 0) {
      for (let i = manifest.renames.length - 1; i >= 0; i -= 1) {
        const entry = manifest.renames[i]
        if (
          !isPathWithinRealRoot(realRoot, entry.fromPath) ||
          !isPathWithinRealRoot(realRoot, entry.toPath)
        ) {
          return {
            ok: false,
            snapshotId: options.snapshotId,
            restoredFiles,
            restoredRenames,
            errorCode: 'OUTSIDE_WORKSPACE',
            message: 'Snapshot rename entry targets path outside workspace root'
          }
        }
        const toExists = await fs
          .lstat(entry.toPath)
          .then(() => true)
          .catch(() => false)
        if (!toExists) continue
        await fs.rename(entry.toPath, entry.fromPath)
        restoredRenames.push(entry)
      }
    }

    // 2. Restore original content preimages
    for (const item of manifest.files) {
      const targetReal = await fs.realpath(item.filePath).catch(() => path.resolve(item.filePath))
      if (!isPathWithinRealRoot(realRoot, targetReal)) {
        return {
          ok: false,
          snapshotId: options.snapshotId,
          restoredFiles,
          restoredRenames,
          errorCode: 'OUTSIDE_WORKSPACE',
          message: 'Snapshot entry targets file outside workspace root'
        }
      }
      const backupBytes = await fs.readFile(path.join(snapshotDir, item.backupRelPath))
      await atomicWriteFile(targetReal, backupBytes, item.mode)
      restoredFiles.push(targetReal)
    }
  } catch (err) {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles,
      restoredRenames,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed restoring snapshot files'
    }
  }

  return {
    ok: true,
    snapshotId: options.snapshotId,
    restoredFiles,
    ...(restoredRenames.length > 0 ? { restoredRenames } : {})
  }
}
