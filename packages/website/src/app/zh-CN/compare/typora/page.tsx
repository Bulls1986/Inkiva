import type { Metadata } from 'next'
import EditorComparisonPage from '@/components/EditorComparisonPage'
import { TYPORA_COMPARISON_COPY, createComparisonFaqJsonLd } from '@/lib/comparisons'
import {
  ORGANIZATION_SCHEMA_ID,
  WEBSITE_SCHEMA_ID,
  absoluteUrl,
  createPageMetadata,
  stringifyJsonLd
} from '@/lib/seo'

const TITLE = 'Typora、MarkText 与 Inkiva 对比 (2026)：免费 Markdown 编辑器'
const DESCRIPTION =
  '横向对比 Typora（14.99 美元）、MarkText（MIT）与 Inkiva（GPL-3.0）：Windows 多标签、本地历史、长文折叠、分页 PDF 预览与单文件 HTML 导出。'
const PATH = '/zh-CN/compare/typora/'

export const metadata: Metadata = createPageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
  locale: 'zh_CN',
  type: 'article',
  languages: {
    'en-US': '/compare/typora/',
    'zh-CN': PATH
  },
  openGraphTitle: TITLE,
  absoluteTitle: true
})

const pageUrl = absoluteUrl(PATH)
const articleJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  '@id': `${pageUrl}#article`,
  headline: TITLE,
  description: DESCRIPTION,
  url: pageUrl,
  inLanguage: 'zh-CN',
  isPartOf: { '@id': WEBSITE_SCHEMA_ID },
  author: { '@id': ORGANIZATION_SCHEMA_ID },
  publisher: { '@id': ORGANIZATION_SCHEMA_ID },
  mainEntityOfPage: pageUrl
}
const faqJsonLd = createComparisonFaqJsonLd(TYPORA_COMPARISON_COPY['zh-CN'].faqs, pageUrl)

export default function ChineseTyporaComparison() {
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
      <EditorComparisonPage locale="zh-CN" slug="typora" />
    </>
  )
}
