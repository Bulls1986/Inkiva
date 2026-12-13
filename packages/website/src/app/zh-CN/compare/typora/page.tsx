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

const TITLE = 'Typora vs MarkText vs Inkiva 对比 (2026)：免费开源替代方案'
const DESCRIPTION =
  '实测对比 Typora（14.99 美元）、MarkText（MIT）与 Inkiva（免费开源）：可编辑真双栏、Typora 主题导入、本地历史 Diff、--- 幻灯片、零 Vault 链接补全与本地 CLI/MCP。'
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
