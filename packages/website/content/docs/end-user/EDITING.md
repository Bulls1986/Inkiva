# Editing in Depth

Inkiva renders Markdown as you work while keeping the saved document as a normal text file. The preview editor supports direct typing, Markdown shortcuts, block transformations, inline formatting, tables, images, diagrams, and other extensions. The raw source editor is available whenever you need exact syntax.

![Inkiva v0.16.0 formatted Markdown editor showing headings, a quote, a task list, a table, a highlighted code block, and a Mermaid flowchart](../assets/inkiva-interface.png)

## Collapsing sections by heading

In the formatted WYSIWYG editor, headings H1–H6 expose a collapse/expand toggle next to the heading so you can fold sections while keeping source files unchanged:

- **Scope and controls**: Click the heading toggle control (visible on hover or when folded), focus the button and press <kbd>Enter</kbd> or <kbd>Space</kbd>, or press <kbd>Ctrl</kbd>+<kbd>[</kbd> (Windows) / <kbd>Command</kbd>+<kbd>Option</kbd>+<kbd>[</kbd> (macOS) to collapse or expand a section. A collapsed heading hides content down to the next heading of the same or higher level, and folding state stays in sync bidirectionally with the **Outline** sidebar.
- **Nested headings**: Collapsing a parent heading preserves the individual collapsed or expanded state of child headings inside it.
- **Automatic reveal on navigation**: Jumping to a collapsed target through the **Outline** sidebar, in-document **Find**, or an in-document heading link automatically expands only the ancestor headings blocking the destination and navigates to it.
- **Display only**: Folding changes what is shown in the editor only. Saving the file, copying the full document, switching to **Source Code Mode**, and exporting to PDF or HTML always keep the full document content.
- **Cross-session persistence**: For saved documents, heading collapse states are stored by file identity and restored automatically when you reopen the document.
- **Bulk fold and unfold**: Use **View → Fold All Sections** (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>[</kbd> / <kbd>Command</kbd>+<kbd>Option</kbd>+<kbd>Shift</kbd>+<kbd>[</kbd>) and **View → Unfold All Sections** (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>]</kbd> / <kbd>Command</kbd>+<kbd>Option</kbd>+<kbd>Shift</kbd>+<kbd>]</kbd>), or run them from **View → Command Palette**.

## Reordering sections from the Outline

The **Outline** sidebar supports dragging a heading to move its entire section — the heading itself plus all content down to the next heading of the same or higher level — before or after another section. This works in both the regular outline and the virtualized outline used for large documents:

- **Drag and drop**: Press and drag an outline item past a small movement threshold (5 px), then release it above or below the target heading; a drop indicator shows where the section will land. Dropping onto the dragged section itself or any of its subsections is rejected, and dragging near the top or bottom edge of the panel auto-scrolls the outline.
- **Keyboard**: Focus an outline item and press <kbd>Alt</kbd>+<kbd>Up</kbd> / <kbd>Down</kbd> (Windows) or <kbd>Option</kbd>+<kbd>Up</kbd> / <kbd>Down</kbd> (macOS) to move the whole section one step up or down.
- **Cancel**: Press <kbd>Escape</kbd> during a drag, or move focus out of the window, to cancel the move.
- **When unavailable**: Reordering is disabled in read-only mode, Source Code Mode, and while the outline search filter is active.
- **After the move**: The outline refreshes immediately, the active item follows the moved section, and the editor scrolls to keep the moved heading in view. The entire section move is a single atomic operation that you can undo or redo in one step.

## Text selection and formatting

Select text with the mouse, double-click a word, or use <kbd>Shift</kbd>+<kbd>Arrow Keys</kbd>. Use the **Format** menu or the available keyboard shortcuts to apply bold, italic, underline, strikethrough, inline code, inline math, links, images, and clear formatting. The editor's **Format** menu provides the supported formatting actions.

Use **Edit → Copy As…** to choose **Copy as Plain Text**, **Copy as Markdown**, **Copy as Clean Rich Text** (neutral light-surface semantic HTML even while writing in Dark theme), or **Copy as HTML Source**. Pasting external HTML (<kbd>CmdOrCtrl</kbd>+<kbd>V</kbd>) sanitizes unsafe styles and wrappers by default while supporting single-step **Undo**; press <kbd>CmdOrCtrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> to paste plain text directly. Switching to **Source Code Mode** and returning without edits avoids false dirty marks and unnecessary AST re-serialization.

Inkiva updates the rendered result as you edit. The active appearance controls the writing surface and syntax colors; editor font, size, line height, and width are configured in **Preferences → Editor**.

## Quick insert and block actions

In an empty paragraph, type `/` to open the quick-insert menu. Search by continuing to type, navigate with the arrow keys, and press <kbd>Enter</kbd> to insert the selected block. The menu can create headings, paragraphs, lists, task lists, quotes, tables, code blocks, front matter, thematic breaks, and supported diagram blocks.

To locate a document, use **Quick Open** (<kbd>CmdOrCtrl</kbd>+<kbd>P</kbd>). Use **View → Command Palette** to search commands such as **Export File**, **Source Code Mode**, and **Change Encoding**. The application's **Paragraph** and **Format** menus remain direct alternatives.

The paragraph menu also exposes actions such as **Turn Into**, duplicate, create paragraph, and delete paragraph. These actions operate on the current block or selection. You can also move the current line or block up and down atomically with <kbd>Alt</kbd>+<kbd>Up</kbd> / <kbd>Alt</kbd>+<kbd>Down</kbd> on Windows or <kbd>Option</kbd>+<kbd>Up</kbd> / <kbd>Option</kbd>+<kbd>Down</kbd> on macOS (reversible with single-step **Undo**).

## Markdown formatting

Inkiva follows CommonMark and GitHub Flavored Markdown behavior for the supported syntax. List markers, indentation, front matter, HTML, footnotes, and other extensions can be configured in [Preferences](PREFERENCES.md). See [Markdown syntax](MARKDOWN_SYNTAX.md) for the rendered feature reference.

## Autocompletion

The editor can close brackets, quotes, and Markdown delimiters as you type. These behaviors are enabled by default and can be configured independently with `autoPairBracket`, `autoPairMarkdownSyntax`, and `autoPairQuote`.

Optional smart typography replacements (`autoReplaceEnabled`, default `false`, `BL-137`) convert sequences such as `--`, `->`, and `...` into typographic symbols, with built-in presets (`autoReplaceEnabledPresets`) and custom rules (`customAutoReplaceRules`). Both built-in presets and custom rules trigger on **Space** in **WYSIWYG mode only**, skip code, math, frontmatter, and URLs, and revert cleanly with a single **Undo**.

## Bulk heading shift (`BL-135`)

Promote or demote heading levels across a selection or the entire document in both WYSIWYG and Source Code modes using the **Outline (TOC)** context menu or **View → Command Palette** (`paragraph.bulk-shift-headings`; no default keyboard shortcut).

## Tables

Use the quick-insert menu or **Paragraph → Table** to create a Markdown table. Edit its cells directly; use the context menu or the table controls for deliberate row/column operations and alignment. Inkiva is a Markdown editor, not a spreadsheet: selecting content and deleting it is not an implicit request to remove rows or columns. Pasting multi-line Excel TSV, HTML `<table>` markup, or strict plain CSV into an empty paragraph creates a GFM table automatically, and pasting tabular data into an existing table fills a rectangular selection with single-step **Undo**; unescaped `|` and `||` pipes inside cell KaTeX math (`$...$` / `$$...$$`) remain intact. The built-in table editing behavior preserves standard Markdown, Undo/Redo and Source/WYSIWYG round-trips. If you need a hard line break inside a cell, use <kbd>Shift</kbd>+<kbd>Enter</kbd>; the saved Markdown uses an HTML `<br>` break.

![Actual Windows v0.8.0 table-cell context menu showing explicit row/column actions](../assets/inkiva-table-context.png)

The following real Windows v0.8.0 screenshot was captured **after saving, closing and reopening the Markdown file**. The test verified the on-disk cell text `Alpha<br>Line 2` and the reopened rendered table; the earlier in-editor caret assertion separately confirmed a connected text node and a visible caret rectangle.

![Real Windows v0.8.0 table reopened with a persisted Shift+Enter hard break after verifying saved Markdown on disk](../assets/inkiva-table-hardbreak.png)

## Images

Insert standard Markdown images with `![]()`, the image command, drag/drop or paste. Depending on **Preferences → Image**, you can keep a local path, copy assets to a relative folder, or use an optional [PicGo uploader](IMAGE_UPLOADER_CONFIGRATION.md). Existing image controls support replacement/relink, alt/title editing and drag resizing. If an import or replacement fails, the original Markdown should remain available for correction or retry. See [Image support](IMAGES.md) for the complete placement and recovery behavior.

## Links and emoji

**Insert or edit:** select link text and use <kbd>CmdOrCtrl</kbd>+<kbd>K</kbd> to open the existing link dialog. When a folder is open, its eligible Markdown files appear as path-disambiguated suggestions. Choose a candidate with the pointer or arrow keys and <kbd>Enter</kbd>, then confirm. <kbd>Escape</kbd> dismisses suggestions or cancels the dialog without a hidden edit. For a new relative document link, save an untitled document first.

**Navigate:** an ordinary click in an editable link places the caret; it does not automatically follow the destination. To open the link, use <kbd>Ctrl</kbd>+click on Windows or <kbd>Command</kbd>+click on macOS, or the link tool's explicit jump action. A standard relative `.md` or `.markdown` link may include a heading fragment, for example `[Plan](./plan.md#milestones)`. External URLs retain their separate guarded-open behavior.

**Inspect and repair:** open the **Links** (Document Info) sidebar to inspect **Backlinks** and broken local document links. Select a backlink to visit its exact source occurrence. For a missing document target, click its row to **locate the source occurrence** (accessible label **Locate source occurrence**), then click the visible **Repair** button to open the **Insert link** dialog. **Cancel** is non-mutating; **Undo** reverses a completed single-document repair. A cancelled repair, inaccessible file or outdated index result must not silently change a Markdown file.

**Rename or move:** file operations and link repair are separate decisions. If Inkiva offers a preview of affected references, review the listed paths and choose **Update**, **Keep unchanged**, or **Cancel**. Keeping or cancelling link repair does **not** roll back a move that already succeeded. Work across multiple files may produce partial results; inspect any reported recovery/conflict details rather than assuming one editor Undo reverses every disk operation.

The inline tools also offer emoji picking and link actions when available.

## Focus and typewriter modes

Focus mode fades surrounding paragraphs so the current line remains prominent. Typewriter mode keeps the active line near the center of the editor. In the default Typora shortcut style, use <kbd>F8</kbd> for focus mode and <kbd>F9</kbd> for typewriter mode. Their commands are also available under **View**.

## File encoding and line endings

Inkiva can guess a file's encoding when it opens. UTF-8 is the packaged default; the default encoding and automatic detection can be changed in **Preferences → Editor**. Use the application menus and editor preferences to inspect the available encoding and line-ending controls.

## Find and replace

**Inside the document:** press <kbd>CmdOrCtrl</kbd>+<kbd>F</kbd> to search the current document and use the replace controls when needed.

**Across the opened folder:** open the **Search** sidebar panel to search Markdown files in the current folder. Search settings control exclusions, hidden files, ignore files, symlinks, and the maximum file size. Expand the replace bar in the Search sidebar to run folder-wide batch replace with live regex validation, per-file and per-match checkboxes, inline diff previews, and a confirmation modal with pre-checked `[Batch Replace]` Local History snapshots; unsaved tabs in the current window update in memory with single-step **Undo**, while files dirty in other windows, read-only targets, and concurrent edits are safely skipped. **Quick Open** (<kbd>CmdOrCtrl</kbd>+<kbd>P</kbd>) and inline link autocomplete also support multi-token unordered fuzzy matching (`BL-140`), matching multiple space-separated keywords regardless of order.

## External file changes, Read-Only Mode & Diff review

- **Automatic hot-reload (`autoReloadOnExternalChange`)**: Enabled by default and decoupled from `autoSave`. When an external tool (such as an AI coding assistant) updates a clean document on disk, Inkiva deduplicates edits by SHA-256 content hash, records an `external-sync` Local History snapshot beforehand, and silently hot-reloads while preserving scroll position and editing mode (WYSIWYG or Source Code). Use **File → Reload from Disk** (`file.reload-from-disk`) anytime as a manual fallback.
- **Dirty-tab conflict & unlink bars**: Unsaved tabs never silently drop local edits or overwrite disk changes. Non-blocking bars offer **Compare Diff**, **Load Disk Version** (with automatic Local History backup), and **Keep Local Version**; externally deleted or moved files keep their content in memory with **Save As** / **Re-save** recovery options.
- **External change Diff review & one-click rollback**: Status-bar sync notices, dirty-tab conflict bars, and Local History `external-sync` badges open directly into the worker-backed line-level `HistoryDiffDialog` with hunk navigation and **One-Click Rollback** (automatically saving a protection snapshot of the current content first, with zero metadata files written to user Git repositories).
- **Per-tab Read-Only Mode**: Toggle via the status-bar lock pill, **View → Toggle Read-Only Mode**, Command Palette, or `view.toggle-read-only` (or set `openFilesReadOnlyByDefault: true` in Preferences while leaving new untitled drafts editable). Read-only mode blocks typing, paste, drag-drop, formatting, autosave writes, and switching Mermaid/LaTeX/HTML preview blocks into source edit mode, while keeping copy, find, outline navigation, export, and external hot-reload active.

## Live heading numbers & bottom overscroll

- **Live heading numbers (`editorAutoNumberingHeadings`)**: Off by default. When enabled in **Preferences → Editor**, renders AST-backed `H2–H6` numbers (skipping `H1`, matching PDF export) without modifying `.md` source files.
- **Bottom overscroll (`editorBottomOverscroll`)**: Enabled by default (`100vh` bottom scroll space in WYSIWYG and Source Code modes; toggle off for a compact `64px` bottom margin).

## Dual-pane split sync, CodeMirror 6, Slideshow & Spec Lint (v0.13.0)

- **Editable split view & bidirectional sync**: Switch between **WYSIWYG + Source** (real-time bidirectional edit & scroll sync) and **Dual Document** side-by-side editing via the tab-bar split capsule, with a `25%–75%` draggable/keyboard splitter.
- **CodeMirror 6 source mode & plain-text fast open**: Source Mode supports multi-cursor (`Cmd/Ctrl+D`), rectangular selection, and smart indent; `.json`, `.yaml`, `.yml`, `.toml`, and `.txt` files open directly in CM6 with byte-exact saves.
- **Zero-vault link autocomplete, Frontmatter & templates**: Type `[text](`, `![](`, or `[text](#` for standard relative file/image/heading completion; edit simple YAML Frontmatter in a lossless property bar or create documents from local templates.
- **Diagrams, tables, code blocks & `<details>`**: Hover Mermaid/KaTeX blocks for copy SVG/source, `ImageLightbox` zoom, and source edit; copy/fold code blocks; sort wide GFM tables; toggle `<details>/<summary>` interactively.
- **Slideshow & Agent Spec Lint**: Present `---`-delimited documents in Slideshow mode (`G` jump, `F` fullscreen, `Esc` exit), and run built-in diagnostics on `AGENTS.md`, `CLAUDE.md`, `SKILL.md`, and `.cursorrules`.

## Canvas edge width drag & read-only protection (v0.15.0)

- **Canvas edge width drag (`BL-059`)**: Drag the left or right edge of the editor canvas to resize `editorLineWidth` smoothly without stealing caret focus or modifying `.md` content.
- **OS read-only cues & Save As recovery (`BL-058`)**: Files marked read-only by the OS show non-blocking read-only cues; if a save fails due to permissions or external locks, Inkiva offers an explicit **Save As** recovery path so buffer edits are never lost.
- **Non-exploding link hover card & cross-syntax selection guard (`BL-136`)**: Hovering an inline link in WYSIWYG mode opens a lightweight preview/edit card without unexpectedly expanding raw Markdown syntax, and dragging selections across inline syntax boundaries avoids offset jumps.

## Inline Change Lens: Track Changes, 3-way merge & review bundles

- **Command palette entry**: Run `view.inline-review` (**Toggle Inline Review Bar**; no default global shortcut).
- **Sidecar storage (`storageMode: "sidecar"`)**: Authorship tracking (`BL-062`), inline Track Changes, 3-way merge conflict resolution (`BL-082`–`084`), and `<!-- inkiva:lock -->` section locks (`BL-103`) keep `.md` source files clean.
- **Read-only Git & sign-off**: Includes read-only Git Gutter markers, **vs HEAD**, AI-rule drift checks (`AGENTS.md` / `CLAUDE.md` / `.cursor/rules`), and SHA-256 review sign-off bundles (`BL-115`).

## Outline Studio: split/merge, multi-chapter reading, bilingual sync & flow mode

- **Command palette entries**: `view.outline-corkboard` and `view.multi-chapter-read` (no default global shortcuts).
- **Outline & manuscript tools**: Split/merge sections, reorder same-level headings via `BL-003b` drag-and-drop or `Alt/Option+Up/Down`, track per-document word goals via the status-bar progress ring (`BL-012`), read multiple chapters continuously, and use flow mode or bilingual sync. Heading fold/unfold states stay unified between the WYSIWYG editor and the Outline sidebar.

## Single-document encryption (AES-256-GCM), snippets, LaTeX autocomplete & web clipper

- **Local document lock (`BL-075`)**: Encrypt individual documents with AES-256-GCM + Scrypt. While locked, Inkiva blocks plaintext disk writes, skips offline OCR, and disables Lightbox redaction writeback and local hook execution.
- **Snippets & text transforms (`BL-080`)**: Define custom snippets (`customSnippets`) and run selection text transforms.
- **LaTeX autocomplete & web clipper**: Use keyword autocomplete and quick symbols for math (`BL-070`), and clip URLs to clean Markdown via the SSRF-safe web clipper (`BL-069`).

## Command palette & Keybindings

- **Localized command palette**: Press `Cmd/Ctrl+Shift+P` (or `Cmd/Ctrl+K` outside an active editor text selection) to search commands with **All** / **Recent** filters, and press `Cmd/Ctrl+?` (**Help → Shortcut Cheatsheet**) to jump directly to **Preferences → Keybindings**.
