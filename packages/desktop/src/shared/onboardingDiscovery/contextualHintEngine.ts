import type {
  ContextualHintEntry,
  ContextualHintId,
  ContextualHintPersistedState,
  ContextualHintTriggerResult
} from '../types/onboardingDiscovery'

export const CONTEXTUAL_HINT_MAX_PER_SESSION = 2
export const CONTEXTUAL_HINT_COOLDOWN_MS = 180_000
export const CONTEXTUAL_HINT_STATE_VERSION = 1

export const CONTEXTUAL_HINT_CATALOG: readonly ContextualHintEntry[] = [
  {
    id: 'hint-ai-hot-reload',
    engine: 1,
    triggerLabelZh: '首次外部 Agent 改盘热重载',
    triggerLabelEn: 'First external agent disk reload',
    titleZh: '顶部审阅条可切语义 Diff 与逐块接受/拒绝',
    titleEn: 'Switch semantic Diff & accept/reject hunks in top lens',
    ctaLabelZh: '试试',
    ctaLabelEn: 'Try it',
    actionCommandId: 'inline-review:toggle-semantic-diff'
  },
  {
    id: 'hint-table-formula',
    engine: 2,
    triggerLabelZh: '首次表格录入 >= 3 行',
    triggerLabelEn: 'First table with >= 3 rows',
    titleZh: '支持 =SUM() 公式计算与一键生成 SVG 图表',
    titleEn: 'Supports =SUM() formulas & 1-click SVG chart view',
    ctaLabelZh: '试试',
    ctaLabelEn: 'Try it',
    actionCommandId: 'table:toggle-chart-view'
  },
  {
    id: 'hint-workspace-views',
    engine: 3,
    triggerLabelZh: '首次打开 > 5 篇 .md 目录',
    triggerLabelEn: 'First folder with > 5 Markdown files',
    titleZh: '过滤条右侧可一键变形为表格 / 看板 / 画布',
    titleEn: 'Transform filter results to Table / Kanban / Canvas',
    ctaLabelZh: '试试',
    ctaLabelEn: 'Try it',
    actionCommandId: 'workspace:cycle-view-mode'
  },
  {
    id: 'hint-image-redact-ocr',
    engine: 5,
    triggerLabelZh: '首次粘贴截图或拖图',
    triggerLabelEn: 'First pasted screenshot or dropped image',
    titleZh: '点击灯箱可打码标注，右键支持离线 OCR 提字',
    titleEn: 'Click to redact in Lightbox or right-click for offline OCR',
    ctaLabelZh: '试试',
    ctaLabelEn: 'Try it',
    actionCommandId: 'image:open-lightbox-tools'
  },
  {
    id: 'hint-wikilink-migrate',
    engine: 3,
    triggerLabelZh: '首次目录检出 Obsidian [[wikilink]]',
    triggerLabelEn: 'First folder containing [[wikilink]] syntax',
    titleZh: '支持一键批量无痛转为标准相对 Markdown 链接',
    titleEn: 'Batch-convert wikilinks to portable relative links safely',
    ctaLabelZh: '试试',
    ctaLabelEn: 'Try it',
    actionCommandId: 'workspace:open-batch-refactor'
  }
]

const VALID_HINT_IDS = new Set<ContextualHintId>(CONTEXTUAL_HINT_CATALOG.map((h) => h.id))

export function createInitialContextualHintState(): ContextualHintPersistedState {
  return {
    version: CONTEXTUAL_HINT_STATE_VERSION,
    globalEnabled: true,
    seenHintIds: [],
    dismissedHintIds: [],
    lastShownAtMs: null,
    sessionShownCount: 0
  }
}

export function clonePersistedState(
  state: ContextualHintPersistedState
): ContextualHintPersistedState {
  return {
    version: state.version,
    globalEnabled: state.globalEnabled,
    seenHintIds: [...state.seenHintIds],
    dismissedHintIds: [...state.dismissedHintIds],
    lastShownAtMs: state.lastShownAtMs,
    sessionShownCount: state.sessionShownCount
  }
}

export function tryTriggerContextualHint(
  state: ContextualHintPersistedState,
  hintId: ContextualHintId,
  options: { nowMs?: number; isModalOpen?: boolean } = {}
): ContextualHintTriggerResult {
  const nextState = clonePersistedState(state)
  const hint = CONTEXTUAL_HINT_CATALOG.find((item) => item.id === hintId) ?? null
  if (!hint) {
    return { shown: false, hint: null, reason: 'unknown-hint', nextState }
  }

  if (!nextState.globalEnabled) {
    return { shown: false, hint: null, reason: 'globally-disabled', nextState }
  }

  if (options.isModalOpen) {
    return { shown: false, hint: null, reason: 'modal-open', nextState }
  }

  if (nextState.dismissedHintIds.includes(hintId)) {
    return { shown: false, hint: null, reason: 'dismissed', nextState }
  }

  // Lock 1: lifetime max 1 trigger per hint
  if (nextState.seenHintIds.includes(hintId)) {
    return { shown: false, hint: null, reason: 'already-seen', nextState }
  }

  // Lock 2: max 2 triggers per session
  if (nextState.sessionShownCount >= CONTEXTUAL_HINT_MAX_PER_SESSION) {
    return { shown: false, hint: null, reason: 'session-cap-reached', nextState }
  }

  // Lock 3: cooldown >= 3 minutes between triggers
  const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now()
  if (
    nextState.lastShownAtMs !== null &&
    nowMs - nextState.lastShownAtMs < CONTEXTUAL_HINT_COOLDOWN_MS
  ) {
    return { shown: false, hint: null, reason: 'cooldown-active', nextState }
  }

  nextState.seenHintIds.push(hintId)
  nextState.sessionShownCount += 1
  nextState.lastShownAtMs = nowMs

  return {
    shown: true,
    hint,
    nextState
  }
}

export function dismissContextualHint(
  state: ContextualHintPersistedState,
  hintId: ContextualHintId
): ContextualHintPersistedState {
  const next = clonePersistedState(state)
  if (VALID_HINT_IDS.has(hintId) && !next.dismissedHintIds.includes(hintId)) {
    next.dismissedHintIds.push(hintId)
  }
  return next
}

export function setContextualHintsGlobalEnabled(
  state: ContextualHintPersistedState,
  enabled: boolean
): ContextualHintPersistedState {
  const next = clonePersistedState(state)
  next.globalEnabled = Boolean(enabled)
  return next
}

export function resetAllContextualHints(
  _state?: ContextualHintPersistedState
): ContextualHintPersistedState {
  return createInitialContextualHintState()
}

export function serializeContextualHintState(state: ContextualHintPersistedState): string {
  // Strip per-session transient counter so reloads cleanly start a fresh session counter
  // while strictly preserving seenHintIds, dismissedHintIds, and globalEnabled.
  return JSON.stringify({
    version: CONTEXTUAL_HINT_STATE_VERSION,
    globalEnabled: state.globalEnabled,
    seenHintIds: [...state.seenHintIds],
    dismissedHintIds: [...state.dismissedHintIds],
    lastShownAtMs: state.lastShownAtMs
  })
}

export function deserializeContextualHintState(raw: string): ContextualHintPersistedState {
  const fallback = createInitialContextualHintState()
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
    const filterIds = (input: unknown): ContextualHintId[] =>
      Array.isArray(input)
        ? Array.from(
          new Set(input.filter((id): id is ContextualHintId => VALID_HINT_IDS.has(id as ContextualHintId)))
        )
        : []

    return {
      version: CONTEXTUAL_HINT_STATE_VERSION,
      globalEnabled: typeof parsed.globalEnabled === 'boolean' ? parsed.globalEnabled : true,
      seenHintIds: filterIds(parsed.seenHintIds),
      dismissedHintIds: filterIds(parsed.dismissedHintIds),
      lastShownAtMs:
        typeof parsed.lastShownAtMs === 'number' && Number.isFinite(parsed.lastShownAtMs)
          ? parsed.lastShownAtMs
          : null,
      sessionShownCount: 0
    }
  } catch {
    return fallback
  }
}

const WIKILINK_RE = /\[\[[^[\]\n]+\]\]/
const TABLE_LINE_THRESHOLD = 4

export function countMarkdownTableLines(
  markdown: string,
  maxLines = TABLE_LINE_THRESHOLD
): number {
  if (!markdown || maxLines <= 0) return 0
  let count = 0
  let lineStart = 0
  const len = markdown.length
  while (lineStart < len) {
    const nl = markdown.indexOf('\n', lineStart)
    const lineEnd = nl === -1 ? len : nl
    const effectiveEnd =
      lineEnd > lineStart && markdown.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd
    if (
      effectiveEnd - lineStart >= 2 &&
      markdown.charCodeAt(lineStart) === 124 &&
      markdown.charCodeAt(effectiveEnd - 1) === 124
    ) {
      count += 1
      if (count >= maxLines) return count
    }
    if (nl === -1) break
    lineStart = nl + 1
  }
  return count
}

/**
 * Detect whether an in-tab edit newly crossed a contextual hint threshold.
 * Opening/switching tabs or post-load normalization of an existing document returns null.
 */
export function detectEditedMarkdownHint(
  prevTabId: string | null | undefined,
  nextTabId: string | null | undefined,
  prevMarkdown: string,
  nextMarkdown: string
): ContextualHintId | null {
  if (!nextTabId || prevTabId !== nextTabId) return null
  if (!nextMarkdown || nextMarkdown === prevMarkdown) return null
  if (countMarkdownTableLines(prevMarkdown) < 4 && countMarkdownTableLines(nextMarkdown) >= 4) {
    return 'hint-table-formula'
  }
  if (!WIKILINK_RE.test(prevMarkdown) && WIKILINK_RE.test(nextMarkdown)) {
    return 'hint-wikilink-migrate'
  }
  return null
}
