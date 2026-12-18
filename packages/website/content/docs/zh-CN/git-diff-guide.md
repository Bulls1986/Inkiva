# Git 友好的仓库 Markdown 写作

在 Git 仓库中维护 `CLAUDE.md`、`AGENTS.md`、`README.md` 或 `specs/*.md` 并与 AI 编程助手协作时，所见即所得编辑器若随意重排空白符或改写语法，会导致 PR Diff 充满无关噪音。Inkiva 直接原地读写标准 CommonMark 与 GitHub Flavored Markdown 文件，不强制导入私有 Vault 或数据库，也不在仓库目录内写入任何 `.inkiva` 元数据污染。

## 仓库协作的核心设计

- **无私有数据库锁定**：使用 **File → Open Folder** 直接打开仓库目录；本地历史快照统一存放在[应用数据目录](./application-data-directory.md)中，保持仓库 `git status` 干净。
- **源码模式零误改**：切入 **View → Source Code Mode** 后未做修改直接切回，不会触发误标脏或无故 AST 重序列化。
- **围栏与 Frontmatter 保真**：保留波浪号（`~~~`）与反引号（```` ``` ````）代码块围栏，正确识别 YAML Frontmatter 与相邻 Setext `---` 边界，新装默认关闭 `trimUnnecessaryCodeBlockEmptyLines`。
- **按需显示点文件**：可通过侧栏隐藏文件开关（`treeShowHiddenFiles`）查看 `.claude/`、`.github/` 等点目录，同时 `.git/` 与 `node_modules/` 始终硬忽略。

## 5 类已知 AST 规范化边界

Inkiva 追求 Git 友好的 Markdown 保真，并如实列出首次保存时的序列化边界。对外部手工排版的 `.md` 文件进行编辑并通过可视化 AST 首次保存时，以下 5 类块级格式可能按规范化规则输出：

1. **列表嵌套缩进与标记后空格**：列表嵌套缩进宽度与列表标记后的空格会按标准 AST 规则输出。
2. **ATX 标题井号空格与闭合 `#`**：ATX 标题井号后的空格会规范化，并去除可选的闭合 `#`（同时保留 ATX 与 Setext 标题类型本身）。
3. **引用块 `>` 前缀空格**：引用块 `>` 前缀的空格会统一规范化。
4. **GFM 表格列对齐与空格填充**：表格单元格内的对齐分隔符与多余空格填充会规范化为标准列宽。
5. **块与块之间的空行数量**：块级元素之间的空行数量会收拢为标准间距。

未触碰的行内语法（如引用式链接、`*` 与 `_` 强调符等）在首次保存时保持原样，仅在主动编辑或切换格式时按标准写法输出。若某些文件依赖上述 5 类特定手工排版，可随时切换至 **View → Source Code Mode** 直接精确修改原文。

## 相关文档

- [基础操作](./basics.md)
- [编辑详解](./editing.md)
- [常见问题](./faq.md)
## 内联变更审阅与只读 Git 视图（`view.inline-review`）

Inkiva 在不引入复杂完整 Git 客户端的前提下，提供只读 Git 感知与零污染行内审阅：

- **命令面板入口**：运行 `view.inline-review`（**打开/关闭内联变更审阅条**，无默认全局快捷键）切换审阅条。
- **只读 Git Gutter 与对比**：在编辑器边栏查看增/改/删行标记，执行 **vs HEAD** 或 **Compare with File** 对比（`BL-060`、`BL-067`）。
- **旁挂式 Track Changes 与三路合并（`storageMode: "sidecar"`）**：作者归属、审阅批注与三路合并状态全部旁挂存储，绝不污染 `.md` 原文（`BL-062`、`BL-082`–`084`）。
- **AI 规则漂移守卫与 SHA-256 审阅签收包**：校验 `AGENTS.md`、`CLAUDE.md` 与 `.cursor/rules` 的漂移情况（`BL-114`），并可导出带 SHA-256 摘要的审阅签收包（`BL-115`）。

- [Typora、MarkText 与 Inkiva 对比](/zh-CN/compare/typora/) 与 [Inkiva vs MarkText 对比](/zh-CN/compare/marktext/)
