# Git 友好的仓库 Markdown 写作

在 Git 仓库中维护 `CLAUDE.md`、`AGENTS.md`、`README.md` 或 `specs/*.md` 并与 AI 编程助手协作时，所见即所得编辑器若随意重排空白符或改写语法，会导致 PR Diff 充满无关噪音。Inkiva 直接原地读写标准 CommonMark 与 GitHub Flavored Markdown 文件，不强制导入私有 Vault 或数据库，也不在仓库目录内写入任何 `.inkiva` 元数据污染。

## 仓库协作的核心设计

- **无私有数据库锁定**：使用 **File → Open Folder** 直接打开仓库目录；本地历史快照统一存放在[应用数据目录](./application-data-directory.md)中，保持仓库 `git status` 干净。
- **源码模式零误改**：切入 **View → Source Code Mode** 后未做修改直接切回，不会触发误标脏或无故 AST 重序列化。
- **围栏与 Frontmatter 保真**：保留波浪号（`~~~`）与反引号（```` ``` ````）代码块围栏，正确识别 YAML Frontmatter 与相邻 Setext `---` 边界，新装默认关闭 `trimUnnecessaryCodeBlockEmptyLines`。
- **按需显示点文件**：可通过侧栏隐藏文件开关（`treeShowHiddenFiles`）查看 `.claude/`、`.github/` 等点目录，同时 `.git/` 与 `node_modules/` 始终硬忽略。

## 5 类已知 AST 规范化边界

Inkiva 追求 Git 友好的 Markdown 保真，并如实列出首次保存时的序列化边界。通过可视化 AST 编辑并首次保存时，以下 5 类格式可能按规范化规则输出：

1. **表格列对齐空格**：表格单元格内手工对齐的多余空格可能被规范化。
2. **连续空行**：代码块与 HTML 块之外超过两行的连续空行会收拢为标准段落间距。
3. **引用式链接定义**：引用式链接定义的间距与块位置会按标准 AST 输出。
4. **有序列表分隔符间距**：有序列表项不一致的分隔符空格会按顺序规范化。
5. **硬换行标记**：行尾两空格与反斜杠硬换行会按统一块格式输出。

若某些文件依赖上述 5 类特定手工排版，可随时切换至 **View → Source Code Mode** 直接精确修改原文。

## 相关文档

- [基础操作](./basics.md)
- [编辑详解](./editing.md)
- [常见问题](./faq.md)
- [Typora、MarkText 与 Inkiva 对比](/zh-CN/compare/typora/) 与 [Inkiva vs MarkText 对比](/zh-CN/compare/marktext/)
