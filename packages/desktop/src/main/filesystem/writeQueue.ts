import { canonicalizeFsPath } from './pathCaseSensitivity'

export interface DocumentWriteRequest {
  pathname: string
  revision?: number
  /**
   * Optional session/tab scope for `revision`. Two writes with the same
   * pathname only compare/coalesce revisions when their scopes match, so a
   * reopened tab or Save As overwrite from another tab never skips writing.
   */
  revisionScope?: string
  /**
   * Optional monotonic file commit version observed when this write started.
   * Used for cross-window stale write rejection on registry-bound scopes.
   */
  baseFileVersion?: number
  write: () => Promise<void>
}

export interface DocumentWriteResult {
  written: boolean
  skipped: boolean
  revision?: number
  superseded?: boolean
  retired?: boolean
  conflict?: boolean
}

export class WriteFileConflictError extends Error {
  readonly pathname: string
  readonly revisionScope: string

  constructor(pathname: string, revisionScope: string) {
    super(`Document write blocked by a newer commit from another window: ${revisionScope} (${pathname})`)
    this.name = 'WriteFileConflictError'
    this.pathname = pathname
    this.revisionScope = revisionScope
  }
}

export class WriteFileExternalConflictError extends Error {
  readonly pathname: string
  readonly revisionScope: string

  constructor(pathname: string, revisionScope: string) {
    super(`Document write blocked by an external modification on disk: ${revisionScope} (${pathname})`)
    this.name = 'WriteFileExternalConflictError'
    this.pathname = pathname
    this.revisionScope = revisionScope
  }
}

export class WriteScopeRetiredError extends Error {
  readonly pathname: string
  readonly revisionScope: string

  constructor(pathname: string, revisionScope: string) {
    super(`Document write skipped because scope is retired: ${revisionScope} (${pathname})`)
    this.name = 'WriteScopeRetiredError'
    this.pathname = pathname
    this.revisionScope = revisionScope
  }
}

export class WritePathOpSupersededError extends Error {
  readonly pathname: string
  readonly tabId: string

  constructor(pathname: string, tabId: string) {
    super(`Document write skipped because path operation was superseded: ${tabId} (${pathname})`)
    this.name = 'WritePathOpSupersededError'
    this.pathname = pathname
    this.tabId = tabId
  }
}

const REGISTRY_SCOPE_RE = /^win:(-?\d+):g:(\d+):(?:inst:([^:]+):)?tab:([\s\S]+)$/
const TRAILING_NUMBER_RE = /^(.*?)(\d+)$/
const MAX_RETIRED_RAW_STRINGS_PER_WINDOW = 256
const MAX_RETIRED_INTERVALS_PER_PREFIX = 128
const BITMAP_CHUNK_BITS = 4096
const BITMAP_CHUNK_WORDS = BITMAP_CHUNK_BITS / 32
const MAX_BITMAP_CHUNKS_PER_PREFIX = 64

export interface WindowWriteGeneration {
  windowGeneration: number
  windowInstanceId: string
}

export interface WriteScopeIdentity {
  windowGeneration?: number
  tabInstanceId?: string
  requestId?: string
  opSeq?: number
  basePathOpSeq?: number
}

interface CommittedPathOpState {
  opSeq: number
  pathname?: string
}

export interface WriteScopeRegistryStats {
  activeWindowCount: number
  retiredIntervalCount: number
  retiredBitmapChunkCount: number
  retiredRawStringCount: number
  overflowedWindowCount: number
  lastCommittedPathOpCount: number
}

interface NumericIntervalTracker {
  byPrefix: Map<string, Array<[number, number]>>
  bitmaps: Map<string, Map<number, Uint32Array>>
  raw: Set<string>
  overflowed: boolean
}

const createTracker = (): NumericIntervalTracker => ({
  byPrefix: new Map(),
  bitmaps: new Map(),
  raw: new Set(),
  overflowed: false
})

const setBitmapBit = (chunk: Uint32Array, offset: number): void => {
  chunk[offset >>> 5] |= 1 << (offset & 31)
}

const hasBitmapBit = (chunk: Uint32Array, offset: number): boolean =>
  (chunk[offset >>> 5] & (1 << (offset & 31))) !== 0

const promoteDensestIntervalChunk = (
  tracker: NumericIntervalTracker,
  prefix: string,
  ranges: Array<[number, number]>
): boolean => {
  const counts = new Map<number, number>()
  let bestChunkId = -1
  let bestCount = 0
  for (const [start, end] of ranges) {
    const startChunk = Math.floor(start / BITMAP_CHUNK_BITS)
    const endChunk = Math.floor(end / BITMAP_CHUNK_BITS)
    if (startChunk !== endChunk) continue
    const next = (counts.get(startChunk) ?? 0) + 1
    counts.set(startChunk, next)
    if (next > bestCount) {
      bestCount = next
      bestChunkId = startChunk
    }
  }
  if (bestChunkId < 0 || bestCount < 2) {
    return false
  }

  let prefixBitmaps = tracker.bitmaps.get(prefix)
  if (!prefixBitmaps) {
    if (tracker.bitmaps.size >= MAX_RETIRED_RAW_STRINGS_PER_WINDOW) {
      return false
    }
    prefixBitmaps = new Map()
    tracker.bitmaps.set(prefix, prefixBitmaps)
  }

  let chunk = prefixBitmaps.get(bestChunkId)
  if (!chunk) {
    if (prefixBitmaps.size >= MAX_BITMAP_CHUNKS_PER_PREFIX) {
      return false
    }
    chunk = new Uint32Array(BITMAP_CHUNK_WORDS)
    prefixBitmaps.set(bestChunkId, chunk)
  }

  const chunkBase = bestChunkId * BITMAP_CHUNK_BITS
  const remaining: Array<[number, number]> = []
  for (const range of ranges) {
    const [start, end] = range
    const startChunk = Math.floor(start / BITMAP_CHUNK_BITS)
    const endChunk = Math.floor(end / BITMAP_CHUNK_BITS)
    if (startChunk === bestChunkId && endChunk === bestChunkId) {
      for (let v = start; v <= end; v += 1) {
        setBitmapBit(chunk, v - chunkBase)
      }
    } else {
      remaining.push(range)
    }
  }
  ranges.length = 0
  for (const range of remaining) {
    ranges.push(range)
  }
  return true
}

const insertInterval = (ranges: Array<[number, number]>, value: number): void => {
  let left = 0
  let right = ranges.length
  while (left < right) {
    const mid = (left + right) >> 1
    if (ranges[mid][1] + 1 < value) {
      left = mid + 1
    } else {
      right = mid
    }
  }
  if (left < ranges.length && ranges[left][0] - 1 <= value) {
    ranges[left][0] = Math.min(ranges[left][0], value)
    ranges[left][1] = Math.max(ranges[left][1], value)
    while (left + 1 < ranges.length && ranges[left + 1][0] - 1 <= ranges[left][1]) {
      ranges[left][1] = Math.max(ranges[left][1], ranges[left + 1][1])
      ranges.splice(left + 1, 1)
    }
  } else {
    ranges.splice(left, 0, [value, value])
  }
}

const containsInterval = (ranges: Array<[number, number]>, value: number): boolean => {
  let left = 0
  let right = ranges.length - 1
  while (left <= right) {
    const mid = (left + right) >> 1
    const [start, end] = ranges[mid]
    if (value < start) right = mid - 1
    else if (value > end) left = mid + 1
    else return true
  }
  return false
}

const recordRetiredToken = (tracker: NumericIntervalTracker, token: string): void => {
  const match = TRAILING_NUMBER_RE.exec(token)
  if (match) {
    const prefix = match[1]
    const num = Number(match[2])
    if (Number.isSafeInteger(num) && num >= 0 && String(num) === match[2]) {
      const chunkId = Math.floor(num / BITMAP_CHUNK_BITS)
      const existingChunk = tracker.bitmaps.get(prefix)?.get(chunkId)
      if (existingChunk) {
        setBitmapBit(existingChunk, num - chunkId * BITMAP_CHUNK_BITS)
        return
      }
      let ranges = tracker.byPrefix.get(prefix)
      if (!ranges) {
        if (tracker.byPrefix.size >= MAX_RETIRED_RAW_STRINGS_PER_WINDOW) {
          tracker.overflowed = true
          return
        }
        ranges = []
        tracker.byPrefix.set(prefix, ranges)
      }
      insertInterval(ranges, num)
      if (ranges.length > MAX_RETIRED_INTERVALS_PER_PREFIX) {
        // Collapse dense 4096-ID buckets into 512B bitmaps first. If intervals
        // are purely sparse across distinct buckets, keep them exact in sorted
        // order instead of setting `overflowed` and bricking live/new tabs.
        // All per-window retired state is reclaimed on window close/reload.
        promoteDensestIntervalChunk(tracker, prefix, ranges)
      }
      return
    }
  }
  if (tracker.raw.size >= MAX_RETIRED_RAW_STRINGS_PER_WINDOW) {
    tracker.overflowed = true
    return
  }
  tracker.raw.add(token)
}

const isTokenRetired = (tracker: NumericIntervalTracker | undefined, token: string): boolean => {
  if (!tracker) return false
  if (tracker.overflowed) return true
  const match = TRAILING_NUMBER_RE.exec(token)
  if (match) {
    const num = Number(match[2])
    if (Number.isSafeInteger(num) && num >= 0 && String(num) === match[2]) {
      const chunkId = Math.floor(num / BITMAP_CHUNK_BITS)
      const chunk = tracker.bitmaps.get(match[1])?.get(chunkId)
      if (chunk && hasBitmapBit(chunk, num - chunkId * BITMAP_CHUNK_BITS)) return true
      const ranges = tracker.byPrefix.get(match[1])
      if (ranges && containsInterval(ranges, num)) return true
      return false
    }
  }
  return tracker.raw.has(token)
}

const isValidGeneration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/**
 * Authoritative main-process lifecycle registry binding write scopes to
 * `(windowId, windowGeneration, tabInstanceId, tabId)`.
 *
 * - `issueWindowGeneration` mints a strictly monotonic generation at window
 *   creation / reload and drops prior generation state in O(1).
 * - `resolveBoundScope` NEVER allocates a generation on arrival, so stale or
 *   unbound IPCs from a pre-reload renderer cannot claim the new generation.
 * - Closed tab IDs / instance IDs with numeric suffixes coalesce into compact
 *   sorted intervals so closing 10,000+ tabs stays O(1) without resurrection.
 */
export class DocumentWriteScopeRegistry {
  private _nextGeneration = 1
  private readonly _activeWindows = new Map<number, number>()
  private readonly _windowInstances = new Map<number, string>()
  private readonly _retiredByWindow = new Map<number, NumericIntervalTracker>()
  private readonly _lastCommittedPathOpSeqByWindow = new Map<number, Map<string, CommittedPathOpState>>()

  private _getOrCreateGeneration(windowId: number): number {
    let gen = this._activeWindows.get(windowId)
    if (gen === undefined) {
      gen = this._nextGeneration++
      this._activeWindows.set(windowId, gen)
      this._windowInstances.set(windowId, `w${windowId}-g${gen}`)
    }
    return gen
  }

  issueWindowGeneration(windowId: number): WindowWriteGeneration {
    const gen = this._nextGeneration++
    const windowInstanceId = `w${windowId}-g${gen}`
    this._activeWindows.set(windowId, gen)
    this._windowInstances.set(windowId, windowInstanceId)
    this._retiredByWindow.delete(windowId)
    this._lastCommittedPathOpSeqByWindow.delete(windowId)
    return { windowGeneration: gen, windowInstanceId }
  }

  getActiveWindowGeneration(windowId: number): WindowWriteGeneration | null {
    const gen = this._activeWindows.get(windowId)
    if (gen === undefined) return null
    return {
      windowGeneration: gen,
      windowInstanceId: this._windowInstances.get(windowId) ?? `w${windowId}-g${gen}`
    }
  }

  isGenerationActive(windowId: number, windowGeneration: number | undefined): boolean {
    if (!isValidGeneration(windowGeneration)) return false
    return this._activeWindows.get(windowId) === windowGeneration
  }

  getScope(windowId: number, tabId: string): string {
    const gen = this._getOrCreateGeneration(windowId)
    return `win:${windowId}:g:${gen}:tab:${tabId}`
  }

  /**
   * Resolve a sender-bound write scope WITHOUT allocating a generation.
   * Returns null when the sender omitted a valid generation or tabInstanceId.
   */
  resolveBoundScope(
    windowId: number,
    tabId: string,
    meta?: WriteScopeIdentity
  ): string | null {
    if (!meta || !isValidGeneration(meta.windowGeneration)) return null
    if (typeof meta.tabInstanceId !== 'string' || !meta.tabInstanceId) return null
    if (meta.tabInstanceId.includes(':')) return null
    return `win:${windowId}:g:${meta.windowGeneration}:inst:${meta.tabInstanceId}:tab:${tabId}`
  }

  retireTab(windowId: number, tabId: string, meta?: WriteScopeIdentity): string | null {
    let gen: number
    let tokenToRetire: string
    let returnedScope: string

    if (meta !== undefined) {
      if (!isValidGeneration(meta.windowGeneration)) return null
      if (this._activeWindows.get(windowId) !== meta.windowGeneration) return null
      gen = meta.windowGeneration
      if (typeof meta.tabInstanceId === 'string' && meta.tabInstanceId && !meta.tabInstanceId.includes(':')) {
        tokenToRetire = meta.tabInstanceId
        returnedScope = `win:${windowId}:g:${gen}:inst:${meta.tabInstanceId}:tab:${tabId}`
      } else {
        tokenToRetire = tabId
        returnedScope = `win:${windowId}:g:${gen}:tab:${tabId}`
      }
    } else {
      gen = this._getOrCreateGeneration(windowId)
      tokenToRetire = tabId
      returnedScope = `win:${windowId}:g:${gen}:tab:${tabId}`
    }

    let tracker = this._retiredByWindow.get(windowId)
    if (!tracker) {
      tracker = createTracker()
      this._retiredByWindow.set(windowId, tracker)
    }
    recordRetiredToken(tracker, tokenToRetire)
    const windowOps = this._lastCommittedPathOpSeqByWindow.get(windowId)
    if (windowOps) {
      windowOps.delete(tokenToRetire)
      if (windowOps.size === 0) {
        this._lastCommittedPathOpSeqByWindow.delete(windowId)
      }
    }
    return returnedScope
  }

  retireWindow(windowId: number): string | null {
    const gen = this._activeWindows.get(windowId)
    if (gen === undefined) return null
    this._activeWindows.delete(windowId)
    this._windowInstances.delete(windowId)
    this._retiredByWindow.delete(windowId)
    this._lastCommittedPathOpSeqByWindow.delete(windowId)
    return `win:${windowId}:g:${gen}:`
  }

  private _getPathOpKey(tabId: string, meta?: WriteScopeIdentity): string {
    return typeof meta?.tabInstanceId === 'string' && meta.tabInstanceId && !meta.tabInstanceId.includes(':')
      ? meta.tabInstanceId
      : tabId
  }

  getCommittedPath(windowId: number, tabId: string, meta?: WriteScopeIdentity): string | undefined {
    if (meta?.windowGeneration !== undefined && !this.isGenerationActive(windowId, meta.windowGeneration)) {
      return undefined
    }
    return this._lastCommittedPathOpSeqByWindow.get(windowId)?.get(this._getPathOpKey(tabId, meta))?.pathname
  }

  isPathOpStale(windowId: number, tabId: string, meta?: WriteScopeIdentity): boolean {
    if (meta?.windowGeneration !== undefined) {
      if (!this.isGenerationActive(windowId, meta.windowGeneration)) {
        return true
      }
    }
    const current =
      this._lastCommittedPathOpSeqByWindow.get(windowId)?.get(this._getPathOpKey(tabId, meta))?.opSeq ?? 0
    if (typeof meta?.opSeq === 'number' && Number.isSafeInteger(meta.opSeq) && meta.opSeq > 0) {
      return meta.opSeq <= current
    }
    if (current === 0) {
      return false
    }
    if (
      typeof meta?.basePathOpSeq === 'number' &&
      Number.isSafeInteger(meta.basePathOpSeq) &&
      meta.basePathOpSeq >= current
    ) {
      return false
    }
    return true
  }

  tryCommitPathOp(
    windowId: number,
    tabId: string,
    meta?: WriteScopeIdentity,
    nextPathname?: string
  ): boolean {
    if (meta?.windowGeneration !== undefined) {
      if (!this.isGenerationActive(windowId, meta.windowGeneration)) {
        return false
      }
    }
    if (this.isPathOpStale(windowId, tabId, meta)) {
      return false
    }
    if (typeof meta?.opSeq === 'number' && Number.isSafeInteger(meta.opSeq) && meta.opSeq > 0) {
      let windowOps = this._lastCommittedPathOpSeqByWindow.get(windowId)
      if (!windowOps) {
        windowOps = new Map()
        this._lastCommittedPathOpSeqByWindow.set(windowId, windowOps)
      }
      const key = this._getPathOpKey(tabId, meta)
      const prev = windowOps.get(key)
      windowOps.set(key, {
        opSeq: meta.opSeq,
        ...(nextPathname ? { pathname: nextPathname } : prev?.pathname ? { pathname: prev.pathname } : {})
      })
    }
    return true
  }

  isScopeRetired(scope: string): boolean {
    const match = REGISTRY_SCOPE_RE.exec(scope)
    if (!match) return false
    const windowId = Number(match[1])
    const gen = Number(match[2])
    const instId = match[3]
    const tabId = match[4]
    if (this._activeWindows.get(windowId) !== gen) return true
    const tracker = this._retiredByWindow.get(windowId)
    if (!tracker) return false
    if (instId !== undefined) {
      return isTokenRetired(tracker, instId)
    }
    return isTokenRetired(tracker, tabId)
  }

  getStats(): WriteScopeRegistryStats {
    let retiredIntervalCount = 0
    let retiredBitmapChunkCount = 0
    let retiredRawStringCount = 0
    let overflowedWindowCount = 0
    for (const tracker of this._retiredByWindow.values()) {
      for (const ranges of tracker.byPrefix.values()) {
        retiredIntervalCount += ranges.length
      }
      for (const chunks of tracker.bitmaps.values()) {
        retiredBitmapChunkCount += chunks.size
      }
      retiredRawStringCount += tracker.raw.size
      if (tracker.overflowed) overflowedWindowCount += 1
    }
    let lastCommittedPathOpCount = 0
    for (const windowOps of this._lastCommittedPathOpSeqByWindow.values()) {
      lastCommittedPathOpCount += windowOps.size
    }
    return {
      activeWindowCount: this._activeWindows.size,
      retiredIntervalCount,
      retiredBitmapChunkCount,
      retiredRawStringCount,
      overflowedWindowCount,
      lastCommittedPathOpCount
    }
  }

  dispose(): void {
    this._activeWindows.clear()
    this._windowInstances.clear()
    this._retiredByWindow.clear()
    this._lastCommittedPathOpSeqByWindow.clear()
  }
}

interface WriteWaiter {
  resolve: (result: DocumentWriteResult) => void
  reject: (error: unknown) => void
}

interface WriteTask {
  revision?: number
  revisionScope?: string
  baseFileVersion?: number
  write: () => Promise<void>
  waiters: WriteWaiter[]
}

interface FileCommitVersionState {
  version: number
  lastScope: string | undefined
}

interface WriteEntry {
  running: WriteTask | null
  pending: WriteTask[]
}

const getPathKey = (pathname: string): string =>
  canonicalizeFsPath(pathname)

const skippedResult = (
  revision?: number,
  superseded = false,
  retired = false,
  conflict = false
): DocumentWriteResult => ({
  written: false,
  skipped: true,
  revision,
  ...(superseded ? { superseded: true } : {}),
  ...(retired ? { retired: true } : {}),
  ...(conflict ? { conflict: true } : {})
})

export interface DocumentWriteQueueOptions {
  maxTrackedPaths?: number
  maxScopesPerPath?: number
  maxRetiredScopesPerPath?: number
  isScopeRetired?: (pathname: string, revisionScope: string) => boolean
}

const DEFAULT_MAX_TRACKED_PATHS = 1024
const DEFAULT_MAX_SCOPES_PER_PATH = 64
const DEFAULT_MAX_RETIRED_SCOPES_PER_PATH = 64

const setLru = <K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void => {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxSize) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

const addLru = <T>(set: Set<T>, value: T, maxSize: number): void => {
  if (set.has(value)) set.delete(value)
  set.add(value)
  while (set.size > maxSize) {
    const oldest = set.values().next().value
    if (oldest === undefined) break
    set.delete(oldest)
  }
}

/**
 * Serializes writes per document while allowing different documents to write
 * concurrently. A revision identifies the dirty snapshot that a write came
 * from within a given `revisionScope`; an already-written, superseded, or
 * retired scope write is skipped before executing.
 */
export class DocumentWriteQueue {
  private readonly _entries = new Map<string, WriteEntry>()
  private readonly _lastWrittenRevisions = new Map<string, Map<string | undefined, number>>()
  private readonly _fileCommitVersions = new Map<string, FileCommitVersionState>()
  private readonly _pinnedCommitVersions = new Map<string, FileCommitVersionState>()
  private readonly _observersByPath = new Map<string, Set<string>>()
  private _nextCommitVersion = 0
  private _evictedCommitHighWater = 0
  // 128 KiB (1,048,576 bits) Bloom filter with 7 hashes keeps false-positive
  // rate < 0.1% even after 65,536 unpinned path evictions (vs ~90% at 8 KiB).
  private readonly _evictedPathBloom = new Uint32Array(32768)
  private readonly _observedVersionsByScope = new Map<string, Map<string, number>>()
  private readonly _observedDiskDigestByScope = new Map<string, Map<string, string>>()
  private readonly _conflictedPathsByScope = new Map<string, Set<string>>()
  private readonly _liveFloorsByScope = new Map<string, Map<string, number>>()
  private _evictedFloorCount = 0
  private _nextExternalSweepAt: number
  private readonly _retiredScopes = new Map<string, Set<string>>()
  private readonly _maxTrackedPaths: number
  private readonly _maxScopesPerPath: number
  private readonly _maxRetiredScopesPerPath: number
  private readonly _externalIsScopeRetired?: (pathname: string, revisionScope: string) => boolean

  constructor(options: DocumentWriteQueueOptions = {}) {
    this._maxTrackedPaths = options.maxTrackedPaths ?? DEFAULT_MAX_TRACKED_PATHS
    this._maxScopesPerPath = options.maxScopesPerPath ?? DEFAULT_MAX_SCOPES_PER_PATH
    this._maxRetiredScopesPerPath =
      options.maxRetiredScopesPerPath ?? DEFAULT_MAX_RETIRED_SCOPES_PER_PATH
    this._nextExternalSweepAt = this._maxTrackedPaths
    this._externalIsScopeRetired = options.isScopeRetired
  }

  isScopeRetired(pathname: string, revisionScope: string): boolean {
    if (!revisionScope) return false
    const key = getPathKey(pathname)
    return this._isScopeRetiredByKey(key, revisionScope)
  }

  private _bloomIndices(key: string): number[] {
    let h1 = 2166136261 >>> 0
    let h2 = 0x9e3779b9 >>> 0
    for (let i = 0; i < key.length; i += 1) {
      const c = key.charCodeAt(i)
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0
      h2 = Math.imul(h2 ^ (c + i), 2246822507) >>> 0
    }
    h2 = (h2 | 1) >>> 0
    const mask = (this._evictedPathBloom.length * 32) - 1
    const indices: number[] = []
    for (let k = 0; k < 7; k += 1) {
      indices.push((h1 + Math.imul(k, h2)) & mask)
    }
    return indices
  }

  private _getCommitVersionState(key: string): FileCommitVersionState | undefined {
    return this._pinnedCommitVersions.get(key) ?? this._fileCommitVersions.get(key)
  }

  private _pinPathForScope(
    key: string,
    revisionScope: string,
    initialState?: FileCommitVersionState
  ): void {
    let observers = this._observersByPath.get(key)
    if (!observers) {
      observers = new Set()
      this._observersByPath.set(key, observers)
    }
    observers.add(revisionScope)
    if (!this._pinnedCommitVersions.has(key)) {
      const lruState = this._fileCommitVersions.get(key)
      if (lruState) {
        this._fileCommitVersions.delete(key)
        this._pinnedCommitVersions.set(key, lruState)
      } else if (initialState) {
        this._pinnedCommitVersions.set(key, initialState)
      }
    }
  }

  private _unpinPathForScope(key: string, revisionScope: string): void {
    const observers = this._observersByPath.get(key)
    if (!observers) return
    observers.delete(revisionScope)
    if (observers.size > 0) return
    this._observersByPath.delete(key)
    const pinned = this._pinnedCommitVersions.get(key)
    if (!pinned) return
    this._pinnedCommitVersions.delete(key)
    if (pinned.version > 0) {
      this._setFileCommitVersionLru(key, pinned)
    }
  }

  private _unpinScopeAllPaths(revisionScope: string): void {
    const observed = this._observedVersionsByScope.get(revisionScope)
    if (observed) {
      for (const key of observed.keys()) {
        this._unpinPathForScope(key, revisionScope)
      }
    }
  }

  private _addEvictedCommitPath(key: string): void {
    for (const idx of this._bloomIndices(key)) {
      this._evictedPathBloom[idx >>> 5] |= 1 << (idx & 31)
    }
  }

  private _hasEvictedCommitPath(key: string): boolean {
    if (this._evictedCommitHighWater === 0) return false
    for (const idx of this._bloomIndices(key)) {
      if ((this._evictedPathBloom[idx >>> 5] & (1 << (idx & 31))) === 0) {
        return false
      }
    }
    return true
  }

  getFileCommitVersion(pathname: string): number {
    const key = getPathKey(pathname)
    const state = this._getCommitVersionState(key)
    if (state) return state.version
    if (this._hasEvictedCommitPath(key)) return this._evictedCommitHighWater
    return 0
  }

  getFileLastWriterScope(pathname: string): string | undefined {
    return this._getCommitVersionState(getPathKey(pathname))?.lastScope
  }

  /**
   * Look up active non-retired observed registry scopes for `(windowId, tabId)`
   * that are bound to `pathname`, so unbound IPC callers (e.g. encryption ops
   * that omit `writeMeta`) still enforce cross-window conflict detection.
   */
  findObservedScopeForWindowTab(
    pathname: string,
    windowPrefix: string,
    tabId: string
  ): { scope: string; baseFileVersion: number | undefined; conflict: boolean } | null {
    const key = getPathKey(pathname)
    const tabSuffix = `:tab:${tabId}`
    let matched: { scope: string; baseFileVersion: number | undefined; conflict: boolean } | null = null
    for (const [scope, byPath] of this._observedVersionsByScope.entries()) {
      if (!scope.startsWith(windowPrefix) || !scope.endsWith(tabSuffix)) continue
      if (this._isScopeRetiredByKey(key, scope)) continue
      const observed = byPath.get(key)
      const conflicted = this._conflictedPathsByScope.get(scope)?.has(key) ?? false
      if (observed === undefined && !conflicted) continue
      const isConflict = conflicted || this._isFileVersionConflictByKey(key, scope, observed)
      if (isConflict) {
        return { scope, baseFileVersion: observed, conflict: true }
      }
      if (!matched || (observed ?? Infinity) < (matched.baseFileVersion ?? Infinity)) {
        matched = { scope, baseFileVersion: observed, conflict: false }
      }
    }
    return matched
  }

  observeFileVersion(
    pathname: string,
    revisionScope: string,
    options?: { version?: number; reset?: boolean }
  ): number {
    const key = getPathKey(pathname)
    const state = this._getCommitVersionState(key)
    const evicted = !state && this._hasEvictedCommitPath(key)
    const currentVersion = state?.version ?? (evicted ? this._evictedCommitHighWater : 0)
    const version =
      options?.version !== undefined &&
      Number.isSafeInteger(options.version) &&
      options.version >= 0
        ? options.version
        : currentVersion
    if (revisionScope && REGISTRY_SCOPE_RE.test(revisionScope)) {
      // Pin the path's exact version while any live scope observes it so
      // unrelated commits and LRU evictions never cause false conflicts or ABA.
      this._pinPathForScope(
        key,
        revisionScope,
        state ?? { version: evicted ? this._evictedCommitHighWater : 0, lastScope: undefined }
      )
      let byPath = this._observedVersionsByScope.get(revisionScope)
      if (!byPath) {
        byPath = new Map()
        this._observedVersionsByScope.set(revisionScope, byPath)
      }
      const isStale = state
        ? (state.lastScope !== revisionScope && version < state.version)
        : (evicted && version < this._evictedCommitHighWater)
      if (options?.reset) {
        if (isStale) {
          this._markConflictForScope(revisionScope, key)
          if (!byPath.has(key)) {
            byPath.set(key, version)
          }
        } else {
          this._deleteConflictForScope(revisionScope, key)
          byPath.set(key, version)
        }
      } else {
        const existing = byPath.get(key)
        if (existing === undefined) {
          byPath.set(key, version)
          if (isStale) {
            this._markConflictForScope(revisionScope, key)
          }
        } else if (version > existing && !isStale) {
          byPath.set(key, version)
        }
        // Ignore stale non-reset observations when a newer baseline is already
        // established (e.g. delayed IPC arriving after an accepted reload).
      }
    }
    return version
  }

  recordFileCommit(pathname: string, revisionScope: string | undefined): number {
    const key = getPathKey(pathname)
    return this._bumpFileCommitVersion(key, revisionScope)
  }

  observeDiskDigest(
    pathname: string,
    revisionScope: string,
    diskDigest: string,
    options?: { reset?: boolean }
  ): void {
    if (!revisionScope || !REGISTRY_SCOPE_RE.test(revisionScope)) return
    if (typeof diskDigest !== 'string' || !/^[0-9a-f]{64}$/i.test(diskDigest)) return
    const key = getPathKey(pathname)
    let byPath = this._observedDiskDigestByScope.get(revisionScope)
    if (!byPath) {
      byPath = new Map()
      this._observedDiskDigestByScope.set(revisionScope, byPath)
    }
    if (options?.reset || !byPath.has(key)) {
      byPath.set(key, diskDigest.toLowerCase())
    }
  }

  setWrittenDiskDigest(
    pathname: string,
    revisionScope: string | undefined,
    diskDigest: string
  ): void {
    if (!revisionScope || !REGISTRY_SCOPE_RE.test(revisionScope)) return
    if (typeof diskDigest !== 'string' || !/^[0-9a-f]{64}$/i.test(diskDigest)) return
    const key = getPathKey(pathname)
    let byPath = this._observedDiskDigestByScope.get(revisionScope)
    if (!byPath) {
      byPath = new Map()
      this._observedDiskDigestByScope.set(revisionScope, byPath)
    }
    byPath.set(key, diskDigest.toLowerCase())
  }

  getObservedDiskDigest(pathname: string, revisionScope: string | undefined): string | undefined {
    if (!revisionScope || !REGISTRY_SCOPE_RE.test(revisionScope)) return undefined
    const key = getPathKey(pathname)
    return this._observedDiskDigestByScope.get(revisionScope)?.get(key)
  }

  clearObservedDiskDigest(pathname: string, revisionScope: string | undefined): void {
    if (!revisionScope || !REGISTRY_SCOPE_RE.test(revisionScope)) return
    const key = getPathKey(pathname)
    const byPath = this._observedDiskDigestByScope.get(revisionScope)
    if (!byPath) return
    byPath.delete(key)
    if (byPath.size === 0) {
      this._observedDiskDigestByScope.delete(revisionScope)
    }
  }

  isFileVersionConflict(
    pathname: string,
    revisionScope: string | undefined,
    baseFileVersion: number | undefined
  ): boolean {
    if (!revisionScope || !REGISTRY_SCOPE_RE.test(revisionScope)) return false
    const key = getPathKey(pathname)
    return this._isFileVersionConflictByKey(key, revisionScope, baseFileVersion)
  }

  private _deleteConflictForScope(revisionScope: string, key: string): void {
    const conflicts = this._conflictedPathsByScope.get(revisionScope)
    if (!conflicts) return
    conflicts.delete(key)
    if (conflicts.size === 0) {
      this._conflictedPathsByScope.delete(revisionScope)
    }
  }

  private _markConflictForScope(revisionScope: string, key: string): void {
    let conflicts = this._conflictedPathsByScope.get(revisionScope)
    if (!conflicts) {
      conflicts = new Set()
      this._conflictedPathsByScope.set(revisionScope, conflicts)
    }
    conflicts.add(key)
  }

  private _isFileVersionConflictByKey(
    key: string,
    revisionScope: string | undefined,
    baseFileVersion: number | undefined
  ): boolean {
    if (!revisionScope || !REGISTRY_SCOPE_RE.test(revisionScope)) return false
    if (this._conflictedPathsByScope.get(revisionScope)?.has(key)) {
      return true
    }
    const observed = this._observedVersionsByScope.get(revisionScope)?.get(key)
    const effectiveBase =
      baseFileVersion !== undefined && observed !== undefined
        ? Math.min(baseFileVersion, observed)
        : (baseFileVersion ?? observed)
    const state = this._getCommitVersionState(key)
    if (state) {
      if (state.version <= 0) return false
      if (state.lastScope === revisionScope) return false
      if (effectiveBase === undefined) return true
      return state.version > effectiveBase
    }
    if (this._hasEvictedCommitPath(key)) {
      if (effectiveBase === undefined) return true
      return this._evictedCommitHighWater > effectiveBase
    }
    return false
  }

  private _setFileCommitVersionLru(key: string, state: FileCommitVersionState): void {
    if (this._fileCommitVersions.has(key)) this._fileCommitVersions.delete(key)
    this._fileCommitVersions.set(key, state)
    while (this._fileCommitVersions.size > this._maxTrackedPaths) {
      const oldest = this._fileCommitVersions.entries().next().value
      if (!oldest) break
      const [evictedKey, evictedState] = oldest
      this._fileCommitVersions.delete(evictedKey)
      if (evictedState.version > this._evictedCommitHighWater) {
        this._evictedCommitHighWater = evictedState.version
      }
      this._addEvictedCommitPath(evictedKey)
      // Preserve conflict status for any live scope that observed an older version
      // of the evicted path so LRU eviction can never allow a stale overwrite.
      for (const [scope, observedByPath] of this._observedVersionsByScope.entries()) {
        if (scope === evictedState.lastScope) continue
        if (this._isScopeRetiredByKey(evictedKey, scope)) continue
        const observedVersion = observedByPath.get(evictedKey)
        if (observedVersion !== undefined && observedVersion < evictedState.version) {
          this._markConflictForScope(scope, evictedKey)
        }
      }
    }
  }

  private _bumpFileCommitVersion(key: string, revisionScope: string | undefined): number {
    // Strictly monotonic global version guarantees LRU eviction can never cause ABA reuse.
    const nextVersion = ++this._nextCommitVersion
    const nextState: FileCommitVersionState = { version: nextVersion, lastScope: revisionScope }
    if (revisionScope && REGISTRY_SCOPE_RE.test(revisionScope)) {
      this._fileCommitVersions.delete(key)
      this._pinnedCommitVersions.set(key, nextState)
      this._pinPathForScope(key, revisionScope, nextState)
      let byPath = this._observedVersionsByScope.get(revisionScope)
      if (!byPath) {
        byPath = new Map()
        this._observedVersionsByScope.set(revisionScope, byPath)
      }
      byPath.set(key, nextVersion)
    } else if (this._pinnedCommitVersions.has(key)) {
      this._pinnedCommitVersions.set(key, nextState)
    } else {
      this._setFileCommitVersionLru(key, nextState)
    }
    return nextVersion
  }

  enqueue(request: DocumentWriteRequest): Promise<DocumentWriteResult> {
    const key = getPathKey(request.pathname)
    const { revision, revisionScope } = request
    if (
      revisionScope !== undefined &&
      this._isScopeRetiredByKey(key, revisionScope)
    ) {
      this._deleteEvictedFloor(key, revisionScope)
      return Promise.resolve(skippedResult(revision, true, true))
    }

    const isRegistryScope = revisionScope !== undefined && REGISTRY_SCOPE_RE.test(revisionScope)
    let effectiveBaseFileVersion = request.baseFileVersion
    if (isRegistryScope && revisionScope !== undefined) {
      let byPath = this._observedVersionsByScope.get(revisionScope)
      const observed = byPath?.get(key)
      if (effectiveBaseFileVersion === undefined) {
        effectiveBaseFileVersion = observed
      }
      if (this._isFileVersionConflictByKey(key, revisionScope, effectiveBaseFileVersion)) {
        return Promise.resolve(skippedResult(revision, true, false, true))
      }
      if (effectiveBaseFileVersion !== undefined) {
        if (!byPath) {
          byPath = new Map()
          this._observedVersionsByScope.set(revisionScope, byPath)
        }
        if (!byPath.has(key)) {
          byPath.set(key, effectiveBaseFileVersion)
        }
        this._pinPathForScope(key, revisionScope, { version: effectiveBaseFileVersion, lastScope: undefined })
      }
    }

    const existingEntry = this._entries.get(key)

    if (revision !== undefined) {
      const lastWritten = this._lastWrittenRevisions.get(key)?.get(revisionScope)
      if (lastWritten !== undefined && revision <= lastWritten) {
        return Promise.resolve(
          skippedResult(revision, revision < lastWritten)
        )
      }
      if (revisionScope !== undefined) {
        const evictedFloor = this._getEvictedFloor(key, revisionScope)
        if (evictedFloor !== undefined && revision <= evictedFloor) {
          return Promise.resolve(
            skippedResult(revision, revision < evictedFloor)
          )
        }
      }

      if (existingEntry) {
        const running = existingEntry.running
        if (running && running.revision !== undefined && running.revisionScope === revisionScope) {
          if (revision === running.revision) {
            return this._join(running)
          }
          if (revision < running.revision) {
            return Promise.resolve(skippedResult(revision, true))
          }
        }

        for (let i = existingEntry.pending.length - 1; i >= 0; i -= 1) {
          const pendingTask = existingEntry.pending[i]
          if (pendingTask.revision === undefined || pendingTask.revisionScope !== revisionScope) {
            continue
          }
          if (pendingTask.revision === revision) {
            return this._join(pendingTask)
          }
          if (pendingTask.revision > revision) {
            return Promise.resolve(skippedResult(revision, true))
          }

          // Only coalesce/supersede at the tail so a newer versioned write never
          // jumps ahead of an intervening unversioned task or another scope.
          if (i === existingEntry.pending.length - 1) {
            const task: WriteTask = {
              revision,
              revisionScope,
              baseFileVersion: effectiveBaseFileVersion,
              write: request.write,
              waiters: pendingTask.waiters
            }
            existingEntry.pending[i] = task
            const result = this._join(task)
            if (!existingEntry.running) void this._drain(key, existingEntry)
            return result
          }
          break
        }
      }
    }

    let entry = existingEntry
    if (!entry) {
      entry = {
        running: null,
        pending: []
      }
      this._entries.set(key, entry)
    }

    const task: WriteTask = {
      revision,
      revisionScope,
      baseFileVersion: effectiveBaseFileVersion,
      write: request.write,
      waiters: []
    }
    entry.pending.push(task)
    const result = this._join(task)
    if (!entry.running) void this._drain(key, entry)
    return result
  }

  enqueueTask<T>(pathname: string, task: () => Promise<T>): Promise<T> {
    let taskResult!: T
    return this.enqueue({
      pathname,
      write: async() => {
        taskResult = await task()
      }
    }).then(() => taskResult)
  }

  retireScope(pathname: string, revisionScope: string): void {
    if (!pathname || !revisionScope) return
    const key = getPathKey(pathname)
    this._cancelPending(key, (scope) => scope === revisionScope)
    this._deleteLastWritten(key, (scope) => scope === revisionScope)
    const observedForScope = this._observedVersionsByScope.get(revisionScope)
    if (observedForScope) {
      observedForScope.delete(key)
      if (observedForScope.size === 0) {
        this._observedVersionsByScope.delete(revisionScope)
      }
    }
    const observedDigestsForScope = this._observedDiskDigestByScope.get(revisionScope)
    if (observedDigestsForScope) {
      observedDigestsForScope.delete(key)
      if (observedDigestsForScope.size === 0) {
        this._observedDiskDigestByScope.delete(revisionScope)
      }
    }
    this._unpinPathForScope(key, revisionScope)
    this._deleteConflictForScope(revisionScope, key)
    this._deleteEvictedFloor(key, revisionScope)
    if (!this._externalIsScopeRetired?.(key, revisionScope)) {
      const retired = this._retiredScopes.get(key) ?? new Set<string>()
      addLru(retired, revisionScope, this._maxRetiredScopesPerPath)
      setLru(this._retiredScopes, key, retired, this._maxTrackedPaths)
    }
  }

  retireScopeEverywhere(revisionScope: string): void {
    if (!revisionScope) return
    for (const key of [...this._entries.keys()]) {
      this._cancelPending(key, (scope) => scope === revisionScope)
    }
    for (const key of [...this._lastWrittenRevisions.keys()]) {
      this._deleteLastWritten(key, (scope) => scope === revisionScope)
    }
    this._unpinScopeAllPaths(revisionScope)
    this._observedVersionsByScope.delete(revisionScope)
    this._observedDiskDigestByScope.delete(revisionScope)
    this._conflictedPathsByScope.delete(revisionScope)
    const floors = this._liveFloorsByScope.get(revisionScope)
    if (floors) {
      this._evictedFloorCount -= floors.size
      this._liveFloorsByScope.delete(revisionScope)
    }
  }

  retireWindow(windowScopePrefix: string): void {
    if (!windowScopePrefix) return
    const matchesWindow = (scope: string | undefined): boolean =>
      scope !== undefined && scope.startsWith(windowScopePrefix)

    for (const key of [...this._entries.keys()]) {
      this._cancelPending(key, matchesWindow)
    }
    for (const key of [...this._lastWrittenRevisions.keys()]) {
      this._deleteLastWritten(key, matchesWindow)
    }
    for (const scope of [...this._observedVersionsByScope.keys()]) {
      if (matchesWindow(scope)) {
        this._unpinScopeAllPaths(scope)
        this._observedVersionsByScope.delete(scope)
      }
    }
    for (const scope of [...this._observedDiskDigestByScope.keys()]) {
      if (matchesWindow(scope)) {
        this._observedDiskDigestByScope.delete(scope)
      }
    }
    for (const [key, observers] of [...this._observersByPath.entries()]) {
      for (const scope of [...observers]) {
        if (matchesWindow(scope)) {
          this._unpinPathForScope(key, scope)
        }
      }
    }
    for (const scope of [...this._conflictedPathsByScope.keys()]) {
      if (matchesWindow(scope)) {
        this._conflictedPathsByScope.delete(scope)
      }
    }
    for (const [scope, floors] of [...this._liveFloorsByScope.entries()]) {
      if (matchesWindow(scope)) {
        this._evictedFloorCount -= floors.size
        this._liveFloorsByScope.delete(scope)
      }
    }
    for (const [key, retired] of [...this._retiredScopes.entries()]) {
      for (const scope of [...retired]) {
        if (matchesWindow(scope)) retired.delete(scope)
      }
      if (retired.size === 0) {
        this._retiredScopes.delete(key)
      }
    }
  }

  dispose(): void {
    this._entries.clear()
    this._lastWrittenRevisions.clear()
    this._fileCommitVersions.clear()
    this._pinnedCommitVersions.clear()
    this._observersByPath.clear()
    this._nextCommitVersion = 0
    this._evictedCommitHighWater = 0
    this._evictedPathBloom.fill(0)
    this._observedVersionsByScope.clear()
    this._observedDiskDigestByScope.clear()
    this._conflictedPathsByScope.clear()
    this._liveFloorsByScope.clear()
    this._evictedFloorCount = 0
    this._nextExternalSweepAt = this._maxTrackedPaths
    this._retiredScopes.clear()
  }

  getStats(): { entries: number; trackedPaths: number; evictedFloors: number; retiredScopes: number } {
    return {
      entries: this._entries.size,
      trackedPaths: this._lastWrittenRevisions.size,
      evictedFloors: this._evictedFloorCount,
      retiredScopes: this._retiredScopes.size
    }
  }

  private _isScopeRetiredByKey(key: string, revisionScope: string): boolean {
    if (this._externalIsScopeRetired?.(key, revisionScope)) return true
    return this._retiredScopes.get(key)?.has(revisionScope) ?? false
  }

  private _cancelPending(
    key: string,
    predicate: (scope: string | undefined) => boolean
  ): void {
    const entry = this._entries.get(key)
    if (!entry) return
    const remaining: WriteTask[] = []
    for (const task of entry.pending) {
      if (predicate(task.revisionScope)) {
        const result = skippedResult(task.revision, true, true)
        task.waiters.forEach(({ resolve }) => resolve(result))
      } else {
        remaining.push(task)
      }
    }
    entry.pending = remaining
    if (!entry.running && entry.pending.length === 0) {
      this._entries.delete(key)
    }
  }

  private _deleteLastWritten(
    key: string,
    predicate: (scope: string | undefined) => boolean
  ): void {
    const byScope = this._lastWrittenRevisions.get(key)
    if (!byScope) return
    for (const scope of [...byScope.keys()]) {
      if (predicate(scope)) byScope.delete(scope)
    }
    if (byScope.size === 0) {
      this._lastWrittenRevisions.delete(key)
    }
  }

  private _getEvictedFloor(key: string, scope: string): number | undefined {
    return this._liveFloorsByScope.get(scope)?.get(key)
  }

  private _deleteEvictedFloor(key: string, scope: string): void {
    const floors = this._liveFloorsByScope.get(scope)
    if (!floors?.has(key)) return
    floors.delete(key)
    this._evictedFloorCount -= 1
    if (floors.size === 0) {
      this._liveFloorsByScope.delete(scope)
    }
  }

  private _sweepExternallyRetiredFloors(): void {
    if (!this._externalIsScopeRetired) return
    for (const [scope, floors] of [...this._liveFloorsByScope.entries()]) {
      for (const key of [...floors.keys()]) {
        if (this._externalIsScopeRetired(key, scope)) {
          floors.delete(key)
          this._evictedFloorCount -= 1
        }
      }
      if (floors.size === 0) {
        this._liveFloorsByScope.delete(scope)
      }
    }
    this._nextExternalSweepAt = Math.max(this._maxTrackedPaths, this._evictedFloorCount * 2)
  }

  private _recordEvictedRevision(key: string, scope: string | undefined, revision: number): void {
    // Keep evicted revision floors pinned for the exact lifetime of a live
    // scope so stale/same-rev retries can never resurrect after hot-cache LRU
    // eviction. Reclaim immediately on retireScope / retireScopeEverywhere /
    // retireWindow / dispose (or amortized sweep when externally retired).
    if (scope === undefined || this._isScopeRetiredByKey(key, scope)) return
    let floors = this._liveFloorsByScope.get(scope)
    if (!floors) {
      floors = new Map<string, number>()
      this._liveFloorsByScope.set(scope, floors)
    }

    const prev = floors.get(key)
    if (prev === undefined) {
      floors.set(key, revision)
      this._evictedFloorCount += 1
    } else if (revision > prev) {
      floors.set(key, revision)
    }

    if (this._externalIsScopeRetired && this._evictedFloorCount >= this._nextExternalSweepAt) {
      this._sweepExternallyRetiredFloors()
    }
  }

  private _recordLastWritten(key: string, revisionScope: string | undefined, revision: number): void {
    const byScope = this._lastWrittenRevisions.get(key) ?? new Map<string | undefined, number>()
    const previous = byScope.get(revisionScope)
    const nextRev = previous === undefined || revision > previous ? revision : previous

    if (revisionScope !== undefined) {
      this._deleteEvictedFloor(key, revisionScope)
    }

    if (this._externalIsScopeRetired) {
      for (const scope of [...byScope.keys()]) {
        if (scope !== undefined && this._externalIsScopeRetired(key, scope)) {
          byScope.delete(scope)
          this._deleteEvictedFloor(key, scope)
        }
      }
    }

    if (byScope.has(revisionScope)) byScope.delete(revisionScope)
    byScope.set(revisionScope, nextRev)
    while (byScope.size > this._maxScopesPerPath) {
      const oldest = byScope.entries().next().value
      if (!oldest) break
      byScope.delete(oldest[0])
      this._recordEvictedRevision(key, oldest[0], oldest[1])
    }

    if (this._lastWrittenRevisions.has(key)) this._lastWrittenRevisions.delete(key)
    this._lastWrittenRevisions.set(key, byScope)
    while (this._lastWrittenRevisions.size > this._maxTrackedPaths) {
      const oldest = this._lastWrittenRevisions.entries().next().value
      if (!oldest) break
      this._lastWrittenRevisions.delete(oldest[0])
      for (const [scope, rev] of oldest[1].entries()) {
        this._recordEvictedRevision(oldest[0], scope, rev)
      }
    }
  }

  private _join(task: WriteTask): Promise<DocumentWriteResult> {
    return new Promise<DocumentWriteResult>((resolve, reject) => {
      task.waiters.push({ resolve, reject })
    })
  }

  private async _drain(key: string, entry: WriteEntry): Promise<void> {
    if (entry.running) return

    entry.running = entry.pending.shift() ?? null
    while (entry.running) {
      const task = entry.running
      if (
        task.revisionScope !== undefined &&
        this._isScopeRetiredByKey(key, task.revisionScope)
      ) {
        const result = skippedResult(task.revision, true, true)
        task.waiters.forEach(({ resolve }) => resolve(result))
        entry.running = entry.pending.shift() ?? null
        continue
      }

      if (this._isFileVersionConflictByKey(key, task.revisionScope, task.baseFileVersion)) {
        const result = skippedResult(task.revision, true, false, true)
        task.waiters.forEach(({ resolve }) => resolve(result))
        entry.running = entry.pending.shift() ?? null
        continue
      }

      try {
        await task.write()
        const retiredMidWrite =
          task.revisionScope !== undefined &&
          this._isScopeRetiredByKey(key, task.revisionScope)
        if (!retiredMidWrite) {
          if (task.revision !== undefined) {
            this._recordLastWritten(key, task.revisionScope, task.revision)
          }
          if (task.revisionScope && REGISTRY_SCOPE_RE.test(task.revisionScope)) {
            this._bumpFileCommitVersion(key, task.revisionScope)
          }
        }
        const result: DocumentWriteResult = {
          written: true,
          skipped: false,
          revision: task.revision
        }
        task.waiters.forEach(({ resolve }) => resolve(result))
      } catch (error) {
        if (error instanceof WriteScopeRetiredError) {
          const result = skippedResult(task.revision, true, true)
          task.waiters.forEach(({ resolve }) => resolve(result))
        } else if (error instanceof WriteFileConflictError) {
          const result = skippedResult(task.revision, true, false, true)
          task.waiters.forEach(({ resolve }) => resolve(result))
        } else {
          task.waiters.forEach(({ reject }) => reject(error))
        }
      }

      entry.running = entry.pending.shift() ?? null
    }

    if (!entry.running && entry.pending.length === 0) {
      this._entries.delete(key)
    }
  }
}
