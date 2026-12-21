import type { Metadata } from 'next'

export const SITE_URL = 'https://www.inkiva.net'
export const SITE_NAME = 'Inkiva · 墨映'
export const REPOSITORY_URL = 'https://github.com/Bulls1986/Inkiva'
export const RELEASES_URL = `${REPOSITORY_URL}/releases`
export const PUBLISHER_NAME = 'Bulls1986'

export const DEFAULT_TITLE = 'Inkiva · 墨映 — Free Open-Source WYSIWYG Markdown Editor'
export const DEFAULT_DESCRIPTION =
  'Free, open-source WYSIWYG Markdown editor for Windows & macOS: editable split view, zero-vault table/kanban/canvas, sidecar Track Changes, Typst/DOCX/PDF & CLI/MCP.'
export const DOCS_DESCRIPTION =
  'User guides, reference and developer documentation for Inkiva (墨映), the free, open-source WYSIWYG Markdown desktop editor.'

export const TYPO_COMPARISON_TITLE =
  'Typora vs MarkText vs Inkiva (2026): Free Open-Source Editor'
export const TYPO_COMPARISON_DESCRIPTION =
  'Compare Typora ($14.99), MarkText (MIT) & Inkiva (free, GPL-3.0): editable split, zero-vault Kanban/Canvas, sidecar Track Changes, Typst/PDF & CLI/MCP.'
export const MARKTEXT_COMPARISON_TITLE =
  'Inkiva vs MarkText (2026): Free Alternative (GPL-3.0 vs MIT)'
export const MARKTEXT_COMPARISON_DESCRIPTION =
  'Built on MarkText (v0.24.0+, MIT): see how Inkiva (GPL-3.0) adds editable split, zero-vault Kanban/Canvas, sidecar review, AES-256-GCM lock & CLI/MCP.'

export const BENCHMARKS_TITLE =
  'Inkivaya Engine Benchmarks: 21/21 Real-Device & 27/27 CI Gates'
export const BENCHMARKS_DESCRIPTION =
  'Measured Inkivaya vs legacy Muya benchmarks: 6.9 ms 8-tab cold switch (37.07×), 0.2 ms p95 CJK typing, 0 untouched-paragraph byte drift & 0.511 MB cold tab RAM.'
export const BENCHMARKS_ZH_TITLE =
  'Inkivaya 自研引擎性能基准：真机 21/21 与 CI 27/27 实测'
export const BENCHMARKS_ZH_DESCRIPTION =
  'Inkiva 自研 Inkivaya vs 旧核 Muya 同口径实测：8-Tab 冷切 6.9 ms（37.07×）、富中文打字 p95 0.2 ms、未编辑段落 0 处字节漂移、冷 Tab 内存 0.511 MB。'

export const SOCIAL_IMAGE = {
  url: `${SITE_URL}/assets/inkiva-og.png`,
  width: 1200,
  height: 630,
  alt: 'Inkiva Markdown Editor — document-first WYSIWYG Markdown editing'
} as const

export const SITEMAP_URL = `${SITE_URL}/sitemap.xml`
export const ORGANIZATION_SCHEMA_ID = `${SITE_URL}/#organization`
export const WEBSITE_SCHEMA_ID = `${SITE_URL}/#website`
export const SOFTWARE_SCHEMA_ID = `${SITE_URL}/#software`

export const LANGUAGE_ALTERNATES = {
  'x-default': '/',
  'en-US': '/',
  'zh-CN': '/zh-CN/'
} as const

/** Return the canonical path used by the static export. */
export function canonicalPath(path = '/'): string {
  const normalized = path.trim()
  if (!normalized || normalized === '/') return '/'
  return `/${normalized.replace(/^\/+|\/+$/g, '')}/`
}

/** Build a final, absolute URL for an indexable HTML route. */
export function absoluteUrl(path = '/'): string {
  return `${SITE_URL}${canonicalPath(path)}`
}

/** Build an absolute URL for a static asset, which must not gain a route slash. */
export function absoluteAssetUrl(path: string): string {
  return `${SITE_URL}/${path.replace(/^\/+/, '')}`
}

export function stringifyJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

export function createPageMetadata({
  title,
  description,
  path,
  locale = 'en_US',
  type = 'website',
  languages,
  openGraphTitle = title,
  absoluteTitle = false
}: {
  title: string
  description: string
  path: string
  locale?: string
  type?: 'website' | 'article'
  languages?: Record<string, string>
  openGraphTitle?: string
  absoluteTitle?: boolean
}): Metadata {
  const url = absoluteUrl(path)

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: {
      canonical: url,
      ...(languages ? { languages } : {})
    },
    openGraph: {
      type,
      url,
      siteName: SITE_NAME,
      title: openGraphTitle,
      description,
      locale,
      images: [SOCIAL_IMAGE]
    },
    twitter: {
      card: 'summary_large_image',
      title: openGraphTitle,
      description,
      images: [SOCIAL_IMAGE]
    }
  }
}

export function createSiteJsonLd(softwareVersion: string) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': ORGANIZATION_SCHEMA_ID,
        name: PUBLISHER_NAME,
        url: 'https://github.com/Bulls1986',
        logo: absoluteAssetUrl('/assets/inkiva-logo.svg'),
        sameAs: [REPOSITORY_URL]
      },
      {
        '@type': 'WebSite',
        '@id': WEBSITE_SCHEMA_ID,
        url: absoluteUrl('/'),
        name: SITE_NAME,
        alternateName: ['Inkiva', '墨映', 'Inkiva Markdown Editor'],
        description: DEFAULT_DESCRIPTION,
        inLanguage: ['en-US', 'zh-CN'],
        publisher: { '@id': ORGANIZATION_SCHEMA_ID }
      },
      {
        '@type': 'SoftwareApplication',
        '@id': SOFTWARE_SCHEMA_ID,
        name: 'Inkiva Markdown Editor',
        alternateName: ['Inkiva', 'Inkiva · 墨映', '墨映 Markdown 编辑器'],
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Windows 10 or 11 x64, macOS Intel, macOS Apple silicon',
        description: DEFAULT_DESCRIPTION,
        url: absoluteUrl('/'),
        image: absoluteAssetUrl('/assets/inkiva-og.png'),
        license: `${REPOSITORY_URL}/blob/develop/LICENSE`,
        author: { '@id': ORGANIZATION_SCHEMA_ID },
        publisher: { '@id': ORGANIZATION_SCHEMA_ID },
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          url: RELEASES_URL
        },
        downloadUrl: `${REPOSITORY_URL}/releases/latest`,
        softwareVersion,
        featureList: [
          'In-place WYSIWYG Markdown editing with persistent H1-H6 heading folding, same-level Outline drag-and-drop section reorder, <details> blocks, wide table sorting & formulas, and CodeMirror 6 source mode',
          'Editable two-pane split view (synchronized WYSIWYG + CodeMirror 6 mirror or two independent documents), multi-chapter reading, and fast plain-text opening for .json, .yaml, .toml, and .txt files',
          'CommonMark, GitHub Flavored Markdown, 5 GitHub Alerts, collapsible callouts, definition lists, YAML frontmatter property bar and local templates, and footnotes',
          'Zero-vault workspace with standard relative link/image/#heading autocomplete, backlinks, automatic link repair on rename/move, and folder-only 5-mode view morphing (Tree, Table, Kanban, Gantt, .canvas)',
          'Sidecar inline Track Changes, 3-way merge, and read-only Git Gutter (view.inline-review) plus single-document AES-256-GCM + Scrypt local encryption and OS read-only Save As recovery',
          'Local history with named checkpoints and diff restore, external SHA-256 reload diff recovery, autosave, and crash recovery',
          'Full-screen --- slideshow mode, paginated PDF preview/export with publishing presets, self-contained single-file Base64 HTML export, single-directory batch PDF/HTML export, local Typst PDF, Pandoc DOCX/ODT/EPUB/PPTX, and TextBundle v2',
          'Typora .css theme import, multi-snippet custom CSS management, Light/Dark/Paper appearances, custom KaTeX macros, and BibTeX/CSL-JSON citations',
          'Offline multi-language spellchecking, opt-in LanguageTool plugin, lazy-rendered KaTeX/Mermaid/PlantUML/D2/Typst diagrams, .svg whiteboard, and ImageLightbox with mosaic redaction, EXIF stripping & offline OCR',
          'Standalone @inkiva/cli, scoped stdio @inkiva/mcp (.inkivaignore, --allow/--deny, mcp scope-check), offline remote-image privacy mode, preflight/hook runner, and Context Bundle packaging for Windows x64 and macOS under GPL-3.0'
        ]
      }
    ]
  }
}

export function createDocumentationJsonLd({
  title,
  description,
  path,
  inLanguage = 'en-US'
}: {
  title: string
  description: string
  path: string
  inLanguage?: 'en-US' | 'zh-CN'
}) {
  const url = absoluteUrl(path)

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        '@id': `${url}#article`,
        headline: title,
        description,
        url,
        inLanguage,
        isPartOf: { '@id': WEBSITE_SCHEMA_ID },
        author: { '@id': ORGANIZATION_SCHEMA_ID },
        publisher: { '@id': ORGANIZATION_SCHEMA_ID },
        mainEntityOfPage: { '@id': `${url}#page` }
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: absoluteUrl('/') },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Documentation',
            item: absoluteUrl('/docs/')
          },
          { '@type': 'ListItem', position: 3, name: title, item: url }
        ]
      }
    ]
  }
}
