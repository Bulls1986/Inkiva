# 安装 Inkiva

正式版安装包发布在 [GitHub Releases](https://github.com/Bulls1986/Inkiva/releases/latest)。支持 Windows x64、macOS Intel 和 macOS Apple Silicon；没有正式 Linux 安装包。

## Windows

- 常规安装：下载 `inkiva-win-x64-<version>-setup.exe`，运行安装程序。
- 便携使用：下载 `inkiva-win-x64-<version>.zip`，解压后运行 Inkiva；参阅[便携模式](./portable.md)。

## macOS

- Apple Silicon（M 系列芯片）选择 `inkiva-mac-arm64-<version>.dmg`。
- Intel 芯片选择 `inkiva-mac-x64-<version>.dmg`。
- 打开 DMG，将 Inkiva 拖进 `/Applications`（应用程序）目录；也可以选择相应架构的 ZIP 文件。
- 当前 macOS 发布包尚未完成 Apple 代码签名与公证（无 Developer ID），首次打开可能被 Gatekeeper 拦截或提示“已损坏”。将 `Inkiva.app` 拖入 `/Applications` 后，请在终端执行以下命令放行：

```sh
sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app
```

若无权限冲突，也可执行 `xattr -cr /Applications/Inkiva.app`。

> 补充：仅当系统提示“无法验证开发者”而非“已损坏”时，也可在 **系统设置 → 隐私与安全性** 中点击 **仍要打开**。请勿全局关闭 Gatekeeper。

## 下载校验与升级

在对应版本发布页查找 `SHA256SUMS.txt`，校验安装包摘要是否匹配。不要只根据文件名判断安装包真伪。

升级前保存并备份正在编辑的文档。可使用应用内更新检查或手动下载新版；更新不应改变普通 Markdown 文件格式。在 macOS 上，将 `Inkiva.app` 安装到可写 `/Applications` 目录后，后续版本支持应用内 SHA-256 校验覆盖更新与未保存文档保护重启（若从只读 DMG 或 App Translocation 启动，则自动降级提示手动下载）；**首次全新安装**仍需按上文执行一次 `xattr` 放行。自 `v0.15.0` 起，macOS（`x64`/`arm64`）引入增量更新底座，并在 PR #553 中升级至 schema v2（将 `app.asar.unpacked` 纳入增量替换并移除不稳定原生模块指纹）。`v0.15.1` 升级至下一版仍走最后一次全量包，之后在相同 Electron 底座上的常规更新稳定走增量包（Windows/Linux 不适用；若差量元数据或校验不匹配则自动回落全量更新）。针对已安装旧版直接升级的完整实机矩阵尚未被声明为全部通过。

完整安装、卸载、校验命令参考[英文安装说明](https://www.inkiva.net/docs/installation/)。正在从其他 Markdown 编辑器迁移？查看 [Typora、MarkText 与 Inkiva 对比](/zh-CN/compare/typora/) 及 [Inkiva vs MarkText 专项对比](/zh-CN/compare/marktext/)。
