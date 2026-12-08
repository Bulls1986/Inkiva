# 拼写检查

Inkiva 的拼写检查默认关闭。需要时在 **Preferences → Spelling** 中启用，并选择默认语言。拼写错误可以显示下划线，右键菜单可能提供更正、忽略或加入词典等选项，实际能力取决于系统和拼写服务。

## 配置说明

- `spellcheckerLanguage` 与 `spellcheckerLanguages` 分别保存默认语言及并行检查语言列表（BCP-47 标记，例如 `en-US`、`de-DE`），自动豁免 CJK 中文等字符误报。
- Windows 支持多语言并行拼写检查，可在底部 26px 状态栏点击语言标识弹出快捷浮窗切换语言并查看 `.bdic` 词典状态；macOS 沿用系统原生 `NSSpellChecker` 自动语言识别。
- 如果不想显示拼写下划线，可启用 **Don't underline misspelled words**。
- 更多词典的安装方式取决于操作系统或所选的 Hunspell 词典服务；部分下载需要联网。

![拼写检查偏好设置](../assets/inkiva-spelling-settings.png)

详细说明参阅[英文拼写指南](https://www.inkiva.net/docs/spelling/)。
