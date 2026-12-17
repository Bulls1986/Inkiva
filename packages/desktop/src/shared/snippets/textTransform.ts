import type { TextTransformKind } from '../types/snippets'

export const TEXT_TRANSFORM_KINDS: readonly TextTransformKind[] = [
  'uppercase',
  'lowercase',
  'title-case',
  'sentence-case',
  'merge-lines',
  'smart-quotes',
  'cjk-fullwidth',
  'cjk-halfwidth'
]

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/

const HALFWIDTH_TO_FULLWIDTH: Record<string, string> = {
  ',': '，',
  '.': '。',
  '?': '？',
  '!': '！',
  ':': '：',
  ';': '；',
  '(': '（',
  ')': '）'
}

const FULLWIDTH_TO_HALFWIDTH: Record<string, string> = {
  '，': ',',
  '。': '.',
  '？': '?',
  '！': '!',
  '：': ':',
  '；': ';',
  '（': '(',
  '）': ')',
  '、': ',',
  '【': '[',
  '】': ']',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'"
}

const toTitleCase = (text: string): string =>
  text.replace(/\b([a-zA-Z])([a-zA-Z']*)/g, (_m, first: string, rest: string) => {
    return first.toUpperCase() + rest.toLowerCase()
  })

const toSentenceCase = (text: string): string =>
  text
    .toLowerCase()
    .replace(/(^|[.!?。！？]\s+|\n+)([a-z])/g, (_m, prefix: string, ch: string) => {
      return prefix + ch.toUpperCase()
    })

const mergeLineBreaks = (text: string): string => {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  if (lines.length === 0) return ''
  let merged = lines[0]
  for (let i = 1; i < lines.length; i++) {
    const prevLast = merged[merged.length - 1] ?? ''
    const nextFirst = lines[i][0] ?? ''
    const joiner = CJK_CHAR_RE.test(prevLast) && CJK_CHAR_RE.test(nextFirst) ? '' : ' '
    merged += joiner + lines[i]
  }
  return merged
}

const toSmartQuotes = (text: string): string => {
  // Preserve apostrophes inside words (e.g. don't, it's) first, then pair opening/closing quotes.
  const withApostrophes = text.replace(/([\p{L}\p{N}])'([\p{L}\p{N}])/gu, '$1’$2')
  let doubleOpen = true
  let singleOpen = true

  return withApostrophes
    .replace(/"/g, (_match, offset: number, full: string) => {
      const prev = offset > 0 ? full[offset - 1] : ''
      const isOpening = offset === 0 || /[\s([{<\u2014]/.test(prev)
      if (isOpening) {
        doubleOpen = false
        return '“'
      }
      if (!doubleOpen) {
        doubleOpen = true
        return '”'
      }
      return '”'
    })
    .replace(/'/g, (_match, offset: number, full: string) => {
      const prev = offset > 0 ? full[offset - 1] : ''
      const isOpening = offset === 0 || /[\s([{<\u2014]/.test(prev)
      if (isOpening) {
        singleOpen = false
        return '‘'
      }
      if (!singleOpen) {
        singleOpen = true
        return '’'
      }
      return '’'
    })
}

const URL_SPAN_RE = /https?:\/\/[^\s,，。？！：；)）]+/g

const toCjkFullwidth = (text: string): string => {
  const protectedRanges: Array<[number, number]> = []
  let match: RegExpExecArray | null
  URL_SPAN_RE.lastIndex = 0
  while ((match = URL_SPAN_RE.exec(text)) !== null) {
    let end = match.index + match[0].length
    while (end > match.index && /[.,!?;:]/.test(text[end - 1])) {
      end -= 1
    }
    if (end > match.index) {
      protectedRanges.push([match.index, end])
    }
  }

  let rangeIdx = 0
  let out = ''
  for (let i = 0; i < text.length; i++) {
    while (rangeIdx < protectedRanges.length && i >= protectedRanges[rangeIdx][1]) {
      rangeIdx += 1
    }
    const activeRange = protectedRanges[rangeIdx]
    if (activeRange && i >= activeRange[0] && i < activeRange[1]) {
      out += text[i]
      continue
    }

    const ch = text[i]
    const prev = i > 0 ? text[i - 1] : ''
    const next = i + 1 < text.length ? text[i + 1] : ''

    // Keep decimal numbers (3.14) and port numbers (:8080) intact.
    if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) {
      out += ch
      continue
    }
    if (ch === ':' && /[a-zA-Z0-9]/.test(prev) && /\d/.test(next)) {
      out += ch
      continue
    }
    out += HALFWIDTH_TO_FULLWIDTH[ch] ?? ch
  }
  return out
}

const toCjkHalfwidth = (text: string): string => {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    out += FULLWIDTH_TO_HALFWIDTH[ch] ?? ch
  }
  return out
}

export const transformSelectedText = (text: string, kind: TextTransformKind): string => {
  if (!text) return text
  switch (kind) {
    case 'uppercase':
      return text.toUpperCase()
    case 'lowercase':
      return text.toLowerCase()
    case 'title-case':
      return toTitleCase(text)
    case 'sentence-case':
      return toSentenceCase(text)
    case 'merge-lines':
      return mergeLineBreaks(text)
    case 'smart-quotes':
      return toSmartQuotes(text)
    case 'cjk-fullwidth':
      return toCjkFullwidth(text)
    case 'cjk-halfwidth':
      return toCjkHalfwidth(text)
  }
}
