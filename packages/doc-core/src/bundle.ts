import { formatPathLineRef } from './lineRange'
import { sliceSections } from './outline'
import { stripFrontmatterAndComments } from './strip'
import { estimateTokensHeuristic } from './tokens'
import type { ContextBundleFileInput, ContextBundleOptions, ContextBundleResult } from './types'

const normalizePath = (raw: string): string => {
  const p = raw.replace(/\\/g, '/').trim()
  if (
    !p ||
    p.startsWith('/') ||
    /^[a-zA-Z]:/.test(p) ||
    p.includes('\0') ||
    p.split('/').some((s) => !s || s === '.' || s === '..')
  ) {
    throw new Error(`Unsafe relativePath: ${raw}`)
  }
  return p
}

const escXml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const maxTicks = (s: string): number => {
  let max = 0
  let cur = 0
  for (let i = 0; i < s.length; i++) {
    cur = s.charCodeAt(i) === 0x60 ? cur + 1 : 0
    if (cur > max) max = cur
  }
  return max
}

export function buildContextBundle(
  inputs: readonly ContextBundleFileInput[],
  options?: ContextBundleOptions
): ContextBundleResult {
  const format = options?.format ?? 'xml'
  const includeTree = options?.includeDirectoryTree ?? true
  const stripFm = options?.stripFrontmatter ?? false
  const stripComments = options?.stripHtmlComments ?? false
  const includeSubsections = options?.includeSubsections ?? true
  const doStrip = stripFm || stripComments

  let totalTokens = 0
  const entries = inputs.map((input) => {
    const relativePath = normalizePath(input.relativePath)
    let segs: Array<{ startLine: number; endLine: number; title?: string; content: string }>
    if (input.sectionIds && input.sectionIds.length > 0) {
      segs = sliceSections(input.content, input.sectionIds, { includeSubsections }).map((s) => ({
        startLine: s.startLine,
        endLine: s.endLine,
        title: s.title,
        content: doStrip
          ? stripFrontmatterAndComments(s.content, { stripFrontmatter: stripFm, stripHtmlComments: stripComments }).content
          : s.content
      }))
    } else {
      const norm = input.content.replace(/\r\n?/g, '\n')
      const res = doStrip
        ? stripFrontmatterAndComments(norm, { stripFrontmatter: stripFm, stripHtmlComments: stripComments })
        : { content: norm, leadingRemovedLines: 0 }
      const startLine = 1 + res.leadingRemovedLines
      const endLine = Math.max(startLine, norm ? norm.split('\n').length : 1)
      segs = [{ startLine, endLine, content: res.content }]
    }

    const tokens = segs.reduce((sum, s) => sum + estimateTokensHeuristic(s.content).tokens, 0)
    totalTokens += tokens
    return { relativePath, tokens, segs }
  })

  const files = entries.map((e) => ({
    relativePath: e.relativePath,
    tokens: e.tokens,
    share: totalTokens > 0 ? e.tokens / totalTokens : 0,
    ranges: e.segs.map(({ startLine, endLine, title }) => (title ? { startLine, endLine, title } : { startLine, endLine }))
  }))

  const out: string[] = []
  if (format === 'xml') {
    out.push('<context_bundle>')
    if (includeTree && entries.length > 0) out.push('<directory_tree>', ...entries.map((e) => escXml(e.relativePath)), '</directory_tree>')
    for (const e of entries) {
      for (const s of e.segs) {
        const lines = s.endLine > s.startLine ? `L${s.startLine}-L${s.endLine}` : `L${s.startLine}`
        const title = s.title ? ` section="${escXml(s.title)}"` : ''
        out.push(`<file path="${escXml(e.relativePath)}" lines="${lines}"${title}>`, s.content.replace(/<\/(file|context_bundle)>/gi, '<\\/$1>'), '</file>')
      }
    }
    out.push('</context_bundle>')
  } else {
    if (includeTree && entries.length > 0) out.push('## Files', ...entries.map((e) => `- \`${e.relativePath}\``), '')
    for (const e of entries) {
      for (const s of e.segs) {
        const ref = formatPathLineRef(e.relativePath, s.startLine, s.endLine)
        const fence = '`'.repeat(Math.max(3, maxTicks(s.content) + 1))
        out.push(s.title ? `## \`${ref}\` (${s.title})` : `## \`${ref}\``, `${fence}markdown`, s.content, fence, '')
      }
    }
  }

  return {
    output: out.join('\n').trimEnd(),
    totalTokens,
    overBudget: options?.maxTokenBudget !== undefined ? totalTokens > options.maxTokenBudget : false,
    files
  }
}
