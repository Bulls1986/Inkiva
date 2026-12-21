import type { Metadata } from 'next'
import BenchmarksPage from '@/components/BenchmarksPage'
import {
  BENCHMARKS_DESCRIPTION,
  BENCHMARKS_TITLE,
  ORGANIZATION_SCHEMA_ID,
  WEBSITE_SCHEMA_ID,
  absoluteUrl,
  createPageMetadata,
  stringifyJsonLd
} from '@/lib/seo'

const PATH = '/benchmarks/'

export const metadata: Metadata = createPageMetadata({
  title: BENCHMARKS_TITLE,
  description: BENCHMARKS_DESCRIPTION,
  path: PATH,
  type: 'article',
  languages: {
    'en-US': PATH,
    'zh-CN': '/zh-CN/benchmarks/'
  },
  openGraphTitle: BENCHMARKS_TITLE,
  absoluteTitle: true
})

const pageUrl = absoluteUrl(PATH)
const articleJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  '@id': `${pageUrl}#article`,
  headline: BENCHMARKS_TITLE,
  description: BENCHMARKS_DESCRIPTION,
  url: pageUrl,
  inLanguage: 'en-US',
  isPartOf: { '@id': WEBSITE_SCHEMA_ID },
  author: { '@id': ORGANIZATION_SCHEMA_ID },
  publisher: { '@id': ORGANIZATION_SCHEMA_ID },
  mainEntityOfPage: pageUrl
}

export default function BenchmarksRoute() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: stringifyJsonLd(articleJsonLd) }}
      />
      <BenchmarksPage locale="en" />
    </>
  )
}
