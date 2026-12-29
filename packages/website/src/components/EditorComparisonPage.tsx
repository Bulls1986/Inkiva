import Link from 'next/link'
import {
  COMPARISON_DIMENSIONS,
  type ComparisonLocale,
  type ComparisonSlug,
  MARKTEXT_COMPARISON_COPY,
  TYPORA_COMPARISON_COPY,
  VERIFIED_AT_DISPLAY,
  VERIFIED_AT_ISO
} from '@/lib/comparisons'
import { DOWNLOAD } from '@/lib/downloads'
import { EXT_LINK } from '@/lib/links'
import QuietNavBar, { QuietBrand } from './QuietNavBar'

export default function EditorComparisonPage({
  locale = 'en',
  slug = 'typora'
}: {
  locale?: ComparisonLocale
  slug?: ComparisonSlug
}) {
  const isChinese = locale === 'zh-CN'
  const isMarkText = slug === 'marktext'
  const pageData = isMarkText ? MARKTEXT_COMPARISON_COPY[locale] : TYPORA_COMPARISON_COPY[locale]

  const homeHref = isChinese ? '/zh-CN/' : '/'
  const typoraHref = isChinese ? '/zh-CN/compare/typora/' : '/compare/typora/'
  const marktextHref = isChinese ? '/zh-CN/compare/marktext/' : '/compare/marktext/'
  const counterpartHref = isMarkText
    ? isChinese
      ? '/compare/marktext/'
      : '/zh-CN/compare/marktext/'
    : isChinese
      ? '/compare/typora/'
      : '/zh-CN/compare/typora/'

  return (
    <main className="quiet-site cmp-shell" lang={isChinese ? 'zh-CN' : 'en'}>
      <QuietNavBar
        locale={locale}
        sectionBase={homeHref}
        homeHref={homeHref}
        compareHref={typoraHref}
        languageHref={counterpartHref}
        activeCompare
      />

      <div className="cmp-paper-band">
        <div className="quiet-wrap cmp-wrap">
          <div className="cmp-subbar">
            <nav className="cmp-tabs" aria-label={isChinese ? '对比页面切换' : 'Comparison pages'}>
              <Link
                href={typoraHref}
                className={`cmp-tab${!isMarkText ? ' is-active' : ''}`}
                aria-current={!isMarkText ? 'page' : undefined}
              >
                {isChinese ? '对比 Typora 与 MarkText' : 'vs Typora & MarkText'}
              </Link>
              <Link
                href={marktextHref}
                className={`cmp-tab${isMarkText ? ' is-active' : ''}`}
                aria-current={isMarkText ? 'page' : undefined}
              >
                {isChinese ? '对比 MarkText 上游' : 'vs MarkText'}
              </Link>
            </nav>
            <span className="cmp-verified-pill">
              {isChinese
                ? `事实核查基准日：${VERIFIED_AT_DISPLAY['zh-CN']} (${VERIFIED_AT_ISO})`
                : `Facts verified ${VERIFIED_AT_ISO} (${VERIFIED_AT_DISPLAY.en})`}
            </span>
          </div>

          <header className="cmp-hero">
            <p className="cmp-kicker">{pageData.kicker}</p>
            <h1>{pageData.h1}</h1>
            <p className="cmp-lead">{pageData.lead}</p>
            {pageData.upstreamBanner && (
              <aside className="cmp-upstream-banner">{pageData.upstreamBanner}</aside>
            )}
          </header>

          <section className="cmp-tldr" aria-labelledby="cmp-tldr-heading">
            <div className="cmp-tldr-head" id="cmp-tldr-heading">
              {pageData.tldrHeading}
            </div>
            <div className={`cmp-tldr-grid${isMarkText ? ' is-cols-2' : ''}`}>
              {pageData.tldrCards.map((card) => (
                <div
                  key={card.heading}
                  className={`cmp-tldr-card${card.editor === 'inkiva' ? ' is-inkiva' : ''}`}
                >
                  <h3>{card.heading}</h3>
                  <p>{card.body}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="cmp-section" aria-labelledby="cmp-table-heading">
            <h2 id="cmp-table-heading">{pageData.tableHeading}</h2>
            <table className={`cmp-table${isMarkText ? ' is-cols-3' : ''}`}>
              <thead>
                <tr>
                  <th scope="col">{isChinese ? '对比维度' : 'Dimension'}</th>
                  <th scope="col" className="col-inkiva">
                    Inkiva
                  </th>
                  {!isMarkText && <th scope="col">Typora</th>}
                  <th scope="col">MarkText (v0.24.0+)</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON_DIMENSIONS.map((dim) => {
                  const row = dim[locale]
                  return (
                    <tr key={dim.id}>
                      <td className="col-dim">{row.label}</td>
                      <td className="col-inkiva" data-editor="Inkiva">
                        <span className="cmp-cell-lead">{row.inkiva.lead}</span>
                        <span className="cmp-cell-sub">{row.inkiva.sub}</span>
                      </td>
                      {!isMarkText && (
                        <td data-editor="Typora">
                          <span className="cmp-cell-lead">{row.typora.lead}</span>
                          <span className="cmp-cell-sub">{row.typora.sub}</span>
                        </td>
                      )}
                      <td data-editor="MarkText">
                        <span className="cmp-cell-lead">{row.marktext.lead}</span>
                        <span className="cmp-cell-sub">{row.marktext.sub}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>

          <section className="cmp-section" aria-labelledby="cmp-fit-heading">
            <h2 id="cmp-fit-heading">{pageData.fitHeading}</h2>
            <div className={`cmp-fit-grid${isMarkText ? ' is-cols-2' : ''}`}>
              {pageData.fitCards.map((card) => (
                <article key={card.heading} className="cmp-fit-card">
                  <h3>{card.heading}</h3>
                  <p>{card.body}</p>
                </article>
              ))}
            </div>
            <aside className="cmp-context-note">
              <h3>{pageData.noteTitle}</h3>
              <p>{pageData.noteBody}</p>
            </aside>
          </section>

          <section className="cmp-section" aria-labelledby="cmp-faq-heading">
            <h2 id="cmp-faq-heading">{pageData.faqHeading}</h2>
            <div className="cmp-faq-list">
              {pageData.faqs.map((faq) => (
                <article key={faq.question} className="cmp-faq-item">
                  <h3>{faq.question}</h3>
                  <p>{faq.answer}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="cmp-section cmp-sources-block" aria-labelledby="cmp-sources-heading">
            <h2 id="cmp-sources-heading">{pageData.sourcesHeading}</h2>
            <ul className="cmp-sources-list">
              {pageData.sources.map((src) => (
                <li key={src.href}>
                  <a href={src.href} {...EXT_LINK}>
                    {src.label}
                  </a>
                </li>
              ))}
            </ul>
            <p className="cmp-crosslink">
              <Link href={pageData.crossLinkHref}>{pageData.crossLinkLabel}</Link>
            </p>
            <p className="cmp-crosslink" style={{ marginTop: 8 }}>
              <Link href={isChinese ? '/zh-CN/benchmarks/' : '/benchmarks/'}>
                {isChinese
                  ? '查看自研 Inkivaya vs 旧核（Muya）实测性能基准 →'
                  : 'See measured Inkivaya vs. legacy Muya benchmarks →'}
              </Link>
            </p>
          </section>
        </div>
      </div>

      <section className="cmp-ink-band quiet-ink">
        <div className="quiet-wrap">
          <div className="cmp-ink-cta">
            <div>
              <h2>{pageData.ctaTitle}</h2>
              <p>{pageData.ctaBody}</p>
            </div>
            <Link className="quiet-button quiet-button--primary" href={isChinese ? '/zh-CN/#download' : '/#download'}>
              {pageData.ctaButton}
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
