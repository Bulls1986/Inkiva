import type { CitationEntry } from './types'

export interface CitationTriggerContext {
  query: string
  /** 0-based offset of the opening `[` in `[@...`. */
  replaceStartOffset: number
}

const TRIGGER_RE = /\[@([^[\]\n]{0,80})$/
export const CITATION_TOKEN_RE = /\[@([A-Za-z0-9_.:+-]+)\]/g

export const detectCitationTrigger = (textBeforeCursor: string): CitationTriggerContext | null => {
  if (!textBeforeCursor) return null
  const match = TRIGGER_RE.exec(textBeforeCursor)
  if (!match) return null
  return {
    query: match[1] ?? '',
    replaceStartOffset: match.index
  }
}

const fuzzySubsequenceScore = (text: string, query: string): number => {
  if (!query) return 0
  let qi = 0
  let streak = 0
  let score = 0
  for (let i = 0; i < text.length && qi < query.length; i += 1) {
    if (text[i] === query[qi]) {
      streak += 1
      score += 10 + streak * 4
      qi += 1
    } else {
      streak = 0
    }
  }
  return qi === query.length ? score : -1
}

export const searchCitations = (
  entries: readonly CitationEntry[],
  rawQuery: string,
  limit = 20
): CitationEntry[] => {
  if (entries.length === 0) return []
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    return entries.slice(0, limit)
  }

  const terms = query.split(/\s+/).filter(Boolean)
  const scored: Array<{ entry: CitationEntry; score: number }> = []

  for (const entry of entries) {
    const keyLower = entry.key.toLowerCase()
    const titleLower = entry.title.toLowerCase()
    const authorLower = `${entry.authorSummary} ${entry.authors.join(' ')}`.toLowerCase()
    const venueLower = entry.venue.toLowerCase()
    const yearLower = entry.year.toLowerCase()
    const haystack = `${keyLower} ${authorLower} ${yearLower} ${titleLower} ${venueLower}`

    let totalScore = 0
    let allTermsMatched = true

    for (const term of terms) {
      let termScore = -1
      if (keyLower.startsWith(term)) termScore = 500 - keyLower.length
      else if (keyLower.includes(term)) termScore = 360
      else if (authorLower.includes(term)) termScore = 260
      else if (titleLower.includes(term)) termScore = 220
      else if (yearLower.includes(term) || venueLower.includes(term)) termScore = 150
      else {
        const sub = fuzzySubsequenceScore(haystack, term)
        if (sub >= 0) termScore = sub
      }

      if (termScore < 0) {
        allTermsMatched = false
        break
      }
      totalScore += termScore
    }

    if (allTermsMatched) {
      scored.push({ entry, score: totalScore })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.key.localeCompare(b.entry.key))
  return scored.slice(0, limit).map((item) => item.entry)
}
