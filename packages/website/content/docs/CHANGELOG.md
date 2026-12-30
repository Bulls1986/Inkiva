## [0.17.5] - 2026-12-30

Reliability and editing polish release covering the `dl.inkiva.net` download and update proxy, 12 macOS WYSIWYG editing fixes with a headless Electron E2E gate, 6 live-review P1 editing and tab-close fixes, export consistency and Export Center hardening, and empty code block / Mermaid / task list / collapsible callout fixes (`PR #669`, `#670`, `#671`, `#672`, `#673`; based on `develop@22f134b5`).

### English

**Breaking Changes**

- **None**: Existing Markdown files, `preferences.json`, and Session V2 recovery state require no manual migration.

**Added & Changed**

- **Download & update proxy via Cloudflare Workers (`dl.inkiva.net`) and updater feedback hardening (PR #669)**:
  - Added the `dl.inkiva.net` Cloudflare Workers proxy for downloads and update metadata checks, removing direct GitHub API 403 rate-limit failures.
  - Masked raw internal error details in updater notices, added allowlisted manual release fallback on Windows, and deduplicated update toasts across locales.

**Fixed**

- **12 macOS WYSIWYG editing UX defects and headless E2E regression gate (PR #670)**:
  - Resolved core editing UX issues across IME/cursor handling, formatting/block carets, horizontal rules, menu sync, local image insertion and single-file media allowlisting, and kept end-of-file blank blocks visible.
  - Added a headless Electron E2E regression suite covering all 12 editing fixes.
- **6 live-review P1 editing and tab-close UX issues (PR #671)**:
  - Fixed viewport blanking, collapsed empty table cells (while preserving auto-layout column widths), insert-table dialog layout and toolbar stacking order, nested list exit behavior, and tab-close confirmation edge cases.
- **PDF/HTML/PNG export consistency and Export Center hardening (PR #672)**:
  - Fixed paragraph boundaries immediately preceding tables and images in exported HTML/PDF/PNG output to match the editor view.
  - Hardened Export Center HTML/PNG panes and completion/error toast feedback loops.
- **Empty code block / Mermaid focus, task list fast-type, and collapsible callout (PR #673)**:
  - Fixed focus misalignment in empty Mermaid blocks and height collapse in empty code blocks.
  - Fixed `- [ ]` fast-typing task list swallowing spaces, and ensured the collapsible callout menu item outputs `> [!TIP]-`.

---

### 中文（简体中文）

**破坏性变更**

- **无**：现有 Markdown 文件、`preferences.json` 与 Session V2 会话恢复状态均无需手工迁移。

**新增与变更**

- **Cloudflare Workers `dl.inkiva.net` 下载与更新代理及更新提示加固（PR #669）**：
  - 新增 `dl.inkiva.net` Cloudflare Workers 代理用于安装包下载与更新检查，消除直接请求 GitHub API 导致的 403 限流报错。
  - 屏蔽更新提示中的原始错误细节，补充 Windows 手动下载回退的白名单跳转，并对更新通知 Toast 去重。

**修复**

- **macOS 所见即所得编辑体验 12 项缺陷修复与无头 E2E 回归门禁（PR #670）**：
  - 修复输入法与光标、格式与块级光标、分隔线与菜单同步、本地图片插入与单文件媒体白名单等 12 项核心编辑缺陷，并保持文末空块可见。
  - 新增覆盖上述 12 项编辑修复的无头 Electron E2E 回归测试门禁。
- **实机走查 6 项 P1 编辑与关闭标签页体验缺陷修复（PR #671）**：
  - 修复视口白屏、空表格单元格高度塌陷（同时保持自适应列宽）、插表弹窗布局与工具栏层级、嵌套列表退出及关闭标签页确认边界问题。
- **PDF/HTML/PNG 导出一致性与导出中心面板/提示闭环加固（PR #672）**：
  - 修复段落紧邻表格或图片时的导出解析边界，使 PDF/HTML/PNG 输出与编辑所见保持一致。
  - 加固导出中心 HTML/PNG 配置面板与导出结果 Toast 反馈闭环。
- **空代码块 / Mermaid 空块焦点与高度、任务列表快打及可折叠提示块修复（PR #673）**：
  - 修复 Mermaid 空块输入焦点错位与空代码块高度塌陷问题。
  - 修复快打任务列表 `- [ ]` 吞空格问题，并修正菜单「可折叠提示块」输出为 `> [!TIP]-`。

---

## [0.17.4] - 2026-12-29

Writing trust and daily workflow release covering save status visibility and external conflict protection, explicit search scope and outline navigation, and portable image storage with missing-image repair and export feedback (`PR #665`, `#666`, `#667`; based on `develop@71b36d95`).

### English

**Breaking Changes**

- **None**: Existing Markdown files, `preferences.json`, and Session V2 recovery state require no manual migration.

**Added & Changed**

- **Save status visibility, unified unsaved-close confirmation & external conflict guard (PR #665, BL-145)**:
  - Added 5-state save status visibility (`untitled`, `dirty`, `saving`, `saved`, `error`) in the editor status bar with an interactive save status popover.
  - Unified unsaved-close confirmation into a clear modal (Save / Keep Recoverable Draft / Discard, plus Cancel) across single and batch close flows.
  - Added read-only external-reload diff preview & restore, a 4-action bidirectional conflict resolution modal (Use External Version / Keep Local Version / Save as Copy / Cancel), and external encryption priority guarding, synced across all 10 locales.
- **Explicit search scope, five sidebar states, outline highlight & back/forward navigation (PR #667, BL-148)**:
  - Added explicit sidebar search scope switching (`Current Document` / `Current Folder`) with five clear UI states and `.inkivaignore` exclusion counts.
  - Added active reading heading highlight in the outline sidebar and dual-stack back/forward navigation with a non-intrusive return pill.
  - Synced active tabs and search result paths live when files are renamed or moved, across all 10 locales.
- **Portable image storage guide, missing-image repair & export feedback loop (PR #666, BL-149)**:
  - Added a first-time portable image storage guide, temporary image staging for untitled documents, and automatic asset migration on first save.
  - Added repairable placeholder cards for missing images along with a batch missing-image repair modal.
  - Added export preflight checks with clear success/failure feedback loops, synced across all 10 locales.

---

### 中文（简体中文）

**破坏性变更**

- **无**：现有 Markdown 文件、`preferences.json` 与 Session V2 会话恢复状态均无需手工迁移。

**新增与变更**

- **保存状态可视、未保存关闭确认与外部冲突护栏（PR #665，BL-145）**：
  - 状态栏新增 5 态保存状态展示（`untitled`、`dirty`、`saving`、`saved`、`error`）与保存状态浮层，实时明确文件保存与同步状态。
  - 统一单篇与批量关闭未保存文档的确认弹窗（保存 / 保留可恢复草稿 / 放弃修改，含取消），消除不同关闭入口行为不一致问题。
  - 新增外部改动只读差异预览与恢复、双向冲突四选一处理弹窗（采用外部版本 / 保留本地版本 / 另存为副本 / 取消）及外部加密优先级护栏，同步补齐 10 种语言文案。
- **侧栏搜索范围与五态、大纲阅读高亮与前进/后退导航（PR #667，BL-148）**：
  - 侧栏搜索新增显式范围切换（「当前文档」/「当前文件夹」）、五态清晰反馈与 `.inkivaignore` 排除计数展示。
  - 大纲侧栏新增当前阅读标题高亮，并支持双栈前进/后退跳转及轻量「返回原位」浮层。
  - 文件重命名或移动后实时同步已打开标签页与搜索结果路径，补齐 10 种语言文案。
- **可迁移图片存储引导、断图修复与导出反馈闭环（PR #666，BL-149）**：
  - 新增首次插图可迁移存储路径引导、未命名文档临时图片暂存与首次保存自动迁移。
  - 断图场景提供可修复占位卡片及批量断图修复弹窗，减少文档迁移后的图片失效问题。
  - 导出流程新增前置检查与明确的成功/失败反馈闭环，补齐 10 种语言文案。

---

## [0.17.3] - 2026-12-27

Stability and workflow refinement release covering conflicting recovery draft copies, unified plugin async write cancellation with non-intrusive feedback, in-place saving for extensionless filenames, and safe focus restoration after canceling Save As (`PR #657`, `#662`, `#663`; based on `develop@144cbfb7`).

### English

**Breaking Changes**

- **None**: Existing Markdown files, `preferences.json`, and Session V2 recovery state require no manual migration.

**Added & Changed**

- **Unified plugin async write cancellation & single-action toast (PR #662, A4-14)**:
  - Consolidated plugin and AI async write cancellations under three explicit reasons (`context_switched`, `user_edit_conflict`, and `timeout_or_aborted`) with zero silent replay.
  - Automatically stops active streams on tab switch, tab close, and IPC timeout while isolating and clearing stale IME queues and rejecting late `streamFinish` events.
  - Hoisted `PluginWriteCancelToast` to the outer editor container so non-focus-stealing, single-action feedback (`Switch back to document` / `Unlock document`) stays visible even when a document is encrypted-locked, degraded, or in plain-text mode, with 10-locale copy and keyboard accessibility (`focusin`/`focusout` timer pause and `Escape` dismiss).

**Fixed**

- **Preserve conflicting multi-window recovery drafts as copies (PR #657, A4-02)**:
  - Prevented concurrent draft recovery across windows from overwriting existing files on disk by routing conflicting saves as copies with target-path reservation, failure recovery prompts, and 10-locale copy.
- **In-place saving for extensionless filenames & cancel-save focus restoration (PR #663, B1)**:
  - Preserved original paths for extensionless files (such as `README`, `CHANGELOG`, and `.gitignore`) across plaintext/encrypted saves, encryption/password-change/decryption, asset rename rewrites and rollbacks, task checkbox writebacks, and recovered-copy Save As without creating stray `.md` duplicates.
  - Kept `.md` as the default suggestion for new files and Save As while respecting explicit extensionless targets.
  - Restored editor focus after canceling Save As in both WYSIWYG and source modes behind strict guards (active tab, no visible modal, and window focus re-checked inside `requestAnimationFrame`).

---

### 中文（简体中文）

**破坏性变更**

- **无**：现有 Markdown 文件、`preferences.json` 与 Session V2 会话恢复状态均无需手工迁移。

**新增与变更**

- **插件/AI 异步写入竞态取消收口与非抢焦点单按钮提示（PR #662，A4-14）**：
  - 统一收口 3 类取消原因（`context_switched`、`user_edit_conflict`、`timeout_or_aborted`），严禁静默重放。
  - 切 Tab、关 Tab 与 IPC 超时自动停流，隔离清理过期输入法队列并拦截迟到 `streamFinish` 事件。
  - 将 `PluginWriteCancelToast` 提升至外层编辑器容器，确保加密锁定、降级及纯文本态下非抢焦点单按钮提示（「切回原文档」/「解锁文档」）稳定可见，补齐 10 种语言文案与键盘无障碍（聚焦暂停计时与 `Escape` 关闭）。

**修复**

- **多窗草稿恢复冲突另存为副本（PR #657，A4-02）**：
  - 防止并发恢复覆盖磁盘已有文件，引入目标路径并发占位、保存失败恢复提示与 10 种语言文案。
- **无扩展名文件原位保存与取消另存焦点归位（PR #663，B1）**：
  - 全链路（明文/加密保存、加解密/改密/移除加密、资源重命名重写与回滚、任务勾选回写及恢复副本另存为）原位保留 `README`、`CHANGELOG`、`.gitignore` 等无扩展名路径，不再旁生 `.md` 副本。
  - 新建/另存默认建议 `.md`，同时尊重用户显式去掉扩展名的目标路径。
  - 取消另存后在当前激活 Tab、无弹窗及 `requestAnimationFrame` 帧内窗口聚焦门禁下安全归还编辑器焦点，兼顾所见即所得与源码模式。

---

## [0.17.2] - 2026-12-26

Stability and data-safety release bundling decoupled Session V2 persistence, write-order and Local History restore hardening, open/drop recovery and empty anchor hiding, EPUB parser termination fixes, and macOS update rollback safety (`PR #654`, `#655`, `#656`, `#659`, `#660`; based on `develop@633e3fd6`).

### English

**Breaking Changes**

- **None**: Existing Markdown files, `preferences.json`, and V1 session recovery state require no manual migration (Session V2 migrates automatically from V1).

**Added & Changed**

- **Decoupled Session V2 manifest & per-document draft persistence (PR #660)**:
  - Separated per-window session metadata (`editorStates/v2/sessions/<windowId>.json`) from per-document dirty draft persistence (`editorStates/v2/drafts/<windowId>/<docId>.json`) via `SessionManifestStore`, `DraftStore`, `quitDrainCoordinator.ts`, and `src/main/ipc/sessionV2.ts`, eliminating full-window draft rewrite stalls and reducing stale-write conflicts.
  - Added smooth V1-to-V2 migration (`recoveryMigration.ts`, `restorePlan.ts`) with per-entry corruption isolation, cross-window composite recovery keys, and Windows NTFS per-directory case-sensitivity caching (`pathCaseSensitivity.ts`).
  - Hardened draft persistence with monotonic generation locks, `unscopedCancelEpoch` async cancel guards, per-window drain isolation, non-sticky `skippedEncryptedIds`, zero plaintext persistence for encrypted files, hot-exit restore semantics, and primary `retainedDraftIds` isolation during multi-window merge.
- **Save-conflict & asset-rename recovery UI (PR #656)**:
  - Added `SaveConflictCloseGuardModal.vue`, `SaveFailureRecoveryModal.vue`, `AssetsRenameConcurrentToast.vue`, `AssetsRenameRecoveryModal.vue`, and updated `HistoryDiffDialog.vue` with `mt::observe-document-version` IPC allowlisting and 10-locale copy.

**Fixed**

- **Write-order preservation & Local History restore protection (PR #656)**:
  - Hardened `writeQueue.ts`, `atomicSaveReceipt.ts`, `saveError.ts`, `watcher.ts`, `assetsRenameService.ts`, and `encryptedSaveHelper.ts` with lifecycle-owned write generations/floors, `opSeq` ordering across Save As/rename/move, cross-window commit and encryption session isolation, and serialized asset relocation rewrites.
  - Protected lossless Local History restores (`localHistoryService.ts`) with EOL/BOM preservation and lazy fail-closed `ced` encoding detection.
- **Silent tab open/drop swallows & pure empty anchor hiding (PR #659)**:
  - Prevented silent file open/drop drops across dual entries (`windowManager.ts`, `windows/editor.ts`, `store/editor.ts`, `editor.vue`) by adding stale opened-file recovery (`mt::reopen-missing-tab`), case-variant path matching, multi-window target selection, and pending queue selection intent.
  - Hid pure empty HTML anchor tags (such as `<a id="..."></a>`) in WYSIWYG mode (`blockSyntax.css`, `InkivayaHostAdapter.ts`) while hardening anchor offset mapping and reveal guards.
- **EPUB parser infinite loops & ATX heading consistency (PR #654)**:
  - Fixed termination bugs in `bookEpubService.ts` on unpaired backticks and empty ATX headings, and unified `parseAtxHeading` parsing across `bookMergeService.ts` and built-in EPUB nav, title, and body anchor generation.
- **macOS in-app update rollback preservation (PR #655)**:
  - Updated `MacInAppUpdater.ts` to await the detached apply helper's `spawn` event before `unref`, verify the target path is unoccupied before restoring the backup bundle, and keep rollback backups intact until `open -n` relaunch succeeds.

---

### 中文（简体中文）

**破坏性变更**

- **无**：现有 Markdown 文件、`preferences.json` 与 V1 会话恢复状态均无需手工迁移（Session V2 自动从 V1 迁移）。

**新增与变更**

- **解耦 Session V2 会话清单与单文档草稿持久化（PR #660）**：
  - 通过 `SessionManifestStore`、`DraftStore`、`quitDrainCoordinator.ts` 与 `src/main/ipc/sessionV2.ts`，将窗口会话元数据（`editorStates/v2/sessions/<windowId>.json`）与单文档未保存草稿（`editorStates/v2/drafts/<windowId>/<docId>.json`）拆分解耦，消除整窗草稿重写卡顿并降低旧写入冲突。
  - 提供平滑 V1→V2 迁移（`recoveryMigration.ts`、`restorePlan.ts`），支持单条损坏隔离、跨窗口复合恢复键及 Windows NTFS 目录级大小写敏感缓存（`pathCaseSensitivity.ts`）。
  - 加固单调世代锁、`unscopedCancelEpoch` 异步取消防护、按窗 drain 隔离、非粘性 `skippedEncryptedIds`、加密文档零明文落盘、热退出恢复语义及多窗合并时主窗口 `retainedDraftIds` 隔离。
- **保存冲突与资源重命名恢复界面（PR #656）**：
  - 新增 `SaveConflictCloseGuardModal.vue`、`SaveFailureRecoveryModal.vue`、`AssetsRenameConcurrentToast.vue`、`AssetsRenameRecoveryModal.vue` 并完善 `HistoryDiffDialog.vue`，补齐 `mt::observe-document-version` IPC 白名单与 10 种语言文案。

**修复**

- **写入顺序保护与本地历史无损恢复（PR #656）**：
  - 加固 `writeQueue.ts`、`atomicSaveReceipt.ts`、`saveError.ts`、`watcher.ts`、`assetsRenameService.ts` 与 `encryptedSaveHelper.ts`，落实生命周期写入世代/底线、另存为/重命名/移动的 `opSeq` 顺序校验、跨窗口提交与加密会话隔离以及资源引用串行重写。
  - 保护 `localHistoryService.ts` 无损恢复（EOL/BOM 保持，并将 `ced` 编码检测改为懒加载且失败安全）。
- **防止打开/拖放静默丢弃并隐藏纯空锚点标签（PR #659）**：
  - 修复双入口（`windowManager.ts`、`windows/editor.ts`、`store/editor.ts`、`editor.vue`）静默吞掉打开/拖放请求的问题，补齐过期 `_openedFiles` 恢复（`mt::reopen-missing-tab`）、大小写变体路径匹配、多窗目标选择及待处理队列选中意图。
  - 在所见即所得模式下隐藏纯空 HTML 锚点标签（如 `<a id="..."></a>`，`blockSyntax.css`、`InkivayaHostAdapter.ts`），并加固锚点偏移映射与显露保护。
- **修复 EPUB 解析死循环并统一 ATX 标题解析（PR #654）**：
  - 修复 `bookEpubService.ts` 在未配对反引号与空 ATX 标题下的死循环问题，并在 `bookMergeService.ts` 与内置 EPUB 目录/标题/正文锚点生成间统一 `parseAtxHeading`。
- **保留 macOS 应用内更新回退备份直至重启成功（PR #655）**：
  - 更新 `MacInAppUpdater.ts`，在 `unref` 前等待分离辅助进程的 `spawn` 事件，回滚前校验目标路径未被占用，并仅在 `open -n` 重启成功后清理暂存目录，失败时保留回退备份。

---

## [0.17.1] - 2026-12-25

Hotfix release fixing macOS in-app delta updates when Electron's ASAR-patched `node:fs` treats `app.asar` as a virtual directory (`PR #652`).

### English

**Fixed**

- **macOS in-app delta updater `original-fs` fix (PR #652)**:
  - **Prevented ASAR traversal during macOS delta update verification, hashing, copying, and cleanup**: Added and exported `getRawFsModule()` in `packages/desktop/src/main/update/MacDeltaUpdater.ts` to prefer Electron's built-in `original-fs` (via `process.getBuiltinModule('original-fs')` when `promises.lstat` is available) and fall back to `node:fs` outside Electron.
  - Updated `hashFile`, `walkSortedEntries`, `inspectDeltaZipEntries`, `cloneTargetAppBundle`, and `tryPrepareMacDeltaUpdate` in `MacDeltaUpdater.ts`, plus `prepareUpdate`, `cancel`, `applyAndRelaunch`, `cleanupPrepared`, `downloadAndHash` (`createWriteStream`), and `verifyStagedAppBundle` in `MacInAppUpdater.ts`, to use `getRawFsModule()`.
  - **Regression test hardening**: Added unit and headless Electron regression tests in `packages/desktop/test/unit/specs/bl045-mac-inapp-updater.spec.ts` covering `original-fs` preference and real `app.asar` delta preparation.
- **Effective scope**: Clients currently running `v0.17.0` still execute the pre-fix updater when moving to `v0.17.1`; this fix takes effect when upgrading from `v0.17.1` to subsequent releases.

---

### 中文（简体中文）

**修复**

- **修复 macOS 应用内增量更新误遍历 `app.asar` 的问题（PR #652）**：
  - **避免 ASAR 虚拟目录干扰校验、哈希、复制与清理**：在 `packages/desktop/src/main/update/MacDeltaUpdater.ts` 中新增并导出 `getRawFsModule()`，优先通过 `process.getBuiltinModule('original-fs')`（校验 `promises.lstat` 可用）获取 Electron 内置 `original-fs`，在非 Electron 环境回退至 `node:fs`。
  - 将 `MacDeltaUpdater.ts` 中的 `hashFile`、`walkSortedEntries`、`inspectDeltaZipEntries`、`cloneTargetAppBundle`、`tryPrepareMacDeltaUpdate` 以及 `MacInAppUpdater.ts` 中的 `prepareUpdate`、`cancel`、`applyAndRelaunch`、`cleanupPrepared`、`downloadAndHash`（`createWriteStream`）、`verifyStagedAppBundle` 全部切换至 `getRawFsModule()`，移除 `MacInAppUpdater.ts` 对 `node:fs` 的直接导入。
  - **回归测试加固**：在 `packages/desktop/test/unit/specs/bl045-mac-inapp-updater.spec.ts` 中新增 2 项回归测试，分别验证 `original-fs` 优先调用与无头 Electron 下真实 `app.asar` 的增量更新准备流程。
- **生效范围**：当前运行 `v0.17.0` 的客户端升级至 `v0.17.1` 时仍使用修复前更新器；本次修复在从 `v0.17.1` 升级到后续版本时生效。

---

## [0.17.0] - 2026-12-25

Hot Exit, Bulk Heading Shift, Smart Auto-Replace, Strict Double-Tilde Strikethrough, Multi-Token Fuzzy Search, Notion Export Cleanup, Adaptive Mermaid Themes, Non-Exploding Link Hover Card & R1–R5 + v0.17 R1–R3 Hardening — release preparation based on `develop@19f8a140`.

### English

**Breaking Changes**

- **None**: All opt-in v0.17.0 preferences (`hotExitEnabled`, `strictDoubleTildeStrikethrough`, `autoReplaceEnabled`) default to `false`. Existing Markdown files and user `preferences.json` require no manual migration.

**Added**

- **Hot Exit with optional scratch directory (`BL-134`, PR #634)**: Keeps unsaved drafts and dirty changes in internal recovery storage on exit without blocking save prompts when `hotExitEnabled` is turned on (default `false`). Optional `hotExitScratchDirectory` (default `""`) saves untitled drafts as Markdown files on exit. To prevent plaintext writes, unsaved encrypted documents still prompt for save confirmation on exit.
- **Bulk heading shift (`BL-135`, PR #634)**: Promote or demote heading levels across a selection or the entire document from the Outline (TOC) context menu or Command Palette (`paragraph.bulk-shift-headings`; no default shortcut) in both WYSIWYG and Source Code modes.
- **Multi-token unordered fuzzy search (`BL-140`, PR #635)**: Matches multiple whitespace-separated tokens regardless of order across **Quick Open** and inline link autocomplete.
- **Notion export cleanup preset (`BL-138`, PR #635)**: Added the **Clean Notion Export** entry and **Notion Export Cleanup** batch-refactor preset (requires an open workspace folder; strips Notion hex ID suffixes and repairs links/paths).
- **Strict double-tilde strikethrough toggle (`BL-139`, PR #637)**: Added `strictDoubleTildeStrikethrough` (default `false`). When enabled, only `~~...~~` renders as strikethrough and single tildes (`~...~`) stay plain text across editing and export.
- **Smart typography auto-replace while typing (`BL-137`, PR #637)**: Added `autoReplaceEnabled` (default `false`) with built-in presets `autoReplaceEnabledPresets` (default `["dash", "arrow", "notEqual", "ellipsis", "smartQuotes"]`) and custom rules (`customAutoReplaceRules`, default `[]`). Both built-in presets and custom rules trigger on **Space** in **WYSIWYG mode only**, skip code, math, frontmatter, and URLs, and revert cleanly with a single Undo.

**Changed**

- **Mermaid three-theme adaptive palette & export consistency (`BL-141`, PR #636)**: Mermaid diagrams now adapt across `light`, `dark`, and `paper` appearances through a shared serial renderer (`mermaidTheme.ts`) for consistent output across editor preview, HTML, PDF, and Book exports.
- **Non-exploding WYSIWYG link hover card & cross-syntax selection guard (`BL-136`, PR #632)**: Improved inline link hover editing so inspecting links no longer expands raw Markdown unexpectedly, and hardened cross-syntax selection guards.
- **Shared modal and drawer primitives (`TD-019 PR 3A-2`, PR #633)**: Migrated 10 P0 modals and 2 drawers to the shared `<InkModal>` and `<InkDrawer>` base components.
- **Preferences & 10-locale parity cleanup (PR #648)**: Hidden 11 inactive legacy preferences from the settings UI (retaining their keys in `schema.json` and `preference.json` for backward compatibility), removed the resulting empty **Lists** and **Compatibility** groups, annotated `tabSize` as **Source Code mode only**, synced all 10 source locale JSON files with `en.json`, and added `scripts/sync-locales-min.mjs` to generate and verify `*.min.json` bundles.

**Fixed & Security**

- **Desktop `webSecurity: true` & `inkiva-media://` local media protocol (PR #650)**: Enabled `webSecurity: true` in desktop `BrowserWindow` configs; introduced the `inkiva-media://local` custom protocol (`localMediaProtocol.ts`, `localPathBoundary.ts`, `localMediaUrl.ts` — `50 MB` cap, CORS enabled, single-decode path handling, MIME allowlist, sensitive-path and allowed-root boundary checks) and wired it through DOMPurify, image tools, lightbox, slideshow, `liveLinks`, and `normalizeSourceIdentityUrl` for PDF/image identity; added `unsupported-params` encryption error mapping and aligned unit/E2E tests.
- **v0.17.0 R1–R3 security, IPC, encryption, Hot Exit & MCP hardening (PR #640, #644, #645, #646)**:
  - **PR #640 (R1 Stream A)**: Deferred `documentEncryptionSessions.clearAll()` from `before-quit` to `will-quit`; blocked encrypted documents on AI/MCP live-tab fast paths and batch exports; enforced save confirmation for unsaved encrypted tabs under Hot Exit, persisted buffers before scratch flushes, and guarded revision/secondary-recovery races; hardened `shell.open-path`, `openOutputDir`, read-only `fs` IPC, atomic keybinding validation, `bridgeDispatcher` `fileMutex`/stream abort, Git `HEAD` rewatch/process-group kill/stderr cap, kernel async `provide()`, and `longImageExport` timeouts; registered bulk heading shift in platform keybinding tables; hardened `MacDeltaUpdater`, `languagetool`, `webClipper`, and `MediaDimensionCache`; aligned `mcp` `serverInfo.version` and `packaging/scoop/inkiva.json` to `0.17.0`.
  - **PR #644 (R2 Stream A)**: Consolidated `isValidAbsolutePath` checks across `mt::shell::show-item` and `mt::shell::open-path`, added link-destination encoding/null-byte guards and `realpath` executable checks (including symlink targets) in `mt::format-link-click`, and upgraded R2 behavior tests.
  - **PR #645 (R3-B1 Stream B)**: Added a ReDoS-safe regex scanner in `batchReplaceEngine.ts`; hardened cross-platform case handling (`batchExportService.ts`, Windows `inkivaIgnore.ts`), trusted-root equality guards (`assetsRename.ts`, `linkRefactor.ts`, `templatesService.ts`), `5 MB` cap and destroyed-listener dedup (`citation.ts`), balanced-paren link/image parsing (`bookEpubService.ts`), `ripgrep`, `editorBufferStore`, `shortcutHandler`, and `preferences`; removed `snabbdom` (`pnpm-lock.yaml` synced); updated `schema.json` defaults (`fileSortBy: "created"`, `wrapCodeBlocks: false`, `codeBlockLineNumbers: false`, added `treePathExcludePatterns`) and `preference.json` (`katexMacros`); localized editor float/image/diagram/code-picker overlays.
  - **PR #646 (R3-B1 Stream A)**: Enforced explicit `ALLOWED_INVOKE_CHANNELS` / `ALLOWED_SEND_CHANNELS` / `ALLOWED_SYNC_CHANNELS` allowlists in `preload/index.ts`; hardened `fs.ts` (sensitive paths, symlink targets, boundary roots, blocking generic IPC writes to encrypted docs), `cssSnippets.ts` (symlink/escape rejection), `cmd.ts` (command allowlist `pandoc`/`picgo`/`piclist`/`typst`), `git.ts` (authorized workspace root checks), `uploader.ts` (authorized CLI commands & `1.5 s` `SIGKILL` grace), `picgoApp.ts` (`1 MB` response cap), `documentEncryptionFormat.ts`/`documentEncryption.ts` (`64 MB` `scrypt` memory cap, compact envelope validation, `64 KB` leading-skip prefix scan), `encryptionSessionStore.ts` (bounded `realpath` cache), `watcher.ts` baseline race, `dataCenter`, `export-renderer` protocol-relative URL sanitizer, `@inkiva/inkivaya` UTF-8 stepping and ReDoS/Unicode-word-boundary `bufferSearch.ts` guards, and bounded MCP file scanning (`MAX_SCAN_DEPTH = 32`, `MAX_SCAN_FILES = 20_000`).
- **v0.17.0 R1–R3 UI contrast, accessibility, IME, Notion refactor, kernel & export hardening (PR #639, #641, #642, #643, #647)**:
  - **PR #639 (R1 Stream C)**: Reconciled snapshot manifest renames on mid-flight `IO_ERROR` in `batchRefactorService.ts` and refined `BatchRefactorDialog.vue`; added `--color-danger-solid`, `--color-danger-solid-hover`, and `--z-toast` design tokens; refined `InkModal`, `InkDrawer`, and `useFocusTrap`; updated `whatsNewState.ts`, 10 locale JSONs, and end-user docs.
  - **PR #641 (R1 Stream B)**: Hardened `@inkiva/inkivaya` `autoReplace.ts`, `delimiterStack.ts`, `inlineScanner.ts`, `executor.ts`, and `editorView.ts`; added `;;;` frontmatter delimiter support in `headingShift.ts`; hardened `inkivayaFloatTools.ts`, `diagramNodeViewPlugin.ts`, `workspaceSearch.ts`, and `inlineLinkAutocomplete.ts`; propagated `strictDoubleTildeStrikethrough` across copy/publish and export entries, and sanitized/instance-scoped Mermaid SVG IDs in `inkivayaExportEnhance.ts`.
  - **PR #642 (R2 Stream C)**: Tightened WCAG AA contrast tokens (`design-tokens.css`, `index.css`, `exportCenter.css`, `key-input-dialog.vue`), refined `ContextBundleDrawer`, `editorWithTabs`, `inkivayaExportEnhance.ts`, and `whatsNewState.ts`, and aligned `en.json`/`zh-CN.json` and end-user docs.
  - **PR #643 (R2 Stream B)**: Reversed rollback renames and applied compound renames cumulatively in `viewMorph.ts`/`batchRefactorService.ts`, added IME `isComposing`/`keyCode === 229` Escape guards in `InkDrawer.vue` and `useFocusTrap.ts`, treated `isLocked` documents as read-only in `toc.vue`, and fixed case-insensitive Windows root prefix stripping in `workspaceSearch.ts`.
  - **PR #647 (R3-B1 Stream C)**: Added shared `inputGuards.ts` (`isImeComposing`, `hasVisibleModalDialog`, `validateSearchRegex`, `replaceSourceImageById`), `prefers-reduced-motion: reduce` support in `editorBase.css`, search Escape/visibility and `aria-hidden` fixes in `search/index.vue`, contrast/a11y/IME polish across overlays, dialogs, drawers, sidebars, and `AiReviewOverlay.vue`, source-mode image capture fixes, and a refreshed Linux `toast-linux.png` visual baseline.
- **Test-suite stability & behavioral coverage (PR #649, developer-facing)**: Upgraded 6 source-regex unit specs (`bl057-remote-image-guard`, `m1-in-app-updater`, `m2-gfm-preferences-tokens`, `m4b-batch-replace-ui`, `sidebar-sync-and-source-replace`, `split-sync-table-fit`) to behavioral tests and de-flaked 3 E2E specs (`collapse-core`, `crash-range-offset`, `parity-source-undo-saved`).

- **R1–R5 security, data-integrity, and stability hardening (PR #601–#631)**:
  - **macOS `EditContext` Chinese IME P0 (PR #624)**: Fixed preedit rendering, caret placement, and candidate bounds for Chinese IME input on macOS; follow-up IME commit and selection sync fixes landed in PR #621 and #605.
  - **Encrypted document isolation (PR #608, #613, #618, #620, #623, #628)**: Deferred encrypted session path updates and ciphertext watcher comparisons, filtered encrypted envelopes from MCP/CLI search, token counts, and direct reads, blocked encrypted bridge access, and hardened symlink and LanguageTool guards.
  - **IPC, filesystem, SSRF, web clipper, and updater boundaries (PR #619, #627)**: Removed PicGo `exec` command injection, allowlisted EPUB link schemes, enforced Base64 magic bytes, and hardened IPC filesystem checks, SSRF protections, web clipper handling, and updater boundaries.
  - **Save queue, recovery, and store durability (PR #601, #603, #606, #611, #615, #631)**: Flushed buffer state before window close, fixed close-confirm discard/save edges, scoped write queue revisions per tab, guarded external reload races, prevented empty buffer writes and corrupt snapshots, and hardened keybinding atomic save, save-all flush, image `src` schemes, and store guards.
  - **Editor, export, Git watcher, and core runtime fixes (PR #602, #604, #607, #609, #610, #612, #614, #616, #617, #622, #625, #626, #629, #630)**: Fixed grouped block `.mu-active`, HTML preview visibility, fold-jump focus and table caret sync, table pastes and escaped pipes, inline formatting and list keys, export angle-bracket/fence/asset-path handling, slideshow sanitization, TOML escaping, cross-chunk `wholeWord` and zero-width regex parity, fence info backticks and height re-estimation, HEAD watcher/symlink and `.inkivaignore` guards, and kernel/CLI/perf-monitor lifecycle bounds.

**Distribution & Honesty Notes**

- **Unsigned desktop builds**: Release installers are currently unsigned. Verify downloads against `SHA256SUMS.txt`. On macOS, if Gatekeeper blocks first launch, run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` after verifying the checksum.
- **Release status**: This entry is prepared on `develop` for the `v0.17.0` release-prep PR; no `v0.17.0` tag or GitHub Release has been published yet. No unscheduled future version numbers are claimed.

---

### 中文（简体中文）

**破坏性变更**

- **无（None）**：`v0.17.0` 新增的可选偏好项（`hotExitEnabled`、`strictDoubleTildeStrikethrough`、`autoReplaceEnabled`）默认均为 `false`。现有 Markdown 文件与用户 `preferences.json` 无需任何手动迁移。

**新增**

- **Hot Exit 热退出与可选草稿目录（`BL-134`，PR #634）**：开启 `hotExitEnabled`（默认 `false`）后，退出时将未保存草稿与未落盘修改保留在内部恢复存储中且不再弹出保存提示；可选设置 `hotExitScratchDirectory`（默认 `""`），在退出时将未命名草稿另存为 Markdown 文件。为防止明文落盘，未保存的加密文档在退出时仍会弹出保存确认。
- **批量标题升降级（`BL-135`，PR #634）**：在所见即所得与源码模式下，支持通过大纲（TOC）右键菜单或命令面板（`paragraph.bulk-shift-headings`，无默认快捷键）对选区或全文批量升降级标题。
- **多词无序模糊搜索（`BL-140`，PR #635）**：**快速打开（Quick Open）**与行内链接补全支持多个空格分词的无序模糊匹配。
- **Notion 导出清理预设（`BL-138`，PR #635）**：新增**清理 Notion 导出**入口及**Notion 导出清理**批量重构预设（需先打开工作区文件夹，可自动去除 Notion 编号后缀并修复链接与图片路径）。
- **仅双波浪号删除线开关（`BL-139`，PR #637）**：新增 `strictDoubleTildeStrikethrough`（默认 `false`）。开启后仅 `~~...~~` 渲染为删除线，单波浪号 `~...~` 在编辑与导出中均保持纯文本。
- **输入态智能符号自动替换（`BL-137`，PR #637）**：新增 `autoReplaceEnabled`（默认 `false`）、内置预设 `autoReplaceEnabledPresets`（默认 `["dash", "arrow", "notEqual", "ellipsis", "smartQuotes"]`）及自定义规则 `customAutoReplaceRules`（默认 `[]`）。内置预设与自定义规则均需按**空格**触发且仅限**所见即所得（WYSIWYG）模式**，自动跳过代码块、公式、Frontmatter 与 URL，按一次撤销即可还原原符号。

**变更**

- **Mermaid 三主题自适应配色与导出一致性（`BL-141`，PR #636）**：Mermaid 图表通过共享串行渲染器（`mermaidTheme.ts`）随 `light`、`dark`、`paper` 三种主题自适应配色，并保持编辑器预览、HTML、PDF 与成书导出一致。
- **所见即所得防炸开链接悬停卡与跨语法选区防误触（`BL-136`，PR #632）**：优化行内链接悬停交互以避免查看/悬停时意外展开原始 Markdown，并加固跨语法选区防误触守卫。
- **弹窗与抽屉底座迁移（`TD-019 PR 3A-2`，PR #633）**：将 10 个 P0 弹窗与 2 个抽屉迁移至统一的 `<InkModal>` / `<InkDrawer>` 底座组件。
- **偏好设置收敛与 10 国语言包全量同步（PR #648）**：从设置页 UI 隐藏 11 个无效历史残留开关（保留 `schema.json` 与 `preference.json` 键定义以确保老配置零报错兼容），移除空出的 **Lists** 与 **Compatibility** 分组，为 `tabSize` 标注「仅源码模式生效」，补齐全部 10 国语言包缺失键并新增 `scripts/sync-locales-min.mjs` 生成与校验 `*.min.json`。

**修复与安全**

- **桌面端启用 `webSecurity: true` 与 `inkiva-media://` 本地媒体安全协议（PR #650）**：在桌面端 `BrowserWindow` 配置中启用 `webSecurity: true`；新增 `inkiva-media://local` 自定义协议（`localMediaProtocol.ts`、`localPathBoundary.ts`、`localMediaUrl.ts`：`50 MB` 上限、CORS 放行、单次解码路径解析、MIME 白名单、敏感路径与允许根目录边界校验），并接入 DOMPurify、图片工具、灯箱、幻灯片、`liveLinks` 以及 PDF/图片身份归一化（`normalizeSourceIdentityUrl`）；新增 `unsupported-params` 加密错误映射并对齐单测/E2E。
- **v0.17.0 R1–R3 安全、IPC、加密、Hot Exit 与 MCP 加固（PR #640、#644、#645、#646）**：
  - **PR #640（R1 Stream A）**：将 `documentEncryptionSessions.clearAll()` 从 `before-quit` 延后至 `will-quit`；在 AI/MCP 实时标签快路径及批量导出中拦截加密文档；Hot Exit 下强制未保存加密标签弹出保存确认，在草稿落盘前刷新缓冲并防护修订号/副恢复文件竞态；加固 `shell.open-path`、`openOutputDir`、只读 `fs` IPC、快捷键原子校验、`bridgeDispatcher` `fileMutex`/流中止、Git `HEAD` 重监听/进程组强杀/stderr 上限、内核异步 `provide()` 及 `longImageExport` 超时；在三平台快捷键表注册批量标题升降级；加固 `MacDeltaUpdater`、`languagetool`、`webClipper`、`MediaDimensionCache`；将 `mcp` `serverInfo.version` 与 `packaging/scoop/inkiva.json` 对齐至 `0.17.0`。
  - **PR #644（R2 Stream A）**：统一抽取 `isValidAbsolutePath` 校验覆盖 `mt::shell::show-item` 与 `mt::shell::open-path`，在 `mt::format-link-click` 补齐空路径/空字节/编码守卫与含符号链接目标的 `realpath` 可执行文件检查，并升级 R2 行为测试。
  - **PR #645（R3-B1 Stream B）**：在 `batchReplaceEngine.ts` 新增防 ReDoS 正则扫描器；加固跨平台大小写与边界（`batchExportService.ts`、Windows `inkivaIgnore.ts`、`assetsRename.ts`、`linkRefactor.ts`、`templatesService.ts` 受信任根目录相等性校验）、`citation.ts`（`5 MB` 上限与 `destroyed` 监听去重）、`bookEpubService.ts`（含平衡括号的链接/图片解析）、`ripgrep`、`editorBufferStore`、`shortcutHandler` 与 `preferences`；移除 `snabbdom` 并同步 `pnpm-lock.yaml`；更新 `schema.json` 默认值（`fileSortBy: "created"`、`wrapCodeBlocks: false`、`codeBlockLineNumbers: false`、新增 `treePathExcludePatterns`）及 `preference.json`（`katexMacros`）；补齐编辑器浮动/图片/图表/语言选择器浮层国际化。
  - **PR #646（R3-B1 Stream A）**：在 `preload/index.ts` 落地 `ALLOWED_INVOKE_CHANNELS` / `ALLOWED_SEND_CHANNELS` / `ALLOWED_SYNC_CHANNELS` 显式白名单；加固 `fs.ts`（敏感路径、符号链接目标、根目录边界、拦截通用 IPC 修改加密文档）、`cssSnippets.ts`（拒绝符号链接/越界）、`cmd.ts`（`pandoc`/`picgo`/`piclist`/`typst` 白名单）、`git.ts`（工作区授权目录校验）、`uploader.ts`（授权 CLI 命令与 `1.5 s` `SIGKILL` 宽限期）、`picgoApp.ts`（`1 MB` 响应上限）、`documentEncryptionFormat.ts`/`documentEncryption.ts`（`64 MB` `scrypt` 内存上限、紧凑信封校验、`64 KB` 前导跳过扫描）、`encryptionSessionStore.ts`（有界 `realpath` 缓存）、`watcher.ts` 基线竞态、`dataCenter`、`export-renderer` 协议相对 URL 清洗、`@inkiva/inkivaya` UTF-8 步进及 `bufferSearch.ts` 防 ReDoS/Unicode 词边界守卫，以及 MCP 文件扫描上限（`MAX_SCAN_DEPTH = 32`、`MAX_SCAN_FILES = 20_000`）。
- **v0.17.0 R1–R3 UI 对比度、无障碍、IME、Notion 重构、内核与导出加固（PR #639、#641、#642、#643、#647）**：
  - **PR #639（R1 Stream C）**：在 `batchRefactorService.ts` 修复中途 `IO_ERROR` 时的快照清单重命名对账并优化 `BatchRefactorDialog.vue`；新增 `--color-danger-solid`、`--color-danger-solid-hover`、`--z-toast` 设计令牌；优化 `InkModal`、`InkDrawer`、`useFocusTrap`；更新 `whatsNewState.ts`、10 国语言包与用户文档。
  - **PR #641（R1 Stream B）**：加固 `@inkiva/inkivaya` 的 `autoReplace.ts`、`delimiterStack.ts`、`inlineScanner.ts`、`executor.ts` 与 `editorView.ts`；`headingShift.ts` 新增 `;;;` Frontmatter 定界符；加固 `inkivayaFloatTools.ts`、`diagramNodeViewPlugin.ts`、`workspaceSearch.ts` 与 `inlineLinkAutocomplete.ts`；将 `strictDoubleTildeStrikethrough` 传播至复制/发布及各导出入口，并在 `inkivayaExportEnhance.ts` 对 Mermaid SVG 执行 DOMPurify 清洗与按实例作用域隔离 ID。
  - **PR #642（R2 Stream C）**：收紧 WCAG AA 对比度令牌（`design-tokens.css`、`index.css`、`exportCenter.css`、`key-input-dialog.vue`），优化 `ContextBundleDrawer`、`editorWithTabs`、`inkivayaExportEnhance.ts` 与 `whatsNewState.ts`，并同步 `en.json`/`zh-CN.json` 与用户文档。
  - **PR #643（R2 Stream B）**：在 `viewMorph.ts`/`batchRefactorService.ts` 改为逆序回滚重命名与复合重命名累加应用；在 `InkDrawer.vue` 与 `useFocusTrap.ts` 补齐 IME `isComposing`/`keyCode === 229` 的 Escape 守卫；在 `toc.vue` 将 `isLocked` 文档视为只读；修复 `workspaceSearch.ts` 的 Windows 大小写不敏感根路径前缀剥离。
  - **PR #647（R3-B1 Stream C）**：新增共享 `inputGuards.ts`（`isImeComposing`、`hasVisibleModalDialog`、`validateSearchRegex`、`replaceSourceImageById`），在 `editorBase.css` 补齐 `prefers-reduced-motion: reduce` 支持，修复 `search/index.vue` 的 Escape/可见性与 `aria-hidden`，完成多处浮层/弹窗/抽屉/侧栏与 `AiReviewOverlay.vue` 的对比度/无障碍/IME 加固、源码模式图片捕获修复及 Linux `toast-linux.png` 视觉基线刷新。
- **测试套件稳定性与行为化覆盖（PR #649，面向开发者）**：将 6 份源码正则单测（`bl057-remote-image-guard`、`m1-in-app-updater`、`m2-gfm-preferences-tokens`、`m4b-batch-replace-ui`、`sidebar-sync-and-source-replace`、`split-sync-table-fit`）升级为行为测试，并对 3 份高抖动 E2E 用例（`collapse-core`、`crash-range-offset`、`parity-source-undo-saved`）去抖动。

- **R1–R5 安全、数据完整性与稳定性加固（PR #601–#631）**：
  - **macOS `EditContext` 中文输入法 P0（PR #624）**：修复 macOS 中文 IME 预编辑、光标定位与候选框边界问题；后续提交态选区替换与同步修复见 PR #621、#605。
  - **加密文档隔离（PR #608、#613、#618、#620、#623、#628）**：延期更新加密会话路径并对比密文变更，在 MCP/CLI 搜索、token 计数与直读中过滤加密信封，阻断加密文档桥接访问，并加固符号链接与 LanguageTool 边界检查。
  - **IPC、文件系统、SSRF、网页剪藏与更新器边界（PR #619、#627）**：消除 PicGo `exec` 命令注入，对 EPUB 链接协议启用白名单，校验 Base64 图片魔数，并加固 IPC 文件系统、SSRF、网页剪藏与更新器安全边界。
  - **保存队列、恢复存储与设置持久化（PR #601、#603、#606、#611、#615、#631）**：关闭窗口前刷盘缓冲状态，修复关闭确认丢弃/保存边界，按标签隔离写队列修订号，拦截外部重载竞态，避免空缓冲写入与损坏快照，并加固快捷键原子保存、全部保存刷盘、图片 `src` 协议与存储守卫。
  - **编辑内核、导出、Git 监听与核心运行时修复（PR #602、#604、#607、#609、#610、#612、#614、#616、#617、#622、#625、#626、#629、#630）**：修复分组块 `.mu-active`、HTML 预览可见性、折叠跳转焦点与表格光标同步、表格粘贴与转义竖线、行内格式与列表快捷键、导出尖括号/围栏/资源路径处理、幻灯片 HTML 清洗、TOML 转义、跨块 `wholeWord` 与零宽正则一致性、围栏反引号与高度重估、Git HEAD 监听/符号链接/`.inkivaignore` 守卫以及内核/CLI/性能监控生命周期边界。

**分发与诚实说明**

- **未签名构建说明**：当前发布安装包未进行代码签名。下载后请核对 `SHA256SUMS.txt`；在 macOS 上若首次启动被 Gatekeeper 拦截，请在校验哈希无误后执行 `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app`。
- **发版状态说明**：本条目随 `v0.17.0` 发版准备 PR 提交至 `develop`，尚未打 `v0.17.0` tag 或发布 GitHub Release；不包含任何未规划的后续版本号。

---

## [0.16.0] - 2026-12-23

Inkivaya Sole Editor Kernel, Performance Leap, Zero-Jank Media, Lazy Zero-Load Plugins, macOS Delta v2 & Visual/A11y/Diagram Polish — Unified `v0.16.0` release consolidating the previous `0.16.0`/`0.16.1` candidates and post-candidate desktop fixes through `develop@41b0a495`.

### English

**Breaking Changes & Kernel Transition**

- **`@inkiva/inkivaya` is now the sole WYSIWYG editor kernel; `@muyajs/core` is retired (`M4 Task #5`–`#6`, PR #547, #551, #552)**:
  - **PR #547 (`0679d8ff`)**: Switched the default WYSIWYG editor kernel in `packages/desktop/src/renderer/src/editor/kernelSwitch.ts` from `muya` to `inkivaya`.
  - **PR #551 (`1a258991`)**: Decoupled desktop runtime, config, self-hosted fonts/editor CSS (`blockSyntax.css`, `inlineSyntax.css`, `prismjs/light.theme.css`), `wordCount.ts`, and unit/E2E tests from `@muyajs/core` (`Task #6 Phase 1`).
  - **PR #552 (`ce343e8d`)**: Retired `packages/muya` (`@muyajs/core`), `MuyaHostAdapter.ts`, and the `muya-*.yml` GitHub Actions workflows, and migrated `git-fidelity-corpus` fixtures (`Task #6 Phase 2`). Restored `@types/prismjs` and removed redundant cold-switch collapse sync, layout reads, and table scans during virtual scroll.
  - **Migration note**: The temporary `INKIVA_KERNEL=muya` rollback flag and `@muyajs/core` workspace package are no longer present after PR #552. Existing Markdown files and user `preferences.json` require no manual migration.

**Performance**

- **Kernel algorithm fast wins (`PR #566`, `233ddafe`)**:
  - Replaced whole-array `O(M log M)` search hit sorting when `priorityByteRange` is provided with binary-search partitioning (`O(M)`), culled offscreen highlight scans, and eliminated `O(N²)` emphasis splicing in `@inkiva/inkivaya` (reported `146×–283×` microbenchmark speedups in PR/benchmark scope).
- **B-Tree block index & incremental outline patching (`PR #569`, `c295be35`)**:
  - Upgraded `BlockIndexTree` to a B-Tree and added `OutlineIndex.patchRange` for localized range updates during editing (`62×–109×` reported speedup; `1M` cold-tab index snapshot measured at `1.0886 MB`, under the `2 MB` hard gate).
- **First-screen CSS slimming & deferred main startup (`PR #567`, `1f4b68cf`)**:
  - Wrapped all Element Plus styles inside CSS Cascade Layer `@layer element-plus` (preserving native layers by setting `'cascade-layers': false` in `postcss-preset-env`) so unlayered dark-theme overrides in `index.css` always win regardless of async chunk order.
  - Slimmed renderer entry CSS from `241,785 B` (`236.12 KB` raw / `32.65 KB` gzip) to `93,879 B` (`91.68 KB` raw / `14.42 KB` gzip) (**`-61.2%` raw / `-55.8%` gzip**); retained only 4 core styles (`button`, `icon`, `input`, `tree`) in `main.ts` and moved imperative feedback styles and `printService.css` to lazy loaders.
  - Split main-process IPC into startup-essential core handlers and lazily loaded deferred handlers with lazy IPC proxies and a Promise readiness gate; deferred `MainBridgeRuntime.start()`, `UpdateManager` instantiation, dock/JumpList setup, and spellchecker listeners to `StartupPhaseCoordinator.onEditorInteractive`.
- **Zero-jank media & diagram placeholders with scroll-idle anchoring (`PR #568`, `3b558374`)**:
  - Added `MediaDimensionCache` with microsecond local header parsing (`<= 64 KB` reads for PNG, JPEG SOF0/SOF2, WebP VP8/VP8L/VP8X, GIF, SVG) and `remoteImageGuard`-gated remote `Range: bytes=0-4095` probes (stream-aborting `<= 32 KB` on `200 OK`, `1500 ms` timeout, concurrency cap `4`, persistent LRU `<= 2,000` entries / `< 512 KB`).
  - Wired four-layer remote image placeholders in `inkivayaImageTools.ts` (explicit dimensions, LRU hit, in-viewport deduplicated Range probe, and decode writeback) while keeping offscreen `data-image-lazy="pending"` images strictly zero-probe.
  - Added a renderer LRU diagram height cache (`1,000` entries, `64 px` width buckets, `fnv1a32` keys) in `diagramNodeViewPlugin.ts` keeping `firstScreenSyncRender === 0`, plus a `120 ms` scroll-idle debounce gate and atomic `deltaAbove` anchor compensation in `packages/inkivaya/src/view/editorView.ts`.
- **Zero-load lazy plugin registry (`PR #570`, `cc8ff6c0`)**:
  - Added `packages/kernel/src/lazyRegistry.ts` and `pluginHost.ts` so optional plugins carry zero startup load, auto-wake on first command/use, and dispose safely when idle (guarding active Citation / LanguageTool sessions and enforcing `idleDisposeMs > 0`).
- **Cold-open, typing, tab-switch, and virtual-scroll optimizations (`PR #543`–`#545`, `#551`, `#552`, `#559`)**:
  - Optimized cold-open geometry, scroll anchors, table row patching, IME selection, measured virtual block heights, and host typing hot paths (`PR #543`–`#545`).
  - Batched image geometry reads and filtered image/diagram `MutationObserver` callbacks (`PR #551`).
  - Eliminated redundant cold-switch collapse sync, layout reads, and container table scans during virtual scroll (`PR #552`).
  - Eliminated the G1 typing-latency regression by refactoring `syncTableOverflowFit` into batched read/write phases with `requestAnimationFrame` coalescing (`scheduleTableOverflowFit`, skipping redundant `content-change` calls when `tableObserver` is active) in `packages/desktop/src/renderer/src/editor/inkivayaTableTools.ts`, and caching `getComputedStyle(container).paddingTop` in `_cachedContainerPaddingTop` (invalidated on mount, option updates, unmount, and container resize) in `packages/inkivaya/src/view/editorView.ts` (`PR #559`, `97374313`).

**Added**

- **Zero-dependency `@inkiva/inkivaya` editor engine (`M0`–`M2`, PR #483–#494)**:
  - Built a zero-dependency, light-DOM incremental Markdown engine (`PieceTree`, `BlockIndexTree`, `FlatTokens`, `Fenwick`, `BufferSearch`, `Transaction`, `Snapshot`, `ViewportDomPool`, `PatchRenderer`) with the headless `@inkiva/export-renderer` package (`PR #488`).
  - Implemented CommonMark 0.31 / GFM 0.29 parsing, `EditContext`/IME composition lock, `CSS.highlights` styling, coalescing undo/redo, extension registry with NodeView lifecycle (`InkivayaPluginService`, `PR #492`), and incremental outline linking (`PR #493`).
- **M3 AI protocol bridge & structured write capabilities (PR #495–#508, #527–#528)**:
  - Landed frozen `aiBridge` protocol types (`v1.1-freeze-final`, `PR #495`), protocol executor with origin guard and Setext folding (`PR #497`), `0600` UDS/named-pipe `BridgeService` with `5+1` MCP write tools (`PR #498`), LiveTab IPC routing with `N-2` delete replay (`PR #500`), in-tab `AiReviewOverlay` (`PR #499`, `#501`, `#503`), undo-preserving replace/inline-format actions and symlink scope hardening (`PR #506`, `#508`), `UndoGroup` isolation and `AiStreamSlot` frame-perf gates (`PR #527`), and `StepMap` rebasing with undo metadata (`PR #528`).
- **Editor host parity, rich Markdown rendering & interactive tools (PR #515–#550, #586, #590–#593)**:
  - Added pure-DOM and host-tool parity for task-list checkboxes, fenced code blocks with Prism overlay (`inkivayaCodeHighlight.ts`), Typora-style auto-pair, nested lists/blockquotes, GFM tables with context menu/TSV paste (`inkivayaTableTools.ts`), safe HTML blocks, GFM alerts/callouts, footnotes, diagram host tools (`inkivayaDiagramTools.ts`), spellcheck wiring, virtualized TOC bounds (`tocOutline.ts`), export/clipboard parity with KaTeX `woff2` and soft breaks, self-hosted Open Sans fonts (`PR #546`), WYSIWYG heading/inline-code markers with `.mu-active` tracking (`PR #550`), and typewriter `paddingTop` virtualization offset (`PR #549`).
  - Added full-window document file drop overlay (`PR #586`, `72f7af04`), in-block code headers and searchable code/diagram language picker (`PR #590`, `79b5c721`), restored image toolbar/picker/uploader/resize bar (`PR #591`, `3f32b592`), text/symbol & block floating tools (`PR #592`, `f70e58dc`), and diagram preview toolbar, table chessboard, and column resize (`PR #593`, `db720d82`).

**Fixed**

- **macOS in-app delta updater schema v2 (`PR #553`, `24dea601`)**:
  - Upgraded `MacDeltaManifest` `schemaVersion` from `1` to `2` in `packages/desktop/src/main/update/MacDeltaUpdater.ts`, `scripts/buildMacDeltaArtifact.ts`, and `scripts/verifyUpdateArtifacts.ts`.
  - Added `Contents/Resources/app.asar.unpacked` to `ALLOWED_REPLACE_DIRS` / `ALLOWED_ZIP_DIRS` and removed the non-deterministic `unpackedManifestSha256` from `MacDeltaBaseFingerprint` (retaining `executableSha256` and `frameworkSha256`), fixing cross-build fallback to full packages.
  - **Upgrade path note**: Upgrading from `v0.15.1` to `v0.16.0` still downloads one final full package. Subsequent updates on the same Electron base reliably use delta packages.
- **Stale `hidden` and collapse markers on recycled virtualized DOM slots (`PR #559`, `97374313`)**:
  - Cleared lingering `hidden` attributes when recycling pooled DOM slots in `packages/inkivaya/src/view/domPool.ts`.
  - Added `clearStaleCollapsedMarkersFromRecords` in `packages/desktop/src/renderer/src/editor/InkivayaHostAdapter.ts` to clear stale `hidden` attributes, collapse markers, and non-blank `display: none` styles on newly added nodes observed by `MutationObserver` when no headings are collapsed.
- **Inkivaya rendering, scroll, split-sync, and overlay hardening (`PR #574`–`#589`)**:
  - Fixed collapsed-range virtual-scroll syncing and anchor jumps (`#575`), inline marker/rule/ordered-list rendering (`#576`), bidirectional source-line-anchor split sync and narrow table fit (`#577`), on-demand Prism highlighting & local images (`#578`), code-span isolation & lazy KaTeX (`#579`), nested task lists, safe inline HTML, outline stripping & CJK bold/footnote styles (`#580`), inline KaTeX clipping, links, kbd keycaps & callout icons (`#581`), scroll safety & fenced code pooling (`#582`, `#583`), context menus, intraword undo, footnote goto, slash menu, diagram zoom, image drop & table drag (`#584`, `#585`), Mermaid height/SVG LRU caching & scroll-restore cancellation (`#574`), wide-diagram white box & click-to-edit (`#587`), overlay adaptation & grouped block `.mu-active` preservation (`#588`), and Inkivaya bus event recovery (`#589`).
- **Real-device visual audit regressions & hard read-only guards (`PR #594`, `e3b25208`)**:
  - Resolved 7 visual audit regressions across overlays, lightbox, diagram toolbar clipping, dark border tokens, resize handle bounds, language deduplication, and themes, and enforced hard read-only guards across kernel and host sync.
- **Keyboard accessibility, dialog focus traps & Paper icon contrast (`PR #595`, `0f2d79cf`)**:
  - Stopped `Enter`/`Space`/`Tab`/`Backspace`/`Delete` inside `.mu-diagram-toolbar` from bleeding into editor prose so pressing `Enter` activates diagram toolbar buttons without inserting newlines or dirtying the tab.
  - Added `role="dialog"`, `aria-modal="true"`, readable `aria-label`, and `Tab`/`Shift+Tab` focus traps to image edit dialogs and link dual-input popovers (with `role="toolbar"` on hover link bars), plus `<label for>` + `aria-label` + visible focus rings on inputs.
  - Made link hover toolbar actions keyboard-focusable (`tabindex="0"`, `Enter`/`Space` activation) and increased Paper-theme icon contrast from `3.81:1` to `5.25:1`.
- **Unpackaged i18n local fallback (`PR #596`, `b81514b4`)**:
  - Added fallback loading from local `static/locales` when running unpackaged so localized strings resolve reliably outside packaged app bundles.
- **Diagram edit scroll jumps & overlapping preview toolbar (`PR #597`, `6c67a14b`)**:
  - Prevented scroll jumps while editing diagrams, hid overlapping preview toolbars during editing, reset diagram edit state on tab switch, and allowed empty diagram height sync.
- **Recycled diagram edit state across tab switches and reloads (`PR #598`, `41b0a495`)**:
  - Cleared recycled diagram edit state cleanly across tab switches and reloads in `domPool.ts` and `inkivayaDiagramTools.ts` to prevent stale editing state from leaking between documents.

**Changed & Performance Gates**

- **Post-M4 wrap-up test, fixture, and documentation gates (`PR #554`–`#557`)**:
  - **PR #555 (`914812d9`)**: Added `scripts/buildMacDeltaArtifact.test.ts` to `pnpm test:release` and isolated benchmark `crashDumps`.
  - **PR #554 (`14c2ea16`)**: Decoupled `packages/inkivaya/test/spec/commonmark-gfm.spec.ts` from `packages/muya` with non-zero exact-count assertions (`652` CommonMark / `672` GFM examples) and explicit missing-fixture failures.
  - **PR #556 (`6343c88f`)**: Updated end-user and developer docs for the sole `@inkiva/inkivaya` kernel transition and macOS delta v2 upgrade path.
  - **PR #557 (`fa43d5ec`)**: Wired `packages/inkivaya` unit tests, boundary checks, and typecheck gates into `.github/workflows/test.yml`.
- **Three-tier automated performance gate upgrade (`PR #562`–`#565`)**:
  - **PR #562 (`106377cd`)**: Added `sharedGates` and `enforcement` (`hard` / `observe`) contract support to `perf/gate`.
  - **PR #563 (`d62edfa2`)**: Added headless L0 `@inkiva/inkivaya` kernel gate (`pnpm test:perf:kernel`, 13 rules, zero temp files, deterministic 500K/1M CJK corpus) wired into `.github/workflows/test.yml`.
  - **PR #564 (`0aa368d5`)**: Upgraded L2 reference-machine `perf/gate/thresholds.json` to Inkivaya-tier targets and added 4 hard probes (`memory.coldTabBytes < 2 MB`, `memory.single500kDelta <= 18 MB`, `edit.incremental.fullDomRebuild == 0`, `save.unchangedByteDrift == 0`).
  - **PR #565 (`11e4b4da`)**: Tightened L1 Fast Gate thresholds, graded `observe` metrics, and added byte-drift / cold-tab probes.

**Honest Scope & Verification Caveats**

- Upgrading from `v0.15.1` to `v0.16.0` requires one final full-package update; subsequent updates on the same Electron base reliably use macOS delta v2 packages.
- Speedup ranges (`146×–283×`, `62×–109×`) and `1.0886 MB` cold-tab figures reflect the merged PR/task benchmark scopes; entry CSS reduction (`-61.2%` raw / `-55.8%` gzip) reflects the PR #567 production renderer build comparison. Real-device Electron A/B numbers (`21/21 PASS`, PR #559) and remote Linux SwiftShader CI numbers (`27/27 PASS`, Run `50824065422`) remain strictly isolated on `/benchmarks/`.
- Historical architecture audits (for example `ARCH-06`), prior release entries (`v0.15.1` and earlier), and older troubleshooting logs remain intact as historical records and are not rewritten.

---

### 中文（简体中文）

**破坏性变更与内核切换**

- **`@inkiva/inkivaya` 正式成为唯一所见即所得编辑器内核，旧版 `@muyajs/core` 已彻底清退（`M4 Task #5`–`#6`，PR #547、#551、#552）**：
  - **PR #547（`0679d8ff`）**：将 `packages/desktop/src/renderer/src/editor/kernelSwitch.ts` 的默认编辑器内核由 `muya` 切换至 `inkivaya`。
  - **PR #551（`1a258991`）**：完成桌面端运行时、构建配置、自托管字体与基础样式（`blockSyntax.css`、`inlineSyntax.css`、`prismjs/light.theme.css`）、`wordCount.ts` 及单测/E2E 对 `@muyajs/core` 的解耦（`Task #6 Phase 1`）。
  - **PR #552（`ce343e8d`）**：彻底移除 `packages/muya`（`@muyajs/core`）、`MuyaHostAdapter.ts` 与 `muya-*.yml` GitHub 工作流，并迁移 `git-fidelity-corpus` 夹具（`Task #6 Phase 2`）；同时恢复 `@types/prismjs` 并清理冷切与虚拟滚动中的冗余同步和表格扫描。
  - **迁移说明**：PR #552 合入后，临时回滚开关 `INKIVA_KERNEL=muya` 与 `@muyajs/core` 工作区包已移除；现有 Markdown 文件与用户 `preferences.json` 无需任何手动迁移。

**性能**

- **内核热点算法降阶（`PR #566`，`233ddafe`）**：
  - 在 `@inkiva/inkivaya` 中将 `priorityByteRange` 场景的 `O(M log M)` 搜索命中全量排序替换为二分分区 `O(M)`，剔除离屏高亮扫描，并消除 `O(N²)` 强调符拼接开销（按对应 PR/基准口径实测提速 `146×–283×`）。
- **块索引 B-Tree 升级与大纲局部补丁（`PR #569`，`c295be35`）**：
  - 将 `BlockIndexTree` 升级为 B-Tree 结构并新增 `OutlineIndex.patchRange` 增量区间更新（按对应 PR/基准口径实测提速 `62×–109×`；`1M` 冷 Tab 索引快照驻留 `1.0886 MB`，低于 `2 MB` 硬门禁）。
- **桌面端首屏 CSS 瘦身与主进程非关键启动项后置（`PR #567`，`1f4b68cf`）**：
  - 通过 `@layer element-plus` 包裹全部 Element Plus 样式（并在 `postcss-preset-env` 显式关闭 `cascade-layers` 降级），确保异步注入样式永远低于未分层的暗色主题覆盖规则。
  - 入口 CSS 从 `241,785 B`（`236.12 KB` raw / `32.65 KB` gzip）瘦身至 `93,879 B`（`91.68 KB` raw / `14.42 KB` gzip）（**raw `-61.2%` / gzip `-55.8%`**）；入口仅保留 `button`、`icon`、`input`、`tree` 4 个核心样式，命令式反馈样式与 `printService.css` 改为按需懒加载。
  - 拆分主进程核心 IPC 与延迟 IPC（配懒代理与 Promise 就绪门闸），并将 `MainBridgeRuntime.start()`、`UpdateManager` 实例化、Dock/JumpList 设置及拼写检查监听器后置到 `StartupPhaseCoordinator.onEditorInteractive`。
- **媒体与图表零跳动占位及滚停防抖（`PR #568`，`3b558374`）**：
  - 新增零重型依赖 `MediaDimensionCache`：本地文件头微秒解析（PNG、JPEG SOF0/SOF2、WebP VP8/VP8L/VP8X、GIF、SVG，仅读 `<= 64 KB`）；网络图探测严格前置 `remoteImageGuard` 拦截，发送 `Range: bytes=0-4095`（服务端忽略 Range 返回 `200` 时流式读头 `<= 32 KB` 即中止，超时 `1500 ms`、并发上限 `4`、持久化 LRU `<= 2,000` 条 / `< 512 KB`）。
  - 在 `inkivayaImageTools.ts` 接入网络图四层防跳动占位（显式尺寸直写 / LRU 命中锁高 / 视口内未知 URL 去重 Range 探测 / 解码回写），严格保持 `data-image-lazy="pending"` 离屏图零探测。
  - 在 `diagramNodeViewPlugin.ts` 接入 `fnv1a32` + `64 px` 宽度桶图表高度 LRU（上限 `1,000` 条），保持 `firstScreenSyncRender === 0`；在 `packages/inkivaya/src/view/editorView.ts` 补齐 `120 ms` 滚停防抖闸门与视口上方 `deltaAbove` 原子锚定补偿。
- **全品类插件零启动加载、自动唤醒与闲置释放（`PR #570`，`cc8ff6c0`）**：
  - 新增 `packages/kernel/src/lazyRegistry.ts` 与 `pluginHost.ts`，实现可选插件默认零启动开销、首次调用自动唤醒及闲置资源回收（并保护活跃 Citation / LanguageTool 会话、校验 `idleDisposeMs > 0`）。
- **冷启动、击键、切标签与虚拟滚动优化（`PR #543`–`#545`、`#551`、`#552`、`#559`）**：
  - 优化冷打开几何计算、滚动锚点、表格行增量 patch、IME 选区、虚拟块实测高度同步与宿主击键热路径（`PR #543`–`#545`）。
  - 合并图片几何读取并过滤图片/图表 `MutationObserver` 回调（`PR #551`）。
  - 消除冷切标签时的冗余折叠同步、布局读取与虚拟滚动期间的容器表格扫描（`PR #552`）。
  - 消除内容变更触发表格列宽全量重排与容器 `paddingTop` 重复布局读取导致的 G1 输入延迟回归：在 `packages/desktop/src/renderer/src/editor/inkivayaTableTools.ts` 将 `syncTableOverflowFit` 改为四阶段读写批处理并经 `requestAnimationFrame` 合并调度（`scheduleTableOverflowFit`，在 `tableObserver` 已启用时跳过冗余 `content-change` 触发），并在 `packages/inkivaya/src/view/editorView.ts` 以 `_cachedContainerPaddingTop` 缓存 `getComputedStyle(container).paddingTop`（在挂载、配置变更、卸载及容器尺寸变化时失效）（`PR #559`，`97374313`）。

**新增**

- **零依赖自研轻 DOM 增量内核 `@inkiva/inkivaya`（`M0`–`M2`，PR #483–#494）**：
  - 引入零依赖增量 Markdown 内核（`PieceTree`、`BlockIndexTree`、`FlatTokens`、`Fenwick`、`BufferSearch`、`Transaction`、`Snapshot`、`ViewportDomPool`、`PatchRenderer`），并配套无头导出渲染包 `@inkiva/export-renderer`（`PR #488`）。
  - 支持 CommonMark 0.31 / GFM 0.29 解析、`EditContext`/IME 组合锁、`CSS.highlights` 高亮、合并撤销/重做、扩展注册与 NodeView 生命周期（`InkivayaPluginService`，`PR #492`）以及增量大纲联动（`PR #493`）。
- **M3 AI 协议桥接与结构化写入能力（PR #495–#508、#527–#528）**：
  - 落地冻结版 `aiBridge` 协议类型（`v1.1-freeze-final`，`PR #495`）、带 origin 守卫与 Setext 折叠的协议执行器（`PR #497`）、`0600` UDS/命名管道 `BridgeService` 与 `5+1` 个 MCP 写入工具（`PR #498`）、LiveTab IPC 路由与 `N-2` 删除重放（`PR #500`）、标签页内 `AiReviewOverlay`（`PR #499`、`#501`、`#503`）、保留撤销栈的替换/行内格式化与符号链接作用域加固（`PR #506`、`#508`）、`UndoGroup` 隔离与 `AiStreamSlot` 帧率门禁（`PR #527`）及 `StepMap` 变基与撤销元数据（`PR #528`）。
- **宿主功能对齐、富 Markdown 渲染与交互工具（PR #515–#550、#586、#590–#593）**：
  - 补齐任务列表勾选框、围栏代码块 Prism 叠层高亮（`inkivayaCodeHighlight.ts`）、Typora 风格自动配对、嵌套列表/引用块、GFM 表格右键菜单与 TSV 粘贴（`inkivayaTableTools.ts`）、安全 HTML 块、GFM Alert/Callout、脚注、图表宿主工具（`inkivayaDiagramTools.ts`）、拼写检查接入、虚拟化大纲边界钳制（`tocOutline.ts`）、KaTeX `woff2`/软换行导出与剪贴板对齐、自托管 Open Sans 字体（`PR #546`）、WYSIWYG 标题/行内代码标记与 `.mu-active` 跟踪（`PR #550`）及打字机模式 `paddingTop` 虚拟化偏移（`PR #549`）。
  - 新增全窗口文档拖拽导入浮层（`PR #586`，`72f7af04`）、代码块内头部工具栏与可搜索代码/图表语言选择器（`PR #590`，`79b5c721`）、图片工具栏/选择器/上传与缩放条（`PR #591`，`3f32b592`）、文本/符号与块浮动工具栏（`PR #592`，`f70e58dc`）以及图表预览工具栏、表格棋盘插格与列宽拖拽（`PR #593`，`db720d82`）。

**修复**

- **macOS 应用内增量更新升级至 schema v2（`PR #553`，`24dea601`）**：
  - 在 `packages/desktop/src/main/update/MacDeltaUpdater.ts`、`scripts/buildMacDeltaArtifact.ts` 与 `scripts/verifyUpdateArtifacts.ts` 中将 `MacDeltaManifest` 的 `schemaVersion` 由 `1` 升级为 `2`。
  - 将 `Contents/Resources/app.asar.unpacked` 纳入 `ALLOWED_REPLACE_DIRS` / `ALLOWED_ZIP_DIRS` 增量替换范围，并移除 `MacDeltaBaseFingerprint` 中不稳定的原生模块指纹 `unpackedManifestSha256`（仅保留 `executableSha256` 与 `frameworkSha256`），解决跨构建回退全量包的问题。
  - **升级路径说明**：从 `v0.15.1` 升级到 `v0.16.0` 仍需一次全量包，之后升级到后续版本时稳定走增量包。
- **虚拟化 DOM 池复用残留 `hidden` 与折叠标记（`PR #559`，`97374313`）**：
  - 在 `packages/inkivaya/src/view/domPool.ts` 回收池化 DOM 槽位时清理残留的 `hidden` 属性。
  - 在 `packages/desktop/src/renderer/src/editor/InkivayaHostAdapter.ts` 新增 `clearStaleCollapsedMarkersFromRecords`，在无折叠标题状态下清理 `MutationObserver` 捕获的新增节点上的残留 `hidden`、折叠标记及非 `blank` 块的 `display: none` 样式。
- **Inkivaya 渲染、滚动、双栏同步与浮层稳定性加固（`PR #574`–`#589`）**：
  - 修复折叠区间与虚拟滚动同步及锚点跳转（`#575`）、行内标记/分割线/有序列表起始编号（`#576`）、双向源码行锚点双栏同步与窄表适配（`#577`）、Prism 按需高亮与本地图片加载（`#578`）、行内代码隔离与懒加载 KaTeX（`#579`）、嵌套任务列表/安全行内 HTML/大纲净化/中文加粗与脚注样式（`#580`）、行内 KaTeX 裁剪/链接/kbd 按键与 Callout 图标（`#581`）、滚动安全与代码块池化（`#582`、`#583`）、右键菜单/词内撤销/脚注跳转/斜杠菜单/图表缩放/图片拖放与表格拖拽（`#584`、`#585`）、Mermaid 高度与 SVG LRU 缓存（`#574`）、宽图白框消除与点击编辑（`#587`）、浮层适配与分组块 `.mu-active` 保持（`#588`）以及总线事件恢复（`#589`）。
- **实机视觉回归修复与硬只读守卫（`PR #594`，`e3b25208`）**：
  - 修复 7 项实机视觉回归（浮层、灯箱、图表工具栏裁剪、暗色边框 token、缩放柄边界、语言去重与三主题），并在内核与宿主同步层落实硬只读守卫。
- **键盘无障碍、弹窗焦点陷阱与 Paper 对比度修复（`PR #595`，`0f2d79cf`）**：
  - 阻止 `.mu-diagram-toolbar` 内的 `Enter`/`Space`/`Tab`/`Backspace`/`Delete` 穿透至编辑器正文，确保按 `Enter` 正常激活工具栏按钮且正文零改写、不标脏。
  - 为图片编辑弹窗与链接双输入浮层补齐 `role="dialog"`、`aria-modal="true"`、可读 `aria-label` 与 `Tab`/`Shift+Tab` 焦点陷阱（悬停工具栏标为 `role="toolbar"`），并为输入框补齐 `<label for>`、`aria-label` 与可见焦点环。
  - 支持链接悬停工具栏 4 项操作键盘聚焦与 `Enter`/`Space` 激活，并将 Paper 主题图标对比度由 `3.81:1` 提升至 `5.25:1`。
- **非打包态 i18n 本地兜底（`PR #596`，`b81514b4`）**：
  - 新增从本地 `static/locales` 加载的兜底路径，确保非打包态运行也能稳定解析多语言文案。
- **图表编辑防跳动与工具栏防遮挡（`PR #597`，`6c67a14b`）**：
  - 修复图表编辑时的滚动跳动与预览工具栏遮挡，切换标签页时重置图表编辑态并支持空图表高度同步。
- **切 Tab/重载清理复用图表编辑态（`PR #598`，`41b0a495`）**：
  - 在 `domPool.ts` 与 `inkivayaDiagramTools.ts` 中跨标签切换与重载清理复用槽位的图表编辑状态，防止旧编辑态串扰其他文档。

**变更与三层性能门禁**

- **M4 收尾测试、夹具与文档门禁补齐（`PR #554`–`#557`）**：
  - **PR #555（`914812d9`）**：将 `scripts/buildMacDeltaArtifact.test.ts` 纳入 `pnpm test:release`，并隔离基准测试 `crashDumps` 目录。
  - **PR #554（`14c2ea16`）**：将 `packages/inkivaya/test/spec/commonmark-gfm.spec.ts` 与 `packages/muya` 解耦，补齐非零精确样例数断言（`652` 条 CommonMark / `672` 条 GFM）与缺夹具显式报错。
  - **PR #556（`6343c88f`）**：更新用户与开发者文档，对齐 `@inkiva/inkivaya` 唯一内核切换与 macOS 增量更新 v2 升级路径说明。
  - **PR #557（`fa43d5ec`）**：将 `packages/inkivaya` 单测、边界校验与类型检查门禁接入 `.github/workflows/test.yml`。
- **L0/L1/L2 三层性能门禁体系升级（`PR #562`–`#565`）**：
  - **PR #562（`106377cd`）**：为 `perf/gate` 引入 `sharedGates` 与 `hard` / `observe` 分级契约。
  - **PR #563（`d62edfa2`）**：新增无头 L0 `@inkiva/inkivaya` 内核门禁（`pnpm test:perf:kernel`，13 项硬规则、零临时文件、确定性 500K/1M CJK 语料）并接入 `.github/workflows/test.yml`。
  - **PR #564（`0aa368d5`）**：将 L2 参考机发版门禁 `perf/gate/thresholds.json` 升级至 Inkivaya 档位，并新增 4 项硬探针（`memory.coldTabBytes < 2 MB`、`memory.single500kDelta <= 18 MB`、`edit.incremental.fullDomRebuild == 0`、`save.unchangedByteDrift == 0`）。
  - **PR #565（`11e4b4da`）**：收紧 L1 Fast Gate 阈值、分级 `observe` 指标并补齐字节漂移与冷 Tab 探针。

**口径与验证说明**

- 从 `v0.15.1` 升级到 `v0.16.0` 仍需一次全量包，之后升级到后续版本时稳定走增量包。
- 提速倍率（`146×–283×`、`62×–109×`）与 `1.0886 MB` 冷 Tab 数值引自对应已合入 PR/基准测试口径；入口 CSS 降幅（raw `-61.2%` / gzip `-55.8%`）引自 PR #567 生产构建产物实测对比；本机真机 A/B（`21/21 PASS`，PR #559）与远端 Linux SwiftShader CI（`27/27 PASS`，Run `50824065422`）在 `/benchmarks/` 分体系独立展示。
- 历史架构评审（如 `ARCH-06`）、已发布历史版本（`v0.15.1` 及更早版本）和历史排障记录均保持原貌，未作改写。

---

## v0.15.1 — Export Center v2, Menu Convergence, Diagram Lightbox Fix & Tab-Switch GC Performance

Published 2026-12-19.

### English

**Features**

- **Unified Export Center & Menu Convergence (`PR #471`, `c47a48e8`)**:
  - Converged all export entry points into a single lazy-loaded `<ExportCenterModal>` with a background export toast and cross-tab PDF auto-preview race protection (`previewRequestSeq` invalidation and cancellation when switching away, cached re-display on return).
  - Converged **File → Export** from 15 items down to 3 (**Export…**, **Quick Export PDF**, and **Export Again**) and **File → Import** into a 3-item submenu (**Import Document…**, **TextBundle / TextPack…**, and **Clip Web Page…**); kept `file.preflight-check` and `publish.open-hub` accessible from the command palette.
  - Completed `zh-CN` localization fixes (including `View → Split Editor`, **Theme** menu labels **Light** / **Dark** / **Paper**, dynamic i18n macOS **Dock** menu, macOS **Open Recent** / **Clear Menu** labels, **Paragraph** alert labels, and **Help** menu wording) and hid developer tools / reload window menus in packaged builds unless `--debug` or `INKIVA_DEBUG=1` is set.
- **Export Center v2: 6×3 Matrix, Native Print Bypass & Single-Doc EPUB (`PR #476`, `d8fa0d47`)**:
  - Reorganized the unified Export Center around a 6-format × 3-scope orthogonal matrix (**PDF Document**, **Web HTML**, **Long PNG Image**, **EPUB eBook**, **Word / ODT**, **Archive Package** × **Current Doc**, **Batch Export**, **Merge Book**), with an inline **Standard (Live Preview)** / **Typst Typeset** engine switch under **PDF × Current Doc**.
  - Added deadlock-free scope auto-fallback with non-intrusive footer pills (`aria-disabled` + tooltip on unavailable combinations), removed duplicate format selectors inside Batch/Book panes, and enabled single-document EPUB export by automatically injecting and preselecting the active document when no folder is open.
  - Bypassed the Export Center modal for **File → Print**, routing straight to the native system print dialog with saved export options, while keeping **Quick Export PDF** and **Export Again** direct.

**Fixes**

- **Mermaid & 7-Diagram Lightbox Zoom, 3-Theme Backdrop & Duplicate Redact Toolbar (`PR #475`, `0109c5a3`, Fixes #474)**:
  - Fixed `0×0` zoom collapse for Mermaid and all 7 diagram types by resolving explicit numeric SVG `width`/`height` (preferring `viewBox`, then rendered bounds, then numeric attributes), stripping percentage dimensions, and backfilling missing `viewBox` in `serializeSvgToDataUrl`.
  - Added `.is-diagram` Light / Dark / Paper themed backdrop padding, safe bottom stage clearance, and dark-mode contrast rules inside `ImageLightbox.vue`.
  - Removed the duplicate `<ImageRedactToolbar>`, scoped redaction controls and canvas solely to local editable bitmaps (hidden in diagram mode), and isolated dark-pill button styles in `<style scoped>`.

**Performance**

- **Multi-Tab Switch `MajorGC` Pause Reduction (`PR #477`, `25960ef5`)**:
  - Stored `listToc` and `toc` as `markRaw` arrays in the editor store to eliminate per-switch deep Vue `Proxy` graphs and `WeakMap` ephemeron retention while preserving reactive top-level updates.
  - Replaced `LinkedList`'s global `WeakMap` owner table with a private `Symbol` property cleared on `remove()` / `clear()`.
  - Bounded `_detachedBlockBatches` (`MAX_PENDING_DETACHED_BATCHES = 1`) during rapid tab switches (preserving `cloneBlocks = true` for `meta` isolation safety) and guarded collapse persistence/restoration during tab switches and `setCursorByOffset` rebuilds.
  - Local same-methodology Electron profiling (`60` rounds / `180` switches) cut `warm` p99 `73.2 → 38.4 ms` (−47.5%), `cold` p99 `81.7 → 36.4 ms` (−55.4%), max renderer `MajorGC` pause `61.29 → 18.03 ms` (−70.6%), and `>= 70 ms` spikes `2 → 0`.

---

### 中文（简体中文）

**功能**

- **唯一导出中心收敛与顶层菜单精简（`PR #471`，`c47a48e8`）**：
  - 将多处导出弹窗收敛为单一按需懒加载的 `<ExportCenterModal>` 与独立后台导出 Toast，并补齐跨 Tab PDF 预览防竞态（切走立即取消在途请求与防抖定时器并递增序号，切回未变更时复用缓存）。
  - **文件 → 导出** 由 15 项收敛为 3 项（**导出…**、**快速导出 PDF**、**再次导出**）；**文件 → 导入** 对称收敛为 3 项子菜单（**导入文档…**、**打包文档（TextBundle / TextPack）…**、**网页剪藏为 Markdown…**）；`file.preflight-check` 与 `publish.open-hub` 保留在命令面板中。
  - 修复多项中文漏译（补齐 `分屏编辑`、主题菜单 **浅色 / 深色 / 纸感**、macOS **Dock** 菜单动态多语言重建、macOS **打开最近 / 清除菜单**、段落提示块与帮助菜单文案），并在正式打包版默认隐藏开发者工具与重新加载窗口菜单（仅开发态或显式 `--debug` / `INKIVA_DEBUG=1` 显示）。
- **导出中心 v2：6×3 二维模型、原生打印旁路与单篇 EPUB（`PR #476`，`d8fa0d47`）**：
  - 将导出中心重构为 **6 种目标格式 × 3 态导出范围** 二维正交模型（**PDF 文档**、**网页 HTML**、**长图 PNG**、**电子书 EPUB**、**Word / ODT**、**归档打包** × **当前文档**、**批量导出**、**合并成书**），在 **PDF × 当前文档** 下内置 **标准排版（实时预览） / Typst 出版级** 引擎切换条。
  - 支持不可用范围置灰提示（`aria-disabled` + tooltip）与无死锁自动回切；移除批量与合书子面板内重复的格式选择器；支持在未打开文件夹时自动注入并预选当前文档实现**单篇 EPUB 导出**。
  - 拦截 **文件 → 打印** 直通系统原生打印对话框（复用已保存导出参数，不弹导出中心），**快速导出 PDF** 与 **再次导出** 继续保持直通无弹窗。

**修复**

- **Mermaid 与全部 7 种图表放大灯箱坍缩、三主题底板与重复批注栏修复（`PR #475`，`0109c5a3`，Fixes #474）**：
  - 修复 `serializeSvgToDataUrl` 中百分比宽高导致的 `0×0` 坍缩问题，覆盖 Mermaid 与全部 7 种图表：按 `viewBox` → 实际渲染尺寸 → 数值属性优先级写入显式宽高，剥离百分比样式并补齐缺失 `viewBox`。
  - 在 `ImageLightbox.vue` 中新增 `.is-diagram` 识别与 Light / Dark / Paper 三主题底板、底部安全留白及暗色模式对比度规则。
  - 移除重复的 `<ImageRedactToolbar>`，将脱敏批注工具条与画布严格限定于本地可编辑位图（图表模式隐藏），并隔离深色胶囊按钮样式。

**性能**

- **多 Tab 切换 `MajorGC` 周期性长任务优化（`PR #477`，`25960ef5`）**：
  - `editor` store 中 `listToc` 与 `toc` 统一改用 `markRaw` 原始数组，消除每次切 Tab 产生的深响应式 `Proxy` 与全局 `WeakMap` ephemeron，同时保留顶层引用替换的响应性。
  - `LinkedList` 移除全局 `WeakMap` 节点归属表，改用模块私有 `Symbol` 属性并在 `remove()` / `clear()` 时彻底清理。
  - 为 `_detachedBlockBatches` 增加有界队列（`MAX_PENDING_DETACHED_BATCHES = 1`，保留 `cloneBlocks = true` 确保 `meta` 隔离安全），并补齐切 Tab 与 `setCursorByOffset` 重建期间的标题折叠防误写保护。
  - 本地同口径 Electron Profiling（`60` 轮 / `180` 次切换）显示：`warm` p99 `73.2 → 38.4 ms`（−47.5%），`cold` p99 `81.7 → 36.4 ms`（−55.4%），渲染进程 `MajorGC` 最大停顿 `61.29 → 18.03 ms`（−70.6%），`>= 70 ms` 毛刺 `2 → 0`。

---

## v0.15.0 — Five Fusion Engines, Document Encryption, Typst/Diagram Runners & macOS Delta Updates

Published 2026-12-18.

### English

**Features**

- **Engine 1 — Inline Change Lens & Read-Only Git Review (`BL-060`, `BL-062`, `BL-067`, `BL-082`–`084`, `BL-102`–`103`, `BL-112`–`115`, PR #417, #423, #443, #450, #455)**:
  - Toggle the non-intrusive inline review bar from the command palette via `view.inline-review` (**Toggle Inline Review Bar**, no default global shortcut). All review metadata and authorship notes use `storageMode: "sidecar"` so `.md` files stay clean.
  - Added read-only Git Gutter markers, **vs HEAD**, and **Compare with File** diffs (`BL-060`, `BL-067`), zero-pollution authorship tracking (`BL-062`), inline Track Changes & 3-way merge resolution (`BL-082`–`084`), `<!-- inkiva:lock -->` section locks (`BL-103`), AI-rule drift guard (`AGENTS.md` / `CLAUDE.md` / `.cursor/rules`, `BL-114`), and SHA-256 review sign-off bundles (`BL-115`).
- **Engine 2 — Live Links Protocol, Executable Blocks & Vector Whiteboard (`BL-036`, `BL-063`, `BL-072`–`074`, `BL-085`–`089`, `BL-104`–`105`, `BL-116`–`119`, PR #421, #431, #435, #438, #445, #447, #451, #457)**:
  - Added command palette entry `view.prompt-runner` (no default global shortcut). Cross-file embeds (`BL-074`) and live source-line/metric bindings (`BL-087`, `BL-104`) enforce `isSafeRelativePath` and deliberately avoid attaching hover triggers to plain code fences or plain tables.
  - Added BibTeX / CSL-JSON citations (`[@key]` with Pandoc `--citeproc` export, `BL-063`), external `d2` / `plantuml` CLI diagram runners (`BL-036`, using `INKIVA_D2` / `INKIVA_PLANTUML`), code block line highlighting / diff / `title` metadata (`BL-089`), lightweight table formulas (`BL-116`), `.svg` vector whiteboard (`BL-117`), `.assets` unified PDF/media archiving (`BL-086`), and `llms.txt` generation (`BL-119`).
  - Added opt-in executable code blocks and `http` live request blocks (`BL-072`, `BL-118`, off by default via `codeRunPluginEnabled: false`): execution requires an explicit click, respects `BL-057` offline privacy mode for `http` requests, and resolves `INKIVA_PYTHON`, `INKIVA_BASH`, `INKIVA_SH`, and `INKIVA_NODE`.
- **Engine 3 — Filter-to-View Zero-Vault Workspace (`BL-065`, `BL-071`, `BL-078`, `BL-090`–`093`, `BL-106`–`107`, `BL-120`–`123`, PR #419, #422, #432, #446, #452, #458)**:
  - Added the cross-workspace switcher (`view.workspace-switcher`, `Command+Shift+O` on macOS / `Ctrl+Shift+O` on Windows and Linux), favorites pinning & folder collapse memory (`BL-071`), and relative link refactoring on file move/rename (`BL-078`).
  - Added the universal filter bar, 5-mode workspace view morphing (File Tree, Table, Kanban, Timeline/Gantt, and `.canvas` 2D board), and zero-vault tags/tasks aggregation (`BL-065`). The view-morph bar mounts **only when a folder/workspace is open** (hidden in single-file mode) with zero vault or database files.
- **Engine 4 — Outline-as-Manuscript & Multi-Format Delivery (`BL-012`, `BL-014`, `BL-064`, `BL-073`, `BL-077`, `BL-081`, `BL-094`–`098`, `BL-108`–`109`, `BL-124`–`127`, PR #412, #416, #424, #430, #434, #437, #439, #448, #453, #459)**:
  - Added command palette entry points `view.outline-corkboard` and `view.multi-chapter-read` (no default global shortcuts), and `BL-003b` outline drag-and-drop remains restricted to same-level heading reordering.
  - Added per-document word goal progress ring (`BL-012`), Pandoc DOCX / ODT / EPUB 3 / PPTX & zero-dependency Portable ZIP export (`BL-014`, reusing local `pandoc` via `INKIVA_PANDOC`), local Typst CLI PDF preview & export (`BL-073`, via `INKIVA_TYPST`), multi-document book merge (`BL-064`), TextBundle v2 / TextPack import/export (`BL-077`), definition lists (`BL-096`), `<!-- audience: ... -->` conditional delivery (`BL-108`), offline multi-platform rich copy & optional blog draft plugin (`BL-081`, off by default, pushes drafts only).
- **Engine 5 — In-Flow Hygiene, Redaction & Security (`BL-061`, `BL-068`, `BL-076`, `BL-079`, `BL-099`–`101`, `BL-110`–`111`, `BL-128`–`131`, PR #418, #420, #426, #440, #441, #442, #444, #449, #456)**:
  - Added preflight & style-linter drawers (`file.preflight-check`, `view.style-linter`) with `.inkivarc.json` project rules (`BL-130`), `Token-Diet` (`BL-111`), and explicit per-directory local hook execution (`BL-131`, requires directory trust and per-run confirmation dialog; `shell: true` is forbidden).
  - Added Lightbox mosaic/arrow redaction with atomic image writeback (`BL-110`), native offline OS Vision (macOS) / WinRT (Windows) OCR capsule (`4000ms` auto-dismiss, `BL-100`), EXIF/GPS auto-stripping (`BL-129`), image edge drag resize, WebP paste compression & SSRF-safe localize/Base64 (`BL-061`), and PicList + Custom CLI image uploaders (`BL-068`). **Security guard**: OCR, Lightbox redaction writeback, and hook execution are disabled or skipped in read-only or encrypted documents.
- **Core Guardrails, Optional LanguageTool & macOS Delta Updates (`BL-058`, `BL-059`, `BL-066`, `BL-069`, `BL-070`, `BL-075`, `BL-080`, `BL-133`, PR #413–#415, #425, #428, #429, #433, #436, #460)**:
  - Added OS read-only cues and save-failure Save As recovery (`BL-058`), canvas edge width drag resize (`BL-059`), SSRF-safe URL web clipper (`BL-069`), LaTeX formula keyword autocomplete (`BL-070`), custom snippets & selection text transforms (`BL-080`), and single-document AES-256-GCM + Scrypt local encryption (`BL-075`, blocks plaintext disk writes while locked).
  - Added opt-in LanguageTool grammar & style checking plugin (`BL-066`, PR #428, off by default via `languagetoolPluginEnabled: false`, connects only to a user-configured local or external `/v2/check` endpoint and respects offline mode).
  - Added macOS (`x64` / `arm64`) file-level `app.asar` delta updater foundation and release metadata (`BL-133`, PR #460). Routine patch downloads shrink to `~5–15 MB` when upgrading from `v0.15.0` to subsequent releases (`v0.14.0 → v0.15.0` still downloads the full package; Windows and Linux are not covered by this delta path).

- **Unified UI Polish, 3-Panel Sidebar, Three-Theme Tokens & Unified Outline Collapse (`#465`–`#469`)**:
  - **Unified Outline & Editor Heading Collapse (`#465`)**: Heading fold/unfold toggles in the WYSIWYG editor and Outline sidebar share a unified state and focus treatment without double focus rings.
  - **Three-Theme Tokens & Unified Shells (`#466`)**: Unified Light / Dark / Paper design tokens (`design-tokens.css`), CodeMirror 6 dark theme, and `InkModal` / `InkDrawer` shells.
  - **Layout, StatusBar & PDF Export Plan A (`#467`, `#468`)**: Polished editor layout, status bar, preferences, and PDF export dialog with debounced live auto-preview, `More…` paper dropdown (`A3`, `A6`, `B5`, `Legal`, `Tabloid`, `custom`), and sole primary CTA; unmounted 12 over-engineered dialogs/overlays and routed `Cmd/Ctrl+?` (`Help → Shortcut Cheatsheet`) directly to **Preferences → Keybindings**.
  - **3-Panel Sidebar, Minimal Welcome & Localized Command Palette (`#469`)**: Converged the sidebar from 5 panels to 3 (**Files**, **Search**, **Outline**), streamlined the welcome surface, and localized/slimmed the command palette (`Cmd/Ctrl+Shift+P`, or `Cmd/Ctrl+K` outside active editor text selection) with **All** / **Recent** filters.
- **Large-Document & Workspace Hot-Path Performance (`#463`, `#464`)**:
  - **Muya Core (`#463`)**: Eliminated `O(N)`/`O(N²)` hot paths in `ScrollPage.setRenderedState()` (intra-block keystroke fast path), `LinkedList` (`WeakMap` owner lookup, `O(N)` `map`, `O(1)` `Parent.length()`), `Search.find()` incremental `_matchesByBlock` updates, and `O(N + H)` monotonic-stack heading collapse with `O(log R)` hidden-range binary search and tail-reverse `lastVisibleContentInDescendant()`.
  - **Desktop Workspace & Engines (`#464`)**: Replaced quadratic scans with `O(log B)` binary search (`resolveBlockRange`), `prefixMaxEndLines` viewport slicing for inline diagnostics/style linter overlays, `Map`-based `O(H)` collapse restore, `O(H + L)` monotonic-stack Outline chapter tree, `WeakMap`-indexed `O(log F)` file tree insertion & cold-start batching, `WeakMap` inverted relation index for Engine 3, `O(log P)` bilingual sync line mapping, and combined regexes for glossary guard.

**Scope & Honesty Notes**

- **Excluded / Not Included**: Offline AI assistant (`PR #427`, unmerged), Windows SignPath/WinGet/Scoop (`BL-030`, paused), macOS Apple signing/notarization (`BL-015`, deferred), Linux official packages, cloud sync/accounts, PKM Vault/databases, and full Git client workflows.

---

### 中文（简体中文）

**功能**

- **引擎 1 — 内联变更审阅与只读 Git 视图（`BL-060`、`BL-062`、`BL-067`、`BL-082`–`084`、`BL-102`–`103`、`BL-112`–`115`，PR #417、#423、#443、#450、#455）**：
  - 通过命令面板 `view.inline-review`（**打开/关闭内联变更审阅条**，无默认全局快捷键）切换审阅条。所有审阅批注与作者记录均采用 `storageMode: "sidecar"` 旁挂存储，不污染 `.md` 原文。
  - 新增只读 Git Gutter 边栏提示、**vs HEAD** 与 **Compare with File** 对比（`BL-060`、`BL-067`）、零污染作者归属追踪（`BL-062`）、行内 Track Changes 与三路合并消歧（`BL-082`–`084`）、`<!-- inkiva:lock -->` 段落锁（`BL-103`）、AI 规则漂移守卫（`AGENTS.md` / `CLAUDE.md` / `.cursor/rules`，`BL-114`）及 SHA-256 审阅签收包（`BL-115`）。
- **引擎 2 — 活链接协议、可执行块与矢量白板（`BL-036`、`BL-063`、`BL-072`–`074`、`BL-085`–`089`、`BL-104`–`105`、`BL-116`–`119`，PR #421、#431、#435、#438、#445、#447、#451、#457）**：
  - 新增命令面板入口 `view.prompt-runner`（无默认全局快捷键）。跨文件嵌入（`BL-074`）与源码行段/指标活绑定（`BL-087`、`BL-104`）强制校验安全相对路径（`isSafeRelativePath`），且刻意不在普通代码围栏和普通表格上挂载悬浮触发器。
  - 新增 BibTeX / CSL-JSON 引用（`[@key]` 与 Pandoc `--citeproc` 导出，`BL-063`）、外部 `d2` / `plantuml` CLI 图表渲染（`BL-036`，读取 `INKIVA_D2` / `INKIVA_PLANTUML`）、代码块行高亮/Diff/`title` 元数据（`BL-089`）、表格轻量公式（`BL-116`）、`.svg` 矢量白板（`BL-117`）、`.assets` 统一归档 PDF/媒体（`BL-086`）与 `llms.txt` 生成（`BL-119`）。
  - 新增可选可执行代码块与 `http` 活请求块（`BL-072`、`BL-118`，默认关闭 `codeRunPluginEnabled: false`）：需显式点击运行，`http` 请求受 `BL-057` 离线隐私模式拦截，支持 `INKIVA_PYTHON`、`INKIVA_BASH`、`INKIVA_SH`、`INKIVA_NODE`。
- **引擎 3 — 万能过滤与零 Vault 多态工作区（`BL-065`、`BL-071`、`BL-078`、`BL-090`–`093`、`BL-106`–`107`、`BL-120`–`123`，PR #419、#422、#432、#446、#452、#458）**：
  - 新增跨目录极速切换器（`view.workspace-switcher`，macOS 快捷键 `Command+Shift+O`，Windows/Linux 快捷键 `Ctrl+Shift+O`）、收藏置顶与目录折叠记忆（`BL-071`）以及文件移动/重命名时的相对链接批量修复（`BL-078`）。
  - 新增万能过滤条、5 态工作区视图变形（文件树 / 表格 / 看板 / 时间线甘特 / `.canvas` 二维自由画布）与零 Vault 标签/任务聚合（`BL-065`）。视图变形条**仅在打开文件夹/工作区时显示**，单文件模式下不挂载，严格保持零 Vault 与零数据库。
- **引擎 4 — 大纲成稿台与多格式交付（`BL-012`、`BL-014`、`BL-064`、`BL-073`、`BL-077`、`BL-081`、`BL-094`–`098`、`BL-108`–`109`、`BL-124`–`127`，PR #412、#416、#424、#430、#434、#437、#439、#448、#453、#459）**：
  - 新增命令面板入口 `view.outline-corkboard` 与 `view.multi-chapter-read`（无默认全局快捷键），`BL-003b` 大纲拖拽仍仅支持同级标题重排。
  - 新增单篇字数目标进度环（`BL-012`）、Pandoc DOCX / ODT / EPUB 3 / PPTX 与零依赖 Portable ZIP 导出（`BL-014`，复用本机 `pandoc` / `INKIVA_PANDOC`）、本机 Typst CLI PDF 预览与导出（`BL-073`，读取 `INKIVA_TYPST`）、多文档并书导出（`BL-064`）、TextBundle v2 / TextPack 导入导出（`BL-077`）、定义列表（`BL-096`）、`<!-- audience: ... -->` 条件交付（`BL-108`）、多平台富文本复制与可选博客草稿插件（`BL-081`，默认关闭且仅推送草稿）。
- **引擎 5 — 写中体检、脱敏与安全中心（`BL-061`、`BL-068`、`BL-076`、`BL-079`、`BL-099`–`101`、`BL-110`–`111`、`BL-128`–`131`，PR #418、#420、#426、#440、#441、#442、#444、#449、#456）**：
  - 新增发布前体检与文风检查抽屉（`file.preflight-check`、`view.style-linter`），支持 `.inkivarc.json` 项目规则（`BL-130`）、`Token-Diet`（`BL-111`）及按目录显式信任的本地自动化钩子（`BL-131`，每次执行均弹窗确认且禁用 `shell: true`）。
  - 新增灯箱马赛克/红框箭头脱敏与原子回写（`BL-110`）、系统原生离线 OCR 胶囊（macOS Vision / Windows WinRT，`4000ms` 自动消失，`BL-100`）、EXIF/GPS 自动剥离（`BL-129`）、图片边缘拖拽缩放、粘贴转 WebP 与 SSRF 安全本地化/Base64（`BL-061`）及 PicList / 自定义 CLI 图床（`BL-068`）。**安全边界**：只读或加密文档下自动跳过 OCR 胶囊，并禁用灯箱脱敏回写与钩子执行。
- **底座护栏、可选 LanguageTool 与 macOS 真增量更新（`BL-058`、`BL-059`、`BL-066`、`BL-069`、`BL-070`、`BL-075`、`BL-080`、`BL-133`，PR #413–#415、#425、#428、#429、#433、#436、#460）**：
  - 新增系统只读提示与保存失败另存为恢复流（`BL-058`）、画布边缘拖拽调宽（`BL-059`）、SSRF 安全网页剪藏（`BL-069`）、LaTeX 公式关键词补全（`BL-070`）、自定义代码片段与选区文本变换（`BL-080`），以及单篇 AES-256-GCM + Scrypt 本地加密锁（`BL-075`，锁定态禁止明文写盘）。
  - 新增可选 LanguageTool 语法与文风检查插件（`BL-066`，PR #428，默认关闭 `languagetoolPluginEnabled: false`，仅连接用户配置的本机或外部 `/v2/check` 端点并受离线模式约束）。
  - 新增 macOS（`x64` / `arm64`）文件级 `app.asar` 差量真增量更新底座与发布元数据（`BL-133`，PR #460）。从 `v0.15.0` 升级到后续版本时，常规小版本下载体积降至 `~5–15 MB`（`v0.14.0 → v0.15.0` 仍需完整包升级；Windows 与 Linux 不适用）。

- **界面精简、三栏侧边栏、三主题统一与大纲折叠联动（`#465`–`#469`）**：
  - **正文与大纲折叠统一（`#465`）**：所见即所得正文与大纲侧栏共享同一标题折叠状态与聚焦样式，消除双重聚焦框。
  - **三主题 Token 与统一弹窗壳（`#466`）**：统一 Light / Dark / Paper 三套设计 Token（`design-tokens.css`）、CodeMirror 6 深色主题以及 `InkModal` / `InkDrawer` 组件壳。
  - **布局、状态栏与 PDF 导出打磨（`#467`、`#468`）**：优化编辑器布局、状态栏、偏好设置与 PDF 导出弹窗（防抖实时自动预览、`更多…` 纸张菜单支持 `A3`/`A6`/`B5`/`Legal`/`Tabloid`/`自定义` 及单一主按钮 CTA）；卸载 12 个过度设计弹窗/浮层，并将 `Cmd/Ctrl+?`（**Help → 快捷键速查**）直接路由至 **偏好设置 → 快捷键**。
  - **三栏侧边栏、极简欢迎页与全汉化命令面板（`#469`）**：侧边栏由 5 个面板收敛为 3 个（**文件** / **搜索** / **大纲**），简化欢迎页布局，并精简全汉化命令面板（`Cmd/Ctrl+Shift+P`，或在未聚焦编辑选区时按 `Cmd/Ctrl+K`），提供 **全部** / **最近使用** 筛选。
- **大文档与工作区热点算法性能优化（`#463`、`#464`）**：
  - **Muya 内核（`#463`）**：消除 `ScrollPage.setRenderedState()` 块内键入 `O(N)` 重建、`LinkedList`（`WeakMap` 归属判定、`O(N)` `map`、`O(1)` `Parent.length()`）、`Search.find()` 增量 `_matchesByBlock` 更新，以及 `O(N + H)` 单调栈标题折叠与 `O(log R)` 隐藏区间二分定位。
  - **Desktop 工作区与引擎（`#464`）**：将热点线性/平方级扫描升级为 `O(log B)` 块区间二分定位（`resolveBlockRange`）、基于 `prefixMaxEndLines` 的行内诊断/文风浮层视口切片、`Map` 驱动的 `O(H)` 折叠恢复、`O(H + L)` 单调栈大纲章节树、`WeakMap` 索引的 `O(log F)` 文件树插入与冷启动批处理、引擎 3 反向关联倒排索引、`O(log P)` 双语同步行映射及合并正则术语守卫。

**口径与边界说明**

- **未纳入项**：离线 AI 写作助手（PR `#427`，未合入）、Windows SignPath/WinGet/Scoop（`BL-030`，已暂停）、macOS Apple 签名公证（`BL-015`，已延后）、Linux 官方包、云同步/账号体系、PKM Vault/数据库与完整 Git 客户端。

---

## v0.14.0 — Workspace Scope, Privacy Mode, Publish-Ready Export & Outline Section Reorder

Published 2026-12-16.

### English

**Features**

- **Declarative MCP workspace scope: `.inkivaignore`, `--allow` / `--deny` & `mcp scope-check` (`BL-056`, PR #402)**:
  - Added a declarative `.inkivaignore` exclusion file (one glob per line, `#` comments, no negation) plus `--allow` / `--deny` glob flags on `mcp serve`, `mcp install`, and `mcp scope-check`; `.git` and `node_modules` stay hard-ignored, symlinked targets are resolved to real paths and denied on escape, and precedence runs hard-ignore → ignore rules → deny rules → allowlist.
  - `mcp install` persists the chosen scope flags into the generated client command and previews the effective scope at install time; `mcp scope-check` prints the effective rules with allowed/denied counts (or `--json`), and the CLI/MCP docs now cover the full scope model.
- **Offline privacy mode: block remote http(s) images with per-tab allow-once (`BL-057`, PR #403)**:
  - Added the `blockRemoteImages` preference (off by default): when on, the main process cancels outbound requests for remote http(s) images and renders lightweight placeholders; local images and your Markdown source are untouched.
  - A counted banner offers **Allow remote images for this session** (per tab, revokes when the tab closes) or **Restore blocking**, with a collapsible status-bar pill to reopen it; the export dialog warns with the blocked count and offers continue-with-placeholders or temporarily allow & export.
- **PDF publishing presets, Mermaid/print fidelity & tall-block pagination (`BL-032`, PR #404)**:
  - Added paper size quick presets (A4 / Letter / A5), margin presets (Compact 12 mm / Standard 20 mm / Wide 28 mm), and header & footer presets (None / Minimal page / Title + page / Academic) in the export dialog.
  - Print fidelity: keep-together now covers diagrams, display math and figures (blocks taller than one page are detected automatically and allowed to split), table header/footer rows repeat across printed pages, Mermaid SVGs keep arrowheads and labels, and editor-only UI chrome is hidden in print output.
- **Single-directory batch export to PDF & self-contained HTML (`BL-028a`, PR #405)**:
  - Added **File → Batch Export Folder (PDF / HTML)…**: top-level `.md` / `.markdown` scan of the open folder with Select All / Invert, output folder defaulting to the source, PDF via the same paginated pipeline or privacy-aware self-contained HTML, sequential per-file progress with cancel, sanitized collision-safe atomic output names, and an Open Output Folder action.
- **Outline drag-and-drop section reorder with atomic Undo (`BL-003b`, PR #406 + #407)**:
  - Drag any heading in the **Outline** sidebar (regular and virtualized outlines alike) to move its entire section — the heading plus all content down to the next heading of the same or higher level — before or after another section. A 5 px drag threshold keeps plain clicks as navigation, drops onto the source section or its own subsections are rejected, and dragging near the top/bottom panel edge auto-scrolls.
  - Focus an outline item and press `Alt/Option+Up` / `Alt/Option+Down` to move the section up or down; `Escape` or a window focus loss cancels an in-flight drag.
  - Reordering is disabled in read-only mode, Source Code Mode, and while the outline search filter is active. After a move the outline refreshes, the active heading follows the moved section, and the editor scrolls to keep it in view; the whole move undoes/redoes in a single step via the new atomic Muya `moveHeadingSection` API (collapsed-heading indices are remapped so duplicate titles never swap fold state).

---

### 中文（简体中文）

**功能**

- **MCP 声明式工作区作用域：`.inkivaignore`、`--allow` / `--deny` 与 `mcp scope-check`（`BL-056`，PR #402）**：
  - 新增声明式 `.inkivaignore` 排除文件（每行一条 glob、`#` 注释、不支持取反），并在 `mcp serve`、`mcp install`、`mcp scope-check` 上提供 `--allow` / `--deny` glob 参数；`.git` 与 `node_modules` 恒为硬忽略，符号链接按真实路径判定、越界即拒绝，优先级为硬忽略 → ignore 规则 → deny 规则 → allowlist。
  - `mcp install` 会把作用域参数写入生成的客户端命令并在安装时预览生效范围；`mcp scope-check` 打印生效规则与允许/拒绝计数（支持 `--json`），CLI 与 MCP 文档同步覆盖完整作用域模型。
- **离线隐私模式：拦截远端 http(s) 图片并支持按标签页临时放行（`BL-057`，PR #403）**：
  - 新增 `blockRemoteImages` 偏好（默认关闭）：开启后主进程拦截远端 http(s) 图片的外联请求并渲染轻量占位符，本地图片与 Markdown 源文件不受影响。
  - 编辑器顶部横幅显示拦截数量，可「仅本次允许加载远端图片」（按标签页生效、关闭标签自动恢复拦截）或「恢复拦截」，横幅收起后可从状态栏 🛡 胶囊重新展开；导出面板按数量提示并提供保留占位导出或临时放行导出。
- **PDF 发布预设、Mermaid/打印保真与高块分页（`BL-032`，PR #404）**：
  - 导出弹窗新增纸张快捷预设（A4 / Letter / A5）、边距预设（紧凑 12mm / 标准 20mm / 宽幅 28mm）与页眉/页脚/页码模板（无 / 极简页码 / 标题+页码 / 学术规范）。
  - 打印保真：防跨页断开扩展覆盖图示、行间公式与图片（自动识别超过一页的高块并允许分页），表头/表尾行跨页重复，Mermaid SVG 保留箭头与标签，打印输出隐藏编辑器专属 UI。
- **同目录批量导出 PDF 与自包含 HTML（`BL-028a`，PR #405）**：
  - 新增「文件 → 同目录批量导出 (PDF / HTML)…」：顶层扫描当前文件夹的 `.md` / `.markdown` 并支持全选/反选，输出目录默认与源目录一致，PDF 走同一分页管线、自包含 HTML 尊重隐私模式，逐文件顺序导出带进度与取消，输出名做非法字符清洗与重名后缀并原子写入，完成后可打开输出目录。
- **大纲拖拽重排章节与原子撤销（`BL-003b`，PR #406 + #407）**：
  - 在 **Outline（大纲）** 侧栏（常规与虚拟化大纲均支持）拖拽任意标题，即可将整节正文——该标题及其延伸至下一个同级或更高级标题之前的全部内容——移动到目标章节之前或之后；5px 拖拽阈值保证普通点击仍是跳转，禁止拖入自身或其子节，拖近面板上/下边缘时自动滚动。
  - 聚焦大纲条目后按 `Alt/Option+Up` / `Alt/Option+Down` 可将该节上移或下移；拖拽过程中按 `Escape` 或窗口失焦即取消。
  - 只读模式、源码模式与大纲搜索过滤态下禁用重排。重排后大纲自动刷新，激活标题跟随被移动章节，编辑区滚动保持其在视野内；整节移动经新增的 Muya 原子 `moveHeadingSection` API 支持单步撤销/重做（折叠标题索引同步重映射，同名标题不会串换折叠状态）。

---

## v0.13.1 — Bug Fixes & Editor Stability

Published 2026-12-15.

### English

**Fixes**

- **Per-volume case sensitivity detection on macOS (`TD-001`, PR #394)**:
  - Replaced the global `process.platform === 'darwin'` assumption with per-volume case-sensitivity probing, preserving distinct file identities and backlinks on case-sensitive APFS/HFS+ volumes.
- **Heading collapse/expand viewport position stability (`TD-012`, PR #398)**:
  - Anchored the toggled heading across collapse and expand operations so the viewport no longer drifts or jumps after repeated toggles or async virtualization measurements.
- **Editor bottom overscroll defaults & 45vh cap (`TD-013`, PR #399)**:
  - Defaulted `editorBottomOverscroll` to `false` (`64px` compact bottom padding in both WYSIWYG and Source modes), capped the enabled state at `45vh`, and removed duplicate Typewriter bottom padding so scrolling to the end of a document keeps the final lines visible.

---

### 中文（简体中文）

**修复**

- **macOS 卷级大小写敏感检测（`TD-001`，PR #394）**：
  - 将全局 `process.platform === 'darwin'` 假设替换为按卷探测大小写敏感性，修复区分大小写 APFS/HFS+ 卷上的文件身份与反向链接误归并问题。
- **标题折叠/展开视口位置保持（`TD-012`，PR #398）**：
  - 在标题折叠与展开过程中锚定目标标题的视口位置，避免反复切换或虚拟化异步测量后发生视口漂移与跳变。
- **默认关闭编辑器底部过度滚动并将开启态上限设为 45vh（`TD-013`，PR #399）**：
  - 将 `editorBottomOverscroll` 默认值调整为 `false`（所见与源码模式统一保留 `64px` 紧凑底边距），开启态上限收紧至 `45vh`，并消除打字机模式双倍底部留白，确保滑到文末时正文清晰可见。

---

## v0.13.0 — Editor Craftsmanship, Dual-Pane Sync, CLI/MCP Ecosystem & Plugin Kernel

Published 2026-12-13.

### English

**Features**

- **Editable dual-pane split view & bidirectional WYSIWYG/CM6 scroll sync (`BL-050`, PR #386)**:
  - Upgraded the split workspace into an interactive dual-mode editor (`WYSIWYG + Source` live mirror and `Dual Document` side-by-side editing) with draggable/keyboard-accessible `25%–75%` divider, header capsule controls, and narrow-window auto-suspend (`< 960px`).
- **CodeMirror 6 source mode, multi-cursor, smart indent & plain-text fast open (`TD-007`, `BL-034`, `BL-051`, PR #381, #385)**:
  - Upgraded Source Mode from CodeMirror 5 to lazy-loaded CodeMirror 6 with `allowMultipleSelections`, `rectangularSelection`, `selectNextOccurrence` (`Cmd/Ctrl+D`), and `indentOnInput`.
  - Added direct CM6 fast-open for `.json`, `.yaml`, `.yml`, `.toml`, and `.txt` files—skipping Muya Markdown parsing for byte-exact saves and external hot-reload.
- **Standalone `@inkiva/cli`, stdio `@inkiva/mcp` & `inkiva-cli mcp install` (`BL-035`, `BL-055`, PR #376)**:
  - Published standalone `@inkiva/cli` (`outline`, `section`, `search`, `tokens`, `bundle`, `mcp serve`, `mcp install`) and zero-dependency read-only JSON-RPC 2.0 `stdio` `@inkiva/mcp` with one-command Claude Code / Cursor / Codex registration (`+0 KB` desktop bundle impact).
- **Zero-vault standard Markdown link autocomplete & global KaTeX macros (`BL-048`, `BL-054`, PR #379)**:
  - Added on-demand `[text](`, `![](`, and `[text](#` completion for local Markdown files, images, and `#heading` anchors without any vault database or `[[wikilink]]` syntax.
  - Added global custom KaTeX LaTeX macros in Preferences across all 3 math render paths.
- **Diagram/math off-screen lazy render, LRU cache & hover toolbar (`BL-040`, PR #390)**:
  - Added `IntersectionObserver` (`rootMargin: '400px 0px'`) off-screen lazy rendering for block math and diagrams, a 64-entry KaTeX LRU cache, and a hover `.mu-diagram-toolbar` (copy SVG/LaTeX, zoom in `ImageLightbox`, and source edit with `readOnly` guard).
- **Code block copy/fold, image lightbox & long PNG export (`BL-047`, PR #380)**:
  - Added one-click code block copy/collapse, `ImageLightbox` zoom/pan for images and diagrams, and paginated/long PNG export.
- **Wide-table scroll cues, GFM sorting, `<details>` toggle & YAML Frontmatter/templates (`BL-033`, `BL-039`, `BL-052`, PR #378, #389, #391)**:
  - Added wide-table horizontal scroll cues and 1-click ascending/descending column sorting (`BL-033`), native `<details>/<summary>` WYSIWYG toggle with search auto-expand (`BL-039`), and lossless YAML Frontmatter property bar + local templates picker (`BL-052`).
- **CSS snippets, Typora `.css` theme import & CJK/Markdown formatter (`BL-053`, PR #382)**:
  - Added toggleable user CSS snippets, safe Typora `.css` theme import, and a manual CJK/Markdown spacing formatter.
- **Document view-state persistence & Back/Forward navigation (`BL-046`, PR #377)**:
  - Persisted per-document scroll/fold/mode view state and added in-memory Back/Forward navigation (`Alt+Left` / `Alt+Right`).
- **Built-in `@inkiva/kernel` plugins: Agent Spec Lint & Slideshow (`BL-044`, `BL-049`, PR #387, #388)**:
  - Added `BL-044` (`AGENTS.md` / `CLAUDE.md` / `SKILL.md` / `.cursorrules` token budget, YAML frontmatter, relative route guard, and duplicate heading lint) and `BL-049` (`---` slide presentation mode with `G` jump, `F` fullscreen, and `Esc` exit), both running as zero-leak `@inkiva/kernel` plugins.

**Architecture & Bundle Optimization**

- **Zero-dependency `@inkiva/kernel` microkernel & Muya seam decoupling (`PR-13W2-A`, PR #383)**:
  - Introduced `@inkiva/kernel` (`Context`, `Service`, `EffectScope`, `inject`), removed `rxjs` from Muya, and opened clean extension seams without touching keystroke/scroll hot paths.
- **Muya two-tier diagram renderer slimming (`PR-13W2-B`, PR #384)**:
  - Split heavy Tier 2 diagram renderers (Vega/ELK/Sequence/Flowchart) out of the eager desktop bundle while keeping KaTeX and core Mermaid offline-ready, reducing renderer assets from `28M` (`v0.12.0`) to `21M` (`-25%`).

**Compatibility and release**

- Markdown files remain the source of truth; existing `preferences.json` profiles require no manual migration.
- Official desktop packages target Windows x64 and macOS Intel / Apple Silicon.
- **macOS installation & update note**: macOS builds remain unsigned and not notarized. For an initial fresh install, drag `Inkiva.app` into `/Applications` and run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` once in Terminal; subsequent updates from a writable `/Applications` folder support in-app SHA-256 verified overwrite updates.

---

### 中文（简体中文）

**核心新特性**

- **真双栏可编辑分屏与所见/CM6 双向同步滚动（`BL-050`，PR #386）**：
  - 升级分屏工作区为双模式可编辑分屏（**所见+源码**实时双向同步与**双文档**并行编辑），支持可拖拽/键盘微调 `25%–75%` 分割条、顶栏胶囊控制与窄窗（`< 960px`）自动保护收起。
- **CodeMirror 6 源码模式、多光标/智能缩进与纯文本直通快开（`TD-007`、`BL-034`、`BL-051`，PR #381、#385）**：
  - 源码模式从 CodeMirror 5 全面升级至懒加载 CodeMirror 6，支持多光标/列选择、`Cmd/Ctrl+D` 选下一匹配项与自动缩进。
  - `.json`、`.yaml`、`.yml`、`.toml`、`.txt` 工程纯文本文件跳过 Muya 解析直通 CM6 快开，保持逐字节保真保存与外部热重载。
- **独立 `@inkiva/cli`、按需 `stdio` `@inkiva/mcp` 与一键接入 `inkiva-cli mcp install`（`BL-035`、`BL-055`，PR #376）**：
  - 新增独立 `@inkiva/cli`（`outline`、`section`、`search`、`tokens`、`bundle`、`mcp serve`、`mcp install`）与零外部依赖只读 JSON-RPC 2.0 `stdio` `@inkiva/mcp`，支持一键写入 Claude Code / Cursor / Codex 配置（桌面端安装包 `+0 KB`）。
- **零 Vault 标准 Markdown 链接自动补全与全局自定义 KaTeX Macros（`BL-048`、`BL-054`，PR #379）**：
  - 支持 `[text](`、`![](`、`[text](#` 触发当前工作区相对 `.md`/图片/标题锚点补全，零数据库、零 `[[wikilink]]` 污染；偏好设置新增全局 KaTeX Macros 并统一接入全部 3 处公式渲染路径。
- **图表/公式离屏懒渲染、LRU 缓存与悬停浮动工具条（`BL-040`，PR #390）**：
  - 块级图表与公式接入 `IntersectionObserver`（`rootMargin: '400px 0px'`）近邻懒渲染与 64 条 KaTeX LRU 缓存；右上角悬停浮动条支持复制 SVG/源码、复用灯箱放大预览与源码编辑（只读态自动禁用编辑）。
- **代码块复制/折叠、图片灯箱与长 PNG 导出（`BL-047`，PR #380）**：
  - 新增代码块一键复制与折叠、图片/图表灯箱缩放平移浏览以及长图 PNG 导出能力。
- **宽表横向滚动提示与列排序、`<details>` 交互折叠与 YAML Frontmatter/模板（`BL-033`、`BL-039`、`BL-052`，PR #378、#389、#391）**：
  - 新增宽表溢出渐隐提示与一键升降序排序（`BL-033`）、原生 `<details>/<summary>` 所见交互开关与搜索命中自动展开（`BL-039`）、以及无损 YAML Frontmatter 属性栏与本地模板选择器（`BL-052`）。
- **CSS 片段、Typora `.css` 主题导入与中英文排版格式化（`BL-053`，PR #382）**：
  - 支持热插拔用户 CSS 片段、安全导入 Typora `.css` 主题及手动中英文/Markdown 间距格式化。
- **文档视图状态持久化与前进/后退导航（`BL-046`，PR #377）**：
  - 记忆每篇文档的滚动位置、折叠状态与编辑模式，支持内存级历史前进/后退（`Alt+Left` / `Alt+Right`）。
- **首批 `@inkiva/kernel` 官方内建插件：Agent 规范体检与 Slideshow 演示模式（`BL-044`、`BL-049`，PR #387、#388）**：
  - 新增 `BL-044`（面向 `AGENTS.md` / `CLAUDE.md` / `SKILL.md` / `.cursorrules` 的 Token 预算、Frontmatter、相对路径死链与重复标题体检）与 `BL-049`（基于 `---` 分页的幻灯片演示模式，支持 `G` 跳页、`F` 全屏与 `Esc` 退出），均通过 `@inkiva/kernel` 生命周期洁净托管。

**架构演进与包体瘦身**

- **零依赖微内核 `@inkiva/kernel` 与 Muya 扩展缝解耦（`PR-13W2-A`，PR #383）**：
  - 落地 `@inkiva/kernel`（`Context`、`Service`、`EffectScope`、`inject`），移除 Muya 内残留 `rxjs` 依赖并开放受控扩展缝，零侵入击键与虚拟滚动热路径。
- **Muya 两档分层瘦身（`PR-13W2-B`，PR #384）**：
  - 将 Vega/ELK/Sequence/Flowchart 等 Tier 2 重型渲染器剥离出基础包，保留 KaTeX 与核心 Mermaid 离线能力；桌面端 renderer 产物实测由 `v0.12.0` 的 `28M` 缩减至 `21M`（`-25%`）。

**兼容性与发布说明**

- Markdown 文件始终作为唯一事实来源；现有 `preferences.json` 配置与本地文档无需手动迁移。
- 正式桌面安装包覆盖 Windows x64 与 macOS Intel / Apple Silicon。
- **macOS 安装与更新说明**：macOS 构建当前仍未签名与公证；首次全新安装拖入 `/Applications` 后，如遇 Gatekeeper 拦截需在终端执行一次 `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` 放行，后续版本支持应用内 SHA-256 校验覆盖更新。

## v0.12.0 — AI-era bidirectional Markdown workflow & macOS in-app overwrite updater

Published 2026-12-12.

### English

**Features**

- **macOS in-app overwrite updater (`BL-045`, PR #369, #374)**:
  - Added a 5-state in-app update flow (`Update now` → downloading → SHA-256 verification & extraction → ready to restart → error/fallback) for macOS Intel and Apple Silicon builds.
  - Downloads the official release archive, verifies its SHA-256 checksum against release metadata, replaces `/Applications/Inkiva.app` in place, and restarts safely with unsaved-document protection.
  - Automatically falls back to manual download guidance when Inkiva is launched from a read-only DMG, App Translocation, or non-writable directory.
- **Lossless AI paste normalizer (`BL-041`, PR #370, #373)**:
  - Added an offline AI paste detection and cleanup engine (built on `ContentPipelineRegistry`) paired with a non-blocking toast offering **Fix now**, **Ignore**, and single-step **Undo**.
  - Normalizes common AI-copied artifacts—invisible whitespace, LaTeX delimiters (`\(...\)` / `\[...\]`), broken table lines, and AI citation markers—while preserving fenced code blocks, inline code, and URLs untouched.
- **CLI `$EDITOR --wait`, `stdin` pipe & `--from-clipboard` (`BL-042`, PR #368)**:
  - Added `-w, --wait` so Inkiva works as a blocking `$EDITOR` for terminal and AI coding workflows (such as Claude Code `Ctrl+G` or Git commit/draft editing).
  - Added `-` to read Markdown directly from `stdin` (e.g., `claude -p "draft" | inkiva -`) and `--from-clipboard` to open clipboard text immediately as an untitled draft.
- **Zero-pollution inline review annotations & Review Prompt export (`BL-038`, PR #366, #371)**:
  - Added local sidecar review annotations (`Edit`, `Delete`, `Question`) stored exclusively in Inkiva's application data directory via `SidecarMetadataStore`—adding zero markup to `.md` files and zero tracking files to Git repositories.
  - Added L1–L5 sliding-window reanchoring across external edits, a read-only highlight overlay, and a right-side **Review Annotations** panel with status filters (`All` / `Open` / `Resolved` / `Orphaned`) and one-click **Copy Review Prompt** to feed structured revision instructions back to AI tools.
- **Multi-document & cross-section AI Context Bundle (`BL-043`, PR #372)**:
  - Added the **AI Context Bundle** drawer backed by a read-only workspace bridge (`CapabilityBridge`), letting you pick workspace Markdown files or specific heading sections, track an offline token budget with per-file breakdown, optionally strip frontmatter/comments, preview the bundled directory tree, and copy a clean prompt-ready bundle in one click.
- **Status-bar offline token estimator & Go to Line (`BL-037`, PR #373)**:
  - Added an idle-scheduled offline heuristic token count pill in the status bar (click to copy `path:line` reference for AI tools) and a **Go to Line…** dialog supporting `line` and `line:column` navigation.
- **Shared `@inkiva/doc-core` & 6 minimal extension contracts (`PR-W1-1`, PR #367)**:
  - Extracted pure Node.js Markdown outline, stripping, token estimation, and context bundling into `@inkiva/doc-core` alongside 6 minimal extension contracts (`DocumentReadPort`, `DocumentEventBus`, `SidecarMetadataStore`, `ContentPipelineRegistry`, `ContributionRegistry`, `CapabilityBridge`) guarded by automated architecture boundary tests.

**Compatibility and release**

- Markdown files remain the source of truth; existing `preferences.json` profiles require no manual migration.
- Official desktop packages are published for Windows x64 and macOS Intel / Apple Silicon.
- Windows builds remain unsigned until SignPath Foundation approval and signing credentials are activated; WinGet and Scoop packages are not yet published.
- **macOS installation & update note**: macOS builds remain unsigned and not notarized (no Developer ID). **For an initial fresh installation**, drag `Inkiva.app` into `/Applications` and run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` once in Terminal (or `xattr -cr /Applications/Inkiva.app` when there are no permission conflicts) if Gatekeeper blocks launch or reports the app as damaged; do not disable Gatekeeper globally. Once installed in a writable `/Applications` directory, subsequent releases can use Inkiva's in-app SHA-256 verified overwrite updater. See the [Installation guide](end-user/INSTALLATION.md) or the [v0.12.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0).

---

### 中文（简体中文）

**核心新特性**

- **macOS 应用内一键覆盖更新（`BL-045`，PR #369、#374）**：
  - 为 macOS Intel 与 Apple Silicon 版本新增 5 态应用内更新流（**立即更新** → 下载进度 → SHA-256 校验与解压 → 准备重启 → 异常/降级提示）。
  - 自动下载官方发布归档、核验 SHA-256 校验和并在本地覆盖替换 `/Applications/Inkiva.app`，重启前保留未保存文档保护提示。
  - 当应用运行在只读 DMG、App Translocation 或无写权限目录时，自动降级为提示移至 `/Applications` 或前往发布页手动下载。
- **AI 粘贴无损清洗（`BL-041`，PR #370、#373）**：
  - 新增离线 AI 粘贴格式检测与清洗引擎（基于 `ContentPipelineRegistry`）及非阻塞轻浮条，支持**一键修复**、**忽略**与单步**撤销**。
  - 精准清理 AI 复制文本中常见的不可见空白、LaTeX 公式定界符（`\(...\)` / `\[...\]`）、断行表格与 AI 引用角标，同时严格保护代码块、行内代码与 URL 不被误改。
- **CLI `$EDITOR --wait`、`stdin` 管道与 `--from-clipboard`（`BL-042`，PR #368）**：
  - 新增 `-w, --wait` 阻塞等待模式，可直接作为终端与 AI 编程工具（如 Claude Code `Ctrl+G`、Git 提交/草稿编辑）的外部 `$EDITOR`。
  - 新增 `-` 标准输入管道（如 `claude -p "draft" | inkiva -`）与 `--from-clipboard` 参数，将剪贴板内容瞬间作为未命名草稿打开精修。
- **本地零污染行内审阅批注与一键复制 Review Prompt（`BL-038`，PR #366、#371）**：
  - 通过 `SidecarMetadataStore` 将审阅批注（**修改** / **删除** / **疑问**）独立存放在应用数据目录，对 `.md` 源码零侵入、对 Git 仓库零额外文件污染。
  - 内置 L1–L5 滑窗重锚定算法应对外部改写，提供编辑器只读高亮装饰层与右侧**审阅批注**面板，支持按状态筛选（全部 / 未解决 / 已解决 / 孤立）与**一键复制 Review Prompt**，方便将修改意见结构化回传给 AI 工具。
- **多文档/跨章节 AI 上下文打包器（`BL-043`，PR #372）**：
  - 新增 **AI 上下文打包** 抽屉（基于只读 `CapabilityBridge` 工作区桥接），支持勾选工作区 Markdown 文件或按标题选取指定章节、实时查看离线 Token 预算与分文件占比、可选剥离 Frontmatter / 注释、预览打包目录树，并**一键复制 Context Bundle**。
- **状态栏离线 Token 估算与跳转到行（`BL-037`，PR #373）**：
  - 状态栏新增空闲帧调度的离线启发式 Token 估算（点击可快速复制 `路径:行号` 引用），并新增**跳转到行…** 弹窗（支持 `行号` 与 `行:列` 跳转）。
- **纯 Node 共享核 `@inkiva/doc-core` 与 6 类最小扩展契约（`PR-W1-1`，PR #367）**：
  - 将大纲解析、内容剥离、Token 估算与上下文打包抽离为纯 Node 共享包 `@inkiva/doc-core`，同步落地 6 类最小扩展契约与自动化边界门禁，为后续轻量插件与独立 CLI/MCP 演进奠定底座。

**兼容性与发布说明**

- Markdown 文件始终作为唯一事实来源；现有 `preferences.json` 配置与本地文档无需手动迁移。
- 正式桌面安装包覆盖 Windows x64 与 macOS Intel / Apple Silicon。
- Windows 安装包在 SignPath Foundation 审批与签名凭据激活前仍为未签名版本；WinGet 与 Scoop 尚待外部提审，本版本尚未上架。
- **macOS 安装与更新说明**：macOS 构建当前仍未签名与公证（无 Developer ID）。**首次全新安装**将 `Inkiva.app` 拖入 `/Applications` 后，如 Gatekeeper 拦截启动或提示「已损坏」，仍需在终端执行一次 `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app`（无权限冲突时 `xattr -cr /Applications/Inkiva.app` 亦可）放行，切勿全局关闭 Gatekeeper。安装到可写 `/Applications` 目录后，后续版本可直接使用应用内 SHA-256 校验覆盖更新。详见[中文安装说明](zh-CN/installation.md)或 [v0.12.0 发布页](https://github.com/Bulls1986/Inkiva/releases/tag/v0.12.0)。

## v0.11.0 — External hot-reload & read-only lock, external diff review/rollback, CLI PATH UI & editor polish

Published 2026-12-12.

**Features**

- **External file change hot-reload, read-only lock & unlink protection (M1 / `BL-029`)**:
  - Added SHA-256 content-hash deduplication, self-save echo suppression, and debounced hot-reload for clean documents modified externally (e.g., by AI coding tools), preserving scroll position and editor mode (WYSIWYG / Source Code) while recording an `external-sync` Local History safety snapshot beforehand. Controlled by `autoReloadOnExternalChange` (on by default, decoupled from `autoSave`).
  - Added non-blocking conflict and unlink bars: dirty tabs never silently overwrite disk or drop local edits, offering **Compare Diff**, **Load Disk Version** (with automatic Local History backup), and **Keep Local Version**; externally deleted or moved files stay intact in memory with **Save As** / **Re-save** recovery options.
  - Added per-tab **Read-Only Mode** (status-bar lock pill, tab badge, **View → Toggle Read-Only Mode**, Command Palette, and customizable `view.toggle-read-only` binding) plus `openFilesReadOnlyByDefault` (off by default, leaving new untitled drafts editable). Read-only mode blocks typing, paste, drag-drop, formatting, autosave writes, and switching Mermaid/LaTeX/HTML preview blocks into source edit mode while keeping copy, find, outline navigation, export, and external hot-reload working.
  - Added manual **File → Reload from Disk** (`file.reload-from-disk`) as an explicit fallback when filesystem watchers do not fire.
- **External change Diff review & one-click rollback (M2 / `BL-031`)**:
  - Connected status-bar external-sync notices, dirty-tab conflict bars, and Local History `external-sync` badges directly to the worker-backed line-level `HistoryDiffDialog` with hunk navigation and **One-Click Rollback** (automatically capturing a protection snapshot of the current content before restoring).
  - Keeps all Local History snapshots inside Inkiva's application data directory with zero metadata files added to user Git repositories.
- **CLI PATH installer UI & editor/preferences polish (M4 / `BL-026`, `BL-027a/c/d`)**:
  - Added one-click **Install / Uninstall `inkiva` Command in PATH** controls with live status detection in **Preferences → General**, Command Palette, and the **Help** menu on Windows and macOS (with DMG / App Translocation guidance on macOS; hidden on unsupported Linux).
  - Added **Bottom Overscroll** (`editorBottomOverscroll`, on by default: `100vh` when enabled / `64px` compact margin when disabled, with bottom-edge outline activation guard) across WYSIWYG and Source Code modes.
  - Added **Live Heading Numbers** (`editorAutoNumberingHeadings`, off by default) in **Preferences → Editor**, rendering AST-backed `H2–H6` numbers (skipping `H1`, matching PDF export) without modifying Markdown source files.
  - Added live bilingual keyword search boxes (with clear button and empty state) to **Preferences** and **Keybindings**.
- **Windows signing & package manager repository readiness (M3 / `BL-030`)**:
  - Added `CODE_SIGNING_POLICY.md` (`GPL-3.0`), SignPath Foundation release signing pipeline integration in `.github/workflows/release.yml` (with post-signing `latest.yml` / `SHA256SUMS.txt` regeneration and `smokeWindowsPackage.ps1 -RequireSigned` verification), and WinGet (`Bulls1986.Inkiva`) / Scoop (`inkiva.json`) manifest templates under `packaging/`.
  - *Status note*: Repository pipelines and manifest templates are ready; actual SignPath Foundation certificate approval, signed Windows binaries, and public WinGet / Scoop package publication are pending external review and are **not yet published** in this release.
- **Website & documentation updates (M5 / `WEB-004`, `WEB-005`, `WEB-006`)**:
  - Updated English/Chinese comparison pages and SEO metadata (moving paid Typora out of "Free Markdown Editors", strengthening MarkText alternative framing, and refreshing verified competitor facts as of 2026-12-12).
  - Added an opt-in, cookie-free Umami analytics switch gated by build-time `NEXT_PUBLIC_UMAMI_WEBSITE_ID` (zero scripts or external requests when unset; `defer` + `data-do-not-track="true"` when enabled).
  - Published the bilingual guide **Editing Repo Markdown & Specs Without Breaking Git Diffs** (`GIT_DIFF_GUIDE.md` / `zh-CN/git-diff-guide.md`) documenting the five AST normalization boundaries on first save, synced across `FAQ`, `docs-index.json`, `sitemap`, and `llms.txt`.

**Compatibility and release**

- Markdown files remain the source of truth; existing `preferences.json` profiles require no manual migration.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- Windows builds in this release remain unsigned until SignPath Foundation approval and signing credentials are activated; WinGet and Scoop packages are not yet published.
- macOS builds remain unsigned and not notarized (no Developer ID). After dragging `Inkiva.app` into `/Applications`, run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` in Terminal (or `xattr -cr /Applications/Inkiva.app` when there are no permission conflicts) if Gatekeeper blocks launch or reports the app as damaged; see the [Installation guide](end-user/INSTALLATION.md) or the [v0.11.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.11.0).

## v0.10.0 — Sidebar hidden-file toggle, tab reopen & split-drop, CLI line jump, line/block move, image captions & heading section folding

Published 2026-12-11.

**Features**

- **Sidebar hidden-file visibility & hard-ignored directories (M1)**: Added a sidebar header toggle and `treeShowHiddenFiles` preference (off by default) to show or hide dotfiles and dot-directories in the file tree without rebuilding expanded folder state, decoupled `treeShowHiddenFiles` from `searchIncludeHidden`, and hard-ignored `.git/` and `node_modules/` in the file watcher and tree scanner.
- **Tab reopen, open-policy preferences & drag-to-split (M2)**: Added **Reopen Closed Tab** (`Ctrl/Cmd+Shift+T`, tab context menu, and File menu, up to 20 recently closed tabs), added open-policy preferences (`sidebarOpenMode`, `externalOpenMode`, `newTabPosition`), and added native drag-to-split-pane support for tabs.
- **CLI `file.md:line[:col]` navigation & installer foundation (M3)**: Added `file.md:line[:col]` path-and-line parsing in the CLI and main-process launch pipeline so Inkiva opens and scrolls to the target line and column (with safe fallback when the target file does not exist).
- **Atomic line/block move up and down (M4)**: Added `Alt/Option+Up` and `Alt/Option+Down` shortcuts to move the current line or block atomically with single-step Undo.
- **Standalone image captions & HTML/PDF `<figure>` export (M5)**: Added live standalone image caption rendering in the editor (`![alt](src "title")`), a 3-field image edit popover (**Alt**, **Caption / Title**, **Link**), `showImageCaption` and `fallbackImageCaptionToAlt` preferences, and semantic `<figure>` / `<figcaption>` HTML and PDF export.
- **Heading section folding controls & Outline sync (M8)**: Added three-platform default shortcuts for heading section folding (`Ctrl+[` / `Cmd+Opt+[` to toggle, `Ctrl+Alt+Shift+[` / `Cmd+Opt+Shift+[` to fold all, `Ctrl+Alt+Shift+]` / `Cmd+Opt+Shift+]` to unfold all), hover/folded heading fold indicators, and bidirectional sync with the Outline sidebar (and moved MarkText preset `paragraph.table` to `Ctrl+Alt+T` / `Cmd+Opt+T` to resolve shortcut conflicts).

**Fixes and improvements**

- **Editor scrollbar & layout polish**: Fixed editor scrollbar behavior and long-document scroll ergonomics.
- **Dependency hygiene & release/website deploy governance**: Converged transitive `postcss-selector-parser` (`>=7.1.6`) and `minimatch` (`>=11.0.10`) dependencies, chained `deploy-website` onto `release.yml` via `workflow_call` with fail-closed `REQUIRED_STABLE_RELEASE` gating, and clarified Windows/macOS spellcheck and CSV table paste documentation.

**Compatibility and release**

- Markdown files remain the source of truth. Existing `preferences.json` files and local documents remain compatible with no manual migration required.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- macOS builds remain unsigned and not notarized (no Developer ID). After dragging `Inkiva.app` into `/Applications`, run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` in Terminal (or `xattr -cr /Applications/Inkiva.app` when there are no permission conflicts) if Gatekeeper blocks launch or reports the app as damaged; see the [Installation guide](end-user/INSTALLATION.md) or the [v0.10.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.10.0).

## v0.9.0 — Self-contained HTML export, GFM alerts, folder batch replace, asset hygiene and workflow upgrades

Published 2026-12-10.

**Features**

- **Self-contained HTML export and clean rich clipboard**: Added a default-on offline-readable single-file HTML export option that streams local images (including SVG) into Base64 in the main process while preserving inline KaTeX fonts and Mermaid SVGs, paired with a live asset/size estimate, non-blocking oversize warnings (`>10 MB` per image or `>25 MB` total), and a collapsible anomaly list for missing, remote, or PlantUML resources. Added a **Copy As…** submenu (**Copy as Plain Text**, **Copy as Markdown**, **Copy as Clean Rich Text**, **Copy as HTML Source**) that outputs neutral light-ground semantic HTML even in Dark theme, and added default external paste HTML sanitization (`Ctrl/Cmd+V`, with `Ctrl/Cmd+Shift+V` plain-text paste and single-step Undo).
- **GFM Alerts, collapsible callouts, YAML frontmatter fold, and footnote enhancements**: Added the five standard GitHub Alerts (`NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`) with case-insensitive parsing, canonical uppercase writeback, quick-insert commands (`/note`–`/caution`), and **Paragraph → Alert / Callout**; added collapsible callouts (`> [!TYPE]+` / `> [!TYPE]-`) that export as native `<details>` in HTML and expand automatically for PDF/print; added display-only single-line folding for valid closed YAML frontmatter (excluding frontmatter from word count by default on fresh installs); enabled footnotes by default on fresh installs (`footnote: true`), added a unified hover/keyboard footnote preview card with **Go to & Edit →** and `↩︎` backlinks, and added a manual **Renumber Numeric Footnotes in Appearance Order** command that leaves named footnotes untouched.
- **Folder-scoped cross-file batch replace**: Added folder-wide find and replace inside the Search sidebar (enabled when a folder is opened) with live regex validation, per-file and per-match checkboxes, inline diff preview, and a confirmation modal with pre-checked Local History protection snapshots (`[Batch Replace]`). Unsaved tabs in the current window update in memory with single-step Undo, while tabs dirty in other windows, read-only/locked files, and concurrently modified files are safely skipped; shutdown/update drain protection guards in-flight file writes.
- **Orphan image cleanup, paste naming rules, and `.assets` rename guard**: Added a fail-closed **Clean Unused Images** scanner and explicit cleanup dialog (in the File menu, Command Palette, and Links sidebar) that inspects on-disk and open unsaved Markdown documents, skips unreadable or dynamic-path targets, and moves confirmed unused assets to the OS Trash / Recycle Bin only. Added paste image naming presets and templates (`${filename}`, `${date}`, `${timestamp}`, `${hash8}`) with optional rename prompting and collision-safe writing, plus a fail-closed `.assets` rename/move linkage guard that renames asset folders before atomically rewriting relative Markdown links.
- **Multi-language parallel spellcheck and wide-screen dual sidebar outline**: Added simultaneous multi-language spellchecking (`spellcheckerLanguages`) with CJK token exemption, `.bdic` cache indicators, and a compact status-bar language popover on Windows (with native `NSSpellChecker` guidance on macOS). Added **View → Pin Outline Right** to show a right-pinned Outline alongside the left sidebar at `>=1200px` window width while preserving automatic collapse below `1200px` and narrow-window overlay behavior.
- **Spreadsheet and HTML table paste with `$` / `|` fidelity**: Added RFC-4180 quoted multi-line Excel TSV, HTML `<table>`, and strict plain CSV auto-table creation in empty paragraphs alongside rectangular paste into existing tables with single-step Undo, and preserved unescaped `|` and `||` pipes inside KaTeX math (`$...$` / `$$...$$`) within table cells.

**Fixes and improvements**

- **Git-friendly Markdown fidelity improvements**: Audited and tightened round-trip serialization against a 20-file external open-source Markdown corpus—preventing false dirtying and unnecessary AST re-serialization when exiting Source Code Mode without edits, fixing YAML frontmatter boundary detection against adjacent blocks and Setext `---` lines, eliminating spurious blank lines inside tight lists with embedded code/block nodes, preserving tilde (`~`) vs backtick (`` ` ``) code fences, and defaulting `trimUnnecessaryCodeBlockEmptyLines` to `false` on fresh installs.
- **Performance gate and save telemetry stabilization**: Isolated rolling runtime memory observations from GC-verified leak checks and calibrated manual-save IPC timing probes and opt-in main-process `fsync` diagnostics without relaxing any performance thresholds or durability guarantees.
- **Desktop packaging slimming & runtime externals lock (P0, PR #340)**: Slimmed desktop release artifacts by moving pure-JS dependencies to `devDependencies`, locking native runtime externals (`@vscode/ripgrep`, `ced`, `font-list`, `native-keymap`) with a release contract test, removing unused `@iconify-json/logos`, and regenerating third-party license output.
- **First-screen bundle splitting, stale dependency removal & data-driven emoji table (P1, PR #341)**: Split first-screen renderer bundles on demand (explicit Element Plus component registration, dynamic loading for PDF preview runtime, Fuse search, file-icons CSS, and async sidebar/main components), removed stale dependencies (`lodash`, `underscore`, `webfontloader`, `dragula`) with native tab drag, and moved the emoji table to a lazy-loaded `emojis.json` chunk with O(1) lookup—cutting uncompressed `appEntry` by 48.7% (to 3.213 MiB, passing the `<= 3.3 MiB` size gate).

**Compatibility and release**

- Markdown files remain the source of truth. Existing `preferences.json` files and local documents remain compatible with no manual data migration required; new fresh-install defaults (`footnote: true`, `wordCountExcludeFrontmatter: true`, `trimUnnecessaryCodeBlockEmptyLines: false`) apply only to new profiles and do not overwrite existing user preferences.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- macOS packages remain unsigned and not notarized. Gatekeeper may require an explicit first-launch approval; follow the instructions on the [v0.9.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.9.0).

## v0.8.0 — In-app updates, local history checkpoints, PDF export upgrades and UI polish

Published 2026-12-07.

**Features**

- **In-app update experience**: Added a non-blocking top-right update card with download progress, ready-to-install prompt, macOS manual-download guidance, and stall/error recovery, paired with a compact status-bar update pill and dynamic Help menu status.
- **Unified Recovery Center and Local History**: Reorganized the Document Info sidebar around `Links | History` tabs, adding Named Checkpoints, a version diff comparison modal, grouped recovery items, and explicitly confirmed one-click restore.
- **Explicit page breaks and PDF export upgrades**: Added an atomic explicit page-break block (`<!-- pagebreak -->`) for the editor and PDF/print export, migrated PDF headers and footers to CSS `@page` margin boxes with variable chips, added a keep-together (`avoidPageBreakInside`) option for code blocks and short tables, added a missing-image list with two-way navigation between preview and editor source, added native import with Pandoc guidance, and introduced **Quick Export PDF** in the streamlined 5-tab Export Options dialog.
- **Chrome slimming, Source Code highlighting and folding commands**: Slimmed the top chrome and introduced a compact 26px status bar, added Markdown syntax highlighting in Source Code Mode across all three themes, added heading fold/unfold commands, redesigned welcome and empty states, refactored overlay controls to vector SVGs, and polished toast and find/replace surfaces.

**Fixes and improvements**

- **Large-document save performance**: Eliminated 50k-character document save tail-latency hotspots (`fast-save-50k-p95` consistently `< 100ms`) while preserving full `.md` `fsync` durability guarantees.
- **UI and keyboard fixes**: Fixed the English top-bar `&Theme` mnemonic leak, prevented table row/column context menu clipping, and preserved virtual outline keyboard focus on click and `End`.
- **Runtime, dependency and security upgrades**: Upgraded core runtime and workspace dependencies—including Electron 45, Node.js `>=22.22.2`, Pinia 4, Vue Router 5, Mermaid 12, Chokidar 6, `write-file-atomic` 8, `electron-store` 12, and Next.js 16—clearing High and Critical advisories across official registries (0 High / 0 Critical).
- **Cleanup and documentation**: Removed the deprecated `packages/muyajs/` package (resolving #309) and refreshed 20 real Windows v0.8.0 screenshots and export documentation across the website.

**Compatibility and release**

- Markdown files remain the source of truth. Existing `preferences.json` files and local documents remain compatible with no manual data migration required.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- macOS packages remain unsigned and not notarized. Gatekeeper may require an explicit first-launch approval; follow the instructions on the [v0.8.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.8.0).

## v0.7.1 — UI polish, accessibility and i18n fixes

Published 2026-12-04.

**Fixes and improvements**

- **Recovery Center localization and layout**: Moved all remaining hardcoded Chinese labels in the Recovery Center and recovery banner into the English and Chinese locale bundles, and prevented long file paths from pushing action buttons out of the preview header.
- **Narrow-window sidebar behavior**: Raised the overlay sidebar above the tab bar at narrow window widths (`≤590px`) with a dismissible backdrop and `Esc` support, and switched sidebar navigation below `260px` to centered icons with hover/focus tooltips instead of truncated single-character labels.
- **Dark theme contrast and task checkboxes**: Lightened the Dark theme accent color for WCAG AA contrast (`≥4.5:1`), separated solid button/switch accent fills for balanced contrast, and increased unchecked task-list checkbox border contrast (`≥3:1`) across Light, Dark, and Paper themes.
- **Preferences cleanup**: Removed repetitive "applies immediately" noise from instant settings, kept compact status pills only for restart/reopen/error states, standardized toggle switch styling across all three themes without global style leakage, removed italic styling on numeric range readouts, and removed the permanently disabled "Miscellaneous" (`preferHeadingStyle`) section from Markdown preferences.
- **Import/Export dialogs and PDF preview surface**: Added accessible close (`×`) buttons to the Import and Export dialogs (preserving save-in-progress protection), fixed the PDF preview backdrop surface token so white pages stand out clearly in Light theme, and scoped `.el-input-number` overrides to the export dialog.
- **Help menu cleanup and bilingual docs**: Removed duplicate GitHub repository links from the Help menu and routed **Markdown Syntax** directly to the matching English or Simplified Chinese official documentation page on `www.inkiva.net`.

**Compatibility and release**

- Markdown files remain the source of truth. Existing `preferences.json` files remain compatible.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- macOS packages remain unsigned and not notarized. Gatekeeper may require an explicit first-launch approval; follow the instructions on the [v0.7.1 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.7.1).

## v0.7.0 — Long-form folding and paginated PDF export

Published 2026-12-03.

**Features**

- **Heading section folding**: Collapse and expand H1–H6 sections directly in the WYSIWYG editor (pointer or keyboard), with nested heading states preserved. Navigating via Outline, in-document Find, or in-document heading links expands only the blocking ancestors. Folding affects display only—saving, copying, Source Code Mode, and exports always keep the full document.
- **Cross-session folding persistence**: Collapse states for saved documents are stored by file identity and restored when reopening the document.
- **Paginated PDF preview and same-artifact save**: Generate and refresh an actual paginated PDF preview inside the overhauled Export Options dialog, inspect page count and layout page by page, and save the exact generated PDF without re-rendering or race-condition overwrites.
- **Automatic PDF page numbers**: Opt-in **Show page numbers** control in Header & Footer renders centered `Page N / M` (`第 N / M 页`) on its own line below the footer inside the bottom margin, with a layout guard that blocks saving if body, footer, and page number would collide.
- **Missing-image placeholders in PDF export**: Missing local images render as visible placeholders inside an isolated print shell—preserving known image dimensions where available, flagging compact placeholders whose pagination may shift, and summarizing missing counts in a privacy-safe banner without blocking export or altering source Markdown.

**Fixes and improvements**

- Fixed long-document PDF and print footers overlapping body text by moving footers into CSS `@page` margin boxes.
- Fixed a save-dialog race that could write a stale PDF artifact after export settings changed.
- Fixed dismissed recovery banners reappearing after restarting the application.
- Fixed sidebar scrollbars overlapping the resize handle by reserving a dedicated scrollbar gutter.
- Unified user-facing English and Chinese UI copy and user guides from "workspace / 工作区" to "opened folder / 已打开的文件夹" and "open documents / 已打开的文档".

**Compatibility and release**

- Markdown files remain the source of truth. No proprietary syntax or separate document database is introduced.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- macOS packages remain unsigned and not notarized. Gatekeeper may require an explicit first-launch approval; follow the instructions on the [v0.7.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.7.0).

## v0.6.0 — Document navigation and asset experience

Published 2026-10-29.

**Features**

- Workspace-aware relative Markdown link indexing and backlinks, including navigation to the source occurrence.
- Link candidate completion and deliberate cross-document or heading navigation.
- Broken local-link diagnostics with explicit, guarded repair rather than silent source rewrites.
- Safer rename/move reference repair with conflict handling and recovery.
- Image insertion and paste improvements, safer relative paths, relinking and missing-resource recovery.
- Outline keyboard/focus correctness, table regression fixes and workspace lifecycle hardening.

**Compatibility and release**

- Markdown files remain the source of truth. No proprietary wiki syntax or separate document database is introduced.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.
- macOS packages are unsigned and not notarized. Gatekeeper may require an explicit first-launch approval; follow the instructions on the [v0.6.0 release page](https://github.com/Bulls1986/Inkiva/releases/tag/v0.6.0).

## v0.5.0 — Reliability and workspace experience

Published 2026-10-08.

- Added crash recovery for untitled drafts and safer Local History restore.
- Improved workspace/session restore, file identity across rename/move, and recovery of unsaved work.
- Improved input/IME continuity, selection and caret predictability, inline syntax fidelity, and Source/WYSIWYG continuity.
- Strengthened operation-based Undo grouping, structured-block keyboard editing, and table editing correctness.
- Added Focus and Typewriter writing-view stability.

See the [v0.5.0 release](https://github.com/Bulls1986/Inkiva/releases/tag/v0.5.0).

## v0.4.1 — Architecture, stability and performance

Published 2026-09-24.

- Improved large-document activation and renderer/editor performance.
- Strengthened editor runtime boundaries, typed IPC contracts, event-bus ownership, virtual-surface behavior and background scheduler lifecycle.
- Improved command focus readiness, async geometry stability, benchmark trustworthiness and lifecycle/memory ownership.
- Added architecture and correctness governance to make future changes more predictable.

See the [v0.4.1 release](https://github.com/Bulls1986/Inkiva/releases/tag/v0.4.1).

## v0.4.0 — Desktop UX and rendering improvements

Published 2026-09-21.

- Refined the desktop titlebar, editor layout and document status presentation.
- Improved manual-save/autosave ordering and unsaved-close protection.
- Added top-level block virtualization and improved virtualized scrolling with asynchronous diagrams.
- Improved settings persistence and website metadata/canonical URLs.

See the [v0.4.0 release](https://github.com/Bulls1986/Inkiva/releases/tag/v0.4.0).

## v0.3.0

Inkiva's document-first release. The editor keeps standard Markdown files and folders at the center of the workflow.

**Features**

- Recent documents and folders on the welcome surface, with pin, remove, clear, and reveal actions.
- Quick Open, document tabs, optional two-pane comparison, outline navigation, and folder-wide Markdown search.
- Standard Markdown links, backlinks, image paths, tables, diagrams, and code blocks remain portable.
- Local history, autosave/recovery protection, updater validation, and release artifact checks are part of the quality gate.
- Official desktop packages are published for Windows x64 and macOS Intel/Apple Silicon.

**Compatibility**

- Existing CommonMark/GFM documents remain plain Markdown; Inkiva does not add Wiki Links, hidden markers, or a workspace database.
- macOS packages are currently unsigned/not notarized; Gatekeeper may require an explicit first launch approval.

## v0.2.0

- Established the Inkiva brand, three application appearances, and a neutral Paper surface.
- Added reliable session restore, autosave queueing, updater state handling, performance checks, and the initial Windows/macOS packaging contract.

## v0.1.0

- Initial Inkiva desktop release with WYSIWYG Markdown editing, source mode, folder browsing, export, themes, and standard Markdown compatibility.