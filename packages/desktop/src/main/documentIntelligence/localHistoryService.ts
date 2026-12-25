import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import iconv from 'iconv-lite'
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
import type { Encoding } from 'common/encoding'
import { ensureExistingTargetWritable, runInDocumentWriteQueue } from '../filesystem'
import { LocalHistoryStore, type LocalHistoryStoreOptions } from './localHistoryStore'

export interface LocalHistoryFileAdapter {
  readFile(filePath: string): Promise<string>
  readFileBuffer?(filePath: string): Promise<Buffer>
  writeFile(filePath: string, content: string | Buffer): Promise<void>
}

export interface LocalHistoryServiceOptions extends LocalHistoryStoreOptions {
  files?: LocalHistoryFileAdapter
  runInWriteQueue?: <T>(pathname: string, task: () => Promise<T>) => Promise<T>
  ensureWritable?: (filePath: string) => Promise<void>
  guessEncoding?: (buffer: Buffer, autoGuessEncoding: boolean) => Encoding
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

export class LocalHistoryEncodingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalHistoryEncodingError'
  }
}

const BOM_BYTES_BY_ENCODING = new Map<string, Buffer>([
  ['utf8', Buffer.from([0xef, 0xbb, 0xbf])],
  ['utf16le', Buffer.from([0xff, 0xfe])],
  ['utf16be', Buffer.from([0xfe, 0xff])]
])

const canonicalBomEncoding = (encoding: string): string => {
  const normalized = encoding.toLowerCase().replace(/[-_]/g, '')
  return normalized === 'utf16' ? 'utf16le' : normalized
}

const hasExpectedBom = (buffer: Buffer, encoding: string): boolean => {
  const expected = BOM_BYTES_BY_ENCODING.get(canonicalBomEncoding(encoding))
  if (!expected) return false
  return buffer.length >= expected.length && buffer.subarray(0, expected.length).equals(expected)
}

const detectLineEnding = (content: string): LocalHistorySnapshot['lineEnding'] => {
  const hasCrlf = /\r\n/.test(content)
  const hasLf = /(^|[^\r])\n/.test(content)
  if (hasCrlf && hasLf) return undefined
  if (hasCrlf) return 'crlf'
  if (hasLf) return 'lf'
  return undefined
}

const normalizeLineEndings = (
  content: string,
  lineEnding: LocalHistorySnapshot['lineEnding']
): string => {
  if (lineEnding === 'crlf') return content.replace(/\r?\n/g, '\r\n')
  if (lineEnding === 'lf') return content.replace(/\r\n/g, '\n')
  return content
}

interface DecodedDocumentState {
  content: string
  encoding: string
  isBom: boolean
  lineEnding?: LocalHistorySnapshot['lineEnding']
  rawBuffer?: Buffer
  rawString?: string
}

const detectTextFormatMetadata = (raw: string): DecodedDocumentState => {
  const isBom = raw.startsWith('\uFEFF')
  const content = isBom ? raw.slice(1) : raw
  return {
    content,
    encoding: 'utf8',
    isBom,
    lineEnding: detectLineEnding(content),
    rawString: raw
  }
}

const detectBomEncoding = (buffer: Buffer): Encoding | null => {
  for (const [encoding, bom] of BOM_BYTES_BY_ENCODING) {
    if (buffer.length >= bom.length && buffer.subarray(0, bom.length).equals(bom)) {
      return { encoding, isBom: true }
    }
  }
  return null
}

const isLikelyUtf8 = (buffer: Buffer): boolean => {
  if (buffer.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    return true
  } catch {
    return false
  }
}

const detectEncodingForRollback = async(
  rawBuffer: Buffer,
  filePath: string,
  injectedGuessEncoding?: (buffer: Buffer, autoGuessEncoding: boolean) => Encoding
): Promise<Encoding> => {
  // Handle BOM and strict UTF-8 in pure JS so importing LocalHistoryService
  // never eagerly pulls the native `ced` addon on environments without it.
  const bom = detectBomEncoding(rawBuffer)
  if (bom) return bom
  if (isLikelyUtf8(rawBuffer)) return { encoding: 'utf8', isBom: false }

  try {
    if (injectedGuessEncoding) {
      return injectedGuessEncoding(rawBuffer, true)
    }
    const { guessEncoding } = await import('../filesystem/encoding')
    return guessEncoding(rawBuffer, true)
  } catch {
    // Fail closed when real encoding detection (`ced`) is unavailable so
    // non-UTF-8 bytes are never decoded lossily and overwritten on disk.
    throw new LocalHistoryRollbackUnavailableError(filePath)
  }
}

const decodeBufferForRollback = async(
  rawBuffer: Buffer,
  filePath: string,
  injectedGuessEncoding?: (buffer: Buffer, autoGuessEncoding: boolean) => Encoding
): Promise<DecodedDocumentState> => {
  const detected = await detectEncodingForRollback(rawBuffer, filePath, injectedGuessEncoding)
  const encoding = detected.encoding
  const isBom = Boolean(detected.isBom)
  if (!iconv.encodingExists(encoding)) {
    throw new LocalHistoryRollbackUnavailableError(filePath)
  }
  const canonicalEnc = canonicalBomEncoding(encoding)
  if (rawBuffer.includes(0) && !canonicalEnc.startsWith('utf16') && !canonicalEnc.startsWith('utf32')) {
    throw new LocalHistoryRollbackUnavailableError(filePath)
  }
  const content = iconv.decode(rawBuffer, encoding, { stripBOM: isBom })
  const reencoded = iconv.encode(content, encoding, { addBOM: isBom })
  if (!reencoded.equals(rawBuffer)) {
    throw new LocalHistoryRollbackUnavailableError(filePath)
  }
  return {
    content,
    encoding,
    isBom,
    lineEnding: detectLineEnding(content),
    rawBuffer
  }
}

interface EncodedSnapshotResult {
  buffer: Buffer
  encoding: string
  isBom: boolean
  lineEnding?: LocalHistorySnapshot['lineEnding']
}

const encodeSnapshotForRestore = (snapshot: LocalHistorySnapshot): EncodedSnapshotResult => {
  const encoding = snapshot.encoding === undefined ? 'utf8' : snapshot.encoding.trim()
  if (!encoding || !iconv.encodingExists(encoding)) {
    throw new LocalHistoryEncodingError(
      `Local History restore refused because encoding is unsupported: ${snapshot.encoding ?? ''}`
    )
  }
  const isBom = Boolean(snapshot.isBom)
  const normalized = normalizeLineEndings(snapshot.content, snapshot.lineEnding)
  const buffer = iconv.encode(normalized, encoding, { addBOM: isBom })
  if (isBom && !hasExpectedBom(buffer, encoding)) {
    throw new LocalHistoryEncodingError(
      `Local History restore refused because BOM is unsupported for encoding: ${encoding}`
    )
  }
  const roundTripped = iconv.decode(buffer, encoding, { stripBOM: isBom })
  if (roundTripped !== normalized) {
    throw new LocalHistoryEncodingError(
      `Local History restore refused because snapshot content cannot be encoded losslessly in ${encoding}`
    )
  }
  return {
    buffer,
    encoding,
    isBom,
    lineEnding: snapshot.lineEnding ?? detectLineEnding(normalized)
  }
}

const defaultFiles: LocalHistoryFileAdapter = {
  readFile: (filePath) => readFile(filePath, 'utf8'),
  readFileBuffer: (filePath) => readFile(filePath),
  writeFile: async(filePath, content) => {
    await ensureExistingTargetWritable(filePath)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFileAtomic(
      filePath,
      content,
      Buffer.isBuffer(content) ? { encoding: undefined } : { encoding: 'utf8' }
    )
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
  private readonly runInWriteQueue: <T>(pathname: string, task: () => Promise<T>) => Promise<T>
  private readonly ensureWritable: (filePath: string) => Promise<void>
  private readonly guessEncodingFn?: (buffer: Buffer, autoGuessEncoding: boolean) => Encoding
  private readonly onBeforeRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
  private readonly onAfterRestoreWrite?: (filePath: string, content: string) => void | Promise<void>

  constructor(options: LocalHistoryServiceOptions) {
    this.store = new LocalHistoryStore(options)
    this.files = options.files ?? defaultFiles
    this.runInWriteQueue = options.runInWriteQueue ?? runInDocumentWriteQueue
    this.ensureWritable = options.ensureWritable ?? ensureExistingTargetWritable
    this.guessEncodingFn = options.guessEncoding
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
    expectedIsBom?: boolean
    onBeforeRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
    onAfterRestoreWrite?: (filePath: string, content: string) => void | Promise<void>
  }): Promise<LocalHistorySnapshot> {
    return this.runInWriteQueue(request.filePath, async() => {
      if (
        documentEncryptionSessions.isEncryptedPath(request.filePath) ||
        (await isEncryptedFileOnDisk(request.filePath))
      ) {
        throw new EncryptedDocumentHistoryBlockedError(request.filePath)
      }
      const snapshot = await this.store.read(request.filePath, request.id)
      if (!snapshot) throw new LocalHistorySnapshotNotFoundError(request.filePath, request.id)

      // BL-058: refuse read-only targets before creating rollback snapshots or writing.
      await this.ensureWritable(request.filePath)

      // Validate target snapshot encoding losslessly before touching disk or history.
      const encoded = encodeSnapshotForRestore(snapshot)
      const encodedSnapshot = encoded.buffer

      const readFileBuffer = this.files.readFileBuffer?.bind(this.files)
      const initial = readFileBuffer
        ? await decodeBufferForRollback(
          await readFileBuffer(request.filePath),
          request.filePath,
          this.guessEncodingFn
        )
        : detectTextFormatMetadata(await this.files.readFile(request.filePath))

      if (request.expectedIsBom !== undefined && initial.isBom !== request.expectedIsBom) {
        throw new StaleLocalHistoryRestoreError(request.filePath)
      }
      const comparableCurrent =
        readFileBuffer || request.expectedIsBom !== undefined
          ? initial.content
          : (initial.rawString ?? initial.content)
      if (
        request.expectedCurrentContent !== undefined &&
        comparableCurrent !== request.expectedCurrentContent
      ) {
        throw new StaleLocalHistoryRestoreError(request.filePath)
      }

      const needsRollback = initial.rawBuffer
        ? !initial.rawBuffer.equals(encodedSnapshot)
        : comparableCurrent !== snapshot.content
      if (needsRollback) {
        const rollback = await this.store.save({
          filePath: request.filePath,
          content: initial.content,
          reason: 'before-restore',
          encoding: initial.encoding,
          isBom: initial.isBom,
          ...(initial.lineEnding ? { lineEnding: initial.lineEnding } : {})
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

      // Re-verify encryption, writability, and unchanged disk state right before
      // writing so concurrent mutations during async snapshot/hook steps cannot be clobbered.
      if (
        documentEncryptionSessions.isEncryptedPath(request.filePath) ||
        (await isEncryptedFileOnDisk(request.filePath))
      ) {
        throw new EncryptedDocumentHistoryBlockedError(request.filePath)
      }
      await this.ensureWritable(request.filePath)
      if (readFileBuffer && initial.rawBuffer) {
        const latestBuffer = await readFileBuffer(request.filePath)
        if (!latestBuffer.equals(initial.rawBuffer)) {
          throw new StaleLocalHistoryRestoreError(request.filePath)
        }
      } else {
        const latestRaw = await this.files.readFile(request.filePath)
        if (latestRaw !== initial.rawString) {
          throw new StaleLocalHistoryRestoreError(request.filePath)
        }
      }

      await this.files.writeFile(request.filePath, encodedSnapshot)

      const afterWrite = request.onAfterRestoreWrite ?? this.onAfterRestoreWrite
      if (afterWrite) {
        await afterWrite(request.filePath, snapshot.content)
      }

      const resolvedSnapshot: LocalHistorySnapshot = {
        ...snapshot,
        encoding: encoded.encoding,
        isBom: encoded.isBom
      }
      if (encoded.lineEnding) {
        resolvedSnapshot.lineEnding = encoded.lineEnding
      } else {
        delete resolvedSnapshot.lineEnding
      }
      return resolvedSnapshot
    })
  }
}
