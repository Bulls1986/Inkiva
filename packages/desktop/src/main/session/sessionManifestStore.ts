import fsPromises from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { getRecoveredCopy } from '../../shared/recoveredCopy'
import {
  SESSION_MANIFEST_VERSION,
  type SessionManifestInput,
  type SessionManifestV2,
  type SessionTabEntry
} from '../../shared/types/ipc'

export interface SessionManifestStoreDeps {
  writeAtomic?: (targetPath: string, payload: string) => Promise<void>
}

interface PendingManifestTask {
  input: SessionManifestInput
  waiters: Array<{
    resolve: (value: SessionManifestV2) => void
    reject: (reason: unknown) => void
  }>
}

interface WindowManifestQueue {
  running: boolean
  next: PendingManifestTask | null
  lastRevision: number
  revisionInitialized: boolean
  lastCommitFailed: boolean
  lastError: unknown | null
}

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/

const FORBIDDEN_MANIFEST_KEYS = new Set(['markdown', 'history', 'blocks'])

const PROJECT_MANIFEST_KEYS = new Set(['rootDirectory'])

const LAYOUT_MANIFEST_KEYS = new Set([
  'rightColumn',
  'showSideBar',
  'showTabBar',
  'showStatusBar',
  'sideBarWidth',
  'pinOutlineRight',
  'rightOutlineWidth',
  'splitEditor',
  'splitTabId',
  'focus',
  'typewriter'
])

const CURSOR_ALLOWED_KEYS = new Set([
  'anchor',
  'focus',
  'noFocus',
  'start',
  'end',
  'key',
  'offset',
  'path',
  'type',
  'line',
  'ch',
  'from',
  'to',
  'blockId',
  'selection'
])

const MAX_SANITIZE_DEPTH = 6

export const assertSafeStorageSegment = (segment: string, label: string): string => {
  if (
    typeof segment !== 'string' ||
    segment.length === 0 ||
    segment === '.' ||
    segment === '..' ||
    segment.includes('/') ||
    segment.includes('\\') ||
    segment.includes('\0') ||
    !SAFE_SEGMENT_RE.test(segment)
  ) {
    throw new Error(`Invalid ${label} for session storage: ${String(segment)}`)
  }
  return segment
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const sanitizeSafePrimitiveOrNested = (
  value: unknown,
  depth = 0,
  allowedKeys?: Set<string>
): unknown => {
  if (value === null || value === undefined) return value
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') return Number.isFinite(value) ? value : undefined
  if (depth >= MAX_SANITIZE_DEPTH) return undefined

  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeSafePrimitiveOrNested(item, depth + 1, allowedKeys))
      .filter((item) => item !== undefined)
  }

  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value)) {
      if (FORBIDDEN_MANIFEST_KEYS.has(key)) continue
      if (allowedKeys && !allowedKeys.has(key)) continue
      const sanitized = sanitizeSafePrimitiveOrNested(nested, depth + 1, allowedKeys)
      if (sanitized !== undefined) {
        out[key] = sanitized
      }
    }
    return out
  }

  return undefined
}

const sanitizeCursorObject = (raw: unknown): unknown => {
  if (raw === null || raw === undefined) return undefined
  if (!isPlainRecord(raw)) return undefined
  const out = sanitizeSafePrimitiveOrNested(raw, 0, CURSOR_ALLOWED_KEYS)
  if (isPlainRecord(out) && Object.keys(out).length === 0) return undefined
  return out
}

const sanitizeWhitelistedMetadata = (
  raw: Record<string, unknown> | null | undefined,
  allowedKeys: Set<string>
): Record<string, unknown> | null => {
  if (!isPlainRecord(raw)) return null
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (FORBIDDEN_MANIFEST_KEYS.has(key)) continue
    if (!allowedKeys.has(key)) continue
    const sanitized = sanitizeSafePrimitiveOrNested(value, 0)
    if (sanitized !== undefined) {
      out[key] = sanitized
    }
  }
  return out
}

export const sanitizeProjectMetadata = (
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> | null =>
  sanitizeWhitelistedMetadata(raw, PROJECT_MANIFEST_KEYS)

export const sanitizeLayoutMetadata = (
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> | null =>
  sanitizeWhitelistedMetadata(raw, LAYOUT_MANIFEST_KEYS)

export const sanitizeTabEntry = (raw: SessionTabEntry): SessionTabEntry => {
  const entry: SessionTabEntry = {
    id: String(raw.id),
    pathname: typeof raw.pathname === 'string' ? raw.pathname : ''
  }
  if (typeof raw.pinned === 'boolean') entry.pinned = raw.pinned
  if (typeof raw.filename === 'string' && raw.filename.length > 0) entry.filename = raw.filename
  if (typeof raw.sourceCodeMode === 'boolean') entry.sourceCodeMode = raw.sourceCodeMode
  if (typeof raw.isReadOnly === 'boolean') entry.isReadOnly = raw.isReadOnly
  if (
    raw.readOnlySource === 'none' ||
    raw.readOnlySource === 'user' ||
    raw.readOnlySource === 'os-readonly'
  ) {
    entry.readOnlySource = raw.readOnlySource
  }
  if (typeof raw.scrollTop === 'number' && Number.isFinite(raw.scrollTop)) {
    entry.scrollTop = raw.scrollTop
  }
  const cursor = sanitizeCursorObject(raw.cursor)
  if (cursor !== undefined) entry.cursor = cursor
  const muyaIndexCursor = sanitizeCursorObject(raw.muyaIndexCursor)
  if (muyaIndexCursor !== undefined) entry.muyaIndexCursor = muyaIndexCursor
  if (!entry.pathname) {
    const recoveredCopy = getRecoveredCopy(raw.recoveredCopy)
    if (recoveredCopy) entry.recoveredCopy = recoveredCopy
  }
  return entry
}

const buildManifest = (
  windowId: string,
  revision: number,
  input: SessionManifestInput
): SessionManifestV2 => {
  const tabs = Array.isArray(input.tabs)
    ? input.tabs
      .filter((tab): tab is SessionTabEntry => isPlainRecord(tab) && typeof tab.id === 'string' && tab.id.length > 0)
      .map(sanitizeTabEntry)
    : []

  const retainedDraftIds = Array.isArray(input.retainedDraftIds)
    ? [...new Set(input.retainedDraftIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : []

  return {
    version: SESSION_MANIFEST_VERSION,
    windowId,
    revision,
    activeId: typeof input.activeId === 'string' && input.activeId.length > 0 ? input.activeId : null,
    tabs,
    retainedDraftIds,
    project: sanitizeProjectMetadata(input.project),
    layout: sanitizeLayoutMetadata(input.layout),
    updatedAt: Date.now()
  }
}

const isValidManifest = (value: unknown): value is SessionManifestV2 => {
  if (!isPlainRecord(value)) return false
  if (value.version !== SESSION_MANIFEST_VERSION) return false
  if (typeof value.windowId !== 'string' || value.windowId.length === 0) return false
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision) || value.revision < 0) {
    return false
  }
  if (value.activeId !== null && typeof value.activeId !== 'string') return false
  if (!Array.isArray(value.tabs)) return false
  if (!Array.isArray(value.retainedDraftIds)) return false
  return true
}

const defaultWriteAtomic = async(targetPath: string, payload: string): Promise<void> => {
  await fsPromises.mkdir(path.dirname(targetPath), { recursive: true })
  await writeFileAtomic(targetPath, payload, { encoding: 'utf8' })
}

/**
 * Independent V2 session manifest store.
 *
 * Persists only lightweight window metadata (`activeId`, tab order/paths,
 * `retainedDraftIds`, `project`, `layout`) to
 * `<editorBufferStorePath>/v2/sessions/<windowId>.json`.
 * Document bodies, edit history, and block trees are stripped defensively and
 * never enter this file.
 */
export class SessionManifestStore {
  readonly sessionsDir: string
  private readonly writeAtomic: (targetPath: string, payload: string) => Promise<void>
  private readonly queues = new Map<string, WindowManifestQueue>()
  private readonly activePromises = new Map<string, Set<Promise<unknown>>>()

  constructor(editorBufferStorePath: string, deps: SessionManifestStoreDeps = {}) {
    this.sessionsDir = path.join(editorBufferStorePath, 'v2', 'sessions')
    this.writeAtomic = deps.writeAtomic ?? defaultWriteAtomic
  }

  getManifestPath(windowId: string): string {
    const safeId = assertSafeStorageSegment(windowId, 'windowId')
    return path.join(this.sessionsDir, `${safeId}.json`)
  }

  getRevision(windowId: string): number {
    return this.queues.get(windowId)?.lastRevision ?? 0
  }

  private getOrCreateQueue(windowId: string): WindowManifestQueue {
    let queue = this.queues.get(windowId)
    if (!queue) {
      queue = {
        running: false,
        next: null,
        lastRevision: 0,
        revisionInitialized: false,
        lastCommitFailed: false,
        lastError: null
      }
      this.queues.set(windowId, queue)
    }
    return queue
  }

  private async ensureRevisionInitialized(
    windowId: string,
    queue: WindowManifestQueue
  ): Promise<void> {
    if (queue.revisionInitialized) return
    const existing = await this.read(windowId)
    if (existing && existing.revision > queue.lastRevision) {
      queue.lastRevision = existing.revision
    }
    queue.revisionInitialized = true
  }

  async commit(windowId: string, input: SessionManifestInput): Promise<SessionManifestV2> {
    const safeWindowId = assertSafeStorageSegment(windowId, 'windowId')
    const queue = this.getOrCreateQueue(safeWindowId)

    // Synchronously enqueue BEFORE any await so delayed initial revision
    // reads can never allow an older commit to race ahead or overwrite a newer one.
    const result = new Promise<SessionManifestV2>((resolve, reject) => {
      if (queue.next) {
        queue.next.input = input
        queue.next.waiters.push({ resolve, reject })
      } else {
        queue.next = { input, waiters: [{ resolve, reject }] }
      }
    })

    this.trackPromise(safeWindowId, result)
    if (!queue.running) {
      void this.flushQueue(safeWindowId, queue)
    }
    return result
  }

  private trackPromise(windowId: string, promise: Promise<unknown>): void {
    let set = this.activePromises.get(windowId)
    if (!set) {
      set = new Set()
      this.activePromises.set(windowId, set)
    }
    const wrapped = promise.catch(() => {})
    set.add(wrapped)
    void wrapped.finally(() => {
      set?.delete(wrapped)
      if (set && set.size === 0) {
        this.activePromises.delete(windowId)
      }
    })
  }

  private async flushQueue(windowId: string, queue: WindowManifestQueue): Promise<void> {
    if (queue.running) return
    queue.running = true
    const targetPath = this.getManifestPath(windowId)

    try {
      while (queue.next) {
        if (!queue.revisionInitialized) {
          await this.ensureRevisionInitialized(windowId, queue)
          if (!queue.next) break
        }
        const task = queue.next
        queue.next = null
        try {
          const revision = queue.lastRevision + 1
          queue.lastRevision = revision
          const manifest = buildManifest(windowId, revision, task.input)
          const payload = JSON.stringify(manifest)
          await this.writeAtomic(targetPath, payload)
          queue.lastCommitFailed = false
          queue.lastError = null
          for (const waiter of task.waiters) waiter.resolve(manifest)
        } catch (error) {
          queue.lastCommitFailed = true
          queue.lastError = error
          for (const waiter of task.waiters) waiter.reject(error)
        }
      }
    } finally {
      queue.running = false
    }
  }

  async read(windowId: string): Promise<SessionManifestV2 | null> {
    const manifestPath = this.getManifestPath(windowId)
    try {
      const content = await fsPromises.readFile(manifestPath, 'utf8')
      if (!content.trim()) return null
      const parsed: unknown = JSON.parse(content)
      if (!isValidManifest(parsed)) {
        console.error(`Invalid session manifest schema: ${manifestPath}`)
        return null
      }
      return {
        ...parsed,
        tabs: parsed.tabs
          .filter((tab): tab is SessionTabEntry => isPlainRecord(tab) && typeof tab.id === 'string' && tab.id.length > 0)
          .map(sanitizeTabEntry),
        retainedDraftIds: parsed.retainedDraftIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        ),
        project: sanitizeProjectMetadata(parsed.project),
        layout: sanitizeLayoutMetadata(parsed.layout)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null
      console.error(`Failed to read session manifest ${manifestPath}`, error)
      return null
    }
  }

  async listWindowIds(): Promise<string[]> {
    try {
      const entries = await fsPromises.readdir(this.sessionsDir, { withFileTypes: true })
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => entry.name.slice(0, -'.json'.length))
        .sort((a, b) => a.localeCompare(b))
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return []
      throw error
    }
  }

  async remove(windowId: string): Promise<void> {
    const safeWindowId = assertSafeStorageSegment(windowId, 'windowId')
    const queue = this.getOrCreateQueue(safeWindowId)
    if (queue.next) {
      const canceled = queue.next
      queue.next = null
      const err = new Error(`Session manifest removed for window ${safeWindowId}`)
      for (const waiter of canceled.waiters) waiter.reject(err)
    }

    const targetPath = this.getManifestPath(safeWindowId)
    try {
      await fsPromises.unlink(targetPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw error
      }
    }
  }

  async drain(
    windowId?: string,
    budgetMs = 1500
  ): Promise<{ committed: boolean; timedOut: boolean; error?: string }> {
    const pending: Promise<unknown>[] = []
    if (windowId) {
      const set = this.activePromises.get(windowId)
      if (set) pending.push(...set)
    } else {
      for (const set of this.activePromises.values()) {
        pending.push(...set)
      }
    }

    if (pending.length > 0) {
      let timer: ReturnType<typeof setTimeout> | null = null
      const timeoutPromise = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), Math.max(0, budgetMs))
      })

      const outcome = await Promise.race([
        Promise.all(pending).then(() => 'done' as const),
        timeoutPromise
      ])

      if (timer) clearTimeout(timer)
      if (outcome === 'timeout') {
        return { committed: false, timedOut: true }
      }
    }

    const queuesToCheck = windowId
      ? (this.queues.has(windowId) ? [this.queues.get(windowId)!] : [])
      : [...this.queues.values()]
    const failedQueue = queuesToCheck.find((q) => q.lastCommitFailed)
    if (failedQueue) {
      const message =
        failedQueue.lastError instanceof Error
          ? failedQueue.lastError.message
          : String(failedQueue.lastError ?? 'Manifest commit failed')
      return { committed: false, timedOut: false, error: message }
    }

    return { committed: true, timedOut: false }
  }
}
