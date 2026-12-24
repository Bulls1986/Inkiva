export interface CustomSnippet {
  id: string
  trigger: string
  template: string
  description?: string
}

export type SnippetTriggerValidationError =
  | 'empty'
  | 'whitespace'
  | 'slash-conflict'
  | 'duplicate'
  | 'too-long'

export interface SnippetQueryMatch {
  query: string
  replaceStartOffset: number
  matches: CustomSnippet[]
}

export interface ExpandedSnippetResult {
  text: string
  cursorOffset: number
}

export type {
  AutoReplaceMatch,
  AutoReplacePresetDefinition,
  AutoReplacePresetId,
  AutoReplaceRule,
  AutoReplaceTriggerValidationError,
  CompiledAutoReplaceConfig
} from '@inkiva/inkivaya'

export type TextTransformKind =
  | 'uppercase'
  | 'lowercase'
  | 'title-case'
  | 'sentence-case'
  | 'merge-lines'
  | 'smart-quotes'
  | 'cjk-fullwidth'
  | 'cjk-halfwidth'
