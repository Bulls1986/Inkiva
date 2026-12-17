import { estimateTokensHeuristic } from '@inkiva/doc-core'
import type { PromptRenderResult, PromptVariableDescriptor } from '@shared/types/liveLinksExt'

const FORBIDDEN_VAR_NAMES = new Set(['__proto__', 'constructor', 'prototype'])
const VAR_TOKEN_RE = /\{\{\s*(block:[a-zA-Z0-9_.-]+|[^{}|:]+?)(?:\s*[|:]\s*([^{}]*?))?\s*\}\}/g

const parseTokenName = (rawName: string): {
  name: string
  isBlockRef: boolean
  blockId?: string
} => {
  const trimmed = rawName.trim()
  if (trimmed.startsWith('block:')) {
    const blockId = trimmed.slice('block:'.length).trim()
    return { name: trimmed, isBlockRef: Boolean(blockId), blockId: blockId || undefined }
  }
  return { name: trimmed, isBlockRef: false }
}

/**
 * BL-088: Extracts ordered unique `{{var}}` and `{{var|default}}` declarations
 * from local Markdown/Prompt templates with prototype-key filtering.
 */
export function extractPromptVariables(template: string): PromptVariableDescriptor[] {
  if (!template) return []
  const lines = template.replace(/\r\n?/g, '\n').split('\n')
  const seen = new Map<string, PromptVariableDescriptor>()

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    VAR_TOKEN_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = VAR_TOKEN_RE.exec(line)) !== null) {
      const parsed = parseTokenName(match[1] ?? '')
      if (!parsed.name || FORBIDDEN_VAR_NAMES.has(parsed.name)) continue
      const defaultValue = match[2] !== undefined ? match[2].trim() : undefined

      if (!seen.has(parsed.name)) {
        seen.set(parsed.name, {
          name: parsed.name,
          ...(defaultValue !== undefined ? { defaultValue } : {}),
          firstLine: i + 1,
          isBlockRef: parsed.isBlockRef,
          ...(parsed.blockId ? { blockId: parsed.blockId } : {})
        })
      }
    }
  }

  return Array.from(seen.values())
}

/**
 * BL-088: 100% offline deterministic template runner using pure string substitution.
 * Zero eval, zero dynamic code execution, zero network access.
 */
export function renderPromptTemplate(
  template: string,
  variables: Readonly<Record<string, string | number | boolean>> = {},
  blockOutputs: Readonly<Record<string, string>> = {}
): PromptRenderResult {
  if (!template) {
    return {
      renderedText: '',
      substitutedCount: 0,
      unresolvedVariables: [],
      estimatedTokens: 0
    }
  }

  let substitutedCount = 0
  const unresolvedSet = new Set<string>()

  const renderedText = template.replace(
    VAR_TOKEN_RE,
    (raw, rawName: string, rawDefault?: string) => {
      const parsed = parseTokenName(rawName ?? '')
      if (!parsed.name || FORBIDDEN_VAR_NAMES.has(parsed.name)) {
        return raw
      }

      if (parsed.isBlockRef && parsed.blockId) {
        if (Object.hasOwn(blockOutputs, parsed.blockId)) {
          substitutedCount += 1
          return String(blockOutputs[parsed.blockId] ?? '')
        }
      }

      if (Object.hasOwn(variables, parsed.name)) {
        const val = variables[parsed.name]
        if (val !== undefined) {
          substitutedCount += 1
          return String(val)
        }
      }

      if (rawDefault !== undefined) {
        substitutedCount += 1
        return rawDefault.trim()
      }

      unresolvedSet.add(parsed.name)
      return raw
    }
  )

  return {
    renderedText,
    substitutedCount,
    unresolvedVariables: Array.from(unresolvedSet),
    estimatedTokens: estimateTokensHeuristic(renderedText).tokens
  }
}
