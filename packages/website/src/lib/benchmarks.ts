export type BenchmarkLocale = 'en' | 'zh-CN'

export interface BenchmarkHeroProof {
  id: string
  value: string
  badge: string
  label: Record<BenchmarkLocale, string>
}

export interface BenchmarkKpiCard {
  id: string
  index: string
  badge: string
  badgeTone: 'accent' | 'ok'
  value: string
  unit: Record<BenchmarkLocale, string>
  title: Record<BenchmarkLocale, string>
  legacyValue: Record<BenchmarkLocale, string>
  hero?: boolean
}

export interface BenchmarkBarMetric {
  id: string
  title: Record<BenchmarkLocale, string>
  desc: Record<BenchmarkLocale, string>
  inkivayaValue: number
  legacyValue: number
  inkivayaLabel: Record<BenchmarkLocale, string>
  legacyLabel: Record<BenchmarkLocale, string>
  gainBadge: Record<BenchmarkLocale, string>
  inkivayaPercent: number
  legacyPercent: number
  tone: 'accent' | 'ok'
}

export interface BenchmarkGateRow {
  id: string
  scenario: Record<BenchmarkLocale, string>
  legacyMuya: string
  inkivayaRun1: string
  inkivayaRun2: string
  threshold: string
  gain: string
  status: 'PASS'
}

export interface CiFastGateRow {
  id: string
  shard: 'document' | 'tabs' | 'diagram' | 'memory' | 'stability'
  label: Record<BenchmarkLocale, string>
  observed: string
  unit: string
  status: 'PASS'
}

/**
 * System A: Local real-device Electron A/B benchmark (Inkivaya vs legacy Muya).
 * Inkivaya numbers come strictly from pr559-verify/run1 & run2 (2026-12-21T05:48Z,
 * captured on PR #559 hot-path fix 2b54f8ef prior to 4354ff0d collapse cleanup merge 97374313).
 * Legacy Muya baseline comes from the latest archived same-protocol run (2026-12-20T04-38-44-292Z).
 */
export const SYSTEM_A_META = {
  id: 'system-a-electron-ab',
  mode: 'REAL_ELECTRON_AB_BENCH',
  host: 'macOS 27.2.1 · Apple M5 Pro (18 cores) · 48 GB RAM · Electron 45.6.1',
  fixture: '500K / 1M rich CJK Markdown (#213, SHA-256 PASS)',
  inkivayaCommit: '2b54f8ef (PR #559, merged at 97374313)',
  inkivayaCapturedAt: '2026-12-21T05:48Z',
  legacyBaselineRun: '2026-12-20T04-38-44-292Z',
  samplesPerRun: 20,
  passed: 21,
  failed: 0,
  unverified: 0,
  legacyPassed: 16,
  legacyFailed: 5,
  scrollDiagnostics: {
    run1: 'rawMinFps=55.56 fps · avgFps=59.99 fps · slowPairs=0 · hardSpikes=0',
    run2: 'rawMinFps=54.35 fps · avgFps=60.01 fps · slowPairs=0 · hardSpikes=0',
    legacy: 'rawMinFps=56.50 fps · avgFps=59.99 fps · slowPairs=0 · hardSpikes=0'
  }
} as const

/**
 * System B: Remote Linux CI SwiftShader hard gate (run #50741228417).
 * Strictly isolated from System A (different OS, GPU backend, fixture scale, and runner class).
 */
export const SYSTEM_B_META = {
  id: 'system-b-linux-ci',
  suite: 'inkiva-desktop-fast-pr-smoke',
  runId: '50741228417',
  sourceCommit: '4354ff0d',
  generatedAt: '2026-12-21T06:23:58Z',
  environment: 'Ubuntu 24.04 · Linux x64 · 16 GB CI host · Electron 45.6.1',
  graphicsBackend: 'swiftshader',
  shards: ['document', 'tabs', 'diagram', 'memory'] as const,
  passed: 24,
  total: 24
} as const

/**
 * Prior M4 historical record & release delta metadata (not re-executed inside pr559-verify).
 */
export const M4_SUPPLEMENTARY_RECORD = {
  commonMarkVersion: '0.31.2',
  commonMarkPercent: '99.23%',
  gfmVersion: '0.29',
  gfmPercent: '96.43%',
  megaDocSize: '5.24 MB',
  megaDocSpeedup: '1.72×',
  soakDurationMinutes: 30,
  soakCrashes: 0,
  macDeltaSchemaVersion: 2,
  macDeltaSizeRange: '~9–10 MB',
  macDeltaSavings: '~92%'
} as const

export const SYSTEM_A_HERO_PROOFS: readonly BenchmarkHeroProof[] = [
  {
    id: 'proof-8tab',
    value: '6.9 ms',
    badge: '37.07×',
    label: {
      en: '8-tab cold switch (500K/1M)',
      'zh-CN': '8-Tab 500K/1M 冷切'
    }
  },
  {
    id: 'proof-typing',
    value: '0.2 ms',
    badge: 'p95 4×',
    label: {
      en: 'Rich CJK typing latency',
      'zh-CN': '富中文打字延迟'
    }
  },
  {
    id: 'proof-drift',
    value: '0',
    badge: 'drift',
    label: {
      en: 'Untouched-paragraph byte drift',
      'zh-CN': '未编辑段落字节漂移'
    }
  },
  {
    id: 'proof-ram',
    value: '0.511 MB',
    badge: '6.93×',
    label: {
      en: 'Cold tab resident RAM',
      'zh-CN': '冷 Tab 驻留内存'
    }
  }
]

export const SYSTEM_A_SUMMARY_KPIS: readonly BenchmarkKpiCard[] = [
  {
    id: 'kpi-8tab',
    index: '01',
    badge: '37.07× faster',
    badgeTone: 'accent',
    value: '6.9',
    unit: { en: 'ms', 'zh-CN': 'ms' },
    title: {
      en: '8-Tab Cold Switch (500K/1M)',
      'zh-CN': '8-Tab 冷切 500K/1M 文档（p95）'
    },
    legacyValue: { en: '255.8 ms', 'zh-CN': '255.8 ms' },
    hero: true
  },
  {
    id: 'kpi-cold-open',
    index: '02',
    badge: '16.22×–17.29×',
    badgeTone: 'accent',
    value: '16.1',
    unit: { en: 'ms', 'zh-CN': 'ms' },
    title: {
      en: '500K/1M Cold Open to Editable (Run 2: 15.1 ms)',
      'zh-CN': '500K/1M 冷开至可编辑（Run 2：15.1 ms）'
    },
    legacyValue: { en: '261.1 ms', 'zh-CN': '261.1 ms' }
  },
  {
    id: 'kpi-drift',
    index: '03',
    badge: '0 byte drift',
    badgeTone: 'ok',
    value: '0',
    unit: { en: 'count', 'zh-CN': '处' },
    title: {
      en: 'Untouched-Paragraph Drift (0.1 ms save · 15×)',
      'zh-CN': '未编辑段落字节漂移（保存 0.1 ms · 15×）'
    },
    legacyValue: { en: '1,740 count', 'zh-CN': '1,740 处' }
  },
  {
    id: 'kpi-cold-ram',
    index: '04',
    badge: '6.93× less RAM',
    badgeTone: 'accent',
    value: '0.511',
    unit: { en: 'MB', 'zh-CN': 'MB' },
    title: {
      en: 'Cold Tab Resident Memory',
      'zh-CN': '冷 Tab 驻留内存'
    },
    legacyValue: { en: '3.541 MB', 'zh-CN': '3.541 MB' }
  }
]

/**
 * Only metrics with explicit both-side absolute values are drawn as zero-based bars.
 * Relative-only metrics remain in the data table & highlight cards without extrapolation.
 */
export const SYSTEM_A_BAR_METRICS: readonly BenchmarkBarMetric[] = [
  {
    id: 'bar-8tab',
    title: {
      en: '8-Tab Cold Switch (500K/1M p95)',
      'zh-CN': '8-Tab 冷切（500K/1M p95）'
    },
    desc: {
      en: 'Switching across 8 large tabs from cold state (Run 1 & Run 2: 6.9 ms)',
      'zh-CN': '多标签超大文档冷切换耗时（Run 1 / Run 2 均为 6.9 ms）'
    },
    inkivayaValue: 6.9,
    legacyValue: 255.8,
    inkivayaLabel: { en: '6.9 ms', 'zh-CN': '6.9 ms' },
    legacyLabel: { en: '255.8 ms', 'zh-CN': '255.8 ms' },
    gainBadge: { en: '37.07×', 'zh-CN': '37.07×' },
    inkivayaPercent: 2.7,
    legacyPercent: 100,
    tone: 'accent'
  },
  {
    id: 'bar-cold-open',
    title: {
      en: '500K/1M Cold Open to Editable (p95)',
      'zh-CN': '500K/1M 冷开至可编辑（p95）'
    },
    desc: {
      en: 'Initial load until cursor-ready (Run 1: 16.1 ms · Run 2: 15.1 ms)',
      'zh-CN': '首次载入至可编辑状态（Run 1：16.1 ms · Run 2：15.1 ms）'
    },
    inkivayaValue: 16.1,
    legacyValue: 261.1,
    inkivayaLabel: { en: '16.1 ms', 'zh-CN': '16.1 ms' },
    legacyLabel: { en: '261.1 ms', 'zh-CN': '261.1 ms' },
    gainBadge: { en: '16.22×', 'zh-CN': '16.22×' },
    inkivayaPercent: 6.2,
    legacyPercent: 100,
    tone: 'accent'
  },
  {
    id: 'bar-cold-ram',
    title: {
      en: 'Cold Tab Resident Memory',
      'zh-CN': '冷 Tab 驻留内存'
    },
    desc: {
      en: 'Background idle tab memory footprint (Run 1 & Run 2: 0.511 MB)',
      'zh-CN': '后台闲置标签页内存占用（Run 1 / Run 2 均为 0.511 MB）'
    },
    inkivayaValue: 0.511,
    legacyValue: 3.541,
    inkivayaLabel: { en: '0.511 MB', 'zh-CN': '0.511 MB' },
    legacyLabel: { en: '3.541 MB', 'zh-CN': '3.541 MB' },
    gainBadge: { en: '6.93× less', 'zh-CN': '省 6.93×' },
    inkivayaPercent: 14.4,
    legacyPercent: 100,
    tone: 'accent'
  },
  {
    id: 'bar-git-drift',
    title: {
      en: 'Untouched-Paragraph Byte Drift',
      'zh-CN': '未编辑段落字节漂移'
    },
    desc: {
      en: 'Unintended changes on unedited paragraphs after save',
      'zh-CN': '保存时对未编辑段落产生的字节漂移计数'
    },
    inkivayaValue: 0,
    legacyValue: 1740,
    inkivayaLabel: { en: '0 (zero drift)', 'zh-CN': '0 处（零漂移）' },
    legacyLabel: { en: '1,740 count', 'zh-CN': '1,740 处' },
    gainBadge: { en: 'Clean diff', 'zh-CN': '零漂移' },
    inkivayaPercent: 0,
    legacyPercent: 100,
    tone: 'ok'
  }
]

export const SYSTEM_A_FULL_GATES: readonly BenchmarkGateRow[] = [
  {
    id: 'G1-typing-p50',
    scenario: {
      en: 'G1 Rich CJK typing tail latency p50 (500K/1M + 4K para)',
      'zh-CN': 'G1 打字尾延迟 p50（500K/1M + 4K 富中文长段）'
    },
    legacyMuya: '0.5 ms',
    inkivayaRun1: '0 ms',
    inkivayaRun2: '0.1 ms',
    threshold: '≤ 0.5 ms',
    gain: '5×+',
    status: 'PASS'
  },
  {
    id: 'G1-typing-p95',
    scenario: {
      en: 'G1 Rich CJK typing tail latency p95 (500K/1M + 4K para)',
      'zh-CN': 'G1 打字尾延迟 p95（500K/1M + 4K 富中文长段）'
    },
    legacyMuya: '0.8 ms',
    inkivayaRun1: '0.2 ms',
    inkivayaRun2: '0.2 ms',
    threshold: '≤ 1.5 ms',
    gain: '4×',
    status: 'PASS'
  },
  {
    id: 'G1-typing-p99',
    scenario: {
      en: 'G1 Rich CJK typing tail latency p99 (500K/1M + 4K para)',
      'zh-CN': 'G1 打字尾延迟 p99（500K/1M + 4K 富中文长段）'
    },
    legacyMuya: '2.3 ms',
    inkivayaRun1: '0.9 ms',
    inkivayaRun2: '1 ms',
    threshold: '≤ 2.5 ms',
    gain: '2.3×–2.56×',
    status: 'PASS'
  },
  {
    id: 'G1-typing-max',
    scenario: {
      en: 'G1 Rich CJK typing tail latency max (500K/1M + 4K para)',
      'zh-CN': 'G1 打字尾延迟 max（500K/1M + 4K 富中文长段）'
    },
    legacyMuya: '2.3 ms',
    inkivayaRun1: '0.9 ms',
    inkivayaRun2: '1 ms',
    threshold: '< 12 ms',
    gain: '2.3×–2.56×',
    status: 'PASS'
  },
  {
    id: 'G1-typing-over32ms',
    scenario: {
      en: 'G1 Typing spikes >32 ms',
      'zh-CN': 'G1 打字 >32 ms 尖峰计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G2a-editable-p95',
    scenario: {
      en: 'G2a Cold open to editable p95 (500K/1M)',
      'zh-CN': 'G2a 冷开至可编辑 p95（500K/1M）'
    },
    legacyMuya: '261.1 ms',
    inkivayaRun1: '16.1 ms',
    inkivayaRun2: '15.1 ms',
    threshold: '≤ 20 ms',
    gain: '16.22×–17.29×',
    status: 'PASS'
  },
  {
    id: 'G2a-editable-max',
    scenario: {
      en: 'G2a Cold open to editable max (500K/1M)',
      'zh-CN': 'G2a 冷开至可编辑 max（500K/1M）'
    },
    legacyMuya: '265.7 ms',
    inkivayaRun1: '20.5 ms',
    inkivayaRun2: '15.1 ms',
    threshold: '≤ 35 ms',
    gain: '12.96×–17.60×',
    status: 'PASS'
  },
  {
    id: 'G2b-mixed-8tab-p95',
    scenario: {
      en: 'G2b Mixed 8-tab cold switch p95 (500K/1M)',
      'zh-CN': 'G2b 混合 8-Tab 冷切 p95（500K/1M）'
    },
    legacyMuya: '255.8 ms',
    inkivayaRun1: '6.9 ms',
    inkivayaRun2: '6.9 ms',
    threshold: '≤ 16 ms',
    gain: '37.07×',
    status: 'PASS'
  },
  {
    id: 'G3-save-main-p95',
    scenario: {
      en: 'G3 Save snapshot main thread p95 (O(1) handoff)',
      'zh-CN': 'G3 保存快照主线程耗时 p95（O(1) 移交）'
    },
    legacyMuya: '1.5 ms',
    inkivayaRun1: '0.1 ms',
    inkivayaRun2: '0.1 ms',
    threshold: '≤ 2 ms',
    gain: '15×',
    status: 'PASS'
  },
  {
    id: 'G3-save-git-drift',
    scenario: {
      en: 'G3 Untouched-paragraph byte drift on save',
      'zh-CN': 'G3 未编辑段落字节漂移计数'
    },
    legacyMuya: '1,740 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '0 drift',
    status: 'PASS'
  },
  {
    id: 'G7-search-p95',
    scenario: {
      en: 'G7 Full-text search first-screen hit p95 (500K/1M)',
      'zh-CN': 'G7 文档内全文检索首屏命中 p95（500K/1M）'
    },
    legacyMuya: '7.3 ms',
    inkivayaRun1: '5.7 ms',
    inkivayaRun2: '5.8 ms',
    threshold: '≤ 8 ms',
    gain: '1.26×–1.28×',
    status: 'PASS'
  },
  {
    id: 'G4-scroll-min-fps',
    scenario: {
      en: 'G4 Sustained scroll min FPS (window4Fps)',
      'zh-CN': 'G4 极限持续滚动 min FPS（window4Fps）'
    },
    legacyMuya: '58.48 fps',
    inkivayaRun1: '58.91 fps',
    inkivayaRun2: '58.57 fps',
    threshold: '≥ 58 fps',
    gain: '1.00×–1.01×',
    status: 'PASS'
  },
  {
    id: 'G4-scroll-blank-frames',
    scenario: {
      en: 'G4 Scroll blank frames',
      'zh-CN': 'G4 滚动白屏帧计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G4-scroll-outline-drift',
    scenario: {
      en: 'G4 Scroll outline drift',
      'zh-CN': 'G4 滚动大纲漂移计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G4-scroll-consecutive-slow-pairs',
    scenario: {
      en: 'G4 Consecutive slow frame pairs (dt>17.5 ms ×2)',
      'zh-CN': 'G4 滚动连续慢帧对计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G4-scroll-hard-spikes',
    scenario: {
      en: 'G4 Single-frame hard spikes (dt>25 ms)',
      'zh-CN': 'G4 滚动单帧硬尖峰计数（dt>25 ms）'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G5-heap-delta-500k-mb',
    scenario: {
      en: 'G5 Single 500K V8 heap net delta',
      'zh-CN': 'G5 单开 500K V8 堆净增量'
    },
    legacyMuya: '0 MB',
    inkivayaRun1: '0 MB',
    inkivayaRun2: '0 MB',
    threshold: '≤ 18 MB',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G5-cold-tab-mb',
    scenario: {
      en: 'G5 Cold tab resident memory',
      'zh-CN': 'G5 冷 Tab 驻留内存上限'
    },
    legacyMuya: '3.541 MB',
    inkivayaRun1: '0.511 MB',
    inkivayaRun2: '0.511 MB',
    threshold: '< 2 MB',
    gain: '6.93× less',
    status: 'PASS'
  },
  {
    id: 'G6-ime-dropped-chars',
    scenario: {
      en: 'G6 Chinese IME dropped chars',
      'zh-CN': 'G6 中文 IME 吞字计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G6-ime-caret-drift',
    scenario: {
      en: 'G6 Chinese IME caret drift',
      'zh-CN': 'G6 中文 IME 光标漂移计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  },
  {
    id: 'G6-ime-ghost-chars',
    scenario: {
      en: 'G6 Chinese IME ghost chars',
      'zh-CN': 'G6 中文 IME 幽灵字符计数'
    },
    legacyMuya: '0 count',
    inkivayaRun1: '0 count',
    inkivayaRun2: '0 count',
    threshold: '= 0',
    gain: '—',
    status: 'PASS'
  }
]

export const SYSTEM_B_FAST_GATES: readonly CiFastGateRow[] = [
  { id: 'fast-document-first-screen-p95', shard: 'document', label: { en: '50K doc first-screen p95', 'zh-CN': '50K 文档首屏渲染 p95' }, observed: '35.52', unit: 'ms', status: 'PASS' },
  { id: 'fast-document-editable-p95', shard: 'document', label: { en: '50K doc editable p95', 'zh-CN': '50K 文档可编辑 p95' }, observed: '165.44', unit: 'ms', status: 'PASS' },
  { id: 'fast-input-p95', shard: 'document', label: { en: 'Input latency p95', 'zh-CN': '输入延迟 p95' }, observed: '2.10', unit: 'ms', status: 'PASS' },
  { id: 'fast-input-p99', shard: 'document', label: { en: 'Input latency p99', 'zh-CN': '输入延迟 p99' }, observed: '2.79', unit: 'ms', status: 'PASS' },
  { id: 'fast-input-max', shard: 'document', label: { en: 'Input latency max', 'zh-CN': '输入延迟 max' }, observed: '5.40', unit: 'ms', status: 'PASS' },
  { id: 'fast-document-scroll-fps-min', shard: 'document', label: { en: '50K scroll min FPS', 'zh-CN': '50K 滚动最低 FPS' }, observed: '59', unit: 'fps', status: 'PASS' },
  { id: 'fast-folder-search-first-batch-p95', shard: 'document', label: { en: 'Folder search first batch p95', 'zh-CN': '目录搜索首批命中 p95' }, observed: '108.01', unit: 'ms', status: 'PASS' },
  { id: 'fast-save-50k-p95', shard: 'document', label: { en: 'Save 50K p95', 'zh-CN': '50K 保存耗时 p95' }, observed: '16.97', unit: 'ms', status: 'PASS' },
  { id: 'fast-diagram-placeholder-p95', shard: 'diagram', label: { en: 'Diagram placeholder p95', 'zh-CN': '图表占位渲染 p95' }, observed: '21.66', unit: 'ms', status: 'PASS' },
  { id: 'fast-diagram-first-screen-sync-count', shard: 'diagram', label: { en: 'Diagram first-screen sync render', 'zh-CN': '图表首屏同步渲染计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-image-offscreen-request-count', shard: 'diagram', label: { en: 'Offscreen image requests', 'zh-CN': '离屏图片请求计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-image-offscreen-decode-count', shard: 'diagram', label: { en: 'Offscreen image decodes', 'zh-CN': '离屏图片解码计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-tabs-8-warm-switch-p95', shard: 'tabs', label: { en: '8-tab warm switch p95', 'zh-CN': '8-Tab 热切 p95' }, observed: '79.69', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-cold-switch-p95', shard: 'tabs', label: { en: '8-tab cold switch p95', 'zh-CN': '8-Tab 冷切 p95' }, observed: '75.06', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-switch-p95', shard: 'tabs', label: { en: '8-tab switch p95', 'zh-CN': '8-Tab 切换 p95' }, observed: '77.43', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-switch-p99', shard: 'tabs', label: { en: '8-tab switch p99', 'zh-CN': '8-Tab 切换 p99' }, observed: '79.53', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-freeze-count', shard: 'tabs', label: { en: '8-tab freeze count', 'zh-CN': '8-Tab 冻结计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-memory-heap-growth-50-max', shard: 'memory', label: { en: 'Heap growth ratio (50 ops max)', 'zh-CN': '50 次操作堆增长比上限' }, observed: '0.113', unit: 'ratio', status: 'PASS' },
  { id: 'fast-memory-heap-linear-growth-count', shard: 'memory', label: { en: 'Linear heap growth count', 'zh-CN': '堆线性增长计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-crash-count', shard: 'stability', label: { en: 'Process crashes', 'zh-CN': '进程崩溃计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-renderer-crash-count', shard: 'stability', label: { en: 'Renderer crashes', 'zh-CN': '渲染进程崩溃计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-oom-count', shard: 'stability', label: { en: 'OOM events', 'zh-CN': 'OOM 计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-cpu-runaway-count', shard: 'stability', label: { en: 'CPU runaway events', 'zh-CN': 'CPU 失控计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-renderer-hang-count', shard: 'stability', label: { en: 'Renderer hangs', 'zh-CN': '渲染进程卡死计数' }, observed: '0', unit: 'count', status: 'PASS' }
]
