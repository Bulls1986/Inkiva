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
