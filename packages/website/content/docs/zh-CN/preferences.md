# 偏好设置

在应用的 **Preferences（偏好设置）** 窗口中配置一般行为、编辑器、Markdown、外观、拼写和图片选项；窗口顶部支持实时中英文关键词搜索与一键清空。部分高级设置保存在用户数据目录中的 `preferences.json`；升级后如果界面表现与默认值不同，应先检查自己的配置。

## 常用项目

- **General**：自动保存、自动保存延迟、外部变更自动热重载（`autoReloadOnExternalChange: true`，与自动保存解耦）、默认以只读方式打开文件（`openFilesReadOnlyByDefault: false`，新建未命名草稿保持可编辑）、打开文件与文件夹的方式（含 `sidebarOpenMode`、`externalOpenMode`、`newTabPosition` 标签打开策略；`treeShowHiddenFiles` 文件树隐藏项开关与 `searchIncludeHidden` 搜索隐藏项相互独立，且 `.git/` 与 `node_modules/` 硬忽略）、**Privacy & Security（隐私与安全）**分区的**阻止加载远端 http(s) 图片**（`blockRemoteImages: false`，离线零外联隐私模式：拦截远端图片外联请求并显示轻量占位符，本地图片不受影响，详见[图片插入与恢复](./images.md)）、**渐进式功能发现与新手指引**分区的**启用情境微提示**开关（单会话最多 2 条、间隔 `>= 3` 分钟）与**重置所有新手指引**按钮，以及 Windows/macOS `inkiva` CLI PATH 一键安装/卸载入口。
- **Editor**：字体、字号、行高、阅读宽度、制表符宽度（`tabSize`，**仅源码模式生效**）、文末过滚（`editorBottomOverscroll: true`，开启 `100vh` / 关闭 `64px`）、正文实时标题编号（`editorAutoNumberingHeadings: false`，为 `H2–H6` 实时编号并跳过 `H1`，不改写 `.md` 源码），以及新装默认开启字数统计排除 Frontmatter（`wordCountExcludeFrontmatter: true`）。
- **Markdown**：仅双波浪号删除线（`strictDoubleTildeStrikethrough`）、全局自定义 KaTeX Macros（`katexMacros`）与 PlantUML 服务地址（`plantumlServer`）。标准 GFM 脚注与安全白名单行内 HTML 已由 Inkivaya 内核原生支持，图表由 Mermaid 三主题自适应接管。
- **Theme / Appearance**：Inkiva Light、Dark、Paper、跟随系统外观，以及通过应用数据目录独立片段文件管理的自定义 CSS 片段开关与安全 Typora `.css` 主题导入（经 `mt::css-snippets::*` IPC 同步，不写入 `preferences.json`）。
- **Spelling**：多语言并行拼写检查（`spellcheckerLanguages`）与下划线显示。
- **Image**：图片复制/引用方式、相对资源目录、粘贴图片命名预设/模板与可选改名弹窗、独立图片图注渲染（`showImageCaption` / `fallbackImageCaptionToAlt`），以及 PicGo 上传。

## 配置文件

用户数据目录见[应用数据位置](./application-data-directory.md)。不要直接复制过时版本的 `preferences.json` 覆盖新版本配置。具体字段名、数据类型和默认值以当前版本的 [英文完整偏好设置表](https://www.inkiva.net/docs/preferences/) 和 `packages/desktop/src/main/preferences/schema.json` 为准。

![外观设置中的三种主题预览](../assets/inkiva-settings-theme.png)

## v0.14.0 & v0.15.0 新增偏好、插件与 `.inkivarc.json` 项目规则

- **离线隐私与图片压缩**：`blockRemoteImages`（默认 `false`，`BL-057` 远端图片拦截）；`imageWebpCompressionEnabled`（默认 `false`）、`imageWebpCompressionQuality`（`82`）、`imageWebpCompressionMaxWidth`（`1920`）。
- **可选插件（全部默认关闭）**：
  - `languagetoolPluginEnabled`（`false`，`BL-066` PR `#428`）：可选本机/外部 LanguageTool `/v2/check` 语法与文风检查（`languagetoolEndpoint` 默认 `http://127.0.0.1:8081/v2/check`，`languagetoolLanguage` 默认 `auto`）。
  - `codeRunPluginEnabled`（`false`，`BL-072`/`118`）：可选可执行代码块与 `http` 活请求块（需显式点击运行，超时 `15s` / 输出上限 `64 KB`）。
  - `bibtexPluginEnabled`（`false`，`BL-063`）、`styleLinterPluginEnabled`（`false`，`BL-076`）、`blogPublishPluginEnabled`（`false`，`BL-081` 仅推送草稿）。
- **项目规则与本地钩子（`BL-130`、`BL-131`）**：在工作区根目录放置 `.inkivarc.json`（上限 `256 KB`）可配置项目术语表、额外脱敏规则与 `Token-Diet`；本地自动化钩子需按目录信任且每次执行弹窗确认（禁用 `shell: true`），只读或加密文档下禁用。

完整偏好键表见[英文偏好设置文档](https://www.inkiva.net/docs/preferences/)。

## v0.17.0 新增偏好（全部可选）

- **General（常规）**：
  - `hotExitEnabled`（Boolean，默认 `false`）：开启 Hot Exit 热退出（`BL-134`），退出时将未保存草稿与未落盘修改保留在内部恢复存储中且不弹出保存提示。为防止明文落盘，未保存的加密文档在退出时仍会弹出保存确认。
  - `hotExitScratchDirectory`（String，默认 `""`）：可选草稿目录；开启 `hotExitEnabled` 后，退出时将未命名草稿另存为该目录下的 Markdown 文件。
- **Editor（编辑器）**：
  - `autoReplaceEnabled`（Boolean，默认 `false`）：开启输入态智能符号自动替换（`BL-137`），代码块、公式、Frontmatter 与 URL 内自动跳过，按一次撤销即可还原。
  - `autoReplaceEnabledPresets`（Array，默认 `["dash", "arrow", "notEqual", "ellipsis", "smartQuotes"]`）：启用的内置智能替换预设。
  - `customAutoReplaceRules`（Array，默认 `[]`）：自定义空格触发替换规则（字段：`id`、`trigger`、`replacement`、可选 `enabled`）。
- **Markdown**：
  - `strictDoubleTildeStrikethrough`（Boolean，默认 `false`）：开启后仅将双波浪号 `~~...~~` 渲染为删除线，单波浪号 `~...~` 保持纯文本（`BL-139`）。

### 历史兼容保留键（已从设置页 UI 隐藏）

为确保旧版 `preferences.json` 零报错平滑兼容，以下 11 个键继续保留在 `schema.json` 与 `preference.json` 中，但自 `v0.17.0` 起不再于设置页展示：`superSubScript`、`footnote`、`isHtmlEnabled`、`isGitlabCompatibilityEnabled`、`preferLooseListItem`、`bulletListMarker`、`orderListDelimiter`、`listIndentation`、`frontmatterType`、`trimUnnecessaryCodeBlockEmptyLines`、`sequenceTheme`。
