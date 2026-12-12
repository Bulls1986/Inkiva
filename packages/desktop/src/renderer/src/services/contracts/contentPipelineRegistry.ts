import type {
  ContentPipelineRegistry,
  ContextFormatter,
  DiagramProviderDescriptor,
  Disposer,
  PastePreprocessor,
  PastePreprocessorContext,
  PastePreprocessorResult
} from '@shared/types/contracts'

export function createContentPipelineRegistry(): ContentPipelineRegistry {
  const preprocessors = new Map<string, PastePreprocessor>()
  const formatters = new Map<string, ContextFormatter>()
  const diagramProviders = new Map<string, DiagramProviderDescriptor>()

  return {
    registerPastePreprocessor(plugin: PastePreprocessor): Disposer {
      preprocessors.set(plugin.id, plugin)
      return () => {
        if (preprocessors.get(plugin.id) === plugin) {
          preprocessors.delete(plugin.id)
        }
      }
    },

    registerContextFormatter(formatter: ContextFormatter): Disposer {
      formatters.set(formatter.id, formatter)
      return () => {
        if (formatters.get(formatter.id) === formatter) {
          formatters.delete(formatter.id)
        }
      }
    },

    registerDiagramProvider(provider: DiagramProviderDescriptor): Disposer {
      diagramProviders.set(provider.id, provider)
      return () => {
        if (diagramProviders.get(provider.id) === provider) {
          diagramProviders.delete(provider.id)
        }
      }
    },

    runPastePreprocessors(ctx: PastePreprocessorContext): PastePreprocessorResult {
      const ordered = [...preprocessors.values()].sort(
        (a, b) => (a.priority ?? 100) - (b.priority ?? 100)
      )
      let currentText = ctx.rawText
      let changed = false
      const appliedRules: string[] = []

      for (const plugin of ordered) {
        const res = plugin.process({ ...ctx, rawText: currentText })
        if (res.changed) {
          currentText = res.transformed
          changed = true
          appliedRules.push(...res.appliedRules)
        }
      }

      return { transformed: currentText, changed, appliedRules }
    },

    getContextFormatter(id: string): ContextFormatter | undefined {
      return formatters.get(id)
    },

    listDiagramProviders(): readonly DiagramProviderDescriptor[] {
      return [...diagramProviders.values()]
    }
  }
}
