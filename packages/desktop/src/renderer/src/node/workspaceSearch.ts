import { filter, score } from 'fuzzaldrin'

export interface CancellableSearchPromise<T> extends Promise<T> {
  cancel: () => void
}

export interface FuzzySearchOptions {
  rootPath?: string
  limit?: number
  chunkSize?: number
  getSearchText?: (pathname: string, rootPath?: string) => string
}

interface RankedPath {
  pathname: string
  searchText: string
  score: number
  order: number
}

const DEFAULT_LIMIT = 100
// Keep one search slice small enough to yield between renderer interactions,
// while avoiding hundreds of timer turns for a 50K workspace scan.
export const DEFAULT_FUZZY_SEARCH_CHUNK_SIZE = 2048

const BASENAME_BOOST_WEIGHT = 0.5

/** Split a search query into deduplicated non-empty whitespace-delimited tokens. */
export const tokenizeSearchQuery = (query: string): string[] => {
  const trimmed = query.trim()
  if (!trimmed) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of trimmed.split(/\s+/)) {
    if (!part || seen.has(part)) continue
    seen.add(part)
    out.push(part)
  }
  return out
}

const extractBasename = (searchText: string): string => {
  const slashIdx = Math.max(searchText.lastIndexOf('/'), searchText.lastIndexOf('\\'))
  return slashIdx >= 0 ? searchText.slice(slashIdx + 1) : searchText
}

/**
 * Score a candidate against pre-tokenized query terms using unordered AND intersection.
 * - Single token: delegates directly to fuzzaldrin `score`.
 * - Multi token: every token must match; sums token scores with a basename hit boost.
 * Zero per-candidate regex compilation and zero disk I/O.
 */
export const scoreMultiTokenMatch = (
  searchText: string,
  tokens: readonly string[],
  basename?: string
): number | null => {
  if (tokens.length === 0) return 0
  if (tokens.length === 1) {
    const single = score(searchText, tokens[0])
    return single > 0 ? single : null
  }
  const base = basename ?? extractBasename(searchText)
  let total = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const fullScore = score(searchText, token)
    if (fullScore <= 0) return null
    const baseScore = base ? score(base, token) : 0
    total += fullScore + (baseScore > 0 ? baseScore * BASENAME_BOOST_WEIGHT : 0)
  }
  return total
}

export interface RankMultiTokenOptions<T> {
  limit?: number
  getBasename?: (item: T, searchText: string) => string
}

/**
 * Shared unordered multi-token ranking contract used by Quick Open and inline
 * link autocomplete (file / image / heading).
 */
export const rankMultiTokenCandidates = <T>(
  items: readonly T[],
  query: string,
  getSearchText: (item: T) => string,
  options: RankMultiTokenOptions<T> = {}
): T[] => {
  const limit = Math.max(0, options.limit ?? items.length)
  if (limit === 0 || items.length === 0) return []
  const tokens = tokenizeSearchQuery(query)
  if (tokens.length === 0) return items.slice(0, limit)

  const ranked: Array<{ item: T; textLen: number; score: number; order: number }> = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const text = getSearchText(item)
    const base = options.getBasename ? options.getBasename(item, text) : undefined
    const matchedScore = scoreMultiTokenMatch(text, tokens, base)
    if (matchedScore === null) continue
    ranked.push({ item, textLen: text.length, score: matchedScore, order: i })
  }

  ranked.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score
    if (left.textLen !== right.textLen) return left.textLen - right.textLen
    return left.order - right.order
  })
  return ranked.slice(0, limit).map((entry) => entry.item)
}

export class SearchAbortError extends Error {
  constructor() {
    super('Search was cancelled')
    this.name = 'AbortError'
  }
}

const getPathKey = (pathname: string): string => {
  const normalized = pathname.replace(/\\/g, '/')
  // Windows paths are case-insensitive. Keep POSIX paths case-sensitive so
  // two valid Unix files whose names differ only by case remain distinct.
  return /^[a-z]:\//i.test(normalized) ? normalized.toLowerCase() : normalized
}

export class SearchPathIndex {
  private readonly entries = new Map<string, string>()

  replace(pathnames: readonly string[]): void {
    this.entries.clear()
    this.add(pathnames)
  }

  add(pathnames: readonly string[]): void {
    for (const pathname of pathnames) {
      if (!pathname) continue
      const key = getPathKey(pathname)
      if (!this.entries.has(key)) this.entries.set(key, pathname)
    }
  }

  remove(pathnames: readonly string[]): void {
    for (const pathname of pathnames) {
      this.entries.delete(getPathKey(pathname))
    }
  }

  values(): string[] {
    return Array.from(this.entries.values())
  }

  clear(): void {
    this.entries.clear()
  }
}

const defaultSearchText = (pathname: string, rootPath?: string): string => {
  if (!rootPath) return pathname
  const root = rootPath.replace(/[\\/]+$/, '')
  const normalizedPath = pathname.replace(/\\/g, '/')
  const normalizedRoot = root.replace(/\\/g, '/')
  if (normalizedPath === normalizedRoot) return ''
  const prefix = normalizedRoot + '/'
  if (normalizedPath.startsWith(prefix)) {
    return normalizedPath.slice(prefix.length)
  }
  if (/^[a-z]:\//i.test(normalizedRoot) && getPathKey(normalizedPath).startsWith(getPathKey(prefix))) {
    return normalizedPath.slice(prefix.length)
  }
  return pathname
}

/**
 * Fuzzy-filter an already indexed path list without reading file contents.
 * Each chunk is scheduled on a timer so renderer input, editor scrolling, and
 * chart painting can run between chunks. The returned promise is cancellable
 * and rejects with AbortError when a newer query supersedes it.
 */
export const fuzzySearchPaths = (
  pathnames: readonly string[],
  query: string,
  options: FuzzySearchOptions = {}
): CancellableSearchPromise<string[]> => {
  const rootPath = options.rootPath
  const limit = Math.max(0, options.limit ?? DEFAULT_LIMIT)
  const chunkSize = Math.max(1, options.chunkSize ?? DEFAULT_FUZZY_SEARCH_CHUNK_SIZE)
  const getSearchText = options.getSearchText ?? defaultSearchText
  const trimmedQuery = query.trim()

  let cancelled = false
  let rejectPending: ((reason?: unknown) => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const promise = new Promise<string[]>((resolve, reject) => {
    rejectPending = reject
    if (!trimmedQuery || limit === 0 || pathnames.length === 0) {
      resolve(trimmedQuery ? [] : pathnames.slice(0, limit))
      return
    }

    const tokens = tokenizeSearchQuery(trimmedQuery)
    const singleToken = tokens.length === 1 ? tokens[0] : null
    const ranked: RankedPath[] = []
    let offset = 0

    const processChunk = (): void => {
      timer = null
      if (cancelled) return

      const chunk = pathnames.slice(offset, offset + chunkSize).map((pathname, index) => ({
        pathname,
        searchText: getSearchText(pathname, rootPath),
        order: offset + index
      }))
      offset += chunk.length

      if (singleToken !== null) {
        // Single-token fast path preserves fuzzaldrin filter + score behavior.
        const matching = filter(chunk, singleToken, { key: 'searchText' })
        for (const candidate of matching) {
          ranked.push({
            ...candidate,
            score: score(candidate.searchText, singleToken)
          })
        }
      } else {
        for (let i = 0; i < chunk.length; i++) {
          const candidate = chunk[i]
          const matchedScore = scoreMultiTokenMatch(candidate.searchText, tokens)
          if (matchedScore !== null) {
            ranked.push({
              ...candidate,
              score: matchedScore
            })
          }
        }
      }

      if (offset < pathnames.length) {
        timer = setTimeout(processChunk, 0)
        return
      }

      ranked.sort((left, right) => {
        if (right.score !== left.score) return right.score - left.score
        if (left.searchText.length !== right.searchText.length) {
          return left.searchText.length - right.searchText.length
        }
        return left.order - right.order
      })
      resolve(ranked.slice(0, limit).map((entry) => entry.pathname))
    }

    timer = setTimeout(processChunk, 0)
  }) as CancellableSearchPromise<string[]>

  promise.cancel = (): void => {
    if (cancelled) return
    cancelled = true
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (rejectPending) {
      const reject = rejectPending
      rejectPending = null
      reject(new SearchAbortError())
    }
  }

  return promise
}
