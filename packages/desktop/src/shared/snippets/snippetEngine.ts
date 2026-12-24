import type {
  CustomSnippet,
  ExpandedSnippetResult,
  SnippetQueryMatch,
  SnippetTriggerValidationError
} from '../types/snippets'

export {
  AUTO_REPLACE_PRESETS,
  DEFAULT_AUTO_REPLACE_PRESETS,
  compileAutoReplaceConfig,
  matchAutoReplaceBeforeSpace,
  normalizeAutoReplacePresets,
  normalizeAutoReplaceRules,
  validateAutoReplaceTrigger
} from '@inkiva/inkivaya'

const MAX_TRIGGER_LENGTH = 48
const CURSOR_PLACEHOLDER = '$0'

export const EXAMPLE_CUSTOM_SNIPPETS: CustomSnippet[] = [
  {
    id: 'example-date',
    trigger: ';date',
    template: '{{date}}',
    description: 'ISO Date (YYYY-MM-DD)'
  },
  {
    id: 'example-todo',
    trigger: ';todo',
    template: '- [ ] $0 ({{date}})',
    description: 'Task item with cursor & date'
  },
  {
    id: 'example-meeting',
    trigger: ';meet',
    template: '## Meeting Notes ({{date}} {{time}})\n\n- Attendees: \n- Topic: $0',
    description: 'Meeting notes template'
  }
]

const pad2 = (value: number): string => String(value).padStart(2, '0')

export const formatSnippetDate = (now: Date): string =>
  `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`

export const formatSnippetTime = (now: Date): string =>
  `${pad2(now.getHours())}:${pad2(now.getMinutes())}`

export const validateSnippetTrigger = (
  rawTrigger: string,
  existingSnippets: readonly CustomSnippet[],
  editingId?: string
): SnippetTriggerValidationError | null => {
  const trimmed = rawTrigger.trim()
  if (!trimmed) return 'empty'
  if (/\s/.test(rawTrigger.trim()) || rawTrigger !== trimmed && /\s/.test(trimmed)) {
    return 'whitespace'
  }
  // Reject leading/trailing or internal whitespace if raw input contains any whitespace
  if (/\s/.test(rawTrigger)) return 'whitespace'
  if (trimmed.length > MAX_TRIGGER_LENGTH) return 'too-long'
  if (trimmed.startsWith('/')) return 'slash-conflict'

  const conflict = existingSnippets.some(
    (snippet) => snippet.id !== editingId && snippet.trigger === trimmed
  )
  if (conflict) return 'duplicate'

  return null
}

export const normalizeCustomSnippets = (raw: unknown): CustomSnippet[] => {
  if (!Array.isArray(raw)) return []
  const seenTriggers = new Set<string>()
  const result: CustomSnippet[] = []

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as Record<string, unknown>
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
    const trigger = typeof candidate.trigger === 'string' ? candidate.trigger.trim() : ''
    const template = typeof candidate.template === 'string' ? candidate.template : ''
    const description = typeof candidate.description === 'string' ? candidate.description.trim() : ''

    if (!id || !trigger || /\s/.test(trigger) || trigger.startsWith('/')) continue
    if (trigger.length > MAX_TRIGGER_LENGTH || seenTriggers.has(trigger)) continue
    seenTriggers.add(trigger)

    result.push({
      id,
      trigger,
      template,
      description
    })
  }

  return result
}

export const expandSnippetTemplate = (
  template: string,
  now: Date = new Date()
): ExpandedSnippetResult => {
  const dateStr = formatSnippetDate(now)
  const timeStr = formatSnippetTime(now)
  const substituted = template
    .replaceAll('{{date}}', dateStr)
    .replaceAll('{{time}}', timeStr)

  const cursorIndex = substituted.indexOf(CURSOR_PLACEHOLDER)
  if (cursorIndex === -1) {
    return {
      text: substituted,
      cursorOffset: substituted.length
    }
  }

  const text =
    substituted.slice(0, cursorIndex) +
    substituted.slice(cursorIndex + CURSOR_PLACEHOLDER.length).replaceAll(CURSOR_PLACEHOLDER, '')

  return {
    text,
    cursorOffset: cursorIndex
  }
}

const isSymbolPrefixToken = (token: string): boolean => {
  const first = token[0]
  return Boolean(first && !/[\p{L}\p{N}_]/u.test(first))
}

/**
 * Detects whether the trailing token before the cursor matches any user snippet.
 * Short-circuits in O(1) when snippets are empty or cursor is not on a token.
 */
export const detectSnippetQuery = (
  textBeforeCursor: string,
  snippets: readonly CustomSnippet[]
): SnippetQueryMatch | null => {
  if (!snippets || snippets.length === 0 || !textBeforeCursor || textBeforeCursor.includes('\n')) {
    return null
  }

  let tokenStart = textBeforeCursor.length
  const minStart = Math.max(0, textBeforeCursor.length - MAX_TRIGGER_LENGTH)
  while (tokenStart > minStart && !/\s/.test(textBeforeCursor[tokenStart - 1])) {
    tokenStart -= 1
  }

  const token = textBeforeCursor.slice(tokenStart)
  if (!token || token.startsWith('/')) return null

  // Do not compete with inline link/wikilink/LaTeX completions.
  if (
    token.startsWith('[[') ||
    token.includes('](') ||
    token.startsWith('\\')
  ) {
    return null
  }

  const hasSymbolPrefix = isSymbolPrefixToken(token)
  const matches = snippets
    .filter((snippet) => {
      if (!snippet.trigger.startsWith(token)) return false
      if (hasSymbolPrefix) return true
      return token.length >= 2 || snippet.trigger === token
    })
    .sort((a, b) => {
      if (a.trigger === token && b.trigger !== token) return -1
      if (b.trigger === token && a.trigger !== token) return 1
      if (a.trigger.length !== b.trigger.length) return a.trigger.length - b.trigger.length
      return a.trigger.localeCompare(b.trigger)
    })
    .slice(0, 12)

  if (matches.length === 0) return null

  return {
    query: token,
    replaceStartOffset: tokenStart,
    matches
  }
}
