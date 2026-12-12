import type { Metadata } from 'next'

export const SITE_URL = 'https://www.inkiva.net'
export const SITE_NAME = 'Inkiva · 墨映'
export const REPOSITORY_URL = 'https://github.com/Bulls1986/Inkiva'
export const RELEASES_URL = `${REPOSITORY_URL}/releases`
export const PUBLISHER_NAME = 'Bulls1986'

export const DEFAULT_TITLE = 'Inkiva Markdown Editor · 墨映 — Free, Open-Source WYSIWYG'
export const DEFAULT_DESCRIPTION =
  'Inkiva (墨映) is a free, open-source WYSIWYG Markdown desktop editor for Windows and macOS. Edit ordinary CommonMark/GFM files in place, with local navigation, history and recovery.'
export const DOCS_DESCRIPTION =
  'User guides, reference and developer documentation for Inkiva (墨映), the free, open-source WYSIWYG Markdown desktop editor.'

export const TYPO_COMPARISON_TITLE =
  'Typora vs MarkText vs Inkiva (2026): Desktop Markdown Editors & MarkText Alternative'
export const TYPO_COMPARISON_DESCRIPTION =
  'Compare Typora ($14.99, 1.14.x/2.0 Beta), MarkText (MIT, v0.24.0+) & Inkiva (GPL-3.0): tabs, local history, section folding & PDF export.'
export const MARKTEXT_COMPARISON_TITLE =
  'Inkiva vs MarkText (2026): Active MarkText Alternative (GPL-3.0 vs MIT)'
export const MARKTEXT_COMPARISON_DESCRIPTION =
  'MarkText alternative built on v0.24.0+ (MIT): compare Inkiva (GPL-3.0) on Windows/macOS tabs, local history Diff, image captions & paginated PDF.'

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
          'In-place WYSIWYG Markdown editing with persistent heading folding and syntax-highlighted source mode',
          'CommonMark, GitHub Flavored Markdown, 5 GitHub Alerts, collapsible callouts, YAML frontmatter folding, and footnotes',
          'Ordinary local Markdown files and folders with relative links, backlinks, broken-link repair, and unreferenced local image cleanup',
          'Tabs, two-pane editing, document outline, Quick Open, folder search, and grouped folder-wide find and replace',
          'Local history with named checkpoints and diff restore, autosave, and crash recovery',
          'Offline multi-language spellchecking, KaTeX mathematics, and Mermaid, PlantUML, Flowchart, and Vega-Lite diagrams',
          'Paginated PDF preview and export, self-contained single-file Base64 HTML export, clean rich-text copy, and native document import',
          'Windows x64 and macOS desktop applications under GPL-3.0'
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
