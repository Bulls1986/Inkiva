import { escapeAttr, escapeHtml } from './sanitizer'

export interface TocEntry {
  readonly lvl: number
  readonly content: string
}

/**
 * Matches `packages/muya/src/utils/slug.ts` byte-for-byte so exported heading
 * IDs and TOC anchors stay identical across renderers.
 */
export function generateGithubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

/**
 * Strip common inline Markdown syntax to compute plain heading text for slugs
 * and TOC labels (e.g. `Use **bold** and [a link](https://x)` -> `Use bold and a link`).
 */
export function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, '$1')
    .trim()
}

export class SlugTracker {
  private readonly counts = new Map<string, number>()

  next(plainText: string): string {
    const base = generateGithubSlug(plainText)
    const seen = this.counts.get(base) ?? 0
    this.counts.set(base, seen + 1)
    return seen === 0 ? base : `${base}-${seen}`
  }
}

export function extractTocEntries(markdown: string): TocEntry[] {
  const entries: TocEntry[] = []
  const lines = markdown.replace(/\r\n|\r/g, '\n').split('\n')
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let startIdx = 0

  if (lines[0] === '---' || lines[0] === '+++') {
    const marker = lines[0]
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === marker) {
        startIdx = i + 1
        break
      }
    }
  }

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.replace(/^ {0,3}/, '')

    if (inFence) {
      const closeRe = new RegExp(`^\\${fenceChar}{${fenceLen},}[ \\t]*$`)
      if (closeRe.test(trimmed)) {
        inFence = false
        fenceChar = ''
        fenceLen = 0
      }
      continue
    }

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
    if (fenceMatch && !(fenceMatch[1][0] === '`' && fenceMatch[2].includes('`'))) {
      inFence = true
      fenceChar = fenceMatch[1][0]
      fenceLen = fenceMatch[1].length
      continue
    }

    const headingMatch = /^(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+[ \t]*)?$/.exec(trimmed)
    if (headingMatch) {
      const lvl = headingMatch[1].length
      const content = stripInlineMarkdown(headingMatch[2] ?? '')
      entries.push({ lvl, content })
    }
  }

  return entries
}

export function buildTocHtml(entries: readonly TocEntry[], title = 'Table of Contents'): string {
  if (entries.length === 0) return ''
  const tracker = new SlugTracker()
  const items = entries.map((entry) => {
    const slug = tracker.next(entry.content)
    const level = Math.max(1, Math.min(6, entry.lvl))
    return `<li class="toc-level-${level}"><a href="#${escapeAttr(slug)}">${escapeHtml(entry.content)}</a></li>`
  })
  return `<div class="toc-container"><p class="toc-title">${escapeHtml(title)}</p><ul class="toc-list">${items.join('')}</ul></div>`
}
