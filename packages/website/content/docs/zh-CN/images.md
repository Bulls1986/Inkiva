# 图片插入与恢复

Inkiva 的图片地址以普通 Markdown 保存，例如 `![图示](./assets/diagram.png)`。图片文件不进入专有资源数据库。

## 插入图片

可粘贴图片、拖放到编辑器、输入 Markdown 图片语法或调用图片命令。通过 **Preferences → Image** 选择：

- **复制到本地目录**：创建新的资源文件，再插入相对于当前文档的路径。
- **保留原路径**：只引用原文件；绝对路径在其他电脑上通常不可移植。
- **PicGo 上传**：需要先配置外部 PicGo 工具，具体见[图片上传配置](./image-uploader.md)。

## 相对目录

`assets` 表示当前文档旁的资源目录，`../assets` 表示上一级目录，`.` 表示当前目录，`assets_${filename}` 会根据文档文件名生成目录名。

图片的相对路径基于**已保存的 Markdown 文件所在目录**计算，不会偷偷基于应用程序工作目录。未保存的新文档如果没有可靠路径锚点，需要先保存文档或选择其他明确的插入方式。

导入使用防覆盖策略，同名反复粘贴不应覆盖已存在资源；可通过 **Preferences → Image** 设置粘贴图片命名预设与模板（`${filename}`、`${date}`、`${timestamp}`、`${hash8}`）以及可选的粘贴重命名弹窗；只有实际文件写入成功后才生成对应 Markdown 引用。重命名或移动带配套 `.assets` 目录的文档时，可触发联动保护弹窗先原子改名资源目录再更新相对图片引用。

## 替换、缩放和缺图处理

选择可视编辑器中的图片，使用已有控件修改替代文字/标题、拖动缩放控制条或通过 **Choose Image** 更换源文件。独立图片（`![alt](src "title")`）在开启 `showImageCaption`（默认开启，可配 `fallbackImageCaptionToAlt`）时会在图片下方渲染图注；点击图片或图注可唤起三栏编辑浮层（**Alt**、**Caption / Title**、**Link**），导出 HTML 与 PDF 时会语义化输出为 `<figure>` 与 `<figcaption>`。图片加载失败时，可点击失败图片，切换到 **Embed Image** 输入框填写新的本地相对路径并确认。

![Windows v0.8.0 图片加载失败及 Embed Image 重连入口](../assets/inkiva-image-failure.png)

![重新指向有效本地图片后的实机截图](../assets/inkiva-image-relinked.png)

实测将 `./missing.png` 改为 `./correct.png` 后，图片状态变为加载成功，且 Markdown 保存了新路径。

导入失败应保留原始 Markdown，避免留下永久 `loading-*` 占位符；在进行中的替换操作不应覆盖后续用户的编辑。

**清理未使用图片与断链边界**：Inkiva 不会在后台**自动**删除未使用的图片；**Links（文档信息）** 面板的断链检测仅检查相对 Markdown 文档链接，不把缺图归为断链。需要显式清理冗余图片时，可通过 **File → 清理未使用图片**、命令面板或 **Links** 侧栏触发扫描：扫描采用 Fail-Closed 策略（联合磁盘文件与未保存草稿、排除代码块与动态路径，单文件扫描下默认全不选），且仅将你确认勾选项移入系统回收站/废纸篓。

参阅[图片编辑教程（英文原文）](https://www.inkiva.net/docs/images/)。
