# 图片上传器配置

Inkiva 支持将 **PicGo** 作为可选外部图片上传工具。PicGo 可将图片上传至你自行配置的云存储目标；它并不是 Inkiva 账号或内置云同步服务。

1. 根据 [PicGo 官方文档](https://picgo.github.io/PicGo-Doc/en/guide/) 安装并配置 PicGo。
2. 在 Inkiva 的 **Preferences → Image** 中指定 PicGo 可执行文件。
3. 将图片插入动作设置为 **upload**，或从图片工具中按需上传。

不使用上传功能时可保留本地图片文件与标准 Markdown 路径。参阅[图片处理](./images.md)。

## PicList 与自定义 CLI 图床（`BL-068`）

除 PicGo 外，**Preferences → Image** 还支持以下两种图床方式：

- **PicList**：直接对接本机 PicList 可执行文件或服务端口。
- **自定义 CLI 图床（Custom CLI）**：指定接收本地图片路径并在标准输出返回上传 URL 的本机脚本或 CLI 命令。
