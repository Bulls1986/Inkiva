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
      'Directly addresses the three classic WYSIWYG Markdown bottlenecks: large-document lag, multi-tab memory bloat, and noisy diffs on untouched paragraphs.',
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
    c1Kicker: 'GIT-SAFE SERIALIZATION',
    c1Title: 'Edit one line. Diff one line.',
    c1Desc:
      'Inkivaya avoids reformatting untouched paragraphs on save, with 0.1 ms main-thread handoff (15× faster than legacy Muya). Diagram below is illustrative.',
    c1Zero: '0 drift',
    c1Unit: 'count',
    c1SampleNote: 'Illustrative diff example',
    c2Kicker: 'LARGE DOCUMENTS & STABILITY',
    c2Title: '5.24 MB docs stay effortless.',
    c2Desc:
      'Virtualized segments and incremental layout keep technical manuals and book drafts responsive without hitching.',
    c2m1: 'Rich CJK typing (Run 1)',
    c2m1Val: 'p95 0.2 ms / p99 0.9 ms',
    c2m2: '5.24 MB mega-doc (M4 prior)',
    c2m2Val: '1.72× faster',
    c2m3: '30-min soak test (M4 prior)',
    c2m3Val: '0 crashes',
    c3Kicker: 'STANDARDS & UPDATES',
    c3Title: 'Spec-faithful & lightweight.',
    c3Desc:
      'Aligned with CommonMark 0.31.2 and GFM 0.29 test suites (no proprietary dialect), plus compact macOS delta v2 updates starting from v0.16.0.',
    c3m3: 'macOS delta savings',
    methodNote:
      'Methodology: All comparisons pit Inkiva’s self-built Inkivaya engine against Inkiva’s legacy Muya engine on identical fixtures. No unmeasured third-party editor scores are shown.',
    methodLink: 'See full 21/21 & 24/24 benchmarks →'
  },
  'zh-CN': {
    kicker: 'INKIVAYA 自研内核 · 实测基准',
    title: '自研引擎，实测见真章。',
    subtitle:
      '直击长文编辑器三大顽疾：大文档切换卡顿、多标签内存暴涨与保存污染未编辑段落。以下均为 Inkivaya 与旧核（Muya）同口径实测。',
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
    c1Kicker: 'GIT 友好序列化',
    c1Title: '未编辑段落，0 处字节漂移。',
    c1Desc:
      '告别保存时重排整篇文档污染审阅的痛点；主线程保存耗时仅 0.1 ms（较旧核提速 15×）。下方代码片段为视觉示意。',
    c1Zero: '0 处漂移',
    c1Unit: '处',
    c1SampleNote: '示意对比窗口',
    c2Kicker: '超大文档与稳定性',
    c2Title: '5.24 MB 长文依然跟手。',
    c2Desc: '虚拟化分段挂载与增量排版引擎，让长篇技术文档与书稿持续保持丝滑输入。',
    c2m1: '富中文打字延迟（Run 1）',
    c2m1Val: 'p95 0.2 ms / p99 0.9 ms',
    c2m2: '5.24 MB 超大文档（M4 记录）',
    c2m2Val: '提速 1.72×',
    c2m3: '30 分钟长稳压测（M4 记录）',
    c2m3Val: '0 崩溃',
    c3Kicker: '标准合规与轻量更新',
    c3Title: '严谨合规，轻量进化。',
    c3Desc:
      '严格对齐 CommonMark 0.31.2 与 GFM 0.29 标准测试集；自 v0.16.0 起 macOS 同底座后续更新稳定走增量补丁。',
    c3m3: 'macOS 增量更新省流',
    methodNote:
      '数据口径：全部倍率均为自研 Inkivaya 内核相对 Inkiva 旧核（Muya）同机夹具实测值，不包含未同机实测的外部竞品跑分。',
    methodLink: '查看完整 21/21 与 24/24 基准明细 →'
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
                <strong className="is-ok">{M4_SUPPLEMENTARY_RECORD.macDeltaSavings}</strong>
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
