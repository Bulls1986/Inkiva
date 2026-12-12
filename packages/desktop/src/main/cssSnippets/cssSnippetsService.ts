import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { sanitizeCssSnippet } from '@shared/css/cssSnippetSanitizer'
import {
  CSS_SNIPPET_MAX_BYTES,
  CSS_SNIPPET_MAX_COUNT,
  type CssSnippetImportResult,
  type CssSnippetItem,
  type CssSnippetSaveInput,
  type CssSnippetSource
} from '@shared/types/cssSnippets'

interface SnippetMetadataEntry {
  id: string
  name: string
  fileName: string
  enabled: boolean
  source: CssSnippetSource
  updatedAt: number
}

interface SnippetMetadataStore {
  version: 1
  items: SnippetMetadataEntry[]
}

const INDEX_FILE_NAME = 'snippets-index.json'

export function assertSafeSnippetFileName(fileName: string): string {
  const trimmed = fileName.trim()
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed === '.' ||
    !trimmed.toLowerCase().endsWith('.css')
  ) {
    throw new Error(`Unsafe snippet file name: "${fileName}"`)
  }
  const base = path.basename(trimmed)
  if (base !== trimmed) {
    throw new Error(`Unsafe snippet file name: "${fileName}"`)
  }
  return trimmed
}

export function slugifySnippetFileName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const stem = cleaned || 'snippet'
  return assertSafeSnippetFileName(`${stem.slice(0, 48)}.css`)
}

export function assertSnippetSizeWithinLimit(rawCss: string): void {
  const bytes = Buffer.byteLength(rawCss, 'utf8')
  if (bytes > CSS_SNIPPET_MAX_BYTES) {
    throw new Error(
      `CSS snippet exceeds ${Math.round(CSS_SNIPPET_MAX_BYTES / 1024)} KB limit (${bytes} bytes).`
    )
  }
}

export class CssSnippetsService {
  private readonly snippetsDir: string
  private readonly indexPath: string
  private writeQueue: Promise<unknown> = Promise.resolve()

  constructor(userDataPath: string) {
    this.snippetsDir = path.join(userDataPath, 'snippets')
    this.indexPath = path.join(this.snippetsDir, INDEX_FILE_NAME)
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task)
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  getSnippetsDir(): string {
    return this.snippetsDir
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.snippetsDir, { recursive: true })
  }

  private async readIndex(): Promise<SnippetMetadataStore> {
    try {
      const raw = await fs.readFile(this.indexPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<SnippetMetadataStore>
      if (parsed && parsed.version === 1 && Array.isArray(parsed.items)) {
        return { version: 1, items: parsed.items }
      }
    } catch {
      // Missing or corrupted index starts clean
    }
    return { version: 1, items: [] }
  }

  private async writeIndex(store: SnippetMetadataStore): Promise<void> {
    await this.ensureDir()
    await writeFileAtomic(this.indexPath, JSON.stringify(store, null, 2), 'utf8')
  }

  private hydrateItem(entry: SnippetMetadataEntry, rawCss: string): CssSnippetItem {
    const filePath = path.join(this.snippetsDir, assertSafeSnippetFileName(entry.fileName))
    const sanitized = sanitizeCssSnippet(rawCss, { typoraCompat: entry.source === 'typora' })
    const enabled = sanitized.ok ? entry.enabled : false
    return {
      id: entry.id,
      name: entry.name,
      fileName: entry.fileName,
      filePath,
      enabled,
      source: entry.source,
      css: rawCss,
      sanitizedCss: sanitized.sanitizedCss,
      ignoredRuleCount: sanitized.ignoredRuleCount,
      parseError: sanitized.parseError,
      updatedAt: entry.updatedAt
    }
  }

  async listSnippets(): Promise<CssSnippetItem[]> {
    const index = await this.readIndex()
    const items: CssSnippetItem[] = []
    for (const entry of index.items) {
      try {
        const safeName = assertSafeSnippetFileName(entry.fileName)
        const filePath = path.join(this.snippetsDir, safeName)
        const rawCss = await fs.readFile(filePath, 'utf8')
        items.push(this.hydrateItem(entry, rawCss))
      } catch {
        // Skip missing or unreadable snippet files
      }
    }
    return items
  }

  async saveSnippet(input: CssSnippetSaveInput): Promise<CssSnippetItem> {
    return this.enqueueWrite(async() => {
      assertSnippetSizeWithinLimit(input.css)
      await this.ensureDir()
      const index = await this.readIndex()

      const now = Date.now()
      const existingIdx = input.id ? index.items.findIndex((i) => i.id === input.id) : -1
      if (existingIdx === -1 && index.items.length >= CSS_SNIPPET_MAX_COUNT) {
        throw new Error(`Maximum ${CSS_SNIPPET_MAX_COUNT} CSS snippets reached.`)
      }

      const source: CssSnippetSource = input.source ?? (existingIdx !== -1 ? index.items[existingIdx].source : 'user')
      const sanitized = sanitizeCssSnippet(input.css, { typoraCompat: source === 'typora' })
      const desiredEnabled = input.enabled ?? (existingIdx !== -1 ? index.items[existingIdx].enabled : true)
      const effectiveEnabled = sanitized.ok ? desiredEnabled : false

      let entry: SnippetMetadataEntry
      if (existingIdx !== -1) {
        entry = {
          ...index.items[existingIdx],
          name: input.name.trim() || index.items[existingIdx].name,
          enabled: effectiveEnabled,
          source,
          updatedAt: now
        }
        index.items[existingIdx] = entry
      } else {
        const id = randomUUID().slice(0, 8)
        const baseFileName = slugifySnippetFileName(input.name)
        const stem = baseFileName.slice(0, -4)
        const uniqueFileName = assertSafeSnippetFileName(`${stem}-${id}.css`)
        entry = {
          id,
          name: input.name.trim() || 'Untitled Snippet',
          fileName: uniqueFileName,
          enabled: effectiveEnabled,
          source,
          updatedAt: now
        }
        index.items.push(entry)
      }

      const targetPath = path.join(this.snippetsDir, assertSafeSnippetFileName(entry.fileName))
      await writeFileAtomic(targetPath, input.css, 'utf8')
      await this.writeIndex(index)
      return this.hydrateItem(entry, input.css)
    })
  }

  async toggleSnippet(id: string, enabled: boolean): Promise<CssSnippetItem | null> {
    return this.enqueueWrite(async() => {
      const index = await this.readIndex()
      const idx = index.items.findIndex((i) => i.id === id)
      if (idx === -1) return null

      const entry = index.items[idx]
      const filePath = path.join(this.snippetsDir, assertSafeSnippetFileName(entry.fileName))
      const rawCss = await fs.readFile(filePath, 'utf8')
      const hydrated = this.hydrateItem(entry, rawCss)

      if (enabled && hydrated.parseError) {
        return hydrated
      }

      entry.enabled = enabled
      entry.updatedAt = Date.now()
      index.items[idx] = entry
      await this.writeIndex(index)
      return this.hydrateItem(entry, rawCss)
    })
  }

  async deleteSnippet(id: string): Promise<boolean> {
    return this.enqueueWrite(async() => {
      const index = await this.readIndex()
      const idx = index.items.findIndex((i) => i.id === id)
      if (idx === -1) return false

      const [removed] = index.items.splice(idx, 1)
      try {
        const filePath = path.join(this.snippetsDir, assertSafeSnippetFileName(removed.fileName))
        await fs.rm(filePath, { force: true })
      } catch {
        // Ignore missing file on disk
      }
      await this.writeIndex(index)
      return true
    })
  }

  async importTyporaCssFile(sourceFilePath: string): Promise<CssSnippetImportResult> {
    const resolved = path.resolve(sourceFilePath)
    if (!resolved.toLowerCase().endsWith('.css')) {
      return { error: 'Only .css files can be imported.' }
    }
    const stat = await fs.stat(resolved)
    if (stat.size > CSS_SNIPPET_MAX_BYTES) {
      return {
        error: `Typora CSS exceeds ${Math.round(CSS_SNIPPET_MAX_BYTES / 1024)} KB limit.`
      }
    }
    const rawCss = await fs.readFile(resolved, 'utf8')
    const sanitized = sanitizeCssSnippet(rawCss, { typoraCompat: true })
    if (!sanitized.ok) {
      return { error: sanitized.parseError ?? 'Failed to parse Typora CSS.' }
    }
    const baseName = path.basename(resolved, path.extname(resolved))
    const item = await this.saveSnippet({
      name: baseName,
      css: rawCss,
      enabled: true,
      source: 'typora'
    })
    return { item }
  }
}
