# Editing Repo Markdown & Specs Without Breaking Git Diffs

When you work in a Git repository—maintaining `CLAUDE.md`, `AGENTS.md`, `README.md`, or `specs/*.md` alongside AI coding assistants—noisy whitespace rewrites from a visual editor can clutter pull-request diffs. Inkiva edits ordinary CommonMark and GitHub Flavored Markdown files directly in place without importing your repository into a proprietary vault or database.

## Why repo-native Markdown needs predictable serialization

- **Zero vault lock-in**: Open any repository folder in Inkiva with **File → Open Folder**. Inkiva never writes hidden `.inkiva` or proprietary metadata files inside your Git working tree; local history snapshots stay isolated in the [application data directory](APPLICATION_DATA_DIRECTORY.md).
- **Clean Source Code Mode round-trips**: Switching to **View → Source Code Mode** and returning without making edits avoids false dirty marks and unnecessary AST re-serialization.
- **Tilde vs. backtick fences and front matter**: Inkiva preserves tilde (`~~~`) vs. backtick (```` ``` ````) code fences, preserves YAML front matter boundaries against adjacent Setext `---` lines, and defaults `trimUnnecessaryCodeBlockEmptyLines` to `false` on fresh installs.
- **Hidden files when you need them**: Dotfiles and dot-directories (such as `.claude/` or `.github/`) can be toggled in the Files sidebar via `treeShowHiddenFiles`, while `.git/` and `node_modules/` stay hard-ignored.

## Five documented AST normalization boundaries

Inkiva aims for Git-friendly Markdown fidelity and documents its exact serialization boundaries rather than making blanket promises. On the first save after editing a block through the visual AST, five specific normalizations may occur:

1. **Table column padding**: Manual multi-space alignment inside Markdown table cells may normalize to canonical column spacing.
2. **Excessive blank lines**: More than two consecutive blank lines outside code or HTML blocks normalize to standard paragraph breaks.
3. **Reference-style link definitions**: Reference link definitions standardize spacing and block placement during AST emission.
4. **Ordered list delimiter spacing**: Ordered list items sequentially normalize inconsistent delimiter spacing.
5. **Hard line-break markers**: Trailing two-space vs. backslash hard-break markers follow canonical block formatting.

If a repository file relies on strict custom whitespace in one of those five patterns and you only need a targeted text change, switch to **View → Source Code Mode** (<kbd>CmdOrCtrl</kbd>+<kbd>/</kbd>) to edit the exact raw characters.

## Related guides

- [Basics](BASICS.md) — opening folders, Quick Open, and sidebar navigation
- [Editing in depth](EDITING.md) — Source Code Mode, section folding, and tables
- [FAQ](FAQ.md) — full Q&A on Git round-trip fidelity and file ownership
- [Typora vs MarkText vs Inkiva](/compare/typora/) and [Inkiva vs MarkText](/compare/marktext/)
