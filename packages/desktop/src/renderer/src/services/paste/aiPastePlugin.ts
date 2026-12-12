import type {
  ContentPipelineRegistry,
  Disposer,
  PastePreprocessor,
  PastePreprocessorContext,
  PastePreprocessorResult
} from '@shared/types/contracts'
import {
  cleanAiPasteMarkdown,
  type AiPasteCleanerOptions
} from './aiPasteCleaner'

export const AI_PASTE_CLEANER_PLUGIN_ID = 'builtin.ai-paste-cleaner'

export function createAiPastePreprocessor(options?: AiPasteCleanerOptions): PastePreprocessor {
  return {
    id: AI_PASTE_CLEANER_PLUGIN_ID,
    priority: 50,
    process(ctx: PastePreprocessorContext): PastePreprocessorResult {
      const result = cleanAiPasteMarkdown(ctx.rawText, options)
      const changed = result.transformed !== ctx.rawText
      const dedupedRules = [...new Set(result.appliedRules)]
      return {
        transformed: result.transformed,
        changed,
        appliedRules: changed ? dedupedRules : []
      }
    }
  }
}

export function registerAiPasteCleaner(
  registry: ContentPipelineRegistry,
  options?: AiPasteCleanerOptions
): Disposer {
  return registry.registerPastePreprocessor(createAiPastePreprocessor(options))
}
