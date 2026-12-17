import type { MetricPointerReference, MetricQueryResult } from '@shared/types/liveLinks'
import { parseCsvSafe } from './tableStatsAndSvg'

const METRIC_LINK_RE = /(?<!!)\[([^\]]+)\]\(([^()\s]+\.(?:json|csv))#([^()\s]+)\)/gi
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * BL-104: Parses inline metric bindings such as `./bench.json#metrics.p95_ms`
 * and `./metrics.csv#row=2,col=3`, ignoring code fences and `![[...]]`.
 */
export const parseMetricPointerLinks = (markdown: string): MetricPointerReference[] => {
  if (!markdown) return []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const refs: MetricPointerReference[] = []
  let activeFence: { char: '`' | '~'; len: number } | null = null

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!activeFence) {
      const m = trimmed.match(/^\s*(`{3,}|~{3,})/)
      if (m?.[1]) {
        activeFence = { char: m[1][0] as '`' | '~', len: m[1].length }
        continue
      }
    } else {
      const closeRe = activeFence.char === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/
      const closeMatch = trimmed.match(closeRe)
      if (closeMatch?.[1] && closeMatch[1].length >= activeFence.len) {
        activeFence = null
      }
      continue
    }

    const sanitizedLine = line.replace(/!\[\[[^\]]*\]\]/g, '')
    METRIC_LINK_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = METRIC_LINK_RE.exec(sanitizedLine)) !== null) {
      const rel = match[2]?.trim() ?? ''
      const pointer = match[3]?.trim() ?? ''
      if (!rel || !pointer || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rel)) continue
      const kind = rel.toLowerCase().endsWith('.csv') ? 'csv' : 'json'
      refs.push({
        kind,
        relativePath: rel,
        pointer,
        raw: match[0]
      })
    }
  }

  return refs
}

/**
 * BL-104: Safe dot-path JSON metric lookup with strict prototype-pollution blocking
 * and own-property verification.
 */
export const queryJsonMetricSafe = (jsonRaw: string, pointer: string): MetricQueryResult => {
  if (!pointer || !pointer.trim()) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_POINTER',
      reason: 'JSON metric pointer is empty.'
    }
  }

  const segments = pointer
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean)

  if (segments.length === 0) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_POINTER',
      reason: 'JSON metric pointer has no valid path segments.'
    }
  }

  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      return {
        ok: false,
        degraded: true,
        code: 'FORBIDDEN_KEY',
        reason: `Forbidden object property "${seg}" blocked by prototype safety guard.`
      }
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonRaw)
  } catch {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_JSON',
      reason: 'Target metric file is not valid JSON.'
    }
  }

  let current: unknown = parsed
  for (const seg of segments) {
    if (current === null || typeof current !== 'object') {
      return {
        ok: false,
        degraded: true,
        code: 'NOT_FOUND',
        reason: `Key "${seg}" not found on non-object value.`
      }
    }
    if (Array.isArray(current)) {
      const idx = Number.parseInt(seg, 10)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length || String(idx) !== seg) {
        return {
          ok: false,
          degraded: true,
          code: 'NOT_FOUND',
          reason: `Array index "${seg}" out of bounds.`
        }
      }
      current = current[idx]
      continue
    }
    if (!Object.hasOwn(current, seg)) {
      return {
        ok: false,
        degraded: true,
        code: 'NOT_FOUND',
        reason: `JSON property "${seg}" not found.`
      }
    }
    current = (current as Record<string, unknown>)[seg]
  }

  if (
    typeof current !== 'string' &&
    typeof current !== 'number' &&
    typeof current !== 'boolean' &&
    current !== null
  ) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_POINTER',
      reason: `Pointer "${pointer}" did not resolve to a scalar metric value.`
    }
  }

  return {
    ok: true,
    degraded: false,
    kind: 'json',
    rawValue: current,
    formattedValue: String(current)
  }
}

/**
 * BL-104: Safe CSV cell metric lookup (`row=<1-based data row>,col=<1-based col | header>`).
 */
export const queryCsvMetric = (csvRaw: string, pointer: string): MetricQueryResult => {
  const match = pointer.trim().match(/^row=(\d+)\s*,\s*col=([^,\s]+)$/i)
  if (!match?.[1] || !match[2]) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_POINTER',
      reason: `Invalid CSV metric pointer "${pointer}". Expected row=N,col=M.`
    }
  }

  const rowIdx = Number.parseInt(match[1], 10) - 1
  if (rowIdx < 0) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_POINTER',
      reason: 'CSV row index must be >= 1.'
    }
  }

  const table = parseCsvSafe(csvRaw)
  if (table.headers.length === 0) {
    return {
      ok: false,
      degraded: true,
      code: 'INVALID_CSV',
      reason: 'CSV metric file is empty.'
    }
  }

  const colSpec = match[2].trim()
  const colIdx = /^\d+$/.test(colSpec)
    ? Number.parseInt(colSpec, 10) - 1
    : table.headers.findIndex((h) => h.trim() === colSpec)

  const targetRow = table.rows[rowIdx]
  if (!targetRow || colIdx < 0 || colIdx >= targetRow.length) {
    return {
      ok: false,
      degraded: true,
      code: 'NOT_FOUND',
      reason: `CSV cell (${match[1]}, ${colSpec}) not found.`
    }
  }

  const rawValue = targetRow[colIdx] ?? ''
  return {
    ok: true,
    degraded: false,
    kind: 'csv',
    rawValue,
    formattedValue: rawValue
  }
}

/**
 * BL-104: Solidifies inline metric bindings to plain static values on export (HTML/PDF/DOCX/etc.),
 * skipping fenced code blocks safely.
 */
export const solidifyMetricBindingsForExport = (
  markdown: string,
  resolveMetric: (ref: MetricPointerReference) => string | null | undefined
): string => {
  if (!markdown) return markdown
  const lineEnding = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let activeFence: { char: '`' | '~'; len: number } | null = null

  const out = lines.map((line) => {
    const trimmed = line.trimStart()
    if (!activeFence) {
      const m = trimmed.match(/^\s*(`{3,}|~{3,})/)
      if (m?.[1]) {
        activeFence = { char: m[1][0] as '`' | '~', len: m[1].length }
        return line
      }
    } else {
      const closeRe = activeFence.char === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/
      const closeMatch = trimmed.match(closeRe)
      if (closeMatch?.[1] && closeMatch[1].length >= activeFence.len) {
        activeFence = null
      }
      return line
    }

    return line.replace(
      /(?<!!)\[([^\]]+)\]\(([^()\s]+\.(?:json|csv))#([^()\s]+)\)/gi,
      (raw, label, relativePath, pointer) => {
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(relativePath)) return raw
        const kind: 'json' | 'csv' = String(relativePath).toLowerCase().endsWith('.csv')
          ? 'csv'
          : 'json'
        const resolved = resolveMetric({
          kind,
          relativePath,
          pointer,
          raw
        })
        return typeof resolved === 'string' && resolved.length > 0 ? resolved : String(label)
      }
    )
  })

  return lineEnding === '\r\n' ? out.join('\r\n') : out.join('\n')
}
