export interface PreferenceFilterCandidate {
  text: string
  englishText?: string
}

export function matchesPreferenceQuery(
  candidate: PreferenceFilterCandidate,
  query: string
): boolean {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true

  const tokens = normalized.split(/\s+/).filter(Boolean)
  const haystack = [candidate.text, candidate.englishText]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}
