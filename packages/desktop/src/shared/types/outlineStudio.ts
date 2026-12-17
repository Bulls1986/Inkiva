import type { WordGoalProgress } from '../wordGoal/wordGoalEngine'

export const OUTLINE_STUDIO_CHANNELS = {
  compileManuscript: 'mt::outline-studio::compile-manuscript',
  recordWritingDelta: 'mt::outline-studio::record-writing-delta',
  getHeatmap: 'mt::outline-studio::get-heatmap',
  ttsSpeak: 'mt::outline-studio::tts-speak',
  ttsStop: 'mt::outline-studio::tts-stop',
  ttsCapability: 'mt::outline-studio::tts-capability'
} as const

export const OUTLINE_TTS_MIN_RATE_WPM = 80
export const OUTLINE_TTS_MAX_RATE_WPM = 400
export const OUTLINE_TTS_DEFAULT_RATE_WPM = 180
export const OUTLINE_TTS_MAX_TEXT_CHARS = 50_000

export interface OutlineChapterNode {
  id: string
  level: number
  title: string
  startLine: number
  endLine: number
  ownWordCount: number
  wordCount: number
  cjkCount: number
  readingMinutes: number
  children: OutlineChapterNode[]
}

export interface OutlineParseResult {
  chapters: OutlineChapterNode[]
  flatChapters: OutlineChapterNode[]
  totalWords: number
  totalReadingMinutes: number
}

export type OutlineReorderAction = 'move-before' | 'move-after' | 'promote' | 'demote'

export interface OutlineReorderRequest {
  action: OutlineReorderAction
  chapterId: string
  targetChapterId?: string
}

export interface OutlineMutationGuard {
  isReadOnly?: boolean
  isEncryptedDocument?: boolean
}

export type OutlineMutationReason =
  | 'read-only'
  | 'encrypted-blocked'
  | 'not-found'
  | 'invalid-move'
  | 'no-changes'

export interface OutlineMutationResult {
  ok: boolean
  reason?: OutlineMutationReason
  markdown: string
}

export type OutlineDiagnosticRuleId =
  | 'heading-level-skip'
  | 'empty-section'
  | 'duplicate-heading'
  | 'orphaned-footnote'

export interface OutlineDiagnostic {
  id: string
  ruleId: OutlineDiagnosticRuleId
  severity: 'error' | 'warning'
  line: number
  title: string
  message: string
  target?: string
}

export interface ManuscriptChapterInput {
  relativePath: string
  titleOverride?: string
}

export interface CompileManuscriptRequest {
  workspaceRoot?: string | null
  chapters: ManuscriptChapterInput[]
  separator?: string
}

export interface CompiledManuscriptChapter {
  relativePath: string
  title: string
  wordCount: number
  readingMinutes: number
}

export interface CompileManuscriptResult {
  workspaceRoot: string | null
  totalWords: number
  totalReadingMinutes: number
  chapters: CompiledManuscriptChapter[]
  skippedEncryptedPaths: string[]
  blockedEscapePaths: string[]
  missingPaths: string[]
  mergedMarkdown: string
}

export interface RecordWritingDeltaRequest {
  workspaceRoot?: string | null
  date?: string
  addedWords: number
}

export interface GetHeatmapRequest {
  workspaceRoot?: string | null
  targetDailyWords?: number
}

export interface HeatmapCell {
  date: string
  words: number
  level: 0 | 1 | 2 | 3 | 4
}

export interface Heatmap12WeekMatrix {
  weeks: HeatmapCell[][]
  totalWords: number
  activeDays: number
  streakDays: number
  todayWords: number
  goalProgress: WordGoalProgress | null
}

export type OutlineTtsEngine = 'macos-say' | 'windows-sapi' | 'none'

export type OutlineTtsStatus =
  | 'ok'
  | 'unsupported-platform'
  | 'encrypted-blocked'
  | 'text-too-long'
  | 'empty-text'
  | 'cli-missing'
  | 'stopped'
  | 'timeout'
  | 'failed'

export interface OutlineTtsSpeakRequest {
  tabId?: string
  documentPath?: string | null
  text: string
  rateWpm?: number
  isEncryptedDocument?: boolean
  timeoutMs?: number
}

export interface OutlineTtsSpeakResult {
  ok: boolean
  status: OutlineTtsStatus
  engine: OutlineTtsEngine
  durationMs: number
  message?: string
}

export interface OutlineTtsCapabilityResult {
  available: boolean
  platform: string
  engine: OutlineTtsEngine
  executablePath: string | null
  status: 'ready' | 'unsupported-platform' | 'cli-missing'
}

export interface OutlineStudioAPI {
  compileManuscript(request: CompileManuscriptRequest): Promise<CompileManuscriptResult>
  recordWritingDelta(request: RecordWritingDeltaRequest): Promise<Record<string, number>>
  getHeatmap(request?: GetHeatmapRequest): Promise<Heatmap12WeekMatrix>
  ttsSpeak(request: OutlineTtsSpeakRequest): Promise<OutlineTtsSpeakResult>
  ttsStop(): Promise<boolean>
  ttsCapability(): Promise<OutlineTtsCapabilityResult>
}

export function clampTtsRateWpm(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return OUTLINE_TTS_DEFAULT_RATE_WPM
  }
  return Math.max(OUTLINE_TTS_MIN_RATE_WPM, Math.min(OUTLINE_TTS_MAX_RATE_WPM, Math.round(raw)))
}

export function toPlainCompileManuscriptRequest(
  request: CompileManuscriptRequest
): CompileManuscriptRequest {
  const chapters = Array.isArray(request?.chapters)
    ? request.chapters.map((ch) => ({
      relativePath: String(ch?.relativePath ?? ''),
      ...(typeof ch?.titleOverride === 'string' && ch.titleOverride.trim()
        ? { titleOverride: ch.titleOverride.trim() }
        : {})
    }))
    : []
  return {
    ...(typeof request?.workspaceRoot === 'string' && request.workspaceRoot.trim()
      ? { workspaceRoot: request.workspaceRoot }
      : {}),
    chapters,
    ...(typeof request?.separator === 'string' ? { separator: request.separator } : {})
  }
}

export function toPlainRecordWritingDeltaRequest(
  request: RecordWritingDeltaRequest
): RecordWritingDeltaRequest {
  return {
    ...(typeof request?.workspaceRoot === 'string' && request.workspaceRoot.trim()
      ? { workspaceRoot: request.workspaceRoot }
      : {}),
    ...(typeof request?.date === 'string' && request.date.trim() ? { date: request.date.trim() } : {}),
    addedWords:
      typeof request?.addedWords === 'number' && Number.isFinite(request.addedWords)
        ? Math.max(0, Math.round(request.addedWords))
        : 0
  }
}

export function toPlainGetHeatmapRequest(request: GetHeatmapRequest = {}): GetHeatmapRequest {
  return {
    ...(typeof request?.workspaceRoot === 'string' && request.workspaceRoot.trim()
      ? { workspaceRoot: request.workspaceRoot }
      : {}),
    ...(typeof request?.targetDailyWords === 'number' && Number.isFinite(request.targetDailyWords)
      ? { targetDailyWords: Math.max(1, Math.round(request.targetDailyWords)) }
      : {})
  }
}

export function toPlainOutlineTtsSpeakRequest(
  request: OutlineTtsSpeakRequest
): OutlineTtsSpeakRequest {
  const plain: OutlineTtsSpeakRequest = {
    text: String(request?.text ?? ''),
    rateWpm: clampTtsRateWpm(request?.rateWpm)
  }
  if (typeof request?.tabId === 'string' && request.tabId.trim()) {
    plain.tabId = request.tabId
  }
  if (typeof request?.documentPath === 'string' && request.documentPath.trim()) {
    plain.documentPath = request.documentPath
  } else if (request?.documentPath === null) {
    plain.documentPath = null
  }
  if (typeof request?.isEncryptedDocument === 'boolean') {
    plain.isEncryptedDocument = request.isEncryptedDocument
  }
  if (typeof request?.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)) {
    plain.timeoutMs = Math.max(10, Math.trunc(request.timeoutMs))
  }
  return plain
}
