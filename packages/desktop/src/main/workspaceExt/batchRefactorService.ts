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
import { isIgnoredByInkivaIgnore, loadInkivaIgnoreRules } from '../tagsTasks/inkivaIgnore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const BATCH_REFACTOR_MAX_FILES = 2000
const MAX_SNAPSHOTS_PER_WORKSPACE = 10
const IGNORED_DIRS = new Set(['.git', 'node_modules'])
const workspaceRefactorLocks = new Map<string, Promise<unknown>>()

async function withWorkspaceLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = workspaceRefactorLocks.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const chained = prev.then(() => gate, () => gate)
  workspaceRefactorLocks.set(key, chained)
  await prev.catch(() => undefined)
  try {
    return await task()
  } finally {
    release()
    if (workspaceRefactorLocks.get(key) === chained) {
      workspaceRefactorLocks.delete(key)
    }
  }
}

async function pruneOldSnapshots(snapshotBase: string, realRoot: string, keepId: string): Promise<void> {
  try {
    const entries = await fs.readdir(snapshotBase, { withFileTypes: true })
    const matching: Array<{ dir: string; id: string; createdAt: number }> = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !SAFE_SNAPSHOT_ID_RE.test(entry.name)) continue
      const dir = path.join(snapshotBase, entry.name)
      try {
        const raw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')
        const manifest = JSON.parse(raw) as Partial<BatchRefactorSnapshotManifest>
        if (manifest.workspaceRoot && fsKey(manifest.workspaceRoot) === fsKey(realRoot)) {
          matching.push({
            dir,
            id: entry.name,
            createdAt: typeof manifest.createdAt === 'number' ? manifest.createdAt : 0
          })
        }
      } catch {
        // ignore unreadable snapshot manifests
      }
    }
    if (matching.length <= MAX_SNAPSHOTS_PER_WORKSPACE) return
    matching.sort((a, b) => b.createdAt - a.createdAt)
    const toRemove = matching.slice(MAX_SNAPSHOTS_PER_WORKSPACE).filter((item) => item.id !== keepId)
    for (const item of toRemove) {
      await fs.rm(item.dir, { recursive: true, force: true }).catch(() => undefined)
    }
  } catch {
    // best-effort pruning
  }
}

function encodeMarkdownPathSegment(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => {
      if (seg === '.' || seg === '..') return seg
      return encodeURIComponent(seg).replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'))
    })
    .join('/')
}

function collectInlineCodeRanges(line: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  let i = 0
  while (i < line.length) {
    if (line[i] !== '`' || (i > 0 && line[i - 1] === '\\')) {
      i += 1
      continue
    }
    let tickCount = 0
    while (i + tickCount < line.length && line[i + tickCount] === '`') {
      tickCount += 1
    }
    const contentStart = i + tickCount
    let j = contentStart
    let found = -1
    while (j < line.length) {
      if (line[j] === '`') {
        let closeCount = 0
        while (j + closeCount < line.length && line[j + closeCount] === '`') {
          closeCount += 1
        }
        if (closeCount === tickCount) {
          found = j + closeCount
          break
        }
        j += closeCount
        continue
      }
      j += 1
    }
    if (found !== -1) {
      ranges.push([i, found])
      i = found
    } else {
      i = contentStart
    }
  }
  return ranges
}

function isInsideRanges(pos: number, ranges: ReadonlyArray<[number, number]>): boolean {
  for (const [start, end] of ranges) {
    if (pos >= start && pos < end) return true
  }
  return false
}

function isSameOrWithinRealRoot(realRoot: string, candidate: string): boolean {
  return fsKey(realRoot) === fsKey(candidate) || isPathWithinRealRoot(realRoot, candidate)
}

function markAncestorDirsBlocked(blocked: Set<string>, filePath: string, realRoot: string): void {
  let cur = path.dirname(path.resolve(filePath))
  const rootKey = fsKey(realRoot)
  while (fsKey(cur) !== rootKey && isPathWithinRealRoot(realRoot, cur)) {
    blocked.add(fsKey(cur))
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
}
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
  const normalized = path.resolve(targetPath).normalize('NFC')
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
  blockedDirKeys: ReadonlySet<string>
  realRoot: string
}): BatchRefactorRenameEntry[] {
  const fileRenames: BatchRefactorRenameEntry[] = []
  const dirRenames: BatchRefactorRenameEntry[] = []
  const dirSet = new Set(input.allDirs.map((d) => fsKey(d)))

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
      const childKey = fsKey(childPath)
      const isDir = dirSet.has(childKey)
      const isFile = !isDir && input.renamableFiles.has(childPath)
      if (!isDir && !isFile) continue
      if (isDir && input.blockedDirKeys.has(childKey)) continue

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

  const mdLinkDestRe = /(!?\[[^\]]*\]\()((?:[^()\s]|\([^()\s]*\))+)((?:\s+["'][^"']*["'])?\))/g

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
    const base = path.basename(imgPath).normalize('NFC')
    push(byExactBase, base, imgPath)
    push(byLowerBase, base.toLowerCase(), imgPath)
    const stripped = stripNotionHexFromBasename(base, 'file')
    if (stripped) {
      push(byStrippedLowerBase, `${stripped.cleanStem}${stripped.ext}`.normalize('NFC').toLowerCase(), imgPath)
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
  const escapedOld = escapeRegExp(oldDest)
  // Support both bare destinations (with balanced parens) and <angle-bracket> destinations.
  const destRe = new RegExp(`(!\\[[^\\]]*\\]\\()(<${escapedOld}>|${escapedOld})(?=[\\s)])`, 'g')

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
    const codeRanges = collectInlineCodeRanges(line)
    destRe.lastIndex = 0
    lines[i] = line.replace(destRe, (full, prefix: string, matchedDest: string, offset: number) => {
      if (isInsideRanges(offset, codeRanges)) return full
      count += 1
      const isAngle = matchedDest.startsWith('<') && matchedDest.endsWith('>')
      return `${prefix}${isAngle ? `<${newDest}>` : newDest}`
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

    const baseName = path.posix.basename(decoded.replace(/\\/g, '/')).normalize('NFC')
    const strippedObj = stripNotionHexFromBasename(baseName, 'file')
    const strippedKey = strippedObj
      ? `${strippedObj.cleanStem}${strippedObj.ext}`.normalize('NFC').toLowerCase()
      : baseName.toLowerCase()

    const exactMatches = input.imageIndex.byExactBase.get(baseName) ?? []
    const lowerMatches = input.imageIndex.byLowerBase.get(baseName.toLowerCase()) ?? []
    const strippedMatches = input.imageIndex.byStrippedLowerBase.get(strippedKey) ?? []

    let uniqueMatch: string | null = null
    if (exactMatches.length === 1) {
      uniqueMatch = exactMatches[0]
    } else if (exactMatches.length === 0) {
      if (lowerMatches.length === 1) {
        uniqueMatch = lowerMatches[0]
      } else if (lowerMatches.length === 0 && strippedMatches.length === 1) {
        uniqueMatch = strippedMatches[0]
      }
    }

    if (uniqueMatch && isPathWithinRealRoot(input.realRoot, uniqueMatch)) {
      const rel = encodeMarkdownPathSegment(toPosixRelative(docDir, uniqueMatch))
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

  return withWorkspaceLock(fsKey(realRoot), async() => executeBatchRefactorLocked(options, realRoot))
}

async function executeBatchRefactorLocked(
  options: BatchRefactorExecuteOptions,
  realRoot: string
): Promise<BatchRefactorExecuteResult> {
  const readOnlySet = await normalizeReadOnlySet(options.readOnlyPaths)
  const { rules: ignoreRules } = await loadInkivaIgnoreRules(realRoot)
  const skippedEncryption: string[] = []
  const skippedReadOnly: string[] = []
  const skippedSymlinks: string[] = []
  const previews: BatchRefactorPreviewEntry[] = []
  const brokenImageLinks: BatchRefactorBrokenImageLink[] = []
  const blockedDirKeys = new Set<string>()
  let truncated = false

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

  while (stack.length > 0) {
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
      const candidate = path.join(dir, entry.name)
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) {
        // Record hidden/ignored siblings for collision detection without blocking
        // parent directory renames (e.g. `.DS_Store` inside a Notion export folder).
        parentChildren.push(candidate)
        continue
      }

      const relPosix = path.relative(realRoot, candidate).replace(/\\/g, '/')

      let lstat: Awaited<ReturnType<typeof fs.lstat>>
      try {
        lstat = await fs.lstat(candidate)
      } catch {
        continue
      }

      // P0 #5: Always record existing children (including symlinks & ignored entries)
      // in parentChildren so planned renames never collide with and overwrite them.
      if (lstat.isSymbolicLink()) {
        parentChildren.push(candidate)
        markAncestorDirsBlocked(blockedDirKeys, candidate, realRoot)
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
        parentChildren.push(candidate)
        markAncestorDirsBlocked(blockedDirKeys, candidate, realRoot)
        continue
      }

      if (lstat.isDirectory()) {
        allDirs.push(candidate)
        parentChildren.push(candidate)
        stack.push(candidate)
        continue
      }

      if (!lstat.isFile()) {
        parentChildren.push(candidate)
        markAncestorDirsBlocked(blockedDirKeys, candidate, realRoot)
        continue
      }
      const realTarget = await fs.realpath(candidate)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        parentChildren.push(candidate)
        markAncestorDirsBlocked(blockedDirKeys, candidate, realRoot)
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
        } else {
          markAncestorDirsBlocked(blockedDirKeys, realTarget, realRoot)
        }
        continue
      }

      if (!MARKDOWN_EXTS.has(ext)) continue
      if (scannedCount >= BATCH_REFACTOR_MAX_FILES) {
        truncated = true
        markAncestorDirsBlocked(blockedDirKeys, realTarget, realRoot)
        continue
      }
      scannedCount += 1

      const mode = lstat.mode & 0o777
      if (readOnlySet.has(candidate) || readOnlySet.has(realTarget) || (mode & 0o200) === 0) {
        skippedReadOnly.push(realTarget)
        markAncestorDirsBlocked(blockedDirKeys, realTarget, realRoot)
        continue
      }

      const lexicalPath = path.resolve(options.workspaceRoot!, path.relative(realRoot, realTarget))
      if (
        documentEncryptionSessions.isEncryptedPath(candidate) ||
        documentEncryptionSessions.isEncryptedPath(realTarget) ||
        documentEncryptionSessions.isEncryptedPath(lexicalPath)
      ) {
        skippedEncryption.push(realTarget)
        markAncestorDirsBlocked(blockedDirKeys, realTarget, realRoot)
        continue
      }

      let rawText: string
      try {
        rawText = await fs.readFile(realTarget, 'utf8')
      } catch {
        markAncestorDirsBlocked(blockedDirKeys, realTarget, realRoot)
        continue
      }

      if (isEncryptedDocumentContent(rawText)) {
        skippedEncryption.push(realTarget)
        markAncestorDirsBlocked(blockedDirKeys, realTarget, realRoot)
        continue
      }

      mdDocs.push({ realTarget, mode, rawText })
      renamableFiles.add(realTarget)
    }

    if (parentChildren.length > 0) {
      allEntriesByParent.set(dir, parentChildren)
    }
  }

  // Do not perform renames on an incomplete scan (prevents breaking links in unscanned files).
  const plannedRenames =
    hasStripHexRule && !truncated
      ? planNotionHexIdRenames({ allDirs, allEntriesByParent, renamableFiles, blockedDirKeys, realRoot })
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
          pathKind: r.kind,
          caseInsensitive: CASE_INSENSITIVE_FS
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
      previews,
      ...(truncated ? { truncated: true } : {})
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
      // TOCTOU guard: refuse to overwrite an unexpectedly existing target on rename.
      if (fsKey(rename.fromPath) !== fsKey(rename.toPath)) {
        const destExists = await fs
          .lstat(rename.toPath)
          .then(() => true)
          .catch(() => false)
        if (destExists) {
          throw new Error(`Rename target already exists: ${rename.toPath}`)
        }
      }
      await fs.rename(rename.fromPath, rename.toPath)
      renamedPaths.push(rename)
    }
  } catch (err) {
    // Reconcile manifest.json to only the renames that actually completed so rollback
    // can undo preceding renames and rewritten files instead of aborting on unexecuted entries.
    const reconciledManifest: BatchRefactorSnapshotManifest = {
      snapshotId: manifest.snapshotId,
      workspaceRoot: manifest.workspaceRoot,
      createdAt: manifest.createdAt,
      files: manifest.files,
      ...(renamedPaths.length > 0 ? { renames: renamedPaths } : {})
    }
    await atomicWriteFile(
      path.join(snapshotDir, 'manifest.json'),
      JSON.stringify(reconciledManifest, null, 2)
    ).catch(() => undefined)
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
      ...(truncated ? { truncated: true } : {}),
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed writing batch refactor changes'
    }
  }

  void pruneOldSnapshots(snapshotBase, realRoot, snapshotId)

  return {
    ok: true,
    snapshotId,
    modifiedFiles,
    renamedPaths,
    brokenImageLinks,
    skippedEncryption,
    skippedReadOnly,
    skippedSymlinks,
    previews,
    ...(truncated ? { truncated: true } : {})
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

  return withWorkspaceLock(fsKey(realRoot), async() => rollbackBatchRefactorLocked(options, realRoot))
}

async function rollbackBatchRefactorLocked(
  options: BatchRefactorRollbackOptions,
  realRoot: string
): Promise<BatchRefactorRollbackResult> {
  const snapshotBase = options.snapshotBaseDir ?? getDefaultSnapshotBaseDir()
  const snapshotDir = path.join(snapshotBase, options.snapshotId)
  const manifestPath = path.join(snapshotDir, 'manifest.json')

  let realSnapshotDir: string
  let manifest: BatchRefactorSnapshotManifest
  try {
    realSnapshotDir = await fs.realpath(snapshotDir)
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

  if (fsKey(manifest.workspaceRoot) !== fsKey(realRoot)) {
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
    // 1. Pre-validate all backup paths stay strictly inside snapshotDir
    for (const item of manifest.files) {
      if (
        !item.backupRelPath ||
        path.isAbsolute(item.backupRelPath) ||
        item.backupRelPath.includes('\0')
      ) {
        return {
          ok: false,
          snapshotId: options.snapshotId,
          restoredFiles,
          restoredRenames,
          errorCode: 'OUTSIDE_WORKSPACE',
          message: 'Snapshot backup path escapes snapshot directory'
        }
      }
      const backupCandidate = path.resolve(realSnapshotDir, item.backupRelPath)
      if (!isPathWithinRealRoot(realSnapshotDir, backupCandidate)) {
        return {
          ok: false,
          snapshotId: options.snapshotId,
          restoredFiles,
          restoredRenames,
          errorCode: 'OUTSIDE_WORKSPACE',
          message: 'Snapshot backup path escapes snapshot directory'
        }
      }
      const backupStat = await fs.lstat(backupCandidate)
      if (backupStat.isSymbolicLink() || !backupStat.isFile()) {
        return {
          ok: false,
          snapshotId: options.snapshotId,
          restoredFiles,
          restoredRenames,
          errorCode: 'OUTSIDE_WORKSPACE',
          message: 'Snapshot backup entry must be a regular file inside snapshot directory'
        }
      }
      const realBackup = await fs.realpath(backupCandidate)
      if (!isPathWithinRealRoot(realSnapshotDir, realBackup)) {
        return {
          ok: false,
          snapshotId: options.snapshotId,
          restoredFiles,
          restoredRenames,
          errorCode: 'OUTSIDE_WORKSPACE',
          message: 'Snapshot backup symlink escapes snapshot directory'
        }
      }
    }

    // 2. Reverse renames (shallowest dirs first, deeper dirs next, files last)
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
        const toParentReal = await fs.realpath(path.dirname(entry.toPath)).catch(() => null)
        const fromParentReal = await fs.realpath(path.dirname(entry.fromPath)).catch(() => null)
        if (
          !toParentReal ||
          !isSameOrWithinRealRoot(realRoot, toParentReal) ||
          !fromParentReal ||
          !isSameOrWithinRealRoot(realRoot, fromParentReal)
        ) {
          return {
            ok: false,
            snapshotId: options.snapshotId,
            restoredFiles,
            restoredRenames,
            errorCode: 'OUTSIDE_WORKSPACE',
            message: 'Snapshot rename parent directory escapes workspace root'
          }
        }
        const toStat = await fs.lstat(entry.toPath).catch(() => null)
        if (!toStat) {
          return {
            ok: false,
            snapshotId: options.snapshotId,
            restoredFiles,
            restoredRenames,
            errorCode: 'IO_ERROR',
            message: `Cannot rollback rename; target path is missing: ${entry.toPath}`
          }
        }
        if (toStat.isSymbolicLink()) {
          return {
            ok: false,
            snapshotId: options.snapshotId,
            restoredFiles,
            restoredRenames,
            errorCode: 'OUTSIDE_WORKSPACE',
            message: `Snapshot rename target is a symlink: ${entry.toPath}`
          }
        }
        const toReal = await fs.realpath(entry.toPath)
        if (!isPathWithinRealRoot(realRoot, toReal)) {
          return {
            ok: false,
            snapshotId: options.snapshotId,
            restoredFiles,
            restoredRenames,
            errorCode: 'OUTSIDE_WORKSPACE',
            message: 'Snapshot rename target resolves outside workspace root'
          }
        }
        if (fsKey(entry.fromPath) !== fsKey(entry.toPath)) {
          const fromExists = await fs
            .lstat(entry.fromPath)
            .then(() => true)
            .catch(() => false)
          if (fromExists) {
            return {
              ok: false,
              snapshotId: options.snapshotId,
              restoredFiles,
              restoredRenames,
              errorCode: 'IO_ERROR',
              message: `Cannot rollback rename; original path already exists: ${entry.fromPath}`
            }
          }
        }
        await fs.rename(entry.toPath, entry.fromPath)
        restoredRenames.push(entry)
      }
    }

    // 3. Restore original content preimages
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
      const backupBytes = await fs.readFile(path.resolve(realSnapshotDir, item.backupRelPath))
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
