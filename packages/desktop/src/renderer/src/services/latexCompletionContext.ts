export interface LatexCompletionContext {
  mode: 'math-block' | 'inline-math'
  query: string
  replaceStartOffset: number
}

export interface LatexAffiliationLike {
  blockName?: string
  type?: string
}

export interface LatexFormatTokenLike {
  type?: string
  range?: { start?: number; end?: number }
}

export interface LatexProbeInput {
  isReadOnly: boolean
  sourceCode: boolean
  anchorOffset: number | null
  focusOffset: number | null
  sameBlock: boolean
  text: string | null
  affiliation?: readonly LatexAffiliationLike[] | null
  formats?: readonly LatexFormatTokenLike[] | null
}

const isMathBlockAffiliation = (
  affiliation?: readonly LatexAffiliationLike[] | null
): boolean => {
  if (!Array.isArray(affiliation) || affiliation.length === 0) return false
  for (let i = 0; i < affiliation.length; i += 1) {
    if (affiliation[i]?.blockName === 'math-block') return true
  }
  return false
}

const findInlineMathToken = (
  offset: number,
  formats?: readonly LatexFormatTokenLike[] | null
): { start: number; end: number } | null => {
  if (!Array.isArray(formats) || formats.length === 0) return null
  for (let i = 0; i < formats.length; i += 1) {
    const fmt = formats[i]
    if (fmt?.type !== 'inline_math') continue
    const start = fmt.range?.start
    const end = fmt.range?.end
    if (typeof start === 'number' && typeof end === 'number' && offset > start && offset < end) {
      return { start, end }
    }
  }
  return null
}

const isEscapedAt = (text: string, index: number): boolean => {
  let slashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}

/**
 * Handles the edge case where Muya auto-paired `$$` and the user typed `\`
 * inside (`$\$`): Muya's inline_math regex treats `\$` as an escaped dollar
 * so `formats` does not yet carry an `inline_math` token.
 */
const findPendingInlineMathBounds = (
  text: string,
  offset: number
): { start: number; end: number } | null => {
  if (offset < 2 || !text.includes('$')) return null

  let openDollar = -1
  let unescapedCountBefore = 0
  for (let i = 0; i < offset; i += 1) {
    if (text[i] === '$' && !isEscapedAt(text, i)) {
      if (text[i + 1] === '$') {
        i += 1
        continue
      }
      unescapedCountBefore += 1
      openDollar = i
    }
  }

  // Must be inside an odd-numbered single `$` opener; and if the character right
  // before cursor is `\`, the `\` itself shouldn't be considered escaping `$` in prose
  // unless an opener already existed before it.
  if (unescapedCountBefore % 2 === 1 && openDollar >= 0) {
    const closeIdx = text.indexOf('$', offset)
    if (closeIdx >= offset) {
      return { start: openDollar, end: closeIdx + 1 }
    }
  }

  // Special case `$\$` where `isEscapedAt(text, closeIdx)` is true because of the
  // just-typed `\` right before the closing `$`.
  if (text[offset - 1] === '\\' && text[offset] === '$') {
    let openers = 0
    let lastOpen = -1
    for (let i = 0; i < offset - 1; i += 1) {
      if (text[i] === '$' && !isEscapedAt(text, i)) {
        if (text[i + 1] === '$') {
          i += 1
          continue
        }
        openers += 1
        lastOpen = i
      }
    }
    if (openers % 2 === 1 && lastOpen >= 0) {
      return { start: lastOpen, end: offset + 1 }
    }
  }

  return null
}

/**
 * O(1) first-line hot-path guard for ordinary prose typing.
 * Returns false immediately without running regexes or loading the LaTeX dictionary.
 */
export const shouldProbeLatexCompletion = (input: LatexProbeInput): boolean => {
  if (input.isReadOnly || input.sourceCode) return false
  if (!input.sameBlock || input.anchorOffset === null || input.focusOffset === null) return false
  if (input.anchorOffset !== input.focusOffset || input.anchorOffset <= 0) return false
  if (!input.text || !input.text.includes('\\')) return false

  if (isMathBlockAffiliation(input.affiliation)) return true
  if (findInlineMathToken(input.anchorOffset, input.formats) !== null) return true
  if (input.text.includes('$') && findPendingInlineMathBounds(input.text, input.anchorOffset) !== null) {
    return true
  }
  return false
}

const isAsciiLetter = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122)

export const detectLatexCompletionContext = (params: {
  text: string
  offset: number
  affiliation?: readonly LatexAffiliationLike[] | null
  formats?: readonly LatexFormatTokenLike[] | null
}): LatexCompletionContext | null => {
  const { text, offset, affiliation, formats } = params
  if (!text || offset <= 0 || offset > text.length) return null

  let mode: 'math-block' | 'inline-math'
  let mathStart: number

  if (isMathBlockAffiliation(affiliation)) {
    mode = 'math-block'
    mathStart = 0
  } else {
    const token =
      findInlineMathToken(offset, formats) ?? findPendingInlineMathBounds(text, offset)
    if (!token) return null
    mode = 'inline-math'
    mathStart = token.start + 1
  }

  if (offset <= mathStart) return null

  // Walk backwards across ASCII command letters `[A-Za-z]*`
  let cmdStart = offset
  while (cmdStart > mathStart && isAsciiLetter(text.charCodeAt(cmdStart - 1))) {
    cmdStart -= 1
  }

  // Must be preceded by an odd number of backslashes (reject `\\` line breaks)
  let slashCount = 0
  let slashCursor = cmdStart
  while (slashCursor > mathStart && text.charCodeAt(slashCursor - 1) === 92) {
    slashCount += 1
    slashCursor -= 1
  }

  if (slashCount % 2 === 0) return null

  return {
    mode,
    query: text.slice(cmdStart, offset),
    replaceStartOffset: cmdStart - 1
  }
}
