import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { canonicalizeFsPath } from '../filesystem/pathCaseSensitivity'

import type {
  LocalHistoryCreateRequest,
  LocalHistoryEntry,
  LocalHistoryPruneResult,
  LocalHistoryReason,
  LocalHistorySnapshot,
  RenameRepairPathKind
} from '@shared/types/documentIntelligence'

export const LOCAL_HISTORY_SCHEMA_VERSION = 1
export const DEFAULT_LOCAL_HISTORY_MAX_SNAPSHOTS_PER_FILE = 50
export const DEFAULT_LOCAL_HISTORY_MAX_CHECKPOINTS_PER_FILE = 20
export const DEFAULT_LOCAL_HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1_000
export const DEFAULT_LOCAL_HISTORY_MAX_TOTAL_BYTES = 50 * 1024 * 1024
export const MAX_CHECKPOINT_LABEL_LENGTH = 40

export class InvalidCheckpointLabelError extends Error {
  constructor() {
    super(`Checkpoint label must be between 1 and ${MAX_CHECKPOINT_LABEL_LENGTH} characters`)
    this.name = 'InvalidCheckpointLabelError'
  }
}

export class LocalHistoryCheckpointLimitError extends Error {
  constructor(filePath: string, limit: number) {
    super(`Manual checkpoint limit (${limit}) reached for file: ${filePath}`)
    this.name = 'LocalHistoryCheckpointLimitError'
  }
}

const LOCAL_HISTORY_REASONS: readonly LocalHistoryReason[] = [
  'manual',
  'before-save',
  'before-restore',
  'before-external-change',
  'external-sync',
  'before-batch-replace',
  'autosave',
  'close',
  'import',
  'unknown'
]
const LOCAL_HISTORY_REASON_SET = new Set<string>(LOCAL_HISTORY_REASONS)
const SNAPSHOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

interface StoredLocalHistorySnapshot extends LocalHistorySnapshot {
  schemaVersion: typeof LOCAL_HISTORY_SCHEMA_VERSION
}

export interface LocalHistoryStoreOptions {
  rootPath: string
  maxSnapshotsPerFile?: number
  maxCheckpointsPerFile?: number
  maxAgeMs?: number
  maxTotalBytes?: number
  now?: () => number
  createId?: () => string
  removeMovedSnapshot?: (snapshotPath: string) => Promise<void>
}

const canonicalFilePath = (filePath: string): string =>
  canonicalizeFsPath(filePath)

const remapMovedFilePath = (
  filePath: string,
  fromPath: string,
  toPath: string,
  pathKind: RenameRepairPathKind
): string => {
  const candidate = canonicalFilePath(filePath)
  if (candidate === fromPath) return toPath
  if (pathKind !== 'directory') return candidate

  const relative = path.relative(fromPath, candidate)
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return candidate
  }
  return canonicalFilePath(path.join(toPath, relative))
}

const pathKey = (filePath: string): string => {
  return createHash('sha256').update(filePath).digest('hex')
}

const snapshotIdFromPath = (filePath: string): string => path.basename(filePath, '.json')

const isNotFound = (error: unknown): boolean =>
  !!error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'

const normalizeReason = (reason: LocalHistoryReason | undefined): LocalHistoryReason =>
  reason && LOCAL_HISTORY_REASON_SET.has(reason) ? reason : 'unknown'

const normalizeCheckpointLabel = (label: unknown): string => {
  if (typeof label !== 'string') throw new InvalidCheckpointLabelError()
  const trimmed = label.trim()
  if (!trimmed || trimmed.length > MAX_CHECKPOINT_LABEL_LENGTH) {
    throw new InvalidCheckpointLabelError()
  }
  return trimmed
}

const isManualCheckpoint = (snapshot: { reason: LocalHistoryReason }): boolean =>
  snapshot.reason === 'manual'

const isPositiveInteger = (value: number): boolean => Number.isInteger(value) && value > 0

const toPublicSnapshot = (snapshot: StoredLocalHistorySnapshot): LocalHistorySnapshot => {
  const { schemaVersion: _schemaVersion, ...publicSnapshot } = snapshot
  return publicSnapshot
}

const toEntry = (snapshot: LocalHistorySnapshot): LocalHistoryEntry => {
  const { content: _content, ...entry } = snapshot
  return entry
}

const compareNewestFirst = (left: LocalHistoryEntry, right: LocalHistoryEntry): number =>
  right.createdAt - left.createdAt || right.id.localeCompare(left.id)

interface IndexedSnapshotMetadata {
  path: string
  entry: LocalHistoryEntry
}

/**
 * File-backed Local History storage. The document path is represented by a
 * stable hash directory, so snapshots never appear beside or inside the
 * user's Markdown file. The JSON payload is deliberately plain data: the
 * original Markdown remains the only document format.
 */
export class LocalHistoryStore {
  private readonly rootPath: string
  private readonly maxSnapshotsPerFile: number
  private readonly maxCheckpointsPerFile: number
  private readonly maxAgeMs: number
  private readonly maxTotalBytes: number
  private readonly now: () => number
  private readonly createId: () => string
  private readonly removeMovedSnapshot: (snapshotPath: string) => Promise<void>
  private mutationTail: Promise<void> = Promise.resolve()
  private metadataIndex: Map<string, IndexedSnapshotMetadata> | null = null

  constructor(options: LocalHistoryStoreOptions) {
    if (!options.rootPath) throw new Error('Local History requires a root path')

    this.rootPath = path.resolve(options.rootPath)
    this.maxSnapshotsPerFile =
      options.maxSnapshotsPerFile ?? DEFAULT_LOCAL_HISTORY_MAX_SNAPSHOTS_PER_FILE
    this.maxCheckpointsPerFile =
      options.maxCheckpointsPerFile ?? DEFAULT_LOCAL_HISTORY_MAX_CHECKPOINTS_PER_FILE
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_LOCAL_HISTORY_MAX_AGE_MS
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_LOCAL_HISTORY_MAX_TOTAL_BYTES
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? randomUUID
    this.removeMovedSnapshot = options.removeMovedSnapshot ?? unlink

    if (!isPositiveInteger(this.maxSnapshotsPerFile)) {
      throw new Error('maxSnapshotsPerFile must be a positive integer')
    }
    if (!isPositiveInteger(this.maxCheckpointsPerFile)) {
      throw new Error('maxCheckpointsPerFile must be a positive integer')
    }
    if (!Number.isFinite(this.maxAgeMs) || this.maxAgeMs < 0) {
      throw new Error('maxAgeMs must be a non-negative number')
    }
    if (!Number.isFinite(this.maxTotalBytes) || this.maxTotalBytes < 0) {
      throw new Error('maxTotalBytes must be a non-negative number')
    }
  }

  async save(request: LocalHistoryCreateRequest): Promise<LocalHistoryEntry> {
    return this.withMutation(async() => {
      const filePath = this.normalizeFilePath(request.filePath)
      const createdAt = request.createdAt ?? this.now()
      if (!Number.isFinite(createdAt)) throw new Error('createdAt must be a finite number')

      const reason = normalizeReason(request.reason)
      const label =
        request.label !== undefined ? normalizeCheckpointLabel(request.label) : undefined

      // Dual-pool cap: manual checkpoints do not roll over silently; stop at
      // maxCheckpointsPerFile so the user explicitly chooses what to remove.
      if (isManualCheckpoint({ reason })) {
        const existingManualCount = (await this.list(filePath)).filter(isManualCheckpoint).length
        if (existingManualCount >= this.maxCheckpointsPerFile) {
          throw new LocalHistoryCheckpointLimitError(filePath, this.maxCheckpointsPerFile)
        }
      }

      const id = await this.nextSnapshotId(filePath)
      const snapshot: StoredLocalHistorySnapshot = {
        schemaVersion: LOCAL_HISTORY_SCHEMA_VERSION,
        id,
        filePath,
        createdAt,
        reason,
        size: Buffer.byteLength(request.content, 'utf8'),
        content: request.content,
        ...(label !== undefined ? { label } : {}),
        ...(request.encoding ? { encoding: request.encoding } : {}),
        ...(typeof request.isBom === 'boolean' ? { isBom: request.isBom } : {}),
        ...(request.lineEnding ? { lineEnding: request.lineEnding } : {})
      }
      const snapshotPath = this.getSnapshotPath(filePath, id)

      const durableFsync =
        reason === 'manual' ||
        reason === 'before-restore' ||
        reason === 'before-batch-replace' ||
        Boolean(request.durableFsync)
      await mkdir(path.dirname(snapshotPath), { recursive: true })
      await writeFileAtomic(snapshotPath, JSON.stringify(snapshot), {
        encoding: 'utf8',
        ...(durableFsync ? {} : { fsync: false })
      })
      const entry = toEntry(toPublicSnapshot(snapshot))
      if (this.metadataIndex !== null) {
        this.metadataIndex.set(snapshotPath, { path: snapshotPath, entry })
      }
      await this.pruneInternal()
      return entry
    })
  }

  async rename(filePath: string, id: string, label: string): Promise<LocalHistoryEntry | null> {
    return this.withMutation(async() => {
      const normalizedPath = this.normalizeFilePath(filePath)
      const normalizedLabel = normalizeCheckpointLabel(label)
      const snapshotPath = this.getSnapshotPath(normalizedPath, id)
      const snapshot = await this.readStoredSnapshot(snapshotPath)
      if (!snapshot || snapshot.filePath !== normalizedPath) return null

      const updated: StoredLocalHistorySnapshot = {
        ...snapshot,
        label: normalizedLabel
      }
      await writeFileAtomic(snapshotPath, JSON.stringify(updated), { encoding: 'utf8' })
      const entry = toEntry(toPublicSnapshot(updated))
      if (this.metadataIndex !== null) {
        this.metadataIndex.set(snapshotPath, { path: snapshotPath, entry })
      }
      return entry
    })
  }

  async list(filePath: string): Promise<LocalHistoryEntry[]> {
    const normalizedPath = this.normalizeFilePath(filePath)
    if (this.metadataIndex !== null) {
      return [...this.metadataIndex.values()]
        .filter((item) => item.entry.filePath === normalizedPath)
        .map((item) => item.entry)
        .sort(compareNewestFirst)
    }
    const directory = this.getHistoryDirectory(normalizedPath)
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }

    const snapshots = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => this.readStoredSnapshot(path.join(directory, entry.name)))
    )

    return snapshots
      .filter(
        (snapshot): snapshot is StoredLocalHistorySnapshot =>
          snapshot !== null && snapshot.filePath === normalizedPath
      )
      .sort(compareNewestFirst)
      .map((snapshot) => toEntry(toPublicSnapshot(snapshot)))
  }

  async read(filePath: string, id: string): Promise<LocalHistorySnapshot | null> {
    const normalizedPath = this.normalizeFilePath(filePath)
    const snapshotPath = this.getSnapshotPath(normalizedPath, id)
    try {
      const snapshot = await this.readStoredSnapshot(snapshotPath)
      if (!snapshot || snapshot.filePath !== normalizedPath) return null
      return toPublicSnapshot(snapshot)
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  async delete(filePath: string, id: string): Promise<boolean> {
    return this.withMutation(async() => {
      const snapshotPath = this.getSnapshotPath(this.normalizeFilePath(filePath), id)
      try {
        await unlink(snapshotPath)
        this.metadataIndex?.delete(snapshotPath)
        return true
      } catch (error) {
        if (isNotFound(error)) return false
        throw error
      }
    })
  }

  async movePath(
    fromPath: string,
    toPath: string,
    pathKind: RenameRepairPathKind = 'file'
  ): Promise<number> {
    return this.withMutation(async() => {
      const normalizedFrom = this.normalizeFilePath(fromPath)
      const normalizedTo = this.normalizeFilePath(toPath)
      if (normalizedFrom === normalizedTo) return 0

      const index = await this.ensureMetadataIndex()
      const candidateMeta = [...index.values()].flatMap((item) => {
        const movedFilePath = remapMovedFilePath(
          item.entry.filePath,
          normalizedFrom,
          normalizedTo,
          pathKind
        )
        if (movedFilePath === item.entry.filePath) return []
        return [{ sourcePath: item.path, movedFilePath }]
      })

      if (!candidateMeta.length) return 0

      const candidates = (await Promise.all(
        candidateMeta.map(async({ sourcePath, movedFilePath }) => {
          const snapshot = await this.readStoredSnapshot(sourcePath)
          if (!snapshot) return null
          const movedSnapshot: StoredLocalHistorySnapshot = {
            ...snapshot,
            filePath: movedFilePath
          }
          return {
            sourcePath,
            targetPath: this.getSnapshotPath(movedFilePath, movedSnapshot.id),
            snapshot: movedSnapshot
          }
        })
      )).filter((item): item is NonNullable<typeof item> => item !== null)

      if (!candidates.length) return 0

      for (const candidate of candidates) {
        try {
          await access(candidate.targetPath)
          throw new Error(
            `Local History move refused because target snapshot already exists: ${candidate.targetPath}`
          )
        } catch (error) {
          if (!isNotFound(error)) throw error
        }
      }

      const writtenTargets: string[] = []
      try {
        for (const candidate of candidates) {
          await mkdir(path.dirname(candidate.targetPath), { recursive: true })
          await writeFileAtomic(candidate.targetPath, JSON.stringify(candidate.snapshot), {
            encoding: 'utf8'
          })
          writtenTargets.push(candidate.targetPath)
        }
      } catch (error) {
        await Promise.all(
          writtenTargets.map(async(targetPath) => {
            try {
              await this.removeMovedSnapshot(targetPath)
            } catch {
              // Source snapshots are still authoritative because cleanup has
              // not started. Preserve the original write failure.
            }
          })
        )
        throw error
      }

      for (const candidate of candidates) {
        index.set(candidate.targetPath, {
          path: candidate.targetPath,
          entry: toEntry(toPublicSnapshot(candidate.snapshot))
        })
      }

      // Once every target snapshot is durable, the new identity is complete.
      // Old-path cleanup is best-effort: never delete the new copies merely
      // because an old duplicate is temporarily locked or permission denied.
      for (const candidate of candidates) {
        try {
          await this.removeMovedSnapshot(candidate.sourcePath)
          index.delete(candidate.sourcePath)
        } catch {
          // A stale old-path copy is safer than losing the only durable copy.
        }
      }

      return candidates.length
    })
  }

  async prune(): Promise<LocalHistoryPruneResult> {
    return this.withMutation(() => this.pruneInternal())
  }

  private normalizeFilePath(filePath: string): string {
    if (!filePath) throw new Error('Local History requires a document path')
    return canonicalFilePath(filePath)
  }

  private getHistoryDirectory(filePath: string): string {
    return path.join(this.rootPath, pathKey(filePath))
  }

  private getSnapshotPath(filePath: string, id: string): string {
    if (!SNAPSHOT_ID_RE.test(id)) throw new Error('Invalid Local History snapshot id')
    return path.join(this.getHistoryDirectory(filePath), `${id}.json`)
  }

  private async nextSnapshotId(filePath: string): Promise<string> {
    const requested = this.createId()
    if (!SNAPSHOT_ID_RE.test(requested)) throw new Error('Invalid Local History snapshot id')

    try {
      await access(this.getSnapshotPath(filePath, requested))
      return `${requested}-${randomUUID()}`
    } catch (error) {
      if (isNotFound(error)) return requested
      throw error
    }
  }

  private async readStoredSnapshot(
    snapshotPath: string
  ): Promise<StoredLocalHistorySnapshot | null> {
    let raw: string
    try {
      raw = await readFile(snapshotPath, 'utf8')
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }

    try {
      const parsed = JSON.parse(raw) as Partial<StoredLocalHistorySnapshot>
      const id = typeof parsed.id === 'string' ? parsed.id : ''
      const filePath = typeof parsed.filePath === 'string' ? parsed.filePath : ''
      const content = typeof parsed.content === 'string' ? parsed.content : null
      const createdAt = parsed.createdAt
      const size = parsed.size
      const reason = parsed.reason
      if (
        parsed.schemaVersion !== LOCAL_HISTORY_SCHEMA_VERSION ||
        !SNAPSHOT_ID_RE.test(id) ||
        id !== snapshotIdFromPath(snapshotPath) ||
        !filePath ||
        content === null ||
        !Number.isFinite(createdAt) ||
        typeof size !== 'number' ||
        size !== Buffer.byteLength(content, 'utf8') ||
        typeof reason !== 'string' ||
        !LOCAL_HISTORY_REASON_SET.has(reason)
      ) { return null }

      const restoredLabel =
        typeof parsed.label === 'string' &&
        parsed.label.trim().length > 0 &&
        parsed.label.trim().length <= MAX_CHECKPOINT_LABEL_LENGTH
          ? parsed.label.trim()
          : undefined

      return {
        schemaVersion: LOCAL_HISTORY_SCHEMA_VERSION,
        id,
        filePath: canonicalFilePath(filePath),
        createdAt: createdAt as number,
        reason: reason as LocalHistoryReason,
        size,
        content,
        ...(restoredLabel !== undefined ? { label: restoredLabel } : {}),
        ...(typeof parsed.encoding === 'string' ? { encoding: parsed.encoding } : {}),
        ...(typeof parsed.isBom === 'boolean' ? { isBom: parsed.isBom } : {}),
        ...(parsed.lineEnding === 'lf' || parsed.lineEnding === 'crlf'
          ? { lineEnding: parsed.lineEnding }
          : {})
      }
    } catch {
      return null
    }
  }

  private async listAllSnapshots(): Promise<
    Array<{ path: string; snapshot: StoredLocalHistorySnapshot }>
  > {
    let directories
    try {
      directories = await readdir(this.rootPath, { withFileTypes: true })
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }

    const snapshots: Array<{ path: string; snapshot: StoredLocalHistorySnapshot }> = []
    for (const directory of directories) {
      if (!directory.isDirectory()) continue
      const directoryPath = path.join(this.rootPath, directory.name)
      let files
      try {
        files = await readdir(directoryPath, { withFileTypes: true })
      } catch (error) {
        if (isNotFound(error)) continue
        throw error
      }
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.json')) continue
        const snapshotPath = path.join(directoryPath, file.name)
        const snapshot = await this.readStoredSnapshot(snapshotPath)
        if (snapshot) snapshots.push({ path: snapshotPath, snapshot })
      }
    }
    return snapshots
  }

  private async pruneCorruptSnapshots(
    index: Map<string, IndexedSnapshotMetadata>
  ): Promise<LocalHistoryPruneResult> {
    let directories
    try {
      directories = await readdir(this.rootPath, { withFileTypes: true })
    } catch (error) {
      if (isNotFound(error)) return { deleted: 0, reclaimedBytes: 0 }
      throw error
    }

    let deleted = 0
    let reclaimedBytes = 0
    for (const directory of directories) {
      if (!directory.isDirectory()) continue
      const directoryPath = path.join(this.rootPath, directory.name)
      let files
      try {
        files = await readdir(directoryPath, { withFileTypes: true })
      } catch (error) {
        if (isNotFound(error)) continue
        throw error
      }
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.json')) continue
        const snapshotPath = path.join(directoryPath, file.name)
        if (index.has(snapshotPath)) continue
        const snapshot = await this.readStoredSnapshot(snapshotPath)
        if (snapshot !== null) continue
        try {
          const info = await stat(snapshotPath)
          await unlink(snapshotPath)
          deleted += 1
          reclaimedBytes += info.size
        } catch (error) {
          if (!isNotFound(error)) throw error
        }
      }
    }
    return { deleted, reclaimedBytes }
  }

  private async ensureMetadataIndex(): Promise<Map<string, IndexedSnapshotMetadata>> {
    if (this.metadataIndex !== null) return this.metadataIndex
    const all = await this.listAllSnapshots()
    const index = new Map<string, IndexedSnapshotMetadata>()
    for (const item of all) {
      index.set(item.path, { path: item.path, entry: toEntry(toPublicSnapshot(item.snapshot)) })
    }
    this.metadataIndex = index
    return index
  }

  private async pruneInternal(): Promise<LocalHistoryPruneResult> {
    const index = await this.ensureMetadataIndex()
    const all = [...index.values()]
    const deleted = new Set<string>()
    const now = this.now()

    // Dual-pool retention: age and per-file rolling count limits apply only to
    // automatic snapshots so named manual checkpoints are never quietly evicted.
    for (const item of all) {
      if (isManualCheckpoint(item.entry)) continue
      if (now - item.entry.createdAt > this.maxAgeMs) deleted.add(item.path)
    }

    const autoByFile = new Map<string, IndexedSnapshotMetadata[]>()
    for (const item of all) {
      if (deleted.has(item.path) || isManualCheckpoint(item.entry)) continue
      const fileSnapshots = autoByFile.get(item.entry.filePath) ?? []
      fileSnapshots.push(item)
      autoByFile.set(item.entry.filePath, fileSnapshots)
    }
    for (const fileSnapshots of autoByFile.values()) {
      fileSnapshots.sort((left, right) => compareNewestFirst(left.entry, right.entry))
      for (const item of fileSnapshots.slice(this.maxSnapshotsPerFile)) deleted.add(item.path)
    }

    // Reserve byte budget for manual checkpoints first so auto snapshot churn
    // never evicts named checkpoints, while still deleting excess auto history.
    const remaining = all.filter((item) => !deleted.has(item.path))
    const retainedManual = remaining
      .filter((item) => isManualCheckpoint(item.entry))
      .sort((left, right) => compareNewestFirst(left.entry, right.entry))
    const retainedAuto = remaining
      .filter((item) => !isManualCheckpoint(item.entry))
      .sort((left, right) => compareNewestFirst(left.entry, right.entry))

    let totalBytes = 0
    for (const item of [...retainedManual, ...retainedAuto]) {
      if (totalBytes + item.entry.size > this.maxTotalBytes) {
        deleted.add(item.path)
      } else {
        totalBytes += item.entry.size
      }
    }

    let deletedCount = 0
    let reclaimedBytes = 0
    for (const item of all) {
      if (!deleted.has(item.path)) continue
      try {
        await unlink(item.path)
        index.delete(item.path)
        deletedCount += 1
        reclaimedBytes += item.entry.size
      } catch (error) {
        if (!isNotFound(error)) throw error
        index.delete(item.path)
      }
    }

    const corruptPruned = await this.pruneCorruptSnapshots(index)
    return {
      deleted: deletedCount + corruptPruned.deleted,
      reclaimedBytes: reclaimedBytes + corruptPruned.reclaimedBytes
    }
  }

  private withMutation<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationTail.then(operation, operation)
    this.mutationTail = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }
}
