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

## Inkivaya Engine Performance

Measured on macOS Apple M5 Pro (`Electron 45.6.1`, 500K / 1M rich CJK Markdown fixtures, `pr559-verify/run1` & `run2`: **21/21 PASS**) against Inkiva's legacy Muya engine (`2026-12-20` baseline) — no third-party competitor scores are mixed in:

| Benchmark | Inkivaya (`v0.16.0`) | Legacy Muya | Gain |
| :--- | ---: | ---: | :--- |
| 8-Tab cold switch (`500K/1M p95`) | **6.9 ms** | 255.8 ms | **37.07× faster** |
| Cold open to editable (`500K/1M p95`) | **16.1 ms** (R2: 15.1 ms) | 261.1 ms | **16.22×–17.29× faster** |
| Rich CJK typing (`p95 / p99`) | **0.2 ms / 0.9 ms** | 0.8 ms / 2.3 ms | **4× faster at p95** |
| Save main thread (`p95`) | **0.1 ms** | 1.5 ms | **15× faster** |
| Untouched-paragraph byte drift on save | **0 count** | 1,740 count | **0 drift** |
| Cold tab resident memory | **0.511 MB** | 3.541 MB | **6.93× less RAM** |

Prior M4 record & updates: CommonMark 0.31.2 **99.23%**, GFM 0.29 **96.43%**, 5.24 MB large-doc E2E **1.72× faster**, 30-min soak **0 crashes**, and macOS delta v2 updates **~92% smaller** after `v0.16.0`.

**`v0.16.1` "Effortless Speed" highlights** (scoped separately from System A M5 Pro A/B baseline `2b54f8ef`):
- **Hot-path algorithms (`#566`, microbench median)**: 50k viewport highlight pruning **146× / 223×**, 10k GFM emphasis parse **283×**, 50k priority-range sort **7.4×**.
- **Startup & CSS (`#567`, build artifact)**: entry CSS raw `236.12 → 91.68 KB` (**-61.2%**), gzip `32.65 → 14.42 KB` (**-55.8%**), plus 42/43 deferred IPC lazy proxies.
- **B-Tree index & cold tab (`#569`, microbench & snapshot)**: 20k-block head insert/delete **62×–109×**; 1M-char (15,374-block) cold tab **`1.0886 MB < 1.2 MB`**.
- **Zero-jank media & diagrams (`#568`, CI L1 Run `50824065422`)**: local 5-format header pre-read, remote `Range <= 32KB` probe + `remoteImageGuard`, diagram height LRU, and `120ms` scroll-idle anchoring (`0` offscreen requests/decodes, `0` first-screen sync renders).
- **Zero-load plugins (`#570`, source bytes & unit tests)**: `@inkiva/kernel` `LazyPluginRegistry` (`active = 0` at startup, auto-wake, idle disposal); kernel source **`15,849 B < 16,384 B`**.
- **Automated gates (`63ab707f`)**: L0 headless kernel gate **13/13 PASS** (`490.6 ms`: `G1 typing p95 = 0.0468 ms`, `G3 save-main p95 = 0.0011 ms / byteDrift = 0`, `L0-incremental-full-dom-rebuild = 0`); Remote Linux SwiftShader CI L1 hard gate **27/27 PASS** (Run `50824065422`; note `fast-save-50k-p95 = 98.81 ms` reflects two shared CI disk `fsync` spikes while median `p50` was `14.45 ms`).

See the full bilingual tables and methodology at [inkiva.net/benchmarks](https://www.inkiva.net/benchmarks/).

## What is Inkiva?

Inkiva is a desktop Markdown editor built around a calm, document-first writing experience. The rendered document stays in view while you write, so headings, emphasis, links, lists, tables and code blocks are easier to compose and review. When comparison helps, an optional second pane keeps another document close without changing the files themselves.

Inkiva is designed for people who want the portability of Markdown with the immediacy of a visual editor:

- Realtime WYSIWYG Markdown editing with persistent heading folding, unified Outline/editor heading collapse sync, `Alt/Option+Up/Down` line/block move, same-level Outline drag-and-drop & keyboard section reorder, canvas edge width drag, live heading numbers (`H2–H6`, zero `.md` mutation), configurable bottom overscroll and Git-friendly round-trip fidelity.
- CommonMark, GitHub Flavored Markdown, 5 standard GitHub Alerts, collapsible callouts, definition lists, YAML frontmatter folding, standalone image captions (`<figure>/<figcaption>`) and footnotes.
- Recent documents, Quick Open, cross-workspace switcher (`Command/Ctrl+Shift+O`), minimal welcome surface, localized command palette (`All` / `Recent` filters), `Cmd/Ctrl+?` jumping directly to **Preferences → Keybindings**, zero-vault folder view morphing (File Tree, Table, Kanban, Timeline/Gantt, `.canvas` 2D board), favorites pinning, sidebar hidden-file toggle, 3-panel sidebar (**Files**, **Search**, **Outline**), tabs (reopen closed tab, open-policy preferences, drag-to-split), wide-screen right-pinned Outline, find/replace, folder-wide batch replace & link refactoring, live keyword search in Preferences & Keybindings, CLI `file.md:line[:col]` launch and one-click `inkiva` PATH installer UI (Windows & macOS).
- Standard relative Markdown links with backlinks, explicit rename/move repair choices, `.assets` folder rename & unified PDF/media archive protection, and safe cross-file embeds & live source-line/metric links.
- External file change SHA-256 hot-reload, OS read-only cues & save-failure Save As recovery, per-tab Read-Only Mode, non-blocking dirty-tab conflict/unlink bars, single-document AES-256-GCM + Scrypt local encryption, local history snapshots with named checkpoints, sidecar inline Track Changes / 3-way merge / read-only Git Gutter (`view.inline-review`), autosave, recovery protection and in-app update checks (with macOS `app.asar` + `app.asar.unpacked` delta v2 updates after the release following `v0.15.1`).
- Editable dual-pane split workspace (`WYSIWYG + Source` live mirror & `Dual Document`), CodeMirror 6 source mode with multi-cursor/smart indent, direct CM6 fast-open for `.json`/`.yaml`/`.toml`/`.txt`, `---` Slideshow presentation mode, and multi-chapter reading / outline corkboard.
- Local-first AI & developer workflow helpers (zero built-in chat bloat): lossless AI paste cleanup, CLI `--wait` / `stdin` / `--from-clipboard`, standalone `@inkiva/cli` & stdio `@inkiva/mcp` (`.inkivaignore`, `--allow`/`--deny`, `mcp scope-check`, `inkiva-cli mcp install`), `AGENTS.md`/`CLAUDE.md`/`.cursor/rules` drift guard, sidecar review bundles, `Token-Diet` & status-bar offline token estimator, `llms.txt` generation, `.inkivarc.json` project rules, and opt-in per-directory local hooks.
- Zero-vault standard relative Markdown link autocomplete, lossless YAML Frontmatter property bar & local templates, `<details>/<summary>` WYSIWYG toggle, wide-table scroll cues, sorting & lightweight formulas, code block line highlights/copy/fold & opt-in executable/HTTP blocks, image/diagram `ImageLightbox` zoom & mosaic/arrow redaction, `.svg` vector whiteboard, CSS snippets & Typora `.css` theme import, custom snippets/text transforms, and document view-state Back/Forward navigation.
- Offline simultaneous multi-language spellchecking on Windows, native system spellchecking on macOS, opt-in local/external LanguageTool plugin (off by default), KaTeX math expressions (with keyword autocomplete, global custom macros & LRU cache), BibTeX / CSL-JSON citations (`[@key]`), and off-screen lazy-rendered Mermaid/PlantUML/D2/Typst diagrams.
- Focus mode, typewriter mode and syntax-highlighted source-code mode.
- Light, Dark and Paper themes (with unified token palette and CodeMirror 6 dark theme), syntax highlighting and configurable keyboard shortcuts.
- Direct image paste with naming templates & optional WebP compression, EXIF/GPS auto-stripping, native offline OCR capsule (macOS Vision / Windows WinRT), PicList & Custom CLI image uploaders, Excel/CSV/HTML table paste, and safe unused local image cleanup.
- Export to self-contained single-file HTML, clean rich-text copy, paginated PDF with live auto-preview, publishing presets (A4/Letter/A5 and `More…` A3/A6/B5/Legal/Tabloid/custom) & Print Tweaker, local Typst PDF, Pandoc DOCX/ODT/EPUB 3/PPTX, Portable ZIP, TextBundle v2 / TextPack, multi-document book merge, single-directory batch export, pre-publish preflight/redaction (`file.preflight-check`), and opt-in blog draft plugins.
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
