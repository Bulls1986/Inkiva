# 命令行界面

Inkiva 可通过已安装的应用可执行文件和命令行参数打开本地 Markdown 文件或文件夹，并支持 `file.md:line` 或 `file.md:line:col`（例如 `inkiva README.md:42:5`）直接打开并定位到指定行与列（目标文件不存在时会安全回退）。常见选项：

| 参数 | 说明 |
| --- | --- |
| `--debug` | 启用调试 |
| `--safe` | 忽略插件和部分用户配置 |
| `-n`、`--new-window` | 在新窗口打开 |
| `-w`、`--wait` | 阻塞等待文档关闭后再退出（可用作 `$EDITOR`） |
| `--from-clipboard` | 将剪贴板内容作为未命名草稿立即打开 |
| `-` | 从标准输入（`stdin`）读取 Markdown（如 `claude -p "draft" \| inkiva -`） |
| `--user-data-dir` | 指定应用数据目录 |
| `--disable-gpu` | 关闭 GPU 硬件加速 |
| `--disable-spellcheck` | 本次运行关闭拼写检查 |
| `--version` | 显示版本 |
| `-h`、`--help` | 帮助 |

## 一键安装到 PATH

在 Windows 与 macOS 上，可通过 **偏好设置 → 通用**、命令面板或 **Help** 菜单一键安装 / 卸载 `inkiva` 命令并实时检测状态（不支持的 Linux 构建会自动隐藏该入口）：

- **macOS**：安装前若从只读 DMG 或 App Translocation 路径启动，应用会提示先将 `Inkiva.app` 拖入 `/Applications` 目录。
- **Windows**：在 `%LOCALAPPDATA%\Inkiva\bin` 生成用户级 `inkiva.cmd` shim 并写入用户 `PATH`，无需管理员权限。

如需在 macOS 手动配置，也可在 shell 中添加 `alias`（`alias inkiva="/Applications/Inkiva.app/Contents/MacOS/Inkiva"`）或直接调用：

~~~sh
/Applications/Inkiva.app/Contents/MacOS/Inkiva --version
~~~

## 独立 `@inkiva/cli` 与只读 `stdio` `@inkiva/mcp`（v0.14.0）

除桌面端命令行入口（`--wait`、`-` 标准输入管道、`--from-clipboard`、`file.md:line[:col]`）外，Inkiva 另提供零桌面包体膨胀的独立 CLI 与 MCP 工具：

- **`@inkiva/cli`（`inkiva-cli`）**：支持 `outline <file>`、`section <file> <heading>`、`search <query> [--root <dir>]`、`tokens <path>`、`bundle <files...>`、`mcp serve`、`mcp scope-check` 与 `mcp install --client claude-code|cursor|codex`。
- **`@inkiva/mcp`（`inkiva-mcp`）**：零外部依赖的只读 JSON-RPC 2.0 `stdio` MCP 服务（不常驻 HTTP 端口），执行 `inkiva-cli mcp install --client claude-code`（或 `cursor` / `codex`）即可一键完成配置写入。

### 工作区作用域：`.inkivaignore`、`--allow` / `--deny` 与 `scope-check`

`mcp serve`、`mcp install` 与 `mcp scope-check` 支持声明式工作区作用域参数，控制只读 MCP 服务可见的文件范围：

```
inkiva-cli mcp serve [--root <dir>] [--allow <glob,...>] [--deny <glob,...>]
inkiva-cli mcp install --client claude-code [--root <dir>] [--allow <glob,...>] [--deny <glob,...>] [--dry-run] [--config <path>]
inkiva-cli mcp scope-check [--root <dir>] [--allow <glob,...>] [--deny <glob,...>] [--json]
```

- **`.inkivaignore`**：在工作区根目录放置 `.inkivaignore` 文件即可声明式排除路径——每行一条 glob 规则，支持 `#` 注释与空行；不支持取反模式（`!`），遇到会直接报错。
- **Glob 语义**：`*` 只匹配单个路径段，`**` 可跨段，`?` 匹配单字符，`[...]` 字符组（组内 `!`/`^` 表示取反）；规则以 `/` 结尾时仅匹配目录；以 `/` 开头时锚定工作区根；不含斜杠的模式在任意深度匹配。
- **硬忽略目录**：`.git` 与 `node_modules` 始终被排除，无法通过规则放行。
- **优先级**：硬忽略 → `.inkivaignore` → `--deny` → `--allow` 白名单。给定 `--allow` 后，白名单之外的文件一律拒绝。符号链接会解析为真实路径：目标被忽略/拒绝、落在白名单之外或逃出工作区根的符号链接均被拒绝。
- **`mcp install` 持久化**：`mcp install` 传入的 `--allow` / `--deny` 会写入生成的 MCP 客户端命令（`mcp serve --root <dir> --allow … --deny …`），并在安装时生成作用域预览。
- **`scope-check`**：不启动服务，仅预览生效规则与逐文件计数（允许/拒绝，含示例路径与命中规则）；`--json` 输出机器可读报告。

作用域约束落在文件访问层（`resolveSafeDocPath` 与目录遍历），所有工具调用均受同一规则约束。

更多参数及平台限制见[英文命令行说明](https://www.inkiva.net/docs/cli/)。

## `llms.txt` 生成、`.inkivarc.json` 与显式本地钩子（v0.15.0）

- **`llms.txt` 生成（`BL-119`）**：通过命令面板 `view.live-links`（**视图：活链接协议工作台**）中的 **AI Chunk Perspective & llms.txt** 一键生成并复制 `llms.txt`。
- **`.inkivarc.json` 项目规则（`BL-130`）**：在工作区根目录声明术语表、敏感正则与体检规则（单文件上限 `256 KB`）。
- **按目录显式信任的本地钩子（`BL-131`）**：在 `file.preflight-check` 中执行本地脚本，必须按目录授权且每次弹窗确认（禁用 `shell: true`），只读或加密文档下自动禁用。
