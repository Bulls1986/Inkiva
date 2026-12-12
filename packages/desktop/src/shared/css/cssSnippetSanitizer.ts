import type { CssSnippetSanitizeResult } from '../types/cssSnippets'

const EDITOR_SCOPE = ':is(.mu-container, .markdown-body)'

const CHROME_SELECTOR_PATTERNS: RegExp[] = [
  /^\*$/i,
  /^html\b/i,
  /^body\b/i,
  /\.title-?bar\b/i,
  /\.side-?bar\b/i,
  /\.editor-tabs\b/i,
  /\.tabs-container\b/i,
  /\.status-?bar\b/i,
  /\.statusbar\b/i,
  /\.pref-/i,
  /\.preference\b/i,
  /\.el-dialog\b/i,
  /\.ag-dialog\b/i,
  /\.app-container\b/i,
  /\.workspace\b/i,
  /\[data-chrome\b/i
]

function stripCommentsAndCheckSyntax(rawCss: string): { ok: boolean; stripped: string; error?: string } {
  let out = ''
  let i = 0
  let braceDepth = 0
  let inString: '"' | "'" | null = null

  while (i < rawCss.length) {
    const ch = rawCss[i]
    const next = rawCss[i + 1]

    if (inString) {
      out += ch
      if (ch === '\\' && i + 1 < rawCss.length) {
        out += rawCss[i + 1]
        i += 2
        continue
      }
      if (ch === inString) {
        inString = null
      }
      i += 1
      continue
    }

    if (ch === '/' && next === '*') {
      const end = rawCss.indexOf('*/', i + 2)
      if (end === -1) {
        return { ok: false, stripped: '', error: 'Unclosed CSS comment (/* ... */).' }
      }
      i = end + 2
      continue
    }

    if (ch === '"' || ch === "'") {
      inString = ch
      out += ch
      i += 1
      continue
    }

    if (ch === '{') {
      braceDepth += 1
    } else if (ch === '}') {
      braceDepth -= 1
      if (braceDepth < 0) {
        return { ok: false, stripped: '', error: 'Unexpected closing brace "}".' }
      }
    }

    out += ch
    i += 1
  }

  if (inString) {
    return { ok: false, stripped: '', error: 'Unclosed string literal in CSS.' }
  }
  if (braceDepth !== 0) {
    return { ok: false, stripped: '', error: 'Unbalanced braces "{" / "}" in CSS.' }
  }

  return { ok: true, stripped: out }
}

function splitTopLevelStatements(css: string): string[] {
  const items: string[] = []
  let start = 0
  let depth = 0
  let inString: '"' | "'" | null = null

  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (inString) {
      if (ch === '\\' && i + 1 < css.length) {
        i += 1
        continue
      }
      if (ch === inString) inString = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = ch
      continue
    }
    if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        const chunk = css.slice(start, i + 1).trim()
        if (chunk) items.push(chunk)
        start = i + 1
      }
    } else if (ch === ';' && depth === 0) {
      const chunk = css.slice(start, i + 1).trim()
      if (chunk) items.push(chunk)
      start = i + 1
    }
  }

  const tail = css.slice(start).trim()
  if (tail) items.push(tail)
  return items
}

function splitSelectorList(selectorText: string): string[] {
  const selectors: string[] = []
  let start = 0
  let parenDepth = 0
  let bracketDepth = 0
  let inString: '"' | "'" | null = null

  for (let i = 0; i < selectorText.length; i++) {
    const ch = selectorText[i]
    if (inString) {
      if (ch === '\\' && i + 1 < selectorText.length) {
        i += 1
        continue
      }
      if (ch === inString) inString = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = ch
      continue
    }
    if (ch === '(') parenDepth += 1
    else if (ch === ')' && parenDepth > 0) parenDepth -= 1
    else if (ch === '[') bracketDepth += 1
    else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const s = selectorText.slice(start, i).trim()
      if (s) selectors.push(s)
      start = i + 1
    }
  }

  const last = selectorText.slice(start).trim()
  if (last) selectors.push(last)
  return selectors
}

export function translateTyporaSelector(selector: string): string {
  // Replace Typora's `#write` root container with Inkiva's writing surface scope
  let translated = selector.trim()
  translated = translated.replace(/^(?:html\s*(?:>\s*)?)?(?:body\s*(?:>\s*)?)?#write\b/i, EDITOR_SCOPE)
  translated = translated.replace(/#write\b/gi, EDITOR_SCOPE)
  return translated
}

const SCOPE_ROOT_SIBLING_ESCAPE_RE =
  /^(?::is\(\.mu-container,\s*\.markdown-body\)|\.mu-container|\.markdown-body)\s*[~+]/i
const EXTERNAL_URL_RE = /url\(\s*['"]?\s*(?:https?:)?\/\/[^)]+\)/i

function isHighRiskChromeSelector(selector: string): boolean {
  const trimmed = selector.trim()
  if (!trimmed) return true
  if (SCOPE_ROOT_SIBLING_ESCAPE_RE.test(trimmed)) return true
  return CHROME_SELECTOR_PATTERNS.some((pattern) => pattern.test(trimmed))
}

function scopeSingleSelector(rawSelector: string, isTypora: boolean): { kept: string | null; ignored: boolean } {
  const translated = isTypora ? translateTyporaSelector(rawSelector) : rawSelector.trim()
  if (!translated) return { kept: null, ignored: true }

  if (translated === ':root') {
    return { kept: ':root', ignored: false }
  }

  if (isHighRiskChromeSelector(translated)) {
    return { kept: null, ignored: true }
  }

  if (
    translated.startsWith('.mu-container') ||
    translated.startsWith('.markdown-body') ||
    translated.startsWith(EDITOR_SCOPE)
  ) {
    return { kept: translated, ignored: false }
  }

  return { kept: `${EDITOR_SCOPE} ${translated}`, ignored: false }
}

function filterExternalUrlsFromDeclarations(body: string): { css: string; ignoredCount: number } {
  const kept: string[] = []
  let ignoredCount = 0
  for (const part of body.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    if (EXTERNAL_URL_RE.test(trimmed)) {
      ignoredCount += 1
      continue
    }
    kept.push(`${trimmed};`)
  }
  return { css: kept.join(' '), ignoredCount }
}

function filterRootCustomProperties(body: string): { css: string; ignoredAny: boolean } {
  const keptDecls: string[] = []
  let ignoredAny = false
  for (const part of body.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('--')) {
      keptDecls.push(`${trimmed};`)
    } else {
      ignoredAny = true
    }
  }
  return { css: keptDecls.join(' '), ignoredAny }
}

function sanitizeBlockList(
  statements: string[],
  isTypora: boolean
): { cssParts: string[]; ignoredRuleCount: number; parseError?: string } {
  const cssParts: string[] = []
  let ignoredRuleCount = 0

  for (const stmt of statements) {
    const trimmed = stmt.trim()
    if (!trimmed) continue

    if (/^@import\b/i.test(trimmed)) {
      ignoredRuleCount += 1
      continue
    }

    if (/^@(?:charset|namespace)\b/i.test(trimmed)) {
      continue
    }

    const braceIdx = trimmed.indexOf('{')
    if (braceIdx === -1) {
      // Top-level stray statement without `{ ... }` and not a valid `@` rule
      return { cssParts: [], ignoredRuleCount, parseError: `Invalid CSS statement: "${trimmed.slice(0, 48)}"` }
    }

    const prelude = trimmed.slice(0, braceIdx).trim()
    const body = trimmed.slice(braceIdx + 1, -1).trim()

    if (/^@(?:font-face|keyframes|-webkit-keyframes)\b/i.test(prelude)) {
      const filtered = filterExternalUrlsFromDeclarations(body)
      ignoredRuleCount += filtered.ignoredCount
      if (filtered.css) {
        cssParts.push(`${prelude} {\n  ${filtered.css}\n}`)
      }
      continue
    }

    if (/^@(?:media|supports|layer)\b/i.test(prelude)) {
      const inner = sanitizeBlockList(splitTopLevelStatements(body), isTypora)
      if (inner.parseError) return inner
      ignoredRuleCount += inner.ignoredRuleCount
      if (inner.cssParts.length > 0) {
        cssParts.push(`${prelude} {\n${inner.cssParts.join('\n')}\n}`)
      }
      continue
    }

    if (prelude.startsWith('@')) {
      ignoredRuleCount += 1
      continue
    }

    const selectors = splitSelectorList(prelude)
    const keptSelectors: string[] = []
    let hasRoot = false

    for (const sel of selectors) {
      const scoped = scopeSingleSelector(sel, isTypora)
      if (scoped.ignored || !scoped.kept) {
        ignoredRuleCount += 1
      } else if (scoped.kept === ':root') {
        hasRoot = true
      } else {
        keptSelectors.push(scoped.kept)
      }
    }

    if (hasRoot) {
      const rootProps = filterRootCustomProperties(body)
      if (rootProps.ignoredAny && keptSelectors.length === 0) {
        ignoredRuleCount += 1
      }
      const rootFiltered = filterExternalUrlsFromDeclarations(rootProps.css)
      ignoredRuleCount += rootFiltered.ignoredCount
      if (rootFiltered.css) {
        cssParts.push(`${EDITOR_SCOPE} {\n  ${rootFiltered.css}\n}`)
      }
    }

    if (keptSelectors.length > 0 && body) {
      const filteredBody = filterExternalUrlsFromDeclarations(body)
      ignoredRuleCount += filteredBody.ignoredCount
      if (filteredBody.css) {
        cssParts.push(`${keptSelectors.join(', ')} {\n  ${filteredBody.css}\n}`)
      }
    }
  }

  return { cssParts, ignoredRuleCount }
}

export function sanitizeCssSnippet(
  rawCss: string,
  options: { typoraCompat?: boolean } = {}
): CssSnippetSanitizeResult {
  const syntax = stripCommentsAndCheckSyntax(rawCss)
  if (!syntax.ok) {
    return {
      ok: false,
      sanitizedCss: '',
      ignoredRuleCount: 0,
      parseError: syntax.error ?? 'Invalid CSS syntax.'
    }
  }

  const statements = splitTopLevelStatements(syntax.stripped)
  const sanitized = sanitizeBlockList(statements, options.typoraCompat === true)
  if (sanitized.parseError) {
    return {
      ok: false,
      sanitizedCss: '',
      ignoredRuleCount: sanitized.ignoredRuleCount,
      parseError: sanitized.parseError
    }
  }

  return {
    ok: true,
    sanitizedCss: sanitized.cssParts.join('\n\n'),
    ignoredRuleCount: sanitized.ignoredRuleCount
  }
}
