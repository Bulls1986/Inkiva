import Link from 'next/link'
import {
  M4_SUPPLEMENTARY_RECORD,
  SYSTEM_A_FULL_GATES,
  SYSTEM_A_META,
  SYSTEM_B_FAST_GATES,
  SYSTEM_B_META,
  V0161_L0_KERNEL_GATES,
  V0161_SPEED_HIGHLIGHTS,
  V0161_SPEED_META,
  type BenchmarkLocale
} from '@/lib/benchmarks'
import { DOWNLOAD } from '@/lib/downloads'
import { EXT_LINK } from '@/lib/links'
import PerformanceSection from './PerformanceSection'
import QuietNavBar, { QuietBrand } from './QuietNavBar'

const PAGE_COPY = {
  en: {
    kicker: 'INKIVAYA ENGINE BENCHMARKS',
    h1: 'Measured performance, self vs. legacy.',
    lead: 'Every number below compares Inkiva’s self-built Inkivaya engine against Inkiva’s legacy Muya engine on identical fixtures. Local real-device Electron A/B gates (21/21), remote Linux SwiftShader CI gates (27/27), headless L0 kernel gates (13/13), and v0.16.0 microbench/artifact numbers are presented separately with zero extrapolation.',
    pillA: `System A · Real-Device Electron: ${SYSTEM_A_META.passed}/${SYSTEM_A_META.passed} PASS`,
    pillB: `System B · Linux CI SwiftShader: ${SYSTEM_B_META.passed}/${SYSTEM_B_META.total} PASS`,
    pillL0: `L0 · Headless Kernel: ${V0161_SPEED_META.l0Passed}/${V0161_SPEED_META.l0Total} PASS`,
    pillBaseline: 'Self vs. legacy Muya only',
    sysATitle: 'System A — Local Real-Device Electron A/B (21/21 PASS)',
    sysASub: `Host: ${SYSTEM_A_META.host}. Fixture: ${SYSTEM_A_META.fixture}. Inkivaya verified runs captured at ${SYSTEM_A_META.inkivayaCapturedAt} (${SYSTEM_A_META.samplesPerRun} samples/run) on commit ${SYSTEM_A_META.inkivayaCommit}; legacy Muya baseline from ${SYSTEM_A_META.legacyBaselineRun} (${SYSTEM_A_META.legacyPassed} passed / ${SYSTEM_A_META.legacyFailed} failed).`,
    sysACaption: 'System A full 21-gate Electron real-device benchmark matrix',
    sysAThId: 'Gate ID',
    sysAThScenario: 'Scenario',
    sysAThLegacy: 'Legacy Muya',
    sysAThRun1: 'Inkivaya R1',
    sysAThRun2: 'Inkivaya R2',
    sysAThThreshold: 'Threshold',
    sysAThGain: 'Gain',
    sysAThStatus: 'Status',
    sysAScrollNote: `Scroll diagnostics (window4Fps >= 58 fps gate): Run 1 ${SYSTEM_A_META.scrollDiagnostics.run1}; Run 2 ${SYSTEM_A_META.scrollDiagnostics.run2}; Legacy ${SYSTEM_A_META.scrollDiagnostics.legacy}.`,
    sysBTitle: 'System B — Remote Linux CI Hard Gate (27/27 PASS)',
    sysBSub: `Suite: ${SYSTEM_B_META.suite} · Run #${SYSTEM_B_META.runId} · sourceCommit ${SYSTEM_B_META.sourceCommit} · ${SYSTEM_B_META.generatedAt}. Environment: ${SYSTEM_B_META.environment} (${SYSTEM_B_META.graphicsBackend} virtual display). Kept separate from System A because hardware, OS, GPU backend, and fixture scale differ. Note: ${SYSTEM_B_META.save50kNote.en}`,
    sysBCaption: 'System B remote Linux SwiftShader CI 27-gate observations',
    sysBThId: 'Gate ID',
    sysBThShard: 'Shard',
    sysBThLabel: 'Metric',
    sysBThObserved: 'Observed',
    sysBThStatus: 'Status',
    v0161Title: `v${V0161_SPEED_META.version} Performance Upgrades & L0 Kernel Gate`,
    v0161Sub: `Five core PRs merged at develop@${V0161_SPEED_META.mergeCommit}. Each card explicitly labels its own scope (microbench, build artifact, snapshot, CI L1, source bytes, or automated gate) and is strictly isolated from System A real-device Electron A/B bars.`,
    l0Title: `L0 Headless Kernel Gate (${V0161_SPEED_META.l0Passed}/${V0161_SPEED_META.l0Total} PASS · ${V0161_SPEED_META.l0DurationMs} ms)`,
    l0Sub: `Command: ${V0161_SPEED_META.l0Suite} on ${V0161_SPEED_META.l0Commit} (budget: ${V0161_SPEED_META.l0BudgetMs.toLocaleString('en-US')} ms). Key measured values:`,
    l0Caption: 'L0 headless kernel gate key measurements',
    l0ThId: 'Gate ID',
    l0ThLabel: 'Metric',
    l0ThScope: 'Scope',
    l0ThObserved: 'Observed',
    l0ThStatus: 'Status',
    m4Title: 'Supplementary M4 Historical Record & macOS Delta v2',
    m4Sub: 'Recorded prior to pr559-verify and not re-executed inside System A runs; displayed transparently for release completeness.',
    m4Cards: [
      {
        title: `CommonMark ${M4_SUPPLEMENTARY_RECORD.commonMarkVersion} / GFM ${M4_SUPPLEMENTARY_RECORD.gfmVersion}`,
        body: `Spec suite conformance: CommonMark ${M4_SUPPLEMENTARY_RECORD.commonMarkPercent}, GFM ${M4_SUPPLEMENTARY_RECORD.gfmPercent}. Standard local Markdown files with no proprietary dialect.`
      },
      {
        title: `${M4_SUPPLEMENTARY_RECORD.megaDocSize} Mega-Doc & ${M4_SUPPLEMENTARY_RECORD.soakDurationMinutes}-Min Soak`,
        body: `Large-document E2E speedup: ${M4_SUPPLEMENTARY_RECORD.megaDocSpeedup} faster. Continuous ${M4_SUPPLEMENTARY_RECORD.soakDurationMinutes}-minute edit/scroll/switch/save soak test: ${M4_SUPPLEMENTARY_RECORD.soakCrashes} crashes.`
      },
      {
        title: `macOS Delta Updates (schema v${M4_SUPPLEMENTARY_RECORD.macDeltaSchemaVersion})`,
        body: `Upgrading from v0.15.1 to v0.16.0 is the final full-package update. Subsequent updates on the same Electron base ship ${M4_SUPPLEMENTARY_RECORD.macDeltaSizeRange} delta packages (${M4_SUPPLEMENTARY_RECORD.macDeltaSavings} smaller).`
      }
    ],
    methodTitle: 'Methodology, Boundaries & Local Reproduction',
    methodSub: 'How these numbers were measured, what they do not cover, and how to run the repository performance gates locally.',
    methodCards: [
      {
        title: 'Baseline Scope',
        body: 'All speedups compare Inkivaya against Inkiva’s legacy Muya engine on identical fixtures. Third-party closed-source editors are not included because no uniform same-machine benchmark exists.'
      },
      {
        title: 'Untouched-Paragraph Drift',
        body: '0 count means untouched paragraphs remain byte-for-byte unchanged on in-place save in the benchmark harness. Edited blocks serialize using canonical CommonMark / GFM rules.'
      },
      {
        title: 'Unmeasured Environments',
        body: 'System A ran against electron-vite build output on macOS Apple M5 Pro. Windows and Intel macOS packaged installers were not benchmarked in this pass.'
      }
    ],
    ctaTitle: 'Try Inkivaya in Inkiva today.',
    ctaBody: 'Free, open-source GPL-3.0 desktop editor for Windows x64 and macOS.',
    ctaButton: 'Download Inkiva',
    compareLink: 'Compare features with Typora & MarkText →',
    compareHref: '/compare/typora/'
  },
  'zh-CN': {
    kicker: 'INKIVAYA 性能基准全表',
    h1: '真实实测，自己跟自己比。',
    lead: '全部数据均为 Inkiva 自研 Inkivaya 内核与旧核（Muya）在同口径夹具下的实测对比。本机 Electron 真机 A/B（21/21）、远端 Linux SwiftShader CI（27/27）、无头 L0 内核门禁（13/13）与 v0.16.0 微基准/构建产物分体系独立展示，绝不混拼或编造外部竞品跑分。',
    pillA: `体系 A · 本机 Electron 真机：${SYSTEM_A_META.passed}/${SYSTEM_A_META.passed} PASS`,
    pillB: `体系 B · 远端 Linux CI SwiftShader：${SYSTEM_B_META.passed}/${SYSTEM_B_META.total} PASS`,
    pillL0: `L0 · 无头内核门禁：${V0161_SPEED_META.l0Passed}/${V0161_SPEED_META.l0Total} PASS`,
    pillBaseline: '仅对比自研新核 vs 旧核 Muya',
    sysATitle: '体系 A — 本机 Electron 真机 500K/1M A/B 全表（21/21 PASS）',
    sysASub: `测试机：${SYSTEM_A_META.host}；夹具：${SYSTEM_A_META.fixture}。Inkivaya 采样于 ${SYSTEM_A_META.inkivayaCapturedAt}（每轮 ${SYSTEM_A_META.samplesPerRun} 样本，提交 ${SYSTEM_A_META.inkivayaCommit}）；旧核 Muya 基线来自 ${SYSTEM_A_META.legacyBaselineRun}（${SYSTEM_A_META.legacyPassed} 通过 / ${SYSTEM_A_META.legacyFailed} 未过）。`,
    sysACaption: '体系 A 本机 Electron 真机 21 项全量门禁对照表',
    sysAThId: '门禁 ID',
    sysAThScenario: '场景',
    sysAThLegacy: '旧核 Muya',
    sysAThRun1: 'Inkivaya R1',
    sysAThRun2: 'Inkivaya R2',
    sysAThThreshold: '门禁红线',
    sysAThGain: '提升倍率',
    sysAThStatus: '判定',
    sysAScrollNote: `G4 滚动诊断（window4Fps >= 58 fps）：Run 1 ${SYSTEM_A_META.scrollDiagnostics.run1}；Run 2 ${SYSTEM_A_META.scrollDiagnostics.run2}；旧核 ${SYSTEM_A_META.scrollDiagnostics.legacy}。`,
    sysBTitle: '体系 B — 远端 Linux CI SwiftShader 硬门禁（27/27 PASS）',
    sysBSub: `测试套：${SYSTEM_B_META.suite} · Run #${SYSTEM_B_META.runId} · sourceCommit ${SYSTEM_B_META.sourceCommit} · ${SYSTEM_B_META.generatedAt}。环境：${SYSTEM_B_META.environment}（${SYSTEM_B_META.graphicsBackend} 虚拟显示）。因硬件、系统、GPU 后端与夹具规模不同，与体系 A 严格隔离展示。注：${SYSTEM_B_META.save50kNote['zh-CN']}`,
    sysBCaption: '体系 B 远端 Linux SwiftShader CI 27 项门禁观测值',
    sysBThId: '门禁 ID',
    sysBThShard: '分片',
    sysBThLabel: '指标说明',
    sysBThObserved: '观测值',
    sysBThStatus: '判定',
    v0161Title: `v${V0161_SPEED_META.version} 性能优化实测与 L0 内核门禁`,
    v0161Sub: `5 项底座 PR 已合入 develop@${V0161_SPEED_META.mergeCommit}。每张卡片均独立标注统计口径（微基准 / 构建产物 / 内存快照 / CI L1 / 源码字节 / 自动化门禁），绝不混入体系 A 本机 Electron A/B 柱状图。`,
    l0Title: `L0 无头内核门禁（${V0161_SPEED_META.l0Passed}/${V0161_SPEED_META.l0Total} PASS · ${V0161_SPEED_META.l0DurationMs} ms）`,
    l0Sub: `复现命令：${V0161_SPEED_META.l0Suite}（${V0161_SPEED_META.l0Commit}，总预算 ${V0161_SPEED_META.l0BudgetMs.toLocaleString('en-US')} ms）。关键实测值如下：`,
    l0Caption: 'L0 无头内核门禁关键实测值',
    l0ThId: '门禁 ID',
    l0ThLabel: '指标说明',
    l0ThScope: '口径',
    l0ThObserved: '实测值',
    l0ThStatus: '判定',
    m4Title: '补充专项：M4 历史记录与 macOS 增量更新 v2',
    m4Sub: '以下记录来自先前的 M4 专项验证（未在 pr559-verify 中重复执行），按原口径透明标注。',
    m4Cards: [
      {
        title: `CommonMark ${M4_SUPPLEMENTARY_RECORD.commonMarkVersion} / GFM ${M4_SUPPLEMENTARY_RECORD.gfmVersion}`,
        body: `标准测试集通过率：CommonMark ${M4_SUPPLEMENTARY_RECORD.commonMarkPercent}、GFM ${M4_SUPPLEMENTARY_RECORD.gfmPercent}。坚持标准本地 Markdown，不造私有方言。`
      },
      {
        title: `${M4_SUPPLEMENTARY_RECORD.megaDocSize} 超大文档与 ${M4_SUPPLEMENTARY_RECORD.soakDurationMinutes} 分钟长稳`,
        body: `超大文档 E2E 提速 ${M4_SUPPLEMENTARY_RECORD.megaDocSpeedup}；${M4_SUPPLEMENTARY_RECORD.soakDurationMinutes} 分钟连续编辑/滚动/切换/保存压测 ${M4_SUPPLEMENTARY_RECORD.soakCrashes} 崩溃。`
      },
      {
        title: `macOS 增量更新（schema v${M4_SUPPLEMENTARY_RECORD.macDeltaSchemaVersion}）`,
        body: `从 v0.15.1 升级至 v0.16.0 为最后一次全量包；之后同 Electron 底座更新稳定下载 ${M4_SUPPLEMENTARY_RECORD.macDeltaSizeRange} 增量包（体积节省 ${M4_SUPPLEMENTARY_RECORD.macDeltaSavings}）。`
      }
    ],
    methodTitle: '测试口径、未测边界与本地复现',
    methodSub: '透明说明测量口径、适用范围以及如何在仓库本地复跑性能门禁。',
    methodCards: [
      {
        title: '对比基线声明',
        body: '全部提升倍率均为自研 Inkivaya 内核相对 Inkiva 旧核（Muya）的同机实测值；由于外部闭源编辑器缺少统一口径公开跑分，本页不混入未实测的竞品数字。'
      },
      {
        title: '未编辑段落漂移边界',
        body: '0 处漂移指基准夹具下未编辑段落原位保存时字节不变；已主动编辑的块按标准 CommonMark / GFM 规则序列化。'
      },
      {
        title: '未测环境说明',
        body: '体系 A 基于 macOS Apple M5 Pro 开发态 electron-vite build 产物实测；本轮未覆盖 Windows 与 Intel macOS 打包安装包。'
      }
    ],
    ctaTitle: '立即体验搭载 Inkivaya 的 Inkiva。',
    ctaBody: 'GPL-3.0 免费开源桌面编辑器，支持 Windows x64 与 macOS。',
    ctaButton: '下载 Inkiva',
    compareLink: '查看与 Typora / MarkText 的功能对比 →',
    compareHref: '/zh-CN/compare/typora/'
  }
} as const

export default function BenchmarksPage({ locale = 'en' }: { locale?: BenchmarkLocale }) {
  const copy = PAGE_COPY[locale]
  const isChinese = locale === 'zh-CN'
  const homeHref = isChinese ? '/zh-CN/' : '/'
  const languageHref = isChinese ? '/benchmarks/' : '/zh-CN/benchmarks/'
  const typoraHref = isChinese ? '/zh-CN/compare/typora/' : '/compare/typora/'
  const marktextHref = isChinese ? '/zh-CN/compare/marktext/' : '/compare/marktext/'

  return (
    <main className="quiet-site cmp-shell" lang={isChinese ? 'zh-CN' : 'en'}>
      <QuietNavBar
        locale={locale}
        sectionBase={homeHref}
        homeHref={homeHref}
        compareHref={typoraHref}
        languageHref={languageHref}
        activeBenchmarks
      />

      <div className="bench-paper-band">
        <div className="quiet-wrap">
          <header className="bench-hero">
            <p className="cmp-kicker">{copy.kicker}</p>
            <h1>{copy.h1}</h1>
            <p className="bench-lead">{copy.lead}</p>
            <div className="bench-status-row">
              <span className="bench-status-pill">{copy.pillA}</span>
              <span className="bench-status-pill">{copy.pillB}</span>
              <span className="bench-status-pill">{copy.pillL0}</span>
              <span className="bench-status-pill is-neutral">{copy.pillBaseline}</span>
            </div>
          </header>
        </div>
      </div>

      <PerformanceSection locale={locale} surface="ink" showBenchmarksLink={false} />

      <section className="bench-paper-band" id="system-a">
        <div className="quiet-wrap">
          <h2 className="bench-band-title">{copy.sysATitle}</h2>
          <p className="bench-band-sub">{copy.sysASub}</p>
          <div className="bench-full-card">
            <div
              className="perf-table-scroll"
              tabIndex={0}
              role="region"
              aria-labelledby="bench-sys-a-caption"
            >
              <table className="bench-gate-table">
                <caption id="bench-sys-a-caption" className="perf-sr-only">
                  {copy.sysACaption}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{copy.sysAThId}</th>
                    <th scope="col">{copy.sysAThScenario}</th>
                    <th scope="col">{copy.sysAThLegacy}</th>
                    <th scope="col">{copy.sysAThRun1}</th>
                    <th scope="col">{copy.sysAThRun2}</th>
                    <th scope="col">{copy.sysAThThreshold}</th>
                    <th scope="col">{copy.sysAThGain}</th>
                    <th scope="col">{copy.sysAThStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {SYSTEM_A_FULL_GATES.map((gate) => (
                    <tr key={gate.id}>
                      <th scope="row" className="is-id">
                        {gate.id}
                      </th>
                      <td>{gate.scenario[locale]}</td>
                      <td className="is-num">{gate.legacyMuya}</td>
                      <td className="is-num">{gate.inkivayaRun1}</td>
                      <td className="is-num">{gate.inkivayaRun2}</td>
                      <td className="is-num">{gate.threshold}</td>
                      <td className="is-num">{gate.gain}</td>
                      <td>
                        <span className="bench-pass-chip">{gate.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="bench-band-sub">{copy.sysAScrollNote}</p>

          <h2 className="bench-band-title" id="system-b">
            {copy.sysBTitle}
          </h2>
          <p className="bench-band-sub">{copy.sysBSub}</p>
          <div className="bench-full-card">
            <div
              className="perf-table-scroll"
              tabIndex={0}
              role="region"
              aria-labelledby="bench-sys-b-caption"
            >
              <table className="bench-gate-table">
                <caption id="bench-sys-b-caption" className="perf-sr-only">
                  {copy.sysBCaption}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{copy.sysBThId}</th>
                    <th scope="col">{copy.sysBThShard}</th>
                    <th scope="col">{copy.sysBThLabel}</th>
                    <th scope="col">{copy.sysBThObserved}</th>
                    <th scope="col">{copy.sysBThStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {SYSTEM_B_FAST_GATES.map((gate) => (
                    <tr key={gate.id}>
                      <th scope="row" className="is-id">
                        {gate.id}
                      </th>
                      <td className="is-num">{gate.shard}</td>
                      <td>{gate.label[locale]}</td>
                      <td className="is-num">
                        {gate.observed} {gate.unit}
                      </td>
                      <td>
                        <span className="bench-pass-chip">{gate.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <h2 className="bench-band-title" id="v0161-effortless-speed">
            {copy.v0161Title}
          </h2>
          <p className="bench-band-sub">{copy.v0161Sub}</p>
          <div className="bench-method-grid" style={{ marginBottom: 28 }}>
            {V0161_SPEED_HIGHLIGHTS.map((item) => (
              <article key={item.id} className="bench-method-card">
                <p className="cmp-kicker" style={{ marginBottom: 6 }}>
                  {item.scope[locale]} · {item.metric[locale]}
                </p>
                <h3>{item.title[locale]}</h3>
                <p>{item.body[locale]}</p>
              </article>
            ))}
          </div>

          <h2 className="bench-band-title" id="l0-kernel-gate">
            {copy.l0Title}
          </h2>
          <p className="bench-band-sub">{copy.l0Sub}</p>
          <div className="bench-full-card">
            <div
              className="perf-table-scroll"
              tabIndex={0}
              role="region"
              aria-labelledby="bench-l0-caption"
            >
              <table className="bench-gate-table">
                <caption id="bench-l0-caption" className="perf-sr-only">
                  {copy.l0Caption}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{copy.l0ThId}</th>
                    <th scope="col">{copy.l0ThLabel}</th>
                    <th scope="col">{copy.l0ThScope}</th>
                    <th scope="col">{copy.l0ThObserved}</th>
                    <th scope="col">{copy.l0ThStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {V0161_L0_KERNEL_GATES.map((gate) => (
                    <tr key={gate.id}>
                      <th scope="row" className="is-id">
                        {gate.id}
                      </th>
                      <td>{gate.label[locale]}</td>
                      <td className="is-num">{gate.scope[locale]}</td>
                      <td className="is-num">{gate.observed}</td>
                      <td>
                        <span className="bench-pass-chip">{gate.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <h2 className="bench-band-title" id="m4-record">
            {copy.m4Title}
          </h2>
          <p className="bench-band-sub">{copy.m4Sub}</p>
          <div className="bench-method-grid" style={{ marginBottom: 42 }}>
            {copy.m4Cards.map((card) => (
              <article key={card.title} className="bench-method-card">
                <h3>{card.title}</h3>
                <p>{card.body}</p>
              </article>
            ))}
          </div>

          <h2 className="bench-band-title" id="methodology">
            {copy.methodTitle}
          </h2>
          <p className="bench-band-sub">{copy.methodSub}</p>
          <div className="bench-method-grid">
            {copy.methodCards.map((card) => (
              <article key={card.title} className="bench-method-card">
                <h3>{card.title}</h3>
                <p>{card.body}</p>
              </article>
            ))}
          </div>

          <pre className="bench-repro-code">
            <code>{`# Reproduce repository performance gates locally
pnpm test:perf:kernel
pnpm test:perf:fast
pnpm test:e2e:perf:fast
pnpm test:perf:gate
pnpm test:e2e:gate:large`}</code>
          </pre>

          <p className="cmp-crosslink" style={{ marginTop: 22 }}>
            <Link href={copy.compareHref}>{copy.compareLink}</Link>
          </p>
        </div>
      </section>

      <section className="cmp-ink-band quiet-ink">
        <div className="quiet-wrap">
          <div className="cmp-ink-cta">
            <div>
              <h2>{copy.ctaTitle}</h2>
              <p>{copy.ctaBody}</p>
            </div>
            <Link className="quiet-button quiet-button--primary" href={isChinese ? '/zh-CN/#download' : '/#download'}>
              {copy.ctaButton}
            </Link>
          </div>
          <div className="quiet-footer-links cmp-footer-links">
            <div className="cmp-footer-brand">
              <QuietBrand href={homeHref} />
              <p>
                {isChinese
                  ? '本地优先、文档优先的 Markdown 编辑器 · GPL-3.0'
                  : 'A local-first, document-first Markdown editor · GPL-3.0'}
              </p>
            </div>
            <div>
              <strong>{isChinese ? '资源' : 'Resources'}</strong>
              <Link href={isChinese ? '/zh-CN/benchmarks/' : '/benchmarks/'}>
                {isChinese ? '性能基准' : 'Benchmarks'}
              </Link>
              <Link href={isChinese ? '/docs/zh-CN/installation/' : '/docs/installation/'}>
                {isChinese ? '安装指南' : 'Installation'}
              </Link>
              <Link href={isChinese ? '/docs/zh-CN/introduction/' : '/docs/'}>
                {isChinese ? '用户文档' : 'Docs'}
              </Link>
              <Link href={typoraHref}>{isChinese ? '对比 Typora' : 'Compare with Typora'}</Link>
              <Link href={marktextHref}>{isChinese ? '对比 MarkText' : 'Compare with MarkText'}</Link>
              <a href={DOWNLOAD.releases} {...EXT_LINK}>
                Releases
              </a>
              <a href={DOWNLOAD.repo} {...EXT_LINK}>
                GitHub
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
