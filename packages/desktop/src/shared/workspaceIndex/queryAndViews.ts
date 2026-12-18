import type {
  ParsedUniversalQuery,
  WorkspaceIndexEntry,
  WorkspaceKanbanColumn,
  WorkspaceRelationContext,
  WorkspaceRelationItem,
  WorkspaceSharedTagRelation,
  WorkspaceTableRow
} from '../types/workspaceIndex'

const QUERY_TOKEN_RE = /[^\s"']+|"([^"]*)"|'([^']*)'/g
const DURATION_RE = /^(\d+)(m|h|d|w)$/i

function tokenizeUniversalQuery(rawQuery: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null

  for (let i = 0; i < rawQuery.length; i += 1) {
    const ch = rawQuery.charAt(i)
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current) tokens.push(current)
  void QUERY_TOKEN_RE
  return tokens
}

function parseModifiedDurationMs(rawDuration: string): number | null {
  const match = DURATION_RE.exec(rawDuration.trim())
  if (!match?.[1] || !match[2]) return null
  const amount = Number.parseInt(match[1], 10)
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unit = match[2].toLowerCase()
  const unitMs =
    unit === 'm'
      ? 60_000
      : unit === 'h'
        ? 3_600_000
        : unit === 'd'
          ? 86_400_000
          : 7 * 86_400_000
  return amount * unitMs
}

export function parseUniversalFilterQuery(
  rawQuery: string,
  _nowMs: number = Date.now()
): ParsedUniversalQuery {
  const parsed: ParsedUniversalQuery = {
    requireTodo: false,
    requireCode: false,
    requireImages: false,
    tags: [],
    frontmatterFilters: [],
    modifiedWithinMs: null,
    headingQueries: [],
    keywords: []
  }

  const tokens = tokenizeUniversalQuery(rawQuery ?? '')
  for (const token of tokens) {
    const lower = token.toLowerCase()
    if (lower === '@todo') {
      parsed.requireTodo = true
      continue
    }
    if (lower === '@code') {
      parsed.requireCode = true
      continue
    }
    if (lower === '@images') {
      parsed.requireImages = true
      continue
    }
    if (token.startsWith('#') && token.length > 1) {
      parsed.tags.push(token.slice(1))
      continue
    }
    const colonIdx = token.indexOf(':')
    if (colonIdx > 0 && colonIdx < token.length - 1) {
      const key = token.slice(0, colonIdx).trim()
      const val = token.slice(colonIdx + 1).trim()
      const lowerKey = key.toLowerCase()
      if (lowerKey === 'modified') {
        const ms = parseModifiedDurationMs(val)
        if (ms !== null) {
          parsed.modifiedWithinMs = ms
          continue
        }
      }
      if (lowerKey === 'heading') {
        parsed.headingQueries.push(val)
        continue
      }
      parsed.frontmatterFilters.push({ key, value: val })
      continue
    }
    if (token.trim()) {
      parsed.keywords.push(token.trim())
    }
  }

  return parsed
}

export function matchesUniversalQuery(
  entry: WorkspaceIndexEntry,
  parsed: ParsedUniversalQuery,
  nowMs: number = Date.now()
): boolean {
  if (parsed.requireTodo && entry.todoOpen <= 0) return false
  if (parsed.requireCode && !entry.hasCodeBlocks) return false
  if (parsed.requireImages && !entry.hasImages) return false

  if (parsed.modifiedWithinMs !== null) {
    const cutoff = nowMs - parsed.modifiedWithinMs
    if (entry.mtimeMs < cutoff) return false
  }

  for (const requiredTag of parsed.tags) {
    const needle = requiredTag.toLowerCase()
    const matched = entry.tags.some((t) => t.toLowerCase() === needle)
    if (!matched) return false
  }

  for (const fmFilter of parsed.frontmatterFilters) {
    const actual = entry.frontmatter[fmFilter.key]
    if (typeof actual !== 'string' || actual.toLowerCase() !== fmFilter.value.toLowerCase()) {
      return false
    }
  }

  for (const headingQuery of parsed.headingQueries) {
    const needle = headingQuery.toLowerCase()
    const matched = entry.headings.some((h) => h.text.toLowerCase().includes(needle))
    if (!matched) return false
  }

  if (parsed.keywords.length > 0) {
    const haystack = [
      entry.title,
      entry.relativePath,
      ...entry.tags,
      ...entry.headings.map((h) => h.text),
      ...Object.entries(entry.frontmatter).map(([k, v]) => `${k}:${v}`)
    ]
      .join('\n')
      .toLowerCase()
    for (const kw of parsed.keywords) {
      if (!haystack.includes(kw.toLowerCase())) return false
    }
  }

  return true
}

export function filterWorkspaceIndexEntries(
  entries: readonly WorkspaceIndexEntry[],
  rawQuery: string,
  nowMs: number = Date.now()
): WorkspaceIndexEntry[] {
  const parsed = parseUniversalFilterQuery(rawQuery, nowMs)
  return entries.filter((entry) => matchesUniversalQuery(entry, parsed, nowMs))
}

export function buildWorkspaceTableRows(
  entries: readonly WorkspaceIndexEntry[],
  options: { sortField?: string; sortOrder?: 'asc' | 'desc' } = {}
): WorkspaceTableRow[] {
  const sortField = options.sortField ?? 'title'
  const direction = options.sortOrder === 'desc' ? -1 : 1

  const rows: WorkspaceTableRow[] = entries.map((entry) => ({
    relativePath: entry.relativePath,
    title: entry.title,
    mtimeMs: entry.mtimeMs,
    todoOpen: entry.todoOpen,
    todoTotal: entry.todoTotal,
    tags: [...entry.tags],
    frontmatter: { ...entry.frontmatter }
  }))

  rows.sort((a, b) => {
    if (sortField === 'mtimeMs' || sortField === 'todoOpen' || sortField === 'todoTotal') {
      const diff = a[sortField] - b[sortField]
      return diff !== 0 ? diff * direction : a.relativePath.localeCompare(b.relativePath)
    }
    if (sortField === 'title' || sortField === 'relativePath') {
      const cmp = a[sortField].localeCompare(b[sortField])
      return cmp !== 0 ? cmp * direction : a.relativePath.localeCompare(b.relativePath)
    }
    const valA = a.frontmatter[sortField] ?? ''
    const valB = b.frontmatter[sortField] ?? ''
    if (!valA && valB) return 1
    if (valA && !valB) return -1
    const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' })
    return cmp !== 0 ? cmp * direction : a.relativePath.localeCompare(b.relativePath)
  })

  return rows
}

export function buildWorkspaceKanbanColumns(
  entries: readonly WorkspaceIndexEntry[],
  groupByField = 'status',
  presetColumns: readonly string[] = []
): WorkspaceKanbanColumn[] {
  const grouped = new Map<string, WorkspaceIndexEntry[]>()
  for (const col of presetColumns) {
    grouped.set(col, [])
  }

  for (const entry of entries) {
    const rawVal = entry.frontmatter[groupByField]?.trim()
    const key = rawVal || 'uncategorized'
    const bucket = grouped.get(key)
    if (bucket) {
      bucket.push(entry)
    } else {
      grouped.set(key, [entry])
    }
  }

  return Array.from(grouped.entries()).map(([key, items]) => ({ key, items }))
}

export interface WorkspaceRelationIndex {
  entriesCount: number
  byPath: Map<string, WorkspaceIndexEntry>
  backlinksByTarget: Map<string, WorkspaceRelationItem[]>
  entriesByTag: Map<string, WorkspaceIndexEntry[]>
}

const relationIndexCache = new WeakMap<readonly WorkspaceIndexEntry[], WorkspaceRelationIndex>()

/**
 * Builds inverted relation maps (`backlinksByTarget` and `entriesByTag`) once per snapshot
 * so backlinks and shared-tag lookups run in O(1) / O(k) instead of scanning all N entries.
 */
export function buildWorkspaceRelationIndex(
  entries: readonly WorkspaceIndexEntry[]
): WorkspaceRelationIndex {
  const byPath = new Map<string, WorkspaceIndexEntry>()
  const backlinksByTarget = new Map<string, WorkspaceRelationItem[]>()
  const entriesByTag = new Map<string, WorkspaceIndexEntry[]>()

  for (const entry of entries) {
    byPath.set(entry.relativePath, entry)

    if (entry.outlinks.length > 0) {
      const seenOutlinks = new Set<string>()
      const item: WorkspaceRelationItem = { relativePath: entry.relativePath, title: entry.title }
      for (const outPath of entry.outlinks) {
        if (seenOutlinks.has(outPath)) continue
        seenOutlinks.add(outPath)
        let list = backlinksByTarget.get(outPath)
        if (!list) {
          list = []
          backlinksByTarget.set(outPath, list)
        }
        list.push(item)
      }
    }

    if (entry.tags.length > 0) {
      const seenTags = new Set<string>()
      for (const rawTag of entry.tags) {
        const lower = rawTag.toLowerCase()
        if (seenTags.has(lower)) continue
        seenTags.add(lower)
        let list = entriesByTag.get(lower)
        if (!list) {
          list = []
          entriesByTag.set(lower, list)
        }
        list.push(entry)
      }
    }
  }

  return {
    entriesCount: entries.length,
    byPath,
    backlinksByTarget,
    entriesByTag
  }
}

export function extractWorkspaceRelationsFromIndex(
  index: WorkspaceRelationIndex,
  targetRelativePath: string
): WorkspaceRelationContext {
  const normalizedTarget = targetRelativePath.replace(/\\/g, '/')
  const targetEntry = index.byPath.get(normalizedTarget)
  const outlinks: WorkspaceRelationItem[] = []
  const backlinks: WorkspaceRelationItem[] = []

  if (targetEntry) {
    for (const outPath of targetEntry.outlinks) {
      const resolved = index.byPath.get(outPath)
      if (resolved) {
        outlinks.push({ relativePath: resolved.relativePath, title: resolved.title })
      }
    }
  }

  const rawBacklinks = index.backlinksByTarget.get(normalizedTarget)
  if (rawBacklinks) {
    for (const b of rawBacklinks) {
      if (b.relativePath !== normalizedTarget) {
        backlinks.push(b)
      }
    }
  }

  const targetTags = new Map<string, string>()
  for (const t of targetEntry?.tags ?? []) {
    targetTags.set(t.toLowerCase(), t)
  }

  const sharedTagDocs: WorkspaceSharedTagRelation[] = []
  if (targetTags.size > 0) {
    const candidates = new Set<WorkspaceIndexEntry>()
    for (const lowerTag of targetTags.keys()) {
      const taggedEntries = index.entriesByTag.get(lowerTag)
      if (!taggedEntries) continue
      for (const candidate of taggedEntries) {
        if (candidate.relativePath !== normalizedTarget) {
          candidates.add(candidate)
        }
      }
    }
    for (const entry of candidates) {
      const shared = entry.tags.filter((t) => targetTags.has(t.toLowerCase()))
      if (shared.length > 0) {
        sharedTagDocs.push({
          relativePath: entry.relativePath,
          title: entry.title,
          sharedTags: shared
        })
      }
    }
    sharedTagDocs.sort(
      (a, b) => b.sharedTags.length - a.sharedTags.length || a.relativePath.localeCompare(b.relativePath)
    )
  }

  const summaryLines: string[] = [`## Relations for ${targetEntry?.title ?? normalizedTarget}`]
  if (backlinks.length > 0) {
    summaryLines.push('### Backlinks')
    for (const b of backlinks) summaryLines.push(`- ${b.title} (${b.relativePath})`)
  }
  if (outlinks.length > 0) {
    summaryLines.push('### Outlinks')
    for (const o of outlinks) summaryLines.push(`- ${o.title} (${o.relativePath})`)
  }
  if (sharedTagDocs.length > 0) {
    summaryLines.push('### Shared Tags')
    for (const s of sharedTagDocs) {
      summaryLines.push(`- ${s.title} (${s.relativePath}) [${s.sharedTags.map((t) => `#${t}`).join(', ')}]`)
    }
  }

  return {
    relativePath: normalizedTarget,
    backlinks,
    outlinks,
    sharedTagDocs,
    aiContextSummary: summaryLines.join('\n')
  }
}

export function extractWorkspaceRelations(
  entries: readonly WorkspaceIndexEntry[],
  targetRelativePath: string,
  prebuiltIndex?: WorkspaceRelationIndex
): WorkspaceRelationContext {
  let index = prebuiltIndex
  if (!index) {
    const cached = relationIndexCache.get(entries)
    if (cached && cached.entriesCount === entries.length) {
      index = cached
    } else {
      index = buildWorkspaceRelationIndex(entries)
      relationIndexCache.set(entries, index)
    }
  }
  return extractWorkspaceRelationsFromIndex(index, targetRelativePath)
}
