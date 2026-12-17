import { detectFrontmatterEnd } from '@inkiva/doc-core'
import type {
  GanttConflict,
  GanttRenderOptions,
  GanttTaskBar,
  GanttTaskInput,
  GanttTimelineModel
} from '../types/workspaceExt'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MS_PER_DAY = 86_400_000

function parseIsoDayUtc(iso: string | null | undefined): number | null {
  if (!iso || typeof iso !== 'string') return null
  const trimmed = iso.trim().slice(0, 10)
  if (!ISO_DATE_RE.test(trimmed)) return null
  const ms = Date.parse(`${trimmed}T00:00:00.000Z`)
  return Number.isFinite(ms) ? Math.floor(ms / MS_PER_DAY) : null
}

function formatDayUtc(dayEpoch: number): string {
  return new Date(dayEpoch * MS_PER_DAY).toISOString().slice(0, 10)
}

export function escapeXml(raw: string): string {
  return String(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function parseFrontmatterTaskFields(
  markdown: string,
  id: string,
  titleFallback?: string
): GanttTaskInput | null {
  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  const fmEnd = detectFrontmatterEnd(lines)
  if (fmEnd <= 0) return null

  const fields = new Map<string, string>()
  for (let i = 1; i < fmEnd; i += 1) {
    const line = lines[i] ?? ''
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim())
    if (match) {
      fields.set(match[1], match[2].trim())
    }
  }

  const start = fields.get('start') ?? null
  const due = fields.get('due') ?? fields.get('end') ?? null
  if (!start && !due) return null

  const rawDeps = fields.get('dependsOn') ?? ''
  let dependsOn: string[] = []
  if (rawDeps.startsWith('[') && rawDeps.endsWith(']')) {
    dependsOn = rawDeps
      .slice(1, -1)
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
  } else if (rawDeps) {
    dependsOn = rawDeps
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
  }

  const fmTitle = fields.get('title')?.replace(/^['"]|['"]$/g, '')
  return {
    id,
    title: fmTitle || titleFallback || id,
    start,
    due,
    status: (fields.get('status') ?? 'todo').replace(/^['"]|['"]$/g, ''),
    dependsOn
  }
}

export function buildGanttTimeline(
  tasks: readonly GanttTaskInput[],
  options: { todayIso?: string } = {}
): GanttTimelineModel {
  const todayDay = parseIsoDayUtc(options.todayIso ?? new Date().toISOString().slice(0, 10)) ?? 0

  interface ResolvedTask {
    input: GanttTaskInput
    startDay: number
    endDay: number
    inverted: boolean
  }

  const resolvedMap = new Map<string, ResolvedTask>()
  const resolvedList: ResolvedTask[] = []

  for (const task of tasks) {
    const rawStart = parseIsoDayUtc(task.start)
    const rawEnd = parseIsoDayUtc(task.end ?? task.due)
    if (rawStart === null && rawEnd === null) continue

    const s = rawStart ?? rawEnd ?? todayDay
    const e = rawEnd ?? rawStart ?? s
    const inverted = e < s
    const resolved: ResolvedTask = {
      input: task,
      startDay: inverted ? e : s,
      endDay: inverted ? s : e,
      inverted
    }
    resolvedMap.set(task.id, resolved)
    resolvedList.push(resolved)
  }

  if (resolvedList.length === 0) {
    const todayIso = formatDayUtc(todayDay)
    return {
      minStartIso: todayIso,
      maxEndIso: todayIso,
      totalDays: 1,
      bars: [],
      conflicts: []
    }
  }

  let minDay = resolvedList[0].startDay
  let maxDay = resolvedList[0].endDay
  for (const item of resolvedList) {
    if (item.startDay < minDay) minDay = item.startDay
    if (item.endDay > maxDay) maxDay = item.endDay
  }

  const conflicts: GanttConflict[] = []
  const bars: GanttTaskBar[] = resolvedList.map((item) => {
    const conflictReasons: GanttTaskBar['conflictReasons'] = []
    if (item.inverted) {
      conflictReasons.push('inverted-dates')
      conflicts.push({
        taskId: item.input.id,
        reason: 'inverted-dates',
        message: `Task "${item.input.id}" has end date earlier than start date`
      })
    }

    const deps = Array.isArray(item.input.dependsOn) ? item.input.dependsOn : []
    for (const depId of deps) {
      const depTask = resolvedMap.get(depId)
      if (!depTask) {
        conflictReasons.push('missing-dependency')
        conflicts.push({
          taskId: item.input.id,
          relatedTaskId: depId,
          reason: 'missing-dependency',
          message: `Task "${item.input.id}" references missing dependency "${depId}"`
        })
      } else if (item.startDay < depTask.endDay) {
        conflictReasons.push('dependency-overlap')
        conflicts.push({
          taskId: item.input.id,
          relatedTaskId: depId,
          reason: 'dependency-overlap',
          message: `Task "${item.input.id}" starts before dependency "${depId}" finishes`
        })
      }
    }

    const status = (item.input.status || 'todo').trim()
    const overdue = status !== 'done' && item.endDay < todayDay

    return {
      id: item.input.id,
      title: item.input.title,
      startIso: formatDayUtc(item.startDay),
      endIso: formatDayUtc(item.endDay),
      status,
      startOffsetDays: item.startDay - minDay,
      durationDays: Math.max(1, item.endDay - item.startDay + 1),
      overdue,
      dependsOn: deps,
      conflictReasons
    }
  })

  return {
    minStartIso: formatDayUtc(minDay),
    maxEndIso: formatDayUtc(maxDay),
    totalDays: Math.max(1, maxDay - minDay + 1),
    bars,
    conflicts
  }
}

export function renderGanttSvg(
  model: GanttTimelineModel,
  options: GanttRenderOptions = {}
): string {
  const width = Math.max(360, options.width ?? 760)
  const rowHeight = Math.max(24, options.rowHeight ?? 32)
  const labelWidth = Math.max(120, options.labelWidth ?? 200)
  const padding = Math.max(8, options.padding ?? 16)
  const headerHeight = 28
  const trackWidth = Math.max(100, width - labelWidth - padding * 2)
  const height = headerHeight + padding * 2 + Math.max(1, model.bars.length) * rowHeight
  const pxPerDay = trackWidth / Math.max(1, model.totalDays)

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Gantt timeline">`,
    `<text x="${padding + labelWidth}" y="${padding + 12}" font-size="11" fill="#64748b">${escapeXml(model.minStartIso)} — ${escapeXml(model.maxEndIso)}</text>`
  ]

  model.bars.forEach((bar, idx) => {
    const y = padding + headerHeight + idx * rowHeight
    const barX = padding + labelWidth + Math.round(bar.startOffsetDays * pxPerDay)
    const barW = Math.max(8, Math.round(bar.durationDays * pxPerDay))
    const fill =
      bar.conflictReasons.length > 0
        ? '#dc2626'
        : bar.overdue
          ? '#d97706'
          : bar.status === 'done'
            ? '#16a34a'
            : '#2563eb'

    parts.push(
      `<g data-task-id="${escapeXml(bar.id)}">`,
      `<text x="${padding}" y="${y + 18}" font-size="12" fill="#1e293b">${escapeXml(bar.title)}</text>`,
      `<rect x="${barX}" y="${y + 4}" width="${barW}" height="18" rx="4" fill="${fill}"><title>${escapeXml(bar.title)} (${escapeXml(bar.startIso)} .. ${escapeXml(bar.endIso)})</title></rect>`,
      '</g>'
    )
  })

  parts.push('</svg>')
  return parts.join('\n')
}
