import type {
  WhatsNewEngineHighlight,
  WhatsNewEvaluateInput,
  WhatsNewEvaluateResult,
  WhatsNewReleaseHighlight
} from '../types/onboardingDiscovery'

export const WHATS_NEW_RELEASE_HIGHLIGHTS: readonly WhatsNewReleaseHighlight[] = [
  {
    id: 'faster-launch-long-docs',
    titleZh: '打开更快，切大文档更跟手',
    titleEn: 'Faster launch, snappier long documents',
    summaryZh: '启动阶段瘦身首屏样式并后置非关键后台任务，大文档编辑、搜索与目录联动更顺滑。',
    summaryEn: 'Slimmer startup styles and deferred non-critical work keep launches brisk and large documents responsive.'
  },
  {
    id: 'featherweight-multi-tab',
    titleZh: '多开标签也轻盈，告别内存焦虑',
    titleEn: 'Featherweight multi-tab memory',
    summaryZh: '后台标签驻留更省内存，同时打开多篇长文依然保持轻量跟手。',
    summaryEn: 'Background tabs stay ultra-light in memory so juggling multiple long documents feels effortless.'
  },
  {
    id: 'zero-jank-media-scroll',
    titleZh: '图文与图表混排滚读不跳行',
    titleEn: 'Zero-jank scrolling for images & diagrams',
    summaryZh: '本地图片、网络图片与异步图表提前锁定占位高度，滚读时视口稳如磐石。',
    summaryEn: 'Local images, remote URLs, and diagrams reserve layout space ahead of time so reading never jumps.'
  },
  {
    id: 'zero-load-plugins',
    titleZh: '插件随用随醒，用完自动释放',
    titleEn: 'Zero-load plugins, ready when you are',
    summaryZh: '可选插件默认零启动开销，需要时自动唤醒，闲置后自动回收资源。',
    summaryEn: 'Optional plugins cost zero at startup, wake automatically when needed, and release idle resources.'
  }
]

export const WHATS_NEW_ENGINE_HIGHLIGHTS: readonly WhatsNewEngineHighlight[] = [
  {
    engine: 1,
    titleZh: '正文内联审阅（Engine 1）',
    titleEn: 'Inline Change Lens (Engine 1)',
    summaryZh: '支持 AST 语义 Diff、逐块接受/拒绝、离线审阅包合流与 SHA-256 签收章。',
    summaryEn: 'Semantic AST diffs, per-hunk accept/reject, offline review bundles & SHA-256 signoff.',
    sandboxStageId: 'stage-1'
  },
  {
    engine: 2,
    titleZh: '标准活链接与活块（Engine 2）',
    titleEn: 'Live Transclusion & Blocks (Engine 2)',
    summaryZh: '内置轻量表格公式、手绘 SVG 白板、HTTP/可执行代码块与 RAG 切片透视。',
    summaryEn: 'Table formulas, native SVG whiteboard, runnable HTTP/code blocks & RAG chunk lens.',
    sandboxStageId: 'stage-2'
  },
  {
    engine: 3,
    titleZh: '万能过滤条与视图变形（Engine 3）',
    titleEn: 'Filter-to-View Workspace (Engine 3)',
    summaryZh: '零 Vault 秒切表格/看板/甘特/无限 .canvas 画布，支持跨目录快搜恢复记忆。',
    summaryEn: 'Morph folders into Table, Kanban, Gantt or JSON Canvas 1.0 with zero private vault.',
    sandboxStageId: 'stage-3'
  },
  {
    engine: 4,
    titleZh: '大纲即书稿与交付中心（Engine 4）',
    titleEn: 'Outline-as-Manuscript Studio (Engine 4)',
    summaryZh: '大纲拆合多章连读、双语对照滚动、OS 离线朗读与一站式多格式出版交付。',
    summaryEn: 'Split/read chapters, bilingual sync-scroll, offline OS TTS readout & multi-format export.',
    sandboxStageId: 'stage-4'
  },
  {
    engine: 5,
    titleZh: '隐形洁癖与渐进式发现（Engine 5）',
    titleEn: 'In-Flow Hygiene & Onboarding (Engine 5)',
    summaryZh: '万能粘贴、EXIF 剥离、灯箱打码、安全预检闸与 60 秒零写盘交互沙盒。',
    summaryEn: 'Universal paste cleanup, EXIF strip, lightbox redaction, safety gate & 60s virtual sandbox.',
    sandboxStageId: 'stage-5'
  }
]

function parseSemverParts(raw: string | null | undefined): [number, number, number] | null {
  if (!raw || typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0]
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(cleaned)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareSemver(a: string | null | undefined, b: string | null | undefined): -1 | 0 | 1 {
  const pa = parseSemverParts(a)
  const pb = parseSemverParts(b)
  if (!pa && !pb) return 0
  if (!pa) return -1
  if (!pb) return 1
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1
    if (pa[i] > pb[i]) return 1
  }
  return 0
}

export function evaluateWhatsNewState(input: WhatsNewEvaluateInput): WhatsNewEvaluateResult {
  const isNewer = compareSemver(input.lastSeenVersion, input.currentVersion) < 0
  return {
    shouldShowNudge: isNewer,
    presentation: isNewer ? 'gentle-capsule' : 'none',
    // Never block or interrupt an actively open document with a forced modal
    interruptModalAllowed: false,
    currentVersion: input.currentVersion,
    highlights: isNewer ? [...WHATS_NEW_ENGINE_HIGHLIGHTS] : []
  }
}

export function markWhatsNewSeen(version: string): { lastSeenVersion: string; seenAtMs: number } {
  return {
    lastSeenVersion: version,
    seenAtMs: Date.now()
  }
}
