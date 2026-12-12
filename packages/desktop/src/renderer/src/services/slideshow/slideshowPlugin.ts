import type { Context, Disposer, PluginFunction } from '@inkiva/kernel'

export const SLIDESHOW_SERVICE_NAME = 'slideshow'

export interface SlideshowServiceApi {
  startFromBeginning(): void
  startFromCursor(): void
  stop(): void
}

export interface SlideshowPluginOptions {
  onStart: (payload: { fromCursor: boolean }) => void
  onStop: () => void
  subscribe?: (api: SlideshowServiceApi) => Disposer | void
}

/**
 * Official @inkiva/kernel built-in plugin for BL-049 Slideshow presentation mode.
 * Registers the control-plane service and cleans up listeners via ctx.effect().
 */
export const createSlideshowPlugin = (
  options: SlideshowPluginOptions
): PluginFunction<void> => {
  return function slideshowPlugin(ctx: Context) {
    const api: SlideshowServiceApi = {
      startFromBeginning: () => options.onStart({ fromCursor: false }),
      startFromCursor: () => options.onStart({ fromCursor: true }),
      stop: () => options.onStop()
    }

    ctx.provide(SLIDESHOW_SERVICE_NAME, api)

    if (options.subscribe) {
      const cleanup = options.subscribe(api)
      if (typeof cleanup === 'function') {
        ctx.effect(cleanup)
      }
    }
  }
}
