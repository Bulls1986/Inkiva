# 偏好设置

在应用的 **Preferences（偏好设置）** 窗口中配置一般行为、编辑器、Markdown、外观、拼写和图片选项；窗口顶部支持实时中英文关键词搜索与一键清空。部分高级设置保存在用户数据目录中的 `preferences.json`；升级后如果界面表现与默认值不同，应先检查自己的配置。

## 常用项目

- **General**：自动保存、自动保存延迟、外部变更自动热重载（`autoReloadOnExternalChange: true`，与自动保存解耦）、默认以只读方式打开文件（`openFilesReadOnlyByDefault: false`，新建未命名草稿保持可编辑）、打开文件与文件夹的方式（含 `sidebarOpenMode`、`externalOpenMode`、`newTabPosition` 标签打开策略；`treeShowHiddenFiles` 文件树隐藏项开关与 `searchIncludeHidden` 搜索隐藏项相互独立，且 `.git/` 与 `node_modules/` 硬忽略）、**Privacy & Security（隐私与安全）**分区的**阻止加载远端 http(s) 图片**（`blockRemoteImages: false`，离线零外联隐私模式：拦截远端图片外联请求并显示轻量占位符，本地图片不受影响，详见[图片插入与恢复](./images.md)）、**渐进式功能发现与新手指引**分区的**启用情境微提示**开关（单会话最多 2 条、间隔 `>= 3` 分钟）与**重置所有新手指引**按钮，以及 Windows/macOS `inkiva` CLI PATH 一键安装/卸载入口。
- **Editor**：字体、字号、行高、阅读宽度、文末过滚（`editorBottomOverscroll: true`，开启 `100vh` / 关闭 `64px`）、正文实时标题编号（`editorAutoNumberingHeadings: false`，为 `H2–H6` 实时编号并跳过 `H1`，不改写 `.md` 源码），以及新装默认开启字数统计排除 Frontmatter（`wordCountExcludeFrontmatter: true`）。
- **Markdown**：格式化、新装默认启用脚注（`footnote: true`）、全局自定义 KaTeX Macros（`katexMacros`）与代码块空行策略等渲染选项。
- **Theme / Appearance**：Inkiva Light、Dark、Paper、跟随系统外观，以及通过应用数据目录独立片段文件管理的自定义 CSS 片段开关与安全 Typora `.css` 主题导入（经 `mt::css-snippets::*` IPC 同步，不写入 `preferences.json`）。
- **Spelling**：多语言并行拼写检查（`spellcheckerLanguages`）与下划线显示。
- **Image**：图片复制/引用方式、相对资源目录、粘贴图片命名预设/模板与可选改名弹窗、独立图片图注渲染（`showImageCaption` / `fallbackImageCaptionToAlt`），以及 PicGo 上传。

## 配置文件

用户数据目录见[应用数据位置](./application-data-directory.md)。不要直接复制过时版本的 `preferences.json` 覆盖新版本配置。具体字段名、数据类型和默认值以当前版本的 [英文完整偏好设置表](https://www.inkiva.net/docs/preferences/) 和 `packages/desktop/src/main/preferences/schema.json` 为准。

![外观设置中的三种主题预览](../assets/inkiva-settings-theme.png)
