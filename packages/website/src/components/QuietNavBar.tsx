'use client'

import Link from 'next/link'
import { useState } from 'react'
import { DOWNLOAD } from '@/lib/downloads'
import { EXT_LINK } from '@/lib/links'
import { GitHubIcon, MenuIcon } from './Icons'

export type QuietNavLocale = 'en' | 'zh-CN'

export interface QuietNavLabels {
  benchmarks?: string
  features: string
  appearances: string
  markdown: string
  docs: string
  compare: string
  download: string
  github: string
}

export const QUIET_NAV_LABELS: Record<QuietNavLocale, QuietNavLabels> = {
  en: {
    benchmarks: 'Benchmarks',
    features: 'Features',
    appearances: 'Appearances',
    markdown: 'Markdown',
    docs: 'Docs',
    compare: 'Compare',
    download: 'Download',
    github: 'GitHub'
  },
  'zh-CN': {
    benchmarks: '性能实测',
    features: '功能',
    appearances: '外观',
    markdown: 'Markdown',
    docs: '文档',
    compare: '对比',
    download: '下载',
    github: 'GitHub'
  }
}

export interface QuietNavBarProps {
  locale: QuietNavLocale
  labels?: QuietNavLabels
  sectionBase?: string
  homeHref?: string
  benchmarksHref?: string
  compareHref?: string
  languageHref?: string
  activeBenchmarks?: boolean
  activeCompare?: boolean
}

export function QuietBrand({ href = '#top' }: { href?: string }) {
  return (
    <Link className="quiet-brand" href={href} aria-label="Inkiva home">
      <img src="/assets/inkiva-logo.svg" alt="" width={30} height={30} />
      <span>Inkiva</span>
    </Link>
  )
}

export default function QuietNavBar({
  locale,
  labels,
  sectionBase = '',
  homeHref = '#top',
  benchmarksHref,
  compareHref,
  languageHref,
  activeBenchmarks = false,
  activeCompare = false
}: QuietNavBarProps) {
  const [open, setOpen] = useState(false)
  const isChinese = locale === 'zh-CN'
  const copy = labels ?? QUIET_NAV_LABELS[locale]
  const resolvedBenchmarksHref = benchmarksHref ?? (isChinese ? '/zh-CN/benchmarks/' : '/benchmarks/')
  const resolvedCompareHref = compareHref ?? (isChinese ? '/zh-CN/compare/typora/' : '/compare/typora/')
  const resolvedLangHref = languageHref ?? (isChinese ? '/' : '/zh-CN/')
  const docsHref = isChinese ? '/docs/zh-CN/introduction/' : '/docs/'
  const closeMenu = () => setOpen(false)

  return (
    <nav className="quiet-nav" aria-label="Primary navigation">
      <div className="quiet-wrap quiet-nav-inner">
        <QuietBrand href={homeHref} />
        <div className={`quiet-nav-links${open ? ' is-open' : ''}`}>
          <Link
            href={resolvedBenchmarksHref}
            className={activeBenchmarks ? 'is-active' : undefined}
            aria-current={activeBenchmarks ? 'page' : undefined}
            onClick={closeMenu}
          >
            {copy.benchmarks ?? (isChinese ? '性能实测' : 'Benchmarks')}
          </Link>
          <a href={`${sectionBase}#features`} onClick={closeMenu}>
            {copy.features}
          </a>
          <a href={`${sectionBase}#appearances`} onClick={closeMenu}>
            {copy.appearances}
          </a>
          <a href={`${sectionBase}#markdown`} onClick={closeMenu}>
            {copy.markdown}
          </a>
          <Link href={docsHref} onClick={closeMenu}>
            {copy.docs}
          </Link>
          <Link
            href={resolvedCompareHref}
            className={activeCompare ? 'is-active' : undefined}
            aria-current={activeCompare ? 'page' : undefined}
            onClick={closeMenu}
          >
            {copy.compare}
          </Link>
        </div>
        <div className="quiet-nav-actions">
          <Link
            className="quiet-language"
            href={resolvedLangHref}
            hrefLang={isChinese ? 'en' : 'zh-CN'}
            aria-label={isChinese ? '切换到 English' : 'Switch to Simplified Chinese'}
          >
            {isChinese ? 'English' : '中文'}
          </Link>
          <a className="quiet-github" href={DOWNLOAD.repo} {...EXT_LINK}>
            <GitHubIcon aria-hidden="true" />
            <span>{copy.github}</span>
          </a>
          <a className="quiet-button quiet-button--small" href={DOWNLOAD.releases} {...EXT_LINK}>
            {copy.download}
          </a>
          <button
            className="quiet-menu-button"
            type="button"
            aria-expanded={open}
            aria-label={open ? 'Close navigation' : 'Open navigation'}
            onClick={() => setOpen((value) => !value)}
          >
            <MenuIcon aria-hidden="true" />
          </button>
        </div>
      </div>
    </nav>
  )
}
