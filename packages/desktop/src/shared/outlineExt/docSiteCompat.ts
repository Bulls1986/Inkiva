import type {
  DocSiteCompatResult,
  DocSiteFramework,
  DocSitePreviewDirective
} from '@shared/types/outlineExt'

function sanitizeDirectiveText(raw: string): { sanitized: string; blockedCount: number } {
  let blockedCount = 0
  let out = raw

  const dangerPatterns = [
    /<script\b[^>]*>[\s\S]*?<\/script\s*>|<script\b[^>]*\/\s*>/gi,
    /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    /\b(?:javascript|vbscript)\s*:[^)\s"'>]*/gi,
    /<(?:iframe|object|embed)\b[^>]*>/gi
  ]

  for (const pat of dangerPatterns) {
    out = out.replace(pat, () => {
      blockedCount++
      return '[blocked]'
    })
  }

  out = out
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

  return { sanitized: out, blockedCount }
}

function parseLeadingFrontmatter(lines: readonly string[]): {
  frontmatter: Record<string, string>
  startContentIndex: number
} {
  if (lines[0]?.trim() !== '---') {
    return { frontmatter: {}, startContentIndex: 0 }
  }
  const frontmatter: Record<string, string> = {}
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '---' || trimmed === '...') {
      return { frontmatter, startContentIndex: i + 1 }
    }
    const colon = trimmed.indexOf(':')
    if (colon > 0) {
      const k = trimmed.slice(0, colon).trim()
      const v = trimmed.slice(colon + 1).trim().replace(/^['"]|['"]$/g, '')
      if (k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        frontmatter[k] = v
      }
    }
  }
  return { frontmatter: {}, startContentIndex: 0 }
}

/**
 * Statically detect the open-source static-site generator framework from workspace file paths
 * or Markdown content without reading or mutating disk files.
 */
export function detectDocSiteFramework(
  configPaths: readonly string[] = [],
  markdown = ''
): DocSiteFramework {
  const joined = configPaths.map((p) => p.replace(/\\/g, '/').toLowerCase()).join('\n')
  if (joined.includes('docusaurus.config')) return 'docusaurus'
  if (joined.includes('.vitepress')) return 'vitepress'
  if (joined.includes('hugo.toml') || joined.includes('hugo.yaml') || joined.includes('config.toml')) {
    return 'hugo'
  }
  if (joined.includes('_config.yml') && (joined.includes('source/_posts') || joined.includes('hexo'))) {
    return 'hexo'
  }
  if (joined.includes('_config.yml')) return 'hexo'

  if (/\{\{<\s*[a-zA-Z0-9_-]+/.test(markdown)) return 'hugo'
  if (/\{%\s*[a-zA-Z0-9_-]+/.test(markdown)) return 'hexo'
  if (/^:::\s*(tip|warning|danger|info|note|details)\b/m.test(markdown)) return 'vitepress'
  return 'generic'
}

/**
 * Parse and normalize Docusaurus / VitePress / Hugo / Hexo syntax blocks in strict read-only
 * mode with 1-based source line mappings and XSS sanitization.
 */
export function parseDocSiteCompatPreview(
  markdown: string,
  options?: { configPaths?: readonly string[] }
): DocSiteCompatResult {
  const normalized = markdown.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const framework = detectDocSiteFramework(options?.configPaths ?? [], normalized)
  const { frontmatter, startContentIndex } = parseLeadingFrontmatter(lines)

  const directives: DocSitePreviewDirective[] = []
  let blockedXssCount = 0
  let fenceMarker: string | null = null

  for (let i = startContentIndex; i < lines.length; i++) {
    const trimmed = lines[i].trim()

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMarker !== null) {
      if (trimmed.startsWith(fenceMarker[0]) && trimmed.length >= fenceMarker.length && /^[`~]+\s*$/.test(trimmed)) {
        fenceMarker = null
      }
      continue
    }
    if (fenceMatch) {
      fenceMarker = fenceMatch[1]
      continue
    }

    // Docusaurus / VitePress :::container blocks
    const containerOpen = /^:::\s*([a-zA-Z0-9_-]+)(?:\s+(.*))?$/.exec(trimmed)
    if (containerOpen) {
      const tagName = containerOpen[1].toLowerCase()
      const title = (containerOpen[2] ?? tagName).trim()
      const startLine = i + 1
      let endIdx = lines.length - 1
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === ':::') {
          endIdx = j
          break
        }
      }
      const inner = lines.slice(i + 1, endIdx).join('\n').trim()
      const { sanitized, blockedCount } = sanitizeDirectiveText(inner)
      const safeTitle = sanitizeDirectiveText(title)
      blockedXssCount += blockedCount + safeTitle.blockedCount
      directives.push({
        kind: 'container',
        framework: framework === 'generic' ? 'vitepress' : framework,
        tagName,
        title,
        rawContent: inner,
        sanitizedHtml: `<div class="docsite-callout docsite-${tagName}"><strong>${safeTitle.sanitized}</strong><div>${sanitized}</div></div>`,
        startLine,
        endLine: endIdx + 1
      })
      i = endIdx
      continue
    }

    // Single-line Hugo paired shortcodes {{< tag ... >}}...{{< /tag >}}
    const hugoMatch = /\{\{<\s*([a-zA-Z0-9_-]+)(?:\s+([^>]*?))?\s*>\}\}([\s\S]*?)\{\{<\s*\/\1\s*>\}\}/.exec(trimmed)
    if (hugoMatch) {
      const tagName = hugoMatch[1].toLowerCase()
      const title = (hugoMatch[2] ?? tagName).trim()
      const inner = hugoMatch[3].trim()
      const { sanitized, blockedCount } = sanitizeDirectiveText(inner)
      const safeTitle = sanitizeDirectiveText(title)
      blockedXssCount += blockedCount + safeTitle.blockedCount
      directives.push({
        kind: 'shortcode',
        framework: 'hugo',
        tagName,
        title,
        rawContent: inner,
        sanitizedHtml: `<aside class="hugo-shortcode hugo-${tagName}" data-arg="${safeTitle.sanitized}">${sanitized}</aside>`,
        startLine: i + 1,
        endLine: i + 1
      })
      continue
    }

    // Hexo tags {% tag ... %}...{% endtag %}
    const hexoMatch = /\{%\s*([a-zA-Z0-9_-]+)(?:\s+([^%]*?))?\s*%\}([\s\S]*?)\{%\s*end\1\s*%\}/.exec(trimmed)
    if (hexoMatch) {
      const tagName = hexoMatch[1].toLowerCase()
      const title = (hexoMatch[2] ?? tagName).trim()
      const inner = hexoMatch[3].trim()
      const { sanitized, blockedCount } = sanitizeDirectiveText(inner)
      const safeTitle = sanitizeDirectiveText(title)
      blockedXssCount += blockedCount + safeTitle.blockedCount
      directives.push({
        kind: 'hexo-tag',
        framework: 'hexo',
        tagName,
        title,
        rawContent: inner,
        sanitizedHtml: `<aside class="hexo-tag hexo-${tagName}" data-arg="${safeTitle.sanitized}">${sanitized}</aside>`,
        startLine: i + 1,
        endLine: i + 1
      })
    }
  }

  return {
    framework,
    frontmatter,
    directives,
    blockedXssCount,
    readOnlyVerified: true
  }
}
