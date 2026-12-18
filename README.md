<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文（墨映）</a></p>

<p align="center">
  <img src="docs/assets/inkiva-logo.svg" alt="Inkiva" width="120" height="120">
</p>

<h1 align="center">Inkiva</h1>

<p align="center">
  <strong>Inkiva — A free, open-source WYSIWYG Markdown editor for Windows and macOS.</strong><br>
  Write in Markdown while the document stays visible.
</p>

<p align="center">
  <sub>Available for Windows x64 and macOS Intel or Apple Silicon.</sub>
</p>

<p align="center">
  <a href="https://www.inkiva.net">Website</a> · <a href="https://github.com/Bulls1986/Inkiva/releases"><img src="https://img.shields.io/github/downloads/Bulls1986/Inkiva/total?label=downloads" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" alt="GPL-3.0 license"></a>
  <a href="https://github.com/Bulls1986/Inkiva"><img src="https://img.shields.io/badge/source-GitHub-181717.svg" alt="GitHub repository"></a>
</p>

## What is Inkiva?

Inkiva is a desktop Markdown editor built around a calm, document-first writing experience. The rendered document stays in view while you write, so headings, emphasis, links, lists, tables and code blocks are easier to compose and review. When comparison helps, an optional second pane keeps another document close without changing the files themselves.

Inkiva is designed for people who want the portability of Markdown with the immediacy of a visual editor:

- Realtime WYSIWYG Markdown editing with persistent heading folding, keyboard/outline fold sync, `Alt/Option+Up/Down` line/block move, Outline drag-and-drop & keyboard section reorder, live heading numbers (`H2–H6`, zero `.md` mutation), configurable bottom overscroll and Git-friendly round-trip fidelity.
- CommonMark, GitHub Flavored Markdown, 5 standard GitHub Alerts, collapsible callouts, YAML frontmatter folding, standalone image captions (`<figure>/<figcaption>`) and footnotes.
- Recent documents, Quick Open, collapsible workflow starter cards, a zero-disk-write **60s Interactive Sandbox** (**Help → 60s Interactive Sandbox...**), rate-limited contextual micro-hints, bilingual natural-intent command palette, `Cmd/Ctrl+?` 5-engine shortcut cheatsheet, non-blocking upgrade **What's New** capsule, sidebar hidden-file toggle, tabs (reopen closed tab, open-policy preferences, drag-to-split), wide-screen right-pinned Outline, find/replace, folder-wide batch replace, live keyword search in Preferences & Keybindings, CLI `file.md:line[:col]` launch and one-click `inkiva` PATH installer UI (Windows & macOS).
- Standard relative Markdown links with backlinks, explicit rename/move repair choices and `.assets` folder rename protection.
- External file change SHA-256 hot-reload, per-tab Read-Only Mode, non-blocking dirty-tab conflict/unlink bars, local history snapshots with named checkpoints and external-sync diff review/one-click rollback, autosave, recovery protection and in-app update checks.
- Editable dual-pane split workspace (`WYSIWYG + Source` live mirror & `Dual Document`), CodeMirror 6 source mode with multi-cursor/smart indent, direct CM6 fast-open for `.json`/`.yaml`/`.toml`/`.txt`, and `---` Slideshow presentation mode.
- Local-first AI bidirectional workflow helpers (zero built-in chat bloat): lossless AI paste cleanup, CLI `--wait` / `stdin` / `--from-clipboard`, standalone `@inkiva/cli` & stdio `@inkiva/mcp` (`inkiva-cli mcp install`), `AGENTS.md`/`CLAUDE.md`/`SKILL.md` Spec Lint, zero-pollution inline review annotations with one-click Review Prompt copy, status-bar offline token estimator, Go to Line, and multi-document/cross-section AI Context Bundle packaging.
- Zero-vault standard relative Markdown link autocomplete, lossless YAML Frontmatter property bar & local templates, `<details>/<summary>` WYSIWYG toggle, wide-table scroll cues & sorting, code block copy/fold, image/diagram `ImageLightbox` zoom, CSS snippets & Typora `.css` theme import, and document view-state Back/Forward navigation.
- Offline simultaneous multi-language spellchecking on Windows and native system spellchecking on macOS, KaTeX math expressions (with global custom macros & LRU cache), and off-screen lazy-rendered Mermaid/PlantUML diagrams with hover SVG copy & zoom toolbar.
- Focus mode, typewriter mode and syntax-highlighted source-code mode.
- Light, Dark and Paper themes, syntax highlighting and configurable keyboard shortcuts.
- Direct image paste with naming templates, Excel/CSV/HTML table paste and safe unused local image cleanup.
- Export to self-contained single-file HTML, clean rich-text copy and paginated PDF with live preview.
- Native desktop packages for Windows x64 and macOS Intel / Apple Silicon.

[简体中文使用手册 / Chinese user guide](https://www.inkiva.net/docs/zh-CN/introduction/)

## Download

Download the latest builds from [GitHub Releases](https://github.com/Bulls1986/Inkiva/releases).

| Platform            | Package                              |
| ------------------- | ------------------------------------ |
| Windows x64         | `inkiva-win-x64-<version>-setup.exe` |
| macOS Intel         | `inkiva-mac-x64-<version>.dmg`       |
| macOS Apple Silicon | `inkiva-mac-arm64-<version>.dmg`     |

> **macOS note:** Builds are currently unsigned and not notarized. For an initial fresh install, drag `Inkiva.app` into `/Applications` and run `sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app` once in Terminal; subsequent updates from a writable `/Applications` folder support in-app SHA-256 verified overwrite updates. See the [Installation guide](https://www.inkiva.net/docs/installation/) for details.

Inkiva is currently in active development. The supported release targets are intentionally limited to Windows x64 and macOS Intel/Apple Silicon while packaging and updater contracts mature.

## Build from source

Requirements:

- Node.js `>=22.22.2`
- pnpm `>=10`

```bash
git clone https://github.com/Bulls1986/Inkiva.git
cd Inkiva
pnpm install
pnpm run dev
```

Useful commands:

```bash
pnpm run build:unpack
pnpm run build:win:x64
pnpm run build:mac:x64
pnpm run build:mac:arm64
pnpm run lint
pnpm run typecheck
pnpm run test:unit
```

## Project status

Inkiva is a rebranded and actively developed derivative project. Product branding, packaging, editor behavior and documentation may continue to evolve while compatibility and Markdown portability remain priorities.

## Acknowledgements

Inkiva is based on and gratefully acknowledges [MarkText](https://github.com/marktext/marktext), the original open-source Markdown editor whose code, architecture and contributor work form the upstream foundation for this project.

The original MarkText copyright, source attribution and required license notice are retained in [NOTICE.md](NOTICE.md). This preserves the upstream provenance and notice requirements without changing Inkiva's project-level license to MIT. Third-party package notices are available in [`packages/desktop/build/THIRD-PARTY-LICENSES.txt`](packages/desktop/build/THIRD-PARTY-LICENSES.txt).

Free code signing provided by SignPath.io, certificate by SignPath Foundation.

## License

Inkiva project-level work is distributed under the [GNU General Public License v3.0](LICENSE). MarkText copyright, source attribution and required license notices are retained in [NOTICE.md](NOTICE.md); retaining them does not make MIT the project-level license of Inkiva. Third-party package notices are listed in [`packages/desktop/build/THIRD-PARTY-LICENSES.txt`](packages/desktop/build/THIRD-PARTY-LICENSES.txt).
