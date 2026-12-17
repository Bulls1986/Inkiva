import type { Context } from '@inkiva/kernel'
import { sha256HexPure } from '@shared/inlineReviewExt/sha256Pure'
import { computeSemanticMarkdownDiff } from '@shared/inlineReviewExt/semanticDiff'
import {
  exportReviewBundle,
  importReviewBundle,
  serializeReviewBundle
} from '@shared/inlineReviewExt/reviewBundle'
import { inspectAiRulesDrift } from '@shared/inlineReviewExt/aiRulesDrift'
import {
  createReviewSignoffSeal,
  formatSignoffAuditReceipt,
  verifyReviewSignoff
} from '@shared/inlineReviewExt/reviewSignoff'

export const INLINE_REVIEW_EXT_SERVICE_NAME = 'inlineReviewExt'

export interface InlineReviewExtService {
  sha256: typeof sha256HexPure
  computeSemanticDiff: typeof computeSemanticMarkdownDiff
  exportReviewBundle: typeof exportReviewBundle
  importReviewBundle: typeof importReviewBundle
  serializeReviewBundle: typeof serializeReviewBundle
  inspectAiRulesDrift: typeof inspectAiRulesDrift
  createSignoffSeal: typeof createReviewSignoffSeal
  verifySignoff: typeof verifyReviewSignoff
  formatAuditReceipt: typeof formatSignoffAuditReceipt
}

/**
 * Register Wave 8E Engine 1 extended pure-logic services as a clean-disposing @inkiva/kernel plugin.
 */
export function inlineReviewExtPlugin(ctx: Context): void {
  const service: InlineReviewExtService = {
    sha256: sha256HexPure,
    computeSemanticDiff: computeSemanticMarkdownDiff,
    exportReviewBundle,
    importReviewBundle,
    serializeReviewBundle,
    inspectAiRulesDrift,
    createSignoffSeal: createReviewSignoffSeal,
    verifySignoff: verifyReviewSignoff,
    formatAuditReceipt: formatSignoffAuditReceipt
  }
  ctx.provide(INLINE_REVIEW_EXT_SERVICE_NAME, service)
}
