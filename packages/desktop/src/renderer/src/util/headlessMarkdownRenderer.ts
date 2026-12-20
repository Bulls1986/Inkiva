import { createInkivayaExportRenderer } from '@inkiva/export-renderer'
import type { InkivaKernelKind } from '@/editor/EditorHostPort'
import { resolveActiveKernel } from '@/editor/kernelSwitch'
import {
  injectInkivayaAlertStyles,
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

const createInkivayaHeadlessRendererAdapter = (): HeadlessMarkdownRenderer => {
  const renderer = createInkivayaExportRenderer()
  const renderPlain = (md: string, opts: HeadlessRenderOptions = {}): Promise<string> =>
    renderer.renderFragment(md, {
      forceOpenCallouts: opts.forceOpenCallouts,
      fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
    })
  return {
    renderFragment(markdown: string, opts: HeadlessRenderOptions = {}): Promise<string> {
      return renderEnhancedInkivayaFragment(
        markdown,
        (chunk) => renderPlain(chunk, opts),
        { forceOpenCallouts: opts.forceOpenCallouts }
      )
    },
    async renderStandaloneDocument(
      markdown: string,
      opts: HeadlessRenderOptions = {}
    ): Promise<string> {
      const enhancedFragment = await renderEnhancedInkivayaFragment(
        markdown,
        (chunk) => renderPlain(chunk, opts),
        { forceOpenCallouts: opts.forceOpenCallouts }
      )
      const fullDoc = await renderer.renderStandaloneDocument('', {
        title: opts.title,
        extraCss: opts.extraCss,
        dir: opts.dir,
        forceOpenCallouts: opts.forceOpenCallouts,
        fallbackImageCaptionToAlt: opts.fallbackImageCaptionToAlt
      })
      const withBody = fullDoc.replace(
        /<article class="markdown-body">[\s\S]*<\/article>/,
        () => `<article class="markdown-body">${enhancedFragment}</article>`
      )
      return injectInkivayaAlertStyles(withBody)
    }
  }
}

const createMuyaHeadlessRenderer = (): HeadlessMarkdownRenderer => ({
  async renderFragment(markdown: string, opts: HeadlessRenderOptions = {}): Promise<string> {
    const { loadMarkdownToHtml } = await import('./exportRenderer')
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
    const { loadMarkdownToHtml } = await import('./exportRenderer')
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
