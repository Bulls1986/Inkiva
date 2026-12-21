export type FusionEngineNumber = 1 | 2 | 3 | 4 | 5

export type OnboardingLocale = 'zh-CN' | 'en'

export type SandboxStageId = 'stage-1' | 'stage-2' | 'stage-3' | 'stage-4' | 'stage-5'

export interface SandboxVirtualFile {
  virtualPath: string
  title: string
  content: string
  initialContent: string
  engine: FusionEngineNumber
  dirty: boolean
}

export interface SandboxStageState {
  id: SandboxStageId
  engine: FusionEngineNumber
  title: string
  instruction: string
  targetVirtualPath: string
  actionHint: string
  completed: boolean
  completedAtMs: number | null
}

export interface SandboxSessionState {
  sessionId: string
  locale: OnboardingLocale
  active: boolean
  zeroDiskWriteVerified: true
  files: SandboxVirtualFile[]
  stages: SandboxStageState[]
  completedCount: number
  allCompleted: boolean
  activeStageId: SandboxStageId
}

export type ContextualHintId =
  | 'hint-ai-hot-reload'
  | 'hint-table-formula'
  | 'hint-workspace-views'
  | 'hint-image-redact-ocr'
  | 'hint-wikilink-migrate'

export interface ContextualHintEntry {
  id: ContextualHintId
  engine: FusionEngineNumber
  triggerLabelZh: string
  triggerLabelEn: string
  titleZh: string
  titleEn: string
  ctaLabelZh: string
  ctaLabelEn: string
  actionCommandId: string
}

export interface ContextualHintPersistedState {
  version: number
  globalEnabled: boolean
  seenHintIds: ContextualHintId[]
  dismissedHintIds: ContextualHintId[]
  lastShownAtMs: number | null
  sessionShownCount: number
}

export type ContextualHintBlockReason =
  | 'globally-disabled'
  | 'already-seen'
  | 'dismissed'
  | 'session-cap-reached'
  | 'cooldown-active'
  | 'modal-open'
  | 'unknown-hint'

export interface ContextualHintTriggerResult {
  shown: boolean
  hint: ContextualHintEntry | null
  reason?: ContextualHintBlockReason
  nextState: ContextualHintPersistedState
}

export interface CapabilityIntentEntry {
  id: string
  engine: FusionEngineNumber
  titleZh: string
  titleEn: string
  summaryZh: string
  summaryEn: string
  shortcut?: string
  keywords: string[]
  commandId: string
}

export interface ShortcutCheatsheetItem {
  id: string
  labelZh: string
  labelEn: string
  shortcut?: string
  commandId: string
}

export interface ShortcutCheatsheetColumn {
  engine: FusionEngineNumber
  titleZh: string
  titleEn: string
  valueZh: string
  valueEn: string
  sandboxStageId: SandboxStageId
  items: ShortcutCheatsheetItem[]
}

export interface WhatsNewReleaseHighlight {
  id: string
  titleZh: string
  titleEn: string
  summaryZh: string
  summaryEn: string
}

export interface WhatsNewEngineHighlight {
  engine: FusionEngineNumber
  titleZh: string
  titleEn: string
  summaryZh: string
  summaryEn: string
  sandboxStageId: SandboxStageId
}

export interface WhatsNewEvaluateInput {
  currentVersion: string
  lastSeenVersion: string | null | undefined
  hasOpenDocument: boolean
}

export interface WhatsNewEvaluateResult {
  shouldShowNudge: boolean
  presentation: 'gentle-capsule' | 'none'
  interruptModalAllowed: false
  currentVersion: string
  highlights: WhatsNewEngineHighlight[]
}
