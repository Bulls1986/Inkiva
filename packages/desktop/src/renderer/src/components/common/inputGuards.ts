export interface ImeLikeEvent {
  isComposing?: boolean
  keyCode?: number
}

/** Returns true while an IME composition session is active (incl. keyCode 229). */
export const isImeComposing = (event: ImeLikeEvent | null | undefined): boolean =>
  Boolean(event && (event.isComposing || event.keyCode === 229))

/**
 * Returns true only when at least one `[aria-modal="true"]` element is visible.
 * Element Plus `<el-dialog>` keeps closed overlays mounted with `v-show="false"`
 * (`display: none` on `.el-overlay`), so a bare `querySelector('[aria-modal="true"]')`
 * would falsely block Escape handling even when no dialog is open.
 */
export const hasVisibleModalDialog = (
  root: ParentNode | null | undefined = typeof document !== 'undefined' ? document : null
): boolean => {
  if (!root) return false
  const nodes = root.querySelectorAll('[aria-modal="true"]')
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue
    let cur: HTMLElement | null = node
    let isHidden = false
    while (cur) {
      if (cur.hidden) {
        isHidden = true
        break
      }
      const style = typeof window !== 'undefined' ? window.getComputedStyle(cur) : null
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        isHidden = true
        break
      }
      cur = cur.parentElement
    }
    if (!isHidden) return true
  }
  return false
}

export const SEARCH_REGEX_MAX_LENGTH = 256
const NESTED_QUANTIFIER_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d)/

export type SearchRegexError = 'too-long' | 'nested-quantifier' | 'invalid' | 'empty-match'

export interface ValidateSearchRegexResult {
  ok: boolean
  error?: SearchRegexError
  regex?: RegExp
}

/**
 * Validates and compiles an in-document search regex with length and
 * nested-quantifier ReDoS guards, respecting case/whole-word flags.
 */
export const validateSearchRegex = (
  rawPattern: string,
  options: { isCaseSensitive?: boolean; isWholeWord?: boolean } = {}
): ValidateSearchRegexResult => {
  if (rawPattern.length > SEARCH_REGEX_MAX_LENGTH) {
    return { ok: false, error: 'too-long' }
  }
  if (NESTED_QUANTIFIER_RE.test(rawPattern)) {
    return { ok: false, error: 'nested-quantifier' }
  }
  const flags = options.isCaseSensitive ? '' : 'i'
  const pattern = options.isWholeWord && rawPattern
    ? `\\b(?:${rawPattern})\\b`
    : rawPattern
  let compiled: RegExp
  try {
    compiled = new RegExp(pattern, flags)
  } catch {
    return { ok: false, error: 'invalid' }
  }
  if (rawPattern && compiled.test('')) {
    return { ok: false, error: 'empty-match' }
  }
  return { ok: true, regex: compiled }
}

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Replaces a single Markdown image placeholder matching `![id](...)` without
 * greedily swallowing sibling images on the same line.
 */
export const replaceSourceImageById = (
  line: string,
  id: string,
  alt: string,
  result: string
): { nextLine: string; match: RegExpExecArray | null } => {
  const imagePattern = new RegExp(`(!\\[${escapeRegExp(id)}\\]\\([^)]*\\))`)
  const match = imagePattern.exec(line)
  return {
    nextLine: line.replace(imagePattern, `![${alt}](${result})`),
    match
  }
}
