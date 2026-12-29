'use client'

import Link from 'next/link'
import { useRef } from 'react'
import { DOWNLOAD, DOWNLOAD_TARGETS } from '@/lib/downloads'
import { EXT_LINK } from '@/lib/links'
import { SECTIONS, hash, revealClass } from '@/lib/sections'
import { INKIVA_VERSION_LABEL } from '@/lib/version'
import { useTilt } from '@/hooks/useTilt'
import Nav from './Nav'
import Brand from './Brand'
import PageEffects from './PageEffects'
import MockWindow from './MockWindow'
import FeatureCard from './FeatureCard'
import FeatItem from './FeatItem'
import DocumentWorkflow from './DocumentWorkflow'
import {
  BoltIcon,
  CheckIcon,
  CodeIcon,
  DiagramIcon,
  DownloadIcon,
  ExportIcon,
  FootnoteIcon,
  FrontmatterIcon,
  GitHubIcon,
  GridSmallIcon,
  MacIcon,
  MathIcon,
  SunIcon,
  TableIcon,
  TargetIcon,
  WindowsIcon
} from './Icons'

const ZH_MENU = ['文件', '编辑', '段落', '格式', '视图', '主题', '窗口', '帮助']

const SWATCHES = [
  { name: 'Inkiva Light', bg: '#ffffff', fg: '#2f3540', accent: '#0b63e5', bgBorder: '#e7e9ed' },
  { name: 'Inkiva Dark', bg: '#1b1d21', fg: '#f3f5f8', accent: '#6eaefe' },
  { name: 'Inkiva Paper', bg: '#fffdf8', fg: '#3d3a35', accent: '#0b63e5', bgBorder: '#e9e4da' }
]

export default function ChineseHomePage() {
  const stageRef = useRef<HTMLDivElement>(null)
  const winRef = useRef<HTMLDivElement>(null)
  useTilt(stageRef, winRef)

  return (
    <>
      <div className="bg-fx" />
      <div className="bg-grid" />
      <Nav locale="zh-CN" />
      <span id="top" />

      <header className="hero">
        <div className="wrap">
          <div className={revealClass(undefined, 'eyebrow')}>
            <span className="tag">{INKIVA_VERSION_LABEL}</span> Inkiva · 墨映
          </div>
          <h1 className={revealClass('d1', 'hero-title')}>
            用 Markdown 写作，<span className="grad-text">让内容自然显现。</span>
          </h1>
          <p className={revealClass('d2', 'hero-sub')}>
            一款平静、专注的所见即所得 Markdown
            编辑器。写作时文档始终就在眼前，需要比较时再打开第二个文档窗格，让意义在原处呈现。
          </p>
          <div className={revealClass('d3', 'hero-cta')}>
            <a className="btn btn-primary btn-lg" href="#download">
              <DownloadIcon />
              免费下载
            </a>
            <a className="btn btn-ghost btn-lg" href={DOWNLOAD.repo} {...EXT_LINK}>
              <GitHubIcon />在 GitHub 查看
            </a>
          </div>
          <div className={revealClass('d4', 'hero-note')}>
            <span>
              <CheckIcon /> 所见即所得，实时呈现
            </span>
            <span>
              <CheckIcon /> Windows x64 · macOS Intel · Apple Silicon
            </span>
            <span>
              <CheckIcon /> GPL-3.0 · 开源
            </span>
          </div>

          <div className={revealClass('d2', 'stage')} id="stage" ref={stageRef}>
            <div className="stage-glow" />
            <MockWindow
              title="发版记录.md"
              showActions
              windowId="heroWin"
              windowRef={winRef}
              menuLabels={ZH_MENU}
            >
              <h1>
                发版记录 <span className="cursor" />
              </h1>
              <p className="doc-sub">一份完全使用 Markdown 编写的动态文档。</p>
              <p className="lead">
                Inkiva 会在你 <strong>输入时</strong>实时渲染格式：标题自然展开，<em>强调</em>
                自动倾斜，
                <code className="inline">代码</code>无需离开当前页面就能清晰呈现。
              </p>
              <h2>本次变化</h2>
              <ul>
                <li>无需预览窗格的实时渲染</li>
                <li>三套主外观：Inkiva Light、Inkiva Dark 与 Inkiva Paper</li>
                <li>开箱支持表格、数学公式、脚注和图表</li>
              </ul>
              <blockquote>写一次，看见意义。</blockquote>
            </MockWindow>
          </div>
        </div>
      </header>

      <section className="block block--top-tight">
        <div className="wrap">
          <div className="stats">
            {[
              ['WYSIWYG', '原位编辑', ''],
              ['3', '主外观', 'd1'],
              ['3', '编辑模式', 'd2'],
              ['GPL-3.0', '开源许可', 'd3']
            ].map(([value, label, delay]) => (
              <div
                className={revealClass(delay as 'd1' | 'd2' | 'd3' | undefined, 'stat')}
                key={label}
              >
                <div className="n grad-text">{value}</div>
                <div className="l">{label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <DocumentWorkflow locale="zh-CN" />

      <section className="block" id={SECTIONS.preview}>
        <div className="wrap">
          <div className="split">
            <div className="split-text">
              <div className="sec-head reveal">
                <span className="kicker">真正的所见即所得</span>
                <h2 className="sec-title">页面就是预览。</h2>
                <p className="sec-desc">
                  自然地写作。Inkiva 保持渲染后的文档始终可见，让 Markdown
                  结构随着输入直接变成易读内容。
                </p>
              </div>
              <div className="feat-list">
                <FeatItem
                  icon={<BoltIcon />}
                  delay="d1"
                  title="原位渲染"
                  description="标题、强调、链接和列表会直接显现，无需离开文档。"
                />
                <FeatItem
                  icon={<CodeIcon />}
                  delay="d2"
                  title="需要时切换源码"
                  description="只有需要完全控制时，才进入原始 Markdown 模式。"
                />
                <FeatItem
                  icon={<GridSmallIcon />}
                  delay="d3"
                  title="粘贴后继续写作"
                  description="粘贴富文本内容，在一份干净、可移植的 Markdown 文档中继续创作。"
                />
              </div>
            </div>
            <div className="reveal d2">
              <MockWindow title="输入时.md" docStyle={{ minHeight: 320 }} menuLabels={ZH_MENU}>
                <h2 style={{ marginTop: 0 }}>输入时</h2>
                <p>
                  <strong>粗体</strong>会立即变成粗体，<em>斜体</em>会自然倾斜，链接在完成后立即变为
                  <a className="link" href="#download">
                    可点击
                  </a>
                  。
                </p>
                <p>列表会自动构建：</p>
                <ul>
                  <li>每个项目只需一次按键</li>
                  <li>嵌套列表自然工作</li>
                  <li>
                    复选框同样支持 <span className="cursor" />
                  </li>
                </ul>
                <blockquote>保持写作流，不再寻找渲染按钮。</blockquote>
              </MockWindow>
            </div>
          </div>
        </div>
      </section>

      <section className="block" id={SECTIONS.extensions}>
        <div className="wrap">
          <div className="sec-head center reveal">
            <span className="kicker">Markdown，能力扩展</span>
            <h2 className="sec-title">不止 CommonMark。</h2>
            <p className="sec-desc">
              表格、数学公式、图表、脚注和 Front matter，全部原生支持并实时渲染。
            </p>
          </div>
          <div className="grid-3">
            <FeatureCard
              icon={<TableIcon />}
              title="表格"
              description="可以可视化创建，也可以直接使用 Markdown 输入。"
            >
              <div className="mini">
                <div className="tbl">
                  <span className="h">功能</span>
                  <span className="h">免费</span>
                  <span className="h">专业</span>
                  <span>预览</span>
                  <span>✓</span>
                  <span>✓</span>
                  <span>主题</span>
                  <span>✓</span>
                  <span>✓</span>
                </div>
              </div>
            </FeatureCard>
            <FeatureCard
              icon={<MathIcon />}
              delay="d1"
              title="数学公式与 LaTeX"
              description="使用 KaTeX 即时渲染行内和块级数学公式。"
            >
              <div className="mini">
                <div className="katex">
                  e<sup>iπ</sup> + 1 = 0&nbsp;&nbsp;·&nbsp;&nbsp;∫<sub>0</sub>
                  <sup>∞</sup> x² dx
                </div>
              </div>
            </FeatureCard>
            <FeatureCard
              icon={<DiagramIcon />}
              delay="d2"
              title="图表"
              description="通过 Mermaid、Vega 和 Vega-Lite 创建流程图与数据图表。"
            >
              <div className="mini">
                <div className="mermaid-flow">
                  <span className="node">编写</span>
                  <span className="arrow">→</span>
                  <span className="node">渲染</span>
                  <span className="arrow">→</span>
                  <span className="node">发布</span>
                </div>
              </div>
            </FeatureCard>
            <FeatureCard
              icon={<FootnoteIcon />}
              title="脚注"
              description="双向引用脚注，会自动重新编号。"
            >
              <div className="mini">
                起草于 2024 年。<sup style={{ color: 'var(--accent)' }}>[1]</sup>
                <br />
                <span style={{ color: 'var(--muted)' }}>[1]：Inkiva 诞生十周年。</span>
              </div>
            </FeatureCard>
            <FeatureCard
              icon={<CodeIcon />}
              delay="d1"
              title="代码块"
              description="支持数百种语言的语法高亮。"
            >
              <div className="mini">
                <span className="c">{'// fib.js'}</span>
                <br />
                <span style={{ color: 'var(--a1)' }}>const</span> fib = n =&gt;
                <br />
                &nbsp;&nbsp;n &lt; 2 ? n : fib(n-1)+fib(n-2);
              </div>
            </FeatureCard>
            <FeatureCard
              icon={<FrontmatterIcon />}
              delay="d2"
              title="Front matter"
              description="为博客和静态网站提供 YAML、TOML、JSON 元数据。"
            >
              <div className="mini">
                <span style={{ color: 'var(--muted)' }}>---</span>
                <br />
                <span style={{ color: 'var(--accent)' }}>标题</span>: 你好，世界
                <br />
                <span style={{ color: 'var(--accent)' }}>标签</span>: [markdown, notes]
                <br />
                <span style={{ color: 'var(--muted)' }}>---</span>
              </div>
            </FeatureCard>
          </div>
        </div>
      </section>

      <section className="block" id={SECTIONS.themes}>
        <div className="wrap">
          <div className="split rev">
            <div className="split-text">
              <div className="sec-head reveal">
                <span className="kicker">外观</span>
                <h2 className="sec-title">做成你的样子。</h2>
                <p className="sec-desc">
                  Inkiva Light、Inkiva Dark 与 Inkiva Paper
                  三套主外观，围绕安静、清晰的写作体验设计。
                </p>
              </div>
              <div className="feat-list">
                <FeatItem
                  delay="d1"
                  icon={<SunIcon />}
                  title="浅色、深色与纸张"
                  description="可在 Inkiva Light、Inkiva Dark 与 Inkiva Paper 之间切换；浅色和深色也可以跟随系统外观。"
                />
                <FeatItem
                  delay="d2"
                  icon={<CodeIcon />}
                  title="为写作而设计的界面"
                  description="每种外观都让界面保持克制，把注意力留给文档。"
                />
              </div>
            </div>
            <div className="reveal d2">
              <div className="theme-grid">
                {SWATCHES.map((swatch) => (
                  <div className="swatch" key={swatch.name}>
                    <div className="pv" style={{ background: swatch.bg, color: swatch.fg }}>
                      <div className="t" style={{ color: swatch.accent }}>
                        {swatch.name.split(' ')[0]}
                      </div>
                      # Heading
                      <br />
                      **bold** _italic_
                      <br />
                      &gt; quote
                    </div>
                    <div className="meta">
                      <b>{swatch.name}</b>
                      <div className="dots">
                        <i
                          style={{
                            background: swatch.bg,
                            border: swatch.bgBorder ? '1px solid ' + swatch.bgBorder : undefined
                          }}
                        />
                        <i style={{ background: swatch.accent }} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="theme-more reveal d1">
                <span>三套主外观，专为专注写作设计</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap">
          <div className="grid-3 grid-2">
            <FeatureCard
              variant="lg"
              icon={<TargetIcon />}
              title="专注模式与打字机模式"
              description="淡化除当前行之外的内容，并将当前行锁定在中央。为专注写作而设计。"
            >
              <div className="mini mini--lg">
                <span style={{ opacity: 0.3 }}>上方段落逐渐淡出。</span>
                <br />
                <span style={{ color: 'var(--text)' }}>
                  当前行保持清晰并位于中央。
                  <span className="cursor" />
                </span>
                <br />
                <span style={{ opacity: 0.3 }}>下一行等待你的输入。</span>
              </div>
            </FeatureCard>
            <FeatureCard
              variant="lg"
              delay="d1"
              icon={<ExportIcon />}
              title="随处导出"
              description={
                <>
                  将任意文档导出为精致的 <strong>PDF</strong> 或自包含的 <strong>HTML</strong>{' '}
                  文件，并保留你的主题。
                </>
              }
            >
              <div className="platforms platforms--start">
                <div className="plat plat--compact">
                  <b>PDF</b>
                </div>
                <div className="plat plat--compact">
                  <b>HTML</b>
                </div>
                <div className="plat plat--compact">
                  <b>.md</b>
                </div>
              </div>
            </FeatureCard>
          </div>
        </div>
      </section>

      <section className="block" id={SECTIONS.download}>
        <div className="wrap">
          <div className="cta reveal">
            <div className="cta-glow" />
            <span className="kicker kicker--center">免费下载</span>
            <h2>
              两分钟内开始<span className="grad-text">专注写作</span>。
            </h2>
            <p>一次下载，无需账号，无需订阅。在每台桌面设备上自由写作。</p>
            <div className="platforms">
              {DOWNLOAD_TARGETS.map((target) => {
                const Icon = target.id === 'windows-x64' ? WindowsIcon : MacIcon
                return (
                  <a className="plat" key={target.id} href={target.href} {...EXT_LINK}>
                    <Icon />
                    <div>
                      <b>{target.label}</b>
                      <span>{target.detailZh}</span>
                    </div>
                  </a>
                )
              })}
            </div>
            <div className="hero-note hero-note--cta">
              <span>
                需要便携版、历史版本或备用下载？{' '}
                <a href={DOWNLOAD.releases} {...EXT_LINK}>
                  前往 GitHub Releases →
                </a>
              </span>
            </div>
            <div className="hero-note hero-note--cta">
              <span>
                macOS 安装包暂未签名：拖入 /Applications 后请执行{' '}
                <code className="inline">
                  sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app
                </code>
              </span>
            </div>
          </div>
        </div>
      </section>

      <footer className="site-footer">
        <div className="wrap">
          <div className="foot-grid">
            <div className="foot-brand">
              <Brand />
              <p>Inkiva · 墨映是一款平静、开源的所见即所得 Markdown 编辑器。写一次，看见意义。</p>
            </div>
            <div className="foot-col">
              <h5>产品</h5>
              <a href={hash(SECTIONS.preview)}>实时预览</a>
              <a href={hash(SECTIONS.themes)}>外观</a>
              <a href={hash(SECTIONS.extensions)}>Markdown 支持</a>
              <a href={hash(SECTIONS.download)}>下载</a>
            </div>
            <div className="foot-col">
              <h5>资源</h5>
              <Link href="/docs/">文档</Link>
              <a href={DOWNLOAD.releases} {...EXT_LINK}>
                发布版本
              </a>
              <a href={DOWNLOAD.contributing} {...EXT_LINK}>
                参与贡献
              </a>
              <a href={DOWNLOAD.issues} {...EXT_LINK}>
                问题反馈
              </a>
            </div>
            <div className="foot-col">
              <h5>社区</h5>
              <a href={DOWNLOAD.repo} {...EXT_LINK}>
                GitHub
              </a>
            </div>
          </div>
          <div className="foot-bot">
            <span>© 2017–2026 Inkiva · 以 GPL-3.0 许可证发布</span>
            <div className="foot-social">
              <a className="icon-btn" href={DOWNLOAD.repo} {...EXT_LINK} aria-label="GitHub">
                <GitHubIcon />
              </a>
            </div>
          </div>
        </div>
      </footer>
      <PageEffects />
    </>
  )
}
