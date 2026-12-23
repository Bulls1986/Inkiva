import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'

import type {
  LocalHistoryCreateRequest,
  LocalHistoryEntry,
  LocalHistoryPruneResult,
  LocalHistoryRenameRequest,
  LocalHistorySnapshot,
  MoveHistoryPathRequest
} from '@shared/types/documentIntelligence'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { LocalHistoryStore, type LocalHistoryStoreOptions } from './localHistoryStore'

export interface LocalHistoryFileAdapter {
  readFile(filePath: string): Promise<string>
  writeFile(filePath: string, content: string | Buffer): Promise<void>
}

export interface LocalHistoryServiceOptions extends LocalHistoryStoreOptions {
  files?: LocalHistoryFileAdapter
  onBeforeRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
  onAfterRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
}

export class LocalHistorySnapshotNotFoundError extends Error {
  constructor(filePath: string, id: string) {
    super(`Local History snapshot not found: ${filePath} (${id})`)
    this.name = 'LocalHistorySnapshotNotFoundError'
  }
}

export class StaleLocalHistoryRestoreError extends Error {
  constructor(filePath: string) {
    super(
      `The Markdown file changed while Local History restore was awaiting confirmation: ${filePath}`
    )
    this.name = 'StaleLocalHistoryRestoreError'
  }
}

export class LocalHistoryRollbackUnavailableError extends Error {
  constructor(filePath: string) {
    super(`Local History restore refused because no retained rollback snapshot is available: ${filePath}`)
    this.name = 'LocalHistoryRollbackUnavailableError'
  }
}

export class EncryptedDocumentHistoryBlockedError extends Error {
  constructor(filePath: string) {
    super(`Local History snapshots are blocked for encrypted documents: ${filePath}`)
    this.name = 'EncryptedDocumentHistoryBlockedError'
  }
}

const normalizeLineEndings = (
  content: string,
  lineEnding: LocalHistorySnapshot['lineEnding']
): string => {
  if (lineEnding === 'crlf') return content.replace(/\r?\n/g, '\r\n')
  if (lineEnding === 'lf') return content.replace(/\r\n/g, '\n')
  return content
}

const detectTextFormatMetadata = (raw: string): {
  content: string
  encoding: string
  isBom: boolean
  lineEnding?: LocalHistorySnapshot['lineEnding']
} => {
  const isBom = raw.startsWith('\uFEFF')
  const content = isBom ? raw.slice(1) : raw
  const lineEnding: LocalHistorySnapshot['lineEnding'] = /\r\n/.test(content)
    ? 'crlf'
    : /\n/.test(content)
      ? 'lf'
      : undefined
  return { content, encoding: 'utf8', isBom, lineEnding }
}

const encodeSnapshotForRestore = (snapshot: LocalHistorySnapshot): Buffer => {
  const normalized = normalizeLineEndings(snapshot.content, snapshot.lineEnding)
  const body = Buffer.from(normalized, 'utf8')
  if (snapshot.encoding === 'utf8' && snapshot.isBom) {
    return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body])
  }
  return body
}

const defaultFiles: LocalHistoryFileAdapter = {
  readFile: (filePath) => readFile(filePath, 'utf8'),
  writeFile: async(filePath, content) => {
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFileAtomic(filePath, content, { encoding: 'utf8' })
  }
}

/**
 * Application-facing Local History service. Snapshot retention belongs to the
 * store; restore is guarded by an optional expected-current-content check so a
 * stale preview cannot overwrite a newer edit silently.
 */
export class LocalHistoryService {
  readonly store: LocalHistoryStore
  private readonly files: LocalHistoryFileAdapter
  private readonly onBeforeRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
  private readonly onAfterRestoreWrite?: (filePath: string, content: string) => void | Promise<void>

  constructor(options: LocalHistoryServiceOptions) {
    this.store = new LocalHistoryStore(options)
    this.files = options.files ?? defaultFiles
    this.onBeforeRestoreWrite = options.onBeforeRestoreWrite
    this.onAfterRestoreWrite = options.onAfterRestoreWrite
  }

  async createSnapshot(request: LocalHistoryCreateRequest): Promise<LocalHistoryEntry> {
    if (
      request.isEncrypted ||
      isEncryptedDocumentContent(request.content) ||
      documentEncryptionSessions.isEncryptedPath(request.filePath) ||
      (await isEncryptedFileOnDisk(request.filePath))
    ) {
      throw new EncryptedDocumentHistoryBlockedError(request.filePath)
    }
    return this.store.save(request)
  }

  listSnapshots(filePath: string): Promise<LocalHistoryEntry[]> {
    return this.store.list(filePath)
  }

  getSnapshot(filePath: string, id: string): Promise<LocalHistorySnapshot | null> {
    return this.store.read(filePath, id)
  }

  deleteSnapshot(filePath: string, id: string): Promise<boolean> {
    return this.store.delete(filePath, id)
  }

  async renameSnapshot(request: LocalHistoryRenameRequest): Promise<LocalHistoryEntry> {
    const entry = await this.store.rename(request.filePath, request.id, request.label)
    if (!entry) throw new LocalHistorySnapshotNotFoundError(request.filePath, request.id)
    return entry
  }

  movePath(request: MoveHistoryPathRequest): Promise<number> {
    return this.store.movePath(request.fromPath, request.toPath, request.pathKind ?? 'file')
  }

  prune(): Promise<LocalHistoryPruneResult> {
    return this.store.prune()
  }

  async restoreSnapshot(request: {
    filePath: string
    id: string
    expectedCurrentContent?: string
    onBeforeRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
    onAfterRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
  }): Promise<LocalHistorySnapshot> {
    if (
      documentEncryptionSessions.isEncryptedPath(request.filePath) ||
      (await isEncryptedFileOnDisk(request.filePath))
    ) {
      throw new EncryptedDocumentHistoryBlockedError(request.filePath)
    }
    const snapshot = await this.store.read(request.filePath, request.id)
    if (!snapshot) throw new LocalHistorySnapshotNotFoundError(request.filePath, request.id)

    const current = await this.files.readFile(request.filePath)
    if (
      request.expectedCurrentContent !== undefined &&
      current !== request.expectedCurrentContent
    ) {
      throw new StaleLocalHistoryRestoreError(request.filePath)
    }

    if (current !== snapshot.content) {
      const detected = detectTextFormatMetadata(current)
      const rollback = await this.store.save({
        filePath: request.filePath,
        content: detected.content,
        reason: 'before-restore',
        encoding: detected.encoding,
        isBom: detected.isBom,
        ...(detected.lineEnding ? { lineEnding: detected.lineEnding } : {})
      })
      const retainedRollback = await this.store.read(request.filePath, rollback.id)
      if (!retainedRollback) {
        throw new LocalHistoryRollbackUnavailableError(request.filePath)
      }
    }

    const beforeWrite = request.onBeforeRestoreWrite ?? this.onBeforeRestoreWrite
    if (beforeWrite) {
      await beforeWrite(request.filePath, snapshot.content)
    }

    await this.files.writeFile(request.filePath, encodeSnapshotForRestore(snapshot))

    const afterWrite = request.onAfterRestoreWrite ?? this.onAfterRestoreWrite
    if (afterWrite) {
      await afterWrite(request.filePath, snapshot.content)
    }

    return snapshot
  }
}
