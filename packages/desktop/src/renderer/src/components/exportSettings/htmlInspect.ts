import { extractAuthorImageReferencesFromMarkdown } from '@shared/pdf/authorImageDimensions'
import type { HtmlExportInspectRequest } from '@shared/types/htmlExport'
import { resolveLocalImageSrc } from '@/util/resolveImageSrc'

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([^\s`~]*)/
const MATH_RE = /\$\$[\s\S]+?\$\$|(?<![\\$])\$[^$\n]+?\$/

// Base stylesheets (github-markdown-css + prism + exportStyle) ~ 24 KB;
// KaTeX CSS + 20 embedded woff2 fonts ~ 320 KB; typical Mermaid SVG ~ 25 KB.
const BASE_HTML_OVERHEAD_BYTES = 24 * 1024
const KATEX_INLINE_OVERHEAD_BYTES = 320 * 1024
const MERMAID_SVG_ESTIMATE_BYTES = 25 * 1024

export const buildHtmlExportInspectRequest = (
  markdown: string,
  pathname?: string | null
): HtmlExportInspectRequest => {
  const lines = markdown.split(/\r?\n/)
  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let mermaidCount = 0
  let plantumlCount = 0
  const proseLines: string[] = []

  for (const line of lines) {
    if (!activeFenceChar) {
      const openMatch = FENCE_OPEN_RE.exec(line)
      if (openMatch) {
        const fence = openMatch[1] ?? ''
        const info = (openMatch[2] ?? '').trim().toLowerCase()
        activeFenceChar = fence[0] === '~' ? '~' : '`'
        activeFenceLen = fence.length
        if (info === 'mermaid') mermaidCount += 1
        else if (info === 'plantuml') plantumlCount += 1
        continue
      }
      proseLines.push(line)
    } else {
      const trimmed = line.trim()
      if (
        trimmed.length >= activeFenceLen &&
        [...trimmed].every((ch) => ch === activeFenceChar)
      ) {
        activeFenceChar = null
        activeFenceLen = 0
      }
    }
  }

  const proseWithoutInlineCode = proseLines.join('\n').replace(/`[^`\n]+`/g, '')
  const hasMath = MATH_RE.test(proseWithoutInlineCode)

  const refs = extractAuthorImageReferencesFromMarkdown(markdown, (raw) =>
    resolveLocalImageSrc(raw)
  )
  const imageSources = refs.map((ref) => ref.sourceIdentity || ref.rawSrc).filter(Boolean)

  const mdBytes = new TextEncoder().encode(markdown).length
  const baseHtmlBytes =
    mdBytes +
    BASE_HTML_OVERHEAD_BYTES +
    (hasMath ? KATEX_INLINE_OVERHEAD_BYTES : 0) +
    mermaidCount * MERMAID_SVG_ESTIMATE_BYTES

  const baseDir =
    pathname && typeof window.path?.dirname === 'function'
      ? window.path.dirname(pathname)
      : null

  return {
    baseDir,
    imageSources,
    mermaidCount,
    plantumlCount,
    hasMath,
    baseHtmlBytes
  }
}

export const countRemoteImagesInMarkdown = (markdown: string): number => {
  if (!markdown) return 0
  const refs = extractAuthorImageReferencesFromMarkdown(markdown, (raw) =>
    resolveLocalImageSrc(raw)
  )
  const uniqueRemote = new Set<string>()
  for (const ref of refs) {
    const candidate = (ref.sourceIdentity || ref.rawSrc || '').trim()
    if (/^https?:\/\//i.test(candidate)) {
      uniqueRemote.add(candidate)
    }
  }
  return uniqueRemote.size
}

export const formatHtmlExportBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

let liveMarkdownProvider: (() => string) | null = null

export const setHtmlExportMarkdownProvider = (provider: (() => string) | null): void => {
  liveMarkdownProvider = provider
}

export const getHtmlExportMarkdown = (fallbackMarkdown = ''): string => {
  if (liveMarkdownProvider) {
    try {
      return liveMarkdownProvider()
    } catch {
      return fallbackMarkdown
    }
  }
  return fallbackMarkdown
}
