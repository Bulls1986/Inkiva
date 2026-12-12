import { promises as fs, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'

export interface SidecarMetadataEntry {
  updatedAt: number
}

export interface SidecarMetadataStoreDeps<TEntry extends SidecarMetadataEntry> {
  filePath: string
  version?: number
  maxEntries?: number
  readFile(filePath: string): Promise<string>
  writeFile(filePath: string, text: string): Promise<void>
  now?: () => number
  validateEntry?: (value: unknown) => value is TEntry
  cloneEntry?: (entry: TEntry) => TEntry
  sync?: {
    readFile(filePath: string): string
    writeFile(filePath: string, text: string): void
  }
}

interface StoreFile<TEntry extends SidecarMetadataEntry> {
  version: number
  documents: Record<string, TEntry>
}

const DEFAULT_STORE_VERSION = 1
const DEFAULT_MAX_ENTRIES = 2000

const defaultClone = <TEntry>(entry: TEntry): TEntry =>
  JSON.parse(JSON.stringify(entry)) as TEntry

const isValidBaseEntry = (value: unknown): value is SidecarMetadataEntry =>
  Boolean(value) &&
  typeof value === 'object' &&
  typeof (value as Record<string, unknown>).updatedAt === 'number'

export class SidecarMetadataStore<TEntry extends SidecarMetadataEntry> {
  private readonly deps: SidecarMetadataStoreDeps<TEntry>
  private readonly version: number
  private readonly maxEntries: number
  private readonly clone: (entry: TEntry) => TEntry
  private queue: Promise<unknown> = Promise.resolve()
  private cachedStore: StoreFile<TEntry> | null = null

  constructor(deps: SidecarMetadataStoreDeps<TEntry>) {
    this.deps = deps
    this.version = deps.version ?? DEFAULT_STORE_VERSION
    this.maxEntries = Math.max(1, deps.maxEntries ?? DEFAULT_MAX_ENTRIES)
    this.clone = deps.cloneEntry ?? defaultClone
  }

  async get(key: string): Promise<TEntry | null> {
    if (!key) return null
    const store = await this.readStore()
    const entry = store.documents[key]
    return entry ? this.clone(entry) : null
  }

  async set(key: string, entry: TEntry): Promise<void> {
    if (!key) return
    await this.mutate((documents) => {
      // Delete before re-inserting so recently updated entries move to the tail.
      documents.delete(key)
      documents.set(key, this.clone(entry))
      return true
    })
  }

  async delete(key: string): Promise<boolean> {
    if (!key) return false
    let removed = false
    await this.mutate((documents) => {
      removed = documents.delete(key)
      return removed
    })
    return removed
  }

  async rekey(previousKey: string, nextKey: string): Promise<boolean> {
    if (!previousKey || !nextKey || previousKey === nextKey) return false
    let moved = false
    await this.mutate((documents) => {
      const existing = documents.get(previousKey)
      if (!existing) return false
      documents.delete(previousKey)
      documents.set(nextKey, existing)
      moved = true
      return true
    })
    return moved
  }

  async entries(): Promise<Array<[string, TEntry]>> {
    const store = await this.readStore()
    return Object.entries(store.documents).map(([key, entry]) => [key, this.clone(entry)])
  }

  async findKey(
    predicate: (key: string, entry: TEntry) => boolean
  ): Promise<{ key: string; entry: TEntry } | null> {
    const store = await this.readStore()
    for (const [key, entry] of Object.entries(store.documents)) {
      if (predicate(key, entry)) {
        return { key, entry: this.clone(entry) }
      }
    }
    return null
  }

  saveSync(key: string, entry: TEntry): boolean {
    const sync = this.deps.sync
    if (!sync || !key) return false
    try {
      const store = this.readStoreSync()
      const documents = new Map<string, TEntry>(Object.entries(store.documents))
      documents.delete(key)
      documents.set(key, this.clone(entry))
      const nextStore = this.enforceLruAndSerialize(documents)
      sync.writeFile(this.deps.filePath, JSON.stringify(nextStore))
      this.cachedStore = this.cloneStore(nextStore)
      return true
    } catch {
      return false
    }
  }

  mutate(change: (documents: Map<string, TEntry>) => boolean | void): Promise<void> {
    const run = this.queue.then(async() => {
      const current = await this.readStore()
      const documents = new Map<string, TEntry>(
        Object.entries(current.documents).map(([key, entry]) => [key, this.clone(entry)])
      )
      if (change(documents) === false) return
      const nextStore = this.enforceLruAndSerialize(documents)
      await this.deps.writeFile(this.deps.filePath, JSON.stringify(nextStore))
      this.cachedStore = nextStore
    })
    this.queue = run.catch(() => {})
    return run
  }

  private enforceLruAndSerialize(documents: Map<string, TEntry>): StoreFile<TEntry> {
    if (documents.size > this.maxEntries) {
      const sortedByAge = [...documents.entries()].sort(
        (left, right) => left[1].updatedAt - right[1].updatedAt
      )
      const excess = documents.size - this.maxEntries
      for (let i = 0; i < excess; i += 1) {
        const oldest = sortedByAge[i]
        if (oldest) documents.delete(oldest[0])
      }
    }

    const serialized: Record<string, TEntry> = {}
    for (const [key, entry] of documents) {
      serialized[key] = entry
    }
    return {
      version: this.version,
      documents: serialized
    }
  }

  private emptyStore(): StoreFile<TEntry> {
    return { version: this.version, documents: {} }
  }

  private cloneStore(store: StoreFile<TEntry>): StoreFile<TEntry> {
    const documents: Record<string, TEntry> = {}
    for (const [key, entry] of Object.entries(store.documents)) {
      documents[key] = this.clone(entry)
    }
    return { version: store.version, documents }
  }

  private parseStoreFile(raw: string): StoreFile<TEntry> {
    try {
      const parsed = JSON.parse(raw) as Partial<StoreFile<TEntry>>
      if (
        !parsed ||
        parsed.version !== this.version ||
        !parsed.documents ||
        typeof parsed.documents !== 'object' ||
        Array.isArray(parsed.documents)
      ) {
        return this.emptyStore()
      }
      const documents: Record<string, TEntry> = {}
      for (const [key, value] of Object.entries(parsed.documents)) {
        if (!isValidBaseEntry(value)) continue
        if (this.deps.validateEntry && !this.deps.validateEntry(value)) continue
        documents[key] = this.clone(value as TEntry)
      }
      return { version: this.version, documents }
    } catch {
      return this.emptyStore()
    }
  }

  private async readStore(): Promise<StoreFile<TEntry>> {
    if (this.cachedStore) return this.cachedStore
    try {
      const raw = await this.deps.readFile(this.deps.filePath)
      this.cachedStore = this.parseStoreFile(raw)
    } catch {
      this.cachedStore = this.emptyStore()
    }
    return this.cachedStore
  }

  private readStoreSync(): StoreFile<TEntry> {
    const sync = this.deps.sync
    if (!sync) return this.emptyStore()
    try {
      return this.parseStoreFile(sync.readFile(this.deps.filePath))
    } catch {
      return this.emptyStore()
    }
  }
}

export const createAtomicUserDataSidecarStore = <TEntry extends SidecarMetadataEntry>(options: {
  filePath: string
  version?: number
  maxEntries?: number
  now?: () => number
  validateEntry?: (value: unknown) => value is TEntry
  cloneEntry?: (entry: TEntry) => TEntry
}): SidecarMetadataStore<TEntry> =>
  new SidecarMetadataStore<TEntry>({
    filePath: options.filePath,
    version: options.version,
    maxEntries: options.maxEntries,
    now: options.now,
    validateEntry: options.validateEntry,
    cloneEntry: options.cloneEntry,
    readFile: (targetPath) => fs.readFile(targetPath, 'utf8'),
    writeFile: async(targetPath, text) => {
      await fs.mkdir(path.dirname(targetPath), { recursive: true })
      await writeFileAtomic(targetPath, text, { encoding: 'utf8', fsync: false })
    },
    sync: {
      readFile: (targetPath) => readFileSync(targetPath, 'utf8'),
      writeFile: (targetPath, text) => {
        mkdirSync(path.dirname(targetPath), { recursive: true })
        const temp = `${targetPath}.tmp`
        writeFileSync(temp, text, 'utf8')
        renameSync(temp, targetPath)
      }
    }
  })
