import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

export const INKIVA_IGNORE_FILENAME = '.inkivaignore'
export const HARD_IGNORED_DIRS = new Set(['.git', 'node_modules'])

const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdown', '.mkd'])

export type ScopeDecisionReason =
  | 'allowed'
  | 'hard-ignored'
  | 'denied-by-ignore'
  | 'denied-by-deny'
  | 'outside-allowlist'
  | 'symlink-denied'
  | 'symlink-outside-allowlist'
  | 'symlink-escapes-root'

export interface ScopeDecision {
  allowed: boolean
  reason: ScopeDecisionReason
  matchedRule?: string
}

export interface WorkspaceScopeOptions {
  allow?: string | string[]
  deny?: string | string[]
  ignoreFilePath?: string
}

export interface DeniedScopeSample {
  path: string
  reason: ScopeDecisionReason
  matchedRule?: string
}

export interface ScopeInspectionResult {
  rootDir: string
  rootReal: string
  ignoreFile: string | null
  hardIgnoredDirs: string[]
  allowRules: string[]
  denyRules: string[]
  ignoreRules: string[]
  allowedCount: number
  deniedCount: number
  deniedSamples: DeniedScopeSample[]
}

interface CompiledMatcher {
  raw: string
  matches: (relPath: string, isDir: boolean) => boolean
}

export interface WorkspaceScope {
  rootDir: string
  rootReal: string
  ignoreFile: string | null
  allowRules: string[]
  denyRules: string[]
  ignoreRules: string[]
  evaluate: (logicalRel: string, realRel: string, isDir?: boolean) => ScopeDecision
  isDirDenied: (logicalRel: string, realRel: string) => boolean
}

const normalizeRelPath = (relPath: string): string =>
  relPath
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')

const escapeRegexChar = (ch: string): string =>
  ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const globSegmentToRegex = (pattern: string): string => {
  let out = ''
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        const prev = i > 0 ? pattern[i - 1] : ''
        const next = pattern[i + 2] ?? ''
        if ((i === 0 || prev === '/') && next === '/') {
          out += '(?:.*/)?'
          i += 3
          continue
        }
        if (prev === '/' && i + 2 === pattern.length) {
          out += '.*'
          i += 2
          continue
        }
        out += '.*'
        i += 2
        continue
      }
      out += '[^/]*'
      i += 1
      continue
    }
    if (ch === '?') {
      out += '[^/]'
      i += 1
      continue
    }
    if (ch === '[') {
      const closeIdx = pattern.indexOf(']', i + 1)
      if (closeIdx !== -1) {
        const body = pattern.slice(i + 1, closeIdx)
        if (body.length > 0 && !body.includes('/')) {
          const normalizedBody = body.startsWith('!') ? `^${body.slice(1)}` : body
          out += `[${normalizedBody}]`
          i = closeIdx + 1
          continue
        }
      }
    }
    out += escapeRegexChar(ch)
    i += 1
  }
  return out
}

const compileScopeMatcher = (rawPattern: string): CompiledMatcher => {
  let pat = rawPattern.trim().replace(/\\/g, '/')
  if (!pat) {
    throw new Error('Empty scope pattern is not allowed')
  }
  if (pat.startsWith('!')) {
    throw new Error(`Negation patterns ("!") are not supported in scope rules: ${rawPattern}`)
  }

  if (pat.startsWith('./')) {
    pat = pat.slice(2)
  }

  const dirOnly = pat.endsWith('/')
  if (dirOnly) {
    pat = pat.replace(/\/+$/, '')
  }

  const anchored = pat.startsWith('/')
  if (anchored) {
    pat = pat.replace(/^\/+/, '')
  }

  if (!pat) {
    throw new Error(`Invalid scope pattern: ${rawPattern}`)
  }

  const hasSlash = pat.includes('/')
  const bodyRegex = globSegmentToRegex(pat)

  let regex: RegExp
  if (!anchored && !hasSlash) {
    regex = dirOnly
      ? new RegExp(`(?:^|/)${bodyRegex}(?:/.*)?$`)
      : new RegExp(`(?:^|/)${bodyRegex}(?:/.*)?$`)
  } else {
    regex = new RegExp(`^${bodyRegex}(?:/.*)?$`)
  }

  const dirExactRegex =
    !anchored && !hasSlash
      ? new RegExp(`(?:^|/)${bodyRegex}$`)
      : new RegExp(`^${bodyRegex}$`)

  const fileInsideDirRegex =
    !anchored && !hasSlash
      ? new RegExp(`(?:^|/)${bodyRegex}/`)
      : new RegExp(`^${bodyRegex}/`)

  return {
    raw: rawPattern,
    matches: (relPath: string, isDir: boolean): boolean => {
      const norm = normalizeRelPath(relPath)
      if (!norm) return false
      if (dirOnly) {
        if (isDir) {
          return dirExactRegex.test(norm) || fileInsideDirRegex.test(norm)
        }
        return fileInsideDirRegex.test(norm)
      }
      return regex.test(norm)
    }
  }
}

export const parseScopePatternList = (raw?: string | string[]): string[] => {
  if (!raw) return []
  const items = Array.isArray(raw) ? raw : [raw]
  const patterns: string[] = []
  for (const item of items) {
    for (const part of item.split(',')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      if (trimmed.startsWith('!')) {
        throw new Error(`Negation patterns ("!") are not supported in scope rules: ${trimmed}`)
      }
      patterns.push(trimmed)
    }
  }
  return patterns
}

export const parseIgnoreFileContent = (content: string): string[] => {
  const rules: string[] = []
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.startsWith('!')) {
      throw new Error(`Negation patterns ("!") are not supported in .inkivaignore: ${trimmed}`)
    }
    rules.push(trimmed)
  }
  return rules
}

const hasHardIgnoredSegment = (relPath: string): boolean => {
  const norm = normalizeRelPath(relPath)
  if (!norm) return false
  return norm.split('/').some((seg) => HARD_IGNORED_DIRS.has(seg))
}

export const loadWorkspaceScope = async(
  rootDir: string,
  options: WorkspaceScopeOptions = {}
): Promise<WorkspaceScope> => {
  const resolvedRoot = path.resolve(rootDir)
  const rootReal = await realpath(resolvedRoot)

  const allowRules = parseScopePatternList(options.allow)
  const denyRules = parseScopePatternList(options.deny)

  const ignorePath = options.ignoreFilePath
    ? path.resolve(options.ignoreFilePath)
    : path.join(rootReal, INKIVA_IGNORE_FILENAME)

  let ignoreFile: string | null = null
  let ignoreRules: string[] = []
  try {
    const rawIgnore = await readFile(ignorePath, 'utf8')
    ignoreFile = ignorePath
    ignoreRules = parseIgnoreFileContent(rawIgnore)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }

  const ignoreMatchers = ignoreRules.map(compileScopeMatcher)
  const denyMatchers = denyRules.map(compileScopeMatcher)
  const allowMatchers = allowRules.map(compileScopeMatcher)

  const evaluate = (logicalRel: string, realRel: string, isDir = false): ScopeDecision => {
    const logicalNorm = normalizeRelPath(logicalRel)
    const realNorm = normalizeRelPath(realRel)

    if (hasHardIgnoredSegment(logicalNorm) || hasHardIgnoredSegment(realNorm)) {
      return { allowed: false, reason: 'hard-ignored' }
    }

    for (const matcher of ignoreMatchers) {
      if (matcher.matches(logicalNorm, isDir)) {
        return { allowed: false, reason: 'denied-by-ignore', matchedRule: matcher.raw }
      }
      if (realNorm !== logicalNorm && matcher.matches(realNorm, isDir)) {
        return { allowed: false, reason: 'symlink-denied', matchedRule: matcher.raw }
      }
    }

    for (const matcher of denyMatchers) {
      if (matcher.matches(logicalNorm, isDir)) {
        return { allowed: false, reason: 'denied-by-deny', matchedRule: matcher.raw }
      }
      if (realNorm !== logicalNorm && matcher.matches(realNorm, isDir)) {
        return { allowed: false, reason: 'symlink-denied', matchedRule: matcher.raw }
      }
    }

    if (allowMatchers.length > 0 && !isDir) {
      const logicalAllowed = allowMatchers.some((m) => m.matches(logicalNorm, false))
      if (!logicalAllowed) {
        return { allowed: false, reason: 'outside-allowlist' }
      }
      const realAllowed = allowMatchers.some((m) => m.matches(realNorm, false))
      if (!realAllowed) {
        return { allowed: false, reason: 'symlink-outside-allowlist' }
      }
    }

    return { allowed: true, reason: 'allowed' }
  }

  const isDirDenied = (logicalRel: string, realRel: string): boolean => {
    const decision = evaluate(logicalRel, realRel, true)
    return !decision.allowed
  }

  return {
    rootDir: resolvedRoot,
    rootReal,
    ignoreFile,
    allowRules,
    denyRules,
    ignoreRules,
    evaluate,
    isDirDenied
  }
}

export const formatScopeRejectionError = (
  requestedPath: string,
  decision: ScopeDecision
): Error => {
  switch (decision.reason) {
    case 'hard-ignored':
      return new Error(`Access to restricted directory is forbidden: ${requestedPath}`)
    case 'denied-by-ignore':
      return new Error(
        `Permission denied: path is excluded by .inkivaignore (${decision.matchedRule ?? 'rule'}): ${requestedPath}`
      )
    case 'denied-by-deny':
      return new Error(
        `Permission denied: path is excluded by scope deny rules (${decision.matchedRule ?? 'rule'}): ${requestedPath}`
      )
    case 'symlink-denied':
      return new Error(
        `Permission denied: symlink target is excluded by scope rules (${decision.matchedRule ?? 'rule'}): ${requestedPath}`
      )
    case 'outside-allowlist':
      return new Error(`Permission denied: path is outside allowed scope: ${requestedPath}`)
    case 'symlink-outside-allowlist':
      return new Error(
        `Permission denied: symlink target is outside allowed scope: ${requestedPath}`
      )
    case 'symlink-escapes-root':
      return new Error(`Symlink target escapes workspace root: ${requestedPath}`)
    default:
      return new Error(`Permission denied: ${requestedPath}`)
  }
}

const isInsideRoot = (rootReal: string, candidateReal: string): boolean => {
  const rel = path.relative(rootReal, candidateReal)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export const inspectWorkspaceScope = async(
  rootDir: string,
  options: WorkspaceScopeOptions = {},
  maxSamples = 20
): Promise<ScopeInspectionResult> => {
  const scope = await loadWorkspaceScope(rootDir, options)
  const visitedDirs = new Set<string>([scope.rootReal])
  let allowedCount = 0
  let deniedCount = 0
  const deniedSamples: DeniedScopeSample[] = []

  const recordDenied = (relPath: string, reason: ScopeDecisionReason, matchedRule?: string): void => {
    deniedCount += 1
    if (deniedSamples.length < maxSamples) {
      deniedSamples.push({ path: relPath, reason, matchedRule })
    }
  }

  const walk = async(dirReal: string, dirLogicalRel: string): Promise<void> => {
    const entries = await readdir(dirReal, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (HARD_IGNORED_DIRS.has(entry.name)) continue
      const fullPath = path.join(dirReal, entry.name)
      const logicalRel = dirLogicalRel ? `${dirLogicalRel}/${entry.name}` : entry.name

      let linkStat: Awaited<ReturnType<typeof lstat>>
      let targetReal: string
      let targetStat: Awaited<ReturnType<typeof stat>>
      try {
        linkStat = await lstat(fullPath)
        if (linkStat.isSymbolicLink()) {
          targetReal = await realpath(fullPath)
          if (!isInsideRoot(scope.rootReal, targetReal)) {
            if (MARKDOWN_EXTS.has(path.extname(entry.name).toLowerCase())) {
              recordDenied(logicalRel, 'symlink-escapes-root')
            }
            continue
          }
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
        await walk(targetReal, logicalRel)
        continue
      }

      if (!targetStat.isFile()) continue
      if (!MARKDOWN_EXTS.has(path.extname(entry.name).toLowerCase())) continue

      const realRel = path.relative(scope.rootReal, targetReal).split(path.sep).join('/')
      const decision = scope.evaluate(logicalRel, realRel, false)
      if (decision.allowed) {
        allowedCount += 1
      } else {
        recordDenied(logicalRel, decision.reason, decision.matchedRule)
      }
    }
  }

  await walk(scope.rootReal, '')

  return {
    rootDir: scope.rootDir,
    rootReal: scope.rootReal,
    ignoreFile: scope.ignoreFile,
    hardIgnoredDirs: [...HARD_IGNORED_DIRS],
    allowRules: scope.allowRules,
    denyRules: scope.denyRules,
    ignoreRules: scope.ignoreRules,
    allowedCount,
    deniedCount,
    deniedSamples
  }
}
