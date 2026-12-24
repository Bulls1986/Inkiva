export interface LinkRefEntry {
  readonly label: string
  readonly url: string
  readonly title: string
  readonly byteStart: number
  readonly byteEnd: number
}

export interface FootnoteDefEntry {
  readonly id: string
  readonly blockIndex: number
  readonly byteStart: number
  readonly byteEnd: number
}

/**
 * Normalizes a CommonMark link reference label:
 * trim, collapse internal ASCII whitespace to single space, lowercase.
 */
export function normalizeLinkLabel(raw: string): string {
  let out = ''
  let pendingSpace = false
  let started = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i)
    const isWs = ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d
    if (isWs) {
      if (started) pendingSpace = true
      continue
    }
    if (pendingSpace) {
      out += ' '
      pendingSpace = false
    }
    started = true
    out += raw[i]
  }
  return out.toLowerCase()
}

/**
 * Document-level lazy registry of link reference definitions (`[label]: url "title"`).
 * Keeps source Markdown bytes untouched (100% 0 Git drift).
 */
export class LinkRefRegistry {
  private readonly _entries = new Map<string, LinkRefEntry>()

  get size(): number {
    return this._entries.size
  }

  define(entry: LinkRefEntry): boolean {
    const key = normalizeLinkLabel(entry.label)
    if (!key) return false
    // CommonMark: first definition wins
    if (this._entries.has(key)) return false
    this._entries.set(key, { ...entry, label: key })
    return true
  }

  get(label: string): LinkRefEntry | undefined {
    return this._entries.get(normalizeLinkLabel(label))
  }

  has(label: string): boolean {
    return this._entries.has(normalizeLinkLabel(label))
  }

  clear(): void {
    this._entries.clear()
  }

  removeInByteRange(startByte: number, endByte: number): number {
    if (endByte <= startByte || this._entries.size === 0) return 0
    let removed = 0
    for (const [key, entry] of this._entries) {
      if (entry.byteStart >= startByte && entry.byteStart < endByte) {
        this._entries.delete(key)
        removed++
      }
    }
    return removed
  }

  shiftAfter(byteOffset: number, byteDelta: number): void {
    if (byteDelta === 0 || this._entries.size === 0) return
    for (const [key, entry] of this._entries) {
      if (entry.byteStart >= byteOffset) {
        this._entries.set(key, {
          ...entry,
          byteStart: entry.byteStart + byteDelta,
          byteEnd: entry.byteEnd + byteDelta
        })
      }
    }
  }

  entries(): IterableIterator<LinkRefEntry> {
    return this._entries.values()
  }
}

/**
 * Document-level lazy registry of footnote definitions (`[^id]: ...`).
 */
export class FootnoteRegistry {
  private readonly _entries = new Map<string, FootnoteDefEntry>()

  get size(): number {
    return this._entries.size
  }

  define(entry: FootnoteDefEntry): boolean {
    const key = entry.id.trim().toLowerCase()
    if (!key) return false
    if (this._entries.has(key)) return false
    this._entries.set(key, { ...entry, id: key })
    return true
  }

  get(id: string): FootnoteDefEntry | undefined {
    return this._entries.get(id.trim().toLowerCase())
  }

  has(id: string): boolean {
    return this._entries.has(id.trim().toLowerCase())
  }

  clear(): void {
    this._entries.clear()
  }

  removeInByteRange(startByte: number, endByte: number): number {
    if (endByte <= startByte || this._entries.size === 0) return 0
    let removed = 0
    for (const [key, entry] of this._entries) {
      if (entry.byteStart >= startByte && entry.byteStart < endByte) {
        this._entries.delete(key)
        removed++
      }
    }
    return removed
  }

  shiftAfter(byteOffset: number, byteDelta: number, blockDelta: number): void {
    if ((byteDelta === 0 && blockDelta === 0) || this._entries.size === 0) return
    for (const [key, entry] of this._entries) {
      if (entry.byteStart >= byteOffset) {
        this._entries.set(key, {
          ...entry,
          blockIndex: entry.blockIndex + blockDelta,
          byteStart: entry.byteStart + byteDelta,
          byteEnd: entry.byteEnd + byteDelta
        })
      }
    }
  }
}
