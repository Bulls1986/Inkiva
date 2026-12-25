import fs from 'node:fs/promises'
import path from 'node:path'

export interface IgnoreRule {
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
    const flags = process.platform === 'win32' ? 'i' : ''
    const regex = anchored
      ? new RegExp(`^${globSrc}(?:/.*)?$`, flags)
      : new RegExp(`(?:^|/)${globSrc}(?:/.*)?$`, flags)
    const dirAncestorRegex = anchored
      ? new RegExp(`^${globSrc}/`, flags)
      : new RegExp(`(?:^|/)${globSrc}/`, flags)

    rules.push({ anchored, dirOnly, regex, dirAncestorRegex })
  }
  return rules
}

export const isIgnoredByInkivaIgnore = (
  relativePosix: string,
  isDirectory: boolean,
  rules: readonly IgnoreRule[]
): boolean => {
  const normalized = relativePosix.replace(/\\/g, '/')
  for (const rule of rules) {
    if (rule.dirOnly && !isDirectory) {
      if (rule.dirAncestorRegex.test(normalized)) return true
      continue
    }
    if (rule.regex.test(normalized)) {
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
