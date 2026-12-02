export type ImageReferenceSyntaxKind = 'markdown' | 'reference' | 'html'

export interface ImageReferenceInput {
  syntaxKind: ImageReferenceSyntaxKind
  rawSrc: string
  sourceIdentity?: string
  refLabel?: string
  declaredWidth?: string | number | null
  declaredHeight?: string | number | null
  blockContainerKind: string
  prevContext: string
  nextContext: string
}

export interface StoredImageMatchCandidate {
  entryId: string
  origin: 'editor' | 'pdf'
  sourceDigest: string
  rawSrcDigest: string
  syntaxKind: ImageReferenceSyntaxKind
  refLabelDigest: string
  declDigest: string
  blockContainerKind: string
  prevContextDigest: string
  nextContextDigest: string
  fullFingerprint: string
  naturalWidth: number
  naturalHeight: number
  lastBoxWidth?: number
  lastBoxHeight?: number
  layoutSignature?: string
  lastUsedAt: number
}

export interface ComputedReferenceFingerprints {
  syntaxKind: ImageReferenceSyntaxKind
  rawSrcDigest: string
  sourceDigest: string
  hasSourceIdentity: boolean
  refLabelDigest: string
  declDigest: string
  blockContainerKind: string
  prevContextDigest: string
  nextContextDigest: string
  fullFingerprint: string
}

export type DigestFn = (value: string) => string

export const stripMuyaCacheParam = (src: string): string => {
  if (!src) return src
  const qIndex = src.indexOf('?')
  if (qIndex === -1) return src
  const hashIndex = src.indexOf('#', qIndex)
  const query = hashIndex === -1 ? src.slice(qIndex + 1) : src.slice(qIndex + 1, hashIndex)
  const kept = query
    .split('&')
    .filter((part) => part !== '' && !/^mucache=/i.test(part))
  const suffix = hashIndex === -1 ? '' : src.slice(hashIndex)
  const base = src.slice(0, qIndex)
  return kept.length > 0 ? `${base}?${kept.join('&')}${suffix}` : `${base}${suffix}`
}

const normalizeContext = (text: string): string =>
  text.replace(/\s+/g, ' ').trim().slice(0, 128)

const normalizeDeclaration = (
  width?: string | number | null,
  height?: string | number | null
): string => {
  const w = width === undefined || width === null ? '' : String(width).trim()
  const h = height === undefined || height === null ? '' : String(height).trim()
  return `${w}|${h}`
}

export const computeReferenceFingerprints = (
  ref: ImageReferenceInput,
  digest: DigestFn
): ComputedReferenceFingerprints => {
  const normalizedRawSrc = stripMuyaCacheParam(ref.rawSrc.trim())
  const rawSrcDigest = digest(`raw:${normalizedRawSrc}`)
  const trimmedSourceIdentity = ref.sourceIdentity?.trim() ?? ''
  const hasSourceIdentity = trimmedSourceIdentity.length > 0
  const sourceIdentity = hasSourceIdentity
    ? stripMuyaCacheParam(trimmedSourceIdentity)
    : normalizedRawSrc
  const sourceDigest = digest(`src:${sourceIdentity}`)
  const refLabelDigest = digest(`ref:${(ref.refLabel ?? '').trim().toLowerCase()}`)
  const declDigest = digest(`decl:${normalizeDeclaration(ref.declaredWidth, ref.declaredHeight)}`)
  const blockContainerKind = ref.blockContainerKind.trim().toLowerCase() || 'paragraph'
  const prevContextDigest = digest(`prev:${normalizeContext(ref.prevContext)}`)
  const nextContextDigest = digest(`next:${normalizeContext(ref.nextContext)}`)
  const fullFingerprint = digest(
    [
      ref.syntaxKind,
      rawSrcDigest,
      refLabelDigest,
      declDigest,
      blockContainerKind,
      prevContextDigest,
      nextContextDigest
    ].join('|')
  )
  return {
    syntaxKind: ref.syntaxKind,
    rawSrcDigest,
    sourceDigest,
    hasSourceIdentity,
    refLabelDigest,
    declDigest,
    blockContainerKind,
    prevContextDigest,
    nextContextDigest,
    fullFingerprint
  }
}

const isCompatibleRecord = (
  current: ComputedReferenceFingerprints,
  stored: StoredImageMatchCandidate
): boolean => {
  if (current.syntaxKind !== stored.syntaxKind) return false
  if (current.declDigest !== stored.declDigest) return false
  if (current.refLabelDigest !== stored.refLabelDigest) return false
  if (current.blockContainerKind !== stored.blockContainerKind) return false
  // When the current reference provides an explicit sourceIdentity, require
  // exact sourceDigest match (blocks symlink retargeting, C-03 / F-05). Only
  // fall back to rawSrcDigest when the current source is unreadable/absent.
  if (current.hasSourceIdentity) {
    return current.sourceDigest === stored.sourceDigest
  }
  return current.sourceDigest === stored.sourceDigest || current.rawSrcDigest === stored.rawSrcDigest
}

const assignUniquePairs = (
  unmatchedCurrent: number[],
  unmatchedStored: number[],
  currentList: ComputedReferenceFingerprints[],
  storedList: StoredImageMatchCandidate[],
  predicate: (c: ComputedReferenceFingerprints, s: StoredImageMatchCandidate) => boolean,
  out: Array<StoredImageMatchCandidate | null>
): void => {
  const curMatches = new Map<number, number[]>()
  const storedMatches = new Map<number, number[]>()

  for (const ci of unmatchedCurrent) {
    for (const si of unmatchedStored) {
      if (!predicate(currentList[ci], storedList[si])) continue
      const cm = curMatches.get(ci) ?? []
      cm.push(si)
      curMatches.set(ci, cm)
      const sm = storedMatches.get(si) ?? []
      sm.push(ci)
      storedMatches.set(si, sm)
    }
  }

  for (const [ci, sIndices] of curMatches) {
    if (sIndices.length !== 1) continue
    const si = sIndices[0]
    if ((storedMatches.get(si)?.length ?? 0) !== 1) continue
    out[ci] = storedList[si]
  }
}

/**
 * Match current document image references to stored dimension records using
 * strict bidirectional uniqueness (C-03, F-04, F-07).
 *
 * When the document snapshot matches exactly, identical full-fingerprint
 * occurrences are matched deterministically by order; when the document changed,
 * matches require 1-to-1 bidirectional uniqueness across both current and stored
 * sets so ambiguous or shifted duplicates safely degrade to null (unknown size).
 */
export const matchImageReferences = (
  currentRefs: ImageReferenceInput[],
  storedEntries: StoredImageMatchCandidate[],
  digest: DigestFn,
  options: { snapshotMatches?: boolean } = {}
): Array<StoredImageMatchCandidate | null> => {
  const currentFingerprints = currentRefs.map((ref) => computeReferenceFingerprints(ref, digest))
  const results: Array<StoredImageMatchCandidate | null> = Array.from(
    { length: currentFingerprints.length },
    () => null
  )
  const usedStored = new Set<number>()

  if (options.snapshotMatches) {
    for (let ci = 0; ci < currentFingerprints.length; ci += 1) {
      const cur = currentFingerprints[ci]
      const si = storedEntries.findIndex(
        (stored, idx) =>
          !usedStored.has(idx) &&
          stored.fullFingerprint === cur.fullFingerprint &&
          isCompatibleRecord(cur, stored)
      )
      if (si !== -1) {
        usedStored.add(si)
        results[ci] = storedEntries[si]
      }
    }
    return results
  }

  const remainingCurrent = () =>
    currentFingerprints.map((_, idx) => idx).filter((idx) => results[idx] === null)
  const remainingStored = () =>
    storedEntries.map((_, idx) => idx).filter((idx) => !usedStored.has(idx))

  // Tier 1: full context fingerprint (bidirectional unique)
  const beforeTier1 = [...remainingCurrent()]
  assignUniquePairs(
    beforeTier1,
    remainingStored(),
    currentFingerprints,
    storedEntries,
    (c, s) => c.fullFingerprint === s.fullFingerprint && isCompatibleRecord(c, s),
    results
  )
  for (let ci = 0; ci < results.length; ci += 1) {
    if (results[ci]) {
      const idx = storedEntries.indexOf(results[ci]!)
      if (idx !== -1) usedStored.add(idx)
    }
  }

  // Tier 2: partial context (prev OR next context preserved) still requiring 1-to-1 uniqueness
  assignUniquePairs(
    remainingCurrent(),
    remainingStored(),
    currentFingerprints,
    storedEntries,
    (c, s) =>
      isCompatibleRecord(c, s) &&
      (c.prevContextDigest === s.prevContextDigest || c.nextContextDigest === s.nextContextDigest),
    results
  )

  return results
}
