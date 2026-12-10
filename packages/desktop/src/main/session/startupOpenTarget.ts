import type { OpenRequest } from './openRequestCoordinator'
import { canonicalPathKey } from './pathCanonicalizer'

export interface StartupOpenTarget {
  openFolder: (pathname: string) => void
  openTabsFromPaths: (filePaths: string[]) => void
  openTabs?: (
    fileList: { filePath: string; selected: boolean; options: Record<string, unknown> }[]
  ) => void
}

export function routeStartupOpenRequest(
  target: StartupOpenTarget,
  request: OpenRequest
): void {
  const files: { filePath: string; line?: number; column?: number }[] = []
  const seenPaths = new Set<string>()

  for (const { isDir, path: pathname, line, column } of request.paths) {
    const key = canonicalPathKey(pathname) ?? pathname
    if (seenPaths.has(key)) continue
    seenPaths.add(key)

    if (isDir) target.openFolder(pathname)
    else files.push({ filePath: pathname, line, column })
  }

  if (!files.length) return

  const hasLineTarget = files.some((entry) => typeof entry.line === 'number' && entry.line > 0)
  if (hasLineTarget && target.openTabs) {
    target.openTabs(
      files.map((entry, index) => ({
        filePath: entry.filePath,
        selected: index === 0,
        options: entry.line ? { line: entry.line, ...(entry.column ? { column: entry.column } : {}) } : {}
      }))
    )
    return
  }

  target.openTabsFromPaths(files.map((entry) => entry.filePath))
}
