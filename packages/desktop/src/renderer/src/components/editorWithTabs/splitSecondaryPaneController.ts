import type { EditorHostOptions, EditorHostPort, InkivaKernelKind } from '@/editor/EditorHostPort'

export interface SplitSecondaryPaneFileRef {
  readonly id: string
  readonly markdown: string
  readonly isReadOnly?: boolean
}

export interface SplitSecondaryPaneDeps {
  readonly kernel: InkivaKernelKind
  readonly getFile: () => SplitSecondaryPaneFileRef
  readonly getMountOptions: () => EditorHostOptions
  readonly getLanguage: () => string
  readonly onContentChange: (payload: {
    id: string
    markdown: string
    preserveTrailingNewlines: true
  }) => void
  readonly isRemoteImageBlockedForTab: (tabId: string, src: string) => boolean
  readonly onRemoteImageBlocked: (
    tabId: string,
    item: { src: string; alt?: string; host: string }
  ) => void
  readonly createInkivayaHost?: () => Promise<EditorHostPort>
  readonly createMuyaHost?: (opts: {
    language: string
    shouldBlockRemoteImage: (src: string) => boolean
    onRemoteImageBlocked: (payload: unknown) => void
  }) => Promise<EditorHostPort & { invalidateImageCache?: () => void }>
}

export interface SplitSecondaryPaneController {
  mount(container: HTMLElement): Promise<void>
  syncMarkdown(nextMarkdown: string): void
  syncReadOnly(nextReadOnly: boolean): void
  invalidateImageCache(): void
  destroy(): void
}

function readHostMarkdown(port: EditorHostPort): string {
  const snap = port.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

export function createSplitSecondaryPaneController(
  deps: SplitSecondaryPaneDeps
): SplitSecondaryPaneController {
  let activePort: (EditorHostPort & { invalidateImageCache?: () => void }) | null = null
  let unsubContent: (() => void) | null = null
  let applyingExternal = false
  let mountSeq = 0
  let disposed = false

  const teardownPort = (): void => {
    if (unsubContent) {
      unsubContent()
      unsubContent = null
    }
    if (activePort) {
      const target = activePort
      activePort = null
      target.destroy()
    }
  }

  const defaultCreateInkivayaHost = async(): Promise<EditorHostPort> => {
    const { InkivayaHostAdapter } = await import('@/editor/InkivayaHostAdapter')
    return new InkivayaHostAdapter()
  }

  const defaultCreateMuyaHost: NonNullable<SplitSecondaryPaneDeps['createMuyaHost']> = async(
    opts
  ) => {
    const { createLazyMuyaHostAdapter } = await import('@/editor/MuyaHostAdapter')
    return createLazyMuyaHostAdapter(opts)
  }

  return {
    async mount(container: HTMLElement): Promise<void> {
      const seq = ++mountSeq
      disposed = false
      teardownPort()

      const file = deps.getFile()
      const fileId = file.id
      const baseOptions = deps.getMountOptions()

      const port =
        deps.kernel === 'inkivaya'
          ? await (deps.createInkivayaHost ?? defaultCreateInkivayaHost)()
          : await (deps.createMuyaHost ?? defaultCreateMuyaHost)({
            language: deps.getLanguage(),
            shouldBlockRemoteImage: (src: string) =>
              deps.isRemoteImageBlockedForTab(deps.getFile().id, src),
            onRemoteImageBlocked: (payload: unknown) => {
              const tabId = deps.getFile().id
              if (!tabId || !payload || typeof payload !== 'object') return
              const item = payload as { src?: unknown; alt?: unknown; host?: unknown }
              if (typeof item.src !== 'string' || !item.src) return
              deps.onRemoteImageBlocked(tabId, {
                src: item.src,
                ...(typeof item.alt === 'string' && item.alt ? { alt: item.alt } : {}),
                host: typeof item.host === 'string' && item.host ? item.host : item.src
              })
            }
          })

      // Discard late async resolves if unmounted or remounted for another tab.
      if (disposed || seq !== mountSeq) {
        port.destroy()
        return
      }

      const latestFile = deps.getFile()
      port.mount(container, latestFile.id === fileId ? latestFile.markdown : file.markdown, {
        ...baseOptions,
        readOnly: Boolean(latestFile.isReadOnly)
      })
      unsubContent = port.on('content-change', () => {
        const cur = deps.getFile()
        if (applyingExternal || cur.isReadOnly) return
        deps.onContentChange({
          id: cur.id,
          markdown: readHostMarkdown(port),
          preserveTrailingNewlines: true
        })
      })
      activePort = port
    },

    syncMarkdown(nextMarkdown: string): void {
      if (!activePort) return
      if (readHostMarkdown(activePort) === nextMarkdown) return
      applyingExternal = true
      try {
        activePort.setContent(nextMarkdown)
      } finally {
        applyingExternal = false
      }
    },

    syncReadOnly(nextReadOnly: boolean): void {
      activePort?.setOptions({ readOnly: nextReadOnly })
    },

    invalidateImageCache(): void {
      activePort?.invalidateImageCache?.()
    },

    destroy(): void {
      disposed = true
      mountSeq += 1
      teardownPort()
    }
  }
}
