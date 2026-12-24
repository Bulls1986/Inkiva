import { getHeadlessMarkdownRenderer } from './headlessMarkdownRenderer'

export interface MarkdownToHtmlRenderOptions {
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
  strictDoubleTildeStrikethrough?: boolean
}

const markdownToHtml = async(
  markdown: string,
  options: MarkdownToHtmlRenderOptions = {}
): Promise<string> => {
  // `renderFragment` wraps the output in `<article class="markdown-body">…</article>`.
  return getHeadlessMarkdownRenderer().renderFragment(markdown, {
    forceOpenCallouts: options.forceOpenCallouts,
    fallbackImageCaptionToAlt: options.fallbackImageCaptionToAlt,
    strictDoubleTildeStrikethrough: options.strictDoubleTildeStrikethrough
  })
}

export default markdownToHtml
