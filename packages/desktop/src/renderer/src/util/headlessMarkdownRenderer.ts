import type { InkivaKernelKind } from '@/editor/EditorHostPort'
import { resolveActiveKernel } from '@/editor/kernelSwitch'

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
 * Engine-agnostic headless export renderer contract (M0-ARCH-CONTRACT §2.3).
 * Decouples HTML/PDF/slideshow export from `@muyajs/core` so M1 can plug in
 * `@inkiva/inkivaya/headless` (`@inkiva/export-renderer`) cleanly.
 */
export interface HeadlessMarkdownRenderer {
  renderFragment(markdown: string, opts?: HeadlessRenderOptions): Promise<string>
  renderStandaloneDocument(markdown: string, opts?: HeadlessRenderOptions): Promise<string>
}

export type MarkdownExportRendererPort = HeadlessMarkdownRenderer

type RendererFactory = () => HeadlessMarkdownRenderer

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
  // M0 keeps Muya's lazy MarkdownToHtml adapter as the safe default until
  // `@inkiva/inkivaya/headless` lands from Stream 1 (#210).
  return defaultMuyaRenderer
}
