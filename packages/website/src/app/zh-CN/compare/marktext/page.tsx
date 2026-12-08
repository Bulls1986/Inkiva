import type { Metadata } from 'next'
import EditorComparisonPage from '@/components/EditorComparisonPage'
import { MARKTEXT_COMPARISON_COPY, createComparisonFaqJsonLd } from '@/lib/comparisons'
import {
  ORGANIZATION_SCHEMA_ID,
  WEBSITE_SCHEMA_ID,
  absoluteUrl,
  createPageMetadata,
  stringifyJsonLd
} from '@/lib/seo'

const TITLE = 'Inkiva vs MarkText 对比 (2026)：协议、平台与工作流差异'
const DESCRIPTION =
  '致谢 MarkText 上游（v0.24.0+ 活跃维护，MIT）：对比 Inkiva（GPL-3.0）在 Windows/macOS 聚焦、本地历史 Diff、分页 PDF 与单文件 HTML 上的差异。'
const PATH = '/zh-CN/compare/marktext/'

export const metadata: Metadata = createPageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: PATH,
  locale: 'zh_CN',
  type: 'article',
  languages: {
    'en-US': '/compare/marktext/',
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
const faqJsonLd = createComparisonFaqJsonLd(MARKTEXT_COMPARISON_COPY['zh-CN'].faqs, pageUrl)

export default function ChineseMarkTextComparison() {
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
      <EditorComparisonPage locale="zh-CN" slug="marktext" />
    </>
  )
}
