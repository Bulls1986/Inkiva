const DOCS_ORIGIN = 'https://www.inkiva.net'

export type InkivaDocSlug = 'basics' | 'markdown-syntax'

/**
 * Resolve live Inkiva documentation URLs by active UI language.
 */
export const getInkivaDocsUrl = (slug: InkivaDocSlug, language?: string): string => {
  const isZhCn = typeof language === 'string' && language.trim().toLowerCase() === 'zh-cn'
  return isZhCn ? `${DOCS_ORIGIN}/docs/zh-CN/${slug}/` : `${DOCS_ORIGIN}/docs/${slug}/`
}
