import { getRegisteredDiagramLanguages } from './plugins/builtin/diagramNodeViewPlugin'

export type LanguageGroup = 'diagrams' | 'languages' | 'plain'

export interface CodeLanguageEntry {
  readonly id: string
  readonly label: string
  readonly displayAlias: string
  readonly aliases: readonly string[]
  readonly color: string
  readonly group: LanguageGroup
  readonly isDiagram: boolean
  readonly isBuiltinRenderer?: boolean
}

export interface FilteredLanguageGroups {
  readonly recent: readonly CodeLanguageEntry[]
  readonly diagrams: readonly CodeLanguageEntry[]
  readonly languages: readonly CodeLanguageEntry[]
  readonly plainText: CodeLanguageEntry | null
  readonly customCandidate: string | null
}

export const RECENT_CODE_LANGS_STORAGE_KEY = 'inkiva:recent-code-langs:v1'
export const MAX_RECENT_CODE_LANGS = 3

const BUILTIN_DIAGRAM_RENDERERS = new Set(['mermaid', 'plantuml'])

const DIAGRAM_CANONICAL_ID: Record<string, string> = {
  graphviz: 'dot'
}

const canonicalizeDiagramId = (rawLang: string): string => {
  const lower = rawLang.trim().toLowerCase()
  return DIAGRAM_CANONICAL_ID[lower] ?? lower
}

const DIAGRAM_METADATA: Record<string, { label: string; displayAlias: string; aliases: readonly string[]; color: string }> = {
  mermaid: { label: 'Mermaid', displayAlias: 'mermaid', aliases: ['mermaid', 'mer', 'sequence', 'gantt', 'er'], color: '#6B46C1' },
  plantuml: { label: 'PlantUML', displayAlias: 'plantuml', aliases: ['plantuml', 'puml', 'uml'], color: '#8B5CF6' },
  graphviz: { label: 'Graphviz', displayAlias: 'dot', aliases: ['graphviz', 'dot'], color: '#7C3AED' },
  dot: { label: 'Graphviz DOT', displayAlias: 'dot', aliases: ['dot', 'graphviz'], color: '#7C3AED' },
  'vega-lite': { label: 'Vega-Lite', displayAlias: 'vega-lite', aliases: ['vega-lite', 'vl', 'chart'], color: '#9333EA' },
  vega: { label: 'Vega', displayAlias: 'vega', aliases: ['vega'], color: '#9333EA' },
  flowchart: { label: 'Flowchart', displayAlias: 'flow', aliases: ['flowchart', 'flow'], color: '#6D28D9' }
}

export const CODE_LANGUAGE_ENTRIES: readonly CodeLanguageEntry[] = [
  { id: 'javascript', label: 'JavaScript', displayAlias: 'js', aliases: ['js', 'mjs', 'cjs'], color: '#D97706', group: 'languages', isDiagram: false },
  { id: 'typescript', label: 'TypeScript', displayAlias: 'ts', aliases: ['ts', 'mts', 'cts'], color: '#3178C6', group: 'languages', isDiagram: false },
  { id: 'python', label: 'Python', displayAlias: 'py', aliases: ['py', 'py3'], color: '#2563EB', group: 'languages', isDiagram: false },
  { id: 'bash', label: 'Bash / Shell', displayAlias: 'sh', aliases: ['sh', 'shell', 'zsh'], color: '#475569', group: 'languages', isDiagram: false },
  { id: 'json', label: 'JSON', displayAlias: 'json', aliases: ['json'], color: '#16A34A', group: 'languages', isDiagram: false },
  { id: 'yaml', label: 'YAML', displayAlias: 'yml', aliases: ['yml'], color: '#CA8A04', group: 'languages', isDiagram: false },
  { id: 'markup', label: 'HTML / XML', displayAlias: 'html', aliases: ['html', 'xml', 'svg'], color: '#EA580C', group: 'languages', isDiagram: false },
  { id: 'css', label: 'CSS', displayAlias: 'css', aliases: ['css'], color: '#2563EB', group: 'languages', isDiagram: false },
  { id: 'sql', label: 'SQL', displayAlias: 'sql', aliases: ['sql'], color: '#0284C7', group: 'languages', isDiagram: false },
  { id: 'go', label: 'Go', displayAlias: 'go', aliases: ['golang'], color: '#0891B2', group: 'languages', isDiagram: false },
  { id: 'rust', label: 'Rust', displayAlias: 'rs', aliases: ['rs'], color: '#EA580C', group: 'languages', isDiagram: false },
  { id: 'java', label: 'Java', displayAlias: 'java', aliases: ['java'], color: '#DC2626', group: 'languages', isDiagram: false },
  { id: 'c', label: 'C', displayAlias: 'c', aliases: ['c'], color: '#64748B', group: 'languages', isDiagram: false },
  { id: 'cpp', label: 'C++', displayAlias: 'cpp', aliases: ['c++', 'cc', 'cxx', 'hpp', 'h++'], color: '#4F46E5', group: 'languages', isDiagram: false },
  { id: 'jsx', label: 'JSX', displayAlias: 'jsx', aliases: ['jsx'], color: '#0284C7', group: 'languages', isDiagram: false },
  { id: 'tsx', label: 'TSX', displayAlias: 'tsx', aliases: ['tsx'], color: '#2563EB', group: 'languages', isDiagram: false },
  { id: 'markdown', label: 'Markdown', displayAlias: 'md', aliases: ['md'], color: '#475569', group: 'languages', isDiagram: false },
  { id: 'diff', label: 'Diff', displayAlias: 'diff', aliases: ['diff', 'patch'], color: '#16A34A', group: 'languages', isDiagram: false },
  { id: 'docker', label: 'Dockerfile', displayAlias: 'docker', aliases: ['dockerfile'], color: '#0284C7', group: 'languages', isDiagram: false },
  { id: 'toml', label: 'TOML', displayAlias: 'toml', aliases: ['toml'], color: '#64748B', group: 'languages', isDiagram: false },
  { id: 'clike', label: 'C-like', displayAlias: 'clike', aliases: ['clike'], color: '#64748B', group: 'languages', isDiagram: false }
]

export const PLAIN_TEXT_ENTRY: CodeLanguageEntry = {
  id: '',
  label: '纯文本 (Plain Text)',
  displayAlias: 'none',
  aliases: ['plain', 'plaintext', 'text', 'txt', 'none', '纯文本', '清除'],
  color: '#94A3B8',
  group: 'plain',
  isDiagram: false
}

const CODE_ALIAS_MAP: Record<string, string> = Object.create(null)
for (const entry of CODE_LANGUAGE_ENTRIES) {
  for (const alias of entry.aliases) {
    CODE_ALIAS_MAP[alias.toLowerCase()] = entry.id
  }
}

export function normalizeCodeLanguage(rawLang: string): string {
  const lower = rawLang.trim().toLowerCase()
  return CODE_ALIAS_MAP[lower] ?? lower
}

export function isBuiltinDiagramRenderer(rawLang: string): boolean {
  return BUILTIN_DIAGRAM_RENDERERS.has(rawLang.trim().toLowerCase())
}

export function getDiagramLanguageEntries(): readonly CodeLanguageEntry[] {
  const registered = getRegisteredDiagramLanguages()
  const ordered = [
    ...registered.filter((lang) => BUILTIN_DIAGRAM_RENDERERS.has(lang)),
    ...registered.filter((lang) => !BUILTIN_DIAGRAM_RENDERERS.has(lang))
  ]
  const seen = new Set<string>()
  const entries: CodeLanguageEntry[] = []
  for (const rawId of ordered) {
    const id = canonicalizeDiagramId(rawId)
    if (seen.has(id)) continue
    seen.add(id)
    const meta = DIAGRAM_METADATA[id]
    if (meta) {
      entries.push({
        id,
        label: meta.label,
        displayAlias: meta.displayAlias,
        aliases: meta.aliases,
        color: meta.color,
        group: 'diagrams' as const,
        isDiagram: true,
        isBuiltinRenderer: BUILTIN_DIAGRAM_RENDERERS.has(id)
      })
    } else {
      entries.push({
        id,
        label: id.charAt(0).toUpperCase() + id.slice(1),
        displayAlias: id,
        aliases: [id],
        color: '#7C3AED',
        group: 'diagrams' as const,
        isDiagram: true,
        isBuiltinRenderer: false
      })
    }
  }
  return entries
}

export function isRegisteredDiagramLanguage(rawLang: string): boolean {
  const lower = rawLang.trim().toLowerCase()
  if (!lower) return false
  return getRegisteredDiagramLanguages().includes(lower)
}

export function findLanguageEntry(rawLang: string): CodeLanguageEntry | null {
  const lower = rawLang.trim().toLowerCase()
  if (!lower) return PLAIN_TEXT_ENTRY
  const normalized = normalizeCodeLanguage(lower)
  const canonicalDiagram = canonicalizeDiagramId(lower)
  const diagram = getDiagramLanguageEntries().find(
    (e) => e.id === canonicalDiagram || e.id === lower || e.id === normalized
  )
  if (diagram) return diagram
  return CODE_LANGUAGE_ENTRIES.find((e) => e.id === normalized || e.id === lower) ?? null
}

const CUSTOM_LANG_RE = /^[a-z0-9][a-z0-9._+-]{0,39}$/

export function sanitizeCustomLanguage(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || !CUSTOM_LANG_RE.test(trimmed)) return null
  return trimmed
}

const matchesQuery = (entry: CodeLanguageEntry, q: string): boolean => {
  if (!q) return true
  if (entry.id.toLowerCase().includes(q)) return true
  if (entry.label.toLowerCase().includes(q)) return true
  if (entry.displayAlias.toLowerCase().includes(q)) return true
  if (entry.aliases.some((alias) => alias.toLowerCase().includes(q))) return true
  if (entry.isDiagram && (q.includes('图') || q.includes('diagram'))) return true
  return false
}

export function filterLanguageOptions(
  rawQuery: string,
  recentIds: readonly string[]
): FilteredLanguageGroups {
  const q = rawQuery.trim().toLowerCase()
  const diagramEntries = getDiagramLanguageEntries()

  const recent: CodeLanguageEntry[] = []
  if (!q && recentIds.length > 0) {
    for (const id of recentIds) {
      if (recent.length >= MAX_RECENT_CODE_LANGS) break
      const normalized = id.trim().toLowerCase()
      if (!normalized) continue
      const canonicalDiagram = canonicalizeDiagramId(normalized)
      const entry =
        diagramEntries.find((e) => e.id === canonicalDiagram) ??
        CODE_LANGUAGE_ENTRIES.find((e) => e.id === normalized)
      if (entry && !recent.some((r) => r.id === entry.id)) {
        recent.push(entry)
      }
    }
  }

  const diagrams = diagramEntries.filter((e) => matchesQuery(e, q))
  const languages = CODE_LANGUAGE_ENTRIES.filter((e) => matchesQuery(e, q))
  const plainText = matchesQuery(PLAIN_TEXT_ENTRY, q) ? PLAIN_TEXT_ENTRY : null

  let customCandidate: string | null = null
  if (q) {
    const candidate = sanitizeCustomLanguage(q)
    if (candidate) {
      const canonicalDiagramCandidate = canonicalizeDiagramId(candidate)
      const exactExists =
        diagramEntries.some((e) => e.id === canonicalDiagramCandidate || e.id === candidate) ||
        CODE_LANGUAGE_ENTRIES.some((e) => e.id === candidate)
      if (!exactExists) {
        customCandidate = candidate
      }
    }
  }

  return {
    recent,
    diagrams,
    languages,
    plainText,
    customCandidate
  }
}

export function readRecentLanguages(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(RECENT_CODE_LANGS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const result: string[] = []
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim() && !result.includes(item.trim().toLowerCase())) {
        result.push(item.trim().toLowerCase())
      }
      if (result.length >= MAX_RECENT_CODE_LANGS) break
    }
    return result
  } catch {
    return []
  }
}

export function recordRecentLanguage(rawLang: string): void {
  const normalized = normalizeCodeLanguage(rawLang)
  if (!normalized) return
  try {
    if (typeof localStorage === 'undefined') return
    const prev = readRecentLanguages()
    const next = [normalized, ...prev.filter((id) => id !== normalized)].slice(0, MAX_RECENT_CODE_LANGS)
    localStorage.setItem(RECENT_CODE_LANGS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage errors in sandboxed/restricted environments.
  }
}
