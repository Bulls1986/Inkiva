import {
  LIVE_LINKS_DEFAULT_MAX_CSV_ROWS,
  type ColumnAggregationResult,
  type CsvParseOptions,
  type CsvTableData,
  type SvgChartSpec
} from '@shared/types/liveLinks'

const parseCsvLine = (line: string, delimiter: string): string[] => {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  let i = 0

  while (i < line.length) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      current += ch
      i += 1
      continue
    }

    if (ch === '"' && current.length === 0) {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === delimiter) {
      cells.push(current)
      current = ''
      i += 1
      continue
    }
    current += ch
    i += 1
  }

  cells.push(current)
  return cells
}

/**
 * BL-085: Safe RFC-4180 style CSV parser with configurable max-row cap to avoid UI freezes.
 */
export const parseCsvSafe = (raw: string, options: CsvParseOptions = {}): CsvTableData => {
  const delimiter = options.delimiter ?? ','
  const maxRows = Math.max(1, Math.trunc(options.maxRows ?? LIVE_LINKS_DEFAULT_MAX_CSV_ROWS))
  const normalized = raw.replace(/\r\n?/g, '\n')
  const rawLines = normalized.split('\n').filter((line) => line.length > 0)

  if (rawLines.length === 0) {
    return { headers: [], rows: [], truncated: false, totalParsedRows: 0 }
  }

  const headers = parseCsvLine(rawLines[0]!, delimiter)
  const dataLines = rawLines.slice(1)
  const truncated = dataLines.length > maxRows
  const rows = dataLines.slice(0, maxRows).map((line) => parseCsvLine(line, delimiter))

  return {
    headers,
    rows,
    truncated,
    totalParsedRows: dataLines.length
  }
}

const toNumericValue = (raw: string): number | null => {
  const cleaned = raw.trim().replace(/,/g, '')
  if (!cleaned) return null
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : null
}

/**
 * BL-085: Computes view-level SUM / AVG / COUNT aggregations across Markdown table or CSV columns
 * without modifying source Markdown bytes.
 */
export const aggregateTableColumns = (
  headers: readonly string[],
  rows: readonly (readonly string[])[]
): ColumnAggregationResult[] =>
  headers.map((header, colIndex) => {
    let numericCount = 0
    let sum = 0

    for (const row of rows) {
      const cell = row[colIndex]
      if (cell === undefined) continue
      const parsed = toNumericValue(cell)
      if (parsed !== null) {
        numericCount += 1
        sum += parsed
      }
    }

    return {
      colIndex,
      header,
      numericCount,
      sum,
      avg: numericCount > 0 ? sum / numericCount : 0,
      count: numericCount
    }
  })

export const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const DEFAULT_CHART_PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4']

/**
 * BL-085: Pure zero-dependency lightweight SVG generator supporting bar, line, and pie charts
 * with strict XML escaping on every label and title.
 */
export const generateLightweightSvgChart = (spec: SvgChartSpec): string => {
  const width = Math.max(160, spec.width ?? 480)
  const height = Math.max(140, spec.height ?? 260)
  const title = spec.title ? escapeXml(spec.title) : ''
  const labels = spec.labels.map((l) => escapeXml(String(l)))
  const values = spec.values.map((v) => (Number.isFinite(v) ? v : 0))
  const padTop = title ? 36 : 18
  const padBottom = 34
  const padX = 36
  const plotW = width - padX * 2
  const plotH = Math.max(40, height - padTop - padBottom)
  const maxVal = Math.max(1, ...values.map((v) => Math.max(0, v)))

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title || 'Chart'}">`
  ]

  if (title) {
    parts.push(
      `<text x="${padX}" y="22" font-size="13" font-weight="600" fill="currentColor">${title}</text>`
    )
  }

  if (values.length === 0) {
    parts.push(
      `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-size="12" fill="currentColor">No numeric data</text>`,
      '</svg>'
    )
    return parts.join('')
  }

  if (spec.kind === 'bar') {
    const slotW = plotW / values.length
    const barW = Math.max(8, slotW * 0.6)
    values.forEach((val, idx) => {
      const clamped = Math.max(0, val)
      const barH = (clamped / maxVal) * plotH
      const x = padX + idx * slotW + (slotW - barW) / 2
      const y = padTop + (plotH - barH)
      const color = DEFAULT_CHART_PALETTE[idx % DEFAULT_CHART_PALETTE.length]
      const label = labels[idx] ?? ''
      parts.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${color}" />`,
        `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="11" fill="currentColor">${label}</text>`
      )
    })
  } else if (spec.kind === 'line') {
    const stepX = values.length > 1 ? plotW / (values.length - 1) : 0
    const coords = values.map((val, idx) => {
      const x = values.length > 1 ? padX + idx * stepX : padX + plotW / 2
      const y = padTop + (plotH - (Math.max(0, val) / maxVal) * plotH)
      return { x, y, label: labels[idx] ?? '' }
    })
    const pointsAttr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
    parts.push(
      `<polyline fill="none" stroke="${DEFAULT_CHART_PALETTE[0]}" stroke-width="2" points="${pointsAttr}" />`
    )
    coords.forEach((c) => {
      parts.push(
        `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="${DEFAULT_CHART_PALETTE[0]}" />`,
        `<text x="${c.x.toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="11" fill="currentColor">${c.label}</text>`
      )
    })
  } else {
    const total = values.reduce((acc, v) => acc + Math.max(0, v), 0)
    const cx = Math.round(width * 0.36)
    const cy = Math.round(padTop + plotH / 2)
    const radius = Math.max(24, Math.min(plotW * 0.32, plotH * 0.45))
    let angle = -Math.PI / 2

    values.forEach((val, idx) => {
      const positive = Math.max(0, val)
      const sliceAngle = total > 0 ? (positive / total) * Math.PI * 2 : 0
      const color = DEFAULT_CHART_PALETTE[idx % DEFAULT_CHART_PALETTE.length]
      if (sliceAngle >= Math.PI * 1.9999) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="${radius.toFixed(1)}" fill="${color}" />`)
      } else if (sliceAngle > 0) {
        const x1 = cx + radius * Math.cos(angle)
        const y1 = cy + radius * Math.sin(angle)
        const nextAngle = angle + sliceAngle
        const x2 = cx + radius * Math.cos(nextAngle)
        const y2 = cy + radius * Math.sin(nextAngle)
        const largeArc = sliceAngle > Math.PI ? 1 : 0
        parts.push(
          `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius.toFixed(1)} ${radius.toFixed(1)} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}" />`
        )
        angle = nextAngle
      }
      const legendY = padTop + 14 + idx * 18
      if (legendY < height - 8) {
        parts.push(
          `<rect x="${Math.round(width * 0.66)}" y="${legendY - 9}" width="10" height="10" rx="2" fill="${color}" />`,
          `<text x="${Math.round(width * 0.66) + 16}" y="${legendY}" font-size="11" fill="currentColor">${labels[idx] ?? ''}</text>`
        )
      }
    })
  }

  parts.push('</svg>')
  return parts.join('')
}
