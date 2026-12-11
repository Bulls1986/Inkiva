import { loadMarkdownToHtml } from '@muyajs/core'

export interface MarkdownToHtmlRenderOptions {
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
}

const markdownToHtml = async(
  markdown: string,
  options: MarkdownToHtmlRenderOptions = {}
): Promise<string> => {
  // `MarkdownToHtml#renderHtml` already wraps the output in
  // `<article class="markdown-body">…</article>`, so we return it as-is.
  const MarkdownToHtml = await loadMarkdownToHtml()
  return new MarkdownToHtml(markdown).renderHtml(options)
}

export default markdownToHtml
