import { ContiguousBufferSearch, PieceBTree } from '@inkiva/inkivaya'
import { validateSearchRegex } from '@/components/common/inputGuards'
import type { SearchMatch, SearchResult } from './types'

export type SearchScope = 'currentDocument' | 'currentFolder'

export const MAX_DISPLAY_MATCHES = 500
export const MAX_RECENT_SEARCHES = 5
export const RECENT_SEARCHES_STORAGE_KEY = 'inkiva.sidebarSearch.recent'
export const LAST_SEARCH_SCOPE_STORAGE_KEY = 'inkiva.sidebarSearch.scope'

export interface CurrentDocSearchMatch {
  readonly line: number
  readonly lineIndex: number
  readonly chStart: number
  readonly chEnd: number
  readonly blockIndex: number
  readonly utf16Start: number
  readonly utf16End: number
  readonly lineText: string
  readonly matchText: string
}

export interface CurrentDocSearchResult {
  readonly total: number
  readonly truncated: boolean
  readonly matches: CurrentDocSearchMatch[]
  readonly regexError?: 'too-long' | 'nested-quantifier' | 'invalid' | 'empty-match'
}

export interface PathRenameEvent {
  src: string
  dest: string
  pathKind: 'file' | 'directory'
}

const bufferSearchEngine = new ContiguousBufferSearch()

/**
 * When no folder is open, default to current-document search so users always
 * have a working path without being blocked by an empty folder prompt.
 */
export function resolveDefaultSearchScope(
  hasOpenedFolder: boolean,
  preferredScope: SearchScope
): SearchScope {
  if (!hasOpenedFolder) return 'currentDocument'
  return preferredScope === 'currentDocument' ? 'currentDocument' : 'currentFolder'
}

export function loadLastSearchScope(): SearchScope {
  try {
    const raw = window.localStorage?.getItem(LAST_SEARCH_SCOPE_STORAGE_KEY)
    return raw === 'currentDocument' ? 'currentDocument' : 'currentFolder'
  } catch {
    return 'currentFolder'
  }
}

export function saveLastSearchScope(scope: SearchScope): void {
  try {
    window.localStorage?.setItem(LAST_SEARCH_SCOPE_STORAGE_KEY, scope)
  } catch {
    /* ignore storage errors in restricted environments */
  }
}

export function pushRecentSearch(
  existing: readonly string[],
  rawQuery: string,
  max = MAX_RECENT_SEARCHES
): string[] {
  const query = rawQuery.trim()
  if (!query) return [...existing]
  const cap = Math.max(1, Math.floor(max))
  const deduped = existing.filter((item) => item !== query)
  return [query, ...deduped].slice(0, cap)
}

export function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage?.getItem(RECENT_SEARCHES_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES)
  } catch {
    return []
  }
}

export function saveRecentSearches(items: readonly string[]): void {
  try {
    window.localStorage?.setItem(
      RECENT_SEARCHES_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES))
    )
  } catch {
    /* ignore storage errors */
  }
}

/**
 * Zero-disk-I/O in-document search reusing `@inkiva/inkivaya`'s
 * `ContiguousBufferSearch` over an immutable `PieceBTree` snapshot.
 */
export function searchBufferText(
  text: string,
  query: string,
  options: {
    isCaseSensitive?: boolean
    isWholeWord?: boolean
    isRegexp?: boolean
    maxHits?: number
  } = {}
): CurrentDocSearchResult {
  if (!query) {
    return { total: 0, truncated: false, matches: [] }
  }
  if (options.isRegexp) {
    const validation = validateSearchRegex(query, {
      isCaseSensitive: options.isCaseSensitive,
      isWholeWord: options.isWholeWord
    })
    if (!validation.ok) {
      return { total: 0, truncated: false, matches: [], regexError: validation.error }
    }
  }

  const maxHits =
    typeof options.maxHits === 'number' && Number.isFinite(options.maxHits) && options.maxHits > 0
      ? Math.floor(options.maxHits)
      : MAX_DISPLAY_MATCHES

  if (!text) {
    return { total: 0, truncated: false, matches: [] }
  }

  const tree = PieceBTree.fromText(text)
  const snapshot = tree.captureSnapshot()
  let rawHits
  try {
    // Request maxHits + 1 to detect truncation without a second pass.
    rawHits = bufferSearchEngine.searchImmediate(snapshot, {
      query,
      caseSensitive: Boolean(options.isCaseSensitive),
      wholeWord: Boolean(options.isWholeWord),
      regexp: Boolean(options.isRegexp),
      maxHits: maxHits + 1
    })
  } finally {
    snapshot.release()
  }

  const truncated = rawHits.length > maxHits
  const limitedHits = truncated ? rawHits.slice(0, maxHits) : rawHits

  // Build line start offsets lazily once for fast lineText + column lookup.
  const lineStarts: number[] = [0]
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0x0a) {
      lineStarts.push(i + 1)
    }
  }

  const matches: CurrentDocSearchMatch[] = limitedHits.map((hit) => {
    const lineIndex = Math.max(0, Math.min(hit.blockIndex, lineStarts.length - 1))
    const lineStart = lineStarts[lineIndex] ?? 0
    const nextLineStart = lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1] : text.length
    const rawLineEnd =
      nextLineStart > lineStart && text.charCodeAt(nextLineStart - 1) === 0x0a
        ? nextLineStart - 1
        : nextLineStart
    const lineEnd =
      rawLineEnd > lineStart && text.charCodeAt(rawLineEnd - 1) === 0x0d
        ? rawLineEnd - 1
        : rawLineEnd
    const lineText = text.slice(lineStart, lineEnd)
    const chStart = Math.max(0, hit.utf16Start - lineStart)
    const chEnd = Math.max(chStart, Math.min(hit.utf16End - lineStart, lineText.length))
    return {
      line: lineIndex + 1,
      lineIndex,
      chStart,
      chEnd,
      blockIndex: hit.blockIndex,
      utf16Start: hit.utf16Start,
      utf16End: hit.utf16End,
      lineText,
      matchText: text.slice(hit.utf16Start, hit.utf16End)
    }
  })

  return {
    total: matches.length,
    truncated,
    matches
  }
}

export function truncateSearchResultsToMatchCap(
  results: readonly SearchResult[],
  maxMatches = MAX_DISPLAY_MATCHES
): { results: SearchResult[]; totalMatches: number; truncated: boolean } {
  const cap = Math.max(0, Math.floor(maxMatches))
  let count = 0
  let truncated = false
  const out: SearchResult[] = []

  for (const item of results) {
    if (count >= cap) {
      truncated = true
      break
    }
    const remaining = cap - count
    if (item.matches.length > remaining) {
      out.push({
        filePath: item.filePath,
        matches: item.matches.slice(0, remaining)
      })
      count += remaining
      truncated = true
      break
    }
    out.push({
      filePath: item.filePath,
      matches: [...item.matches]
    })
    count += item.matches.length
  }

  return { results: out, totalMatches: count, truncated }
}

const normalizePosix = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')

export function remapSearchResultsForPathChange(
  results: readonly SearchResult[],
  payload: PathRenameEvent,
  rootPath: string
): { results: SearchResult[]; changed: boolean } {
  const normSrc = normalizePosix(payload.src)
  const normDest = normalizePosix(payload.dest)
  const normRoot = normalizePosix(rootPath)
  let changed = false
  const next: SearchResult[] = []

  for (const item of results) {
    const normFile = normalizePosix(item.filePath)
    let targetPath: string | null = item.filePath

    if (normFile === normSrc) {
      targetPath = payload.dest
      changed = true
    } else if (payload.pathKind === 'directory' && normFile.startsWith(`${normSrc}/`)) {
      const rel = item.filePath.replace(/\\/g, '/').slice(normSrc.length)
      const sep = payload.dest.includes('\\') && !payload.dest.includes('/') ? '\\' : '/'
      const remapped = `${normDest}${rel}`
      targetPath = sep === '\\' ? remapped.replace(/\//g, '\\') : remapped
      changed = true
    }

    if (targetPath && normRoot) {
      const normTarget = normalizePosix(targetPath)
      if (normTarget !== normRoot && !normTarget.startsWith(`${normRoot}/`)) {
        // File moved outside the searched root folder; drop from results.
        changed = true
        continue
      }
    }

    if (targetPath) {
      next.push(targetPath === item.filePath ? item : { ...item, filePath: targetPath })
    }
  }

  return { results: next, changed }
}

export function formatRelativeSearchPath(filePath: string, rootPath: string): string {
  const normFile = filePath.replace(/\\/g, '/')
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!normRoot) return normFile
  const rel = normFile.startsWith(`${normRoot}/`) ? normFile.slice(normRoot.length + 1) : normFile
  const lastSlash = rel.lastIndexOf('/')
  return lastSlash > 0 ? rel.slice(0, lastSlash) : ''
}

export function middleTruncatePath(rawPath: string, maxLen = 36): string {
  if (rawPath.length <= maxLen) return rawPath
  const keepHead = Math.max(8, Math.floor((maxLen - 1) * 0.45))
  const keepTail = Math.max(8, maxLen - 1 - keepHead)
  return `${rawPath.slice(0, keepHead)}…${rawPath.slice(-keepTail)}`
}

export function toSearchMatchesFromCurrentDoc(
  matches: readonly CurrentDocSearchMatch[]
): SearchMatch[] {
  return matches.map((m) => ({
    lineText: m.lineText,
    range: [
      [m.lineIndex, m.chStart],
      [m.lineIndex, m.chEnd]
    ]
  }))
}
