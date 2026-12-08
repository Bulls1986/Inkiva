import type { Metadata } from 'next'
import EditorComparisonPage from '@/components/EditorComparisonPage'
import { MARKTEXT_COMPARISON_COPY, createComparisonFaqJsonLd } from '@/lib/comparisons'
import {
  MARKTEXT_COMPARISON_DESCRIPTION,
  MARKTEXT_COMPARISON_TITLE,
  ORGANIZATION_SCHEMA_ID,
  WEBSITE_SCHEMA_ID,
  absoluteUrl,
  createPageMetadata,
  stringifyJsonLd
} from '@/lib/seo'

const PATH = '/compare/marktext/'

export const metadata: Metadata = createPageMetadata({
  title: MARKTEXT_COMPARISON_TITLE,
  description: MARKTEXT_COMPARISON_DESCRIPTION,
  path: PATH,
  type: 'article',
  languages: {
    'en-US': PATH,
    'zh-CN': '/zh-CN/compare/marktext/'
  },
  openGraphTitle: MARKTEXT_COMPARISON_TITLE,
  absoluteTitle: true
})

const pageUrl = absoluteUrl(PATH)
const articleJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  '@id': `${pageUrl}#article`,
  headline: MARKTEXT_COMPARISON_TITLE,
  description: MARKTEXT_COMPARISON_DESCRIPTION,
  url: pageUrl,
  inLanguage: 'en-US',
  isPartOf: { '@id': WEBSITE_SCHEMA_ID },
  author: { '@id': ORGANIZATION_SCHEMA_ID },
  publisher: { '@id': ORGANIZATION_SCHEMA_ID },
  mainEntityOfPage: pageUrl
}
const faqJsonLd = createComparisonFaqJsonLd(MARKTEXT_COMPARISON_COPY.en.faqs, pageUrl)

export default function MarkTextComparison() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: stringifyJsonLd(articleJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: stringifyJsonLd(faqJsonLd) }}
      />
      <EditorComparisonPage locale="en" slug="marktext" />
    </>
  )
}
