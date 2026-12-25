import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  formatScopeRejectionError,
  HARD_IGNORED_DIRS,
  loadWorkspaceScope,
  type WorkspaceScope,
  type WorkspaceScopeOptions
} from './scope'

export const MAX_DOC_BYTES = 10 * 1024 * 1024
export const SKIP_DIRS = HARD_IGNORED_DIRS
export const INKIVA_ENCRYPTION_BEGIN = '-----BEGIN INKIVA ENCRYPTED DOCUMENT-----'
export const INKIVA_ENCRYPTION_VERSION = 'INKIVA-ENC-v1'

const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdown', '.mkd'])

export const isMarkdownFile = (filePath: string): boolean =>
  MARKDOWN_EXTS.has(path.extname(filePath).toLowerCase())

/**
 * Fast prefix check aligned with Inkiva's desktop encrypted envelope format
 * (`INKIVA-ENC-v1`), keeping `@inkiva/mcp` and `@inkiva/cli` zero-dependency.
 */
export const isEncryptedDocumentContent = (content: string | null | undefined): boolean => {
  if (typeof content !== 'string' || !content) return false
  const trimmed = content.trimStart()
  return (
    trimmed.startsWith(INKIVA_ENCRYPTION_BEGIN) &&
    trimmed.includes(`Version: ${INKIVA_ENCRYPTION_VERSION}`)
  )
}

const isInsideRoot = (rootReal: string, candidateReal: string): boolean => {
  const rel = path.relative(rootReal, candidateReal)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

const isWorkspaceScope = (
  value?: WorkspaceScope | WorkspaceScopeOptions
): value is WorkspaceScope =>
  Boolean(value && typeof (value as WorkspaceScope).evaluate === 'function')

const ensureScope = async(
  rootDir: string,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions
): Promise<WorkspaceScope> =>
  isWorkspaceScope(scopeOrOptions)
    ? scopeOrOptions
    : loadWorkspaceScope(rootDir, scopeOrOptions)

export const resolveSafeDocPath = async(
  rootDir: string,
  requestedPath: string,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions
): Promise<{ rootReal: string; fileReal: string; relativePath: string; size: number }> => {
  if (!requestedPath || requestedPath.includes('\0')) {
    throw new Error('Invalid document path')
  }

  const rawSegments = requestedPath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (rawSegments.some((seg) => SKIP_DIRS.has(seg))) {
    throw new Error(`Access to restricted directory is forbidden: ${requestedPath}`)
  }

  const scope = await ensureScope(rootDir, scopeOrOptions)
  const rootReal = scope.rootReal
  const resolvedCandidate = path.resolve(rootReal, requestedPath)
  if (!isInsideRoot(rootReal, resolvedCandidate)) {
    throw new Error(`Path escapes workspace root: ${requestedPath}`)
  }

  const logicalRel = path.relative(rootReal, resolvedCandidate).split(path.sep).join('/')
  const logicalDecision = scope.evaluate(logicalRel, logicalRel, false)
  if (!logicalDecision.allowed) {
    throw formatScopeRejectionError(requestedPath, logicalDecision)
  }

  const fileReal = await realpath(resolvedCandidate)
  if (!isInsideRoot(rootReal, fileReal)) {
    throw new Error(`Symlink target escapes workspace root: ${requestedPath}`)
  }

  const realRel = path.relative(rootReal, fileReal).split(path.sep).join('/')
  const dualDecision = scope.evaluate(logicalRel, realRel, false)
  if (!dualDecision.allowed) {
    throw formatScopeRejectionError(requestedPath, dualDecision)
  }

  const fileStat = await stat(fileReal)
  if (!fileStat.isFile()) {
    throw new Error(`Not a regular file: ${requestedPath}`)
  }
  if (!isMarkdownFile(fileReal)) {
    throw new Error(`Only Markdown files are readable: ${requestedPath}`)
  }
  if (fileStat.size > MAX_DOC_BYTES) {
    throw new Error(`Document exceeds 10 MB limit (${fileStat.size} bytes): ${requestedPath}`)
  }

  return { rootReal, fileReal, relativePath: logicalRel, size: fileStat.size }
}

export const readSafeDocText = async(
  rootDir: string,
  requestedPath: string,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions
): Promise<{ relativePath: string; content: string; size: number }> => {
  const { fileReal, relativePath, size } = await resolveSafeDocPath(
    rootDir,
    requestedPath,
    scopeOrOptions
  )
  const content = await readFile(fileReal, 'utf8')
  if (isEncryptedDocumentContent(content)) {
    throw new Error(`Encrypted document cannot be read in plaintext: ${relativePath}`)
  }
  return { relativePath, content, size }
}

export interface SafeDocEntry {
  relativePath: string
  size: number
}

export const MAX_SCAN_DEPTH = 32
export const MAX_SCAN_FILES = 20_000

export interface ListSafeMarkdownFilesOptions {
  maxDepth?: number
  maxFiles?: number
}

export interface ListSafeMarkdownFilesResult {
  files: SafeDocEntry[]
  truncated: boolean
  reason?: 'max-depth' | 'max-files'
}

export const listSafeMarkdownFilesBounded = async(
  rootDir: string,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions,
  limits: ListSafeMarkdownFilesOptions = {}
): Promise<ListSafeMarkdownFilesResult> => {
  const maxDepth = limits.maxDepth ?? MAX_SCAN_DEPTH
  const maxFiles = limits.maxFiles ?? MAX_SCAN_FILES
  const scope = await ensureScope(rootDir, scopeOrOptions)
  const rootReal = scope.rootReal
  const visitedDirs = new Set<string>([rootReal])
  const results: SafeDocEntry[] = []
  let truncated = false
  let reason: 'max-depth' | 'max-files' | undefined

  const walk = async(dirReal: string, dirLogicalRel: string, depth: number): Promise<void> => {
    if (results.length >= maxFiles) {
      truncated = true
      reason ??= 'max-files'
      return
    }
    const entries = await readdir(dirReal, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (results.length >= maxFiles) {
        truncated = true
        reason ??= 'max-files'
        return
      }
      if (SKIP_DIRS.has(entry.name)) continue
      const fullPath = path.join(dirReal, entry.name)
      const logicalRel = dirLogicalRel ? `${dirLogicalRel}/${entry.name}` : entry.name

      let targetReal: string
      let targetStat: Awaited<ReturnType<typeof stat>>
      try {
        const linkStat = await lstat(fullPath)
        if (linkStat.isSymbolicLink()) {
          targetReal = await realpath(fullPath)
          if (!isInsideRoot(rootReal, targetReal)) continue
          targetStat = await stat(targetReal)
        } else {
          targetReal = fullPath
          targetStat = linkStat
        }
      } catch {
        continue
      }

      const realRel = path.relative(rootReal, targetReal).split(path.sep).join('/')

      if (targetStat.isDirectory()) {
        if (scope.isDirDenied(logicalRel, realRel)) continue
        if (visitedDirs.has(targetReal)) continue
        if (depth >= maxDepth) {
          truncated = true
          reason ??= 'max-depth'
          continue
        }
        visitedDirs.add(targetReal)
        await walk(targetReal, logicalRel, depth + 1)
        continue
      }

      if (!targetStat.isFile()) continue
      if (!isMarkdownFile(entry.name)) continue
      if (targetStat.size > MAX_DOC_BYTES) continue
      if (!scope.evaluate(logicalRel, realRel, false).allowed) continue

      results.push({ relativePath: logicalRel, size: targetStat.size })
    }
  }

  await walk(rootReal, '', 0)
  return { files: results, truncated, ...(reason ? { reason } : {}) }
}

export const listSafeMarkdownFiles = async(
  rootDir: string,
  scopeOrOptions?: WorkspaceScope | WorkspaceScopeOptions
): Promise<SafeDocEntry[]> => {
  const { files } = await listSafeMarkdownFilesBounded(rootDir, scopeOrOptions)
  return files
}
