import { renderDocumentShell } from './documentShell'
import { emitMarkdownArticleHtml, type HtmlEmitOptions } from './htmlEmitter'

export {
  escapeAttr,
  escapeHtml,
  normalizeTextDirection,
  sanitizeCssForStyleTag,
  sanitizeUrl,
  type SanitizedUrlKind
} from './sanitizer'
export {
  SlugTracker,
  buildTocHtml,
  extractTocEntries,
  generateGithubSlug,
  stripInlineMarkdown,
  type TocEntry
} from './tocBuilder'
export { EXPORT_BASE_CSS } from './styles/exportBase.css'
export { renderDocumentShell, type DocumentShellOptions } from './documentShell'
export { emitMarkdownArticleHtml, type HtmlEmitOptions } from './htmlEmitter'

export interface ExportRenderOptions extends HtmlEmitOptions {
  readonly title?: string
  readonly extraCss?: string
  readonly dir?: string
}

export interface InkivayaExportRenderer {
  renderFragment(markdown: string, opts?: ExportRenderOptions): Promise<string>
  renderStandaloneDocument(markdown: string, opts?: ExportRenderOptions): Promise<string>
}

export function createInkivayaExportRenderer(
  defaults: Pick<ExportRenderOptions, 'highlightCode' | 'renderMath'> = {}
): InkivayaExportRenderer {
  return {
    async renderFragment(markdown: string, opts: ExportRenderOptions = {}): Promise<string> {
      return emitMarkdownArticleHtml(markdown, {
        forceOpenCallouts: opts.forceOpenCallouts,
        fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt,
        strictDoubleTildeStrikethrough: opts.strictDoubleTildeStrikethrough,
        highlightCode: opts.highlightCode ?? defaults.highlightCode,
        renderMath: opts.renderMath ?? defaults.renderMath
      })
    },
    async renderStandaloneDocument(
      markdown: string,
      opts: ExportRenderOptions = {}
    ): Promise<string> {
      const articleHtml = emitMarkdownArticleHtml(markdown, {
        forceOpenCallouts: opts.forceOpenCallouts,
        fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt,
        strictDoubleTildeStrikethrough: opts.strictDoubleTildeStrikethrough,
        highlightCode: opts.highlightCode ?? defaults.highlightCode,
        renderMath: opts.renderMath ?? defaults.renderMath
      })
      return renderDocumentShell(articleHtml, {
        title: opts.title,
        extraCss: opts.extraCss,
        dir: opts.dir
      })
    }
  }
}

export const createInkivayaHeadlessRenderer = createInkivayaExportRenderer

const defaultRenderer = createInkivayaExportRenderer()

export const renderMarkdownFragment = (
  markdown: string,
  opts?: ExportRenderOptions
): Promise<string> => defaultRenderer.renderFragment(markdown, opts)

export const renderStandaloneHtml = (
  markdown: string,
  opts?: ExportRenderOptions
): Promise<string> => defaultRenderer.renderStandaloneDocument(markdown, opts)
