import crypto from 'node:crypto'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { isEncryptedDocumentContent } from '../../shared/encryption/documentEncryptionFormat'
import { getRecoveredCopy } from '../../shared/recoveredCopy'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import {
  DRAFT_RECORD_VERSION,
  type DraftCommitInput,
  type DraftCommitResult,
  type DraftDrainResult,
  type DraftRecordV2
} from '../../shared/types/ipc'
import { assertSafeStorageSegment } from './sessionManifestStore'

export interface DraftStoreDeps {
  writeTempFile?: (tmpPath: string, payload: string) => Promise<void>
  isEncryptedPathOnDisk?: (pathname: string) => Promise<boolean>
}

interface DraftTask {
  windowId: string
  documentId: string
  generation: number
  revision: number
  mustPersist: boolean
  record: DraftRecordV2
  canceled: boolean
  resolve: (result: DraftCommitResult) => void
  reject: (reason: unknown) => void
}

interface DocumentSlot {
  windowId: string
  documentId: string
  generation: number
  revision: number
  retired: boolean
  cancelEpoch: number
  unscopedCancelEpoch: number
  running: DraftTask | null
  queued: DraftTask | null
  pendingPreEnqueue: Set<Promise<{ status: 'committed' | 'failed' | 'canceled' | 'stale' | 'skipped-encrypted' }>>
  inFlightPromises: Set<Promise<{ status: 'committed' | 'failed' | 'canceled' | 'stale' | 'skipped-encrypted' }>>
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const isValidDraftRecord = (value: unknown): value is DraftRecordV2 => {
  if (!isPlainRecord(value)) return false
  if (value.version !== DRAFT_RECORD_VERSION) return false
  if (typeof value.documentId !== 'string' || value.documentId.length === 0) return false
  if (typeof value.generation !== 'number' || !Number.isInteger(value.generation) || value.generation < 0) {
    return false
  }
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision) || value.revision < 0) {
    return false
  }
  if (typeof value.pathname !== 'string') return false
  if (typeof value.markdown !== 'string') return false
  return true
}

const defaultWriteTempFile = async(tmpPath: string, payload: string): Promise<void> => {
  await fsPromises.mkdir(path.dirname(tmpPath), { recursive: true })
  const handle = await fsPromises.open(tmpPath, 'w')
  try {
    await handle.writeFile(payload, 'utf8')
    await handle.sync()
  } finally {
    await handle.close().catch(() => {})
  }
}

const unlinkQuietly = (targetPath: string): void => {
  try {
    fs.unlinkSync(targetPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`Failed to remove draft file ${targetPath}`, error)
    }
  }
}

/**
 * Independent per-document draft store (V2).
 *
 * Persists each document's unsaved draft to
 * `<editorBufferStorePath>/v2/drafts/<windowId>/<documentId>.json`.
 *
 * Anti-resurrection / anti-backfill guarantee:
 *   1. Each document has an independent queue and monotonic `(generation, revision)`.
 *   2. Unstarted queued tasks are canceled immediately on supersede, close, discard,
 *      save-invalidation, or quit drain.
 *   3. In-flight writes write to an isolated temp file; final publish (`renameSync`)
 *      and `discard`/`invalidateSaved` (`unlinkSync`) execute synchronously with zero
 *      `await` inside the per-document commit lock boundary, re-checking
 *      `generation + revision + !retired + !canceled`.
 *   4. Encrypted documents are never written in plaintext to the recovery directory.
 */
export class DraftStore {
  readonly draftsDir: string
  private readonly writeTempFile: (tmpPath: string, payload: string) => Promise<void>
  private readonly isEncryptedPathOnDisk: (pathname: string) => Promise<boolean>
  private readonly slots = new Map<string, DocumentSlot>()
  private readonly drainingWindows = new Set<string>()
  private drainingAll = false
  private readonly canceledIdsByWindow = new Map<string, Set<string>>()
  private readonly skippedEncryptedIdsByWindow = new Map<string, Set<string>>()
  private tmpSeq = 0

  constructor(editorBufferStorePath: string, deps: DraftStoreDeps = {}) {
    this.draftsDir = path.join(editorBufferStorePath, 'v2', 'drafts')
    this.writeTempFile = deps.writeTempFile ?? defaultWriteTempFile
    this.isEncryptedPathOnDisk = deps.isEncryptedPathOnDisk ?? isEncryptedFileOnDisk
  }

  getDraftPath(windowId: string, documentId: string): string {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(documentId, 'documentId')
    return path.join(this.draftsDir, safeWin, `${safeDoc}.json`)
  }

  private slotKey(windowId: string, documentId: string): string {
    return `${windowId}\0${documentId}`
  }

  private isWindowDraining(windowId: string): boolean {
    return this.drainingAll || this.drainingWindows.has(windowId)
  }

  private recordWindowSet(
    map: Map<string, Set<string>>,
    windowId: string,
    documentId: string
  ): void {
    let set = map.get(windowId)
    if (!set) {
      set = new Set()
      map.set(windowId, set)
    }
    set.add(documentId)
  }

  private collectWindowSet(
    map: Map<string, Set<string>>,
    windowId?: string
  ): string[] {
    if (windowId) {
      return [...(map.get(windowId) ?? [])]
    }
    const all = new Set<string>()
    for (const set of map.values()) {
      for (const id of set) all.add(id)
    }
    return [...all]
  }

  private collectRequiredWindowSet(
    map: Map<string, Set<string>>,
    windowId?: string,
    isRequired?: (winId: string, docId: string) => boolean
  ): Array<{ windowId: string; documentId: string }> {
    const entries: Array<{ windowId: string; documentId: string }> = []
    if (windowId) {
      const set = map.get(windowId)
      if (!set) return entries
      for (const docId of set) {
        if (!isRequired || isRequired(windowId, docId)) {
          entries.push({ windowId, documentId: docId })
        }
      }
      return entries
    }
    for (const [winId, set] of map.entries()) {
      for (const docId of set) {
        if (!isRequired || isRequired(winId, docId)) {
          entries.push({ windowId: winId, documentId: docId })
        }
      }
    }
    return entries
  }

  private getOrCreateSlot(windowId: string, documentId: string): DocumentSlot {
    const key = this.slotKey(windowId, documentId)
    let slot = this.slots.get(key)
    if (!slot) {
      slot = {
        windowId,
        documentId,
        generation: 0,
        revision: 0,
        retired: false,
        cancelEpoch: 0,
        unscopedCancelEpoch: 0,
        running: null,
        queued: null,
        pendingPreEnqueue: new Set(),
        inFlightPromises: new Set()
      }
      this.slots.set(key, slot)
    }
    return slot
  }

  private async isEncryptedInput(input: DraftCommitInput): Promise<boolean> {
    if (input.isEncrypted === true || input.isLocked === true) return true
    if (isEncryptedDocumentContent(input.markdown)) return true
    if (input.pathname && documentEncryptionSessions.isEncryptedPath(input.pathname)) return true
    if (input.pathname) {
      try {
        if (await this.isEncryptedPathOnDisk(input.pathname)) return true
      } catch {
        // Missing/unreadable path cannot be verified as encrypted on disk.
      }
    }
    return false
  }

  /**
   * Advance the document's generation when reopening a closed tab so any stale
   * in-flight write from a prior open cycle cannot overwrite the new cycle.
   */
  reopen(windowId: string, documentId: string): number {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(documentId, 'documentId')
    const slot = this.getOrCreateSlot(safeWin, safeDoc)
    slot.cancelEpoch += 1
    this.cancelQueuedTask(slot, 'canceled')
    if (slot.running) slot.running.canceled = true
    slot.generation += 1
    slot.revision = 0
    slot.retired = false
    return slot.generation
  }

  getDocumentState(
    windowId: string,
    documentId: string
  ): { generation: number; revision: number; hasPending: boolean; hasInFlight: boolean } {
    const slot = this.slots.get(this.slotKey(windowId, documentId))
    return {
      generation: slot?.generation ?? 0,
      revision: slot?.revision ?? 0,
      hasPending: Boolean(slot?.queued),
      hasInFlight: Boolean(slot?.running)
    }
  }

  private cancelQueuedTask(slot: DocumentSlot, status: 'canceled' | 'stale'): void {
    const queued = slot.queued
    if (!queued) return
    slot.queued = null
    queued.canceled = true
    queued.resolve({
      status,
      generation: queued.generation,
      revision: queued.revision
    })
  }

  /**
   * Cancel any pending unstarted or in-flight draft write for a document
   * without deleting an already-committed file. When `expectedGeneration` is
   * supplied, a stale cancel from an older generation is ignored.
   */
  cancel(windowId: string, documentId: string, expectedGeneration?: number): void {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(documentId, 'documentId')
    const slot = this.slots.get(this.slotKey(safeWin, safeDoc))
    if (!slot) return
    if (expectedGeneration !== undefined) {
      if (expectedGeneration < slot.generation) {
        return
      }
      if (expectedGeneration > slot.generation) {
        slot.generation = expectedGeneration
        slot.revision = 0
        slot.retired = false
      }
    } else {
      slot.unscopedCancelEpoch += 1
    }
    slot.cancelEpoch += 1
    this.cancelQueuedTask(slot, 'canceled')
    if (slot.running) slot.running.canceled = true
  }

  /**
   * Discard a document's draft under the synchronous commit lock: advances
   * generation, cancels queued and in-flight tasks, and removes the persisted
   * draft file so late writes can never resurrect it.
   */
  async discard(windowId: string, documentId: string): Promise<number> {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(documentId, 'documentId')
    const slot = this.getOrCreateSlot(safeWin, safeDoc)

    // Synchronous commit lock critical section (zero awaits).
    slot.cancelEpoch += 1
    slot.unscopedCancelEpoch += 1
    slot.generation += 1
    slot.revision = 0
    slot.retired = true
    this.cancelQueuedTask(slot, 'canceled')
    if (slot.running) slot.running.canceled = true
    this.skippedEncryptedIdsByWindow.get(safeWin)?.delete(safeDoc)
    unlinkQuietly(this.getDraftPath(safeWin, safeDoc))

    return slot.generation
  }

  /**
   * Synchronously purge any pre-existing plaintext draft when a document
   * becomes encrypted. Checks generation under the synchronous commit lock so
   * a stale call from an older open cycle never deletes a newer generation's
   * draft. When `expectedGeneration` exceeds an uninitialized memory slot
   * (e.g. after app restart), the slot generation is advanced monotonically.
   * Returns true if the purge was applied, false if ignored as stale.
   */
  clearEncryptedDraft(
    windowId: string,
    documentId: string,
    expectedGeneration?: number
  ): boolean {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(documentId, 'documentId')
    const slot = this.getOrCreateSlot(safeWin, safeDoc)

    if (expectedGeneration !== undefined) {
      if (expectedGeneration < slot.generation) {
        return false
      }
      if (expectedGeneration > slot.generation) {
        slot.generation = expectedGeneration
        slot.revision = 0
        slot.retired = false
      }
    } else {
      slot.unscopedCancelEpoch += 1
    }

    slot.cancelEpoch += 1
    if (slot.queued && slot.queued.generation <= slot.generation) {
      this.cancelQueuedTask(slot, 'canceled')
    }
    if (slot.running && slot.running.generation <= slot.generation) {
      slot.running.canceled = true
    }
    this.skippedEncryptedIdsByWindow.get(safeWin)?.delete(safeDoc)
    unlinkQuietly(this.getDraftPath(safeWin, safeDoc))
    return true
  }

  /**
   * Invalidate a persisted draft after a successful disk save, ONLY if both
   * the generation is not older than the active slot and the saved revision is
   * at least as new as the latest draft revision. A newer unsaved edit or
   * reopened generation is strictly preserved.
   */
  async invalidateSaved(
    windowId: string,
    documentId: string,
    savedRevision: number,
    expectedGeneration?: number
  ): Promise<void> {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(documentId, 'documentId')
    const slot = this.getOrCreateSlot(safeWin, safeDoc)

    // Synchronous commit lock critical section: capture generation before any await.
    if (expectedGeneration !== undefined) {
      if (expectedGeneration < slot.generation) {
        return
      }
      if (expectedGeneration > slot.generation) {
        slot.generation = expectedGeneration
        slot.revision = 0
        slot.retired = false
      }
    }
    const targetGeneration = expectedGeneration ?? slot.generation
    if (slot.revision > savedRevision) {
      return
    }
    if (
      slot.queued &&
      slot.queued.generation === targetGeneration &&
      slot.queued.revision <= savedRevision
    ) {
      this.cancelQueuedTask(slot, 'stale')
    }
    if (
      slot.running &&
      slot.running.generation === targetGeneration &&
      slot.running.revision <= savedRevision
    ) {
      slot.running.canceled = true
    }

    const draftPath = this.getDraftPath(safeWin, safeDoc)
    try {
      const content = await fsPromises.readFile(draftPath, 'utf8')
      const parsed: unknown = JSON.parse(content)
      if (isValidDraftRecord(parsed)) {
        if (parsed.generation > targetGeneration) {
          return
        }
        if (parsed.generation === targetGeneration && parsed.revision > savedRevision) {
          return
        }
      }
    } catch {
      // Missing or unreadable draft can be removed safely.
    }

    // Re-check generation and revision synchronously right before unlink.
    if (slot.generation !== targetGeneration || slot.revision > savedRevision) {
      return
    }
    unlinkQuietly(draftPath)
  }

  async save(
    windowId: string,
    input: DraftCommitInput,
    options: { mustPersist?: boolean } = {}
  ): Promise<DraftCommitResult> {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const safeDoc = assertSafeStorageSegment(input.documentId, 'documentId')
    const mustPersist = Boolean(options.mustPersist)
    const slot = this.getOrCreateSlot(safeWin, safeDoc)
    const startCancelEpoch = slot.cancelEpoch
    const startUnscopedCancelEpoch = slot.unscopedCancelEpoch

    const preCheckPromise = this.isEncryptedInput(input)
    const preTrack = preCheckPromise.then(
      (isEncrypted) => ({ status: isEncrypted ? 'skipped-encrypted' as const : 'committed' as const }),
      () => ({ status: 'canceled' as const })
    )
    slot.pendingPreEnqueue.add(preTrack)
    let isEncrypted: boolean
    try {
      isEncrypted = await preCheckPromise
    } finally {
      slot.pendingPreEnqueue.delete(preTrack)
    }

    // Re-check generation, retirement, and cancel epoch synchronously after async encryption check.
    if (input.generation < slot.generation) {
      return {
        status: 'stale',
        generation: input.generation,
        revision: input.revision
      }
    }
    if (input.generation === slot.generation && slot.retired) {
      return {
        status: 'stale',
        generation: input.generation,
        revision: input.revision
      }
    }
    if (isEncrypted) {
      if (input.generation === slot.generation && input.revision < slot.revision) {
        return {
          status: 'stale',
          generation: input.generation,
          revision: input.revision
        }
      }
      if (input.generation > slot.generation) {
        slot.generation = input.generation
        slot.revision = 0
        slot.retired = false
      }
      slot.cancelEpoch += 1
      if (slot.queued && slot.queued.generation <= input.generation) {
        this.cancelQueuedTask(slot, 'canceled')
      }
      if (slot.running && slot.running.generation <= input.generation) {
        slot.running.canceled = true
      }
      unlinkQuietly(this.getDraftPath(safeWin, safeDoc))
      if (mustPersist) {
        this.recordWindowSet(this.skippedEncryptedIdsByWindow, safeWin, safeDoc)
      }
      return {
        status: 'skipped-encrypted',
        generation: input.generation,
        revision: input.revision
      }
    }

    // If cancel()/discard()/reopen() ran while the async encryption check was in flight,
    // abort without enqueueing (including unscoped cancel on first write where input.generation > slot.generation).
    if (
      slot.cancelEpoch !== startCancelEpoch &&
      (input.generation <= slot.generation || slot.unscopedCancelEpoch !== startUnscopedCancelEpoch)
    ) {
      return {
        status: 'canceled',
        generation: input.generation,
        revision: input.revision
      }
    }

    if (this.isWindowDraining(safeWin) && !mustPersist) {
      this.recordWindowSet(this.canceledIdsByWindow, safeWin, safeDoc)
      return {
        status: 'canceled',
        generation: input.generation,
        revision: input.revision
      }
    }

    if (input.generation > slot.generation) {
      this.cancelQueuedTask(slot, 'stale')
      if (slot.running) slot.running.canceled = true
      slot.generation = input.generation
      slot.revision = 0
      slot.retired = false
    } else if (slot.retired) {
      return {
        status: 'stale',
        generation: input.generation,
        revision: input.revision
      }
    }

    if (input.revision < slot.revision) {
      return {
        status: 'stale',
        generation: input.generation,
        revision: input.revision
      }
    }
    slot.revision = input.revision

    const normalizedPathname = typeof input.pathname === 'string' ? input.pathname : ''
    const recoveredCopy = !normalizedPathname ? getRecoveredCopy(input.recoveredCopy) : undefined
    const record: DraftRecordV2 = {
      version: DRAFT_RECORD_VERSION,
      documentId: safeDoc,
      generation: input.generation,
      revision: input.revision,
      pathname: normalizedPathname,
      markdown: input.markdown,
      encoding: input.encoding ?? 'utf8',
      lineEnding: input.lineEnding ?? 'lf',
      updatedAt: input.updatedAt ?? Date.now(),
      ...(typeof input.filename === 'string' ? { filename: input.filename } : {}),
      ...(typeof input.adjustLineEndingOnSave === 'boolean'
        ? { adjustLineEndingOnSave: input.adjustLineEndingOnSave }
        : {}),
      ...(typeof input.trimTrailingNewline === 'number'
        ? { trimTrailingNewline: input.trimTrailingNewline }
        : {}),
      ...(typeof input.isSaved === 'boolean' ? { isSaved: input.isSaved } : {}),
      ...(recoveredCopy ? { recoveredCopy } : {})
    }

    // Cancel any older unstarted queued task for this document.
    if (slot.queued) {
      this.cancelQueuedTask(slot, 'stale')
    }

    return new Promise<DraftCommitResult>((resolve, reject) => {
      const task: DraftTask = {
        windowId: safeWin,
        documentId: safeDoc,
        generation: input.generation,
        revision: input.revision,
        mustPersist,
        record,
        canceled: false,
        resolve,
        reject
      }
      slot.queued = task
      if (!slot.running || slot.running.canceled || slot.running.generation !== slot.generation) {
        void this.pumpSlot(slot)
      }
    })
  }

  private async pumpSlot(slot: DocumentSlot): Promise<void> {
    while (slot.queued) {
      const task = slot.queued
      slot.queued = null
      if (task.canceled) {
        task.resolve({
          status: 'canceled',
          generation: task.generation,
          revision: task.revision
        })
        continue
      }

      slot.running = task
      const track = this.executeTask(slot, task)
      slot.inFlightPromises.add(track)
      try {
        await track
      } finally {
        slot.inFlightPromises.delete(track)
        if (slot.running === task) {
          slot.running = null
        }
      }
    }
  }

  private async executeTask(
    slot: DocumentSlot,
    task: DraftTask
  ): Promise<{ status: 'committed' | 'failed' | 'canceled' | 'stale' }> {
    const targetPath = this.getDraftPath(task.windowId, task.documentId)
    const token = crypto
      .createHash('sha1')
      .update(`${process.pid}:${++this.tmpSeq}:${targetPath}`)
      .digest('hex')
      .slice(0, 12)
    const tmpPath = `${targetPath}.${token}.tmp`

    try {
      await this.writeTempFile(tmpPath, JSON.stringify(task.record))

      // Synchronous commit lock critical section: zero `await` between
      // generation/revision verification and `renameSync`.
      const isStale =
        slot.retired ||
        task.generation !== slot.generation ||
        task.revision < slot.revision
      if (task.canceled || isStale) {
        unlinkQuietly(tmpPath)
        const status = task.canceled && !isStale ? 'canceled' : 'stale'
        task.resolve({
          status,
          generation: task.generation,
          revision: task.revision
        })
        return { status }
      }

      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      fs.renameSync(tmpPath, targetPath)
      this.skippedEncryptedIdsByWindow.get(task.windowId)?.delete(task.documentId)
      task.resolve({
        status: 'committed',
        generation: task.generation,
        revision: task.revision
      })
      return { status: 'committed' }
    } catch (error) {
      unlinkQuietly(tmpPath)
      task.reject(error)
      return { status: 'failed' }
    }
  }

  async read(windowId: string, documentId: string): Promise<DraftRecordV2 | null> {
    const draftPath = this.getDraftPath(windowId, documentId)
    try {
      const content = await fsPromises.readFile(draftPath, 'utf8')
      if (!content.trim()) return null
      const parsed: unknown = JSON.parse(content)
      if (!isValidDraftRecord(parsed)) {
        console.error(`Invalid draft record schema: ${draftPath}`)
        return null
      }
      const recoveredCopy = !parsed.pathname ? getRecoveredCopy(parsed.recoveredCopy) : undefined
      if (parsed.recoveredCopy !== undefined && !recoveredCopy) {
        const { recoveredCopy: _dropped, ...rest } = parsed
        return rest
      }
      if (recoveredCopy) {
        return { ...parsed, recoveredCopy }
      }
      return parsed
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null
      console.error(`Failed to read draft record ${draftPath}`, error)
      return null
    }
  }

  async listDocumentIds(windowId: string): Promise<string[]> {
    const safeWin = assertSafeStorageSegment(windowId, 'windowId')
    const dir = path.join(this.draftsDir, safeWin)
    try {
      const entries = await fsPromises.readdir(dir, { withFileTypes: true })
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => entry.name.slice(0, -'.json'.length))
        .sort((a, b) => a.localeCompare(b))
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return []
      throw error
    }
  }

  private async waitForSlotIdle(
    slot: DocumentSlot
  ): Promise<'committed' | 'failed' | 'canceled' | 'stale' | 'skipped-encrypted' | null> {
    let lastStatus: 'committed' | 'failed' | 'canceled' | 'stale' | 'skipped-encrypted' | null = null
    while (
      slot.pendingPreEnqueue.size > 0 ||
      slot.inFlightPromises.size > 0 ||
      slot.queued !== null
    ) {
      const batch = [...slot.pendingPreEnqueue, ...slot.inFlightPromises]
      if (batch.length === 0) {
        // Yield once so pumpSlot can pick up the queued task.
        await Promise.resolve()
        if (
          slot.pendingPreEnqueue.size === 0 &&
          slot.inFlightPromises.size === 0 &&
          slot.queued !== null
        ) {
          void this.pumpSlot(slot)
        }
        continue
      }
      const results = await Promise.all(batch)
      if (results.length > 0) {
        lastStatus = results[results.length - 1].status
      }
    }
    return lastStatus
  }

  /**
   * Quit drain: stops accepting ordinary writes for the target window (or all
   * windows when `options.windowId` is omitted), confirms the session manifest
   * first, then drains queued and in-flight required drafts in parallel within
   * `budgetMs` (default 1500ms). On timeout, never falls back to writing a
   * whole-window snapshot.
   */
  async drain(
    budgetMs = 1500,
    options: {
      windowId?: string
      commitManifest?: () => Promise<boolean>
      isRequired?: (windowId: string, documentId: string) => boolean
      releaseDrainOnFinish?: boolean
    } = {}
  ): Promise<DraftDrainResult> {
    const targetWindowId = options.windowId
      ? assertSafeStorageSegment(options.windowId, 'windowId')
      : undefined
    if (targetWindowId) {
      this.drainingWindows.add(targetWindowId)
    } else {
      this.drainingAll = true
    }

    const deadline = Date.now() + Math.max(0, budgetMs)
    const committedIds: string[] = []
    const failedIds: string[] = []
    const timedOutIds: string[] = []
    const pendingIds: string[] = []
    const canceledIds = this.collectWindowSet(this.canceledIdsByWindow, targetWindowId)
    const skippedEncryptedEntries = this.collectRequiredWindowSet(
      this.skippedEncryptedIdsByWindow,
      targetWindowId,
      options.isRequired
    )
    const skippedEncryptedIds = skippedEncryptedEntries.map((entry) => entry.documentId)

    try {
      let manifestCommitted = true
      if (options.commitManifest) {
        const remaining = Math.max(0, deadline - Date.now())
        let timer: ReturnType<typeof setTimeout> | null = null
        const outcome = await Promise.race([
          options.commitManifest().catch(() => false),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), remaining)
          })
        ])
        if (timer) clearTimeout(timer)
        manifestCommitted = outcome
      }

      const waiters: Array<Promise<void>> = []
      for (const slot of this.slots.values()) {
        if (targetWindowId && slot.windowId !== targetWindowId) continue
        const required = options.isRequired
          ? options.isRequired(slot.windowId, slot.documentId)
          : true

        if (slot.queued && !slot.queued.mustPersist && !required) {
          canceledIds.push(slot.documentId)
          this.cancelQueuedTask(slot, 'canceled')
        }

        if (
          slot.pendingPreEnqueue.size === 0 &&
          slot.inFlightPromises.size === 0 &&
          !slot.queued
        ) {
          continue
        }

        const winId = slot.windowId
        const docId = slot.documentId
        const idlePromise = this.waitForSlotIdle(slot).then((latestStatus) => {
          if (latestStatus === 'committed') committedIds.push(docId)
          else if (latestStatus === 'failed') failedIds.push(docId)
          else if (latestStatus === 'canceled') canceledIds.push(docId)
          else if (latestStatus === 'skipped-encrypted' && required) {
            skippedEncryptedIds.push(docId)
            skippedEncryptedEntries.push({ windowId: winId, documentId: docId })
          }
        })

        const remaining = Math.max(0, deadline - Date.now())
        waiters.push(
          new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              timedOutIds.push(docId)
              pendingIds.push(docId)
              resolve()
            }, remaining)
            void idlePromise.finally(() => {
              clearTimeout(timer)
              resolve()
            })
          })
        )
      }

      await Promise.all(waiters)

      // Consume reported skipped-encrypted entries so a single past skip never
      // stickily poisons subsequent drains.
      for (const entry of skippedEncryptedEntries) {
        this.skippedEncryptedIdsByWindow.get(entry.windowId)?.delete(entry.documentId)
      }

      const uniqueCommitted = [...new Set(committedIds)]
      const uniqueFailed = [...new Set(failedIds)]
      const uniqueTimedOut = [...new Set(timedOutIds)]
      const uniquePending = [...new Set(pendingIds)]
      const uniqueCanceled = [...new Set(canceledIds)]
      const uniqueSkippedEncrypted = [...new Set(skippedEncryptedIds)]
      const completed =
        manifestCommitted &&
        uniqueFailed.length === 0 &&
        uniqueTimedOut.length === 0 &&
        uniquePending.length === 0 &&
        uniqueSkippedEncrypted.length === 0

      return {
        manifestCommitted,
        completed,
        committedIds: uniqueCommitted,
        failedIds: uniqueFailed,
        timedOutIds: uniqueTimedOut,
        canceledIds: uniqueCanceled,
        skippedEncryptedIds: uniqueSkippedEncrypted,
        pendingIds: uniquePending
      }
    } finally {
      if (options.releaseDrainOnFinish && targetWindowId) {
        this.drainingWindows.delete(targetWindowId)
        this.canceledIdsByWindow.delete(targetWindowId)
      }
    }
  }

  /**
   * Reset draining state for a specific window (e.g. when a quit/close is
   * canceled or retried), or for all windows when omitted.
   */
  resetDrain(windowId?: string): void {
    if (windowId) {
      const safeWin = assertSafeStorageSegment(windowId, 'windowId')
      this.drainingWindows.delete(safeWin)
      this.canceledIdsByWindow.delete(safeWin)
      this.skippedEncryptedIdsByWindow.delete(safeWin)
      return
    }
    this.drainingAll = false
    this.drainingWindows.clear()
    this.canceledIdsByWindow.clear()
    this.skippedEncryptedIdsByWindow.clear()
  }
}
