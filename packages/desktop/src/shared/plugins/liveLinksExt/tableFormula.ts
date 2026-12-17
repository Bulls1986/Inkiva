import type {
  FormulaCellValue,
  FormulaErrorCode,
  SpreadsheetEvaluationResult
} from '@shared/types/liveLinksExt'

const MAX_NESTING_DEPTH = 32
const MAX_RANGE_CELLS = 10_000
const ALLOWED_FUNCTIONS = new Set(['SUM', 'AVG', 'AVERAGE', 'COUNT', 'MIN', 'MAX', 'ROUND'])

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }
  | { type: 'colon' }

export class FormulaEvalError extends Error {
  readonly code: FormulaErrorCode
  constructor(code: FormulaErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export const colLettersToIndex = (letters: string): number => {
  let idx = 0
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64)
  }
  return idx - 1
}

export const indexToColLetters = (index: number): string => {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

const parseCellAddress = (token: string): { row: number; col: number } | null => {
  const m = token.match(/^([A-Za-z]{1,3})(\d{1,5})$/)
  if (!m?.[1] || !m[2]) return null
  const col = colLettersToIndex(m[1].toUpperCase())
  const row = Number.parseInt(m[2], 10) - 1
  if (col < 0 || row < 0) return null
  return { row, col }
}

const tokenizeFormula = (expr: string): Token[] => {
  const tokens: Token[] = []
  let i = 0
  while (i < expr.length) {
    const ch = expr[i]!
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(expr[i + 1] ?? ''))) {
      let end = i + 1
      let sawDot = ch === '.'
      while (end < expr.length) {
        const c = expr[end]!
        if (/\d/.test(c)) {
          end += 1
        } else if (c === '.' && !sawDot) {
          sawDot = true
          end += 1
        } else {
          break
        }
      }
      const value = Number.parseFloat(expr.slice(i, end))
      if (!Number.isFinite(value)) {
        throw new FormulaEvalError('SYNTAX_ERROR', 'Invalid numeric literal in formula.')
      }
      tokens.push({ type: 'number', value })
      i = end
      continue
    }
    if (/[A-Za-z]/.test(ch)) {
      let end = i + 1
      while (end < expr.length && /[A-Za-z0-9]/.test(expr[end]!)) {
        end += 1
      }
      tokens.push({ type: 'ident', value: expr.slice(i, end).toUpperCase() })
      i = end
      continue
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch })
      i += 1
      continue
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' })
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' })
      i += 1
      continue
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' })
      i += 1
      continue
    }
    if (ch === ':') {
      tokens.push({ type: 'colon' })
      i += 1
      continue
    }
    throw new FormulaEvalError('SYNTAX_ERROR', `Unsupported character "${ch}" in formula.`)
  }
  return tokens
}

interface EvalContext {
  grid: readonly (readonly string[])[]
  memo: Map<string, FormulaCellValue>
  visiting: Set<string>
  cycleCells: Set<string>
}

const cellKey = (row: number, col: number): string => `${row}:${col}`

const resolveCellNumeric = (
  row: number,
  col: number,
  ctx: EvalContext,
  depth: number
): number => {
  const rowArr = ctx.grid[row]
  if (!rowArr || col < 0 || col >= rowArr.length) return 0
  const val = evaluateCellAt(row, col, ctx, depth)
  if (!val.ok) {
    throw new FormulaEvalError(val.code, val.error)
  }
  if (val.kind === 'number') return val.value
  const parsed = Number(val.value.trim())
  return val.value.trim() && Number.isFinite(parsed) ? parsed : 0
}

const parseAndEvaluateTokens = (
  tokens: readonly Token[],
  ctx: EvalContext,
  depth: number
): number => {
  if (depth > MAX_NESTING_DEPTH) {
    throw new FormulaEvalError('DEPTH_LIMIT_EXCEEDED', 'Formula nesting depth limit exceeded.')
  }

  let pos = 0
  const peek = (): Token | undefined => tokens[pos]
  const consume = (): Token | undefined => tokens[pos++]

  const parseExpression = (curDepth: number): number => {
    if (curDepth > MAX_NESTING_DEPTH) {
      throw new FormulaEvalError('DEPTH_LIMIT_EXCEEDED', 'Formula nesting depth limit exceeded.')
    }
    let left = parseTerm(curDepth)
    while (true) {
      const next = peek()
      if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
        consume()
        const right = parseTerm(curDepth)
        left = next.value === '+' ? left + right : left - right
      } else {
        break
      }
    }
    return left
  }

  const parseTerm = (curDepth: number): number => {
    let left = parseUnary(curDepth)
    while (true) {
      const next = peek()
      if (next?.type === 'op' && (next.value === '*' || next.value === '/')) {
        consume()
        const right = parseUnary(curDepth)
        if (next.value === '/') {
          if (right === 0) {
            throw new FormulaEvalError('DIV_ZERO', 'Division by zero in formula.')
          }
          left /= right
        } else {
          left *= right
        }
      } else {
        break
      }
    }
    return left
  }

  const parseUnary = (curDepth: number): number => {
    const next = peek()
    if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
      consume()
      const val = parseUnary(curDepth + 1)
      return next.value === '-' ? -val : val
    }
    return parsePrimary(curDepth)
  }

  const collectFunctionValues = (curDepth: number): number[] => {
    const collected: number[] = []
    if (peek()?.type === 'rparen') {
      return collected
    }
    while (true) {
      const first = peek()
      const second = tokens[pos + 1]
      const third = tokens[pos + 2]
      if (
        first?.type === 'ident' &&
        second?.type === 'colon' &&
        third?.type === 'ident'
      ) {
        const start = parseCellAddress(first.value)
        const end = parseCellAddress(third.value)
        if (!start || !end) {
          throw new FormulaEvalError('INVALID_REF', `Invalid range "${first.value}:${third.value}".`)
        }
        consume()
        consume()
        consume()
        const rMin = Math.min(start.row, end.row)
        const rMax = Math.max(start.row, end.row)
        const cMin = Math.min(start.col, end.col)
        const cMax = Math.max(start.col, end.col)
        const totalCells = (rMax - rMin + 1) * (cMax - cMin + 1)
        if (totalCells > MAX_RANGE_CELLS) {
          throw new FormulaEvalError('INVALID_REF', 'Cell range exceeds safe size limit.')
        }
        for (let r = rMin; r <= rMax; r += 1) {
          for (let c = cMin; c <= cMax; c += 1) {
            const rawCell = ctx.grid[r]?.[c] ?? ''
            if (rawCell.trim() === '') continue
            const cellRes = evaluateCellAt(r, c, ctx, curDepth + 1)
            if (!cellRes.ok) {
              throw new FormulaEvalError(cellRes.code, cellRes.error)
            }
            if (cellRes.kind === 'number') {
              collected.push(cellRes.value)
            } else {
              const maybeNum = Number(cellRes.value.trim())
              if (cellRes.value.trim() && Number.isFinite(maybeNum)) {
                collected.push(maybeNum)
              }
            }
          }
        }
      } else {
        collected.push(parseExpression(curDepth + 1))
      }

      if (peek()?.type === 'comma') {
        consume()
        continue
      }
      break
    }
    return collected
  }

  const parsePrimary = (curDepth: number): number => {
    if (curDepth > MAX_NESTING_DEPTH) {
      throw new FormulaEvalError('DEPTH_LIMIT_EXCEEDED', 'Formula nesting depth limit exceeded.')
    }
    const tok = consume()
    if (!tok) {
      throw new FormulaEvalError('SYNTAX_ERROR', 'Unexpected end of formula.')
    }
    if (tok.type === 'number') {
      return tok.value
    }
    if (tok.type === 'lparen') {
      const inner = parseExpression(curDepth + 1)
      const close = consume()
      if (close?.type !== 'rparen') {
        throw new FormulaEvalError('SYNTAX_ERROR', 'Unbalanced parentheses in formula.')
      }
      return inner
    }
    if (tok.type === 'ident') {
      if (peek()?.type === 'lparen') {
        if (!ALLOWED_FUNCTIONS.has(tok.value)) {
          throw new FormulaEvalError('SYNTAX_ERROR', `Unsupported function "${tok.value}".`)
        }
        consume()
        const args = collectFunctionValues(curDepth + 1)
        if (consume()?.type !== 'rparen') {
          throw new FormulaEvalError('SYNTAX_ERROR', `Missing closing parenthesis in ${tok.value}().`)
        }
        if (tok.value === 'SUM') return args.reduce((acc, v) => acc + v, 0)
        if (tok.value === 'AVG' || tok.value === 'AVERAGE') {
          return args.length === 0 ? 0 : args.reduce((acc, v) => acc + v, 0) / args.length
        }
        if (tok.value === 'COUNT') return args.length
        if (tok.value === 'MIN') return args.length === 0 ? 0 : Math.min(...args)
        if (tok.value === 'MAX') return args.length === 0 ? 0 : Math.max(...args)
        if (tok.value === 'ROUND') {
          if (args.length < 1 || args.length > 2) {
            throw new FormulaEvalError('SYNTAX_ERROR', 'ROUND(value[, digits]) expects 1 or 2 arguments.')
          }
          const num = args[0] ?? 0
          const digits = Math.max(-10, Math.min(10, Math.trunc(args[1] ?? 0)))
          const factor = 10 ** digits
          return Math.round(num * factor) / factor
        }
      }

      const addr = parseCellAddress(tok.value)
      if (!addr) {
        throw new FormulaEvalError('SYNTAX_ERROR', `Invalid identifier "${tok.value}" in formula.`)
      }
      return resolveCellNumeric(addr.row, addr.col, ctx, curDepth + 1)
    }

    throw new FormulaEvalError('SYNTAX_ERROR', 'Unexpected token in formula.')
  }

  const value = parseExpression(depth)
  if (pos < tokens.length) {
    throw new FormulaEvalError('SYNTAX_ERROR', 'Unexpected trailing tokens in formula.')
  }
  return value
}

const evaluateCellAt = (
  row: number,
  col: number,
  ctx: EvalContext,
  depth: number
): FormulaCellValue => {
  const key = cellKey(row, col)
  const cached = ctx.memo.get(key)
  if (cached) return cached

  if (ctx.visiting.has(key)) {
    const label = `${indexToColLetters(col)}${row + 1}`
    ctx.cycleCells.add(label)
    return {
      ok: false,
      kind: 'error',
      code: 'CYCLE_ERROR',
      error: `Circular reference detected at ${label}.`
    }
  }

  const raw = ctx.grid[row]?.[col] ?? ''
  if (!raw.trim().startsWith('=')) {
    const trimmed = raw.trim()
    const maybeNum = trimmed ? Number(trimmed.replace(/,/g, '')) : Number.NaN
    const res: FormulaCellValue =
      trimmed && Number.isFinite(maybeNum)
        ? { ok: true, kind: 'number', value: maybeNum, formatted: String(maybeNum) }
        : { ok: true, kind: 'text', value: raw, formatted: raw }
    ctx.memo.set(key, res)
    return res
  }

  ctx.visiting.add(key)
  try {
    const expr = raw.trim().slice(1)
    if (!expr.trim()) {
      throw new FormulaEvalError('SYNTAX_ERROR', 'Formula expression is empty.')
    }
    const tokens = tokenizeFormula(expr)
    const numericResult = parseAndEvaluateTokens(tokens, ctx, depth)
    const rounded = Object.is(numericResult, -0) ? 0 : numericResult
    const res: FormulaCellValue = {
      ok: true,
      kind: 'number',
      value: rounded,
      formatted: String(rounded)
    }
    ctx.memo.set(key, res)
    return res
  } catch (error) {
    const code = error instanceof FormulaEvalError ? error.code : 'SYNTAX_ERROR'
    if (code === 'CYCLE_ERROR') {
      ctx.cycleCells.add(`${indexToColLetters(col)}${row + 1}`)
    }
    const errRes: FormulaCellValue = {
      ok: false,
      kind: 'error',
      code,
      error: error instanceof Error ? error.message : String(error)
    }
    ctx.memo.set(key, errRes)
    return errRes
  } finally {
    ctx.visiting.delete(key)
  }
}

/**
 * BL-116: Evaluates a single spreadsheet formula strictly without `eval`/`new Function`.
 */
export function evaluateCellFormula(
  formula: string,
  grid: readonly (readonly string[])[],
  coord: { row: number; col: number }
): FormulaCellValue {
  const ctx: EvalContext = {
    grid: grid.map((r, ri) =>
      ri === coord.row ? r.map((c, ci) => (ci === coord.col ? formula : c)) : r
    ),
    memo: new Map(),
    visiting: new Set(),
    cycleCells: new Set()
  }
  return evaluateCellAt(coord.row, coord.col, ctx, 0)
}

/**
 * BL-116: Read-only view-level evaluation of an entire 2D table grid without touching source Markdown.
 */
export function evaluateSpreadsheetGrid(
  grid: readonly (readonly string[])[]
): SpreadsheetEvaluationResult {
  const ctx: EvalContext = {
    grid,
    memo: new Map(),
    visiting: new Set(),
    cycleCells: new Set()
  }

  let errorCount = 0
  const rows: FormulaCellValue[][] = grid.map((row, r) =>
    row.map((_cell, c) => {
      const evaluated = evaluateCellAt(r, c, ctx, 0)
      if (!evaluated.ok) errorCount += 1
      return evaluated
    })
  )

  return {
    rows,
    hasErrors: errorCount > 0,
    errorCount,
    cycleCells: Array.from(ctx.cycleCells)
  }
}
