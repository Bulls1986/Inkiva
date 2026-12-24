import { rankMultiTokenCandidates } from '../node/workspaceSearch'

export type InlineLinkMode = 'file' | 'image' | 'heading'

export interface InlineLinkContext {
  mode: InlineLinkMode
  query: string
  /** 0-based offset within the block text where the destination/anchor starts (right after `(`). */
  replaceStartOffset: number
}

export interface InlineLinkCandidate {
  id: string
  kind: InlineLinkMode
  label: string
  detail: string
  insertText: string
}

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif'
])

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd'])

const CACHE_TTL_MS = 4000
const MAX_CACHE_ENTRIES = 8

interface CachedListEntry<T> {
  expiresAt: number
  value: T
}

const dirCache = new Map<string, CachedListEntry<string[]>>()
const workspaceCache = new Map<
  string,
  CachedListEntry<{ workspaceRoot: string | null; files: Array<{ relativePath: string }> }>
>()

const readWithTtl = async <T>(
  cache: Map<string, CachedListEntry<T>>,
  key: string,
  loader: () => Promise<T>
): Promise<T> => {
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.expiresAt > now) {
    return hit.value
  }
  const value = await loader()
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) cache.delete(oldestKey)
  }
  cache.set(key, { expiresAt: now + CACHE_TTL_MS, value })
  return value
}

const slugifyHeading = (title: string): string =>
  title
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'section'

/**
 * Detects standard Markdown link/image/heading-anchor autocomplete contexts
 * (`[text](`, `![](`, `[text](#`). Explicitly ignores `[[wikilink]]` syntax.
 */
export const detectInlineLinkContext = (textBeforeCursor: string): InlineLinkContext | null => {
  if (!textBeforeCursor || textBeforeCursor.includes('\n')) return null

  const imageMatch = textBeforeCursor.match(/!\[[^\]]*\]\(([^)\n]*)$/)
  if (imageMatch) {
    const query = imageMatch[1]
    return {
      mode: 'image',
      query,
      replaceStartOffset: textBeforeCursor.length - query.length
    }
  }

  const headingMatch = textBeforeCursor.match(/(?<!!)\[[^\]]+\]\((#[^)\n]*)$/)
  if (headingMatch) {
    const query = headingMatch[1].slice(1)
    return {
      mode: 'heading',
      query,
      replaceStartOffset: textBeforeCursor.length - headingMatch[1].length
    }
  }

  const fileMatch = textBeforeCursor.match(/(?<!!)\[[^\]]+\]\(([^)\n]*)$/)
  if (fileMatch) {
    const query = fileMatch[1]
    if (query.startsWith('#')) return null
    return {
      mode: 'file',
      query,
      replaceStartOffset: textBeforeCursor.length - query.length
    }
  }

  return null
}

export const collectHeadingAnchors = (
  markdown: string,
  query: string,
  limit = 30
): InlineLinkCandidate[] => {
  if (!markdown) return []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const seenSlugs = new Map<string, number>()
  const collected: Array<{ candidate: InlineLinkCandidate; searchText: string }> = []
  let fence: { char: string; len: number } | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (fence) {
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)
      if (closeMatch && closeMatch[1][0] === fence.char && closeMatch[1].length >= fence.len) {
        fence = null
      }
      continue
    }
    const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (openMatch && !(openMatch[1][0] === '`' && openMatch[2].includes('`'))) {
      fence = { char: openMatch[1][0], len: openMatch[1].length }
      continue
    }

    const match = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*$/)
    if (!match) continue
    const level = match[1].length
    const title = match[2].trim()
    if (!title) continue

    const baseSlug = slugifyHeading(title)
    const count = seenSlugs.get(baseSlug) ?? 0
    seenSlugs.set(baseSlug, count + 1)
    const slug = count === 0 ? baseSlug : `${baseSlug}-${count}`
    const anchor = `#${slug}`

    collected.push({
      candidate: {
        id: `heading:${i + 1}:${slug}`,
        kind: 'heading',
        label: title,
        detail: `H${level} · L${i + 1} · ${anchor}`,
        insertText: anchor
      },
      searchText: `${title} ${slug}`
    })
  }

  return rankMultiTokenCandidates(collected, query, (entry) => entry.searchText, {
    limit,
    getBasename: (entry) => entry.candidate.label
  }).map((entry) => entry.candidate)
}

export const computePosixRelativePath = (fromDir: string, targetPath: string): string => {
  const normFrom = fromDir.replace(/\\/g, '/').replace(/\/+$/, '')
  const normTarget = targetPath.replace(/\\/g, '/')
  const fromParts = normFrom.split('/').filter(Boolean)
  const targetParts = normTarget.split('/').filter(Boolean)

  let common = 0
  while (
    common < fromParts.length &&
    common < targetParts.length &&
    fromParts[common] === targetParts[common]
  ) {
    common += 1
  }

  const up = fromParts.length - common
  const rest = targetParts.slice(common)
  if (up === 0) {
    return `./${rest.join('/')}`
  }
  return `${'../'.repeat(up)}${rest.join('/')}`
}

const MAX_WORKSPACE_CANDIDATES = 5000

const hasExtension = (name: string, set: Set<string>): boolean => {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return false
  return set.has(name.slice(dot).toLowerCase())
}

const joinPosix = (dir: string, entry: string): string => {
  const clean = dir.replace(/\\/g, '/').replace(/\/+$/, '')
  return clean ? `${clean}/${entry}` : entry
}

const dirnamePosix = (filePath: string): string => {
  const clean = filePath.replace(/\\/g, '/')
  const idx = clean.lastIndexOf('/')
  return idx >= 0 ? clean.slice(0, idx) : ''
}

export interface InlineLinkLookupDeps {
  listWorkspaceMarkdown?: () => Promise<{
    workspaceRoot: string | null
    files: Array<{ relativePath: string }>
  }>
  readdir?: (dirPath: string) => Promise<string[]>
}

export const lookupInlineLinkCandidates = async(
  params: {
    mode: InlineLinkMode
    query: string
    sourcePath?: string | null
    markdown?: string
    limit?: number
  },
  deps: InlineLinkLookupDeps = {}
): Promise<InlineLinkCandidate[]> => {
  const limit = params.limit ?? 30
  if (params.mode === 'heading') {
    return collectHeadingAnchors(params.markdown ?? '', params.query, limit)
  }

  const sourcePath = params.sourcePath?.trim()
  if (!sourcePath) return []
  const sourceDir = dirnamePosix(sourcePath)

  const readdir =
    deps.readdir ??
    (window.fileUtils?.readdir
      ? (dir: string) => readWithTtl(dirCache, dir, () => window.fileUtils.readdir(dir))
      : undefined)
  const listWorkspaceMarkdown =
    deps.listWorkspaceMarkdown ??
    (window.workspaceRead?.listMarkdown
      ? () =>
        readWithTtl(workspaceCache, '__workspace__', () =>
          window.workspaceRead.listMarkdown()
        )
      : undefined)

  if (params.mode === 'file') {
    const candidates: InlineLinkCandidate[] = []
    if (listWorkspaceMarkdown) {
      try {
        const res = await listWorkspaceMarkdown()
        if (res.workspaceRoot && Array.isArray(res.files)) {
          const wsRoot = res.workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '')
          const normSource = sourcePath.replace(/\\/g, '/')
          const qTokens = params.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
          const filterBySize = res.files.length > MAX_WORKSPACE_CANDIDATES && qTokens.length > 0
          for (const entry of res.files) {
            if (filterBySize) {
              const lowerRel = entry.relativePath.toLowerCase()
              if (!qTokens.every((tok) => lowerRel.includes(tok))) continue
            }
            const absTarget = joinPosix(wsRoot, entry.relativePath)
            if (absTarget === normSource) continue
            const rel = computePosixRelativePath(sourceDir, absTarget)
            candidates.push({
              id: `file:${rel}`,
              kind: 'file',
              label: entry.relativePath.split('/').pop() ?? rel,
              detail: rel,
              insertText: rel
            })
            if (candidates.length >= MAX_WORKSPACE_CANDIDATES) break
          }
          if (candidates.length > 0) {
            return rankMultiTokenCandidates(candidates, params.query, (c) => c.detail, {
              limit,
              getBasename: (c) => c.label
            })
          }
        }
      } catch {
        // Fall through to current directory scan when workspaceRead is unavailable
      }
    }

    if (readdir && sourceDir) {
      try {
        const entries = await readdir(sourceDir)
        for (const name of entries.sort()) {
          if (!hasExtension(name, MARKDOWN_EXTENSIONS)) continue
          const absTarget = joinPosix(sourceDir, name)
          if (absTarget === sourcePath.replace(/\\/g, '/')) continue
          const rel = `./${name}`
          candidates.push({
            id: `file:${rel}`,
            kind: 'file',
            label: name,
            detail: rel,
            insertText: rel
          })
        }
      } catch {
        return []
      }
    }
    return rankMultiTokenCandidates(candidates, params.query, (c) => c.detail, {
      limit,
      getBasename: (c) => c.label
    })
  }

  // Image mode: lightweight on-demand scan of current directory and common assets/images folders
  if (!readdir || !sourceDir) return []
  const dirsToScan = [sourceDir, joinPosix(sourceDir, 'assets'), joinPosix(sourceDir, 'images')]
  const candidates: InlineLinkCandidate[] = []

  for (const dir of dirsToScan) {
    try {
      const entries = await readdir(dir)
      for (const name of entries.sort()) {
        if (!hasExtension(name, IMAGE_EXTENSIONS)) continue
        const rel = computePosixRelativePath(sourceDir, joinPosix(dir, name))
        candidates.push({
          id: `image:${rel}`,
          kind: 'image',
          label: name,
          detail: rel,
          insertText: rel
        })
      }
    } catch {
      continue
    }
  }

  return rankMultiTokenCandidates(candidates, params.query, (c) => c.detail, {
    limit,
    getBasename: (c) => c.label
  })
}
