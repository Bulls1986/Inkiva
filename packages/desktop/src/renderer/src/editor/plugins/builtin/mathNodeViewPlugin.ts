import { BlockKind, type DomElementLike } from '@inkiva/inkivaya'
import {
  clearChildren,
  type BuiltinNodeViewStats,
  type NodeViewInstance,
  type NodeViewMountContext,
  type NodeViewProvider
} from './types'

export type MathRenderFn = (
  targetEl: DomElementLike,
  tex: string,
  signal: AbortSignal
) => Promise<void> | void

export interface MathNodeViewPluginOptions {
  /** Custom deferred scheduler (defaults to queueMicrotask/setTimeout(0)). */
  schedule?: (cb: () => void) => () => void
  /** Lazy KaTeX renderer (defaults to dynamic `import('katex')` outside mount hot path). */
  renderMath?: MathRenderFn
}

export interface MathNodeViewPluginHandle {
  readonly provider: NodeViewProvider
  readonly stats: BuiltinNodeViewStats
}

function extractTexBody(rawText: string): string {
  const trimmed = rawText.replace(/\r\n/g, '\n').trim()
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length >= 4) {
    return trimmed.slice(2, -2).trim()
  }
  return trimmed
}

const defaultSchedule = (cb: () => void): (() => void) => {
  const timer = setTimeout(cb, 0)
  return () => clearTimeout(timer)
}

const defaultRenderMath: MathRenderFn = async(targetEl, tex, signal) => {
  if (signal.aborted) return
  const katexModule = await import('katex')
  if (signal.aborted) return
  const katex = (katexModule as { default?: { render: (t: string, el: HTMLElement, opts: Record<string, unknown>) => void } }).default ??
    (katexModule as unknown as { render: (t: string, el: HTMLElement, opts: Record<string, unknown>) => void })
  if (typeof katex?.render === 'function') {
    katex.render(tex, targetEl as unknown as HTMLElement, {
      displayMode: true,
      throwOnError: false,
      trust: false
    })
  }
}

/**
 * Built-in lazy block math (`$$...$$`) NodeView plugin (M2-ARCH-CONTRACT §2.2).
 * Mounts a lightweight placeholder synchronously (`firstScreenSyncRender === 0`),
 * renders asynchronously off the first-screen path, and aborts cleanly on unmount.
 */
export function createMathNodeViewPlugin(
  options: MathNodeViewPluginOptions = {}
): MathNodeViewPluginHandle {
  const schedule = options.schedule ?? defaultSchedule
  const renderMath = options.renderMath ?? defaultRenderMath
  const stats: BuiltinNodeViewStats = {
    totalMounts: 0,
    totalUnmounts: 0,
    activeMounts: 0,
    firstScreenSyncRender: 0,
    asyncRenderCount: 0
  }

  const provider: NodeViewProvider = {
    id: 'builtin.math-block',
    blockKinds: [BlockKind.MathBlock],
    priority: 10,
    mount(ctx: NodeViewMountContext): NodeViewInstance | null {
      const { factory, container } = ctx
      let currentTex = extractTexBody(ctx.rawText)
      let unmounted = false
      let cancelSchedule: (() => void) | null = null
      let abortController: AbortController | null = null

      clearChildren(container)
      const wrapper = factory.createElement('div')
      wrapper.setAttribute('class', 'iv-math-block')
      wrapper.setAttribute('data-math-state', 'placeholder')

      const fallbackText = factory.createTextNode(currentTex)
      wrapper.appendChild(fallbackText)
      container.appendChild(wrapper)

      const cancelPending = (): void => {
        if (cancelSchedule) {
          cancelSchedule()
          cancelSchedule = null
        }
        if (abortController) {
          abortController.abort()
          abortController = null
        }
      }

      const queueAsyncRender = (): void => {
        cancelPending()
        const texSnapshot = currentTex
        cancelSchedule = schedule(() => {
          cancelSchedule = null
          if (unmounted) return
          const controller = new AbortController()
          abortController = controller
          const output = factory.createElement('div')
          output.setAttribute('class', 'iv-math-output')
          Promise.resolve(renderMath(output, texSnapshot, controller.signal))
            .then(() => {
              if (unmounted || controller.signal.aborted) return
              stats.asyncRenderCount += 1
              clearChildren(wrapper)
              wrapper.setAttribute('data-math-state', 'rendered')
              wrapper.appendChild(output)
            })
            .catch(() => {
              if (unmounted || controller.signal.aborted) return
              wrapper.setAttribute('data-math-state', 'error')
            })
        })
      }

      stats.totalMounts += 1
      stats.activeMounts += 1
      queueAsyncRender()

      return {
        update(next): boolean {
          if (unmounted) return false
          const nextTex = extractTexBody(next.rawText)
          if (nextTex === currentTex) return true
          currentTex = nextTex
          wrapper.setAttribute('data-math-state', 'placeholder')
          clearChildren(wrapper)
          fallbackText.replaceData(0, fallbackText.length, currentTex)
          wrapper.appendChild(fallbackText)
          queueAsyncRender()
          return true
        },
        unmount(): void {
          if (unmounted) return
          unmounted = true
          cancelPending()
          clearChildren(container)
          stats.totalUnmounts += 1
          stats.activeMounts = Math.max(0, stats.activeMounts - 1)
        }
      }
    }
  }

  return { provider, stats }
}
