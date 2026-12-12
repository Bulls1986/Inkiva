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