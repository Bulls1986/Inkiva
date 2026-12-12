import type { Context, Disposer, PluginFunction } from '@inkiva/kernel'

export const FRONTMATTER_TEMPLATES_SERVICE_NAME = 'frontmatter-templates'

export interface FrontmatterTemplatesServiceApi {
  openTemplatePicker(): void
  addFrontmatter(): void
}

export interface FrontmatterTemplatesPluginOptions {
  onOpenTemplates: () => void
  onAddFrontmatter: () => void
  subscribe?: (api: FrontmatterTemplatesServiceApi) => Disposer | void
}

/**
 * Official @inkiva/kernel built-in plugin for BL-052 (YAML Frontmatter Bar & Local Templates).
 */
export const createFrontmatterTemplatesPlugin = (
  options: FrontmatterTemplatesPluginOptions
): PluginFunction<void> => {
  return function frontmatterTemplatesPlugin(ctx: Context) {
    const api: FrontmatterTemplatesServiceApi = {
      openTemplatePicker: () => options.onOpenTemplates(),
      addFrontmatter: () => options.onAddFrontmatter()
    }

    ctx.provide(FRONTMATTER_TEMPLATES_SERVICE_NAME, api)

    if (options.subscribe) {
      const cleanup = options.subscribe(api)
      if (typeof cleanup === 'function') {
        ctx.effect(cleanup)
      }
    }
  }
}
