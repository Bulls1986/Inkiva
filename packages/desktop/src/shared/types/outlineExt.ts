import type { WordGoalProgress } from '@shared/wordGoal/wordGoalEngine'

export type BilingualSegmentKind = 'heading' | 'paragraph'

export interface BilingualSegment {
  index: number
  sectionIndex: number
  headingAnchor: string
  headingLevel: number
  kind: BilingualSegmentKind
  startLine: number
  endLine: number
  text: string
  contentHash: string
}

export type BilingualAlignmentStatus =
  | 'aligned'
  | 'untranslated-right'
  | 'orphan-right'
  | 'stale-source'

export interface BilingualAlignmentEntry {
  pairIndex: number
  left: BilingualSegment | null
  right: BilingualSegment | null
  status: BilingualAlignmentStatus
  ratio: number
}

export type PairedBilingualAlignmentEntry = BilingualAlignmentEntry & {
  left: BilingualSegment
  right: BilingualSegment
}

export interface BilingualSyncMap {
  leftSegmentCount: number
  rightSegmentCount: number
  alignments: BilingualAlignmentEntry[]
  paired?: PairedBilingualAlignmentEntry[]
  alignedCount: number
  untranslatedCount: number
  staleCount: number
  progressPct: number
}

export type FocusMode = 'pomodoro' | 'freeflow' | 'sprint'
export type FocusSessionState = 'idle' | 'running' | 'paused' | 'completed'
export type AmbientNoisePreset = 'none' | 'rain' | 'forest' | 'cafe' | 'brown-noise'

export interface AmbientNoiseSettings {
  preset: AmbientNoisePreset
  volume: number
}

export interface FocusSessionConfig {
  mode?: FocusMode
  targetDurationMs?: number | null
  targetNetWords?: number | null
  initialWords?: number
  ambientNoise?: Partial<AmbientNoiseSettings>
  typewriterCentered?: boolean
  spotlightParagraph?: boolean
}

export interface FocusSessionSnapshot {
  mode: FocusMode
  state: FocusSessionState
  startedAtMs: number | null
  lastTickMs: number | null
  elapsedMs: number
  targetDurationMs: number | null
  initialWords: number
  currentWords: number
  netWords: number
  targetNetWords: number | null
  goalProgress: WordGoalProgress | null
  ambientNoise: AmbientNoiseSettings
  typewriterCentered: boolean
  spotlightParagraph: boolean
}

export type DocSiteFramework = 'docusaurus' | 'vitepress' | 'hugo' | 'hexo' | 'generic'
export type DocSiteNodeKind = 'container' | 'shortcode' | 'hexo-tag'

export interface DocSitePreviewDirective {
  kind: DocSiteNodeKind
  framework: DocSiteFramework
  tagName: string
  title: string
  rawContent: string
  sanitizedHtml: string
  startLine: number
  endLine: number
}

export interface DocSiteCompatResult {
  framework: DocSiteFramework
  frontmatter: Record<string, string>
  directives: DocSitePreviewDirective[]
  blockedXssCount: number
  readOnlyVerified: true
}
