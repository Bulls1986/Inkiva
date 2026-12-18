# Editing Repo Markdown & Specs Without Breaking Git Diffs

When you work in a Git repository—maintaining `CLAUDE.md`, `AGENTS.md`, `README.md`, or `specs/*.md` alongside AI coding assistants—noisy whitespace rewrites from a visual editor can clutter pull-request diffs. Inkiva edits ordinary CommonMark and GitHub Flavored Markdown files directly in place without importing your repository into a proprietary vault or database.

## Why repo-native Markdown needs predictable serialization

- **Zero vault lock-in**: Open any repository folder in Inkiva with **File → Open Folder**. Inkiva never writes hidden `.inkiva` or proprietary metadata files inside your Git working tree; local history snapshots stay isolated in the [application data directory](APPLICATION_DATA_DIRECTORY.md).
- **Clean Source Code Mode round-trips**: Switching to **View → Source Code Mode** and returning without making edits avoids false dirty marks and unnecessary AST re-serialization.
- **Tilde vs. backtick fences and front matter**: Inkiva preserves tilde (`~~~`) vs. backtick (```` ``` ````) code fences, preserves YAML front matter boundaries against adjacent Setext `---` lines, and defaults `trimUnnecessaryCodeBlockEmptyLines` to `false` on fresh installs.
- **Hidden files when you need them**: Dotfiles and dot-directories (such as `.claude/` or `.github/`) can be toggled in the Files sidebar via `treeShowHiddenFiles`, while `.git/` and `node_modules/` stay hard-ignored.

## Five documented AST normalization boundaries

Inkiva aims for Git-friendly Markdown fidelity and documents its exact serialization boundaries rather than making blanket promises. On the first save after editing an externally hand-formatted `.md` file through the visual AST, five specific block-level normalizations may occur:

1. **List indentation and post-marker spacing**: Nested list indentation width and spacing after list markers normalize to canonical AST output.
2. **ATX heading spacing and optional closing hashes**: Space after `#` and optional closing `#` hashes on ATX headings normalize (while preserving ATX vs. Setext heading styles).
3. **Blockquote prefix spacing**: Spacing around `>` prefixes in blockquotes normalizes consistently.
4. **GFM table column padding and alignment**: Manual multi-space padding and alignment delimiters inside Markdown tables normalize to canonical column spacing.
5. **Blank-line spacing between blocks**: Blank-line counts between Markdown blocks normalize to standard spacing.

Unedited inline syntax (such as reference-style links or `_` vs. `*` emphasis delimiters) stays intact on first save until you explicitly edit or reformat it. If a repository file relies on strict custom whitespace in one of those five block patterns and you only need a targeted text change, switch to **View → Source Code Mode** (<kbd>CmdOrCtrl</kbd>+<kbd>/</kbd>) to edit the exact raw characters.

## Related guides

- [Basics](BASICS.md) — opening folders, Quick Open, and sidebar navigation
- [Editing in depth](EDITING.md) — Source Code Mode, section folding, and tables
- [FAQ](FAQ.md) — full Q&A on Git round-trip fidelity and file ownership
## Inline Change Lens & Read-Only Git Review (`view.inline-review`)

Inkiva provides read-only Git awareness and zero-pollution inline review without turning the editor into a full Git client:

- **Command palette entry**: Run `view.inline-review` (**Toggle Inline Review Bar**; no default global shortcut) to open or close the inline review bar.
- **Read-only Git Gutter & diffs**: Inspect added/modified/deleted line markers in the gutter, compare the current file **vs HEAD**, or run **Compare with File** (`BL-060`, `BL-067`).
- **Sidecar Track Changes & 3-way merge (`storageMode: "sidecar"`)**: Authorship tracking, inline review comments, and 3-way conflict resolution are stored in sidecar metadata—your `.md` source files stay clean (`BL-062`, `BL-082`–`084`).
- **AI-Rule Drift Guard & SHA-256 Sign-off Bundles**: Check `AGENTS.md`, `CLAUDE.md`, and `.cursor/rules` against repository drift (`BL-114`) and export a SHA-256 verified review sign-off bundle (`BL-115`).

- [Typora vs MarkText vs Inkiva](/compare/typora/) and [Inkiva vs MarkText](/compare/marktext/)
