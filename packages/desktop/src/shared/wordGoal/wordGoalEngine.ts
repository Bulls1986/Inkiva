import type { WordGoalSaveInput, WordGoalUnit } from '../types/wordGoal'

export const WORD_GOAL_RING_RADIUS = 5
export const WORD_GOAL_RING_CIRCUMFERENCE = 2 * Math.PI * WORD_GOAL_RING_RADIUS
export const WORD_GOAL_PRESETS = [500, 1500, 3000] as const

export interface WordGoalProgress {
  current: number
  target: number
  unit: WordGoalUnit
  displayPct: number
  clampedProgress: number
  reached: boolean
  strokeDasharray: number
  strokeDashoffset: number
}

export const normalizeWordGoalTarget = (raw: unknown): number | null => {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN
  if (!Number.isFinite(num)) return null
  const rounded = Math.round(num)
  if (rounded < 1) return null
  return Math.min(10_000_000, rounded)
}

export const normalizeWordGoalUnit = (raw: unknown): WordGoalUnit =>
  raw === 'chars' ? 'chars' : 'words'

export const toPlainWordGoalSaveInput = (input: WordGoalSaveInput): WordGoalSaveInput => ({
  target: normalizeWordGoalTarget(input.target) ?? 1,
  unit: normalizeWordGoalUnit(input.unit)
})

export const computeWordGoalProgress = (input: {
  currentWords: number
  currentChars: number
  target: number
  unit: WordGoalUnit
}): WordGoalProgress => {
  const safeTarget = Math.max(1, Math.round(input.target))
  const current = Math.max(
    0,
    Math.round(input.unit === 'chars' ? input.currentChars : input.currentWords)
  )
  const rawPct = Math.round((current / safeTarget) * 100)
  const clampedProgress = Math.min(1, Math.max(0, current / safeTarget))
  const reached = current >= safeTarget
  const strokeDashoffset = Number((WORD_GOAL_RING_CIRCUMFERENCE * (1 - clampedProgress)).toFixed(3))

  return {
    current,
    target: safeTarget,
    unit: input.unit,
    displayPct: Math.min(999, Math.max(0, rawPct)),
    clampedProgress,
    reached,
    strokeDasharray: Number(WORD_GOAL_RING_CIRCUMFERENCE.toFixed(3)),
    strokeDashoffset
  }
}
