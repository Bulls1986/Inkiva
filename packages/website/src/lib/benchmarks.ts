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

export interface V0161SpeedHighlight {
  id: string
  pr: string
  commit: string
  scope: Record<BenchmarkLocale, string>
  metric: Record<BenchmarkLocale, string>
  title: Record<BenchmarkLocale, string>
  body: Record<BenchmarkLocale, string>
}

export interface L0KernelGateRow {
  id: string
  label: Record<BenchmarkLocale, string>
  observed: string
  scope: Record<BenchmarkLocale, string>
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
 * System B: Remote Linux CI SwiftShader hard gate (run #50824065422, PR #570 HEAD 63ab707f).
 * Strictly isolated from System A (different OS, GPU backend, fixture scale, and runner class).
 */
export const SYSTEM_B_META = {
  id: 'system-b-linux-ci',
  suite: 'inkiva-desktop-fast-pr-smoke',
  runId: '50824065422',
  sourceCommit: '63ab707f',
  generatedAt: '2026-12-21T14:40:07.613Z',
  environment: 'Ubuntu 24.04 · Linux x64 · 16 GB CI host · Electron 45.6.1 · Node v24.19.0',
  graphicsBackend: 'swiftshader',
  shards: ['document', 'tabs', 'diagram', 'memory', 'stability'] as const,
  passed: 27,
  total: 27,
  save50kNote: {
    en: 'fast-save-50k-p95 (98.81 ms, < 100 ms gate) reflects two shared CI disk fsync spikes (155.6 ms, 202.4 ms); median p50 was 14.45 ms (p90: 24.09 ms) and diskless L0 G3 save-main p95 was 0.0011 ms.',
    'zh-CN': 'fast-save-50k-p95（98.81 ms，阈值 < 100 ms）受共享 CI 虚拟盘 2 次 fsync 尖刺（155.6 ms、202.4 ms）影响；中位数 p50 为 14.45 ms（p90：24.09 ms），无盘 L0 G3 save-main p95 为 0.0011 ms。'
  }
} as const

/**
 * v0.16.1 "Effortless Speed" core engineering upgrades (PR #566–#570, merged at develop@cc8ff6c0).
 * Each entry explicitly labels its own measurement scope (microbench, build artifact, snapshot,
 * CI L1, source bytes, or headless L0 kernel gate) and is never mixed into System A Electron A/B bars.
 */
export const V0161_SPEED_META = {
  version: '0.16.1',
  mergeCommit: 'cc8ff6c0',
  l0Suite: 'pnpm test:perf:kernel',
  l0Commit: '63ab707f',
  l0Passed: 13,
  l0Total: 13,
  l0DurationMs: 490.6,
  l0BudgetMs: 15000,
  kernelSourceBytes: 15849,
  kernelSourceBudgetBytes: 16384
} as const

export const V0161_SPEED_HIGHLIGHTS: readonly V0161SpeedHighlight[] = [
  {
    id: 'v0161-hot-paths',
    pr: '#566',
    commit: '233ddafe',
    scope: {
      en: 'Kernel microbench (median)',
      'zh-CN': '内核微基准（中位数）'
    },
    metric: {
      en: '146×–283× faster',
      'zh-CN': '提速 146×–283×'
    },
    title: {
      en: 'Hot-Path Algorithm Reduction (#566)',
      'zh-CN': '热点算法降阶（#566）'
    },
    body: {
      en: 'Replaced linear/quadratic scans with binary priority-range sorting (50k: 0.362 → 0.049 ms, 7.4×), viewport highlight pruning (50k single/dual: 146× / 223×), and a doubly-linked GFM emphasis list (10k: 6,570 → 23.2 ms, 283×).',
      'zh-CN': '消除搜索优先段排序（50k：0.362 → 0.049 ms，7.4×）、视口高亮裁剪（50k 单/双段：146× / 223×）与 GFM 强调解析双向链表（10k：6,570 → 23.2 ms，283×）的二次/线性热点。'
    }
  },
  {
    id: 'v0161-startup-slim',
    pr: '#567',
    commit: '1f4b68cf',
    scope: {
      en: 'Build artifact measurement',
      'zh-CN': '构建产物实测'
    },
    metric: {
      en: 'CSS -61.2% · gzip -55.8%',
      'zh-CN': 'CSS -61.2% · gzip -55.8%'
    },
    title: {
      en: 'First-Screen CSS Slimming & Lazy IPC (#567)',
      'zh-CN': '首屏 CSS 瘦身与延迟 IPC（#567）'
    },
    body: {
      en: 'Moved Element Plus styles into @layer element-plus, shrinking entry CSS from 236.12 KB to 91.68 KB raw (-61.2%) and 32.65 KB to 14.42 KB gzip (-55.8%), alongside 42/43 deferred main-process IPC lazy proxies.',
      'zh-CN': '入口 CSS 体积 raw 236.12 KB → 91.68 KB（-61.2%）、gzip 32.65 KB → 14.42 KB（-55.8%），并引入 @layer element-plus 防暗色反转与 42/43 主进程延迟 IPC 懒代理。'
    }
  },
  {
    id: 'v0161-btree-memory',
    pr: '#569',
    commit: 'c295be35',
    scope: {
      en: 'Microbench & heap snapshot',
      'zh-CN': '微基准与内存快照实测'
    },
    metric: {
      en: '62×–109× · 1.0886 MB',
      'zh-CN': '62×–109× · 1.0886 MB'
    },
    title: {
      en: 'B-Tree Block Index & Cold Tab Footprint (#569)',
      'zh-CN': 'B-Tree 块索引与冷 Tab 内存（#569）'
    },
    body: {
      en: 'Upgraded BlockIndexTree to a B-Tree with incremental OutlineIndex.patchRange: 20k-block head insert/delete sped up 62×–109× (109× / 104×; 62× / 80× with outline). A 1M-char (15,374-block) cold tab stays at 1.0886 MB (< 1.2 MB).',
      'zh-CN': 'BlockIndexTree 升级 B-Tree 并引入 OutlineIndex.patchRange：20k 块头部增删提速 62×–109×（纯索引 109×/104×，含大纲 62×/80×）；1M 字符（15,374 块）冷 Tab 驻留 1.0886 MB（< 1.2 MB）。'
    }
  },
  {
    id: 'v0161-zero-jank-media',
    pr: '#568',
    commit: '3b558374',
    scope: {
      en: 'CI L1 (Run 50824065422)',
      'zh-CN': 'CI L1 实测（Run 50824065422）'
    },
    metric: {
      en: '0 offscreen · 120ms',
      'zh-CN': '离屏 0 请求 · 120ms'
    },
    title: {
      en: 'Zero-Jank Media & Diagram Anchoring (#568)',
      'zh-CN': '图文与图表零跳动占位（#568）'
    },
    body: {
      en: 'Local 5-format header pre-read, 4-layer remote image sizing (Range <= 32KB + remoteImageGuard), diagram height LRU, and 120ms scroll-idle anchor compensation. CI L1 verified 0 offscreen requests, 0 decodes, 0 sync renders (placeholder p95: 23.10 ms).',
      'zh-CN': '本地 5 格式头预读 + 网络图四层防跳动（Range <= 32KB 与 remoteImageGuard）+ 图表高度 LRU + 120ms 滚停防抖锚定；CI L1 离屏图片请求 = 0、解码 = 0、首屏同步渲染 = 0（占位 p95：23.10 ms）。'
    }
  },
  {
    id: 'v0161-zero-load-plugins',
    pr: '#570',
    commit: 'cc8ff6c0',
    scope: {
      en: 'Source bytes & unit tests',
      'zh-CN': '源码字节实测与单测'
    },
    metric: {
      en: '0 load · 15,849 B',
      'zh-CN': '冷启 0 加载 · 15,849 B'
    },
    title: {
      en: 'Zero-Load Plugin Registry & Idle Disposal (#570)',
      'zh-CN': '全品类插件默认 0 加载（#570）'
    },
    body: {
      en: 'Added @inkiva/kernel LazyPluginRegistry so the first 5 heavy built-in plugins stay unloaded at startup (active = 0), auto-wake on demand, and dispose when idle (protected by isBusy). Kernel source is 15,849 B (< 16,384 B, 535 B headroom).',
      'zh-CN': '@inkiva/kernel 新增 LazyPluginRegistry，首批 5 重型内置插件冷启 active = 0、按需自动唤醒、闲置自动释放（活跃态受 isBusy 保护）；内核源码 15,849 B（< 16,384 B，余量 535 B）。'
    }
  },
  {
    id: 'v0161-three-tier-gates',
    pr: 'L0/L1/L2',
    commit: '63ab707f',
    scope: {
      en: 'Automated hard gates',
      'zh-CN': '自动化硬门禁体系'
    },
    metric: {
      en: 'L0 13/13 · L1 27/27',
      'zh-CN': 'L0 13/13 · L1 27/27'
    },
    title: {
      en: 'L0 / L1 / L2 Three-Tier Performance Gates',
      'zh-CN': 'L0 / L1 / L2 三层性能硬门禁'
    },
    body: {
      en: 'Added headless L0 kernel gate (13/13 PASS in 490.6 ms / 15,000 ms budget), expanded L1 PR fast gate to 27/27 with scroll p10, byte-drift, and cold-tab probes, and upgraded L2 release gate to Inkivaya tier with 4 new hard probes.',
      'zh-CN': '新增无头 L0 内核门禁（13/13 PASS，耗时 490.6 ms / 预算 15,000 ms）；L1 PR 快检扩至 27/27（新增滚动 p10、字节漂移与冷 Tab 探针）；L2 发版门禁升级至 Inkivaya 档位并新增 4 项硬探针。'
    }
  }
]

export const V0161_L0_KERNEL_GATES: readonly L0KernelGateRow[] = [
  {
    id: 'G1-typing',
    label: { en: 'Typing latency (p50 / p95 / p99 / max)', 'zh-CN': '打字延迟（p50 / p95 / p99 / max）' },
    observed: '0.0066 / 0.0468 / 0.0765 / 0.4081 ms (over32ms = 0)',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  },
  {
    id: 'G2a-editable',
    label: { en: 'Open to editable (p95 / max)', 'zh-CN': '打开至可编辑（p95 / max）' },
    observed: '1.9284 / 2.2473 ms',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  },
  {
    id: 'G2b-mixed-8tab',
    label: { en: 'Mixed 8-tab switch (p95)', 'zh-CN': '混合 8-Tab 切换（p95）' },
    observed: '0.0096 ms',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  },
  {
    id: 'G3-save-main',
    label: { en: 'Save snapshot main thread (p95 / byteDrift)', 'zh-CN': '保存主线程耗时（p95 / 字节漂移）' },
    observed: '0.0011 ms / byteDrift = 0',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  },
  {
    id: 'G7-search',
    label: { en: 'Full-text search (p95)', 'zh-CN': '文档内全文检索（p95）' },
    observed: '3.4083 ms',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  },
  {
    id: 'G5-cold-tab',
    label: { en: 'Cold tab footprint (L0 fixture; 1M fixture: 1.0886 MB)', 'zh-CN': '冷 Tab 驻留（L0 夹具；1M 夹具：1.0886 MB）' },
    observed: '0.6605 MB',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  },
  {
    id: 'L0-incremental-full-dom-rebuild',
    label: { en: 'Incremental edit full DOM rebuild count', 'zh-CN': '增量编辑全量 DOM 重建计数' },
    observed: '0',
    scope: { en: 'Headless L0', 'zh-CN': '无头 L0 内核' },
    status: 'PASS'
  }
]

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
  { id: 'fast-document-first-screen-p95', shard: 'document', label: { en: '50K doc first-screen p95', 'zh-CN': '50K 文档首屏渲染 p95' }, observed: '28.33', unit: 'ms', status: 'PASS' },
  { id: 'fast-document-editable-p95', shard: 'document', label: { en: '50K doc editable p95', 'zh-CN': '50K 文档可编辑 p95' }, observed: '95.60', unit: 'ms', status: 'PASS' },
  { id: 'fast-input-p95', shard: 'document', label: { en: 'Input latency p95', 'zh-CN': '输入延迟 p95' }, observed: '2.10', unit: 'ms', status: 'PASS' },
  { id: 'fast-input-p99', shard: 'document', label: { en: 'Input latency p99', 'zh-CN': '输入延迟 p99' }, observed: '2.40', unit: 'ms', status: 'PASS' },
  { id: 'fast-input-max', shard: 'document', label: { en: 'Input latency max', 'zh-CN': '输入延迟 max' }, observed: '3.20', unit: 'ms', status: 'PASS' },
  { id: 'fast-document-scroll-fps-p10', shard: 'document', label: { en: '50K scroll p10 FPS (>= 55 fps)', 'zh-CN': '50K 滚动 p10 FPS（>= 55 fps）' }, observed: '59.9', unit: 'fps', status: 'PASS' },
  { id: 'fast-document-scroll-fps-min', shard: 'document', label: { en: '50K scroll min FPS', 'zh-CN': '50K 滚动最低 FPS' }, observed: '59', unit: 'fps', status: 'PASS' },
  { id: 'fast-folder-search-first-batch-p95', shard: 'document', label: { en: 'Folder search first batch p95', 'zh-CN': '目录搜索首批命中 p95' }, observed: '117.04', unit: 'ms', status: 'PASS' },
  { id: 'fast-save-50k-p95', shard: 'document', label: { en: 'Save 50K p95 (p50: 14.45 ms; 2× CI fsync spikes)', 'zh-CN': '50K 保存耗时 p95（p50：14.45 ms；2 次 CI fsync 尖刺）' }, observed: '98.81', unit: 'ms', status: 'PASS' },
  { id: 'fast-save-unchanged-byte-drift-count', shard: 'document', label: { en: 'Save unchanged byte drift (= 0, hard)', 'zh-CN': '保存未编辑段落字节漂移（= 0，硬门禁）' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-diagram-placeholder-p95', shard: 'diagram', label: { en: 'Diagram placeholder p95', 'zh-CN': '图表占位渲染 p95' }, observed: '23.10', unit: 'ms', status: 'PASS' },
  { id: 'fast-diagram-first-screen-sync-count', shard: 'diagram', label: { en: 'Diagram first-screen sync render', 'zh-CN': '图表首屏同步渲染计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-image-offscreen-request-count', shard: 'diagram', label: { en: 'Offscreen image requests', 'zh-CN': '离屏图片请求计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-image-offscreen-decode-count', shard: 'diagram', label: { en: 'Offscreen image decodes', 'zh-CN': '离屏图片解码计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-tabs-8-warm-switch-p95', shard: 'tabs', label: { en: '8-tab warm switch p95', 'zh-CN': '8-Tab 热切 p95' }, observed: '72.03', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-cold-switch-p95', shard: 'tabs', label: { en: '8-tab cold switch p95', 'zh-CN': '8-Tab 冷切 p95' }, observed: '77.08', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-switch-p95', shard: 'tabs', label: { en: '8-tab switch p95', 'zh-CN': '8-Tab 切换 p95' }, observed: '77.40', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-switch-p99', shard: 'tabs', label: { en: '8-tab switch p99', 'zh-CN': '8-Tab 切换 p99' }, observed: '100.59', unit: 'ms', status: 'PASS' },
  { id: 'fast-tabs-8-freeze-count', shard: 'tabs', label: { en: '8-tab freeze count', 'zh-CN': '8-Tab 冻结计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-memory-heap-growth-50-max', shard: 'memory', label: { en: 'Heap growth ratio (50 ops max)', 'zh-CN': '50 次操作堆增长比上限' }, observed: '0.059', unit: 'ratio', status: 'PASS' },
  { id: 'fast-memory-heap-linear-growth-count', shard: 'memory', label: { en: 'Linear heap growth count', 'zh-CN': '堆线性增长计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-memory-cold-tab-bytes-max', shard: 'memory', label: { en: 'Cold tab resident bytes max (< 2 MB, observe)', 'zh-CN': '冷 Tab 驻留字节上限（< 2 MB，观测）' }, observed: '38,048', unit: 'B (37.16 KB)', status: 'PASS' },
  { id: 'fast-stability-crash-count', shard: 'stability', label: { en: 'Process crashes', 'zh-CN': '进程崩溃计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-renderer-crash-count', shard: 'stability', label: { en: 'Renderer crashes', 'zh-CN': '渲染进程崩溃计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-oom-count', shard: 'stability', label: { en: 'OOM events', 'zh-CN': 'OOM 计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-cpu-runaway-count', shard: 'stability', label: { en: 'CPU runaway events', 'zh-CN': 'CPU 失控计数' }, observed: '0', unit: 'count', status: 'PASS' },
  { id: 'fast-stability-renderer-hang-count', shard: 'stability', label: { en: 'Renderer hangs', 'zh-CN': '渲染进程卡死计数' }, observed: '0', unit: 'count', status: 'PASS' }
]
