# Command Line Interface

```
Usage: inkiva [commands] [path ...]

  Available commands:

        --debug                   Enable debug mode
        --safe                    Disable plugins and other user configuration
    -n, --new-window              Open a new window on second-instance
    -w, --wait                    Wait for the opened file(s) to close before exiting ($EDITOR mode)
        --from-clipboard          Open clipboard text immediately as a new untitled draft
        --user-data-dir           Change the user data directory
        --disable-gpu             Disable GPU hardware acceleration
        --disable-spellcheck      Disable the spell checker for this session
    -v, --verbose                 Be verbose
        --version                 Print version information
    -h, --help                    Print this help message
```

`inkiva` should point to your installation of Inkiva. You can pass a file path with an optional line and column suffix (`file.md:line` or `file.md:line:col`, e.g. `inkiva README.md:42:5`) to open the document and scroll directly to that position; if the target file does not exist, Inkiva falls back safely without crashing. Pass `-` to read Markdown directly from `stdin` (e.g. `claude -p "draft" | inkiva -`), or use `-w, --wait` to configure Inkiva as a blocking `$EDITOR` for Git or terminal AI tools.

## Installing `inkiva` in PATH

On Windows and macOS, you can install or uninstall the `inkiva` command with live status detection from **Preferences → General**, the Command Palette, or the **Help** menu (hidden on unsupported Linux builds):

- **macOS**: Moves or links `inkiva` into your PATH; if launched from a read-only DMG or App Translocation path, Inkiva prompts you to drag `Inkiva.app` into `/Applications` first.
- **Windows**: Creates a user-level `inkiva.cmd` shim in `%LOCALAPPDATA%\Inkiva\bin` and updates your user `PATH` without requiring administrator privileges.

If you prefer a manual shell setup on macOS, you can also create an alias:

```sh
alias inkiva="/Applications/Inkiva.app/Contents/MacOS/Inkiva"
```

## Standalone `@inkiva/cli` & `@inkiva/mcp` (v0.14.0)

In addition to the desktop `inkiva` launcher (`--wait`, `-` stdin pipe, `--from-clipboard`, `file.md:line[:col]`), Inkiva ships standalone zero-bloat packages for AI coding tools:

- **`@inkiva/cli` (`inkiva-cli`)**: `outline <file>`, `section <file> <heading>`, `search <query> [--root <dir>]`, `tokens <path>`, `bundle <files...>`, `mcp serve`, `mcp scope-check`, and `mcp install --client claude-code|cursor|codex`.
- **`@inkiva/mcp` (`inkiva-mcp`)**: Read-only JSON-RPC 2.0 `stdio` MCP server (no background HTTP daemon). Run `inkiva-cli mcp install --client claude-code` (or `cursor` / `codex`) to register it automatically.

### Workspace scope: `.inkivaignore`, `--allow` / `--deny`, `scope-check`

`mcp serve`, `mcp install` and `mcp scope-check` accept declarative workspace-scope flags that control which files the read-only MCP server may see:

```
inkiva-cli mcp serve [--root <dir>] [--allow <glob,...>] [--deny <glob,...>]
inkiva-cli mcp install --client claude-code [--root <dir>] [--allow <glob,...>] [--deny <glob,...>] [--dry-run] [--config <path>]
inkiva-cli mcp scope-check [--root <dir>] [--allow <glob,...>] [--deny <glob,...>] [--json]
```

- **`.inkivaignore`**: place a `.inkivaignore` file at the workspace root to exclude paths declaratively — one glob rule per line; `#` comments and blank lines are allowed. Negation patterns (`!`) are not supported and raise an error.
- **Glob semantics**: `*` matches within a single path segment, `**` crosses segments, `?` matches one character, `[...]` character classes (with `!`/`^` negation inside the class); a trailing `/` restricts a rule to directories; a leading `/` anchors a rule to the workspace root; a pattern without a slash matches at any depth.
- **Hard-ignored directories**: `.git` and `node_modules` are always excluded and cannot be allowed.
- **Precedence**: hard-ignored → `.inkivaignore` → `--deny` → `--allow` allowlist. When `--allow` is given, files outside it are denied. Symlinks are resolved to real paths: a symlink whose target is ignored/denied, lies outside the allowlist, or escapes the workspace root is denied.
- **`mcp install` persistence**: `--allow` / `--deny` given to `mcp install` are recorded into the generated MCP client command (`mcp serve --root <dir> --allow … --deny …`), and a scope preview is produced at install time.
- **`scope-check`**: previews the effective rules and per-file counts (allowed / denied, with sample paths and matched rules) without starting the server; `--json` emits a machine-readable report.

Scope enforcement applies at the file-access layer (`resolveSafeDocPath` and directory walks), so every tool call is bounded by the same rules.

## `llms.txt` generation, `.inkivarc.json` & explicit local hooks (v0.15.0)

- **`llms.txt` generation (`BL-119`)**: From **View: Live Links Workbench** (`view.live-links`) → **AI Chunk Perspective & llms.txt**, generate and copy an `llms.txt` summary for your current document or workspace.
- **`.inkivarc.json` project rules (`BL-130`)**: Define workspace-level glossary terms, custom sensitive patterns, and preflight rules in `.inkivarc.json` (max `256 KB`).
- **Explicit per-directory local hooks (`BL-131`)**: Run trusted local scripts from `file.preflight-check` with per-directory trust, per-run confirmation dialogs, no `shell: true`, and automatic disablement in read-only or encrypted documents.
