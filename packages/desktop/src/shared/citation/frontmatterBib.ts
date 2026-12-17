import type { CitationSourceOrigin } from './types'

export interface FrontmatterBibFields {
  bibliography: string | null
  csl: string | null
}

const FRONTMATTER_BLOCK_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

const stripYamlScalarQuotes = (raw: string): string => {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

const readYamlScalarOrFirstListItem = (yaml: string, fieldName: string): string | null => {
  const lines = yaml.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const match = line.match(new RegExp(`^${fieldName}\\s*:\\s*(.*)$`))
    if (!match) continue

    const inline = match[1].replace(/\s+#.*$/, '').trim()
    if (inline) {
      if (inline.startsWith('[') && inline.endsWith(']')) {
        const inner = inline.slice(1, -1).split(',')[0] ?? ''
        const cleaned = stripYamlScalarQuotes(inner)
        return cleaned || null
      }
      const cleaned = stripYamlScalarQuotes(inline)
      return cleaned || null
    }

    // Check subsequent block sequence item: `  - refs.bib`
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j]
      if (!next.trim() || next.trim().startsWith('#')) continue
      const itemMatch = next.match(/^\s+-\s+(.+)$/)
      if (!itemMatch) break
      const cleaned = stripYamlScalarQuotes(itemMatch[1].replace(/\s+#.*$/, ''))
      return cleaned || null
    }
  }
  return null
}

export const extractFrontmatterBibPaths = (markdown: string): FrontmatterBibFields => {
  const fmMatch = FRONTMATTER_BLOCK_RE.exec(String(markdown || ''))
  if (!fmMatch) return { bibliography: null, csl: null }
  const yaml = fmMatch[1]
  return {
    bibliography: readYamlScalarOrFirstListItem(yaml, 'bibliography'),
    csl: readYamlScalarOrFirstListItem(yaml, 'csl')
  }
}

const isAbsolutePathLike = (target: string): boolean => {
  return target.startsWith('/') || /^[A-Za-z]:[\\/]/.test(target) || target.startsWith('\\\\')
}

const dirnameLike = (filePath: string): string => {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  if (idx <= 0) return normalized.startsWith('/') ? '/' : ''
  return filePath.slice(0, idx)
}

const joinPosixOrWinLike = (baseDir: string, rel: string): string => {
  const sep = baseDir.includes('\\') && !baseDir.includes('/') ? '\\' : '/'
  const parts = baseDir.replace(/[\\/]+$/, '').split(/[\\/]/)
  for (const segment of rel.split(/[\\/]/)) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (parts.length > 1 || (parts.length === 1 && parts[0] !== '' && !/^[A-Za-z]:$/.test(parts[0]))) {
        parts.pop()
      }
      continue
    }
    parts.push(segment)
  }
  return parts.join(sep) || sep
}

export const expandAndResolvePath = (
  rawPath: string | null | undefined,
  baseDir: string | null | undefined,
  homeDir: string = ''
): string | null => {
  const trimmed = (rawPath ?? '').trim()
  if (!trimmed) return null
  if (trimmed === '~' && homeDir) return homeDir
  if ((trimmed.startsWith('~/') || trimmed.startsWith('~\\')) && homeDir) {
    return joinPosixOrWinLike(homeDir, trimmed.slice(2))
  }
  if (isAbsolutePathLike(trimmed)) {
    return trimmed
  }
  if (baseDir) {
    return joinPosixOrWinLike(baseDir, trimmed)
  }
  return trimmed
}

export interface ResolveEffectiveBibInput {
  markdown: string
  documentPath?: string | null
  globalBibPath?: string | null
  globalCslPath?: string | null
  homeDir?: string
}

export interface ResolvedBibPaths {
  bibPath: string | null
  cslPath: string | null
  sourceOrigin: CitationSourceOrigin
}

export const resolveEffectiveBibPaths = (
  input: ResolveEffectiveBibInput
): ResolvedBibPaths => {
  const fm = extractFrontmatterBibPaths(input.markdown)
  const docDir = input.documentPath ? dirnameLike(input.documentPath) : null
  const homeDir = input.homeDir ?? ''

  const fmBib = expandAndResolvePath(fm.bibliography, docDir, homeDir)
  const globalBib = expandAndResolvePath(input.globalBibPath, docDir, homeDir)
  const bibPath = fmBib ?? globalBib
  const sourceOrigin: CitationSourceOrigin = fmBib ? 'frontmatter' : bibPath ? 'global' : 'none'

  const fmCsl = expandAndResolvePath(fm.csl, docDir, homeDir)
  const globalCsl = expandAndResolvePath(input.globalCslPath, docDir, homeDir)
  const cslPath = fmCsl ?? globalCsl

  return { bibPath, cslPath, sourceOrigin }
}
