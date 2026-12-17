export type LatexSymbolCategory =
  | 'greek'
  | 'operators'
  | 'relations'
  | 'calculus'
  | 'matrices'

export type LatexCommandCategory = LatexSymbolCategory | 'formatting'

export interface LatexCommandEntry {
  command: string
  insertText: string
  preview: string
  category: LatexCommandCategory
  detail: string
  cursorOffset?: number
  quickSymbol?: boolean
  isMacro?: boolean
}

export const LATEX_SYMBOL_CATEGORIES: readonly LatexSymbolCategory[] = [
  'greek',
  'operators',
  'relations',
  'calculus',
  'matrices'
] as const

type CompactRow = [
  command: string,
  preview: string,
  category: LatexCommandCategory,
  detail: string,
  insertText?: string,
  quickSymbol?: boolean,
  cursorOffset?: number
]

const ROWS: readonly CompactRow[] = [
  // Greek letters (lowercase + uppercase)
  ['\\alpha', 'α', 'greek', 'alpha', undefined, true],
  ['\\beta', 'β', 'greek', 'beta', undefined, true],
  ['\\gamma', 'γ', 'greek', 'gamma', undefined, true],
  ['\\delta', 'δ', 'greek', 'delta', undefined, true],
  ['\\epsilon', 'ϵ', 'greek', 'epsilon', undefined, true],
  ['\\varepsilon', 'ε', 'greek', 'varepsilon', undefined, true],
  ['\\zeta', 'ζ', 'greek', 'zeta', undefined, true],
  ['\\eta', 'η', 'greek', 'eta', undefined, true],
  ['\\theta', 'θ', 'greek', 'theta', undefined, true],
  ['\\vartheta', 'ϑ', 'greek', 'vartheta'],
  ['\\iota', 'ι', 'greek', 'iota', undefined, true],
  ['\\kappa', 'κ', 'greek', 'kappa', undefined, true],
  ['\\lambda', 'λ', 'greek', 'lambda', undefined, true],
  ['\\mu', 'μ', 'greek', 'mu', undefined, true],
  ['\\nu', 'ν', 'greek', 'nu', undefined, true],
  ['\\xi', 'ξ', 'greek', 'xi', undefined, true],
  ['\\pi', 'π', 'greek', 'pi', undefined, true],
  ['\\rho', 'ρ', 'greek', 'rho', undefined, true],
  ['\\sigma', 'σ', 'greek', 'sigma', undefined, true],
  ['\\tau', 'τ', 'greek', 'tau', undefined, true],
  ['\\upsilon', 'υ', 'greek', 'upsilon'],
  ['\\phi', 'ϕ', 'greek', 'phi', undefined, true],
  ['\\varphi', 'φ', 'greek', 'varphi', undefined, true],
  ['\\chi', 'χ', 'greek', 'chi', undefined, true],
  ['\\psi', 'ψ', 'greek', 'psi', undefined, true],
  ['\\omega', 'ω', 'greek', 'omega', undefined, true],
  ['\\Gamma', 'Γ', 'greek', 'Gamma', undefined, true],
  ['\\Delta', 'Δ', 'greek', 'Delta', undefined, true],
  ['\\Theta', 'Θ', 'greek', 'Theta'],
  ['\\Lambda', 'Λ', 'greek', 'Lambda'],
  ['\\Xi', 'Ξ', 'greek', 'Xi'],
  ['\\Pi', 'Π', 'greek', 'Pi'],
  ['\\Sigma', 'Σ', 'greek', 'Sigma', undefined, true],
  ['\\Phi', 'Φ', 'greek', 'Phi'],
  ['\\Psi', 'Ψ', 'greek', 'Psi'],
  ['\\Omega', 'Ω', 'greek', 'Omega', undefined, true],

  // Operators & structures
  ['\\frac', 'a/b', 'operators', 'fraction', '\\frac{}{}', true],
  ['\\dfrac', 'a/b', 'operators', 'display frac', '\\dfrac{}{}'],
  ['\\tfrac', 'a/b', 'operators', 'text frac', '\\tfrac{}{}'],
  ['\\sqrt', '√', 'operators', 'square root', '\\sqrt{}', true],
  ['\\pm', '±', 'operators', 'plus-minus', undefined, true],
  ['\\mp', '∓', 'operators', 'minus-plus', undefined, true],
  ['\\times', '×', 'operators', 'times', undefined, true],
  ['\\div', '÷', 'operators', 'division', undefined, true],
  ['\\cdot', '·', 'operators', 'center dot', undefined, true],
  ['\\ast', '∗', 'operators', 'asterisk', undefined, true],
  ['\\star', '⋆', 'operators', 'star'],
  ['\\circ', '∘', 'operators', 'composition', undefined, true],
  ['\\bullet', '•', 'operators', 'bullet'],
  ['\\oplus', '⊕', 'operators', 'direct sum', undefined, true],
  ['\\otimes', '⊗', 'operators', 'tensor prod', undefined, true],
  ['\\cap', '∩', 'operators', 'intersection', undefined, true],
  ['\\cup', '∪', 'operators', 'union', undefined, true],
  ['\\setminus', '∖', 'operators', 'set diff', undefined, true],
  ['\\binom', 'ⁿCₖ', 'operators', 'binomial', '\\binom{}{}', true],
  ['\\vec', 'x⃗', 'operators', 'vector', '\\vec{}', true],
  ['\\hat', 'x̂', 'operators', 'hat', '\\hat{}', true],
  ['\\bar', 'x̄', 'operators', 'bar', '\\bar{}', true],
  ['\\tilde', 'x̃', 'operators', 'tilde', '\\tilde{}'],
  ['\\dot', 'ẋ', 'operators', 'dot', '\\dot{}'],
  ['\\ddot', 'ẍ', 'operators', 'double dot', '\\ddot{}'],
  ['\\overline', 'x̄', 'operators', 'overline', '\\overline{}'],
  ['\\underline', 'x̲', 'operators', 'underline', '\\underline{}'],
  ['\\overset', 'ᵃx', 'operators', 'overset', '\\overset{}{}'],
  ['\\underset', 'xₐ', 'operators', 'underset', '\\underset{}{}'],
  ['\\mod', 'mod', 'operators', 'modulo'],
  ['\\bmod', 'mod', 'operators', 'binary mod'],
  ['\\pmod', '(mod)', 'operators', 'paren mod', '\\pmod{}'],

  // Relations & arrows
  ['\\le', '≤', 'relations', 'less or eq', undefined, true],
  ['\\leq', '≤', 'relations', 'less or eq'],
  ['\\ge', '≥', 'relations', 'greater or eq', undefined, true],
  ['\\geq', '≥', 'relations', 'greater or eq'],
  ['\\neq', '≠', 'relations', 'not equal', undefined, true],
  ['\\approx', '≈', 'relations', 'approx', undefined, true],
  ['\\equiv', '≡', 'relations', 'equivalent', undefined, true],
  ['\\sim', '∼', 'relations', 'similar', undefined, true],
  ['\\simeq', '≃', 'relations', 'similar eq', undefined, true],
  ['\\cong', '≅', 'relations', 'congruent', undefined, true],
  ['\\propto', '∝', 'relations', 'proportional', undefined, true],
  ['\\ll', '≪', 'relations', 'much less'],
  ['\\gg', '≫', 'relations', 'much greater'],
  ['\\in', '∈', 'relations', 'element of', undefined, true],
  ['\\notin', '∉', 'relations', 'not in', undefined, true],
  ['\\ni', '∋', 'relations', 'contains'],
  ['\\subset', '⊂', 'relations', 'subset', undefined, true],
  ['\\subseteq', '⊆', 'relations', 'subset or eq', undefined, true],
  ['\\supset', '⊃', 'relations', 'superset', undefined, true],
  ['\\supseteq', '⊇', 'relations', 'superset eq'],
  ['\\to', '→', 'relations', 'to arrow', undefined, true],
  ['\\rightarrow', '→', 'relations', 'right arrow'],
  ['\\leftarrow', '←', 'relations', 'left arrow'],
  ['\\leftrightarrow', '↔', 'relations', 'both arrow', undefined, true],
  ['\\Rightarrow', '⇒', 'relations', 'implies', undefined, true],
  ['\\Leftarrow', '⇐', 'relations', 'implied by'],
  ['\\iff', '⇔', 'relations', 'if and only if', undefined, true],
  ['\\implies', '⟹', 'relations', 'implies'],
  ['\\mapsto', '↦', 'relations', 'maps to'],
  ['\\perp', '⊥', 'relations', 'perpendicular'],
  ['\\parallel', '∥', 'relations', 'parallel'],
  ['\\mid', '∣', 'relations', 'divides'],

  // Calculus, logic & sets
  ['\\sum', '∑', 'calculus', 'summation', '\\sum_{}^{}', true],
  ['\\prod', '∏', 'calculus', 'product', '\\prod_{}^{}', true],
  ['\\int', '∫', 'calculus', 'integral', '\\int_{}^{}', true],
  ['\\iint', '∬', 'calculus', 'double int', undefined, true],
  ['\\iiint', '∭', 'calculus', 'triple int'],
  ['\\oint', '∮', 'calculus', 'contour int', undefined, true],
  ['\\lim', 'lim', 'calculus', 'limit', '\\lim_{}', true],
  ['\\partial', '∂', 'calculus', 'partial', undefined, true],
  ['\\nabla', '∇', 'calculus', 'nabla / grad', undefined, true],
  ['\\infty', '∞', 'calculus', 'infinity', undefined, true],
  ['\\mathrm', 'd', 'calculus', 'differential', '\\mathrm{d}', true],
  ['\\prime', '′', 'calculus', 'prime', undefined, true],
  ['\\forall', '∀', 'calculus', 'for all', undefined, true],
  ['\\exists', '∃', 'calculus', 'exists', undefined, true],
  ['\\neg', '¬', 'calculus', 'logical not'],
  ['\\land', '∧', 'calculus', 'logical and'],
  ['\\lor', '∨', 'calculus', 'logical or'],
  ['\\emptyset', '∅', 'calculus', 'empty set'],
  ['\\varnothing', '∅', 'calculus', 'empty set'],
  ['\\mathbb', 'ℝ', 'calculus', 'blackboard', '\\mathbb{}'],
  ['\\ell', 'ℓ', 'calculus', 'script l', undefined, true],
  ['\\aleph', 'ℵ', 'calculus', 'aleph'],
  ['\\sup', 'sup', 'calculus', 'supremum'],
  ['\\inf', 'inf', 'calculus', 'infimum'],
  ['\\max', 'max', 'calculus', 'maximum'],
  ['\\min', 'min', 'calculus', 'minimum'],
  ['\\arg', 'arg', 'calculus', 'argument'],
  ['\\log', 'log', 'calculus', 'logarithm'],
  ['\\ln', 'ln', 'calculus', 'natural log'],
  ['\\exp', 'exp', 'calculus', 'exponential'],
  ['\\sin', 'sin', 'calculus', 'sine'],
  ['\\cos', 'cos', 'calculus', 'cosine'],
  ['\\tan', 'tan', 'calculus', 'tangent'],
  ['\\arcsin', 'asin', 'calculus', 'arcsine'],
  ['\\arccos', 'acos', 'calculus', 'arccosine'],
  ['\\arctan', 'atan', 'calculus', 'arctangent'],
  ['\\det', 'det', 'calculus', 'determinant'],
  ['\\dim', 'dim', 'calculus', 'dimension'],

  // Matrices, environments & delimiters
  ['\\begin{pmatrix}', '(□)', 'matrices', 'paren matrix', '\\begin{pmatrix}  \\end{pmatrix}', true, 16],
  ['\\begin{bmatrix}', '[□]', 'matrices', 'bracket matrix', '\\begin{bmatrix}  \\end{bmatrix}', true, 16],
  ['\\begin{vmatrix}', '|□|', 'matrices', 'det matrix', '\\begin{vmatrix}  \\end{vmatrix}', true, 16],
  ['\\begin{cases}', '{□', 'matrices', 'piecewise', '\\begin{cases}  \\end{cases}', true, 14],
  ['\\begin{aligned}', 'align', 'matrices', 'aligned eqs', '\\begin{aligned}  \\end{aligned}', true, 16],
  ['\\begin{matrix}', '□', 'matrices', 'plain matrix', '\\begin{matrix}  \\end{matrix}', true, 15],
  ['\\left(', '( )', 'matrices', 'auto parens', '\\left(  \\right)', true, 7],
  ['\\left[', '[ ]', 'matrices', 'auto brackets', '\\left[  \\right]', true, 7],
  ['\\left\\{', '{ }', 'matrices', 'auto braces', '\\left\\{  \\right\\}', true, 8],
  ['\\left|', '| |', 'matrices', 'auto abs', '\\left|  \\right|', true, 7],
  ['\\cdots', '⋯', 'matrices', 'center dots', undefined, true],
  ['\\ddots', '⋱', 'matrices', 'diag dots', undefined, true],
  ['\\ldots', '…', 'matrices', 'low dots'],
  ['\\vdots', '⋮', 'matrices', 'vert dots'],
  ['\\right)', ')', 'matrices', 'right paren'],
  ['\\right]', ']', 'matrices', 'right bracket'],
  ['\\right\\}', '}', 'matrices', 'right brace'],

  // Formatting & text helpers
  ['\\text', 'T', 'formatting', 'plain text', '\\text{}'],
  ['\\mathbf', 'B', 'formatting', 'bold math', '\\mathbf{}'],
  ['\\mathcal', '𝒞', 'formatting', 'calligraphic', '\\mathcal{}'],
  ['\\mathfrak', '𝔤', 'formatting', 'fraktur', '\\mathfrak{}'],
  ['\\boldsymbol', '𝑩', 'formatting', 'bold symbol', '\\boldsymbol{}'],
  ['\\boxed', '□', 'formatting', 'boxed', '\\boxed{}'],
  ['\\color', '🎨', 'formatting', 'color', '\\color{}{}'],
  ['\\quad', '␣', 'formatting', 'quad space'],
  ['\\qquad', '␣␣', 'formatting', 'double quad'],
  ['\\hspace', '↔', 'formatting', 'horiz space', '\\hspace{}']
]

export const BUILTIN_LATEX_COMMANDS: readonly LatexCommandEntry[] = ROWS.map(
  ([command, preview, category, detail, insertText, quickSymbol, cursorOffset]) => ({
    command,
    insertText: insertText ?? command,
    preview,
    category,
    detail,
    ...(quickSymbol ? { quickSymbol: true } : {}),
    ...(cursorOffset !== undefined ? { cursorOffset } : {})
  })
)

const QUICK_SYMBOLS_BY_CATEGORY: Record<LatexSymbolCategory, LatexCommandEntry[]> = {
  greek: [],
  operators: [],
  relations: [],
  calculus: [],
  matrices: []
}

for (const entry of BUILTIN_LATEX_COMMANDS) {
  if (entry.quickSymbol && entry.category !== 'formatting') {
    QUICK_SYMBOLS_BY_CATEGORY[entry.category].push(entry)
  }
}

export const getQuickSymbolsByCategory = (
  category: LatexSymbolCategory
): readonly LatexCommandEntry[] => QUICK_SYMBOLS_BY_CATEGORY[category] ?? []

const FORBIDDEN_MACRO_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const inferMacroPreview = (expansion: string): string => {
  if (expansion.includes('\\mathbb{R}')) return 'ℝ'
  if (expansion.includes('\\mathbb{N}')) return 'ℕ'
  if (expansion.includes('\\mathbb{Z}')) return 'ℤ'
  if (expansion.includes('\\mathbb{Q}')) return 'ℚ'
  if (expansion.includes('\\mathbb{C}')) return 'ℂ'
  return 'ƒ'
}

export const mergeLatexCommandsWithMacros = (
  base: readonly LatexCommandEntry[],
  katexMacros?: Record<string, string> | null
): LatexCommandEntry[] => {
  if (!katexMacros || typeof katexMacros !== 'object' || Array.isArray(katexMacros)) {
    return [...base]
  }

  const macroMap = new Map<string, LatexCommandEntry>()
  for (const [rawKey, rawValue] of Object.entries(katexMacros)) {
    if (FORBIDDEN_MACRO_KEYS.has(rawKey)) continue
    if (typeof rawKey !== 'string' || typeof rawValue !== 'string') continue
    if (!rawKey.startsWith('\\') || rawKey.length < 2) continue
    const hasArg = /#1\b/.test(rawValue)
    macroMap.set(rawKey, {
      command: rawKey,
      insertText: hasArg ? `${rawKey}{}` : rawKey,
      preview: inferMacroPreview(rawValue),
      category: 'formatting',
      detail: rawValue,
      isMacro: true
    })
  }

  if (macroMap.size === 0) return [...base]

  const merged: LatexCommandEntry[] = []
  for (const item of base) {
    const override = macroMap.get(item.command)
    if (override) {
      merged.push({
        ...item,
        ...override,
        preview: item.preview || override.preview
      })
      macroMap.delete(item.command)
    } else {
      merged.push(item)
    }
  }

  return [...macroMap.values(), ...merged]
}

const isSubsequence = (needle: string, haystack: string): boolean => {
  let ni = 0
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) ni += 1
  }
  return ni === needle.length
}

const scoreCommand = (entry: LatexCommandEntry, query: string, lowerQuery: string): number => {
  const cmdName = entry.command.startsWith('\\') ? entry.command.slice(1) : entry.command
  const lowerCmd = cmdName.toLowerCase()

  if (cmdName === query) return 0
  if (lowerCmd === lowerQuery) return 1
  if (cmdName.startsWith(query)) return 2
  if (lowerCmd.startsWith(lowerQuery)) return 3
  if (lowerCmd.includes(lowerQuery) || entry.detail.toLowerCase().includes(lowerQuery)) return 4
  if (isSubsequence(lowerQuery, lowerCmd)) return 5
  return -1
}

export const searchLatexCommands = (
  commands: readonly LatexCommandEntry[],
  query: string,
  limit = 30
): LatexCommandEntry[] => {
  const trimmed = query.trim()
  if (!trimmed) {
    const macros = commands.filter((c) => c.isMacro)
    const rest = commands.filter((c) => !c.isMacro)
    return [...macros, ...rest].slice(0, limit)
  }

  const lowerQuery = trimmed.toLowerCase()
  const ranked: Array<{ entry: LatexCommandEntry; score: number }> = []

  for (const entry of commands) {
    const score = scoreCommand(entry, trimmed, lowerQuery)
    if (score >= 0) {
      ranked.push({ entry, score })
    }
  }

  ranked.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    if (Boolean(a.entry.isMacro) !== Boolean(b.entry.isMacro)) {
      return a.entry.isMacro ? -1 : 1
    }
    if (Boolean(a.entry.quickSymbol) !== Boolean(b.entry.quickSymbol)) {
      return a.entry.quickSymbol ? -1 : 1
    }
    if (a.entry.command.length !== b.entry.command.length) {
      return a.entry.command.length - b.entry.command.length
    }
    return a.entry.command.localeCompare(b.entry.command)
  })

  return ranked.slice(0, limit).map((item) => item.entry)
}

export const applyLatexCommandInsertion = (
  blockText: string,
  replaceStartOffset: number,
  currentOffset: number,
  entry: Pick<LatexCommandEntry, 'insertText' | 'cursorOffset'>
): { text: string; cursorOffset: number } => {
  const safeStart = Math.max(0, Math.min(replaceStartOffset, blockText.length))
  const safeEnd = Math.max(safeStart, Math.min(currentOffset, blockText.length))
  const before = blockText.slice(0, safeStart)
  const after = blockText.slice(safeEnd)
  const inserted = entry.insertText

  let innerOffset = inserted.length
  if (typeof entry.cursorOffset === 'number') {
    innerOffset = Math.max(0, Math.min(entry.cursorOffset, inserted.length))
  } else {
    const braceIdx = inserted.indexOf('{}')
    if (braceIdx >= 0) {
      innerOffset = braceIdx + 1
    }
  }

  return {
    text: `${before}${inserted}${after}`,
    cursorOffset: before.length + innerOffset
  }
}
