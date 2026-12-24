import { emitMarkdownArticleHtml, renderDocumentShell } from '@inkiva/export-renderer'
import {
  injectInkivayaAlertStyles,
  renderEnhancedInkivayaFragment
} from './inkivayaExportEnhance'

export interface ExportHtmlRenderOptions {
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
  strictDoubleTildeStrikethrough?: boolean
}

export interface ExportDocumentGenerateOptions {
  title?: string
  extraCSS?: string
  dir?: string
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
  strictDoubleTildeStrikethrough?: boolean
}

export interface MarkdownToHtmlLike {
  renderHtml(opts?: ExportHtmlRenderOptions): Promise<string>
  generate(opts?: ExportDocumentGenerateOptions): Promise<string>
}

export type MarkdownToHtmlConstructor = new (
  markdown: string,
  context?: unknown
) => MarkdownToHtmlLike

const stripOuterMarkdownBodyArticle = (html: string): string => {
  const trimmed = html.trim()
  const prefix = '<article class="markdown-body">'
  const suffix = '</article>'
  if (trimmed.startsWith(prefix) && trimmed.endsWith(suffix)) {
    return trimmed.slice(prefix.length, trimmed.length - suffix.length)
  }
  return html
}

class ExportRendererMarkdownToHtml implements MarkdownToHtmlLike {
  private readonly markdown: string

  constructor(markdown: string) {
    this.markdown = markdown
  }

  async renderHtml(opts: ExportHtmlRenderOptions = {}): Promise<string> {
    const inner = await renderEnhancedInkivayaFragment(
      this.markdown,
      async(chunk) =>
        stripOuterMarkdownBodyArticle(
          emitMarkdownArticleHtml(chunk, {
            forceOpenCallouts: opts.forceOpenCallouts,
            fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt,
            strictDoubleTildeStrikethrough: opts.strictDoubleTildeStrikethrough
          })
        ),
      { forceOpenCallouts: opts.forceOpenCallouts }
    )
    return `<article class="markdown-body">${inner}</article>`
  }

  async generate(opts: ExportDocumentGenerateOptions = {}): Promise<string> {
    const articleHtml = await this.renderHtml({
      forceOpenCallouts: opts.forceOpenCallouts,
      fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt,
      strictDoubleTildeStrikethrough: opts.strictDoubleTildeStrikethrough
    })
    const shell = renderDocumentShell(articleHtml, {
      title: opts.title,
      extraCss: opts.extraCSS,
      dir: opts.dir
    })
    return injectInkivayaAlertStyles(shell)
  }
}

export async function loadMarkdownToHtml(): Promise<MarkdownToHtmlConstructor> {
  return ExportRendererMarkdownToHtml
}
