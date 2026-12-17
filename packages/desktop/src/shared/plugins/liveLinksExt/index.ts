import type { Context } from '@inkiva/kernel'
import { extractMarkdownMediaAnchors, parseMediaAnchorHref } from './mediaAnchor'
import { extractPromptVariables, renderPromptTemplate } from './promptRunner'
import { evaluateCellFormula, evaluateSpreadsheetGrid } from './tableFormula'
import { generateLlmsTxt, sliceDocumentChunks } from './aiChunksAndLlmsTxt'

export const LIVE_LINKS_EXT_SERVICE_NAME = 'liveLinksExt'

export interface LiveLinksExtService {
  readonly parseMediaAnchor: typeof parseMediaAnchorHref
  readonly extractMediaAnchors: typeof extractMarkdownMediaAnchors
  readonly extractPromptVariables: typeof extractPromptVariables
  readonly renderPrompt: typeof renderPromptTemplate
  readonly evaluateCellFormula: typeof evaluateCellFormula
  readonly evaluateFormulaGrid: typeof evaluateSpreadsheetGrid
  readonly sliceDocumentChunks: typeof sliceDocumentChunks
  readonly generateLlmsTxt: typeof generateLlmsTxt
}

/**
 * Optional Wave 9B Engine 2 Extended @inkiva/kernel plugin (BL-086/088/116/119).
 * Lazily mounted on demand with zero startup scanning, zero child processes,
 * and clean EffectScope disposal.
 */
export function liveLinksExtPlugin(ctx: Context): void {
  const service: LiveLinksExtService = {
    parseMediaAnchor: parseMediaAnchorHref,
    extractMediaAnchors: extractMarkdownMediaAnchors,
    extractPromptVariables,
    renderPrompt: renderPromptTemplate,
    evaluateCellFormula,
    evaluateFormulaGrid: evaluateSpreadsheetGrid,
    sliceDocumentChunks,
    generateLlmsTxt
  }

  ctx.provide(LIVE_LINKS_EXT_SERVICE_NAME, service)
}

export * from './mediaAnchor'
export * from './promptRunner'
export * from './tableFormula'
export * from './aiChunksAndLlmsTxt'
