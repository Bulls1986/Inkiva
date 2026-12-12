import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { WorkspaceMarkdownFileEntry } from '@shared/types/contracts'
import type { WorkspaceFileReadResult } from '@shared/types/workspaceRead'
import { isAgentSpecFilename } from '@shared/plugins/agentsLint/rules'

export const MAX_WORKSPACE_FILES = 2000
export const MAX_WORKSPACE_FILE_BYTES = 10 * 1024 * 1024

const IGNORED_DIRECTORY_NAMES = new Set(['.git', 'node_modules'])
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/

export function assertRelativePathWithinRoot(
  rootPath: string,
  candidateRelativePath: string
): string {
  if (!rootPath || rootPath.includes('\0')) {
    throw new Error('Invalid workspace root path')
  }
  if (!candidateRelativePath || candidateRelativePath.includes('\0')) {
    throw new Error('Invalid relative path')
  }

  const normalized = candidateRelativePath.replace(/\\/g, '/').trim()
  if (!normalized || normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    throw new Error(`Absolute path is not allowed: ${candidateRelativePath}`)
  }

  const segments = normalized.split('/')
  if (segments.some((seg) => seg === '..' || seg === '' || seg === '.')) {
    throw new Error(`Path traversal or empty segment is not allowed: ${candidateRelativePath}`)
  }

  return segments.join('/')
}

export function isPathWithinRealRoot(realRoot: string, realTarget: string): boolean {
  const normalizedRoot = path.resolve(realRoot)
  const normalizedTarget = path.resolve(realTarget)
  if (normalizedRoot === normalizedTarget) return false
  const relative = path.relative(normalizedRoot, normalizedTarget)
  return (
    relative.length > 0 &&
    !relative.startsWith('..') &&
    !path.isAbsolute(relative)
  )
}

export async function listWorkspaceMarkdownFiles(
  workspaceRoot: string | null | undefined
): Promise<WorkspaceMarkdownFileEntry[]> {
  if (!workspaceRoot || typeof workspaceRoot !== 'string') {
    return []
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(workspaceRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) return []
  } catch {
    return []
  }

  const entries: WorkspaceMarkdownFileEntry[] = []
  const visitedDirs = new Set<string>([realRoot])
  const queue: string[] = [realRoot]

  while (queue.length > 0 && entries.length < MAX_WORKSPACE_FILES) {
    const currentDir = queue.shift()!
    let dirents: Dirent<string>[]
    try {
      dirents = await fs.readdir(currentDir, { withFileTypes: true })
    } catch {
      continue
    }

    dirents.sort((a, b) => a.name.localeCompare(b.name))

    for (const dirent of dirents) {
      if (entries.length >= MAX_WORKSPACE_FILES) break
      if (IGNORED_DIRECTORY_NAMES.has(dirent.name)) continue

      const fullPath = path.join(currentDir, dirent.name)

      if (dirent.isSymbolicLink()) {
        let realTarget: string
        let targetStat: Awaited<ReturnType<typeof fs.stat>>
        try {
          realTarget = await fs.realpath(fullPath)
          if (!isPathWithinRealRoot(realRoot, realTarget)) continue
          targetStat = await fs.stat(realTarget)
        } catch {
          continue
        }

        if (targetStat.isDirectory()) {
          if (!visitedDirs.has(realTarget)) {
            visitedDirs.add(realTarget)
            queue.push(realTarget)
          }
        } else if (targetStat.isFile()) {
          const ext = path.extname(dirent.name).toLowerCase()
          if (MARKDOWN_EXTENSIONS.has(ext) && targetStat.size <= MAX_WORKSPACE_FILE_BYTES) {
            entries.push({
              relativePath: path.relative(currentDir, fullPath)
                ? path.relative(realRoot, fullPath).replace(/\\/g, '/')
                : dirent.name,
              sizeBytes: targetStat.size,
              mtimeMs: targetStat.mtimeMs
            })
          }
        }
        continue
      }

      if (dirent.isDirectory()) {
        let realSubdir: string
        try {
          realSubdir = await fs.realpath(fullPath)
        } catch {
          continue
        }
        if (isPathWithinRealRoot(realRoot, realSubdir) && !visitedDirs.has(realSubdir)) {
          visitedDirs.add(realSubdir)
          queue.push(realSubdir)
        }
        continue
      }

      if (dirent.isFile()) {
        const ext = path.extname(dirent.name).toLowerCase()
        if (!MARKDOWN_EXTENSIONS.has(ext)) continue
        try {
          const fileStat = await fs.stat(fullPath)
          if (fileStat.isFile() && fileStat.size <= MAX_WORKSPACE_FILE_BYTES) {
            entries.push({
              relativePath: path.relative(realRoot, fullPath).replace(/\\/g, '/'),
              sizeBytes: fileStat.size,
              mtimeMs: fileStat.mtimeMs
            })
          }
        } catch {
          continue
        }
      }
    }
  }

  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return entries
}

function hasIgnoredDirectorySegment(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((seg) => IGNORED_DIRECTORY_NAMES.has(seg))
}

function assertAllowedMarkdownExtension(targetPath: string, displayPath: string): void {
  const ext = path.extname(targetPath).toLowerCase()
  if (!MARKDOWN_EXTENSIONS.has(ext)) {
    throw new Error(`Only Markdown files are allowed: ${displayPath}`)
  }
}

export async function readWorkspaceMarkdownFile(
  workspaceRoot: string | null | undefined,
  relativePath: string
): Promise<WorkspaceFileReadResult> {
  if (!workspaceRoot || typeof workspaceRoot !== 'string') {
    throw new Error('Workspace root is not available')
  }

  const safeRelative = assertRelativePathWithinRoot(workspaceRoot, relativePath)
  if (hasIgnoredDirectorySegment(safeRelative)) {
    throw new Error(`Access to ignored directory is not allowed: ${safeRelative}`)
  }
  assertAllowedMarkdownExtension(safeRelative, safeRelative)

  const realRoot = await fs.realpath(workspaceRoot)
  const candidatePath = path.resolve(realRoot, safeRelative)
  const realTarget = await fs.realpath(candidatePath)

  if (!isPathWithinRealRoot(realRoot, realTarget)) {
    throw new Error(`Symlink escape is not allowed: ${safeRelative}`)
  }

  const realRelative = path.relative(realRoot, realTarget)
  if (hasIgnoredDirectorySegment(realRelative)) {
    throw new Error(`Access to ignored directory is not allowed: ${safeRelative}`)
  }
  assertAllowedMarkdownExtension(realTarget, safeRelative)

  const stat = await fs.stat(realTarget)
  if (!stat.isFile()) {
    throw new Error(`Target is not a regular file: ${safeRelative}`)
  }
  if (stat.size > MAX_WORKSPACE_FILE_BYTES) {
    throw new Error(`Workspace file exceeds ${MAX_WORKSPACE_FILE_BYTES} bytes: ${safeRelative}`)
  }

  const content = await fs.readFile(realTarget, 'utf8')
  return {
    relativePath: safeRelative,
    content
  }
}

const MAX_RELATIVE_PATH_CHECKS = 100

/**
 * Safely verify whether relative path references from a document exist
 * within the active workspace root (or the document's directory if standalone).
 */
export async function checkRelativePathsFromDocument(
  workspaceRoot: string | null | undefined,
  baseFilePath: string | null | undefined,
  relativePaths: readonly string[]
): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {}
  if (!baseFilePath || typeof baseFilePath !== 'string' || baseFilePath.includes('\0')) {
    return result
  }

  let realBaseFile: string
  let realBaseDir: string
  try {
    realBaseFile = await fs.realpath(baseFilePath)
    const baseStat = await fs.stat(realBaseFile)
    if (!baseStat.isFile() || !isAgentSpecFilename(realBaseFile)) {
      return result
    }
    realBaseDir = path.dirname(realBaseFile)
  } catch {
    return result
  }

  let realRoot = realBaseDir
  if (workspaceRoot !== null && workspaceRoot !== undefined && workspaceRoot !== '') {
    if (typeof workspaceRoot !== 'string' || workspaceRoot.includes('\0')) {
      return result
    }
    try {
      const candidateRoot = await fs.realpath(workspaceRoot)
      if (candidateRoot !== realBaseDir && !isPathWithinRealRoot(candidateRoot, realBaseDir)) {
        return result
      }
      realRoot = candidateRoot
    } catch {
      return result
    }
  }

  const isTargetInsideRoot = async(candidatePath: string): Promise<boolean> => {
    try {
      const realTarget = await fs.realpath(candidatePath)
      return realTarget === realRoot || isPathWithinRealRoot(realRoot, realTarget)
    } catch {
      return false
    }
  }

  const seen = new Set<string>()
  for (const rawRel of relativePaths) {
    if (seen.size >= MAX_RELATIVE_PATH_CHECKS) break
    if (typeof rawRel !== 'string') continue
    const trimmed = rawRel.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)

    const normalized = trimmed.replace(/\\/g, '/')
    if (
      normalized.includes('\0') ||
      normalized.startsWith('/') ||
      WINDOWS_DRIVE_RE.test(normalized)
    ) {
      result[trimmed] = false
      continue
    }

    let exists = await isTargetInsideRoot(path.resolve(realBaseDir, normalized))
    if (!exists && !normalized.startsWith('.') && realRoot !== realBaseDir) {
      exists = await isTargetInsideRoot(path.resolve(realRoot, normalized))
    }
    result[trimmed] = exists
  }

  return result
}
