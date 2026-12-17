import type { Heatmap12WeekMatrix, HeatmapCell } from '../types/outlineStudio'
import { computeWordGoalProgress } from '../wordGoal/wordGoalEngine'

const MS_PER_DAY = 86_400_000
const HEATMAP_WEEKS = 12
const HEATMAP_DAYS = HEATMAP_WEEKS * 7

export function formatUtcDateKey(epochMs: number): string {
  const d = new Date(epochMs)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function resolveHeatLevel(words: number, targetDailyWords: number): 0 | 1 | 2 | 3 | 4 {
  if (words <= 0) return 0
  const ratio = words / Math.max(1, targetDailyWords)
  if (ratio >= 1) return 4
  if (ratio >= 0.5) return 3
  if (ratio >= 0.25) return 2
  return 1
}

export function build12WeekHeatmapMatrix(
  dailyCounts: Readonly<Record<string, number>>,
  options: { nowMs?: number; targetDailyWords?: number } = {}
): Heatmap12WeekMatrix {
  const nowMs = options.nowMs ?? Date.now()
  const targetDailyWords = Math.max(1, Math.round(options.targetDailyWords ?? 500))

  const todayUtcMidnight = Date.UTC(
    new Date(nowMs).getUTCFullYear(),
    new Date(nowMs).getUTCMonth(),
    new Date(nowMs).getUTCDate()
  )
  const startDayMs = todayUtcMidnight - (HEATMAP_DAYS - 1) * MS_PER_DAY

  const allCells: HeatmapCell[] = []
  let totalWords = 0
  let activeDays = 0

  for (let i = 0; i < HEATMAP_DAYS; i += 1) {
    const dayMs = startDayMs + i * MS_PER_DAY
    const date = formatUtcDateKey(dayMs)
    const rawWords = dailyCounts[date]
    const words =
      typeof rawWords === 'number' && Number.isFinite(rawWords) && rawWords > 0
        ? Math.round(rawWords)
        : 0
    if (words > 0) {
      totalWords += words
      activeDays += 1
    }
    allCells.push({
      date,
      words,
      level: resolveHeatLevel(words, targetDailyWords)
    })
  }

  let streakDays = 0
  for (let i = allCells.length - 1; i >= 0; i -= 1) {
    const cell = allCells[i]
    if (!cell) break
    if (cell.words > 0) {
      streakDays += 1
    } else if (i === allCells.length - 1) {
      // Allow current day without breaking yesterday's active streak
      continue
    } else {
      break
    }
  }

  const weeks: HeatmapCell[][] = []
  for (let w = 0; w < HEATMAP_WEEKS; w += 1) {
    weeks.push(allCells.slice(w * 7, (w + 1) * 7))
  }

  const todayKey = formatUtcDateKey(todayUtcMidnight)
  const todayWords = Math.max(0, Math.round(dailyCounts[todayKey] ?? 0))

  return {
    weeks,
    totalWords,
    activeDays,
    streakDays,
    todayWords,
    goalProgress: computeWordGoalProgress({
      currentWords: todayWords,
      currentChars: todayWords,
      target: targetDailyWords,
      unit: 'words'
    })
  }
}
