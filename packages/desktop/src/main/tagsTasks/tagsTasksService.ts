import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import iconv from 'iconv-lite'
import { hasMarkdownExtension } from 'common/filesystem/paths'
import {
  TAGS_TASKS_MAX_FILES,
  TAGS_TASKS_MAX_FILE_BYTES,
  type TagEntrySummary,
  type TagOccurrenceItem,
  type TagsTasksOpenTabInput,
  type TagsTasksScanRequest,
  type TagsTasksScanResult,
  type TaskItem,
  type TaskToggleRequest,
  type TaskToggleResult
} from '@shared/types/tagsTasks'
import { guessEncoding } from '../filesystem/encoding'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { writeFile } from '../filesystem'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import {
  applySingleLineTaskToggle,
  extractTagsAndTasksFromMarkdown
} from './markdownTagsTasksExtractor'

export { TAGS_TASKS_MAX_FILES }

const HARD_IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])

interface IgnoreRule {
  anchored: boolean
  dirOnly: boolean
  regex: RegExp
  dirAncestorRegex: RegExp
}

const escapeRegex = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const globPatternToRegexSource = (pattern: string): string => {
  let out = ''
  let i = 0
  while (i < pattern.length) {
    if (pattern[i] === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        out += '(?:.*/)?'
        i += 3
      } else {
        out += '.*'
        i += 2
      }
      continue
    }
    if (pattern[i] === '*') {
      out += '[^/]*'
      i += 1
      continue
    }
    if (pattern[i] === '?') {
      out += '[^/]'
      i += 1
      continue
    }
    out += escapeRegex(pattern[i])
    i += 1
  }
  return out
}

export const parseInkivaIgnore = (content: string): IgnoreRule[] => {
  const rules: IgnoreRule[] = []
  for (const rawLine of content.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      continue
    }
    let pattern = trimmed
    const dirOnly = pattern.endsWith('/')
    if (dirOnly) {
      pattern = pattern.slice(0, -1)
    }
    const anchored = pattern.startsWith('/') || pattern.includes('/')
    if (pattern.startsWith('/')) {
      pattern = pattern.slice(1)
    }
    if (!pattern) continue

    const globSrc = globPatternToRegexSource(pattern)
    const regex = anchored
      ? new RegExp(`^${globSrc}(?:/.*)?$`)
      : new RegExp(`(?:^|/)${globSrc}(?:/.*)?$`)
    const dirAncestorRegex = anchored
      ? new RegExp(`^${globSrc}/`)
      : new RegExp(`(?:^|/)${globSrc}/`)

    rules.push({ anchored, dirOnly, regex, dirAncestorRegex })
  }
  return rules
}

export const isIgnoredByInkivaIgnore = (
  relativePosix: string,
  isDirectory: boolean,
  rules: readonly IgnoreRule[]
): boolean => {
  for (const rule of rules) {
    if (rule.dirOnly && !isDirectory) {
      if (rule.dirAncestorRegex.test(relativePosix)) return true
      continue
    }
    if (rule.regex.test(relativePosix)) {
      return true
    }
  }
  return false
}

export const loadInkivaIgnoreRules = async(
  realRoot: string
): Promise<{ hasInkivaIgnore: boolean; rules: IgnoreRule[] }> => {
  const ignorePath = path.join(realRoot, '.inkivaignore')
  try {
    const stat = await fs.lstat(ignorePath)
    if (!stat.isFile()) {
      return { hasInkivaIgnore: false, rules: [] }
    }
    const raw = await fs.readFile(ignorePath, 'utf8')
    return {
      hasInkivaIgnore: true,
      rules: parseInkivaIgnore(raw)
    }
  } catch {
    return { hasInkivaIgnore: false, rules: [] }
  }
}

const normalizeComparePath = async(candidate: string): Promise<string> => {
  const resolved = path.resolve(candidate)
  let canonical: string
  try {
    canonical = await fs.realpath(resolved)
  } catch {
    canonical = resolved
  }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

const isDirtyTabMap = async(
  openTabs: readonly TagsTasksOpenTabInput[] | undefined
): Promise<Map<string, TagsTasksOpenTabInput>> => {
  const map = new Map<string, TagsTasksOpenTabInput>()
  if (!Array.isArray(openTabs)) return map
  for (const tab of openTabs) {
    if (!tab?.pathname) continue
    const key = await normalizeComparePath(tab.pathname)
    map.set(key, tab)
  }
  return map
}

export interface ScanOptions {
  maxFiles?: number
}

export const scanWorkspaceTagsAndTasks = async(
  request: TagsTasksScanRequest,
  options: ScanOptions = {}
): Promise<TagsTasksScanResult> => {
  const maxFiles =
    typeof options.maxFiles === 'number' && options.maxFiles > 0
      ? options.maxFiles
      : TAGS_TASKS_MAX_FILES
  const workspaceRoot = request?.workspaceRoot

  if (!workspaceRoot || typeof workspaceRoot !== 'string' || workspaceRoot.includes('\0')) {
    return {
      workspaceRoot: null,
      scannedFiles: 0,
      truncated: false,
      maxFiles,
      hasInkivaIgnore: false,
      tags: [],
      tasks: []
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(path.resolve(workspaceRoot))
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return {
        workspaceRoot: null,
        scannedFiles: 0,
        truncated: false,
        maxFiles,
        hasInkivaIgnore: false,
        tags: [],
        tasks: []
      }
    }
  } catch {
    return {
      workspaceRoot: null,
      scannedFiles: 0,
      truncated: false,
      maxFiles,
      hasInkivaIgnore: false,
      tags: [],
      tasks: []
    }
  }

  const [{ hasInkivaIgnore, rules }, openTabByPath] = await Promise.all([
    loadInkivaIgnoreRules(realRoot),
    isDirtyTabMap(request.openTabs)
  ])

  const visitedDirs = new Set<string>([realRoot])
  const queue: string[] = [realRoot]
  const markdownFiles: Array<{ fullPath: string; relativePath: string; fileName: string }> = []
  let truncated = false

  while (queue.length > 0) {
    const currentDir = queue.shift()
    if (!currentDir) continue

    let dirents: Dirent<string>[]
    try {
      dirents = await fs.readdir(currentDir, { withFileTypes: true })
    } catch {
      continue
    }

    dirents.sort((a, b) => a.name.localeCompare(b.name))

    for (const dirent of dirents) {
      if (HARD_IGNORED_DIRECTORIES.has(dirent.name)) continue

      const fullPath = path.join(currentDir, dirent.name)
      const relPosix = path.relative(realRoot, fullPath).split(path.sep).join('/')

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

        const isDir = targetStat.isDirectory()
        if (isIgnoredByInkivaIgnore(relPosix, isDir, rules)) continue

        if (isDir) {
          if (markdownFiles.length >= maxFiles) {
            truncated = true
            break
          }
          if (!visitedDirs.has(realTarget)) {
            visitedDirs.add(realTarget)
            queue.push(realTarget)
          }
          continue
        }

        if (targetStat.isFile() && hasMarkdownExtension(realTarget)) {
          if (markdownFiles.length >= maxFiles) {
            truncated = true
            break
          }
          markdownFiles.push({ fullPath: realTarget, relativePath: relPosix, fileName: dirent.name })
        }
        continue
      }

      if (dirent.isDirectory()) {
        if (isIgnoredByInkivaIgnore(relPosix, true, rules)) continue
        if (markdownFiles.length >= maxFiles) {
          truncated = true
          break
        }
        if (!visitedDirs.has(fullPath)) {
          visitedDirs.add(fullPath)
          queue.push(fullPath)
        }
        continue
      }

      if (dirent.isFile() && hasMarkdownExtension(dirent.name)) {
        if (isIgnoredByInkivaIgnore(relPosix, false, rules)) continue
        if (markdownFiles.length >= maxFiles) {
          truncated = true
          break
        }
        markdownFiles.push({ fullPath, relativePath: relPosix, fileName: dirent.name })
      }
    }

    if (truncated) break
  }

  const tagMap = new Map<string, TagOccurrenceItem[]>()
  const allTasks: TaskItem[] = []

  const CONCURRENCY = 16
  for (let i = 0; i < markdownFiles.length; i += CONCURRENCY) {
    const batch = markdownFiles.slice(i, i + CONCURRENCY)
    const parsedBatch = await Promise.all(
      batch.map(async(file) => {
        const key = await normalizeComparePath(file.fullPath)
        const openTab = openTabByPath.get(key)
        let content: string
        let isDirty = false

        if (openTab?.isEncrypted || documentEncryptionSessions.isEncryptedPath(file.fullPath)) {
          return null
        }

        if (openTab && !openTab.isSaved) {
          content = openTab.markdown
          isDirty = true
        } else {
          try {
            const stat = await fs.stat(file.fullPath)
            if (stat.size > TAGS_TASKS_MAX_FILE_BYTES) {
              return null
            }
            const buffer = await fs.readFile(file.fullPath)
            const encoding = guessEncoding(buffer, true)
            if (!iconv.encodingExists(encoding.encoding)) {
              content = buffer.toString('utf8')
            } else {
              content = iconv.decode(buffer, encoding.encoding)
            }
          } catch {
            return null
          }
        }

        if (isEncryptedDocumentContent(content)) {
          return null
        }

        const extracted = extractTagsAndTasksFromMarkdown(content)
        return { file, isDirty, extracted }
      })
    )

    for (const entry of parsedBatch) {
      if (!entry) continue
      const { file, isDirty, extracted } = entry

      for (const tagMatch of extracted.tags) {
        let list = tagMap.get(tagMatch.tag)
        if (!list) {
          list = []
          tagMap.set(tagMatch.tag, list)
        }
        list.push({
          filePath: file.fullPath,
          relativePath: file.relativePath,
          fileName: file.fileName,
          line: tagMatch.line,
          source: tagMatch.source
        })
      }

      for (const taskMatch of extracted.tasks) {
        allTasks.push({
          id: `${file.fullPath}:${taskMatch.line}`,
          filePath: file.fullPath,
          relativePath: file.relativePath,
          fileName: file.fileName,
          line: taskMatch.line,
          text: taskMatch.text,
          checked: taskMatch.checked,
          marker: taskMatch.marker,
          indent: taskMatch.indent,
          ...(isDirty ? { dirty: true } : {})
        })
      }
    }
  }

  const tags: TagEntrySummary[] = Array.from(tagMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([tag, occurrences]) => ({
      tag,
      count: occurrences.length,
      occurrences
    }))

  allTasks.sort((a, b) => {
    const fileCmp = a.relativePath.localeCompare(b.relativePath)
    return fileCmp !== 0 ? fileCmp : a.line - b.line
  })

  return {
    workspaceRoot: realRoot,
    scannedFiles: markdownFiles.length,
    truncated,
    maxFiles,
    hasInkivaIgnore,
    tags,
    tasks: allTasks
  }
}

export interface ToggleTaskDeps {
  getOtherWindowOpenTabs?: () => Promise<TagsTasksOpenTabInput[]>
  writeFileBytes?: (pathname: string, buffer: Buffer) => Promise<void>
}

const defaultWriteFileBytes = async(pathname: string, buffer: Buffer): Promise<void> => {
  await writeFile(pathname, buffer, path.extname(pathname) || '.md', undefined)
}

export const toggleTaskInWorkspaceFile = async(
  request: TaskToggleRequest,
  deps: ToggleTaskDeps = {}
): Promise<TaskToggleResult> => {
  const { workspaceRoot, filePath, line, expectedChecked, nextChecked, openTabs } = request ?? {}

  if (
    !workspaceRoot ||
    typeof workspaceRoot !== 'string' ||
    workspaceRoot.includes('\0') ||
    !filePath ||
    typeof filePath !== 'string' ||
    filePath.includes('\0')
  ) {
    return { ok: false, reason: 'invalid-path', message: 'Invalid path' }
  }

  let realRoot: string
  let realTarget: string
  try {
    realRoot = await fs.realpath(path.resolve(workspaceRoot))
    const resolvedInput = path.isAbsolute(filePath)
      ? path.resolve(filePath)
      : path.resolve(realRoot, filePath)
    realTarget = await fs.realpath(resolvedInput)
    if (!isPathWithinRealRoot(realRoot, realTarget)) {
      return { ok: false, reason: 'outside-workspace', message: 'Path is outside workspace root' }
    }
    const stat = await fs.stat(realTarget)
    if (!stat.isFile()) {
      return { ok: false, reason: 'not-found', message: 'Target is not a file' }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      // Distinguish ENOENT outside workspace from missing file inside workspace
      try {
        const resolvedRoot = await fs.realpath(path.resolve(workspaceRoot))
        const resolvedInput = path.isAbsolute(filePath)
          ? path.resolve(filePath)
          : path.resolve(resolvedRoot, filePath)
        const parentReal = await fs.realpath(path.dirname(resolvedInput)).catch(() => path.dirname(resolvedInput))
        const canonicalCandidate = path.join(parentReal, path.basename(resolvedInput))
        if (!isPathWithinRealRoot(resolvedRoot, canonicalCandidate)) {
          return { ok: false, reason: 'outside-workspace', message: 'Path is outside workspace root' }
        }
      } catch {
        // fall through to not-found
      }
      return { ok: false, reason: 'not-found', message: 'Target file does not exist' }
    }
    return { ok: false, reason: 'invalid-path', message: 'Failed to resolve path' }
  }

  const targetCompareKey = await normalizeComparePath(realTarget)

  // Check cross-window dirty tabs first
  if (deps.getOtherWindowOpenTabs) {
    try {
      const otherTabs = await deps.getOtherWindowOpenTabs()
      for (const tab of otherTabs) {
        if (!tab.isSaved && tab.pathname) {
          const tabKey = await normalizeComparePath(tab.pathname)
          if (tabKey === targetCompareKey) {
            return {
              ok: false,
              reason: 'dirty-in-other-window',
              message: 'File has unsaved changes in another window'
            }
          }
        }
      }
    } catch {
      // Proceed cautiously if preflight fails
    }
  }

  // Check current-window open tabs
  const openTabByPath = await isDirtyTabMap(openTabs)
  const matchingOpenTab = openTabByPath.get(targetCompareKey)

  if (matchingOpenTab?.isEncrypted || documentEncryptionSessions.isEncryptedPath(realTarget)) {
    return {
      ok: false,
      reason: 'encrypted',
      message: 'Cannot modify encrypted document'
    }
  }

  if (matchingOpenTab && !matchingOpenTab.isSaved) {
    const outcome = applySingleLineTaskToggle(
      matchingOpenTab.markdown,
      line,
      expectedChecked,
      nextChecked
    )
    if (!outcome.ok || outcome.nextText === undefined) {
      return {
        ok: false,
        reason: outcome.reason ?? 'line-mismatch',
        message: 'Task line did not match expected state in unsaved draft'
      }
    }
    return {
      ok: true,
      checked: outcome.checked,
      openTabUpdate: {
        tabId: matchingOpenTab.tabId,
        pathname: matchingOpenTab.pathname,
        mode: 'dirty-draft',
        appliedMatchCount: 1,
        expectedMarkdown: matchingOpenTab.markdown,
        nextMarkdown: outcome.nextText
      }
    }
  }

  let buffer: Buffer
  try {
    buffer = await fs.readFile(realTarget)
  } catch (err) {
    return {
      ok: false,
      reason: 'write-failed',
      message: err instanceof Error ? err.message : String(err)
    }
  }

  const detected = guessEncoding(buffer, true)
  const encodingName = iconv.encodingExists(detected.encoding) ? detected.encoding : 'utf8'
  const decodedText = iconv.decode(buffer, encodingName)

  if (isEncryptedDocumentContent(decodedText)) {
    return {
      ok: false,
      reason: 'encrypted',
      message: 'Cannot modify encrypted document'
    }
  }

  const outcome = applySingleLineTaskToggle(
    decodedText,
    line,
    expectedChecked,
    nextChecked
  )
  if (!outcome.ok || outcome.nextText === undefined) {
    return {
      ok: false,
      reason: outcome.reason ?? 'line-mismatch',
      message: 'Task line did not match expected state on disk'
    }
  }

  const nextBuffer = iconv.encode(outcome.nextText, encodingName, { addBOM: detected.isBom })
  const writeBytes = deps.writeFileBytes ?? defaultWriteFileBytes

  try {
    await writeBytes(realTarget, nextBuffer)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return {
      ok: false,
      reason: code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? 'read-only' : 'write-failed',
      message: err instanceof Error ? err.message : String(err)
    }
  }

  return {
    ok: true,
    checked: outcome.checked,
    ...(matchingOpenTab && matchingOpenTab.isSaved
      ? {
        openTabUpdate: {
          tabId: matchingOpenTab.tabId,
          pathname: matchingOpenTab.pathname,
          mode: 'sync-saved',
          appliedMatchCount: 1,
          expectedMarkdown: matchingOpenTab.markdown,
          nextMarkdown: outcome.nextText
        }
      }
      : {})
  }
}
