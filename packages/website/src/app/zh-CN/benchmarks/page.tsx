import type { Metadata } from 'next'
import BenchmarksPage from '@/components/BenchmarksPage'
import {
  BENCHMARKS_ZH_DESCRIPTION,
  BENCHMARKS_ZH_TITLE,
  ORGANIZATION_SCHEMA_ID,
  WEBSITE_SCHEMA_ID,
  absoluteUrl,
  createPageMetadata,
  stringifyJsonLd
} from '@/lib/seo'

const PATH = '/zh-CN/benchmarks/'

export const metadata: Metadata = createPageMetadata({
  title: BENCHMARKS_ZH_TITLE,
  description: BENCHMARKS_ZH_DESCRIPTION,
  path: PATH,
  locale: 'zh_CN',
  type: 'article',
  languages: {
    'en-US': '/benchmarks/',
    'zh-CN': PATH
  },
  openGraphTitle: BENCHMARKS_ZH_TITLE,
  absoluteTitle: true
})

const pageUrl = absoluteUrl(PATH)
const articleJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  '@id': `${pageUrl}#article`,
  headline: BENCHMARKS_ZH_TITLE,
  description: BENCHMARKS_ZH_DESCRIPTION,
  url: pageUrl,
  inLanguage: 'zh-CN',
  isPartOf: { '@id': WEBSITE_SCHEMA_ID },
  author: { '@id': ORGANIZATION_SCHEMA_ID },
  publisher: { '@id': ORGANIZATION_SCHEMA_ID },
  mainEntityOfPage: pageUrl
}

export default function ChineseBenchmarksRoute() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: stringifyJsonLd(articleJsonLd) }}
      />
      <BenchmarksPage locale="zh-CN" />
    </>
  )
}
