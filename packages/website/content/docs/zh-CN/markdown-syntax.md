# Markdown 语法速查

Inkiva 支持 CommonMark 和 GitHub Flavored Markdown（GFM），文档始终保存为普通 Markdown。

## 标题与强调

`#` 到 `######` 分别表示一至六级标题；`**加粗**`、`*斜体*`、`~~删除线~~` 表示文字强调。

若希望严格要求双波浪号 `~~...~~` 才渲染为删除线并将单波浪号 `~...~` 保持为纯文本（编辑与导出一致），可在 **Preferences → Markdown** 中开启 `strictDoubleTildeStrikethrough`（默认 `false`，`BL-139`）。另可选开启输入态智能符号替换（`autoReplaceEnabled`，`BL-137`）：内置预设与自定义规则均需按**空格**触发且仅限**所见即所得（WYSIWYG）模式**。

~~~markdown
# 文档标题
## 小节
**加粗**、*斜体*、~~删除线~~
~~~

## 列表、任务与引用

无序列表使用 `-`，有序列表使用 `1.`，任务列表使用 `- [ ]` 和 `- [x]`，引用使用 `>`。

~~~markdown
- 一个条目
- [x] 已完成
> 引用内容
> [!NOTE]
> 标准提示块，也可使用 `> [!TIP]+` 或 `> [!WARNING]-` 创建可折叠 Callout。
~~~

- **GitHub Alerts 与可折叠 Callouts**：支持 `NOTE`、`TIP`、`IMPORTANT`、`WARNING`、`CAUTION` 五种标准提示块（不区分大小写解析、写回规范大写），可通过 `/note`–`/caution` 或 **Paragraph → Alert / Callout** 插入；附加 `+`/`-` 后缀的可折叠 Callout 在 HTML 导出为原生 `<details>`，在 PDF/打印导出自动展开。
- **YAML Frontmatter 与脚注**：闭合有效的 YAML Frontmatter 支持纯视图单行折叠（不改动源文本），新装默认不计入字数统计；新装默认开启脚注（`footnote: true`），支持统一预览卡（**Go to & Edit →**）、`↩︎` 返回链接及命令面板手动按出现顺序重排纯数字脚注（保留命名脚注）。

## 标准链接和图片

~~~markdown
[项目计划](./plan.md)
[同一文档的标题](#标题与强调)
![示意图](./assets/diagram.png)
~~~

相对链接按所在 Markdown 文件的位置解析；其路径不依赖 Inkiva 的专有工作区格式。

## 表格、代码与数学

GFM 表格使用 `|` 与分隔行；代码块使用三个反引号包围，可声明语言进行语法高亮。行内数学及独立数学块可通过编辑器相应命令录入，由 KaTeX 渲染。

单元格内的 **Shift+Enter** 硬换行可以保存为 HTML `<br>`。Inkiva 也支持原生 `<details>/<summary>` 交互折叠块、YAML Frontmatter 属性栏、`---` 幻灯片分页符、全局自定义 KaTeX Macros 以及 Mermaid/PlantUML 等图表。

## 活链接协议与块级扩展（v0.15.0）

可通过命令面板入口 `view.prompt-runner`（无默认全局快捷键）或以下标准与扩展语法使用：

- **定义列表（`BL-096`）**：支持标准 `术语` / `: 定义` 语法。
- **D2 / PlantUML / Typst（`BL-036`、`BL-073`）**：通过本机 CLI（`INKIVA_D2`、`INKIVA_PLANTUML`、`INKIVA_TYPST`）渲染图表，缺失对应 CLI 时展示降级提示。
- **代码块元数据（`BL-089`）与可选可执行/`http` 块（`BL-072`、`BL-118`）**：支持行高亮、Diff 与 `title="..."` 元数据；可执行块（`INKIVA_PYTHON`、`INKIVA_BASH`、`INKIVA_SH`、`INKIVA_NODE`）与 `http` 活请求块默认关闭（`codeRunPluginEnabled: false`），需显式点击运行，`http` 请求受 `BL-057` 离线模式拦截。普通代码围栏与普通表格刻意不挂载悬浮触发器。
- **跨文件嵌入与源码行段/指标活绑定（`BL-074`、`BL-087`、`BL-104`）**：强制校验安全相对路径（`isSafeRelativePath`）。
- **表格轻量公式（`BL-116`）、`.svg` 矢量白板（`BL-117`）与 BibTeX 引用（`BL-063`）**：支持表格轻量计算、`.svg` 白板绘制以及 `[@key]` BibTeX/CSL-JSON 引用（配合 Pandoc `--citeproc` 导出）。
- **标准注释约定（`BL-103`、`BL-108`）**：支持 `<!-- inkiva:lock -->` 段落锁与 `<!-- audience: ... -->` 条件交付过滤。

完整语法示例和不常用扩展请查阅[英文 Markdown 语法参考](https://www.inkiva.net/docs/markdown-syntax/)。
