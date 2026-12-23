# 基础操作

## 打开文件和文件夹

首次启动时可使用极简欢迎页中的 **Recent Documents（最近文档）**、**New File（新建文件）**、**Open File（打开文件）** 与 **Open Folder（打开文件夹）**。通过文件菜单打开本地 `.md` / `.markdown` 文件，或者打开一个包含多个 Markdown 文件的文件夹。

打开文件夹后，侧边栏精简为 3 个核心面板：**Files（文件）** 显示目录树，可通过侧栏顶部隐藏文件开关（`treeShowHiddenFiles`，默认关闭且独立于 `searchIncludeHidden`）显示或隐藏点文件与点目录，`.git/` 与 `node_modules/` 始终硬忽略；**Search（搜索）** 用来查找文件夹内容并可展开跨文件批量替换；**Outline（大纲）** 显示当前文档的标题（窗口宽度 `>=1200px` 时可通过 **View → Pin Outline Right** 固定到右侧形成双侧栏，低于 `1200px` 自动收起并保留偏好，并与正文标题折叠状态统一同步）。需要查看版本历史或命名检查点时，可通过命令面板 `file.local-history` 打开 **Local History**。

标签页支持拖拽排序、拖拽至编辑区边缘分屏、通过 `Ctrl/Cmd+Shift+T` / 标签右键 / 文件菜单恢复最近关闭的标签页，并在[偏好设置](./preferences.md)中配置 `sidebarOpenMode`、`externalOpenMode` 与 `newTabPosition`。

![Inkiva v0.16.0（Inkivaya 内核）实机截图：展示文件树、固定大纲、任务列表、表格、语法高亮代码块与 Mermaid 流程图](../assets/inkiva-interface.png)

命令搜索请使用 **View → Command Palette**；不要寻找旧版顶部搜索框。

![Windows v0.8.0 命令面板实机截图](../assets/inkiva-command-palette.png)

## 编辑与保存

所见即所得编辑区直接接受文字输入。按 `/` 可在空段落中打开快速插入菜单；**View → Source Code Mode** 用来查看或修改 Markdown 原始文本。普通点击 Markdown 链接只定位光标，不会直接跳转。

Inkiva 提供自动保存和恢复保护，但退出应用、恢复旧版本或将文件移动到其他设备前，仍建议确认保存状态并保留独立备份。

## 标题导航和文档信息

**Outline** 的键盘焦点属于大纲树容器，不是虚拟化的单个标题行。实测 360 个标题时，End 和上方向键只改变大纲焦点，不移动正文；按 Enter 才跳转。

![360 标题大纲定位末尾、正文不跳转](../assets/inkiva-outline-keyboard.png)

![按 Enter 跳转到目标标题](../assets/inkiva-outline-activated.png)

在命令面板执行 `file.local-history` 可打开 **Local History**，用于创建**命名检查点（Named Checkpoints）**、打开版本对比（Diff）弹窗，并通过显式确认的一键恢复取回历史版本或未保存草稿。

当检测到已打开文件夹内找不到目标文件的相对 `.md` / `.markdown` 断链时，点击修复条目可定位源文本（辅助功能名称为 **Locate source occurrence**），点击 **Repair** 按钮打开 **Insert link** 对话框；确认前不会自动替换，选择 **Cancel** 不修改原文档。

![Windows v0.8.0 英文界面的断链 Repair 对话框实机截图](../assets/inkiva-broken-link-repair.png)

无法读取的文件与确定不存在的文件应区别对待。

## 文件链接

选中文字后按 Windows `Ctrl+K` 或 macOS `Command+K` 打开链接编辑器。已打开文件夹中的 Markdown 文件会作为候选，保存的是标准相对链接，例如 `[说明](./guide.md)`。新建且未保存的文档应先保存，再生成相对文件链接。

跳转链接使用 Windows **Ctrl+单击**、macOS **Command+单击**，或链接工具提供的显式跳转操作。输入 `[text](`、`![](` 或 `[text](#` 可触发标准相对路径与标题锚点补全。

Inkiva 会记忆每篇文档的滚动与折叠视图状态，支持 `Alt+Left` / `Alt+Right` 历史前进与后退，并提供可编辑真双栏分屏及 `---` 幻灯片演示模式。

## 零 Vault 多态工作区、跨目录切换与链接修复

**仅在打开文件夹/工作区时**（单文件模式下自动隐藏，绝不生成 Vault 或私有数据库），Inkiva 提供以下零锁定工作区能力：

- **跨目录极速切换（`view.workspace-switcher`）**：按 `Command+Shift+O`（macOS）或 `Ctrl+Shift+O`（Windows/Linux）快速切换工作区目录；支持收藏置顶与文件夹折叠状态记忆。
- **万能过滤条与 5 态视图变形**：按标签、状态、日期或关键词即时过滤，并将工作区在**文件树 / 表格 / 看板 / 时间线甘特 / `.canvas` 二维画布**之间自由切换，底层直接读写标准 `.md` 文件与 YAML Frontmatter。
- **相对链接批量重构**：在工作区内移动或重命名文件时，提供显式相对链接与 `.assets` 引用修复。

> **命令面板与快捷键：** 按 `Command+Shift+P` / `Ctrl+Shift+P`（或在未聚焦编辑选区时按 `Command+K` / `Ctrl+K`）打开全汉化精简命令面板，支持 **全部** / **最近使用** 筛选；按 `Command+?` / `Ctrl+?`（**Help → 快捷键速查**）直接跳转至 **偏好设置 → 快捷键**。

下一步阅读[编辑详解](./editing.md)和[图片处理](./images.md)。
