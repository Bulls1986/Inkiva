import { createInkivayaExportRenderer } from '@inkiva/export-renderer'
import type { InkivaKernelKind } from '@/editor/EditorHostPort'
import { resolveActiveKernel } from '@/editor/kernelSwitch'
import {
  enhanceInkivayaExportHtml,
  injectGithubMarkdownExportStyles,
  injectInkivayaAlertStyles,
  injectInkivayaKatexStyles,
  renderEnhancedInkivayaFragment
} from './inkivayaExportEnhance'

export interface HeadlessRenderOptions {
  title?: string
  extraCss?: string
  dir?: string
  forceOpenCallouts?: boolean
  fallbackImageCaptionToAlt?: boolean
  /** Opaque engine handle passed by legacy Muya callers; ignored by headless engines. */
  engineContext?: unknown
}

/**
 * Engine-agnostic headless export renderer contract (M1-ARCH-CONTRACT §4.2).
 * Decouples HTML/PDF/slideshow export from `@muyajs/core` so `@inkiva/export-renderer`
 * runs natively across Inkivaya and opt-in dual-kernel exports.
 */
export interface HeadlessMarkdownRenderer {
  renderFragment(markdown: string, opts?: HeadlessRenderOptions): Promise<string>
  renderStandaloneDocument(markdown: string, opts?: HeadlessRenderOptions): Promise<string>
}

export type MarkdownExportRendererPort = HeadlessMarkdownRenderer

type RendererFactory = () => HeadlessMarkdownRenderer

const readEnvExportRenderer = (): string | undefined => {
  const g = globalThis as unknown as {
    window?: { electron?: { process?: { env?: Record<string, string | undefined> } } }
    process?: { env?: Record<string, string | undefined> }
  }
  return g.window?.electron?.process?.env?.INKIVA_EXPORT_RENDERER ?? g.process?.env?.INKIVA_EXPORT_RENDERER
}

const stripOuterMarkdownBodyArticle = (html: string): string => {
  const trimmed = html.trim()
  const prefix = '<article class="markdown-body">'
  const suffix = '</article>'
  if (trimmed.startsWith(prefix) && trimmed.endsWith(suffix)) {
    return trimmed.slice(prefix.length, trimmed.length - suffix.length)
  }
  return html
}

const createInkivayaHeadlessRendererAdapter = (): HeadlessMarkdownRenderer => {
  const renderer = createInkivayaExportRenderer()
  const renderPlain = (md: string, opts: HeadlessRenderOptions = {}): Promise<string> =>
    renderer.renderFragment(md, {
      forceOpenCallouts: opts.forceOpenCallouts,
      fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
    })
  const renderPlainInner = async(md: string, opts: HeadlessRenderOptions = {}): Promise<string> =>
    stripOuterMarkdownBodyArticle(await renderPlain(md, opts))
  return {
    async renderFragment(markdown: string, opts: HeadlessRenderOptions = {}): Promise<string> {
      const enhanced = await renderEnhancedInkivayaFragment(
        markdown,
        (chunk) => renderPlain(chunk, opts),
        { forceOpenCallouts: opts.forceOpenCallouts }
      )
      return await enhanceInkivayaExportHtml(enhanced)
    },
    async renderStandaloneDocument(
      markdown: string,
      opts: HeadlessRenderOptions = {}
    ): Promise<string> {
      const rawInner = await renderEnhancedInkivayaFragment(
        markdown,
        (chunk) => renderPlainInner(chunk, opts),
        { forceOpenCallouts: opts.forceOpenCallouts }
      )
      const enhancedInner = await enhanceInkivayaExportHtml(rawInner)
      const fullDoc = await renderer.renderStandaloneDocument('', {
        title: opts.title,
        extraCss: opts.extraCss,
        dir: opts.dir,
        forceOpenCallouts: opts.forceOpenCallouts,
        fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
      })
      const withBody = fullDoc.replace(
        /<article class="markdown-body">[\s\S]*<\/article>/,
        () => `<article class="markdown-body">${enhancedInner}</article>`
      )
      const withGfm = await injectGithubMarkdownExportStyles(injectInkivayaAlertStyles(withBody))
      return await injectInkivayaKatexStyles(withGfm)
    }
  }
}

// Default `muya` kernel still uses `@muyajs/core`'s `MarkdownToHtml` until
// `@inkiva/export-renderer` gains KaTeX/woff2 font embedding, Mermaid SVG,
// PlantUML encoding, github-markdown-css pagination, and raw HTML <img> parity.
const createMuyaHeadlessRenderer = (): HeadlessMarkdownRenderer => ({
  async renderFragment(markdown: string, opts: HeadlessRenderOptions = {}): Promise<string> {
    const { loadMarkdownToHtml } = await import('@muyajs/core')
    const MarkdownToHtml = await loadMarkdownToHtml()
    return new MarkdownToHtml(markdown).renderHtml({
      forceOpenCallouts: opts.forceOpenCallouts,
      fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
    })
  },
  async renderStandaloneDocument(
    markdown: string,
    opts: HeadlessRenderOptions = {}
  ): Promise<string> {
    const { loadMarkdownToHtml } = await import('@muyajs/core')
    const MarkdownToHtml = await loadMarkdownToHtml()
    return new MarkdownToHtml(markdown, opts.engineContext as never).generate({
      title: opts.title ?? '',
      extraCSS: opts.extraCss ?? '',
      dir: opts.dir,
      forceOpenCallouts: Boolean(opts.forceOpenCallouts)
    })
  }
})

const defaultInkivayaRenderer = createInkivayaHeadlessRendererAdapter()
const defaultMuyaRenderer = createMuyaHeadlessRenderer()
const rendererRegistry = new Map<InkivaKernelKind, RendererFactory>()

export const registerHeadlessMarkdownRenderer = (
  kernel: InkivaKernelKind,
  factory: RendererFactory
): void => {
  rendererRegistry.set(kernel, factory)
}

export const resetHeadlessMarkdownRendererRegistry = (): void => {
  rendererRegistry.clear()
}

export const getHeadlessMarkdownRenderer = (
  kernel?: InkivaKernelKind
): HeadlessMarkdownRenderer => {
  const active = kernel ?? resolveActiveKernel()
  const registered = rendererRegistry.get(active)
  if (registered) return registered()

  const forcedExportRenderer = readEnvExportRenderer()?.trim().toLowerCase()
  if (active === 'inkivaya' || forcedExportRenderer === 'inkivaya') {
    return defaultInkivayaRenderer
  }
  return defaultMuyaRenderer
}
