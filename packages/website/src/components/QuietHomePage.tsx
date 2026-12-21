'use client'

import Link from 'next/link'
import { SYSTEM_A_HERO_PROOFS } from '@/lib/benchmarks'
import { DOWNLOAD, DOWNLOAD_TARGETS } from '@/lib/downloads'
import { EXT_LINK } from '@/lib/links'
import { INKIVA_VERSION_LABEL } from '@/lib/version'
import PageEffects from './PageEffects'
import PerformanceSection from './PerformanceSection'
import QuietNavBar, { QuietBrand } from './QuietNavBar'
import {
  CheckIcon,
  DownloadIcon,
  ExportIcon,
  GitHubIcon,
  GridSmallIcon,
  MacIcon,
  MenuIcon,
  SearchIcon,
  SettingsIcon,
  TargetIcon,
  WindowsIcon
} from './Icons'

type Locale = 'en' | 'zh-CN'

type Copy = {
  language: string
  languageAria: string
  nav: {
    benchmarks: string
    features: string
    appearances: string
    markdown: string
    docs: string
    compare: string
    download: string
    github: string
  }
  eyebrow: string
  heroTitle: string
  heroTitleAccent: string
  heroBody: string
  heroDownload: string
  heroDocs: string
  heroCompare: string
  heroNote: string
  editorTitle: string
  editorDocuments: string
  editorRecent: string
  editorFolder: string
  editorIntro: string
  editorChanged: string
  editorNext: string
  editorChecklist: string[]
  editorSearch: string
  editorOutline: string
  editorSettings: string
  editorSaved: string
  editorWords: string
  editorArticleTitle: string
  editorArticleLead: string
  editorArticleSection: string
  editorArticleBody: string
  editorArticleQuote: string
  quietStamp: string
  sectionKicker: string
  sectionTitle: string
  sectionBody: string
  features: Array<{
    number: string
    title: string
    body: string
  }>
  appearancesKicker: string
  appearancesTitle: string
  appearancesBody: string
  appearances: string[]
  downloadKicker: string
  downloadTitle: string
  downloadBody: string
  github: string
  docs: string
  changelog: string
  footerDescription: string
  footerProduct: string
  footerResources: string
  footerCopyright: string
}

const COPY: Record<Locale, Copy> = {
  en: {
    language: '中文',
    languageAria: 'Switch to Simplified Chinese',
    nav: {
      benchmarks: 'Benchmarks',
      features: 'Features',
      appearances: 'Appearances',
      markdown: 'Markdown',
      docs: 'Docs',
      compare: 'Compare',
      download: 'Download',
      github: 'GitHub'
    },
    eyebrow: 'A document-first Markdown editor',
    heroTitle: 'A calmer space',
    heroTitleAccent: 'for deeper writing.',
    heroBody:
      'Free, open-source WYSIWYG Markdown editor for Windows and macOS. Edit ordinary CommonMark/GFM files in place — with editable split view, Typora CSS theme import, built-in --- slides, local history Diff, and zero-lock-in CLI/MCP.',
    heroDownload: 'Download Inkiva',
    heroDocs: 'Read the docs',
    heroCompare: 'Compare with Typora & MarkText →',
    heroNote: 'Windows 10 / 11 · macOS · Free & open source',
    editorTitle: 'The Art of Enough.md',
    editorDocuments: 'Documents',
    editorRecent: 'Recent documents',
    editorFolder: 'Writing',
    editorIntro: 'A calmer way to move through a full day.',
    editorChanged: 'The measure of enough',
    editorNext: 'A quieter way forward',
    editorChecklist: ['Leave room for the unfinished', 'Notice what already works', 'Return to what matters'],
    editorSearch: 'Search documents, headings, or commands…',
    editorOutline: 'Outline',
    editorSettings: 'Settings',
    editorSaved: 'Saved',
    editorWords: '237 words',
    editorArticleTitle: 'The Art of Enough',
    editorArticleLead: 'A calmer way to move through a full day.',
    editorArticleSection: 'The measure of enough',
    editorArticleBody: 'Enough is not a smaller life. It is the clear edge around the life you want to notice, keep, and make room for.',
    editorArticleQuote: 'A quiet surface keeps attention on the words.',
    quietStamp: 'A quieter, more focused way to write',
    sectionKicker: 'More than a Markdown editor',
    sectionTitle: 'Everything around the file stays lightweight.',
    sectionBody:
      'Inkiva adds useful navigation and recovery around ordinary Markdown files — without locking your files into a proprietary database.',
    features: [
      {
        number: '01',
        title: 'Write & split in sync',
        body: 'Headings, emphasis, links, lists and code render in place — or edit side by side in synchronized WYSIWYG and CodeMirror 6 split view (or two independent files) with multi-cursor editing, <details> blocks, wide table sorting, collapsible code blocks, and custom KaTeX macros.'
      },
      {
        number: '02',
        title: 'Navigate & return instantly',
        body: 'Open files and folders with cursor/scroll memory and Alt+Left/Right history navigation, persistent H1–H6 heading folding, hover zoom and SVG copy for diagrams, and double-click image lightbox.'
      },
      {
        number: '03',
        title: 'Open whole project folders',
        body: 'Open .json, .yaml, .toml, and .txt files directly in CodeMirror 6 without AST reformatting, jump anywhere with Quick Open, and run grouped find and replace across an entire folder.'
      },
      {
        number: '04',
        title: 'Connected files, zero vault',
        body: 'Standard relative path, image, and #heading link autocomplete with zero vault or background database, plus backlinks, automatic link repair on file rename, and unreferenced local image cleanup.'
      },
      {
        number: '05',
        title: 'History, slides & Typora themes',
        body: 'External disk reload with one-click Diff recovery, named local history checkpoints, full-screen --- slideshow presentation, paginated PDF, long PNG, and single-file HTML export, YAML frontmatter property bar and local templates, plus Typora .css theme import and custom CSS snippets.'
      },
      {
        number: '06',
        title: 'Built for local CLI & AI workflows',
        body: 'Standalone @inkiva/cli and on-demand read-only stdio @inkiva/mcp (zero built-in chat sidebar, zero resident ports), AGENTS.md/CLAUDE.md/SKILL.md spec lint, zero-pollution sidecar inline review annotations, and multi-doc Context Bundle packaging.'
      }
    ],
    appearancesKicker: 'Appearances',
    appearancesTitle: 'A focused surface for every session.',
    appearancesBody:
      'Light, Dark and Paper are tuned for long-form writing. Choose the surface that lets the words recede and the work come forward.',
    appearances: ['Inkiva Light', 'Inkiva Dark', 'Inkiva Paper'],
    downloadKicker: 'Inkiva',
    downloadTitle: 'Start writing in two minutes.',
    downloadBody: 'One download. No account, no subscription. Every desktop you write on.',
    github: 'View on GitHub',
    docs: 'Docs',
    changelog: 'Changelog',
    footerDescription: 'A local-first, document-first Markdown editor.',
    footerProduct: 'Product',
    footerResources: 'Resources',
    footerCopyright: '© 2026 Bulls1986 · Released under the GPL-3.0 license'
  },
  'zh-CN': {
    language: 'English',
    languageAria: '切换到 English',
    nav: {
      benchmarks: '性能实测',
      features: '功能',
      appearances: '外观',
      markdown: 'Markdown',
      docs: '文档',
      compare: '对比',
      download: '下载',
      github: 'GitHub'
    },
    eyebrow: '文档优先的 Markdown 编辑器',
    heroTitle: '一个更安静的空间，',
    heroTitleAccent: '写出更深的内容。',
    heroBody:
      'Windows 与 macOS 免费开源所见即所得 Markdown 编辑器。直接编辑普通本地文件，内置可编辑真双栏、Typora 主题导入、--- 幻灯片演示、本地历史 Diff 与纯本地 CLI/MCP，无数据库锁定。',
    heroDownload: '下载 Inkiva',
    heroDocs: '查看文档',
    heroCompare: '对比 Typora 与 MarkText →',
    heroNote: 'Windows 10 / 11 · macOS · 免费开源',
    editorTitle: '恰到好处.md',
    editorDocuments: '文档',
    editorRecent: '最近文档',
    editorFolder: '写作',
    editorIntro: '一种更从容地度过一天的方式。',
    editorChanged: '刚刚好的分寸',
    editorNext: '更安静地向前',
    editorChecklist: ['给未完成留一点空间', '看见已经拥有的部分', '回到真正重要的事'],
    editorSearch: '搜索文档、标题或命令…',
    editorOutline: '大纲',
    editorSettings: '设置',
    editorSaved: '已保存',
    editorWords: '237 字',
    editorArticleTitle: '恰到好处',
    editorArticleLead: '一种更从容地度过一天的方式。',
    editorArticleSection: '刚刚好的分寸',
    editorArticleBody: '刚刚好不是把生活缩小，而是给想要看见、保留和创造的部分，留出清晰的边界。',
    editorArticleQuote: '安静的表面，会把注意力留给文字。',
    quietStamp: '一种更安静、更专注的写作方式',
    sectionKicker: '不止是一款 Markdown 编辑器',
    sectionTitle: '文件之外的能力，始终保持轻量。',
    sectionBody:
      'Inkiva 围绕普通 Markdown 文件提供导航、关联与恢复能力，但不会把文件夹变成另一种私有格式。',
    features: [
      {
        number: '01',
        title: '所见即所得，双栏同步编辑',
        body: '标题、强调、链接、列表与代码原处即时渲染，或开启可编辑真双栏（所见与 CodeMirror 6 源码实时镜像，或双文档并行）；支持多光标编辑、<details> 折叠块、宽表排序、代码块复制/折叠与自定义 KaTeX 宏。'
      },
      {
        number: '02',
        title: '长文导航，随时回到原处',
        body: '打开文件与目录，支持光标与滚动位置记忆及前进/后退导航（Alt+←/→）、H1–H6 标题持久化折叠、图表悬停缩放与 SVG 复制，以及图片双击灯箱预览。'
      },
      {
        number: '03',
        title: '一个窗口看懂整个项目目录',
        body: '支持 .json、.yaml、.toml、.txt 纯文本直通 CodeMirror 6 快开不重排，搭配 Quick Open 快速跳转与目录级分组批量查找替换，一个窗口理顺整个项目。'
      },
      {
        number: '04',
        title: '零 Vault 链接补全与断链修复',
        body: '零 Vault 与后台索引库，直接按需补全标准相对路径、图片与 #标题锚点链接；提供反向链接面板、文件改名自动修链与孤儿图片一键清理。'
      },
      {
        number: '05',
        title: '历史回滚、即写即演与主题迁移',
        body: '支持外部改盘热重载与本地历史 Diff 一键回滚、--- 全屏幻灯片演示、分页 PDF/长图 PNG/单文件 HTML 导出、Frontmatter 属性栏与本地模板，以及 Typora .css 主题导入与多段 CSS 片段管理。'
      },
      {
        number: '06',
        title: '为本地 CLI 与 AI 工作流而生',
        body: '提供独立 @inkiva/cli 与按需只读 stdio @inkiva/mcp（零内置聊天框、零常驻端口），内置 AGENTS.md/CLAUDE.md/SKILL.md 规范体检、零污染行内审阅批注与多文档 AI 上下文打包。'
      }
    ],
    appearancesKicker: '外观',
    appearancesTitle: '为每一次写作，准备合适的表面。',
    appearancesBody:
      'Light、Dark 与 Paper 都针对长文写作调校。选择让文字退后、让内容向前的那一套。',
    appearances: ['Inkiva Light', 'Inkiva Dark', 'Inkiva Paper'],
    downloadKicker: 'Inkiva',
    downloadTitle: '两分钟，开始写作。',
    downloadBody: '一次下载，无需账号，无需订阅。每一台桌面设备，都可以成为你的写作空间。',
    github: '在 GitHub 查看',
    docs: '文档',
    changelog: '更新记录',
    footerDescription: '本地优先、文档优先的 Markdown 编辑器。',
    footerProduct: '产品',
    footerResources: '资源',
    footerCopyright: '© 2026 Bulls1986 · GPL-3.0 许可证'
  }
}

function QuietNav({ locale, copy }: { locale: Locale; copy: Copy }) {
  return <QuietNavBar locale={locale} labels={copy.nav} />
}

function FolderGlyph() {
  return (
    <span className="quiet-folder-icon" aria-hidden="true">
      <img src="/assets/folder.svg" alt="" />
    </span>
  )
}

function FileGlyph() {
  return <ExportIcon className="quiet-file-glyph" aria-hidden="true" />
}

function QuietEditor({ copy }: { copy: Copy }) {
  return (
    <div className="quiet-editor" aria-label="Inkiva editor concept preview" data-preview="writing-surface">
      <div className="quiet-editor-bar">
        <div className="quiet-editor-product">
          <img src="/assets/inkiva-logo.svg" alt="" width={20} height={20} />
          <span>Inkiva</span>
        </div>
        <div className="quiet-editor-menu" aria-hidden="true">
          <span>{localeText(copy, 'File', '文件')}</span>
          <span>{localeText(copy, 'Edit', '编辑')}</span>
          <span>{localeText(copy, 'View', '视图')}</span>
          <span>{localeText(copy, 'Format', '格式')}</span>
        </div>
        <div className="quiet-editor-search" aria-hidden="true">
          <SearchIcon />
          <span>{copy.editorSearch}</span>
          <kbd>⌘ K</kbd>
        </div>
        <div className="quiet-editor-actions">
          <span className="quiet-editor-saved">
            <CheckIcon aria-hidden="true" />
            {copy.editorSaved}
          </span>
          <span className="quiet-editor-words">{copy.editorWords}</span>
          <MenuIcon />
        </div>
      </div>
      <div className="quiet-editor-tabs" aria-hidden="true">
        <div className="quiet-editor-tab is-active">
          <FileGlyph />
          <span>{copy.editorTitle}</span>
          <i>×</i>
        </div>
        <span className="quiet-editor-new-tab">+</span>
      </div>
      <div className="quiet-editor-body">
        <aside className="quiet-editor-sidebar">
          <nav className="quiet-editor-sidebar-nav" aria-label={copy.editorDocuments}>
            <button type="button" className="is-active" aria-pressed="true">
              <FileGlyph aria-hidden="true" />
              <span>{copy.editorDocuments}</span>
            </button>
            <button type="button" aria-pressed="false">
              <SearchIcon aria-hidden="true" />
              <span>{localeText(copy, 'Search', '搜索')}</span>
            </button>
            <button type="button" aria-pressed="false">
              <GridSmallIcon aria-hidden="true" />
              <span>{copy.editorOutline}</span>
            </button>
            <button type="button" className="quiet-editor-more" aria-label={localeText(copy, 'More', '更多')}>
              <MenuIcon aria-hidden="true" />
            </button>
          </nav>
          <div className="quiet-editor-sidebar-content">
            <div className="quiet-editor-sidebar-title">{copy.editorDocuments}</div>
            <div className="quiet-folder">
              <span className="quiet-folder-mark">▾</span>
              <FolderGlyph />
              <span>{copy.editorFolder}</span>
            </div>
            <div className="quiet-file">
              <FileGlyph />
              <span>Ideas.md</span>
            </div>
            <div className="quiet-file is-selected">
              <FileGlyph />
              <span>{copy.editorTitle}</span>
            </div>
            <div className="quiet-file">
              <FileGlyph />
              <span>Roadmap.md</span>
            </div>
            <div className="quiet-folder quiet-folder--muted">
              <span className="quiet-folder-mark">▸</span>
              <FolderGlyph />
              <span>{copy.editorFolder === 'Writing' ? 'Personal' : '个人'}</span>
            </div>
            <div className="quiet-folder quiet-folder--muted">
              <span className="quiet-folder-mark">▸</span>
              <FolderGlyph />
              <span>{copy.editorFolder === 'Writing' ? 'Archive' : '归档'}</span>
            </div>
          </div>
          <div className="quiet-editor-sidebar-settings">
            <SettingsIcon aria-hidden="true" />
            <span>{copy.editorSettings}</span>
          </div>
        </aside>
        <article className="quiet-editor-rendered">
          <h1>{copy.editorArticleTitle}</h1>
          <p className="quiet-rendered-intro">{copy.editorArticleLead}</p>
          <blockquote>{copy.editorArticleQuote}</blockquote>
          <h2>{copy.editorArticleSection}</h2>
          <p>{copy.editorArticleBody}</p>
          <h2>{copy.editorNext}</h2>
          <p>{copy.editorIntro}</p>
        </article>
      </div>
    </div>
  )
}

function FeatureVisual({ index, copy }: { index: number; copy: Copy }) {
  if (index === 0) {
    return (
      <div className="quiet-visual quiet-visual--typing">
        <div className="quiet-visual-label">As you type</div>
        <strong>Bold</strong>, <em>italics</em>, <a href="#markdown">links</a> and{' '}
        <code>code</code> all render instantly.
      </div>
    )
  }

  if (index === 1) {
    return (
      <div className="quiet-visual quiet-visual--tree">
        <div className="quiet-visual-pane">
          <span className="quiet-pane-title">{copy.editorDocuments}</span>
          <span className="quiet-tree-row"><span>▾</span><FolderGlyph />{copy.editorFolder}</span>
          <span className="quiet-tree-row"><FileGlyph />Ideas.md</span>
          <span className="quiet-tree-row is-selected"><FileGlyph />{copy.editorTitle}</span>
          <span className="quiet-tree-row"><FileGlyph />Roadmap.md</span>
        </div>
        <div className="quiet-visual-pane quiet-visual-pane--recent">
          <span className="quiet-pane-title">{copy.editorRecent}</span>
          <span className="quiet-tree-row"><FileGlyph />{copy.editorTitle}</span>
          <span className="quiet-tree-row"><FileGlyph />Ideas.md</span>
          <span className="quiet-tree-row"><FileGlyph />Roadmap.md</span>
          <span className="quiet-tree-row"><FileGlyph />Meeting Notes.md</span>
        </div>
      </div>
    )
  }

  if (index === 2) {
    return (
      <div className="quiet-visual quiet-visual--search">
        <div className="quiet-search-field">
          <SearchIcon aria-hidden="true" />
          <span>{copy.editorTitle.replace('.md', '').toLowerCase()}</span>
          <b>×</b>
        </div>
        <div className="quiet-search-result is-selected">
          <FileGlyph />
          <span>
            <strong>{copy.editorTitle}</strong>
            <small>~/Documents/Writing/{copy.editorTitle}</small>
          </span>
        </div>
        <div className="quiet-search-result">
          <FileGlyph />
          <span>
            <strong>Project Plan.md</strong>
            <small>~/Documents/Work/Project Plan.md</small>
          </span>
        </div>
        <div className="quiet-search-result">
          <FileGlyph />
          <span>
            <strong>Meeting Notes.md</strong>
            <small>~/Documents/Work/Meeting Notes.md</small>
          </span>
        </div>
      </div>
    )
  }

  if (index === 3) {
    return (
      <div className="quiet-visual quiet-visual--links">
        <p>
          See also: <a href="#features">[Roadmap](../Roadmap.md)</a>
        </p>
        <p>
          and <a href="#features">[Ideas](Ideas.md)</a>.
        </p>
        <span className="quiet-link-caret" aria-hidden="true" />
      </div>
    )
  }

  if (index === 4) {
    return (
      <div className="quiet-visual quiet-visual--history">
        <div className="quiet-history-icon">
          <TargetIcon aria-hidden="true" />
        </div>
        <div>
          <strong>{localeText(copy, 'Local history', '本地历史')}</strong>
          <span>{localeText(copy, 'Browse and restore previous versions of your document.', '浏览并恢复文档的历史版本。')}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="quiet-visual quiet-visual--typing">
      <div className="quiet-visual-label">{localeText(copy, 'Local CLI & MCP', '纯本地 CLI 与 MCP')}</div>
      <code>inkiva-cli mcp install</code>{' '}
      {localeText(
        copy,
        'for read-only stdio MCP, spec lint, and Context Bundles.',
        '按需启用只读 stdio MCP、规范体检与上下文打包。'
      )}
    </div>
  )
}

function localeText(copy: Copy, en: string, zh: string) {
  return copy === COPY['zh-CN'] ? zh : en
}

function AppearanceVisual({ name }: { name: string }) {
  const isDark = name === 'Inkiva Dark'
  const isPaper = name === 'Inkiva Paper'
  return (
    <div className={`quiet-appearance-card${isDark ? ' is-dark' : ''}${isPaper ? ' is-paper' : ''}`}>
      <div className="quiet-appearance-window">
        <span className="quiet-appearance-title">{name.split(' ')[1]}</span>
        <span># Heading</span>
        <span>
          <strong>**bold**</strong> <em>_italic_</em>
        </span>
        <span>&gt; quote</span>
      </div>
      <div className="quiet-appearance-meta">
        <strong>{name}</strong>
        <span>
          <i />
          <i />
        </span>
      </div>
    </div>
  )
}

function DownloadCard({ target }: { target: (typeof DOWNLOAD_TARGETS)[number] }) {
  const Icon = target.id === 'windows-x64' ? WindowsIcon : MacIcon
  return (
    <a
      className="quiet-platform"
      href={target.href}
      data-umami-event="download-click"
      data-umami-event-platform={target.id}
      {...EXT_LINK}
    >
      <Icon aria-hidden="true" />
      <span>
        <strong>{target.label}</strong>
        <small>{target.detail}</small>
      </span>
    </a>
  )
}

export default function QuietHomePage({ locale = 'en' }: { locale?: Locale }) {
  const copy = COPY[locale]
  const isChinese = locale === 'zh-CN'

  return (
    <main className="quiet-site" lang={isChinese ? 'zh-CN' : 'en'}>
      <header className="quiet-hero" id="top">
        <QuietNav locale={locale} copy={copy} />
        <div className="quiet-wrap quiet-hero-content">
          <div className="quiet-hero-copy quiet-reveal reveal">
            <div className="quiet-eyebrow">
              <span>{INKIVA_VERSION_LABEL}</span>
              {copy.eyebrow}
            </div>
            <h1>
              {copy.heroTitle} <em>{copy.heroTitleAccent}</em>
            </h1>
            <p>{copy.heroBody}</p>
            <div className="quiet-hero-actions">
              <a
                className="quiet-button quiet-button--primary"
                href={DOWNLOAD.releases}
                data-umami-event="download-click"
                data-umami-event-platform="hero-releases"
                {...EXT_LINK}
              >
                <DownloadIcon aria-hidden="true" />
                {copy.heroDownload}
              </a>
              <Link className="quiet-hero-link" href={isChinese ? '/docs/zh-CN/installation/' : '/docs/installation/'}>
                {copy.heroDocs}
              </Link>
              <Link className="quiet-hero-link" href={isChinese ? '/zh-CN/compare/typora/' : '/compare/typora/'}>
                {copy.heroCompare}
              </Link>
            </div>
            <p className="quiet-hero-note">{copy.heroNote}</p>
            <div
              className="hero-proof-strip"
              aria-label={isChinese ? '核心性能实测亮点' : 'Core performance highlights'}
            >
              {SYSTEM_A_HERO_PROOFS.map((proof) => (
                <a key={proof.id} className="hero-proof-item" href="#performance">
                  <div className="hero-proof-val">
                    {proof.value}{' '}
                    <b>{isChinese && proof.id === 'proof-drift' ? '处漂移' : proof.badge}</b>
                  </div>
                  <div className="hero-proof-lbl">{proof.label[locale]}</div>
                </a>
              ))}
            </div>
          </div>
          <div className="quiet-editor-wrap quiet-reveal quiet-reveal--delay reveal d2">
            <QuietEditor copy={copy} />
          </div>
        </div>
        <div className="quiet-stamp">{copy.quietStamp}</div>
      </header>

      <PerformanceSection locale={locale} surface="ink" showBenchmarksLink />

      <section className="quiet-intro quiet-paper" id="features">
        <div className="quiet-wrap quiet-intro-inner">
          <span className="quiet-section-kicker">{copy.sectionKicker}</span>
          <h2>{copy.sectionTitle}</h2>
          <p>{copy.sectionBody}</p>
        </div>
      </section>

      <section className="quiet-feature-list" aria-label={copy.nav.features}>
        {copy.features.map((feature, index) => (
          <article
            className={`quiet-feature-row ${index % 2 ? 'quiet-ink' : 'quiet-paper'} quiet-reveal reveal`}
            key={feature.number}
          >
            <div className="quiet-wrap quiet-feature-inner">
              <div className="quiet-feature-index">{feature.number}</div>
              <div className="quiet-feature-copy">
                <h2>{feature.title}</h2>
                <p>{feature.body}</p>
              </div>
              <FeatureVisual index={index} copy={copy} />
            </div>
          </article>
        ))}
      </section>

      <section className="quiet-appearances quiet-paper" id="appearances">
        <div className="quiet-wrap quiet-appearances-inner">
          <div className="quiet-appearances-copy">
            <span className="quiet-section-kicker">{copy.appearancesKicker}</span>
            <h2>{copy.appearancesTitle}</h2>
            <p>{copy.appearancesBody}</p>
            <div className="quiet-appearance-pills">
              {copy.appearances.map((appearance) => (
                <span key={appearance}>
                  <i /> {appearance}
                </span>
              ))}
            </div>
          </div>
          <div className="quiet-appearance-grid">
            {copy.appearances.map((appearance) => (
              <AppearanceVisual key={appearance} name={appearance} />
            ))}
          </div>
        </div>
      </section>

      <section className="quiet-markdown quiet-ink" id="markdown">
        <div className="quiet-wrap quiet-markdown-inner">
          <div className="quiet-markdown-copy">
            <span className="quiet-section-kicker">Markdown, kept portable</span>
            <h2>{isChinese ? '标准 Markdown，始终属于你。' : 'Standard Markdown, still yours.'}</h2>
            <p>
              {isChinese
                ? 'Inkiva 不发明新的表达式，也不把文档锁在应用里。文件可以离开 Inkiva，链接仍然是链接，内容仍然是内容。'
                : 'Inkiva does not invent a private syntax or lock your writing inside the app. Leave Inkiva whenever you like: links stay links, and your document stays a document.'}
            </p>
            <div className="quiet-markdown-points">
              <span>
                <CheckIcon aria-hidden="true" /> CommonMark / GFM
              </span>
              <span>
                <CheckIcon aria-hidden="true" /> {isChinese ? '相对链接与标题' : 'Relative links and headings'}
              </span>
              <span>
                <CheckIcon aria-hidden="true" /> {isChinese ? '导出 PDF 与 HTML' : 'Export to PDF and HTML'}
              </span>
            </div>
          </div>
          <div className="quiet-markdown-sample">
            <div className="quiet-sample-bar">
              <span>README.md</span>
              <span>{isChinese ? '普通文件' : 'ordinary file'}</span>
            </div>
            <div className="quiet-sample-body">
              <span className="quiet-code-heading"># Inkiva</span>
              <span>A document-first Markdown editor.</span>
              <span className="quiet-code-heading">## Links</span>
              <span>
                See also: <a href="#features">[Roadmap](./Roadmap.md)</a>
              </span>
              <span className="quiet-code-heading">## Export</span>
              <span>PDF · HTML · Markdown</span>
            </div>
          </div>
        </div>
      </section>

      <section className="quiet-download quiet-ink" id="download">
        <div className="quiet-wrap quiet-download-inner">
          <div className="quiet-download-copy">
            <span className="quiet-section-kicker">
              {copy.downloadKicker} {INKIVA_VERSION_LABEL}
            </span>
            <h2>{copy.downloadTitle}</h2>
            <p>{copy.downloadBody}</p>
            <p className="quiet-download-prompt">
              <span>
                {isChinese ? '正在从 Typora 或 MarkText 切换？' : 'Switching from Typora or MarkText?'}
              </span>{' '}
              <Link href={isChinese ? '/zh-CN/compare/typora/' : '/compare/typora/'}>
                {isChinese ? '查看编辑器对比 →' : 'Compare editors →'}
              </Link>
            </p>
          </div>
          <div className="quiet-platforms">
            {DOWNLOAD_TARGETS.map((target) => (
              <DownloadCard key={target.id} target={target} />
            ))}
          </div>
          <p className="quiet-download-prompt">
            <span>
              {isChinese
                ? 'macOS 安装包暂未签名：拖入 /Applications 后请在终端执行 '
                : 'macOS builds are unsigned: after dragging to /Applications, run '}
              <code className="inline">
                sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app
              </code>
              {isChinese ? ' 放行。' : ' in Terminal.'}
            </span>{' '}
            <Link href={isChinese ? '/docs/zh-CN/installation/' : '/docs/installation/'}>
              {isChinese ? '查看安装说明 →' : 'Installation guide →'}
            </Link>
          </p>
          <div className="quiet-download-links">
            <Link href={isChinese ? '/docs/zh-CN/installation/' : '/docs/installation/'}>
              <ExportIcon aria-hidden="true" /> {copy.docs}
            </Link>
            <a href={DOWNLOAD.repo} {...EXT_LINK}>
              <GitHubIcon aria-hidden="true" /> {copy.github}
            </a>
            <a href={`${DOWNLOAD.repo}/releases`} {...EXT_LINK}>
              <GridSmallIcon aria-hidden="true" /> {copy.changelog}
            </a>
          </div>
        </div>
      </section>

      <footer className="quiet-footer quiet-ink">
        <div className="quiet-wrap quiet-footer-inner">
          <div className="quiet-footer-brand">
            <QuietBrand />
            <p>{copy.footerDescription}</p>
          </div>
          <div className="quiet-footer-links">
            <div>
              <strong>{copy.footerProduct}</strong>
              <a href="#performance">{copy.nav.benchmarks}</a>
              <a href="#features">{copy.nav.features}</a>
              <a href="#appearances">{copy.nav.appearances}</a>
              <a href="#markdown">Markdown</a>
              <a href="#download">{copy.nav.download}</a>
            </div>
            <div>
              <strong>{copy.footerResources}</strong>
              <Link href={isChinese ? '/zh-CN/benchmarks/' : '/benchmarks/'}>
                {isChinese ? '性能基准' : 'Benchmarks'}
              </Link>
              <Link href={isChinese ? '/docs/zh-CN/introduction/' : '/docs/'}>{copy.docs}</Link>
              <Link href={isChinese ? '/zh-CN/compare/typora/' : '/compare/typora/'}>
                {isChinese ? '对比 Typora' : 'Compare with Typora'}
              </Link>
              <Link href={isChinese ? '/zh-CN/compare/marktext/' : '/compare/marktext/'}>
                {isChinese ? '对比 MarkText' : 'Compare with MarkText'}
              </Link>
              <a href={DOWNLOAD.releases} {...EXT_LINK}>
                Releases
              </a>
              <a href={DOWNLOAD.issues} {...EXT_LINK}>
                Issues
              </a>
              <a href={DOWNLOAD.repo} {...EXT_LINK}>
                GitHub
              </a>
            </div>
          </div>
          <div className="quiet-footer-bottom">
            <span>{copy.footerCopyright}</span>
            <span>Write your own momentum.</span>
          </div>
        </div>
      </footer>
      <PageEffects />
    </main>
  )
}
