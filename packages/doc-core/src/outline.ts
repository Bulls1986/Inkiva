import { estimateTokensHeuristic, lineTokenPrefix } from './tokens'
import type { OutlineSection, SliceOptions, SlicedSection } from './types'

export const detectFrontmatterEnd = (lines: readonly string[]): number => {
  if (lines.length === 0) return -1
  const first = lines[0].trim()
  if (first !== '---' && first !== '+++') return -1
  const end = first === '---' ? (s: string) => s === '---' || s === '...' : (s: string) => s === '+++'
  for (let i = 1; i < lines.length; i++) if (end(lines[i].trim())) return i
  return -1
}

export const matchFenceOpen = (line: string): { char: string; len: number } | null => {
  const m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
  return m && !(m[1][0] === '`' && m[2].includes('`')) ? { char: m[1][0], len: m[1].length } : null
}

export const isFenceClose = (line: string, char: string, minLen: number): boolean => {
  const m = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)
  return Boolean(m && m[1][0] === char && m[1].length >= minLen)
}

const slugify = (title: string): string =>
  title.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'section'

export function parseOutlineWithLines(markdown: string): OutlineSection[] {
  if (!markdown) return []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const fmEnd = detectFrontmatterEnd(lines)
  const raw: Array<{ level: 1 | 2 | 3 | 4 | 5 | 6; title: string; startLine: number }> = []
  let fence: { char: string; len: number } | null = null

  for (let i = fmEnd + 1; i < lines.length; i++) {
    const line = lines[i]
    if (fence) {
      if (isFenceClose(line, fence.char, fence.len)) fence = null
      continue
    }
    const open = matchFenceOpen(line)
    if (open) {
      fence = open
      continue
    }
    const hm = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/)
    if (hm) {
      raw.push({ level: hm[1].length as 1 | 2 | 3 | 4 | 5 | 6, title: (hm[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim(), startLine: i + 1 })
    }
  }

  const endLines = new Int32Array(raw.length)
  const ls: number[] = []
  for (let i = 0; i < raw.length; i++) {
    while (ls.length && raw[ls[ls.length - 1]].level >= raw[i].level) {
      const p = ls.pop()
      if (p !== undefined) endLines[p] = raw[i].startLine - 1
    }
    ls.push(i)
  }
  for (const p of ls) endLines[p] = lines.length

  const est = lineTokenPrefix(lines)
  const stack: Array<{ level: number; title: string }> = []
  return raw.map((h, idx) => {
    while (stack.length > 0 && stack[stack.length - 1].level >= h.level) stack.pop()
    stack.push({ level: h.level, title: h.title })
    const endLine = endLines[idx]
    const ownContentEndLine = idx + 1 < raw.length ? raw[idx + 1].startLine - 1 : lines.length
    const slug = slugify(h.title)
    return {
      id: `L${h.startLine}:${slug}`,
      level: h.level,
      title: h.title,
      slug,
      headingPath: stack.map((s) => s.title),
      startLine: h.startLine,
      endLine,
      ownContentEndLine,
      tokenEstimate: est(h.startLine - 1, endLine - 1)
    }
  })
}

export function sliceSections(markdown: string, sectionIds: readonly string[], options?: SliceOptions): SlicedSection[] {
  if (!markdown || sectionIds.length === 0) return []
  const includeSubsections = options?.includeSubsections ?? true
  const wanted = new Set(sectionIds)
  const selected = parseOutlineWithLines(markdown).filter((s) => wanted.has(s.id))
  if (selected.length === 0) return []
  const filtered = includeSubsections
    ? selected.filter((s) => !selected.some((o) => o !== s && o.startLine <= s.startLine && o.endLine >= s.endLine))
    : selected
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  return filtered.map((s) => {
    const endLine = includeSubsections ? s.endLine : s.ownContentEndLine
    const content = lines.slice(s.startLine - 1, endLine).join('\n')
    return { id: s.id, title: s.title, headingPath: s.headingPath, startLine: s.startLine, endLine, content, tokens: estimateTokensHeuristic(content).tokens }
  })
}
