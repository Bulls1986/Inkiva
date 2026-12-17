import { createHmac, createSecretKey, randomBytes, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import {
  computeReferenceFingerprints,
  matchImageReferences,
  type DigestFn,
  type ImageReferenceInput,
  type StoredImageMatchCandidate
} from '@shared/pdf/imageReferenceMatcher'

export interface ImageDimensionRecordInput {
  origin: 'editor' | 'pdf'
  occurrenceKey?: string
  syntaxKind: ImageReferenceInput['syntaxKind']
  rawSrc: string
  sourceIdentity: string
  refLabel?: string
  declaredWidth?: string | number | null
  declaredHeight?: string | number | null
  blockContainerKind: string
  prevContext: string
  nextContext: string
  naturalWidth: number
  naturalHeight: number
  lastBoxWidth?: number
  lastBoxHeight?: number
  layoutSignature?: string
}

export interface ResolvedImageDimension {
  naturalWidth: number
  naturalHeight: number
  origin: 'editor' | 'pdf'
  lastBoxWidth?: number
  lastBoxHeight?: number
  layoutSignature?: string
}

interface StoredDocumentDimensions {
  docKey: string
  snapshotDigest: string | null
  lastUsedAt: number
  entries: StoredImageMatchCandidate[]
}

interface DimensionStoreFile {
  version: number
  documents: Record<string, StoredDocumentDimensions>
}

export interface PdfImageDimensionStoreOptions {
  storePath: string
  keyPath: string
  debounceMs?: number
  maxEntriesPerDoc?: number
  maxTotalEntries?: number
  maxFileBytes?: number
  writeFileAtomic?: (filePath: string, data: string) => Promise<void>
  now?: () => number
}

const STORE_VERSION = 1
const DEFAULT_DEBOUNCE_MS = 600
const DEFAULT_MAX_PER_DOC = 200
const DEFAULT_MAX_TOTAL = 5000
const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024
export const DEFAULT_QUIT_BUDGET_MS = 1500
const KEY_BYTE_LENGTH = 32

const emptyStore = (): DimensionStoreFile => ({ version: STORE_VERSION, documents: {} })

const parseStore = (raw: string): DimensionStoreFile => {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return emptyStore()
    const candidate = parsed as Partial<DimensionStoreFile>
    if (candidate.version !== STORE_VERSION || !candidate.documents || typeof candidate.documents !== 'object') {
      return emptyStore()
    }
    const documents: Record<string, StoredDocumentDimensions> = {}
    for (const [docKey, doc] of Object.entries(candidate.documents)) {
      if (!doc || typeof doc !== 'object' || !Array.isArray(doc.entries)) continue
      documents[docKey] = {
        docKey,
        snapshotDigest: typeof doc.snapshotDigest === 'string' ? doc.snapshotDigest : null,
        lastUsedAt: typeof doc.lastUsedAt === 'number' ? doc.lastUsedAt : 0,
        entries: doc.entries.filter(
          (e): e is StoredImageMatchCandidate =>
            !!e &&
            typeof e === 'object' &&
            typeof e.fullFingerprint === 'string' &&
            typeof e.naturalWidth === 'number' &&
            e.naturalWidth > 0 &&
            typeof e.naturalHeight === 'number' &&
            e.naturalHeight > 0
        )
      }
    }
    return { version: STORE_VERSION, documents }
  } catch {
    return emptyStore()
  }
}

/**
 * Bounded persistent image dimension store for P6/P7 (C-03, C-09, C-10).
 *
 * - Never calls `safeStorage` (uses a `0o600` random 32B installation key file).
 * - Stores only keyed HMAC-SHA256 digests + structural dimensions/box metadata
 *   (zero raw paths, full URLs, inline base64, or document text).
 * - Documents with `docIdentity === null` stay strictly ephemeral in RAM.
 * - Runtime persistence uses debounced serialized async `writeFileAtomic`
 *   (no `writeFileSync`) and evicts LRU entries down to 90% watermarks.
 */
export class PdfImageDimensionStore {
  private readonly storePath: string
  private readonly keyPath: string
  private readonly debounceMs: number
  private readonly maxEntriesPerDoc: number
  private readonly maxTotalEntries: number
  private readonly maxFileBytes: number
  private readonly writeAtomic: (filePath: string, data: string) => Promise<void>
  private readonly now: () => number

  private keyBytes: Buffer | null = null
  private secretKey: KeyObject | null = null
  private keyNeedsPersist = false
  private digestFn: DigestFn | null = null
  private readonly digestCache = new Map<string, string>()
  private store: DimensionStoreFile | null = null
  private loadPromise: Promise<void> | null = null
  private readonly ephemeral = new Map<string, StoredDocumentDimensions>()
  private dirty = false
  private writeGeneration = 0
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private writeChain: Promise<void> = Promise.resolve()
  private disposed = false
  private seq = 0

  constructor(options: PdfImageDimensionStoreOptions) {
    this.storePath = options.storePath
    this.keyPath = options.keyPath
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this.maxEntriesPerDoc = options.maxEntriesPerDoc ?? DEFAULT_MAX_PER_DOC
    this.maxTotalEntries = options.maxTotalEntries ?? DEFAULT_MAX_TOTAL
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    this.writeAtomic =
      options.writeFileAtomic ??
      (async(filePath: string, data: string) => {
        await fs.mkdir(path.dirname(filePath), { recursive: true })
        await writeFileAtomic(filePath, data, { encoding: 'utf8', mode: 0o600 })
      })
    this.now = options.now ?? (() => Date.now())
  }

  private ensureKey(): Buffer {
    if (this.keyBytes) return this.keyBytes
    try {
      const existing = readFileSync(this.keyPath)
      if (existing.byteLength === KEY_BYTE_LENGTH) {
        this.keyBytes = existing
        return existing
      }
    } catch {
      // Missing or unreadable key file: generate a new random 32B secret in memory
      // and persist it asynchronously inside the atomic write pipeline.
    }
    const generated = randomBytes(KEY_BYTE_LENGTH)
    this.keyBytes = generated
    this.keyNeedsPersist = true
    return generated
  }

  private getDigest(): DigestFn {
    if (!this.digestFn) {
      const key = this.ensureKey()
      this.secretKey = createSecretKey(key)
      const secret = this.secretKey
      const cache = this.digestCache
      this.digestFn = (value: string) => {
        const hit = cache.get(value)
        if (hit) return hit
        const mac = createHmac('sha256', secret).update(value).digest('hex')
        if (cache.size > 4096) cache.clear()
        cache.set(value, mac)
        return mac
      }
    }
    return this.digestFn
  }

  private ensureLoadedSyncOrEmpty(): DimensionStoreFile {
    if (this.store) return this.store
    try {
      const raw = readFileSync(this.storePath, 'utf8')
      this.store = parseStore(raw)
    } catch {
      this.store = emptyStore()
    }
    return this.store
  }

  private async ensureLoadedAsync(): Promise<DimensionStoreFile> {
    if (!this.loadPromise) {
      this.loadPromise = (async() => {
        if (this.store) return
        try {
          const raw = await fs.readFile(this.storePath, 'utf8')
          if (!this.store) this.store = parseStore(raw)
        } catch {
          if (!this.store) this.store = emptyStore()
        }
      })()
    }
    await this.loadPromise
    return this.store ?? emptyStore()
  }

  record(input: {
    docIdentity: string | null
    ephemeralDocId?: string
    snapshotHash?: string | null
    entry: ImageDimensionRecordInput
  }): void {
    const { entry } = input
    if (!(entry.naturalWidth > 0 && entry.naturalHeight > 0)) return

    const digest = this.getDigest()
    const fp = computeReferenceFingerprints(entry, digest)
    const timestamp = this.now()
    const storedEntry: StoredImageMatchCandidate & { occurrenceKey?: string } = {
      entryId: 'dim-' + (++this.seq),
      occurrenceKey: entry.occurrenceKey,
      origin: entry.origin,
      sourceDigest: fp.sourceDigest,
      rawSrcDigest: fp.rawSrcDigest,
      syntaxKind: fp.syntaxKind,
      refLabelDigest: fp.refLabelDigest,
      declDigest: fp.declDigest,
      blockContainerKind: fp.blockContainerKind,
      prevContextDigest: fp.prevContextDigest,
      nextContextDigest: fp.nextContextDigest,
      fullFingerprint: fp.fullFingerprint,
      naturalWidth: entry.naturalWidth,
      naturalHeight: entry.naturalHeight,
      lastBoxWidth: entry.lastBoxWidth,
      lastBoxHeight: entry.lastBoxHeight,
      layoutSignature: entry.layoutSignature,
      lastUsedAt: timestamp
    }

    if (!input.docIdentity) {
      const eKey = input.ephemeralDocId ?? 'ephemeral'
      const doc = this.ephemeral.get(eKey) ?? {
        docKey: eKey,
        snapshotDigest: null,
        lastUsedAt: timestamp,
        entries: []
      }
      doc.snapshotDigest = input.snapshotHash ? digest(`snap:${input.snapshotHash}`) : doc.snapshotDigest
      doc.lastUsedAt = timestamp
      this.upsertDocEntry(doc, storedEntry)
      this.ephemeral.set(eKey, doc)
      return
    }

    const store = this.ensureLoadedSyncOrEmpty()
    const docKey = digest(`doc:${input.docIdentity}`)
    const doc = store.documents[docKey] ?? {
      docKey,
      snapshotDigest: null,
      lastUsedAt: timestamp,
      entries: []
    }
    if (input.snapshotHash !== undefined) {
      doc.snapshotDigest = input.snapshotHash ? digest(`snap:${input.snapshotHash}`) : null
    }
    doc.lastUsedAt = timestamp
    this.upsertDocEntry(doc, storedEntry)
    store.documents[docKey] = doc

    this.enforceLimits(store)
    this.dirty = true
    this.writeGeneration += 1
    this.scheduleSave()
  }

  private upsertDocEntry(
    doc: StoredDocumentDimensions,
    next: StoredImageMatchCandidate & { occurrenceKey?: string }
  ): void {
    // Merge the same reference slot/fingerprint when it only differs by origin
    // (editor evidence may precede PDF confirmation, PDF is stronger). Keep
    // distinct occurrences apart without occurrenceKey so true duplicate
    // references still preserve degree > 1 ambiguity checks (F-04 / F-07).
    let existingIdx = next.occurrenceKey
      ? doc.entries.findIndex((e) =>
        (e as StoredImageMatchCandidate & { occurrenceKey?: string }).occurrenceKey ===
          next.occurrenceKey
      )
      : -1
    if (existingIdx === -1) {
      existingIdx = doc.entries.findIndex((e) =>
        e.origin !== next.origin &&
        e.fullFingerprint === next.fullFingerprint &&
        e.sourceDigest === next.sourceDigest &&
        e.rawSrcDigest === next.rawSrcDigest
      )
    }
    if (existingIdx !== -1) {
      const existing = doc.entries[existingIdx]
      if (
        existing.origin === 'pdf' &&
        next.origin === 'editor' &&
        existing.fullFingerprint === next.fullFingerprint &&
        existing.sourceDigest === next.sourceDigest &&
        existing.rawSrcDigest === next.rawSrcDigest
      ) {
        doc.entries[existingIdx] = {
          ...existing,
          lastUsedAt: Math.max(existing.lastUsedAt, next.lastUsedAt)
        }
      } else {
        doc.entries[existingIdx] = next
      }
    } else {
      doc.entries.push(next)
    }

    if (doc.entries.length > this.maxEntriesPerDoc) {
      const target = Math.max(1, Math.floor(this.maxEntriesPerDoc * 0.9))
      doc.entries.sort((a, b) => a.lastUsedAt - b.lastUsedAt)
      doc.entries = doc.entries.slice(doc.entries.length - target)
    }
  }

  private enforceLimits(store: DimensionStoreFile): void {
    const countTotal = () =>
      Object.values(store.documents).reduce((sum, doc) => sum + doc.entries.length, 0)

    if (countTotal() > this.maxTotalEntries) {
      const target = Math.max(1, Math.floor(this.maxTotalEntries * 0.9))
      this.evictGloballyToEntryCount(store, target)
    }
  }

  private evictGloballyToEntryCount(store: DimensionStoreFile, targetCount: number): void {
    const all: Array<{ docKey: string, entryId: string, lastUsedAt: number }> = []
    for (const [docKey, doc] of Object.entries(store.documents)) {
      for (const entry of doc.entries) {
        all.push({ docKey, entryId: entry.entryId, lastUsedAt: entry.lastUsedAt })
      }
    }
    if (all.length <= targetCount) return
    all.sort((a, b) => a.lastUsedAt - b.lastUsedAt)
    const removeCount = all.length - targetCount
    const toRemoveByDoc = new Map<string, Set<string>>()
    for (let i = 0; i < removeCount; i += 1) {
      const item = all[i]
      const set = toRemoveByDoc.get(item.docKey) ?? new Set<string>()
      set.add(item.entryId)
      toRemoveByDoc.set(item.docKey, set)
    }
    for (const [docKey, ids] of toRemoveByDoc) {
      const doc = store.documents[docKey]
      if (!doc) continue
      doc.entries = doc.entries.filter((e) => !ids.has(e.entryId))
      if (doc.entries.length === 0) {
        delete store.documents[docKey]
      }
    }
  }

  async resolveForDocument(input: {
    docIdentity: string | null
    ephemeralDocId?: string
    snapshotHash?: string | null
    refs: ImageReferenceInput[]
  }): Promise<Array<ResolvedImageDimension | null>> {
    const digest = this.getDigest()
    let doc: StoredDocumentDimensions | undefined
    if (!input.docIdentity) {
      doc = this.ephemeral.get(input.ephemeralDocId ?? 'ephemeral')
    } else {
      const store = await this.ensureLoadedAsync()
      const docKey = digest(`doc:${input.docIdentity}`)
      doc = store.documents[docKey]
    }
    if (!doc || doc.entries.length === 0) {
      return input.refs.map(() => null)
    }

    const currentSnapDigest = input.snapshotHash ? digest(`snap:${input.snapshotHash}`) : null
    const snapshotMatches =
      currentSnapDigest !== null &&
      doc.snapshotDigest !== null &&
      currentSnapDigest === doc.snapshotDigest

    const matched = matchImageReferences(input.refs, doc.entries, digest, { snapshotMatches })
    const now = this.now()
    let touched = false
    const out = matched.map((entry) => {
      if (!entry) return null
      entry.lastUsedAt = now
      touched = true
      return {
        naturalWidth: entry.naturalWidth,
        naturalHeight: entry.naturalHeight,
        origin: entry.origin,
        lastBoxWidth: entry.lastBoxWidth,
        lastBoxHeight: entry.lastBoxHeight,
        layoutSignature: entry.layoutSignature
      }
    })
    if (touched && input.docIdentity) {
      doc.lastUsedAt = now
      this.dirty = true
      this.writeGeneration += 1
      this.scheduleSave()
    }
    return out
  }

  async rekey(previousIdentity: string, nextIdentity: string): Promise<boolean> {
    if (!previousIdentity || !nextIdentity || previousIdentity === nextIdentity) return false
    const store = await this.ensureLoadedAsync()
    if (Object.keys(store.documents).length === 0) return false
    const digest = this.getDigest()
    const prevKey = digest(`doc:${previousIdentity}`)
    const nextKey = digest(`doc:${nextIdentity}`)
    const prevDoc = store.documents[prevKey]
    if (!prevDoc) return false
    delete store.documents[prevKey]
    prevDoc.docKey = nextKey
    prevDoc.lastUsedAt = this.now()
    store.documents[nextKey] = prevDoc
    this.dirty = true
    this.writeGeneration += 1
    this.scheduleSave()
    return true
  }

  stats(): { docCount: number, totalEntries: number } {
    const store = this.ensureLoadedSyncOrEmpty()
    const docs = Object.values(store.documents)
    return {
      docCount: docs.length,
      totalEntries: docs.reduce((sum, doc) => sum + doc.entries.length, 0)
    }
  }

  private scheduleSave(): void {
    if (this.disposed) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.enqueuePersist()
    }, this.debounceMs)
  }

  private serializeBounded(store: DimensionStoreFile): string {
    let json = JSON.stringify(store)
    const targetBytes = Math.max(1024, Math.floor(this.maxFileBytes * 0.9))
    while (Buffer.byteLength(json, 'utf8') > this.maxFileBytes) {
      const currentTotal = Object.values(store.documents).reduce((s, d) => s + d.entries.length, 0)
      if (currentTotal === 0) break
      const ratio = targetBytes / Math.max(1, Buffer.byteLength(json, 'utf8'))
      const nextCount = Math.max(0, Math.min(currentTotal - 1, Math.floor(currentTotal * ratio)))
      this.evictGloballyToEntryCount(store, nextCount)
      json = JSON.stringify(store)
    }
    return json
  }

  private enqueuePersist(): Promise<void> {
    const run = this.writeChain.then(() => this.runPersist())
    this.writeChain = run.catch(() => {})
    return run
  }

  private runPersist(): Promise<void> {
    if (!this.dirty && !this.keyNeedsPersist) return Promise.resolve()
    return (async() => {
      if (this.keyNeedsPersist) {
        const key = this.ensureKey()
        await fs.mkdir(path.dirname(this.keyPath), { recursive: true })
        await writeFileAtomic(this.keyPath, key, { mode: 0o600 })
        this.keyNeedsPersist = false
      }
      if (!this.dirty) return
      const generation = this.writeGeneration
      const store = await this.ensureLoadedAsync()
      this.enforceLimits(store)
      const json = this.serializeBounded(store)
      try {
        await this.writeAtomic(this.storePath, json)
        if (this.writeGeneration === generation) {
          this.dirty = false
        }
      } catch (error) {
        this.dirty = true
        throw error
      }
    })()
  }

  /**
   * Flush pending debounced writes within a bounded exit budget (<= 1500ms).
   * Returns true if persistence finished successfully inside the budget,
   * false on timeout or write failure (PR-A-Q6).
   */
  async flush(budgetMs = DEFAULT_QUIT_BUDGET_MS): Promise<boolean> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    return flushShutdownWithBudget([
      async() => {
        await this.enqueuePersist()
        while (this.dirty || this.keyNeedsPersist) {
          await this.enqueuePersist()
        }
      }
    ], budgetMs)
  }

  dispose(): void {
    this.disposed = true
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }
}

/**
 * Run shutdown flush tasks in parallel against a single shared budget (C-10).
 * Never extends shutdown beyond `budgetMs` even if one task stalls.
 */
export const flushShutdownWithBudget = async(
  tasks: Array<() => Promise<unknown>>,
  budgetMs = DEFAULT_QUIT_BUDGET_MS
): Promise<boolean> => {
  if (tasks.length === 0) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  let completed = false
  const all = Promise.allSettled(
    tasks.map((task) => {
      try {
        return Promise.resolve(task())
      } catch (err) {
        return Promise.reject(err)
      }
    })
  ).then((results) => {
    // PR-A-Q6: a rejected task (e.g. failed disk write) must count as
    // incomplete, so flush() reports false instead of a silent success.
    completed = results.every((r) => r.status === 'fulfilled')
  })
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs)
  })
  try {
    await Promise.race([all, timeout])
    return completed
  } finally {
    if (timer) clearTimeout(timer)
  }
}
