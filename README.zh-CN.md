<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="docs/assets/inkiva-logo.svg" alt="Inkiva" width="120" height="120">
</p>

<h1 align="center">Inkiva · 墨映</h1>

<p align="center">
  <strong>Inkiva（墨映）—— 一款免费开源、支持 Windows 和 macOS 的所见即所得 Markdown 编辑器。</strong><br>
  文档始终可见，写作无需离开当前页面。
</p>

<p align="center">
  <sub>支持 Windows x64、macOS Intel 和 macOS Apple Silicon。</sub>
</p>

<p align="center">
  <a href="https://www.inkiva.net">官方网站</a> · <a href="https://github.com/Bulls1986/Inkiva/releases"><img src="https://img.shields.io/github/downloads/Bulls1986/Inkiva/total?label=downloads" alt="下载量"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" alt="GPL-3.0 许可证"></a>
  <a href="https://github.com/Bulls1986/Inkiva"><img src="https://img.shields.io/badge/source-GitHub-181717.svg" alt="GitHub 仓库"></a>
</p>

## Inkivaya 自研引擎核心性能

以下为 macOS Apple M5 Pro（`Electron 45.6.1`，500K / 1M 富中文固定夹具，`pr559-verify/run1` & `run2`：**21/21 PASS**）相对 Inkiva 旧核 Muya（`2026-12-20` 同口径基线）的实测对比（不混入未实测的外部竞品跑分）：

| 实测指标 | Inkivaya（`v0.16.0`） | 旧核 Muya | 提升幅度 |
| :--- | ---: | ---: | :--- |
| 8-Tab 冷切（`500K/1M p95`） | **6.9 ms** | 255.8 ms | **37.07×** |
| 冷开至可编辑（`500K/1M p95`） | **16.1 ms**（R2：15.1 ms） | 261.1 ms | **16.22×–17.29×** |
| 富中文打字延迟（`p95 / p99`） | **0.2 ms / 0.9 ms** | 0.8 ms / 2.3 ms | **p95 4×** |
| 保存主线程耗时（`p95`） | **0.1 ms** | 1.5 ms | **15×** |
| 未编辑段落字节漂移 | **0 处** | 1,740 处 | **零漂移** |
| 冷 Tab 驻留内存 | **0.511 MB** | 3.541 MB | **省 6.93×** |

补充 M4 历史记录与更新：CommonMark 0.31.2 **99.23%**、GFM 0.29 **96.43%**、5.24 MB 超大文档 E2E 提速 **1.72×**、30 分钟长稳 **0 崩溃**，以及自 `v0.16.0` 起 macOS 增量更新 v2 省流 **~92%**。

**`v0.16.1`「无感之快」核心实测**（与体系 A 本机 M5 Pro A/B 基线 `2b54f8ef` 严格分口径展示）：
- **热点算法降阶（`#566`，内核微基准中位数）**：50k 视口高亮裁剪单/双段 **146× / 223×**，10k GFM 强调解析 **283×**，50k 优先段排序 **7.4×**。
- **首屏瘦身与延迟 IPC（`#567`，构建产物）**：入口 CSS raw `236.12 → 91.68 KB`（**-61.2%**）、gzip `32.65 → 14.42 KB`（**-55.8%**），并落地 42/43 主进程延迟 IPC 懒代理。
- **B-Tree 块索引与冷 Tab 内存（`#569`，微基准与快照）**：20k 块头部增删提速 **62×–109×**；1M 字符（15,374 块）冷 Tab 驻留 **`1.0886 MB < 1.2 MB`**。
- **图文与图表零跳动占位（`#568`，CI L1 Run `50824065422`）**：本地 5 格式头预读、网络图 `Range <= 32KB` + `remoteImageGuard`、图表高度 LRU 与 `120ms` 滚停防抖锚定（离屏图片请求/解码 = `0`，图表首屏同步渲染 = `0`）。
- **全品类插件默认 0 加载（`#570`，源码字节与单测）**：`@inkiva/kernel` `LazyPluginRegistry`（冷启 `active = 0`，按需唤醒、闲置释放）；内核源码 **`15,849 B < 16,384 B`**。
- **自动化门禁（`63ab707f`）**：L0 无头内核门禁 **13/13 PASS**（`490.6 ms`：`G1 typing p95 = 0.0468 ms`、`G3 save-main p95 = 0.0011 ms / byteDrift = 0`、`L0-incremental-full-dom-rebuild = 0`）；远端 Linux SwiftShader CI L1 硬门禁 **27/27 PASS**（Run `50824065422`；注 `fast-save-50k-p95 = 98.81 ms` 受共享 CI 盘 2 次 `fsync` 尖刺影响，中位数 `p50` 为 `14.45 ms`）。

完整双体系全表与口径见 [inkiva.net/zh-CN/benchmarks/](https://www.inkiva.net/zh-CN/benchmarks/)。

## Inkiva（墨映）是什么？

Inkiva（墨映）是一款桌面 Markdown 编辑器，专注于平静、流畅、以文档为中心的写作体验。你可以在编写文档的同时直接看到渲染结果；需要比较时，可以打开第二个文档窗格，而不会改变文件本身。

Inkiva 适合希望兼具 Markdown 可移植性与可视化编辑即时性的用户：

- 实时所见即所得 Markdown 编辑，支持标题持久化折叠、正文与大纲折叠统一同步、`Alt/Option+Up/Down` 行块移动、大纲同级拖拽与键盘重排章节、画布边缘拖拽调宽、正文实时标题编号（`H2–H6` 不污染源码）、可配文末过滚与 Git 友好保真读写。
- 支持 CommonMark、GitHub Flavored Markdown、5 类标准 GitHub Alerts、可折叠 Callouts、定义列表、YAML Frontmatter 折叠、独立图片图注（`<figure>/<figcaption>`）与脚注。
- 支持最近文档、Quick Open、跨目录极速切换（`Command/Ctrl+Shift+O`）、极简欢迎页、全汉化精简命令面板（`全部` / `最近使用` 筛选）、`Cmd/Ctrl+?` 直达 **偏好设置 → 快捷键**、零 Vault 多态工作区（文件树/表格/看板/时间线甘特/`.canvas` 二维画布）、收藏置顶、侧栏隐藏文件开关、三栏侧边栏（**文件** / **搜索** / **大纲**）、多标签页（恢复误关标签、打开策略与拖拽分屏）、宽屏右侧固定大纲、页内查找替换、目录级批量替换与链接自动修复、设置与快捷键实时搜索、CLI `file.md:line[:col]` 直达跳转及 Windows/macOS 一键安装 `inkiva` PATH 入口。
- 支持标准相对 Markdown 链接、反向链接、显式重命名/移动修复选择、`.assets` 目录改名与 PDF/媒体统一归档保护，以及安全相对路径跨文件嵌入与源码行段/指标活绑定。
- 支持外部变更 SHA-256 热重载、系统只读提示与保存失败另存为恢复、单标签只读锁、脏页三动作冲突/外删保稿、单篇 AES-256-GCM + Scrypt 本地加密锁、本地历史命名检查点与外部变更 Diff 审阅、旁挂式行内 Track Changes / 三路合并 / 只读 Git Gutter（`view.inline-review`）、自动保存、崩溃恢复保护及应用内更新（macOS 增量更新 v2 纳入 `app.asar.unpacked`；`v0.15.1` 升级至下一版仍走最后一次全量包，之后同 Electron 底座更新稳定走增量包）。
- 支持真双栏可编辑分屏（**所见+源码**双向同步与**双文档**并行）、CodeMirror 6 源码模式多光标/智能缩进、`.json`/`.yaml`/`.toml`/`.txt` 纯文本直通快开、`---` 幻灯片演示模式以及多章连读与大纲卡片工作台。
- 本地优先的 AI 与工程工作流助手（零内置聊天框膨胀）：支持 AI 粘贴无损清洗、CLI `--wait` / `stdin` / `--from-clipboard`、独立 `@inkiva/cli` 与 `stdio` `@inkiva/mcp`（`.inkivaignore`、`--allow`/`--deny`、`mcp scope-check`、`inkiva-cli mcp install`）、`AGENTS.md`/`CLAUDE.md`/`.cursor/rules` 规范漂移守卫、旁挂审阅签收包、`Token-Diet` 与状态栏离线 Token 估算、`llms.txt` 生成、`.inkivarc.json` 项目规则以及按目录显式信任的本地自动化钩子。
- 支持零 Vault 标准相对 Markdown 链接自动补全、无损 YAML Frontmatter 属性栏与本地模板、`<details>/<summary>` 交互折叠、宽表滚动提示/列排序与轻量公式、代码块行高亮/复制/折叠与可选可执行/HTTP 活块、图片与图表灯箱缩放及马赛克/红框脱敏、`.svg` 矢量白板、CSS 片段与 Typora `.css` 主题导入、自定义片段/选区文本变换，以及文档视图状态前进/后退导航。
- 支持 Windows 离线多语种并行拼写检查、macOS 原生系统拼写检查、可选本机/外部 LanguageTool 语法检查插件（默认关闭）、KaTeX 数学公式（含关键词补全、全局自定义 Macros 与 LRU 缓存）、BibTeX / CSL-JSON 引用（`[@key]`），以及离屏懒渲染的 Mermaid/PlantUML/D2/Typst 图表。
- 支持专注模式、打字机模式和带语法高亮的源码模式。
- 提供 Light / Dark / Paper 三主题（统一设计 Token 与 CodeMirror 6 深色主题）、语法高亮和可配置快捷键。
- 支持图片粘贴命名模板与可选 WebP 压缩、EXIF/GPS 自动剥离、系统原生离线 OCR 提字胶囊（macOS Vision / Windows WinRT）、PicList 与自定义 CLI 图床、Excel/CSV/HTML 表格粘贴，以及安全移入回收站的孤儿图片清理。
- 支持自包含单文件 HTML 导出、无主题干净富文本复制、带实时自动预览的分页 PDF（A4/Letter/A5 及 `更多…` A3/A6/B5/Legal/Tabloid/自定义）与 Print Tweaker、本机 Typst PDF、Pandoc DOCX/ODT/EPUB 3/PPTX、Portable ZIP、TextBundle v2 / TextPack、多文档并书导出、同目录批量导出、发布前体检与脱敏（`file.preflight-check`），以及可选博客草稿插件。
- 提供 Windows x64、macOS Intel 和 macOS Apple Silicon 原生桌面安装包。

[阅读 Inkiva 简体中文使用手册](https://www.inkiva.net/docs/zh-CN/introduction/)（安装、编辑、链接、图片、恢复、设置等）

## 下载

从 [GitHub Releases](https://github.com/Bulls1986/Inkiva/releases) 下载最新版本。

| 平台                | 安装包                               |
| ------------------- | ------------------------------------ |
| Windows x64         | `inkiva-win-x64-<version>-setup.exe` |
| macOS Intel         | `inkiva-mac-x64-<version>.dmg`       |
| macOS Apple Silicon | `inkiva-mac-arm64-<version>.dmg`     |

> **macOS 提示：** 当前 macOS 安装包尚未签名与公证。首次全新安装将 `Inkiva.app` 拖入 `/Applications` 后，请在终端执行一次 `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` 放行；安装到位后，后续版本支持应用内 SHA-256 校验覆盖更新。完整说明见[中文安装说明](https://www.inkiva.net/docs/zh-CN/installation/)。

Inkiva 目前仍在积极开发中；当前正式发布目标明确为 Windows x64、macOS Intel 和 macOS Apple Silicon。

## 从源码构建

环境要求：

- Node.js `>=22.22.2`
- pnpm `>=10`

```bash
git clone https://github.com/Bulls1986/Inkiva.git
cd Inkiva
pnpm install
pnpm run dev
```

常用命令：

```bash
pnpm run build:unpack
pnpm run build:win:x64
pnpm run build:mac:x64
pnpm run build:mac:arm64
pnpm run lint
pnpm run typecheck
pnpm run test:unit
```

## 项目状态

Inkiva 是一个重新品牌化并持续开发中的衍生项目。产品品牌、打包方式、编辑器行为和文档仍可能继续演进，同时会优先保持兼容性和 Markdown 可移植性。

## 致谢

Inkiva 基于并致谢 [MarkText](https://github.com/marktext/marktext)。MarkText 是本项目代码、架构和贡献者工作的上游基础，Inkiva 对原项目及其贡献者表示感谢。

原 MarkText 的版权声明、来源信息以及必要的许可证通知保留在 [NOTICE.md](NOTICE.md) 中，用于保留上游来源并满足通知要求；这不改变 Inkiva 项目整体采用 GPL-3.0 的许可证定位，也不表示 Inkiva 项目延续 MIT 许可证。第三方依赖的许可证信息见 [packages/desktop/build/THIRD-PARTY-LICENSES.txt](packages/desktop/build/THIRD-PARTY-LICENSES.txt)。

Windows 发行版免费代码签名由 [SignPath.io](https://signpath.io) 提供，证书由 SignPath Foundation 签发（Free code signing provided by SignPath.io, certificate by SignPath Foundation）。

## 许可证

Inkiva 项目采用 [GNU General Public License v3.0](LICENSE) 发布。NOTICE.md 中保留的 MarkText 原始许可证通知仅用于上游来源和许可证通知合规，不改变 Inkiva 项目采用 GPL-3.0，也不表示 Inkiva 项目整体采用或延续 MIT 许可证。第三方组件的许可证信息见 [packages/desktop/build/THIRD-PARTY-LICENSES.txt](packages/desktop/build/THIRD-PARTY-LICENSES.txt)。
