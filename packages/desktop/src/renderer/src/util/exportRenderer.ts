import { emitMarkdownArticleHtml, renderDocumentShell } from '@inkiva/export-renderer'

export interface ExportHtmlRenderOptions {
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
}

export interface ExportDocumentGenerateOptions {
  title?: string
  extraCSS?: string
  dir?: string
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
}

export interface MarkdownToHtmlLike {
  renderHtml(opts?: ExportHtmlRenderOptions): Promise<string>
  generate(opts?: ExportDocumentGenerateOptions): Promise<string>
}

export type MarkdownToHtmlConstructor = new (
  markdown: string,
  context?: unknown
) => MarkdownToHtmlLike

class ExportRendererMarkdownToHtml implements MarkdownToHtmlLike {
  private readonly markdown: string

  constructor(markdown: string) {
    this.markdown = markdown
  }

  async renderHtml(opts: ExportHtmlRenderOptions = {}): Promise<string> {
    return emitMarkdownArticleHtml(this.markdown, {
      forceOpenCallouts: opts.forceOpenCallouts,
      fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
    })
  }

  async generate(opts: ExportDocumentGenerateOptions = {}): Promise<string> {
    const articleHtml = emitMarkdownArticleHtml(this.markdown, {
      forceOpenCallouts: opts.forceOpenCallouts,
      fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
    })
    return renderDocumentShell(articleHtml, {
      title: opts.title,
      extraCss: opts.extraCSS,
      dir: opts.dir
    })
  }
}

export async function loadMarkdownToHtml(): Promise<MarkdownToHtmlConstructor> {
  return ExportRendererMarkdownToHtml
}
