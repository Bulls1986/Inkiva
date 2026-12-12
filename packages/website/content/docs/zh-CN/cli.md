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

## 独立 `@inkiva/cli` 与只读 `stdio` `@inkiva/mcp`（v0.13.0）

除桌面端命令行入口（`--wait`、`-` 标准输入管道、`--from-clipboard`、`file.md:line[:col]`）外，Inkiva 另提供零桌面包体膨胀的独立 CLI 与 MCP 工具：

- **`@inkiva/cli`（`inkiva-cli`）**：支持 `outline <file>`、`section <file> <heading>`、`search <query> --root <dir>`、`tokens <path>`、`bundle <files...>`、`mcp serve` 与 `mcp install --client claude-code|cursor|codex`。
- **`@inkiva/mcp`（`inkiva-mcp`）**：零外部依赖的只读 JSON-RPC 2.0 `stdio` MCP 服务（不常驻 HTTP 端口），执行 `inkiva-cli mcp install --client claude-code`（或 `cursor` / `codex`）即可一键完成配置写入。

更多参数及平台限制见[英文命令行说明](https://www.inkiva.net/docs/cli/)。
