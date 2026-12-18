const PINYIN_COLLATOR = new Intl.Collator('zh-Hans-CN-u-co-pinyin')

const PINYIN_BOUNDARIES: ReadonlyArray<readonly [string, string]> = [
  ['a', '啊'], ['b', '芭'], ['c', '擦'], ['d', '搭'], ['e', '蛾'],
  ['f', '发'], ['g', '噶'], ['h', '哈'], ['j', '击'], ['k', '喀'],
  ['l', '垃'], ['m', '妈'], ['n', '拿'], ['o', '哦'], ['p', '啪'],
  ['q', '期'], ['r', '然'], ['s', '撒'], ['t', '塌'], ['w', '挖'],
  ['x', '昔'], ['y', '压'], ['z', '匝']
]

// Common polyphone characters in editor/menu terms where collator picks a different tone/reading.
const POLYPHONE_INITIALS: Record<string, readonly string[]> = {
  重: ['c', 'z'],
  行: ['h', 'x'],
  长: ['c', 'z'],
  调: ['t', 'd'],
  查: ['c', 'z'],
  藏: ['c', 'z'],
  传: ['c', 'z'],
  数: ['s'],
  节: ['j']
}

const CJK_RE = /[\u4e00-\u9fff]/
const initialCache = new Map<string, readonly string[]>()

function getCharInitials(ch: string): readonly string[] {
  const cached = initialCache.get(ch)
  if (cached) return cached

  if (!CJK_RE.test(ch)) {
    const lower = ch.toLowerCase()
    const res = /[a-z0-9]/.test(lower) ? [lower] : []
    initialCache.set(ch, res)
    return res
  }

  let primary = ''
  for (let i = PINYIN_BOUNDARIES.length - 1; i >= 0; i--) {
    if (PINYIN_COLLATOR.compare(ch, PINYIN_BOUNDARIES[i][1]) >= 0) {
      primary = PINYIN_BOUNDARIES[i][0]
      break
    }
  }

  const extra = POLYPHONE_INITIALS[ch] ?? []
  const merged = Array.from(new Set([...extra, ...(primary ? [primary] : [])]))
  initialCache.set(ch, merged)
  return merged
}

export function getPinyinInitialVariants(text: string): string[] {
  const chars = Array.from(text)
  const slots = chars.map((ch) => getCharInitials(ch)).filter((list) => list.length > 0)
  if (!slots.length) return []

  let variants = ['']
  for (const options of slots) {
    if (options.length === 1) {
      const letter = options[0]
      variants = variants.map((prefix) => prefix + letter)
    } else {
      const next: string[] = []
      for (const prefix of variants) {
        for (const opt of options) {
          next.push(prefix + opt)
          if (next.length >= 16) break
        }
        if (next.length >= 16) break
      }
      variants = next
    }
  }
  return variants
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true
  let ni = 0
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++
  }
  return ni === needle.length
}

export interface CommandSearchTarget {
  label: string
  englishAlias?: string
  categoryLabel?: string
  id: string
}

export function matchCommandQuery(target: CommandSearchTarget, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true

  const labelLower = target.label.toLowerCase()
  const englishLower = (target.englishAlias ?? '').toLowerCase()
  const categoryLower = (target.categoryLabel ?? '').toLowerCase()
  const idLower = target.id.toLowerCase()
  const combined = `${categoryLower} ${labelLower} ${englishLower} ${idLower}`
  const pinyinVariants = getPinyinInitialVariants(target.label)

  const tokens = q.split(/\s+/).filter(Boolean)
  return tokens.every((token) => {
    if (combined.includes(token)) return true
    if (/^[a-z0-9]+$/.test(token)) {
      if (pinyinVariants.some((variant) => variant.includes(token) || isSubsequence(token, variant))) {
        return true
      }
    }
    return false
  })
}
