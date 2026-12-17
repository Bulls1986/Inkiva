import type {
  CapabilityIntentEntry,
  FusionEngineNumber,
  ShortcutCheatsheetColumn
} from '../types/onboardingDiscovery'

type CompactRow = [
  id: string,
  engine: FusionEngineNumber,
  titleZh: string,
  titleEn: string,
  summaryZh: string,
  summaryEn: string,
  keywords: string[],
  shortcut?: string,
  commandId?: string
]

// Exact 78 v0.15.0 capabilities (Wave 1-7: 27, Wave 8: 18, Wave 9: 21, Wave 10: 12)
const COMPACT_ROWS: readonly CompactRow[] = [
  // Engine 1: Inline Change Lens & AI Review (12 items)
  ['BL-060', 1, 'AI 改动汇总审核', 'AI Change Audit', '汇总外部改动清单与回滚点', 'Inspect & revert external changes', ['ai', 'audit', '改了啥']],
  ['BL-062', 1, '代码级选区溯源', 'Selection Blame Trace', '查看选区近期改写来源', 'Inspect origin of selected text', ['溯源', 'blame', 'trace']],
  ['BL-067', 1, '逐块接受/拒绝改写', 'Per-Hunk Accept/Reject', '单步撤销的逐块应用修改', 'Accept or reject hunks with undo', ['接受', '拒绝', 'hunk', 'AI 改了啥'], 'Alt+Y'],
  ['BL-082', 1, '无损修订痕迹 CriticMarkup', 'CriticMarkup Review Mode', '兼容标准的逐句增删修订建议', 'Portable inline revision tracking', ['修订', 'criticmarkup', 'revision']],
  ['BL-083', 1, 'AI 批注自动核销', 'Auto-Resolve AI Comments', '改盘后自动识别已改写批注', 'Verify fixed comments after reload', ['核销', 'resolve', 'comment']],
  ['BL-084', 1, '段落时间穿梭滑块', 'Section Time Travel', '独立查看与恢复单节历史版本', 'Restore history of a single section', ['时间轴', '段落历史', 'rewind']],
  ['BL-102', 1, '脏页三方合并与跟随滚动', 'Inline 3-Way Merge', '外部冲突就地逐块合并与定位', 'Resolve dirty conflicts without overwrite', ['冲突', 'merge', 'follow']],
  ['BL-103', 1, '锁定段落护栏与摘要卡', 'Lock Spans & Summary Card', '<!-- inkiva:lock --> 防误改与改章摘要', 'Protect locked sections & summarize edits', ['锁区', 'lock', 'summary']],
  ['BL-112', 1, 'AST 结构化语义级 Diff', 'Semantic AST Diff', '识别章节搬移与表格单元格差异', 'Detect moved sections & table diffs', ['语义', 'ast', 'diff', 'AI 改了啥']],
  ['BL-113', 1, '零账号离线审阅包合流', 'Offline Review Bundle', '导入/导出 .inkiva-review.json 多人合流', 'Exchange offline review bundles cleanly', ['审阅包', '合流', 'bundle']],
  ['BL-114', 1, '跨工具 AI 规范漂移守卫', 'AI Spec Drift Guard', '校验 AGENTS/CLAUDE/Cursor 规则一致性', 'Detect drift across AI instruction files', ['agents', 'claude', 'drift']],
  ['BL-115', 1, '本地 SHA-256 审阅签收章', 'SHA-256 Review Signoff', '签名定稿并检测任一字节篡改', 'Sign off & detect 1-byte tampering', ['签收', 'sha256', 'signoff']],

  // Engine 2: Live Transclusion & Interactive Blocks (18 items)
  ['BL-036', 2, 'D2 / PlantUML 本机渲染', 'D2 & PlantUML CLI Blocks', '调用本机绘图 CLI 安全渲染 SVG', 'Render D2/PlantUML via local CLI', ['d2', 'plantuml', '画图']],
  ['BL-059', 2, '表格边缘直拖调节列宽', 'Table Edge Column Resize', '拖拽调整 Markdown 表格列宽体验', 'Resize table columns smoothly by dragging', ['表格列宽', 'table', 'resize']],
  ['BL-063', 2, 'BibTeX .bib 文献引用', 'BibTeX Citations', '补全 [@key] 并生成参考文献列表', 'Cite .bib keys & format bibliography', ['bib', 'citation', '引用', '文献']],
  ['BL-070', 2, 'LaTeX 宏与环境补全', 'LaTeX IntelliSense', '输入 \\slash 自动联想数学符号', 'Smart math command autocomplete', ['补全', 'math', 'latex', 'autocomplete']],
  ['BL-072', 2, '可执行代码块', 'Executable Code Blocks', '手动运行本机 Python/Node/Bash', 'Run fenced code locally on demand', ['运行', 'code', 'run', 'python'], 'Cmd+Enter'],
  ['BL-073', 2, 'Typst 本机极速排版', 'Typst Engine Export', '调用本机 Typst 编译学术 PDF', 'Compile documents via local Typst', ['typst', 'pdf', '排版']],
  ['BL-074', 2, 'Markdown 片段活嵌入', 'Markdown Transclusion', '按章节/锚点实时嵌套引用文档', 'Transclude sections across docs', ['嵌入', 'transclusion', '活链接']],
  ['BL-085', 2, '表格联动轻量 SVG 图表', 'Live Table SVG Charts', 'SUM/AVG 汇总及柱折饼 SVG 生成', 'Chart tables & CSV files in pure SVG', ['图表', '柱状图', 'chart', 'csv']],
  ['BL-086', 2, '本地 PDF #page=N 分屏直达', 'PDF Page Deep-Links', '点击 PDF 链接在副窗跳至指定页', 'Open local PDFs at exact page in split', ['pdf', '附件', 'page']],
  ['BL-087', 2, '源码行段动态活引用', 'Source Line Transclusion', '引用 ./a.ts#L10-L35 只读高亮展示', 'Embed live code line ranges cleanly', ['源码', 'line', '行号']],
  ['BL-088', 2, 'Prompt/Spec 变量模板运行器', 'Variable Prompt Runner', '填充 {{var}} 并估算 Token 送终端', 'Fill template variables & estimate tokens', ['prompt', '模板', '变量']],
  ['BL-089', 2, '技术代码块行高亮增强', 'Code Line Highlights', '支持 {2,4-6}、diff 与标题标签', 'Render line highlights & file titles', ['高亮', 'code', 'highlight']],
  ['BL-104', 2, '.json/.csv 指标活绑定', 'JSON/CSV Metric Pointers', '内联胶囊展示外部指标最新值', 'Bind inline metrics from JSON or CSV', ['json', 'csv', '指标']],
  ['BL-105', 2, '自定义本机 CLI 活块扩展', 'Custom CLI Block Runners', '3 行 JSON 注册 dot/jq 等本机渲染', 'Map custom CLI tools to fenced blocks', ['cli', 'dot', 'jq']],
  ['BL-116', 2, '表格类 Excel 轻量公式', 'Table Light Formula Engine', '=SUM/=AVG/=IF 自动计算与联动图表', 'Evaluate =SUM/=AVG/=IF in tables', ['公式', 'formula', 'sum', 'excel']],
  ['BL-117', 2, '手绘矢量白板活块 .svg', 'Hand-Drawn SVG Whiteboard', '原生轻量绘制保存标准可编辑 SVG', 'Draw lightweight diagrams saved as .svg', ['白板', 'draw', '画白板', '手绘']],
  ['BL-118', 2, '交互式 http 活请求块', 'Interactive HTTP Request Block', '显式点击发送 REST 请求并折叠响应', 'Send local HTTP requests on demand', ['http', 'rest', 'api']],
  ['BL-119', 2, 'AI RAG 切片透视与 llms.txt', 'AI Chunk Lens & llms.txt', '离线测算切片预算与生成 llms.txt', 'Inspect RAG chunks & build llms.txt', ['切片', 'llms', 'rag', 'chunk']],

  // Engine 3: Filter-to-View & Zero-Vault Workspace (13 items)
  ['BL-065', 3, '全文标签与 @todo 汇总', 'Workspace Tags & @todo Tasks', '聚合未完成待办与标签筛选', 'Collect & track @todo items locally', ['todo', '待办', '任务', 'tag']],
  ['BL-071', 3, '修改时间与字段过滤', 'Metadata Filter Queries', '按修改日期/状态过滤工作区', 'Filter by date, status & frontmatter', ['过滤', 'filter', 'modified']],
  ['BL-078', 3, '安全重命名全目录改链', 'Safe Link Refactor', '改名或移动后自动重写全部相对链接', 'Update backlinks on file rename/move', ['重命名', 'refactor', '改链']],
  ['BL-090', 3, '工作区变形为表格/看板', 'Table & Kanban Views', '过滤条一键切看板与回写 Frontmatter', 'Switch tree to Table or Kanban board', ['转看板', '看板', 'kanban', '表格']],
  ['BL-091', 3, '复合查询星标动态视图', 'Starred Smart Views', '将复合过滤条件钉为动态智能目录', 'Pin compound queries as smart views', ['智能视图', '星标', 'query'], 'Cmd+Shift+F'],
  ['BL-092', 3, '表格批量改字段导出 MOC', 'Bulk Frontmatter & MOC Export', '多选改标签或生成标准索引页', 'Batch edit metadata & export MOC index', ['moc', '批量', 'frontmatter']],
  ['BL-093', 3, '日历/时间线排期视图', 'Calendar & Timeline View', '按日期聚合笔记与新建今日笔记', 'Browse workspace on timeline/calendar', ['日历', 'timeline', '时间线']],
  ['BL-106', 3, '本文关联脉络条直连 AI', 'Doc Relation Strip', '展示入链/出链/同标签并送 AI 打包', 'View backlinks/outlinks & pack for AI', ['关联', '反向链接', 'backlink']],
  ['BL-107', 3, '零断链可移植项目包导出', 'Zero-Broken-Link Zip Bundle', '仅打包过滤结果及引用附件防遗漏', 'Bundle filtered docs & used assets', ['可移植', '打包', 'bundle', 'zip']],
  ['BL-120', 3, '二维自由白板画布 .canvas', 'Infinite JSON Canvas .canvas', '开放标准无限画布排布卡片与连线', 'Arrange cards on open JSON Canvas 1.0', ['画白板', 'canvas', '无限画布']],
  ['BL-121', 3, '纯文本任务甘特图视图', 'Plain-Text Gantt View', '由 start/due 日期渲染轻量甘特图', 'Visualize start/due schedule in Gantt', ['甘特图', 'gantt', '排期']],
  ['BL-122', 3, '批量重构与 Obsidian 迁入', 'Bulk Refactor & Migration', 'wikilink 转相对链接并留回滚快照', 'Convert [[wikilink]] with atomic backup', ['迁入', 'obsidian', 'wikilink', '迁移']],
  ['BL-123', 3, '跨目录快搜切换与记忆', 'Cross-Workspace Switcher', '跨近期目录极速切换并恢复视图态', 'Fast switch folders preserving views', ['切换', '工作区', 'switcher'], 'Cmd+Shift+O'],

  // Engine 4: Outline-as-Manuscript & Delivery Center (16 items)
  ['BL-012', 4, '单篇字数目标与时长估算', 'Word Goal & Read Time', '状态栏微型进度环配阅读时间估算', 'Track per-doc word goals & read time', ['字数', '统计', 'wordcount', '目标']],
  ['BL-014', 4, 'DOCX / ODT 与便携 ZIP 导出', 'DOCX/ODT & ZIP Export', '基于 Pandoc/纯 ZIP 跨平台导出', 'Export standard DOCX, ODT & ZIP', ['docx', 'word', '导出']],
  ['BL-064', 4, '多文档合并导出 PDF/EPUB', 'Multi-Doc Book Export', '将章节序列合并导出单本电子书', 'Merge multi-docs into one PDF/EPUB', ['epub', '成书', '合并导出']],
  ['BL-077', 4, 'TextBundle / TextPack 互转', 'TextBundle/TextPack I/O', '兼容 Bear/Ulysses 开放图文包标准', 'Import & export .textbundle/.textpack', ['textbundle', 'textpack']],
  ['BL-081', 4, '多平台富文本排版复制与草稿', 'Multi-Platform Copy & Draft', '离线适配公众号/Medium 及草稿推送', 'Rich-copy for WeChat/Medium & push draft', ['公众号', '排版', 'copy', 'blog']],
  ['BL-094', 4, '无损拆分大纲与多章连读', 'Section Split & Multi-Read', '章节拆独立文档或连续拼读校稿', 'Split sections with assets or read inline', ['拆合', '连读', 'split']],
  ['BL-095', 4, '双屏演讲者视窗与导 PPTX', 'Speaker Notes & PPTX Export', '备注计时双屏演示及导出 .pptx', 'Dual-screen speaker view & PPTX export', ['导 PPT', 'pptx', '演讲', 'ppt']],
  ['BL-096', 4, '定义列表与全局交叉引用', 'Definition Lists & Cross-Refs', '支持 Pandoc 术语列表及锚点跳转', 'Support definition lists & cross-refs', ['交叉引用', '定义列表', '学术']],
  ['BL-097', 4, '章节字数热力条与时长', 'Chapter Word Heatmap', '展示每节篇幅占比与演讲分钟数', 'See per-section length & speech time', ['热力条', '演讲时长', '字数']],
  ['BL-098', 4, '单文件交互式文档站导出', 'Interactive Docs HTML Export', '内嵌大纲与离线全文搜的 HTML 站', 'Export offline searchable mini docs site', ['文档站', 'html', '搜索']],
  ['BL-108', 4, '多受众条件出版过滤', 'Conditional Audience Profiles', '按 internal/public 过滤条件段落', 'Filter conditional blocks by audience', ['受众', '条件出版', 'audience']],
  ['BL-109', 4, '零代码出版排版微调工坊', 'Visual Print CSS Designer', '可视化调页边距/字体并输出 CSS', 'Design print CSS without hand-coding', ['排版工坊', '边距', '字体']],
  ['BL-124', 4, '双语对照写作与同步滚动', 'Bilingual Side-by-Side Sync', '原译文对照滚动与过期章节提示', 'Sync-scroll bilingual draft pairs', ['双语', '对照', '翻译']],
  ['BL-125', 4, 'OS 原生离线朗读校稿', 'Offline Native TTS Readout', '逐句系统级离线朗读配语速控制', 'Read aloud offline via OS speech API', ['朗读', 'tts', '语音', '读稿']],
  ['BL-126', 4, '心流写作舱与写作热力图', 'Flow Cockpit & Heatmap', '番茄钟、打字机聚焦与 12 周记录', 'Typewriter focus, timer & 12w heatmap', ['心流', '番茄钟', '热力图', '聚焦']],
  ['BL-127', 4, '开源文档站零配置预览', 'OSS Docs Zero-Config Preview', '自动兼容 VitePress/Docusaurus 等路径', 'Preview VitePress/Hugo/Astro cleanly', ['vitepress', 'docusaurus', '预览']],

  // Engine 5: In-Flow Hygiene, Safety & Progressive Discovery (19 items) -> 12+18+13+16+19 = 78
  ['BL-058', 5, 'OS 只读识别与另存兜底', 'Read-Only Guard & Save As', '识别系统只读并在保存失败防丢稿', 'Detect OS read-only & protect unsaved edits', ['只读', 'readonly', 'saveas']],
  ['BL-061', 5, '图片增强压缩与格式转换', 'Image Compress & WebP', '离线调分辨率压缩并转轻量 WebP', 'Resize, compress & convert to WebP', ['压缩', 'webp', '图片']],
  ['BL-066', 5, 'LanguageTool 可选语法校对', 'LanguageTool Optional Check', '默认关闭，按需连接本机检查文风', 'Optional external syntax/style linter', ['语法', 'languagetool', '拼写']],
  ['BL-068', 5, 'PicList 与自定义图床扩展', 'PicList & CLI Uploader', '安全适配 PicList 与可控 CLI 图床', 'Upload images via PicList or CLI', ['图床', 'piclist', '上传']],
  ['BL-069', 5, '一键网页剪藏转 Markdown', 'Web Clipper to Markdown', '防 SSRF 抓取正文并离线纯净转换', 'Clip web articles safely into Markdown', ['剪藏', '网页', 'clipper']],
  ['BL-075', 5, '单篇 AES-256-GCM 加密锁', 'Per-Doc AES-256 Encryption', '高强加密单篇文档防敏感泄露', 'Lock sensitive files with AES-256-GCM', ['加密', '锁', '隐私', '密码']],
  ['BL-076', 5, '离线文风与 AI 味体检', 'Offline Style & AI-Tone Lint', '100% 本地查冗长陈词滥调', 'Detect AI cliches & bloat locally', ['ai 味', '文风', '体检']],
  ['BL-079', 5, 'Markdown 规范 Linter 体检', 'Markdown Lint Rules', '本地一键检出与修复标题/链接问题', 'Lint headings & links offline cleanly', ['lint', '规范', '修复']],
  ['BL-080', 5, '自定义代码片段与大小写变换', 'Snippets & Case Transforms', '模板展开光标定位及大小写互转', 'Expand snippets & transform text casing', ['片段', 'snippet', '大小写']],
  ['BL-099', 5, '发布前统一静默安全闸', 'Pre-Export Safety Gate', '0 问题放行，扫描密钥/断链一键修', 'Scan secrets & broken links before export', ['安全闸', '脱敏', 'key', '预检']],
  ['BL-100', 5, '系统原生离线图片 OCR', 'OS Native Image OCR', '调用系统原生视觉引擎零模型提字', 'Extract text offline via macOS/Win OCR', ['ocr', '提字', '识图']],
  ['BL-101', 5, '术语与品牌词一致性守卫', 'Glossary Consistency Guard', '统一大小写与中英混排规范词表', 'Enforce glossary terms across docs', ['术语', 'glossary', '品牌词']],
  ['BL-110', 5, '图片灯箱马赛克打码与批注', 'Lightbox Redact & Annotate', '原生 Canvas 打码红框与备份撤回', 'Mosaic redact & box images in lightbox', ['打码', '马赛克', '隐私', '截图'], 'Cmd+Shift+R'],
  ['BL-111', 5, 'AI 上下文 Token 瘦身导出', 'Token-Diet Copy Mode', '剥离内联图等噪声省 Token', 'Strip bloat for compact LLM prompts', ['瘦身', 'token', 'diet']],
  ['BL-128', 5, '万能剪贴板吸星与 ipynb 直转', 'Universal Paste & .ipynb Import', '修 PDF 断行/ANSI 彩码并直转 .ipynb', 'Fix PDF/ANSI paste & convert .ipynb', ['ipynb', '剪贴板', 'ansi', 'pdf断行']],
  ['BL-129', 5, '图片 EXIF/GPS 剥离与洁净副本', 'EXIF Strip & Clean Copy', '自动剥离拍摄位置与生成脱敏副本', 'Strip JPEG/PNG EXIF & export clean copy', ['exif', 'gps', '隐私', '脱敏']],
  ['BL-130', 5, '项目级规则文件 .inkivarc.json', 'Project Rules (.inkivarc.json)', '项目内规则即代码零配置自动生效', 'Per-project rules in .inkivarc.json', ['inkivarc', '规范', '规则']],
  ['BL-131', 5, '零阻塞本机自动化钩子', 'Local Automation Hooks', '默认关闭、目录信任与禁 shell:true', 'Opt-in trusted workspace CLI hooks', ['钩子', 'hook', '自动化']],
  ['BL-132', 5, '渐进式功能发现与60秒沙盒', 'Onboarding & 60s Sandbox', '纯内存 5 关沙盒、情境微提示与速查', 'In-memory 5-stage sandbox & cheatsheet', ['新手指引', 'sandbox', '沙盒', '快捷键'], 'Cmd+K']
]

export const CAPABILITY_INTENT_INDEX: readonly CapabilityIntentEntry[] = COMPACT_ROWS.map(
  ([id, engine, titleZh, titleEn, summaryZh, summaryEn, keywords, shortcut, commandId]) => ({
    id,
    engine,
    titleZh,
    titleEn,
    summaryZh,
    summaryEn,
    ...(shortcut ? { shortcut } : {}),
    keywords,
    commandId: commandId ?? `capability:${id.toLowerCase()}`
  })
)

export const SHORTCUT_CHEATSHEET_COLUMNS: readonly ShortcutCheatsheetColumn[] = [
  {
    engine: 1,
    titleZh: '引擎 1 · 正文内联审阅',
    titleEn: 'Engine 1 · Inline Review',
    valueZh: '安全热重载 AI 改写、语义 Diff 与 SHA-256 签收',
    valueEn: 'Inspect AI edits, semantic diff & SHA-256 signoff inline',
    sandboxStageId: 'stage-1',
    items: [
      { id: 'BL-067', labelZh: '接受 / 拒绝修改块', labelEn: 'Accept / Reject Hunk', shortcut: 'Alt+Y', commandId: 'capability:bl-067' },
      { id: 'BL-112', labelZh: '切换 AST 语义 Diff', labelEn: 'Toggle Semantic Diff', commandId: 'capability:bl-112' },
      { id: 'BL-115', labelZh: 'SHA-256 审阅签收', labelEn: 'Sign Off Revision', commandId: 'capability:bl-115' }
    ]
  },
  {
    engine: 2,
    titleZh: '引擎 2 · 标准活链接与活块',
    titleEn: 'Engine 2 · Live Transclusion',
    valueZh: '表格公式、矢量白板、可执行块与 RAG 切片',
    valueEn: 'Table formulas, SVG whiteboard, live blocks & RAG chunks',
    sandboxStageId: 'stage-2',
    items: [
      { id: 'BL-072', labelZh: '运行可执行代码块', labelEn: 'Run Code Block', shortcut: 'Cmd+Enter', commandId: 'capability:bl-072' },
      { id: 'BL-116', labelZh: '表格 =SUM 公式求值', labelEn: 'Evaluate Table Formulas', commandId: 'capability:bl-116' },
      { id: 'BL-117', labelZh: '打开 /draw 矢量白板', labelEn: 'Open /draw Whiteboard', commandId: 'capability:bl-117' }
    ]
  },
  {
    engine: 3,
    titleZh: '引擎 3 · 万能过滤条与视图变形',
    titleEn: 'Engine 3 · Filter-to-View',
    valueZh: '一键切表格/看板/甘特/画布，零 Vault 跨目录快切',
    valueEn: 'Morph into Table, Kanban, Gantt or Canvas without a vault',
    sandboxStageId: 'stage-3',
    items: [
      { id: 'BL-091', labelZh: '万能过滤与智能视图', labelEn: 'Filter & Smart Views', shortcut: 'Cmd+Shift+F', commandId: 'capability:bl-091' },
      { id: 'BL-123', labelZh: '跨目录极速切换器', labelEn: 'Quick Folder Switcher', shortcut: 'Cmd+Shift+O', commandId: 'capability:bl-123' },
      { id: 'BL-122', labelZh: 'Obsidian 零痛批量迁入', labelEn: 'Migrate Wikilinks', commandId: 'capability:bl-122' }
    ]
  },
  {
    engine: 4,
    titleZh: '引擎 4 · 大纲即书稿与交付',
    titleEn: 'Engine 4 · Outline Studio',
    valueZh: '章节拆合、双语同步、离线朗读与一站式交付',
    valueEn: 'Split/read chapters, bilingual sync, TTS & delivery hub',
    sandboxStageId: 'stage-4',
    items: [
      { id: 'BL-094', labelZh: '无损拆分与多章连读', labelEn: 'Split & Multi-Read', commandId: 'capability:bl-094' },
      { id: 'BL-125', labelZh: 'OS 离线朗读校稿', labelEn: 'Offline Readout TTS', commandId: 'capability:bl-125' },
      { id: 'BL-095', labelZh: '双屏演讲与导 PPTX', labelEn: 'Speaker View & PPTX', commandId: 'capability:bl-095' }
    ]
  },
  {
    engine: 5,
    titleZh: '引擎 5 · 隐形洁癖与渐进指引',
    titleEn: 'Engine 5 · Hygiene & Discovery',
    valueZh: '粘贴清洗、EXIF 剥离、灯箱打码、安全预检闸与 60 秒沙盒',
    valueEn: 'Clean paste, EXIF strip, redact, safety gate & sandbox',
    sandboxStageId: 'stage-5',
    items: [
      { id: 'BL-110', labelZh: '灯箱马赛克打码', labelEn: 'Lightbox Redact', shortcut: 'Cmd+Shift+R', commandId: 'capability:bl-110' },
      { id: 'BL-099', labelZh: '发布前静默安全预检', labelEn: 'Preflight Safety Gate', commandId: 'capability:bl-099' },
      { id: 'BL-132', labelZh: '打开万能意图命令面板', labelEn: 'Intent Command Palette', shortcut: 'Cmd+K', commandId: 'capability:bl-132' }
    ]
  }
]

function normalizeQuery(raw: string): string {
  return (raw || '').trim().toLowerCase()
}

export function searchCapabilitiesByIntent(
  query: string,
  options: { engine?: FusionEngineNumber; limit?: number; recentIds?: readonly string[] } = {}
): CapabilityIntentEntry[] {
  const q = normalizeQuery(query)
  const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 20
  const recentOrder = new Map<string, number>()
  options.recentIds?.forEach((id, idx) => recentOrder.set(id, idx))

  const pool = options.engine
    ? CAPABILITY_INTENT_INDEX.filter((item) => item.engine === options.engine)
    : [...CAPABILITY_INTENT_INDEX]

  if (!q) {
    return pool
      .sort((a, b) => {
        const ra = recentOrder.get(a.id)
        const rb = recentOrder.get(b.id)
        if (ra !== undefined && rb !== undefined) return ra - rb
        if (ra !== undefined) return -1
        if (rb !== undefined) return 1
        return a.id.localeCompare(b.id)
      })
      .slice(0, limit)
  }

  const tokens = q.split(/\s+/).filter(Boolean)
  const scored: Array<{ entry: CapabilityIntentEntry; score: number }> = []

  for (const entry of pool) {
    const idLower = entry.id.toLowerCase()
    const zhLower = entry.titleZh.toLowerCase()
    const enLower = entry.titleEn.toLowerCase()
    const sumZhLower = entry.summaryZh.toLowerCase()
    const sumEnLower = entry.summaryEn.toLowerCase()
    const kwLower = entry.keywords.map((k) => k.toLowerCase())

    let score = 0
    if (idLower === q) score += 120
    else if (idLower.includes(q)) score += 70

    if (kwLower.some((k) => k === q)) score += 100
    else if (kwLower.some((k) => k.includes(q) || q.includes(k))) score += 50

    if (zhLower.includes(q) || enLower.includes(q)) score += 45
    if (sumZhLower.includes(q) || sumEnLower.includes(q)) score += 20

    if (tokens.length > 1) {
      const combined = `${idLower} ${zhLower} ${enLower} ${sumZhLower} ${sumEnLower} ${kwLower.join(' ')}`
      if (tokens.every((t) => combined.includes(t))) {
        score += 35
      }
    }

    if (score > 0) {
      scored.push({ entry, score })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
  return scored.slice(0, limit).map((s) => s.entry)
}

export function serializeDiscoveryBundle(): string {
  return JSON.stringify({
    capabilities: CAPABILITY_INTENT_INDEX,
    cheatsheet: SHORTCUT_CHEATSHEET_COLUMNS
  })
}
