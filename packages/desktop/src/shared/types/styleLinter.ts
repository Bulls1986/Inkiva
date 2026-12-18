export type StyleLintCategory = 'long-sentence' | 'repetition' | 'ai-ism'

export interface StyleLintOptions {
  maxEnWords?: number
  maxZhChars?: number
  repetitionThreshold?: number
  ignoredKeys?: readonly string[]
}

export interface StyleLintStats {
  total: number
  longSentence: number
  repetition: number
  aiIsm: number
}
