'use client'

import Link from 'next/link'
import { useState, type KeyboardEvent } from 'react'
import {
  M4_SUPPLEMENTARY_RECORD,
  SYSTEM_A_BAR_METRICS,
  SYSTEM_A_META,
  SYSTEM_A_SUMMARY_KPIS,
  type BenchmarkLocale
} from '@/lib/benchmarks'

type DisplayMode = 'bars' | 'table'

export interface PerformanceSectionProps {
  locale: BenchmarkLocale
  surface?: 'ink' | 'paper'
  showBenchmarksLink?: boolean
}

const SECTION_COPY = {
  en: {
    kicker: 'INKIVAYA ENGINE · MEASURED BENCHMARKS',
    title: 'Built in-house. Proven on real workloads.',
    subtitle:
      'v0.16.1 performance upgrades: faster cold start, smoother million-character editing, zero-jank media scrolling, and zero-load plugins—guarded by L0/L1/L2 performance gates. Bars below compare Inkivaya vs. legacy Muya on System A.',
    legacyLabel: 'Legacy Muya',
    chartTitle: 'Inkivaya vs. Legacy Engine (Muya) Core Benchmarks',
    chartSub:
      'Every bar starts at zero (shorter is faster / lighter). Switch to the full table to inspect exact Run 1 / Run 2 values.',
    tabBars: 'Bar Chart',
    tabTable: 'Data Table',
    tabsAria: 'Benchmark display mode',
    legendNew: 'Inkivaya engine (lower is better)',
    legendOld: 'Legacy engine baseline (Muya, 2026-12-20)',
    tagOld: 'Legacy',
    thMetric: 'Benchmark',
    thInkivaya: 'Inkivaya',
    thLegacy: 'Legacy Muya',
    thDelta: 'Measured Gain',
    tblCaption: 'Inkivaya vs. Legacy Muya core performance comparison (System A: macOS Apple M5 Pro, Electron)',
    tableRows: [
      { label: '8-Tab Cold Switch (500K/1M p95)', inkivaya: '6.9 ms', legacy: '255.8 ms', gain: '37.07×' },
      { label: '500K/1M Cold Open to Editable (p95)', inkivaya: '16.1 ms (R2: 15.1 ms)', legacy: '261.1 ms', gain: '16.22×–17.29×' },
      { label: 'Rich CJK Typing Latency (p95 / p99)', inkivaya: '0.2 ms / 0.9 ms', legacy: '0.8 ms / 2.3 ms', gain: 'p95 4×' },
      { label: 'Save Main Thread (p95)', inkivaya: '0.1 ms', legacy: '1.5 ms', gain: '15×' },
      { label: 'Untouched-Paragraph Byte Drift', inkivaya: '0 count', legacy: '1,740 count', gain: '0 drift', ok: true },
      { label: 'Cold Tab Resident Memory', inkivaya: '0.511 MB', legacy: '3.541 MB', gain: '6.93× less' },
      { label: 'Full-Text Search First Hit (p95)', inkivaya: '5.7 ms (R2: 5.8 ms)', legacy: '7.3 ms', gain: '1.26×–1.28×' },
      { label: '5.24 MB Mega-Document E2E (M4 prior)', inkivaya: '1.72× faster', legacy: '1.00×', gain: '1.72×' },
      { label: '30-Min Soak Test (M4 prior)', inkivaya: '0 crashes', legacy: '—', gain: 'PASS', ok: true },
      { label: 'CommonMark 0.31.2 / GFM 0.29 (M4 prior)', inkivaya: '99.23% / 96.43%', legacy: '—', gain: 'Spec-aligned' },
      { label: 'macOS Delta Updates (schema v2)', inkivaya: '~9–10 MB (~92% smaller)', legacy: 'Full package', gain: '-92%' }
    ],
    c1Kicker: 'KERNEL SPEED & GIT-SAFE SAVING',
    c1Title: 'Edit one line. Diff one line.',
    c1Desc:
      'Incremental block serialization keeps main-thread save at 0.1 ms (15× faster than Muya) with 0 untouched-paragraph byte drift. Diagram is illustrative.',
    c1Zero: '0 drift',
    c1Unit: 'count',
    c1SampleNote: 'Illustrative diff example',
    c2Kicker: 'LIGHTER START & ZERO-JANK SCROLL',
    c2Title: 'Slim start. Steady long docs.',
    c2Desc:
      'First-screen CSS cut by -61.2% with deferred IPC proxies, 1M-char cold tab at 1.0886 MB, and zero-jank image/diagram placeholders with 120ms scroll-idle stabilization.',
    c2m1: 'First-screen CSS (raw / gzip)',
    c2m1Val: '-61.2% / -55.8%',
    c2m2: '1M cold tab / 5.24 MB (M4)',
    c2m2Val: '1.0886 MB / 1.72×',
    c2m3: 'Rich CJK typing (Run 1)',
    c2m3Val: 'p95 0.2 ms / p99 0.9 ms',
    c3Kicker: 'ZERO-LOAD PLUGINS & GATES',
    c3Title: 'On-demand & three-tier gated.',
    c3Desc:
      'All plugins start at 0 load—auto-waking on use and releasing when idle—backed by L0 kernel (13/13), L1 PR (27/27), and L2 release gates plus CommonMark/GFM compliance.',
    c3m3: 'Plugins / macOS delta',
    c3ZeroLoad: '0 load',
    microbenchHead: 'KERNEL MICROBENCHMARKS · v0.16.1',
    microbenchAria: 'Kernel microbenchmarks for v0.16.1',
    microbenchItems: [
      { value: '283×', label: 'GFM emphasis parsing', scope: '(10k chars)' },
      { value: '146×–223×', label: 'Viewport highlight clipping', scope: '(50k lines)' },
      { value: '62×–109×', label: 'B-Tree head insert/delete', scope: '(20k blocks)' }
    ],
    microbenchFoot:
      'Isolated algorithmic hot-path benchmarks—not whole-app speedups. Built to eliminate latency spikes on long documents.',
    microbenchLink: 'Inspect methodology & L0 gates →',
    methodNote:
      'Methodology: System A bars compare Inkivaya vs. legacy Muya on identical fixtures (no unmeasured third-party scores); v0.16.1 microbench, build, and L0/L1 scopes are isolated on /benchmarks.',
    methodLink: 'See full 21/21, 27/27 & L0 13/13 benchmarks →'
  },
  'zh-CN': {
    kicker: 'INKIVAYA 自研内核 · 实测基准',
    title: '自研引擎，实测见真章。',
    subtitle:
      'v0.16.1 性能实测升级：冷启动首屏、百万字编辑、图文滚读与插件按需加载全面提速，由 L0/L1/L2 三层性能门禁持续守护。以下柱状图保持体系 A（Inkivaya vs 旧核 Muya）同口径实测。',
    legacyLabel: '旧核 Muya',
    chartTitle: 'Inkivaya vs 旧核（Muya）核心指标实测对比',
    chartSub: '所有条形图均从 0 起步（越短越快 / 越省），可切换至数据表核对 Run 1 / Run 2 原始值。',
    tabBars: '条形图',
    tabTable: '数据表',
    tabsAria: '基准展示模式',
    legendNew: 'Inkivaya 自研内核（越短越好）',
    legendOld: '旧核基线（Muya，2026-12-20）',
    tagOld: '旧核',
    thMetric: '测试项',
    thInkivaya: 'Inkivaya',
    thLegacy: '旧核 Muya',
    thDelta: '实测提升',
    tblCaption: 'Inkivaya 与旧核 Muya 核心性能对比（体系 A：macOS Apple M5 Pro，Electron）',
    tableRows: [
      { label: '8-Tab 冷切（500K/1M p95）', inkivaya: '6.9 ms', legacy: '255.8 ms', gain: '37.07×' },
      { label: '500K/1M 冷开至可编辑（p95）', inkivaya: '16.1 ms（R2：15.1 ms）', legacy: '261.1 ms', gain: '16.22×–17.29×' },
      { label: '富中文打字延迟（p95 / p99）', inkivaya: '0.2 ms / 0.9 ms', legacy: '0.8 ms / 2.3 ms', gain: 'p95 4×' },
      { label: '保存主线程耗时（p95）', inkivaya: '0.1 ms', legacy: '1.5 ms', gain: '15×' },
      { label: '未编辑段落字节漂移', inkivaya: '0 处', legacy: '1,740 处', gain: '零漂移', ok: true },
      { label: '冷 Tab 驻留内存', inkivaya: '0.511 MB', legacy: '3.541 MB', gain: '省 6.93×' },
      { label: '全文检索首屏命中（p95）', inkivaya: '5.7 ms（R2：5.8 ms）', legacy: '7.3 ms', gain: '1.26×–1.28×' },
      { label: '5.24 MB 超大文档（M4 历史记录）', inkivaya: '提速 1.72×', legacy: '1.00×', gain: '1.72×' },
      { label: '30 分钟长稳压测（M4 历史记录）', inkivaya: '0 崩溃', legacy: '—', gain: 'PASS', ok: true },
      { label: 'CommonMark 0.31.2 / GFM 0.29（M4）', inkivaya: '99.23% / 96.43%', legacy: '—', gain: '高保真合规' },
      { label: 'macOS 增量更新（schema v2）', inkivaya: '~9–10 MB（省 ~92%）', legacy: '全量安装包', gain: '-92%' }
    ],
    c1Kicker: '极速内核与零漂移',
    c1Title: '未编辑段落，0 处字节漂移。',
    c1Desc:
      '增量块级序列化将保存主线程压至 0.1 ms（较旧核快 15×），未编辑段落保持 0 处字节漂移。下方为视觉示意。',
    c1Zero: '0 处漂移',
    c1Unit: '处',
    c1SampleNote: '示意对比窗口',
    c2Kicker: '轻装启动与顺滑长文',
    c2Title: '轻装启程，长文不跳行。',
    c2Desc: '首屏 CSS 瘦身 -61.2% 并延迟加载非关键 IPC；1M 字符冷 Tab 驻留低至 1.0886 MB；本地/网络图与图表零跳动占位 + 120ms 滚停防抖。',
    c2m1: '首屏 CSS（raw / gzip）',
    c2m1Val: '-61.2% / -55.8%',
    c2m2: '1M 冷 Tab / 5.24 MB（M4）',
    c2m2Val: '1.0886 MB / 1.72×',
    c2m3: '富中文打字延迟（Run 1）',
    c2m3Val: 'p95 0.2 ms / p99 0.9 ms',
    c3Kicker: '按需插件与三层门禁',
    c3Title: '零加载进化，门禁守护。',
    c3Desc:
      '全品类插件默认 0 加载、用时自动唤醒、闲置自动释放；配合 L0（13/13）、L1（27/27）、L2 三层硬门禁及 CommonMark/GFM 标准合规。',
    c3m3: '插件冷启 / 增量省流',
    c3ZeroLoad: '0 加载',
    microbenchHead: '内核微基准 · v0.16.1',
    microbenchAria: 'v0.16.1 内核微基准',
    microbenchItems: [
      { value: '283×', label: 'GFM 强调解析', scope: '（10k 字符）' },
      { value: '146×–223×', label: '视口高亮裁剪', scope: '（50k 行）' },
      { value: '62×–109×', label: 'B-Tree 头部增删', scope: '（20k 块）' }
    ],
    microbenchFoot:
      '以上为隔离的算法热路径微基准（非整机体感倍率），用于消除超长文档编辑时的延迟长尾。',
    microbenchLink: '查看复现口径与 L0 门禁 →',
    methodNote:
      '数据口径：柱状图保持体系 A（Inkivaya vs 旧核 Muya）同机实测；v0.16.1 微基准、构建产物与 L0/L1 数据已在基准页分口径独立展示，不混入竞品跑分。',
    methodLink: '查看完整 21/21、27/27 与 L0 13/13 基准 →'
  }
} as const

export default function PerformanceSection({
  locale,
  surface = 'ink',
  showBenchmarksLink = true
}: PerformanceSectionProps) {
  const [displayMode, setDisplayMode] = useState<DisplayMode>('bars')
  const copy = SECTION_COPY[locale]
  const isChinese = locale === 'zh-CN'
  const benchmarksHref = isChinese ? '/zh-CN/benchmarks/' : '/benchmarks/'
  const microbenchHref = showBenchmarksLink
    ? `${benchmarksHref}#v0161-effortless-speed`
    : '#v0161-effortless-speed'

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      setDisplayMode((current) => (current === 'bars' ? 'table' : 'bars'))
    }
  }

  return (
    <section
      className="perf-section"
      data-surface={surface}
      id="performance"
      aria-labelledby="perf-heading"
    >
      <div className="quiet-wrap">
        <div className="perf-header">
          <div>
            <div className="perf-kicker">
              <span className="perf-kicker-dot" aria-hidden="true" />
              <span>{copy.kicker}</span>
            </div>
            <h2 id="perf-heading">{copy.title}</h2>
          </div>
          <p className="perf-header-sub">{copy.subtitle}</p>
        </div>

        {/* A. 4-Card KPI Strip */}
        <div className="perf-kpi-grid" role="list" aria-label={isChinese ? '核心性能指标' : 'Key performance metrics'}>
          {SYSTEM_A_SUMMARY_KPIS.map((kpi) => (
            <article
              key={kpi.id}
              className={`perf-kpi-card${kpi.hero ? ' is-hero' : ''}`}
              role="listitem"
            >
              <div className="perf-kpi-top">
                <span className="perf-kpi-index">{kpi.index}</span>
                <span className={`perf-kpi-badge${kpi.badgeTone === 'ok' ? ' is-ok' : ''}`}>
                  {kpi.badge}
                </span>
              </div>
              <div className="perf-kpi-value">
                {kpi.value}
                <small>{kpi.unit[locale]}</small>
              </div>
              <div className="perf-kpi-title">{kpi.title[locale]}</div>
              <div className="perf-kpi-compare">
                <span>{copy.legacyLabel}</span>
                <strong>{kpi.legacyValue[locale]}</strong>
              </div>
            </article>
          ))}
        </div>

        {/* B. Interactive Benchmark Comparison Panel (Zero-Based Bars + Accessible Table) */}
        <div className="perf-panel" aria-labelledby="perf-panel-heading">
          <div className="perf-panel-head">
            <div className="perf-panel-title">
              <h3 id="perf-panel-heading">{copy.chartTitle}</h3>
              <p>{copy.chartSub}</p>
            </div>
            <div className="perf-seg-control" role="tablist" aria-label={copy.tabsAria}>
              <button
                type="button"
                id="perf-tab-bars"
                role="tab"
                aria-selected={displayMode === 'bars'}
                tabIndex={displayMode === 'bars' ? 0 : -1}
                className={displayMode === 'bars' ? 'is-active' : undefined}
                onClick={() => setDisplayMode('bars')}
                onKeyDown={handleTabKeyDown}
              >
                {copy.tabBars}
              </button>
              <button
                type="button"
                id="perf-tab-table"
                role="tab"
                aria-selected={displayMode === 'table'}
                tabIndex={displayMode === 'table' ? 0 : -1}
                className={displayMode === 'table' ? 'is-active' : undefined}
                onClick={() => setDisplayMode('table')}
                onKeyDown={handleTabKeyDown}
              >
                {copy.tabTable}
              </button>
            </div>
          </div>

          <div
            role="tabpanel"
            aria-labelledby="perf-tab-bars"
            hidden={displayMode !== 'bars'}
            tabIndex={displayMode === 'bars' ? 0 : undefined}
          >
            <div className="perf-legend-row">
              <span className="perf-legend-item">
                <i className="perf-legend-swatch" aria-hidden="true" />
                <span>{copy.legendNew}</span>
              </span>
              <span className="perf-legend-item">
                <i className="perf-legend-swatch is-legacy" aria-hidden="true" />
                <span>{copy.legendOld}</span>
              </span>
            </div>

            <div className="perf-bar-list">
              {SYSTEM_A_BAR_METRICS.map((row) => (
                <div key={row.id} className="perf-bar-row">
                  <div className="perf-bar-meta">
                    <strong>{row.title[locale]}</strong>
                    <span>{row.desc[locale]}</span>
                  </div>
                  <div className="perf-bar-tracks">
                    <div className="perf-bar-line">
                      <span className="perf-bar-tag is-new">Inkivaya</span>
                      <div className="perf-bar-rail">
                        <div
                          className={`perf-bar-fill is-new${row.tone === 'ok' ? ' is-ok' : ''}`}
                          style={{ width: `${row.inkivayaPercent}%` }}
                        />
                        <span className={`perf-bar-val${row.tone === 'ok' ? ' is-ok' : ''}`}>
                          {row.inkivayaLabel[locale]}
                        </span>
                      </div>
                    </div>
                    <div className="perf-bar-line">
                      <span className="perf-bar-tag">{copy.tagOld}</span>
                      <div className="perf-bar-rail">
                        <div
                          className="perf-bar-fill is-legacy"
                          style={{ width: `${row.legacyPercent}%` }}
                        />
                        <span className="perf-bar-val is-legacy">{row.legacyLabel[locale]}</span>
                      </div>
                    </div>
                  </div>
                  <span className={`perf-bar-mult${row.tone === 'ok' ? ' is-ok' : ''}`}>
                    {row.gainBadge[locale]}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div
            role="tabpanel"
            aria-labelledby="perf-tab-table"
            hidden={displayMode !== 'table'}
          >
            <div
              className="perf-table-scroll"
              tabIndex={0}
              role="region"
              aria-labelledby="perf-panel-table-caption"
            >
              <table className="perf-table">
                <caption id="perf-panel-table-caption" className="perf-sr-only">
                  {copy.tblCaption}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{copy.thMetric}</th>
                    <th scope="col">{copy.thInkivaya}</th>
                    <th scope="col">{copy.thLegacy}</th>
                    <th scope="col">{copy.thDelta}</th>
                  </tr>
                </thead>
                <tbody>
                  {copy.tableRows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      <td className={`is-num ${'ok' in row && row.ok ? 'is-ok' : 'is-accent'}`}>
                        {row.inkivaya}
                      </td>
                      <td className="is-num">{row.legacy}</td>
                      <td className={`is-num ${'ok' in row && row.ok ? 'is-ok' : 'is-accent'}`}>
                        {row.gain}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* B2. Secondary Kernel Microbenchmarks Strip (v0.16.1) */}
        <div className="perf-microbench-strip" aria-label={copy.microbenchAria}>
          <span className="perf-microbench-head">{copy.microbenchHead}</span>
          <div className="perf-microbench-grid" role="list">
            {copy.microbenchItems.map((item) => (
              <div key={item.value} className="perf-microbench-item" role="listitem">
                <span className="perf-microbench-val">{item.value}</span>
                <span className="perf-microbench-label">
                  {item.label} <span className="perf-microbench-scope">{item.scope}</span>
                </span>
              </div>
            ))}
          </div>
          <div className="perf-microbench-foot">
            <span>{copy.microbenchFoot}</span>
            <Link href={microbenchHref}>{copy.microbenchLink}</Link>
          </div>
        </div>

        {/* C. Three Pain-Point Highlight Cards */}
        <div className="perf-highlight-grid">
          <article className="perf-hl-card">
            <span className="perf-hl-kicker">{copy.c1Kicker}</span>
            <h3>{copy.c1Title}</h3>
            <p>{copy.c1Desc}</p>
            <div className="perf-diff-compare" aria-label={copy.c1SampleNote}>
              <div className="perf-diff-box is-legacy">
                <div className="perf-diff-head">
                  <span>{copy.tagOld}</span>
                  <span>
                    1,740 {copy.c1Unit}
                  </span>
                </div>
                <div className="perf-diff-lines">
                  <span className="is-del">- * list item</span>
                  <span className="is-add">+ - list item</span>
                  <span className="is-del">- | a | b |</span>
                  <span className="is-add">+ | a   | b   |</span>
                  <span>… +1,738 lines</span>
                </div>
              </div>
              <div className="perf-diff-box is-inkivaya">
                <div className="perf-diff-head">
                  <span>Inkivaya</span>
                  <span>{copy.c1Zero}</span>
                </div>
                <div className="perf-diff-lines">
                  <span>  * list item</span>
                  <span>  | a | b |</span>
                  <span className="is-del">- old typo</span>
                  <span className="is-add">+ fixed line</span>
                  <span>  (untouched)</span>
                </div>
              </div>
            </div>
          </article>

          <article className="perf-hl-card">
            <span className="perf-hl-kicker">{copy.c2Kicker}</span>
            <h3>{copy.c2Title}</h3>
            <p>{copy.c2Desc}</p>
            <div className="perf-mini-list">
              <div className="perf-mini-stat">
                <span>{copy.c2m1}</span>
                <strong className="is-accent">{copy.c2m1Val}</strong>
              </div>
              <div className="perf-mini-stat">
                <span>{copy.c2m2}</span>
                <strong className="is-accent">{copy.c2m2Val}</strong>
              </div>
              <div className="perf-mini-stat">
                <span>{copy.c2m3}</span>
                <strong className="is-ok">{copy.c2m3Val}</strong>
              </div>
            </div>
          </article>

          <article className="perf-hl-card">
            <span className="perf-hl-kicker">{copy.c3Kicker}</span>
            <h3>{copy.c3Title}</h3>
            <p>{copy.c3Desc}</p>
            <div className="perf-mini-list">
              <div className="perf-meter">
                <div className="perf-meter-label">
                  <span>CommonMark {M4_SUPPLEMENTARY_RECORD.commonMarkVersion}</span>
                  <strong>{M4_SUPPLEMENTARY_RECORD.commonMarkPercent}</strong>
                </div>
                <div className="perf-meter-rail" aria-hidden="true">
                  <div
                    className="perf-meter-fill"
                    style={{ width: M4_SUPPLEMENTARY_RECORD.commonMarkPercent }}
                  />
                </div>
              </div>
              <div className="perf-meter">
                <div className="perf-meter-label">
                  <span>GFM {M4_SUPPLEMENTARY_RECORD.gfmVersion}</span>
                  <strong>{M4_SUPPLEMENTARY_RECORD.gfmPercent}</strong>
                </div>
                <div className="perf-meter-rail" aria-hidden="true">
                  <div
                    className="perf-meter-fill"
                    style={{ width: M4_SUPPLEMENTARY_RECORD.gfmPercent }}
                  />
                </div>
              </div>
              <div className="perf-mini-stat">
                <span>{copy.c3m3}</span>
                <strong className="is-ok">
                  {copy.c3ZeroLoad} · {M4_SUPPLEMENTARY_RECORD.macDeltaSavings}
                </strong>
              </div>
            </div>
          </article>
        </div>

        {/* D. Methodology Footnote Bar */}
        <div className="perf-method-bar">
          <span>
            {copy.methodNote} ({SYSTEM_A_META.passed}/{SYSTEM_A_META.passed} PASS ·{' '}
            {SYSTEM_A_META.inkivayaCapturedAt})
          </span>
          {showBenchmarksLink && <Link href={benchmarksHref}>{copy.methodLink}</Link>}
        </div>
      </div>
    </section>
  )
}
