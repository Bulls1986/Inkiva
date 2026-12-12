import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

export const MAX_DOC_BYTES = 10 * 1024 * 1024
export const SKIP_DIRS = new Set(['.git', 'node_modules'])

const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdown', '.mkd'])

export const isMarkdownFile = (filePath: string): boolean =>
  MARKDOWN_EXTS.has(path.extname(filePath).toLowerCase())

const isInsideRoot = (rootReal: string, candidateReal: string): boolean => {
  const rel = path.relative(rootReal, candidateReal)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export const resolveSafeDocPath = async(
  rootDir: string,
  requestedPath: string
): Promise<{ rootReal: string; fileReal: string; relativePath: string; size: number }> => {
  if (!requestedPath || requestedPath.includes('\0')) {
    throw new Error('Invalid document path')
  }

  const rawSegments = requestedPath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (rawSegments.some((seg) => SKIP_DIRS.has(seg))) {
    throw new Error(`Access to restricted directory is forbidden: ${requestedPath}`)
  }

  const rootReal = await realpath(rootDir)
  const resolvedCandidate = path.resolve(rootReal, requestedPath)
  if (!isInsideRoot(rootReal, resolvedCandidate)) {
    throw new Error(`Path escapes workspace root: ${requestedPath}`)
  }

  const fileReal = await realpath(resolvedCandidate)
  if (!isInsideRoot(rootReal, fileReal)) {
    throw new Error(`Symlink target escapes workspace root: ${requestedPath}`)
  }

  const relativePath = path.relative(rootReal, fileReal).split(path.sep).join('/')
  if (relativePath.split('/').some((seg) => SKIP_DIRS.has(seg))) {
    throw new Error(`Access to restricted directory is forbidden: ${requestedPath}`)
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

  return { rootReal, fileReal, relativePath, size: fileStat.size }
}

export const readSafeDocText = async(
  rootDir: string,
  requestedPath: string
): Promise<{ relativePath: string; content: string; size: number }> => {
  const { fileReal, relativePath, size } = await resolveSafeDocPath(rootDir, requestedPath)
  const content = await readFile(fileReal, 'utf8')
  return { relativePath, content, size }
}

export interface SafeDocEntry {
  relativePath: string
  size: number
}

export const listSafeMarkdownFiles = async(rootDir: string): Promise<SafeDocEntry[]> => {
  const rootReal = await realpath(rootDir)
  const visitedDirs = new Set<string>([rootReal])
  const results: SafeDocEntry[] = []

  const walk = async(dirReal: string): Promise<void> => {
    const entries = await readdir(dirReal, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue
      const fullPath = path.join(dirReal, entry.name)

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

      if (targetStat.isDirectory()) {
        if (visitedDirs.has(targetReal)) continue
        visitedDirs.add(targetReal)
        await walk(targetReal)
        continue
      }

      if (!targetStat.isFile()) continue
      if (!isMarkdownFile(entry.name)) continue
      if (targetStat.size > MAX_DOC_BYTES) continue

      const relativePath = path.relative(rootReal, targetReal).split(path.sep).join('/')
      results.push({ relativePath, size: targetStat.size })
    }
  }

  await walk(rootReal)
  return results
}
