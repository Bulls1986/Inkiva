import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

import type {
  BatchReplaceApplyRequest,
  BatchReplaceApplyResult,
  BatchReplaceFileOutcome,
  BatchReplaceFileSummary,
  BatchReplaceFileTargetKind,
  BatchReplaceMatch,
  BatchReplaceOpenTabInput,
  BatchReplaceOpenTabUpdate,
  BatchReplacePatternValidation,
  BatchReplacePreviewRequest,
  BatchReplacePreviewResult,
  BatchReplaceSearchOptions
} from '@shared/types/batchReplace'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type { LocalHistoryService } from '../documentIntelligence/localHistoryService'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { canonicalDocumentPath } from '../documentIntelligence/markdownLinkIndex'
import { isMarkdownPath } from '../documentIntelligence/markdownLinks'
import { inspectPhysicalFile, type PhysicalFileIdentity } from '../filesystem/atomicSaveReceipt'
import { runInDocumentWriteQueue } from '../filesystem'
import {
  loadMarkdownFile,
  writeMarkdownFileDirect,
  type MarkdownDocumentOptions
} from '../filesystem/markdown'
import type { ShutdownCoordinator } from '../update/ShutdownCoordinator'

const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])
const MAX_SCAN_FILES = 20_000
const MAX_SCAN_DIRECTORIES = 10_000
const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_CACHED_PLANS_PER_SCOPE = 5
const READ_ONLY_OR_LOCKED_CODES = new Set(['EACCES', 'EPERM', 'EROFS', 'EBUSY'])

interface FileBaseline {
  identityKey: string | null
  realpath: string
  mtimeMs: number
  sha256: string
  encoding: string
  isBom: boolean
  lineEnding: 'lf' | 'crlf'
}

interface InternalFilePlan {
  filePath: string
  relativePath: string
  targetKind: BatchReplaceFileTargetKind
  tabId?: string
  ownerWindowId?: number
  beforeMarkdown: string
  baseline: FileBaseline | null
  matches: BatchReplaceMatch[]
}

interface StoredBatchReplacePlan {
  planId: string
  scopeKey: number
  rootReal: string
  files: InternalFilePlan[]
}

export interface BatchReplaceEngineOptions {
  localHistory: LocalHistoryService
  shutdownCoordinator?: ShutdownCoordinator
  getOtherWindowOpenTabs?: (
    excludeScopeId?: number
  ) => Promise<BatchReplaceOpenTabInput[]> | BatchReplaceOpenTabInput[]
  runInWriteQueue?: <T>(pathname: string, task: () => Promise<T>) => Promise<T>
  writeMarkdownDirect?: (
    pathname: string,
    content: string,
    options: MarkdownDocumentOptions
  ) => Promise<void>
  inspectFile?: (pathname: string) => Promise<PhysicalFileIdentity | null>
  now?: () => Date
}

interface CompiledSearchPattern {
  regex: RegExp
  isRegexp: boolean
  replacement: string
}

interface IndexedOpenTab {
  tab: BatchReplaceOpenTabInput
  canonicalPath: string
  identityKey: string | null
}

const isWithinDirectory = (rootReal: string, candidateReal: string): boolean => {
  const relative = path.relative(rootReal, candidateReal)
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

const sha256Hex = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex')

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const getErrorCode = (error: unknown): string | undefined => {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

const toPosixRelative = (rootReal: string, filePath: string): string =>
  path.relative(rootReal, filePath).split(path.sep).join('/')

const matchesExclusion = (relativePath: string, name: string, exclusions?: string[]): boolean => {
  if (!exclusions || exclusions.length === 0) return false
  const normalizedRel = relativePath.toLowerCase()
  const normalizedName = name.toLowerCase()
  for (const rawPattern of exclusions) {
    const pattern = rawPattern.trim().toLowerCase().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!pattern) continue
    if (pattern.startsWith('*.')) {
      if (normalizedName.endsWith(pattern.slice(1))) return true
      continue
    }
    if (
      normalizedName === pattern ||
      normalizedRel === pattern ||
      normalizedRel.startsWith(`${pattern}/`) ||
      normalizedRel.includes(`/${pattern}/`)
    ) {
      return true
    }
  }
  return false
}

export const formatBatchReplaceLabel = (date: Date = new Date()): string => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `[Batch Replace] ${year}-${month}-${day} ${hours}:${minutes}`
}

const MAX_USER_REGEXP_LENGTH = 512

interface QuantifierInfo {
  end: number
  isRepeating: boolean
  isUnbounded: boolean
}

const readQuantifierAt = (pattern: string, start: number): QuantifierInfo | null => {
  const ch = pattern[start]
  if (ch === '+' || ch === '*') {
    return { end: start + 1, isRepeating: true, isUnbounded: true }
  }
  if (ch === '?') {
    return { end: start + 1, isRepeating: false, isUnbounded: false }
  }
  if (ch === '{') {
    let i = start + 1
    let minStr = ''
    while (i < pattern.length && pattern[i] >= '0' && pattern[i] <= '9') {
      minStr += pattern[i++]
    }
    if (minStr.length === 0) return null
    let maxStr = minStr
    if (pattern[i] === ',') {
      i++
      maxStr = ''
      while (i < pattern.length && pattern[i] >= '0' && pattern[i] <= '9') {
        maxStr += pattern[i++]
      }
    }
    if (pattern[i] !== '}') return null
    const min = Number(minStr)
    const isUnbounded = maxStr === ''
    const max = isUnbounded ? Number.POSITIVE_INFINITY : Number(maxStr)
    return { end: i + 1, isRepeating: isUnbounded || max > 1 || min > 1, isUnbounded }
  }
  return null
}

const hasOverlappingBranches = (branches: readonly string[]): boolean => {
  if (branches.length < 2) return false
  const sorted = branches.map((b) => b.toLowerCase()).sort()
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (a.length === 0 || b.startsWith(a)) {
      return true
    }
  }
  return false
}

const hasUnsafeQuantifierStructure = (pattern: string): boolean => {
  interface GroupFrame {
    hasRepeating: boolean
    hasUnbounded: boolean
    hasAlt: boolean
    branchStart: number
    branches: string[]
  }
  const stack: GroupFrame[] = []
  let inCharClass = false
  let i = 0

  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false
      }
      i++
      continue
    }
    if (ch === '[') {
      inCharClass = true
      i++
      if (i < pattern.length && pattern[i] === '^') i++
      if (i < pattern.length && pattern[i] === ']') i++
      continue
    }
    if (ch === '(') {
      let bodyStart = i + 1
      if (pattern[bodyStart] === '?') {
        const next = pattern[bodyStart + 1]
        if (next === ':' || next === '=' || next === '!') {
          bodyStart += 2
        } else if (next === '<') {
          const after = pattern[bodyStart + 2]
          if (after === '=' || after === '!') {
            bodyStart += 3
          } else {
            const nameEnd = pattern.indexOf('>', bodyStart + 2)
            bodyStart = nameEnd === -1 ? bodyStart + 1 : nameEnd + 1
          }
        }
      }
      stack.push({
        hasRepeating: false,
        hasUnbounded: false,
        hasAlt: false,
        branchStart: bodyStart,
        branches: []
      })
      i = bodyStart
      continue
    }
    if (ch === '|') {
      const top = stack[stack.length - 1]
      if (top) {
        top.branches.push(pattern.slice(top.branchStart, i))
        top.hasAlt = true
        top.branchStart = i + 1
      }
      i++
      continue
    }
    if (ch === ')') {
      const top = stack.pop()
      if (!top) {
        i++
        continue
      }
      if (top.hasAlt) {
        top.branches.push(pattern.slice(top.branchStart, i))
      }
      const quant = readQuantifierAt(pattern, i + 1)
      if (quant) {
        if (
          (quant.isUnbounded && top.hasRepeating) ||
          (quant.isRepeating && top.hasUnbounded)
        ) {
          return true
        }
        if (quant.isRepeating && top.hasAlt && hasOverlappingBranches(top.branches)) {
          return true
        }
        const parent = stack[stack.length - 1]
        if (parent) {
          if (quant.isRepeating || top.hasRepeating) parent.hasRepeating = true
          if (quant.isUnbounded || top.hasUnbounded) parent.hasUnbounded = true
        }
        i = quant.isRepeating && pattern[quant.end] === '?' ? quant.end + 1 : quant.end
        continue
      }
      const parent = stack[stack.length - 1]
      if (parent) {
        if (top.hasRepeating) parent.hasRepeating = true
        if (top.hasUnbounded) parent.hasUnbounded = true
      }
      i++
      continue
    }
    const quant = readQuantifierAt(pattern, i)
    if (quant) {
      const top = stack[stack.length - 1]
      if (top) {
        if (quant.isRepeating) top.hasRepeating = true
        if (quant.isUnbounded) top.hasUnbounded = true
      }
      i = quant.isRepeating && pattern[quant.end] === '?' ? quant.end + 1 : quant.end
      continue
    }
    i++
  }

  return false
}

const isUnsafeUserRegexp = (pattern: string): boolean => {
  if (pattern.length > MAX_USER_REGEXP_LENGTH) return true
  return hasUnsafeQuantifierStructure(pattern)
}

const compileSearchPattern = (
  options: Pick<
    BatchReplaceSearchOptions,
    'query' | 'replacement' | 'isCaseSensitive' | 'isWholeWord' | 'isRegexp'
  >
): { ok: true; compiled: CompiledSearchPattern } | { ok: false; error: string } => {
  if (!options.query) {
    return { ok: false, error: 'Search query must not be empty' }
  }

  const isRegexp = Boolean(options.isRegexp)
  if (isRegexp && isUnsafeUserRegexp(options.query)) {
    return {
      ok: false,
      error: 'Regular expression is too complex or unsafe (nested quantifiers or length limit exceeded)'
    }
  }
  let source = isRegexp ? options.query : escapeRegExp(options.query)
  if (options.isWholeWord) {
    source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
  }

  let flags = 'gu'
  if (!options.isCaseSensitive) flags += 'i'
  if (isRegexp) flags += 'm'

  try {
    const regex = new RegExp(source, flags)
    return {
      ok: true,
      compiled: {
        regex,
        isRegexp,
        replacement: options.replacement
      }
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Invalid regular expression'
    }
  }
}

export const validateBatchReplacePattern = (
  options: Pick<
    BatchReplaceSearchOptions,
    'query' | 'replacement' | 'isCaseSensitive' | 'isWholeWord' | 'isRegexp'
  >
): BatchReplacePatternValidation => {
  const compiled = compileSearchPattern(options)
  if (!compiled.ok) {
    return { valid: false, error: compiled.error }
  }
  return { valid: true }
}

const expandRegexReplacement = (
  template: string,
  match: RegExpExecArray,
  input: string
): string => {
  const matchText = match[0]
  const offset = match.index
  let output = ''

  for (let i = 0; i < template.length; i += 1) {
    const ch = template[i]
    if (ch !== '$' || i + 1 >= template.length) {
      output += ch
      continue
    }

    const next = template[i + 1]
    if (next === '$') {
      output += '$'
      i += 1
    } else if (next === '&') {
      output += matchText
      i += 1
    } else if (next === '`') {
      output += input.slice(0, offset)
      i += 1
    } else if (next === "'") {
      output += input.slice(offset + matchText.length)
      i += 1
    } else if (next === '<') {
      const closeIndex = template.indexOf('>', i + 2)
      if (closeIndex !== -1 && match.groups) {
        const groupName = template.slice(i + 2, closeIndex)
        if (Object.prototype.hasOwnProperty.call(match.groups, groupName)) {
          output += match.groups[groupName] ?? ''
          i = closeIndex
          continue
        }
      }
      output += '$<'
      i += 1
    } else if (next >= '0' && next <= '9') {
      const second = i + 2 < template.length ? template[i + 2] : ''
      const twoDigit = second >= '0' && second <= '9' ? Number(template.slice(i + 1, i + 3)) : 0
      const oneDigit = Number(next)
      const maxGroup = match.length - 1

      if (twoDigit >= 1 && twoDigit <= maxGroup) {
        output += match[twoDigit] ?? ''
        i += 2
      } else if (oneDigit >= 1 && oneDigit <= maxGroup) {
        output += match[oneDigit] ?? ''
        i += 1
      } else {
        output += `$${next}`
        i += 1
      }
    } else {
      output += `$${next}`
      i += 1
    }
  }

  return output
}

const buildLineStarts = (text: string): number[] => {
  const starts = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1)
    }
  }
  return starts
}

const locateLine = (
  text: string,
  lineStarts: number[],
  offset: number
): { line: number; column: number; lineText: string } => {
  let low = 0
  let high = lineStarts.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (lineStarts[mid] <= offset) {
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  const lineIndex = Math.max(0, high)
  const lineStart = lineStarts[lineIndex]
  const nextLineStart =
    lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1] - 1 : text.length
  const lineText = text.slice(lineStart, nextLineStart).replace(/\r$/, '')
  return {
    line: lineIndex + 1,
    column: offset - lineStart + 1,
    lineText
  }
}

const collectMatches = (
  text: string,
  compiled: CompiledSearchPattern
): BatchReplaceMatch[] => {
  const { regex, isRegexp, replacement } = compiled
  regex.lastIndex = 0
  const lineStarts = buildLineStarts(text)
  const matches: BatchReplaceMatch[] = []
  let index = 0

  while (true) {
    const execMatch = regex.exec(text)
    if (!execMatch) break

    const startOffset = execMatch.index
    const matchText = execMatch[0]
    const endOffset = startOffset + matchText.length

    // Line-terminated documents must not emit a phantom trailing zero-width match after final '\n'.
    if (matchText.length === 0 && startOffset === text.length && text.endsWith('\n')) {
      break
    }

    const replacementText = isRegexp
      ? expandRegexReplacement(replacement, execMatch, text)
      : replacement
    const { line, column, lineText } = locateLine(text, lineStarts, startOffset)

    matches.push({
      id: `m-${index}:${startOffset}:${endOffset}`,
      startOffset,
      endOffset,
      line,
      column,
      lineText,
      matchText,
      replacementText
    })
    index += 1

    if (matchText.length === 0) {
      if (startOffset >= text.length) break
      const cp = text.codePointAt(startOffset)
      const step = cp !== undefined && cp > 0xffff ? 2 : 1
      regex.lastIndex = startOffset + step
    }
  }

  return matches
}

const applyMatchesToText = (text: string, matches: readonly BatchReplaceMatch[]): string => {
  if (matches.length === 0) return text
  const ordered = [...matches].sort((a, b) => a.startOffset - b.startOffset)
  let cursor = 0
  let result = ''
  for (const match of ordered) {
    if (match.startOffset < cursor) continue
    result += text.slice(cursor, match.startOffset)
    result += match.replacementText
    cursor = match.endOffset
  }
  result += text.slice(cursor)
  return result
}

export class BatchReplaceEngine {
  private readonly _localHistory: LocalHistoryService
  private readonly _shutdownCoordinator?: ShutdownCoordinator
  private readonly _getOtherWindowOpenTabs?: BatchReplaceEngineOptions['getOtherWindowOpenTabs']
  private readonly _runInWriteQueue: NonNullable<BatchReplaceEngineOptions['runInWriteQueue']>
  private readonly _writeMarkdownDirect: NonNullable<BatchReplaceEngineOptions['writeMarkdownDirect']>
  private readonly _inspectFile: NonNullable<BatchReplaceEngineOptions['inspectFile']>
  private readonly _now: () => Date
  private readonly _cancelledPlans = new Set<string>()
  private readonly _activePlans = new Set<string>()
  private readonly _plans = new Map<string, StoredBatchReplacePlan>()
  private readonly _planOrderByScope = new Map<number, string[]>()

  constructor(options: BatchReplaceEngineOptions) {
    this._localHistory = options.localHistory
    this._shutdownCoordinator = options.shutdownCoordinator
    this._getOtherWindowOpenTabs = options.getOtherWindowOpenTabs
    this._runInWriteQueue = options.runInWriteQueue ?? runInDocumentWriteQueue
    this._writeMarkdownDirect = options.writeMarkdownDirect ?? writeMarkdownFileDirect
    this._inspectFile = options.inspectFile ?? inspectPhysicalFile
    this._now = options.now ?? (() => new Date())
  }

  cancel(planId: string): boolean {
    if (!this._activePlans.has(planId)) {
      return false
    }
    this._cancelledPlans.add(planId)
    return true
  }

  clearScope(scopeId: number): void {
    const planIds = this._planOrderByScope.get(scopeId)
    if (!planIds) return
    for (const planId of planIds) {
      this._plans.delete(planId)
      this._cancelledPlans.delete(planId)
    }
    this._planOrderByScope.delete(scopeId)
  }

  private _storePlan(plan: StoredBatchReplacePlan): void {
    const order = this._planOrderByScope.get(plan.scopeKey) ?? []
    order.push(plan.planId)
    while (order.length > MAX_CACHED_PLANS_PER_SCOPE) {
      const oldest = order.shift()
      if (oldest && !this._activePlans.has(oldest)) {
        this._plans.delete(oldest)
        this._cancelledPlans.delete(oldest)
      }
    }
    this._planOrderByScope.set(plan.scopeKey, order)
    this._plans.set(plan.planId, plan)
  }

  async preview(
    request: BatchReplacePreviewRequest,
    scopeId?: number
  ): Promise<BatchReplacePreviewResult> {
    const planId = randomUUID()
    const rootReal = await realpath(request.rootPath)
    const rootStat = await stat(rootReal)
    if (!rootStat.isDirectory()) {
      throw new Error(`Batch replace rootPath is not a directory: ${request.rootPath}`)
    }

    const compiledResult = compileSearchPattern(request.options)
    if (!compiledResult.ok) {
      return {
        planId,
        rootPath: rootReal,
        patternValid: false,
        patternError: compiledResult.error,
        totalFilesScanned: 0,
        skippedScanFiles: 0,
        files: [],
        totalMatches: 0,
        warnings: []
      }
    }

    const compiled = compiledResult.compiled
    const [currentTabIndex, otherTabIndex] = await Promise.all([
      this._indexOpenTabs(request.openTabs ?? []),
      this._indexOpenTabs((await this._getOtherWindowOpenTabs?.(scopeId)) ?? [])
    ])

    const warnings: string[] = []
    let skippedScanFiles = 0
    let totalFilesScanned = 0
    const candidates: string[] = []
    const dirQueue: string[] = [rootReal]
    let visitedDirs = 0

    while (dirQueue.length > 0 && visitedDirs < MAX_SCAN_DIRECTORIES) {
      const currentDir = dirQueue.shift()
      if (!currentDir) continue
      visitedDirs += 1
      let entries
      try {
        entries = await readdir(currentDir, { withFileTypes: true })
      } catch (error) {
        skippedScanFiles += 1
        warnings.push(`Unable to read directory ${currentDir}: ${String(error)}`)
        continue
      }

      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        const entryPath = path.join(currentDir, entry.name)
        if (IGNORED_DIRECTORIES.has(entry.name)) {
          skippedScanFiles += 1
          continue
        }
        if (!request.options.includeHidden && entry.name.startsWith('.')) {
          skippedScanFiles += 1
          continue
        }

        const rel = toPosixRelative(rootReal, entryPath)
        if (matchesExclusion(rel, entry.name, request.options.exclusions)) {
          skippedScanFiles += 1
          continue
        }

        if (entry.isSymbolicLink()) {
          skippedScanFiles += 1
          continue
        }

        let entryStat
        try {
          entryStat = await lstat(entryPath)
        } catch {
          skippedScanFiles += 1
          continue
        }

        if (entryStat.isSymbolicLink()) {
          skippedScanFiles += 1
          continue
        }

        if (entryStat.isDirectory()) {
          dirQueue.push(entryPath)
          continue
        }

        if (!entryStat.isFile() || !isMarkdownPath(entryPath)) {
          continue
        }

        if (entryStat.size > MAX_FILE_BYTES) {
          skippedScanFiles += 1
          warnings.push(`Skipped large file (>10MB): ${rel}`)
          continue
        }

        let candidateReal: string
        try {
          candidateReal = await realpath(entryPath)
        } catch {
          skippedScanFiles += 1
          continue
        }

        if (!isWithinDirectory(rootReal, candidateReal)) {
          skippedScanFiles += 1
          warnings.push(`Skipped outside-workspace path: ${rel}`)
          continue
        }

        if (
          documentEncryptionSessions.isEncryptedPath(entryPath) ||
          documentEncryptionSessions.isEncryptedPath(candidateReal)
        ) {
          skippedScanFiles += 1
          warnings.push(`Skipped encrypted document: ${rel}`)
          continue
        }

        candidates.push(candidateReal)
        if (candidates.length >= MAX_SCAN_FILES) {
          warnings.push(`Reached scan limit (${MAX_SCAN_FILES} files)`)
          dirQueue.length = 0
          break
        }
      }
    }

    const files: InternalFilePlan[] = []
    const summaries: BatchReplaceFileSummary[] = []
    let totalMatches = 0

    for (const filePath of candidates) {
      totalFilesScanned += 1
      const relativePath = toPosixRelative(rootReal, filePath)
      if (documentEncryptionSessions.isEncryptedPath(filePath)) {
        skippedScanFiles += 1
        warnings.push(`Skipped encrypted document: ${relativePath}`)
        continue
      }
      const identity = await this._inspectFile(filePath)
      const canonical = canonicalDocumentPath(filePath)
      const currentTab = this._findMatchingTab(currentTabIndex, canonical, identity?.key ?? null)
      const otherTab = this._findMatchingTab(otherTabIndex, canonical, identity?.key ?? null)

      let targetKind: BatchReplaceFileTargetKind = 'unopened'
      let tabId: string | undefined
      let ownerWindowId: number | undefined
      let beforeMarkdown: string
      let baseline: FileBaseline | null = null

      if (currentTab && !currentTab.isSaved) {
        targetKind = 'dirty-current-window'
        tabId = currentTab.tabId
        beforeMarkdown = currentTab.markdown
      } else if (otherTab && !otherTab.isSaved) {
        targetKind = 'dirty-other-window'
        tabId = otherTab.tabId
        ownerWindowId = otherTab.windowId
        beforeMarkdown = otherTab.markdown
      } else {
        if (currentTab) {
          targetKind = 'clean-current-window'
          tabId = currentTab.tabId
        } else if (otherTab) {
          targetKind = 'clean-other-window'
          tabId = otherTab.tabId
          ownerWindowId = otherTab.windowId
        }

        try {
          const [rawBuffer, loaded, fileStat] = await Promise.all([
            readFile(filePath),
            loadMarkdownFile(filePath, 'lf', true, 0, false),
            stat(filePath)
          ])
          beforeMarkdown = loaded.markdown
          if (
            loaded.isEncrypted ||
            isEncryptedDocumentContent(rawBuffer.toString('utf8')) ||
            isEncryptedDocumentContent(beforeMarkdown)
          ) {
            skippedScanFiles += 1
            warnings.push(`Skipped encrypted document: ${relativePath}`)
            continue
          }
          baseline = {
            identityKey: identity?.key ?? null,
            realpath: identity?.realpath ?? filePath,
            mtimeMs: fileStat.mtimeMs,
            sha256: sha256Hex(rawBuffer),
            encoding: loaded.encoding.encoding,
            isBom: Boolean(loaded.encoding.isBom),
            lineEnding: loaded.lineEnding
          }
        } catch (error) {
          skippedScanFiles += 1
          warnings.push(`Unable to load ${relativePath}: ${String(error)}`)
          continue
        }
      }

      if (isEncryptedDocumentContent(beforeMarkdown)) {
        skippedScanFiles += 1
        warnings.push(`Skipped encrypted document: ${relativePath}`)
        continue
      }

      const matches = collectMatches(beforeMarkdown, compiled)
      if (matches.length === 0) continue

      totalMatches += matches.length
      files.push({
        filePath,
        relativePath,
        targetKind,
        ...(tabId !== undefined ? { tabId } : {}),
        ...(ownerWindowId !== undefined ? { ownerWindowId } : {}),
        beforeMarkdown,
        baseline,
        matches
      })
      summaries.push({
        filePath,
        relativePath,
        targetKind,
        ...(tabId !== undefined ? { tabId } : {}),
        ...(ownerWindowId !== undefined ? { ownerWindowId } : {}),
        matches
      })
    }

    this._storePlan({
      planId,
      scopeKey: scopeId ?? 0,
      rootReal,
      files
    })

    return {
      planId,
      rootPath: rootReal,
      patternValid: true,
      totalFilesScanned,
      skippedScanFiles,
      files: summaries,
      totalMatches,
      warnings
    }
  }

  async apply(
    request: BatchReplaceApplyRequest,
    scopeId?: number
  ): Promise<BatchReplaceApplyResult> {
    const planId = request.planId
    const scopeKey = scopeId ?? 0
    const plan = this._plans.get(planId)
    if (!plan || plan.scopeKey !== scopeKey) {
      throw new Error(`Unknown or expired batch replace plan: ${planId}`)
    }
    const createProtectionSnapshots = request.createProtectionSnapshots !== false
    const snapshotLabel =
      request.snapshotLabel?.trim() || formatBatchReplaceLabel(this._now())

    this._activePlans.add(planId)
    let cancelledByShutdown = false
    const shutdownHandle = this._shutdownCoordinator?.beginCriticalTask(
      `batch-replace:${planId}`,
      () => {
        cancelledByShutdown = true
      }
    )
    if (shutdownHandle?.isShutdownRequested) {
      cancelledByShutdown = true
    }

    const selectionMap = this._buildSelectionMap(request.selections)
    const [currentTabIndex, otherTabIndex] = await Promise.all([
      this._indexOpenTabs(request.currentOpenTabs ?? []),
      this._indexOpenTabs((await this._getOtherWindowOpenTabs?.(scopeId)) ?? [])
    ])

    const openTabUpdates: BatchReplaceOpenTabUpdate[] = []
    const outcomes: BatchReplaceFileOutcome[] = []
    let updatedDiskCount = 0
    let updatedTabCount = 0
    let skippedCount = 0
    let failedCount = 0
    let cancelledCount = 0
    let totalAppliedMatches = 0

    const isCancelled = (): boolean =>
      cancelledByShutdown || this._cancelledPlans.has(planId)

    try {
      for (const filePlan of plan.files) {
        if (isCancelled()) {
          cancelledCount += 1
          outcomes.push({
            filePath: filePlan.filePath,
            relativePath: filePlan.relativePath,
            status: 'cancelled',
            appliedMatches: 0,
            reason: cancelledByShutdown ? 'cancelled-by-shutdown' : 'cancelled-by-user'
          })
          continue
        }

        const selectedMatches = this._resolveSelectedMatches(filePlan, selectionMap)
        if (selectedMatches.length === 0) {
          skippedCount += 1
          outcomes.push({
            filePath: filePlan.filePath,
            relativePath: filePlan.relativePath,
            status: 'skipped',
            appliedMatches: 0,
            reason: 'unselected'
          })
          continue
        }

        const nextMarkdown = applyMatchesToText(filePlan.beforeMarkdown, selectedMatches)
        const canonical = canonicalDocumentPath(filePlan.filePath)
        const identityKey = filePlan.baseline?.identityKey ?? (await this._inspectFile(filePlan.filePath))?.key ?? null
        const liveCurrentTab = this._findMatchingTab(currentTabIndex, canonical, identityKey)
        const liveOtherTab = this._findMatchingTab(otherTabIndex, canonical, identityKey)

        // Check cross-window dirty ownership first when preview or live state sees dirty tab in another window.
        if (
          filePlan.targetKind === 'dirty-other-window' ||
          (liveOtherTab && !liveOtherTab.isSaved && !(liveCurrentTab && !liveCurrentTab.isSaved))
        ) {
          skippedCount += 1
          outcomes.push({
            filePath: filePlan.filePath,
            relativePath: filePlan.relativePath,
            status: 'skipped',
            appliedMatches: 0,
            reason: 'dirty-in-other-window',
            ownerWindowId: liveOtherTab?.windowId ?? filePlan.ownerWindowId
          })
          continue
        }

        // Option A: dirty tab in current window is updated in memory only, never written to disk.
        if (
          filePlan.targetKind === 'dirty-current-window' ||
          (liveCurrentTab && !liveCurrentTab.isSaved)
        ) {
          if (liveCurrentTab && liveCurrentTab.markdown !== filePlan.beforeMarkdown) {
            skippedCount += 1
            outcomes.push({
              filePath: filePlan.filePath,
              relativePath: filePlan.relativePath,
              status: 'skipped',
              appliedMatches: 0,
              reason: 'concurrent-modification'
            })
            continue
          }

          const tabId = liveCurrentTab?.tabId ?? filePlan.tabId ?? ''
          openTabUpdates.push({
            tabId,
            pathname: filePlan.filePath,
            mode: 'dirty-draft',
            expectedMarkdown: filePlan.beforeMarkdown,
            nextMarkdown,
            appliedMatchCount: selectedMatches.length
          })
          updatedTabCount += 1
          totalAppliedMatches += selectedMatches.length
          outcomes.push({
            filePath: filePlan.filePath,
            relativePath: filePlan.relativePath,
            status: 'pending-tab-update',
            appliedMatches: selectedMatches.length
          })
          continue
        }

        const diskOutcome = await this._applyDiskFile(
          plan.rootReal,
          filePlan,
          nextMarkdown,
          selectedMatches.length,
          createProtectionSnapshots,
          snapshotLabel,
          isCancelled
        )
        outcomes.push(diskOutcome)

        if (diskOutcome.status === 'updated-disk') {
          updatedDiskCount += 1
          totalAppliedMatches += diskOutcome.appliedMatches
          // Keep clean open tabs in the initiating window synchronized in memory to avoid false dirty prompts.
          if (
            filePlan.targetKind === 'clean-current-window' ||
            (liveCurrentTab && liveCurrentTab.isSaved)
          ) {
            const tabId = liveCurrentTab?.tabId ?? filePlan.tabId ?? ''
            if (tabId) {
              openTabUpdates.push({
                tabId,
                pathname: filePlan.filePath,
                mode: 'sync-saved',
                expectedMarkdown: filePlan.beforeMarkdown,
                nextMarkdown,
                appliedMatchCount: selectedMatches.length
              })
            }
          }
        } else if (diskOutcome.status === 'skipped') {
          skippedCount += 1
        } else if (diskOutcome.status === 'failed') {
          failedCount += 1
        } else if (diskOutcome.status === 'cancelled') {
          cancelledCount += 1
        }
      }
    } finally {
      shutdownHandle?.finish()
      this._activePlans.delete(planId)
      this._cancelledPlans.delete(planId)
      this._plans.delete(planId)
    }

    return {
      planId,
      cancelledByShutdown,
      snapshotLabel,
      openTabUpdates,
      outcomes,
      updatedDiskCount,
      updatedTabCount,
      skippedCount,
      failedCount,
      cancelledCount,
      totalAppliedMatches
    }
  }

  private async _applyDiskFile(
    rootReal: string,
    filePlan: InternalFilePlan,
    nextMarkdown: string,
    appliedMatchCount: number,
    createProtectionSnapshots: boolean,
    snapshotLabel: string,
    isCancelled: () => boolean
  ): Promise<BatchReplaceFileOutcome> {
    const baseline = filePlan.baseline
    if (!baseline) {
      return {
        filePath: filePlan.filePath,
        relativePath: filePlan.relativePath,
        status: 'skipped',
        appliedMatches: 0,
        reason: 'missing-baseline'
      }
    }

    return this._runInWriteQueue(filePlan.filePath, async(): Promise<BatchReplaceFileOutcome> => {
      if (isCancelled()) {
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: 'cancelled',
          appliedMatches: 0,
          reason: 'cancelled-by-shutdown'
        }
      }

      // 0. Guard against symlink replacement between preview and write (CE-02 / P1-327-03).
      let preLstat
      try {
        preLstat = await lstat(filePlan.filePath)
      } catch (error) {
        const code = getErrorCode(error)
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: code === 'ENOENT' ? 'skipped' : 'failed',
          appliedMatches: 0,
          reason: code === 'ENOENT' ? 'file-missing' : 'read-failed',
          code
        }
      }
      if (preLstat.isSymbolicLink()) {
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: 'skipped',
          appliedMatches: 0,
          reason: 'symlink-replaced'
        }
      }

      // 1. Check write permission explicitly without ever calling chmod (CE-02).
      try {
        await access(filePlan.filePath, constants.W_OK)
      } catch (error) {
        const code = getErrorCode(error)
        if (code === 'ENOENT') {
          return {
            filePath: filePlan.filePath,
            relativePath: filePlan.relativePath,
            status: 'skipped',
            appliedMatches: 0,
            reason: 'file-missing',
            code
          }
        }
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: 'failed',
          appliedMatches: 0,
          reason: 'read-only-or-locked',
          code
        }
      }

      // 2. TOCTOU verification inside write-queue lock (realpath + directory boundary + identity + sha256 + mtime).
      let currentIdentity: PhysicalFileIdentity | null
      let currentBuffer: Buffer
      let currentStatMtimeMs: number
      let currentReal: string
      try {
        const [inspected, resolvedReal, raw, st] = await Promise.all([
          this._inspectFile(filePlan.filePath),
          realpath(filePlan.filePath),
          readFile(filePlan.filePath),
          stat(filePlan.filePath)
        ])
        currentIdentity = inspected
        currentReal = resolvedReal
        currentBuffer = raw
        currentStatMtimeMs = st.mtimeMs
      } catch (error) {
        const code = getErrorCode(error)
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: code === 'ENOENT' ? 'skipped' : 'failed',
          appliedMatches: 0,
          reason: code === 'ENOENT' ? 'file-missing' : 'read-failed',
          code
        }
      }

      const currentHash = sha256Hex(currentBuffer)
      const currentKey = currentIdentity?.key ?? null
      if (
        !isWithinDirectory(rootReal, currentReal) ||
        currentReal !== baseline.realpath ||
        (currentIdentity?.realpath !== undefined && currentIdentity.realpath !== baseline.realpath) ||
        currentHash !== baseline.sha256 ||
        currentStatMtimeMs !== baseline.mtimeMs ||
        (baseline.identityKey !== null && currentKey !== baseline.identityKey)
      ) {
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: 'skipped',
          appliedMatches: 0,
          reason: 'concurrent-modification'
        }
      }

      if (
        documentEncryptionSessions.isEncryptedPath(filePlan.filePath) ||
        documentEncryptionSessions.isEncryptedPath(currentReal) ||
        isEncryptedDocumentContent(currentBuffer.toString('utf8'))
      ) {
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: 'skipped',
          appliedMatches: 0,
          reason: 'encrypted-document'
        }
      }

      // 3. Create durable Local History snapshot before writing disk (must abort write if snapshot fails).
      let snapshotId: string | undefined
      if (createProtectionSnapshots) {
        try {
          const entry = await this._localHistory.createSnapshot({
            filePath: filePlan.filePath,
            content: filePlan.beforeMarkdown,
            reason: 'before-batch-replace',
            label: snapshotLabel,
            encoding: baseline.encoding,
            isBom: baseline.isBom,
            lineEnding: baseline.lineEnding,
            durableFsync: true
          })
          snapshotId = entry.id
        } catch (error) {
          return {
            filePath: filePlan.filePath,
            relativePath: filePlan.relativePath,
            status: 'failed',
            appliedMatches: 0,
            reason: 'snapshot-failed',
            code: getErrorCode(error)
          }
        }
      }

      // 4. Atomic disk write preserving BOM, encoding and target EOL (normalizing multi-line replacements for LF/CRLF).
      try {
        await this._writeMarkdownDirect(filePlan.filePath, nextMarkdown, {
          encoding: {
            encoding: baseline.encoding,
            isBom: baseline.isBom
          },
          lineEnding: baseline.lineEnding,
          adjustLineEndingOnSave: true
        })
      } catch (error) {
        const code = getErrorCode(error)
        return {
          filePath: filePlan.filePath,
          relativePath: filePlan.relativePath,
          status: 'failed',
          appliedMatches: 0,
          reason:
            code && READ_ONLY_OR_LOCKED_CODES.has(code)
              ? 'read-only-or-locked'
              : error instanceof Error
                ? error.message
                : 'write-failed',
          code,
          ...(snapshotId !== undefined ? { snapshotId } : {})
        }
      }

      return {
        filePath: filePlan.filePath,
        relativePath: filePlan.relativePath,
        status: 'updated-disk',
        appliedMatches: appliedMatchCount,
        ...(snapshotId !== undefined ? { snapshotId } : {})
      }
    })
  }

  private async _indexOpenTabs(tabs: BatchReplaceOpenTabInput[]): Promise<IndexedOpenTab[]> {
    return Promise.all(
      tabs
        .filter((tab) => Boolean(tab.pathname))
        .map(async(tab) => {
          const canonicalPath = canonicalDocumentPath(tab.pathname)
          let identityKey = tab.identityKey ?? null
          if (!identityKey) {
            identityKey = (await this._inspectFile(tab.pathname))?.key ?? null
          }
          return { tab, canonicalPath, identityKey }
        })
    )
  }

  private _findMatchingTab(
    indexed: IndexedOpenTab[],
    canonicalPath: string,
    identityKey: string | null
  ): BatchReplaceOpenTabInput | undefined {
    if (identityKey) {
      const byIdentity = indexed.find(
        (entry) => entry.identityKey !== null && entry.identityKey === identityKey
      )
      if (byIdentity) return byIdentity.tab
    }
    return indexed.find((entry) => entry.canonicalPath === canonicalPath)?.tab
  }

  private _buildSelectionMap(
    selections?: BatchReplaceApplyRequest['selections']
  ): Map<string, Set<string> | null> | null {
    if (!selections) return null
    const map = new Map<string, Set<string> | null>()
    for (const entry of selections) {
      const key = canonicalDocumentPath(entry.filePath)
      map.set(key, entry.selectedMatchIds ? new Set(entry.selectedMatchIds) : null)
    }
    return map
  }

  private _resolveSelectedMatches(
    filePlan: InternalFilePlan,
    selectionMap: Map<string, Set<string> | null> | null
  ): BatchReplaceMatch[] {
    if (!selectionMap) return filePlan.matches
    const key = canonicalDocumentPath(filePlan.filePath)
    if (!selectionMap.has(key)) return []
    const selectedIds = selectionMap.get(key)
    if (!selectedIds) return filePlan.matches
    return filePlan.matches.filter((match) => selectedIds.has(match.id))
  }
}
