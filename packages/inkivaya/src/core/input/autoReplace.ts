export interface AutoReplaceRule {
  id: string
  trigger: string
  replacement: string
  enabled?: boolean
}

export type AutoReplacePresetId =
  | 'dash'
  | 'arrow'
  | 'notEqual'
  | 'ellipsis'
  | 'smartQuotes'

export interface AutoReplacePresetDefinition {
  readonly id: AutoReplacePresetId
  readonly tokenHint: string
  readonly rules: ReadonlyArray<{ readonly trigger: string; readonly replacement: string }>
}

export const AUTO_REPLACE_PRESETS: readonly AutoReplacePresetDefinition[] = [
  {
    id: 'dash',
    tokenHint: '-- → —',
    rules: [{ trigger: '--', replacement: '—' }]
  },
  {
    id: 'arrow',
    tokenHint: '-> / --> → →',
    rules: [
      { trigger: '-->', replacement: '→' },
      { trigger: '->', replacement: '→' }
    ]
  },
  {
    id: 'notEqual',
    tokenHint: '!= → ≠',
    rules: [{ trigger: '!=', replacement: '≠' }]
  },
  {
    id: 'ellipsis',
    tokenHint: '... → …',
    rules: [{ trigger: '...', replacement: '…' }]
  },
  {
    id: 'smartQuotes',
    tokenHint: '"…" / \'…\'',
    rules: []
  }
]

export const DEFAULT_AUTO_REPLACE_PRESETS: readonly AutoReplacePresetId[] = [
  'dash',
  'arrow',
  'notEqual',
  'ellipsis',
  'smartQuotes'
]

const VALID_PRESET_IDS = new Set<string>(DEFAULT_AUTO_REPLACE_PRESETS)
const MAX_RULE_TRIGGER_LENGTH = 24
const MAX_RULE_REPLACEMENT_LENGTH = 64

export type AutoReplaceTriggerValidationError = 'empty' | 'whitespace' | 'too-long' | 'duplicate'

export function normalizeAutoReplacePresets(raw: unknown): AutoReplacePresetId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_AUTO_REPLACE_PRESETS]
  const seen = new Set<AutoReplacePresetId>()
  const out: AutoReplacePresetId[] = []
  for (const item of raw) {
    if (typeof item === 'string' && VALID_PRESET_IDS.has(item)) {
      const id = item as AutoReplacePresetId
      if (!seen.has(id)) {
        seen.add(id)
        out.push(id)
      }
    }
  }
  return out
}

export function validateAutoReplaceTrigger(
  rawTrigger: string,
  existingRules: readonly AutoReplaceRule[],
  editingId?: string
): AutoReplaceTriggerValidationError | null {
  const trimmed = rawTrigger.trim()
  if (!trimmed) return 'empty'
  if (/\s/.test(rawTrigger)) return 'whitespace'
  if (trimmed.length > MAX_RULE_TRIGGER_LENGTH) return 'too-long'
  const conflict = existingRules.some(
    (rule) => rule.id !== editingId && rule.trigger === trimmed
  )
  if (conflict) return 'duplicate'
  return null
}

export function normalizeAutoReplaceRules(raw: unknown): AutoReplaceRule[] {
  if (!Array.isArray(raw)) return []
  const seenTriggers = new Set<string>()
  const out: AutoReplaceRule[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as Record<string, unknown>
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
    const trigger = typeof candidate.trigger === 'string' ? candidate.trigger.trim() : ''
    const replacement = typeof candidate.replacement === 'string' ? candidate.replacement : ''
    const enabled = typeof candidate.enabled === 'boolean' ? candidate.enabled : true
    if (!id || !trigger || !replacement || /\s/.test(trigger)) continue
    if (trigger.length > MAX_RULE_TRIGGER_LENGTH) continue
    if (replacement.length > MAX_RULE_REPLACEMENT_LENGTH) continue
    if (seenTriggers.has(trigger)) continue
    seenTriggers.add(trigger)
    out.push({ id, trigger, replacement, enabled })
  }
  return out
}

export interface CompiledAutoReplaceConfig {
  readonly rules: ReadonlyArray<{ readonly trigger: string; readonly replacement: string }>
  readonly smartQuotes: boolean
}

export function compileAutoReplaceConfig(
  enabledPresets: readonly AutoReplacePresetId[] = DEFAULT_AUTO_REPLACE_PRESETS,
  customRules: readonly AutoReplaceRule[] = []
): CompiledAutoReplaceConfig {
  const presetSet = new Set(enabledPresets)
  const map = new Map<string, string>()

  for (const preset of AUTO_REPLACE_PRESETS) {
    if (!presetSet.has(preset.id)) continue
    for (const rule of preset.rules) {
      map.set(rule.trigger, rule.replacement)
    }
  }
  for (const rule of customRules) {
    if (rule.enabled === false) continue
    if (!rule.trigger || !rule.replacement) continue
    map.set(rule.trigger, rule.replacement)
  }

  const rules = Array.from(map.entries())
    .map(([trigger, replacement]) => ({ trigger, replacement }))
    .sort((a, b) => b.trigger.length - a.trigger.length || a.trigger.localeCompare(b.trigger))

  return {
    rules,
    smartQuotes: presetSet.has('smartQuotes')
  }
}

export interface AutoReplaceMatch {
  readonly deleteLength: number
  readonly original: string
  readonly replacement: string
}

const isWordChar = (ch: string): boolean => /[\p{L}\p{N}_]/u.test(ch)
const isQuoteOpenPrev = (ch: string): boolean =>
  ch === '' ||
  ch === '(' ||
  ch === '[' ||
  ch === '{' ||
  ch === '—' ||
  ch === '…' ||
  ch === '：' ||
  ch === '，' ||
  ch === '。' ||
  ch === '；' ||
  ch === '！' ||
  ch === '？' ||
  ch === '、' ||
  ch === '（' ||
  ch === '【' ||
  ch === '「' ||
  ch === '『' ||
  ch === '《' ||
  /\s/.test(ch)

function isEscapedAt(str: string, index: number): boolean {
  let backslashes = 0
  for (let i = index - 1; i >= 0 && str[i] === '\\'; i--) {
    backslashes++
  }
  return backslashes % 2 === 1
}

function convertSmartQuotesInToken(token: string): string {
  if (!token.includes('"') && !token.includes("'")) return token
  let out = ''
  for (let i = 0; i < token.length; i++) {
    const ch = token[i]
    let backslashes = 0
    for (let k = i - 1; k >= 0 && token[k] === '\\'; k--) {
      backslashes++
    }
    const isEscaped = backslashes % 2 === 1
    // When preceded by an even number of backslashes (e.g. `\\"`), look before them
    // to decide open vs close quote.
    const prevIdx = backslashes > 0 && !isEscaped ? i - backslashes - 1 : i - 1
    const prev = prevIdx >= 0 ? token[prevIdx] : ''
    if (ch === '"' && !isEscaped) {
      out += isQuoteOpenPrev(prev) ? '\u201c' : '\u201d'
    } else if (ch === "'" && !isEscaped) {
      out += isQuoteOpenPrev(prev) ? '\u2018' : '\u2019'
    } else {
      out += ch
    }
  }
  return out
}

function isInsideDelimitedInlineSpan(textBefore: string, delimChar: string): boolean {
  if (delimChar === '`') {
    let openRun = 0
    for (let i = 0; i < textBefore.length; i++) {
      if (textBefore[i] === '\\' && openRun === 0) {
        i++
        continue
      }
      if (textBefore[i] === '`') {
        let run = 1
        while (i + run < textBefore.length && textBefore[i + run] === '`') run++
        if (openRun === 0) {
          openRun = run
        } else if (run === openRun) {
          openRun = 0
        }
        i += run - 1
      }
    }
    return openRun > 0
  }

  // Dollar math: skip inline code spans and currency literals like `$5 `.
  let count = 0
  let openCodeRun = 0
  for (let i = 0; i < textBefore.length; i++) {
    const ch = textBefore[i]
    if (ch === '\\' && openCodeRun === 0) {
      i++
      continue
    }
    if (ch === '`') {
      let run = 1
      while (i + run < textBefore.length && textBefore[i + run] === '`') run++
      if (openCodeRun === 0) openCodeRun = run
      else if (run === openCodeRun) openCodeRun = 0
      i += run - 1
      continue
    }
    if (openCodeRun > 0) continue
    if (ch === '$') {
      if (i + 1 < textBefore.length && textBefore[i + 1] === '$') {
        i++
        count++
        continue
      }
      // Single currency amount `$123` followed by whitespace/end is not an opening math delimiter
      if (count % 2 === 0 && /^\$\d+(?:[.,]\d+)?(?:\s|$)/.test(textBefore.slice(i))) {
        continue
      }
      count++
    }
  }
  return count % 2 === 1
}

function isUrlOrLinkTargetToken(textBefore: string, token: string): boolean {
  if (
    token.includes('://') ||
    /^www\./i.test(token) ||
    /^mailto:/i.test(token) ||
    /^<https?:/i.test(token)
  ) {
    return true
  }
  // Scan outside backtick code spans and track balanced parens after `](`
  let openCodeRun = 0
  let lastOpenLinkEnd = -1
  for (let i = 0; i < textBefore.length; i++) {
    const ch = textBefore[i]
    if (ch === '\\' && openCodeRun === 0) {
      i++
      continue
    }
    if (ch === '`') {
      let run = 1
      while (i + run < textBefore.length && textBefore[i + run] === '`') run++
      if (openCodeRun === 0) openCodeRun = run
      else if (run === openCodeRun) openCodeRun = 0
      i += run - 1
      continue
    }
    if (openCodeRun === 0 && ch === ']' && textBefore[i + 1] === '(') {
      lastOpenLinkEnd = i + 2
      i++
    }
  }
  if (lastOpenLinkEnd !== -1) {
    let depth = 1
    for (let i = lastOpenLinkEnd; i < textBefore.length; i++) {
      const ch = textBefore[i]
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) return false
      }
    }
    return true
  }
  return false
}

/**
 * Matches an auto-replace rule right before a typed Space character.
 * Returns null when inside inline code, inline math, URL, link destination, or when no rule matches.
 */
export function matchAutoReplaceBeforeSpace(
  lineTextBeforeCaret: string,
  config: CompiledAutoReplaceConfig
): AutoReplaceMatch | null {
  if (!lineTextBeforeCaret || (config.rules.length === 0 && !config.smartQuotes)) return null
  if (isInsideDelimitedInlineSpan(lineTextBeforeCaret, '`')) return null
  if (isInsideDelimitedInlineSpan(lineTextBeforeCaret, '$')) return null

  let tokenStart = lineTextBeforeCaret.length
  while (tokenStart > 0 && !/\s/.test(lineTextBeforeCaret[tokenStart - 1])) {
    tokenStart -= 1
  }
  if (tokenStart === lineTextBeforeCaret.length) return null
  const token = lineTextBeforeCaret.slice(tokenStart)
  if (isUrlOrLinkTargetToken(lineTextBeforeCaret, token)) return null

  for (let i = 0; i < config.rules.length; i++) {
    const rule = config.rules[i]
    if (!token.endsWith(rule.trigger)) continue
    const beforeTrigger = token.slice(0, token.length - rule.trigger.length)
    const prevChar = beforeTrigger ? Array.from(beforeTrigger).pop()! : ''
    const firstTriggerChar = Array.from(rule.trigger)[0] ?? ''

    // Protect thematic break `---`, HTML comment `<!--`, and avoid partial `->` inside `-->`
    if (rule.trigger === '--' && (prevChar === '-' || beforeTrigger.endsWith('<!'))) continue
    if (rule.trigger === '->' && prevChar === '-') continue
    // Word-like custom triggers require a word boundary before the trigger (code point aware)
    if (isWordChar(firstTriggerChar) && prevChar !== '' && isWordChar(prevChar)) continue

    return {
      deleteLength: rule.trigger.length,
      original: rule.trigger,
      replacement: rule.replacement
    }
  }

  if (config.smartQuotes) {
    const converted = convertSmartQuotesInToken(token)
    if (converted !== token) {
      return {
        deleteLength: token.length,
        original: token,
        replacement: converted
      }
    }
  }

  return null
}
