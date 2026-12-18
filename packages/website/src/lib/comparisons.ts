export type ComparisonLocale = 'en' | 'zh-CN'
export type ComparisonSlug = 'typora' | 'marktext'
export type EditorKey = 'inkiva' | 'typora' | 'marktext'

/**
 * Single verified baseline date shared across English and Chinese compare pages.
 */
export const VERIFIED_AT_ISO = '2026-12-18'

export const VERIFIED_AT_DISPLAY: Record<ComparisonLocale, string> = {
  en: 'December 18, 2026',
  'zh-CN': '2026 年 12 月 18 日'
}

/**
 * Anti-premature-claim lock for M3 Git fidelity. Only enable after external
 * real-world repository validation is formally signed off for release.
 */
export const COMPARISON_FEATURE_GATES = {
  gitZeroDiffClaimEnabled: false
} as const

/**
 * Explicit 5 AST serialization boundaries documented under M3 (BL-018).
 */
export const M3_AST_WHITELIST_BOUNDARIES: readonly string[] = [
  'List indentation width and post-marker spacing normalize during AST emit.',
  'ATX heading spacing and optional closing # hashes normalize (preserving ATX vs. Setext headings).',
  'Blockquote > prefix spacing normalizes consistently across nested quotes.',
  'GFM table column padding and alignment delimiters normalize to canonical spacing.',
  'Blank-line spacing between Markdown blocks normalizes to standard breaks.'
]

export function buildCompareMarkdownSafetyCopy(
  locale: ComparisonLocale,
  gitZeroDiffClaimEnabled: boolean = COMPARISON_FEATURE_GATES.gitZeroDiffClaimEnabled
): string {
  if (gitZeroDiffClaimEnabled) {
    return locale === 'zh-CN'
      ? '支持外部 Git 仓库原位保存并通过 AST 往返无损校验。'
      : 'Edits ordinary Git-tracked Markdown files in place with verified round-trip stability.'
  }
  return locale === 'zh-CN'
    ? '原地读写标准 CommonMark / GFM 文件；绝不导入私有数据库，并透明列出 5 项 AST 归一化边界。'
    : 'Edits ordinary CommonMark/GFM files in place without database lock-in (with 5 documented AST serialization boundaries).'
}

export interface ComparisonCell {
  lead: string
  sub: string
}

export interface ComparisonDimension {
  id: string
  en: {
    label: string
    inkiva: ComparisonCell
    typora: ComparisonCell
    marktext: ComparisonCell
  }
  'zh-CN': {
    label: string
    inkiva: ComparisonCell
    typora: ComparisonCell
    marktext: ComparisonCell
  }
}

export const COMPARISON_DIMENSIONS: readonly ComparisonDimension[] = [
  {
    id: 'price-license',
    en: {
      label: '1. Price & License',
      inkiva: { lead: 'Free · GPL-3.0', sub: 'Open-source, no subscription or paid tier' },
      typora: { lead: 'US$14.99 one-time', sub: '15-day trial · closed source · up to 3 devices' },
      marktext: { lead: 'Free · MIT', sub: 'Open-source upstream · actively maintained (v0.24.0+)' }
    },
    'zh-CN': {
      label: '1. 价格与开源协议',
      inkiva: { lead: '免费 · GPL-3.0', sub: '完全开源，无订阅与付费门槛' },
      typora: { lead: '14.99 美元买断', sub: '15 天试用 · 闭源软件 · 最多 3 台设备' },
      marktext: { lead: '免费 · MIT', sub: '开源上游项目 · 保持活跃维护（v0.24.0+）' }
    }
  },
  {
    id: 'platforms-signing',
    en: {
      label: '2. Platforms & Signing',
      inkiva: {
        lead: 'Windows x64 · macOS',
        sub: 'Intel & Apple Silicon; macOS unsigned (one-time xattr on fresh install, SHA-256 in-app updates after); no Linux'
      },
      typora: { lead: 'Windows, macOS, Linux', sub: 'Signed commercial desktop installers' },
      marktext: { lead: 'Windows, macOS, Linux', sub: 'Community builds across Win / Mac / Linux' }
    },
    'zh-CN': {
      label: '2. 桌面平台与签名',
      inkiva: {
        lead: 'Windows x64 · macOS',
        sub: '支持 Intel / Apple Silicon；macOS 未签名（首次安装需 xattr 放行一次，后续支持应用内 SHA-256 覆盖更新）；暂不支持 Linux'
      },
      typora: { lead: 'Windows / macOS / Linux', sub: '官方签名商业桌面安装包' },
      marktext: { lead: 'Windows / macOS / Linux', sub: '提供三大桌面系统社区构建包' }
    }
  },
  {
    id: 'windows-tabs-split',
    en: {
      label: '3. Win Multi-Tabs & Split',
      inkiva: {
        lead: 'Native tabs + Editable Split',
        sub: 'Multi-tab bar, WYSIWYG + Source live sync & Dual Document editing, Back/Forward history & Reopen Closed Tab'
      },
      typora: { lead: 'No native Windows tabs', sub: 'Window-based workflow on Windows (Issue #638)' },
      marktext: { lead: 'Native multi-tabs', sub: 'Built-in tab bar across documents' }
    },
    'zh-CN': {
      label: '3. Win 多标签与分屏',
      inkiva: {
        lead: '原生多标签 + 可编辑真双栏',
        sub: '内置多标签页、所见+源码实时同步与双文档并行编辑、前进/后退历史与误关标签恢复'
      },
      typora: { lead: 'Windows 无原生多标签', sub: '以独立窗口为主（官方请求 Issue #638）' },
      marktext: { lead: '原生多标签页', sub: '支持同窗口多标签切换' }
    }
  },
  {
    id: 'section-folding',
    en: {
      label: '4. Long-Form Section Folding',
      inkiva: {
        lead: 'H1–H6 persistent folding',
        sub: 'Persistent body folding, fold shortcuts with Outline sync & zero-mutation live heading numbers'
      },
      typora: { lead: 'Outline folding only', sub: 'No in-document body section folding (#499)' },
      marktext: { lead: 'Session-only body folding', sub: 'Resets when tabs close (PR #6060)' }
    },
    'zh-CN': {
      label: '4. 长文正文折叠',
      inkiva: {
        lead: 'H1–H6 跨会话持久化',
        sub: '支持正文折叠跨会话记忆、折叠快捷键与大纲双向同步、正文实时标题编号（不污染源码）'
      },
      typora: { lead: '仅大纲侧栏折叠', sub: '不支持正文区域折叠（Issue #499）' },
      marktext: { lead: '仅标签页存活期折叠', sub: '关闭标签后折叠状态重置（PR #6060）' }
    }
  },
  {
    id: 'local-history',
    en: {
      label: '5. Local History & Recovery',
      inkiva: {
        lead: 'Built-in history, Diff & AES-256-GCM',
        sub: 'Named checkpoints, external SHA-256 hot-reload & OS read-only Save As recovery, sidecar inline Track Changes / 3-way merge / read-only Git Gutter, single-doc AES-256-GCM lock, crash recovery'
      },
      typora: {
        lead: 'No built-in local history',
        sub: 'Relies on autosave or OS-level versioning on Win/Linux'
      },
      marktext: {
        lead: 'Crash / session recovery',
        sub: 'Explicitly excludes built-in local version history (PR #5922)'
      }
    },
    'zh-CN': {
      label: '5. 本地历史与恢复',
      inkiva: {
        lead: '内置历史 Diff 与 AES-256-GCM 锁',
        sub: '命名检查点、外部变更 SHA-256 热重载与系统只读另存为恢复、旁挂行内 Track Changes / 三路合并 / 只读 Git Gutter、单篇 AES-256-GCM 加密锁与崩溃保护'
      },
      typora: {
        lead: 'Win/Linux 无内置本地历史',
        sub: '依赖自动保存或操作系统级文件版本'
      },
      marktext: {
        lead: '崩溃 / 会话恢复',
        sub: '明确不含内置本地版本历史与对比（PR #5922）'
      }
    }
  },
  {
    id: 'links-assets',
    en: {
      label: '6. Relative Links & Assets',
      inkiva: {
        lead: 'Zero-vault Links + 5-Mode Views',
        sub: 'Standard relative link/image/#heading completion, rename/move link repair, folder-only Table/Kanban/Gantt/.canvas morphing, ImageLightbox mosaic redaction, offline OCR & EXIF strip'
      },
      typora: { lead: 'No auto link repair', sub: 'Renaming files does not rewrite relative links (#2490)' },
      marktext: {
        lead: 'Not in public docs',
        sub: 'No documented backlink repair or orphan image cleanup flow'
      }
    },
    'zh-CN': {
      label: '6. 相对链接与本地图片',
      inkiva: {
        lead: '零 Vault 链接 + 五态视图 + 脱敏',
        sub: '相对路径/标题补全、改名自动修链、文件夹态表格/看板/甘特/画布变形、灯箱马赛克脱敏、离线 OCR 与 EXIF 剥离'
      },
      typora: { lead: '不支持改名自动修链', sub: '移动或重命名不自动修补相对链接（#2490）' },
      marktext: {
        lead: '公开文档未标注该流程',
        sub: '未内置反链修复与孤儿图片清理闭环'
      }
    }
  },
  {
    id: 'pdf-html-delivery',
    en: {
      label: '7. PDF & HTML Delivery',
      inkiva: {
        lead: 'PDF Presets, Typst, DOCX & Batch',
        sub: 'LaTeX-free PDF preview & publishing presets, folder batch PDF/HTML, local Typst PDF, Pandoc DOCX/ODT/EPUB/PPTX, TextBundle v2, preflight redaction & --- Slides'
      },
      typora: {
        lead: 'PDF header/footer, no preview',
        sub: 'No interactive paginated preview (#2940) or native Base64 HTML export'
      },
      marktext: {
        lead: 'Standard PDF & HTML export',
        sub: 'No auto PDF page numbers (#1746/#5975) or Base64 single-file HTML'
      }
    },
    'zh-CN': {
      label: '7. PDF 与 HTML 交付',
      inkiva: {
        lead: 'PDF 预设、Typst、DOCX 与批量导出',
        sub: '免 LaTeX 分页预览与出版预设、同目录批量导出、本机 Typst PDF、Pandoc DOCX/ODT/EPUB/PPTX、TextBundle v2、发布前脱敏与 --- 幻灯片'
      },
      typora: {
        lead: '支持页眉页脚但无分页预览',
        sub: '无交互式分页预览（#2940）与原生 Base64 单文件 HTML 导出'
      },
      marktext: {
        lead: '基础 PDF / HTML 导出',
        sub: '原生 PDF 无自动页码（#1746/#5975），无原生 Base64 单文件 HTML'
      }
    }
  },
  {
    id: 'gfm-diagrams',
    en: {
      label: '8. Modern GFM & Diagrams',
      inkiva: {
        lead: 'Alerts + Live Links + Whiteboard',
        sub: 'Lazy KaTeX/Mermaid/PlantUML/D2/Typst, BibTeX [@key], .svg whiteboard, table formulas, <details> toggle, Frontmatter bar, and safe cross-file embeds'
      },
      typora: {
        lead: '5 GitHub Alerts + Diagrams',
        sub: 'Mature GFM, math, and diagram ecosystem'
      },
      marktext: {
        lead: '5 GitHub Alerts (v0.24.0+)',
        sub: 'KaTeX math and diagram extensions'
      }
    },
    'zh-CN': {
      label: '8. 现代 GFM 与图表',
      inkiva: {
        lead: 'Alerts + 活链接 + 矢量白板',
        sub: 'KaTeX/Mermaid/PlantUML/D2/Typst 懒渲染、BibTeX [@key]、.svg 白板、表格公式、<details> 折叠与安全跨文件嵌入'
      },
      typora: {
        lead: '支持 5 种 GitHub Alerts',
        sub: '成熟的数学公式与主流图表支持'
      },
      marktext: {
        lead: '支持 5 种 Alerts（v0.24.0+）',
        sub: '支持 KaTeX 数学与图表扩展'
      }
    }
  },
  {
    id: 'multi-file-bilingual',
    en: {
      label: '9. Multi-File & Bilingual Writing',
      inkiva: {
        lead: 'CM6 + Scoped CLI/MCP + Privacy',
        sub: 'CM6 multi-cursor & plain-text fast-open, scoped @inkiva/mcp (.inkivaignore/--allow/--deny), offline remote-image block, opt-in LanguageTool & folder replace'
      },
      typora: {
        lead: 'No folder-wide replace',
        sub: 'Open requests for batch replace (#2824) and mixed-language spell (#3413)'
      },
      marktext: { lead: 'Folder search', sub: 'Standard single-locale spellchecking' }
    },
    'zh-CN': {
      label: '9. 跨文件替换与双语拼写',
      inkiva: {
        lead: 'CM6 + 作用域 CLI/MCP + 隐私拦截',
        sub: 'CM6 多光标与纯文本快开、作用域可控 @inkiva/mcp（.inkivaignore/--allow/--deny）、远端图离线拦截、可选 LanguageTool 与目录批量替换'
      },
      typora: {
        lead: '不支持目录级批量替换',
        sub: '批量替换（#2824）与单篇多语种拼写（#3413）仍为公开请求'
      },
      marktext: { lead: '目录搜索', sub: '常规单语种拼写检查' }
    }
  },
  {
    id: 'upstream-portability',
    en: {
      label: '10. Upstream & Portability',
      inkiva: {
        lead: 'MarkText derivative · GPL-3.0',
        sub: buildCompareMarkdownSafetyCopy('en')
      },
      typora: {
        lead: 'Independent commercial editor',
        sub: 'Standard local Markdown files without cloud lock-in'
      },
      marktext: {
        lead: 'Original upstream · MIT',
        sub: 'Supports multi-folder roots and Reading Mode'
      }
    },
    'zh-CN': {
      label: '10. 上游渊源与可移植性',
      inkiva: {
        lead: '源自 MarkText · GPL-3.0',
        sub: buildCompareMarkdownSafetyCopy('zh-CN')
      },
      typora: { lead: '独立商业闭源产品', sub: '标准本地 Markdown 文件存储' },
      marktext: { lead: '原始开源上游 · MIT', sub: '支持多文件夹根与 Reading Mode' }
    }
  }
]

export interface ComparisonFaqItem {
  question: string
  answer: string
}

export interface ComparisonSourceLink {
  label: string
  href: string
}

export interface ComparisonPageLocaleContent {
  kicker: string
  h1: string
  lead: string
  upstreamBanner?: string
  tldrHeading: string
  tldrCards: ReadonlyArray<{
    editor: EditorKey
    heading: string
    body: string
  }>
  tableHeading: string
  fitHeading: string
  fitCards: ReadonlyArray<{
    heading: string
    body: string
  }>
  noteTitle: string
  noteBody: string
  faqHeading: string
  faqs: readonly ComparisonFaqItem[]
  sourcesHeading: string
  sources: readonly ComparisonSourceLink[]
  crossLinkLabel: string
  crossLinkHref: string
  ctaTitle: string
  ctaBody: string
  ctaButton: string
}

export interface ComparisonPageContent {
  slug: ComparisonSlug
  en: ComparisonPageLocaleContent
  'zh-CN': ComparisonPageLocaleContent
}

const SHARED_FAQS_EN: readonly ComparisonFaqItem[] = [
  {
    question: 'Is Inkiva permanently free with no paid plans?',
    answer:
      'Yes. Inkiva is free and open-source software licensed under GPL-3.0, with no subscription, user account, or paid pro tier.'
  },
  {
    question: 'How does Inkiva relate to MarkText?',
    answer:
      'Inkiva is built on the MarkText upstream codebase and pursues a focused Windows and macOS document-first workflow under GPL-3.0. MarkText remains actively maintained (v0.24.0+) under the MIT license.'
  },
  {
    question: 'Can Inkiva open existing Typora or MarkText .md files directly?',
    answer:
      'Yes. Inkiva opens and saves ordinary CommonMark and GitHub Flavored Markdown files directly on disk without importing into a proprietary database.'
  },
  {
    question: 'Does Inkiva support Linux, and how do I open the unsigned macOS build?',
    answer:
      'Linux is not a current Inkiva release target—use Typora or MarkText on Linux. On macOS, because builds are currently unsigned, run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` once after dragging the app into /Applications for a fresh install (never disable Gatekeeper globally); subsequent updates from /Applications support Inkiva\'s SHA-256 verified in-app updater.'
  },
  {
    question: 'Does Inkiva work offline, and does it include cloud sync or AI?',
    answer:
      'Inkiva is 100% local and offline-first: there is no user account, no cloud sync or upload, and no built-in AI chat sidebar. Instead, it offers local AI workflow helpers—desktop CLI (--wait, stdin, --from-clipboard), standalone @inkiva/cli (outline/section/search/tokens/bundle), on-demand read-only stdio @inkiva/mcp (`inkiva-cli mcp install`, zero resident ports), AGENTS.md/CLAUDE.md/SKILL.md spec lint, lossless AI paste cleanup, zero-pollution review annotations with Review Prompt copy, offline token estimation, and multi-doc Context Bundle packaging.'
  }
]

const SHARED_FAQS_ZH: readonly ComparisonFaqItem[] = [
  {
    question: 'Inkiva 是否永久免费、有没有付费计划？',
    answer: 'Inkiva 基于 GPL-3.0 协议永久免费开源，没有任何付费专业版、订阅或账号限制。'
  },
  {
    question: 'Inkiva 与 MarkText 是什么关系？',
    answer:
      'Inkiva 基于 MarkText 上游演进而来，采用 GPL-3.0 协议聚焦 Windows 与 macOS 文档优先及本地安全交付工作流；MarkText 本身仍在 MIT 协议下持续活跃维护（v0.24.0+）。'
  },
  {
    question: '能直接打开原有的 Typora 或 MarkText .md 文件吗？',
    answer:
      '可以。Inkiva 直接原地读写标准的 CommonMark / GFM `.md` 文件，不需要迁移到任何私有数据库中。'
  },
  {
    question: '是否支持 Linux？macOS 未签名安装包如何安全打开？',
    answer:
      'Inkiva 当前暂不支持 Linux，Linux 用户可继续使用 Typora 或 MarkText。macOS 安装包当前尚未签名，首次全新安装拖入 /Applications 后请在终端执行一次 `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` 放行（切勿全局关闭 Gatekeeper）；安装到位后后续版本可直接在应用内通过 SHA-256 校验覆盖更新。'
  },
  {
    question: '是否完全离线可用？有没有云同步或内置 AI？',
    answer:
      'Inkiva 坚持 100% 本地离线优先，没有账号体系、云同步或云端上传，也没有内置 AI 聊天框；同时提供面向外部 AI 工具的纯本地工作流能力，包括桌面端 CLI（--wait/管道/剪贴板）、独立 @inkiva/cli（outline/section/search/tokens/bundle）、一键配置按需只读 stdio @inkiva/mcp（`inkiva-cli mcp install`，零常驻端口）、AGENTS.md/CLAUDE.md/SKILL.md 规范体检、AI 粘贴无损清洗、零污染审阅批注与 Review Prompt 导出、离线 Token 估算及跨文档 Context Bundle 打包。'
  }
]

const PRIMARY_SOURCES_EN: readonly ComparisonSourceLink[] = [
  { label: 'Inkiva GitHub repository & GPL-3.0 license', href: 'https://github.com/Bulls1986/Inkiva' },
  { label: 'Inkiva installation guide', href: 'https://www.inkiva.net/docs/installation/' },
  { label: 'Typora official website & pricing', href: 'https://typora.io/' },
  { label: 'Typora store & licensing FAQ', href: 'https://store.typora.io/' },
  { label: 'MarkText GitHub repository (MIT)', href: 'https://github.com/marktext/marktext' },
  { label: 'MarkText official releases (v0.24.0+)', href: 'https://github.com/marktext/marktext/releases' }
]

const PRIMARY_SOURCES_ZH: readonly ComparisonSourceLink[] = [
  { label: 'Inkiva GitHub 仓库与 GPL-3.0 协议', href: 'https://github.com/Bulls1986/Inkiva' },
  { label: 'Inkiva 官方安装指南', href: 'https://www.inkiva.net/docs/zh-CN/installation/' },
  { label: 'Typora 官方网站与授权定价', href: 'https://typora.io/' },
  { label: 'Typora 商店与常见授权问题', href: 'https://store.typora.io/' },
  { label: 'MarkText 官方仓库（MIT）', href: 'https://github.com/marktext/marktext' },
  { label: 'MarkText 官方版本发布（v0.24.0+）', href: 'https://github.com/marktext/marktext/releases' }
]

export const TYPORA_COMPARISON_COPY: ComparisonPageContent = {
  slug: 'typora',
  en: {
    kicker: 'MARKDOWN EDITOR COMPARISON',
    h1: 'Typora vs MarkText vs Inkiva (2026)',
    lead: 'Comparing Typora ($14.99), MarkText (MIT), and Inkiva (GPL-3.0): editable split view, zero-vault table/kanban/canvas, sidecar Track Changes, Typst/DOCX/PDF preview, and scoped CLI/MCP.',
    tldrHeading: 'TL;DR — 3-Second Decision Guide',
    tldrCards: [
      {
        editor: 'inkiva',
        heading: 'Choose Inkiva',
        body: 'Free GPL-3.0 for Windows & macOS: native tabs & editable split, sidecar Track Changes & AES-256-GCM lock, folder-only Table/Kanban/Gantt/Canvas views, persistent heading folding, paginated PDF presets, Typst/DOCX/batch export, and scoped CLI/MCP.'
      },
      {
        editor: 'typora',
        heading: 'Choose Typora',
        body: 'You prefer an established US$14.99 one-time commercial editor with official signed installers and Linux support.'
      },
      {
        editor: 'marktext',
        heading: 'Choose MarkText',
        body: 'You want an MIT-licensed upstream editor (actively maintained at v0.24.0+) with Linux builds, multi-folder roots, and Reading Mode.'
      }
    ],
    tableHeading: '10-Dimension Fact Comparison',
    fitHeading: 'Who Each Editor Fits Best',
    fitCards: [
      {
        heading: 'Document-first Windows & macOS writers (Inkiva)',
        body: 'Ideal if you live inside long local `.md` documents, want persistent H1–H6 section folding, named local history checkpoints, paginated PDF preview without LaTeX, and safe `.assets`/link tooling.'
      },
      {
        heading: 'Commercial polish & Linux parity (Typora)',
        body: 'Fits writers who want a mature commercial app (v1.14.x / 2.0 Beta), notarized/signed desktop binaries across Win/Mac/Linux, and do not mind US$14.99 one-time licensing—or who are comparing subscription tools like Bear Pro ($39.99/yr) or multi-platform iA Writer ($89.98 across macOS and Windows, non-lifetime upgrades).'
      },
      {
        heading: 'MIT licensing & multi-root trees (MarkText)',
        body: 'Best for teams and Linux users who specifically require the permissive MIT license, Reading Mode, or multi-folder project trees.'
      }
    ],
    noteTitle: 'Important Scope & Verification Context',
    noteBody:
      'Inkiva does not claim to outperform Typora (v1.14.x / 2.0 Beta) or MarkText (v0.24.0+) in every workflow. Linux, cloud sync, mobile apps, and AI assistants are outside Inkiva scope; Windows code signing / WinGet / Scoop distribution are not yet published. On macOS, builds are currently unsigned—run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` after installing without disabling Gatekeeper.',
    faqHeading: 'Frequently Asked Questions',
    faqs: SHARED_FAQS_EN,
    sourcesHeading: 'Primary Official Sources',
    sources: PRIMARY_SOURCES_EN,
    crossLinkLabel: 'Focused comparison: Inkiva vs MarkText →',
    crossLinkHref: '/compare/marktext/',
    ctaTitle: 'Try Inkiva on your existing Markdown files.',
    ctaBody: 'Free and open-source under GPL-3.0 for Windows x64 and macOS.',
    ctaButton: 'Download Inkiva'
  },
  'zh-CN': {
    kicker: 'MARKDOWN 编辑器事实对比',
    h1: 'Typora、MarkText 与 Inkiva（2026）深度对比',
    lead: '横向对比 Typora（14.99 美元）、MarkText（MIT）与 Inkiva（GPL-3.0）：可编辑双栏分屏、零 Vault 表格/看板/画布、旁挂审阅与加密锁、Typst/DOCX/PDF 预设及作用域 CLI/MCP。',
    tldrHeading: 'TL;DR · 3 秒选型速答',
    tldrCards: [
      {
        editor: 'inkiva',
        heading: '选 Inkiva（墨映）',
        body: '免费开源（GPL-3.0）；支持 Windows / macOS，具备真双栏分屏、旁挂行内 Track Changes 与 AES-256-GCM 加密锁、文件夹态表格/看板/甘特/画布、跨会话正文折叠、PDF 出版预设、Typst/DOCX/批量导出及作用域可控 CLI/MCP。'
      },
      {
        editor: 'typora',
        heading: '选 Typora',
        body: '认可 14.99 美元买断商业授权，偏爱成熟闭源生态，或需要官方签名的 Linux 安装包。'
      },
      {
        editor: 'marktext',
        heading: '选 MarkText',
        body: '需要 MIT 开源协议或 Linux 安装包，偏好上游活跃版本（v0.24.0+）的多文件夹根工作流。'
      }
    ],
    tableHeading: '10 维一手事实对比表',
    fitHeading: '各自最适合哪类写作人群？',
    fitCards: [
      {
        heading: '注重本地历史与文档交付的 Windows / macOS 作者（选 Inkiva）',
        body: '适合经常编写技术规范、论文与长篇笔记的作者，注重正文折叠记忆、可视 Diff 本地回溯、跨文件批量替换及稳定的 PDF / HTML 交付。'
      },
      {
        heading: '偏爱成熟商业软件与全平台签名包（选 Typora）',
        body: '适合预算充裕、需要官方商业签名且在 Linux/Windows/macOS 间保持一致购买体验的用户。'
      },
      {
        heading: '需要 MIT 协议或 Linux 支持（选 MarkText）',
        body: '适合合规要求 MIT 许可、主力桌面为 Linux 或习惯多根目录阅读模式的开源用户。'
      }
    ],
    noteTitle: '边界说明与安全提示',
    noteBody:
      'Inkiva 并非在所有场景替代 Typora 或 MarkText：Linux、移动端、云端协同和 AI 生成均不在定位范围内；Windows 代码签名与 WinGet / Scoop 分发尚未正式发布。macOS 当前构建包暂未签名，拖入 /Applications 后请执行 `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` 放行，切勿全局关闭 Gatekeeper。',
    faqHeading: '常见问题',
    faqs: SHARED_FAQS_ZH,
    sourcesHeading: '一手官方参考来源',
    sources: PRIMARY_SOURCES_ZH,
    crossLinkLabel: '查看专项对比：Inkiva vs MarkText 上游差异 →',
    crossLinkHref: '/zh-CN/compare/marktext/',
    ctaTitle: '用你现有的本地 Markdown 文件直接体验 Inkiva。',
    ctaBody: 'GPL-3.0 免费开源，提供 Windows x64 与 macOS 客户端。',
    ctaButton: '下载 Inkiva'
  }
}

export const MARKTEXT_COMPARISON_COPY: ComparisonPageContent = {
  slug: 'marktext',
  en: {
    kicker: 'UPSTREAM & DERIVATIVE COMPARISON',
    h1: 'Inkiva vs MarkText (2026): License, Platforms & Workflow',
    lead: 'Built on the MarkText upstream codebase (actively maintained at v0.24.0+). Compare GPL-3.0 vs MIT, Windows/macOS depth, zero-vault Kanban/Canvas, sidecar Track Changes, Typst/DOCX/PDF presets, and scoped CLI/MCP.',
    upstreamBanner:
      'Upstream Credit: MarkText is an active MIT-licensed open-source editor (v0.24.0+) offering Linux packages, multi-folder roots, and Reading Mode. Choose MarkText if those capabilities match your setup.',
    tldrHeading: 'TL;DR — MarkText vs Inkiva at a Glance',
    tldrCards: [
      {
        editor: 'inkiva',
        heading: 'Choose Inkiva',
        body: 'You run Windows or macOS, prefer zero-vault safety, and want persistent heading folding, sidecar Track Changes & AES-256-GCM lock, folder Table/Kanban/Gantt/Canvas views, PDF presets & Typst/DOCX/batch export, and scoped CLI/MCP.'
      },
      {
        editor: 'marktext',
        heading: 'Choose MarkText',
        body: 'You need the permissive MIT license, run Linux desktop builds, or rely on multi-folder workspace roots and Reading Mode.'
      }
    ],
    tableHeading: 'Side-by-Side Comparison (Inkiva vs MarkText)',
    fitHeading: 'When to Stay on MarkText vs Switch to Inkiva',
    fitCards: [
      {
        heading: 'Stay with or choose MarkText',
        body: 'Best when Linux builds, MIT licensing compatibility, Reading Mode, or opening multiple root folders simultaneously are core daily requirements.'
      },
      {
        heading: 'Adopt Inkiva on Windows & macOS',
        body: 'Designed for writers who want tighter document safeguards—explicit relative-link repair, orphan image Trash cleanup, visual history Diff, and predictable PDF/Base64 HTML delivery.'
      }
    ],
    noteTitle: 'Respecting Upstream While Focusing Direction',
    noteBody:
      'Inkiva inherits CommonMark/GFM editing foundations from MarkText while evolving its own product direction under GPL-3.0. All Markdown files stay completely portable between Inkiva, MarkText, and any plain text editor.',
    faqHeading: 'Frequently Asked Questions',
    faqs: SHARED_FAQS_EN,
    sourcesHeading: 'Primary Official Sources',
    sources: PRIMARY_SOURCES_EN,
    crossLinkLabel: 'Compare all three: Typora vs MarkText vs Inkiva →',
    crossLinkHref: '/compare/typora/',
    ctaTitle: 'Switching from MarkText on Windows or macOS?',
    ctaBody: 'Open your existing Markdown folder in place with Inkiva—free under GPL-3.0.',
    ctaButton: 'Download Inkiva'
  },
  'zh-CN': {
    kicker: '上游与衍生版本专项对比',
    h1: 'Inkiva vs MarkText（2026）：协议、平台与工作流差异',
    lead: '致谢活跃维护中的 MarkText 上游（v0.24.0+），深入对比 GPL-3.0 vs MIT、Windows/macOS 聚焦、零 Vault 看板/画布、旁挂审阅与加密锁、Typst/DOCX/PDF 预设及作用域 CLI/MCP 差异。',
    upstreamBanner:
      '致谢上游 MarkText：MarkText 是在 MIT 协议下保持活跃维护的优秀开源项目（已发布 v0.24.0+），原生支持 Linux、多文件夹根与 Reading Mode。如你需要这些特性，欢迎直接使用上游 MarkText。',
    tldrHeading: 'TL;DR · 3 秒选择 MarkText 或 Inkiva',
    tldrCards: [
      {
        editor: 'inkiva',
        heading: '选 Inkiva（墨映）',
        body: '专注 Windows 与 macOS：需要跨会话正文折叠、旁挂行内 Track Changes 与 AES-256-GCM 加密锁、文件夹态表格/看板/甘特/画布、PDF 出版预设与 Typst/DOCX/批量导出，以及作用域可控的 CLI/MCP。'
      },
      {
        editor: 'marktext',
        heading: '选 MarkText 上游',
        body: '需要 MIT 宽松开源协议、Linux 桌面安装包，或依赖多文件夹根侧栏与 Reading Mode。'
      }
    ],
    tableHeading: '核心能力与工作流对比（Inkiva vs MarkText）',
    fitHeading: '什么情况保留 MarkText，什么情况选 Inkiva？',
    fitCards: [
      {
        heading: '推荐继续使用 MarkText 的场景',
        body: '主力操作系统包含 Linux、需要 MIT 协议分发兼容性，或日常重度使用多文件夹根与只读浏览（Reading Mode）。'
      },
      {
        heading: '推荐在 Win/macOS 选用 Inkiva 的场景',
        body: '希望围绕普通本地 `.md` 获得更多安全防护：改名断链提示修复、孤儿图片清理进回收站、检查点 Diff 恢复以及精细化 PDF/HTML 交付控制。'
      }
    ],
    noteTitle: '开源致谢与文件互通承诺',
    noteBody:
      'Inkiva 源自 MarkText 上游代码库并在 GPL-3.0 下独立演进产品路线。无论你现在使用 MarkText、Inkiva 还是任意纯文本工具，标准 Markdown 文件均可无缝双向打开。',
    faqHeading: '常见问题',
    faqs: SHARED_FAQS_ZH,
    sourcesHeading: '一手官方参考来源',
    sources: PRIMARY_SOURCES_ZH,
    crossLinkLabel: '三方横向对比：Typora、MarkText 与 Inkiva →',
    crossLinkHref: '/zh-CN/compare/typora/',
    ctaTitle: '准备在 Windows 或 macOS 上从 MarkText 迁移试用？',
    ctaBody: '无需转换任何格式，直接打开你现有的 Markdown 文件夹。',
    ctaButton: '下载 Inkiva'
  }
}

export function createComparisonFaqJsonLd(
  faqs: readonly ComparisonFaqItem[],
  pageUrl: string
) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${pageUrl}#faq`,
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer
      }
    }))
  }
}
