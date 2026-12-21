# Frequently Asked Questions (FAQ)

### What are the supported platforms?

Inkiva publishes desktop builds for:

- Windows 10 or 11, x64
- macOS 11 (Big Sur) or later, Intel and arm64 (Apple Silicon)

The editor runs on standard Markdown files and does not require an account, cloud service, or project database.

### Is Inkiva open-source and free?

Yes. Inkiva is licensed under the [GPL-3.0-or-later](https://github.com/Bulls1986/Inkiva/blob/develop/LICENSE) license and is free to use. The source code is available on [GitHub](https://github.com/Bulls1986/Inkiva).

### Is Inkiva a knowledge-management app?

Inkiva is a document-first Markdown editor. It understands folders, files, headings, standard links, and local history; it intentionally does not turn your documents into a proprietary database or require proprietary Markdown syntax.

### How does Inkiva compare with Typora and MarkText?

Inkiva, Typora and MarkText all support in-place Markdown rendering. They differ in license, supported platforms and surrounding workflow. Inkiva is free and GPL-3.0, targets Windows and macOS, and adds document navigation, local history, autosave, paginated PDF preview, and single-file HTML export. Typora is a commercial product with a one-time license and also supports Linux. MarkText is actively maintained under MIT and supports Linux; it is the upstream project on which Inkiva is based. See the [Typora vs MarkText vs Inkiva comparison](/compare/typora/) and [Inkiva vs MarkText comparison](/compare/marktext/) for details and primary source links.

### Where can I find documentation?

The full documentation is available on the Inkiva website:

- [End-user documentation](../README.md)
- [Developer documentation](../dev/README.md)

### Can I run a portable version of Inkiva?

Yes. See [Portable mode](PORTABLE.md) for details about keeping configuration beside the application.

### How do local links and backlinks work?

Open a folder, select text, and use **Insert/Edit Link** (<kbd>CmdOrCtrl</kbd>+<kbd>K</kbd>). Inkiva can suggest eligible Markdown documents in that folder and inserts ordinary relative links such as `[Guide](./guide.md)`. To follow a link without editing it, use **Ctrl+click** on Windows or **Command+click** on macOS. Find sources linking to the current file in the **Links** (Document Info) sidebar. See [Basics](BASICS.md).

### What if a link target is missing?

The Document Info sidebar can show broken relative Markdown document links. Choose **Locate** to inspect the source occurrence; **Repair** opens an explicit link-editing flow to select a replacement. A missing file is different from an unreadable/unverified target, and the report does not validate every heading fragment, external URL or image. Cancel a repair to keep the original Markdown.

### Why has an inserted image disappeared?

Check the Markdown image path and whether its local asset exists relative to the saved document. Select the missing image and use the existing image tool's **Choose Image** action to relink it. Relative image insertion into an untitled document may require saving the Markdown first. See [Image support](IMAGES.md).

### Are my files automatically synchronized or backed up?

No cloud service or account is required. **Local History** and unsaved-work recovery help with local editing mistakes, but they are not a substitute for external backups or cross-device synchronization. Use a backup method you control for important documents.

### How does Inkiva handle Git diffs and Markdown formatting on save?

Inkiva edits ordinary CommonMark / GitHub Flavored Markdown files in place with Git-friendly round-trip fidelity:

- **No spurious dirty state**: opening, scrolling, or toggling source mode does not mark a clean file dirty or rewrite it.
- **Idempotent after first save**: once saved in Inkiva, subsequent saves of unchanged or locally edited sections remain consistent without cascading reformatting.
- **Five one-time AST normalization boundaries on first save**: when saving an externally hand-formatted `.md` file for the first time after an edit, Inkiva's AST serializer may normalize (1) list indentation width and post-marker spacing, (2) ATX heading spacing and optional closing `#` hashes (while preserving ATX vs. Setext headings), (3) blockquote `>` prefix spacing, (4) GFM table column padding and alignment delimiters, and (5) blank-line spacing between blocks. Unedited inline syntax (such as reference-style links or `_` vs. `*` emphasis delimiters) stays intact until you explicitly edit or reformat it.

For practical workflows on editing repository Markdown and specs in Git, see [Editing Repo Markdown & Specs Without Breaking Git Diffs](GIT_DIFF_GUIDE.md) and [Basics](BASICS.md).

### How can I report bugs and problems?

Report bugs and problems via the [GitHub issue tracker](https://github.com/Bulls1986/Inkiva/issues). Include your operating system, Inkiva version, steps to reproduce, and a small Markdown fixture when possible.

### macOS reports Inkiva cannot be opened or is damaged — what should I do?

macOS builds are currently unsigned and not notarized. After dragging `Inkiva.app` into `/Applications`, run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` in Terminal (or `xattr -cr /Applications/Inkiva.app` if there are no permission conflicts). See the [Installation guide](INSTALLATION.md) for details and System Settings fallback notes.

## Does Inkiva use a vault, cloud sync, or built-in AI?

No. Inkiva operates directly on ordinary local `.md` files and folders with zero vault or background database. Workspace views (Table, Kanban, Gantt, `.canvas`) mount only when a folder is open and write back to standard Markdown and YAML frontmatter. Inkiva has no cloud sync, user accounts, or built-in AI writing assistant. Optional local-first helpers include offline remote-image blocking (`blockRemoteImages`) and an opt-in LanguageTool grammar plugin (`languagetoolPluginEnabled: false` by default, pointing only to a user-configured `/v2/check` endpoint).

## Can I encrypt sensitive Markdown notes locally?

Yes. Use single-document AES-256-GCM + Scrypt local encryption (`BL-075`). While locked, Inkiva blocks plaintext disk writes, skips offline OCR, and disables Lightbox redaction writeback and local hook execution.

## How do macOS delta updates work?

Starting in `v0.15.0`, macOS (`x64` / `arm64`) introduced file-level + `app.asar` delta update support. Delta schema v2 (PR #553) adds `app.asar.unpacked` to the incremental replacement set and drops the non-deterministic native-module fingerprint so routine updates stop falling back to full packages. Upgrading from `v0.15.1` to the next release still downloads one final full package; subsequent updates on the same Electron base reliably use delta packages (`~5–15 MB`, Windows and Linux are not covered).
