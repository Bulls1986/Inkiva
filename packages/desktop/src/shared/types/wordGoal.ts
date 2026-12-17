export const WORD_GOAL_CHANNELS = {
  load: 'mt::word-goal::load',
  save: 'mt::word-goal::save',
  clear: 'mt::word-goal::clear'
} as const

export type WordGoalUnit = 'words' | 'chars'

export interface WordGoalRecord {
  target: number
  unit: WordGoalUnit
  updatedAt: number
}

export interface WordGoalSaveInput {
  target: number
  unit: WordGoalUnit
}

export interface WordGoalAPI {
  load: (pathname: string | null) => Promise<WordGoalRecord | null>
  save: (pathname: string | null, input: WordGoalSaveInput) => Promise<WordGoalRecord | null>
  clear: (pathname: string | null) => Promise<boolean>
}
