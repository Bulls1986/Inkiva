import { detectFrontmatterEnd, isFenceClose, matchFenceOpen } from '@inkiva/doc-core'
import { parseFrontmatterProperties } from '../markdown/frontmatterProperties'
import type { WorkspaceIndexEntry, WorkspaceIndexHeading } from '../types/workspaceIndex'

const ATX_HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*$/
const TASK_LINE_RE = /^[ \t]*[-*+][ \t]+\[([ xX])\](?:[ \t]+|$)/
const INLINE_TAG_RE = /(?:^|[\s([{"'：，、（【])#([\p{L}\p{N}_/.-]+)/gu
const INLINE_LINK_OR_IMAGE_RE = /(!)?\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g
const HTML_IMG_RE = /<img\b[^>]*\bsrc\s*=/i
const INLINE_CODE_SPAN_RE = /(`+)([^`]*?)\1/g
const HEX_COLOR_RE = /^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const PURE_DIGITS_RE = /^\d+$/
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const FM_INLINE_LIST_TAG_RE = /^tags[ \t]*:[ \t]*\[([^\]]*)\][ \t]*$/i
const FM_SINGLE_TAG_RE = /^tags?[ \t]*:[ \t]*(.+)$/i
const FM_LIST_START_RE = /^tags[ \t]*:[ \t]*$/i

function normalizeTag(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^#+/, '')
    .replace(/\.+$/, '')
    .trim()
  if (!cleaned) return null
  if (HEX_COLOR_RE.test(cleaned) || PURE_DIGITS_RE.test(cleaned)) return null
  return cleaned
}

function resolvePosixRelativeLink(fromRelativePath: string, rawDest: string): string | null {
  let cleaned = rawDest.trim()
  if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
    cleaned = cleaned.slice(1, -1).trim()
  }
  if (!cleaned || cleaned.startsWith('#') || URL_SCHEME_RE.test(cleaned)) return null
  const withoutHash = cleaned.split('#')[0] ?? ''
  const withoutQuery = withoutHash.split('?')[0] ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(withoutQuery).replace(/\\/g, '/').trim()
  } catch {
    decoded = withoutQuery.replace(/\\/g, '/').trim()
  }
  if (!decoded || decoded.startsWith('/')) return null

  const baseDir = fromRelativePath.replace(/\\/g, '/').split('/').slice(0, -1)
  const parts = decoded.split('/')
  const stack = [...baseDir]
  for (const seg of parts) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (stack.length === 0) return null
      stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack.length > 0 ? stack.join('/') : null
}

function extractFrontmatterTags(lines: readonly string[], fmEnd: number): string[] {
  if (fmEnd <= 0 || lines[0]?.trim() !== '---') return []
  const tags: string[] = []
  let inList = false

  for (let i = 1; i < fmEnd; i += 1) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (inList) {
      if (/^[ \t]*-[ \t]+/.test(line)) {
        const val = normalizeTag(trimmed.slice(1))
        if (val) tags.push(val)
        continue
      }
      if (/^[A-Za-z0-9_.-]+[ \t]*:/.test(trimmed)) {
        inList = false
      }
    }

    const inlineList = trimmed.match(FM_INLINE_LIST_TAG_RE)
    if (inlineList?.[1]) {
      for (const item of inlineList[1].split(',')) {
        const val = normalizeTag(item)
        if (val) tags.push(val)
      }
      continue
    }

    if (FM_LIST_START_RE.test(trimmed)) {
      inList = true
      continue
    }

    const single = trimmed.match(FM_SINGLE_TAG_RE)
    if (single?.[1]) {
      for (const item of single[1].split(',')) {
        const val = normalizeTag(item)
        if (val) tags.push(val)
      }
    }
  }

  return tags
}

function stripInlineCode(line: string): string {
  return line.replace(INLINE_CODE_SPAN_RE, (full) => ' '.repeat(full.length))
}

function basenameTitle(relativePath: string): string {
  const name = relativePath.replace(/\\/g, '/').split('/').pop() ?? relativePath
  return name.replace(/\.(?:md|markdown)$/i, '') || relativePath
}

export function extractWorkspaceDocumentMetadata(
  relativePath: string,
  markdown: string,
  meta: { sizeBytes: number; mtimeMs: number }
): WorkspaceIndexEntry {
  const normalizedRel = relativePath.replace(/\\/g, '/')
  const parsedFm = parseFrontmatterProperties(markdown ?? '')
  const frontmatter: Record<string, string> = {}
  for (const prop of parsedFm.properties) {
    frontmatter[prop.key] = prop.value
  }

  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  const fmEnd = detectFrontmatterEnd(lines)
  if (!parsedFm.supported && fmEnd > 0 && lines[0]?.trim() === '---') {
    for (let i = 1; i < fmEnd; i += 1) {
      const rawLine = lines[i] ?? ''
      if (!rawLine || /^[ \t]/.test(rawLine) || rawLine.trim().startsWith('#')) continue
      const kv = /^([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.+)$/.exec(rawLine.trim())
      if (kv?.[1] && kv[2] !== undefined) {
        const val = kv[2].trim().replace(/^["']|["']$/g, '')
        if (val) frontmatter[kv[1]] = val
      }
    }
  }
  const tagSet = new Set<string>(extractFrontmatterTags(lines, fmEnd))
  const headings: WorkspaceIndexHeading[] = []
  const outlinksSet = new Set<string>()

  let todoTotal = 0
  let todoOpen = 0
  let hasCodeBlocks = false
  let hasImages = false
  let fence: { char: string; len: number } | null = null

  const startLine = fmEnd > 0 ? fmEnd + 1 : 0
  for (let i = startLine; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (!fence) {
      const opened = matchFenceOpen(line)
      if (opened) {
        fence = opened
        hasCodeBlocks = true
        continue
      }
    } else {
      if (isFenceClose(line, fence.char, fence.len)) {
        fence = null
      }
      continue
    }

    const headingMatch = ATX_HEADING_RE.exec(line)
    if (headingMatch?.[1] && headingMatch[2]) {
      headings.push({
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
        line: i + 1
      })
    }

    const taskMatch = TASK_LINE_RE.exec(line)
    if (taskMatch) {
      todoTotal += 1
      if ((taskMatch[1] ?? ' ') === ' ') todoOpen += 1
    }

    const cleanLine = stripInlineCode(line)
    if (HTML_IMG_RE.test(cleanLine)) {
      hasImages = true
    }

    INLINE_LINK_OR_IMAGE_RE.lastIndex = 0
    let linkMatch: RegExpExecArray | null
    while ((linkMatch = INLINE_LINK_OR_IMAGE_RE.exec(cleanLine)) !== null) {
      if (linkMatch[1] === '!') {
        hasImages = true
      } else if (linkMatch[3]) {
        const resolved = resolvePosixRelativeLink(normalizedRel, linkMatch[3])
        if (resolved && /\.(?:md|markdown)$/i.test(resolved) && resolved !== normalizedRel) {
          outlinksSet.add(resolved)
        }
      }
    }

    INLINE_TAG_RE.lastIndex = 0
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = INLINE_TAG_RE.exec(cleanLine)) !== null) {
      if (tagMatch[1]) {
        const tag = normalizeTag(tagMatch[1])
        if (tag) tagSet.add(tag)
      }
    }
  }

  const title =
    (typeof frontmatter.title === 'string' && frontmatter.title.trim()) ||
    headings[0]?.text ||
    basenameTitle(normalizedRel)

  return {
    relativePath: normalizedRel,
    title,
    sizeBytes: meta.sizeBytes,
    mtimeMs: meta.mtimeMs,
    frontmatter,
    frontmatterSupported: parsedFm.supported,
    tags: Array.from(tagSet),
    headings,
    todoTotal,
    todoOpen,
    hasCodeBlocks,
    hasImages,
    outlinks: Array.from(outlinksSet)
  }
}
