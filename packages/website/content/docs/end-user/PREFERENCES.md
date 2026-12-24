# Preferences

Preferences can be changed in the settings window (which includes a live keyword search box with a clear button and empty state) or in `preferences.json` in the [application data directory](APPLICATION_DATA_DIRECTORY.md). The tables below describe the packaged defaults for a new profile. Existing profiles keep their own values, and values accepted by the application are defined in `packages/desktop/src/main/preferences/schema.json`.

The shipped default file is `packages/desktop/static/preference.json`. If a setting appears different after an upgrade, check the value in your own `preferences.json` first.

## General

| Key                    | Type    | Default       | Description                                                                                                      |
| ---------------------- | ------- | ------------- | ---------------------------------------------------------------------------------------------------------------- |
| autoSave               | Boolean | `true`        | Automatically save the document after a change.                                                                  |
| autoSaveDelay          | Number  | `5000`        | Delay in milliseconds before an automatic save. Minimum `1000`.                                                  |
| autoReloadOnExternalChange | Boolean | `true`    | Automatically hot-reload clean documents when modified externally (decoupled from `autoSave`).                   |
| openFilesReadOnlyByDefault | Boolean | `false`   | Open existing files in Read-Only Mode by default (new untitled drafts remain editable).                          |
| hotExitEnabled             | Boolean | `false`   | Keep unsaved drafts and dirty changes in internal recovery storage on exit without save prompts (`BL-134`). To prevent plaintext writes, unsaved encrypted documents still prompt for save confirmation on exit. |
| hotExitScratchDirectory    | String  | `""`      | Optional folder where untitled drafts are saved as Markdown files on exit when `hotExitEnabled` is enabled.      |
| blockRemoteImages          | Boolean | `false`   | Block loading of remote http(s) images (offline privacy mode, Preferences → General → **Privacy & Security**): cancels outbound requests for remote images and shows lightweight placeholders; local images are unaffected. See [Image support](IMAGES.md). |
| titleBarStyle          | String  | `custom`      | Windows titlebar style: `custom` or `native`.                                                                    |
| openFilesInNewWindow   | Boolean | `false`       | Open a file in a new window instead of the current window.                                                       |
| sidebarOpenMode        | String  | `newTab`      | How files open when clicked in the sidebar: `newTab` or `replaceCurrent`.                                        |
| externalOpenMode       | String  | `currentWindowTab` | How external files open from the OS or CLI: `currentWindowTab` or `newWindow`.                              |
| newTabPosition         | String  | `end`         | Where newly opened tabs are inserted in the tab bar: `rightOfCurrent` or `end`.                                  |
| openFolderInNewWindow  | Boolean | `false`       | Open a folder in a new window instead of the current window.                                                    |
| zoom                   | Number  | `1.0`         | Application zoom level, from `0.5` to `2.0`.                                                                     |
| hideScrollbar          | Boolean | `false`       | Hide editor scrollbars.                                                                                          |
| wordWrapInToc          | Boolean | `false`       | Wrap long heading labels in the Outline panel.                                                                  |
| fileSortBy             | String  | `created`     | Sort files in an opened folder by `created`, `modified`, or `title`.                                            |
| fileSortOrder          | String  | `asc`         | Sort files in ascending (`asc`) or descending (`desc`) order.                                                   |
| startUpAction          | String  | `restoreAll`  | Startup behavior: `folder`, `openLastFolder`, `blank`, or `restoreAll`.                                         |
| defaultDirectoryToOpen | String  | `""`          | Folder to open when `startUpAction` is `folder`.                                                                |
| language               | String  | `zh-CN`       | Display language.                                                                                               |
| restoreLayoutState     | Boolean | `true`        | Restore open tabs and layout on startup.                                                                         |
| openedFilesInSidebar   | Boolean | `true`        | Show the Opened Files subsection in the Files panel.                                                            |
| shortcutStyle          | String  | `typora`      | Shortcut preset: `typora` or `marktext`. See [Key bindings](KEYBINDINGS.md).                                     |
| treePathExcludePatterns | Array of Strings | `[]` | Glob patterns excluded from the Files tree.                                                                  |

On Windows and macOS, **Preferences → General** also includes a **Command Line Interface (`inkiva`)** card with live PATH status detection and one-click Install / Uninstall buttons (see [Command Line Interface](CLI.md)), as well as the **Progressive Discovery & Onboarding** section to toggle **Show contextual discovery micro-hints** (non-blocking 6s tips, max 2 per session, `>= 3 min` apart) or **Reset all onboarding guides**.

## Editor

| Key                                | Type    | Default            | Description                                                                                                      |
| ---------------------------------- | ------- | ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| editorFontFamily                   | String  | `Georgia`           | Writing-surface font family.                                                                                     |
| fontSize                           | Number  | `18`               | Editor font size in pixels, from `12` to `32`.                                                                   |
| lineHeight                         | Number  | `1.7`              | Editor line height, from `1.2` to `2.0`.                                                                         |
| paragraphSpacing                   | Number  | `0.75`             | Spacing between paragraphs.                                                                                      |
| wrapCodeBlocks                     | Boolean | `false`            | Wrap long lines inside code blocks.                                                                              |
| editorLineWidth                    | String  | `780px`            | Maximum writing-surface width. Accepts an empty value or a `ch`, `px`, or `%` value.                            |
| codeFontSize                       | Number  | `14`               | Font size inside code blocks, from `12` to `28`.                                                                 |
| codeFontFamily                     | String  | `DejaVu Sans Mono` | Code-block font family.                                                                                          |
| codeBlockLineNumbers               | Boolean | `false`            | Show line numbers inside code blocks.                                                                            |
| trimUnnecessaryCodeBlockEmptyLines | Boolean | `false`            | Trim empty lines at the beginning and end of code blocks (existing profiles keep their saved value). |
| autoPairBracket                    | Boolean | `true`             | Auto-close brackets while editing.                                                                               |
| autoPairMarkdownSyntax             | Boolean | `true`             | Auto-close Markdown delimiters while editing.                                                                    |
| autoPairQuote                      | Boolean | `true`             | Auto-close quotation marks while editing.                                                                       |
| autoReplaceEnabled                 | Boolean | `false`            | Enable smart typography replacements while typing (skipped in code, math, frontmatter, and URLs; `BL-137`).     |
| autoReplaceEnabledPresets          | Array of Strings | `["dash", "arrow", "notEqual", "ellipsis", "smartQuotes"]` | Enabled built-in smart typography replacement presets.                                   |
| customAutoReplaceRules             | Array of Objects | `[]`               | Custom space-triggered auto-replace rules (`id`, `trigger`, `replacement`, optional `enabled`).                 |
| endOfLine                          | String  | `default`          | Newline style: `default`, `lf`, or `crlf`.                                                                       |
| defaultEncoding                    | String  | `utf8`             | Default file encoding.                                                                                            |
| autoGuessEncoding                  | Boolean | `true`             | Guess a file's encoding when opening it.                                                                         |
| autoNormalizeLineEndings           | Boolean | `false`            | Normalize line endings when opening a file.                                                                      |
| trimTrailingNewline                | Number  | `2`                | Trailing-newline behavior: `0` trim all, `1` ensure one, `2` auto-detect, `3` disabled.                         |
| textDirection                      | String  | `ltr`              | Writing direction: `ltr` or `rtl`.                                                                               |
| hideQuickInsertHint                | Boolean | `false`            | Hide the empty-paragraph hint for the `/` quick-insert menu.                                                    |
| hideLinkPopup                      | Boolean | `false`            | Hide the link popup shown when hovering over a link.                                                            |
| autoCheck                          | Boolean | `false`            | Automatically check related task items when one is toggled.                                                     |
| wordCountExcludeFrontmatter        | Boolean | `true`             | Exclude YAML frontmatter from document word count.                                                               |
| editorBottomOverscroll             | Boolean | `true`             | Add `100vh` bottom overscroll space in WYSIWYG and Source Code modes (`64px` compact margin when disabled).     |
| editorAutoNumberingHeadings        | Boolean | `false`            | Display live AST-backed heading numbers (`H2–H6`, skipping `H1`) in the editor without modifying Markdown files. |

The Editor page exposes the writing-surface controls described above:

![Real Windows v0.8.0 Preferences window on the Editor page](../assets/inkiva-settings-editor.png)

## Markdown

| Key                          | Type    | Default | Description                                                                                             |
| ---------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------- |
| preferLooseListItem          | Boolean | `true`  | Prefer loose list items when serializing lists.                                                         |
| bulletListMarker             | String  | `-`     | Bullet marker: `-`, `*`, or `+`.                                                                        |
| orderListDelimiter           | String  | `.`     | Ordered-list delimiter: `.` or `)`.                                                                     |
| tabSize                      | Number  | `4`     | Number of spaces represented by a tab.                                                                  |
| listIndentation              | Mixed   | `1`     | List indentation: `dfm`, `tab`, or a number from `1` to `4`.                                            |
| frontmatterType              | String  | `-`     | Front matter delimiter: `-` (YAML), `+` (TOML), `;` (JSON), or `{` (JSON).                              |
| superSubScript               | Boolean | `false` | Enable pandoc-style superscript and subscript syntax.                                                   |
| footnote                     | Boolean | `true`  | Enable footnote syntax (existing profiles keep their saved value).                                      |
| strictDoubleTildeStrikethrough | Boolean | `false` | Require double tildes (`~~`) for strikethrough and keep single tildes as plain text (`BL-139`).       |
| isHtmlEnabled                | Boolean | `true`  | Render inline HTML.                                                                                      |
| isGitlabCompatibilityEnabled | Boolean | `false` | Enable GitLab compatibility mode.                                                                        |
| sequenceTheme                | String  | `hand`  | Sequence-diagram style: `hand` or `simple`.                                                              |
| plantumlServer               | String  | `https://www.plantuml.com/plantuml` | PlantUML server used to render PlantUML diagrams.                                      |

## Appearance

| Key               | Type    | Default | Description                                                                                   |
| ----------------- | ------- | ------- | --------------------------------------------------------------------------------------------- |
| theme             | String  | `light` | Current appearance: `light`, `dark`, or `paper`. See [Appearances](THEMES.md).                |
| followSystemTheme | Boolean | `false` | Switch between the configured light and dark appearances with the operating system.           |
| lightModeTheme    | String  | `light` | Appearance used for system light mode when `followSystemTheme` is enabled.                   |
| darkModeTheme     | String  | `dark`  | Appearance used for system dark mode when `followSystemTheme` is enabled.                    |

## Spelling

| Key                    | Type    | Default | Description                                                                      |
| ---------------------- | ------- | ------- | -------------------------------------------------------------------------------- |
| spellcheckerEnabled    | Boolean | `false` | Enable spell checking.                                                          |
| spellcheckerNoUnderline | Boolean | `false` | Keep spell checking enabled without underlining misspelled words.               |
| spellcheckerLanguage   | String  | `en-US` | Default spell-checking language, using a BCP-47 language tag.                   |
| spellcheckerLanguages  | Array of Strings | `["en-US"]` | Enabled spell-checking languages for parallel checking.          |

## Image

| Key                          | Type    | Default | Description                                                                                  |
| ---------------------------- | ------- | ------- | -------------------------------------------------------------------------------------------- |
| imageInsertAction            | String  | `path`  | Default local-image action: `upload`, `folder`, or `path`.                                  |
| imagePreferRelativeDirectory | Boolean | `false` | Prefer copying images into a relative directory.                                            |
| imageRelativeDirectoryBase   | String  | `file`  | Anchor relative images to the document (`file`) or project root (`folder`).                |
| imageRelativeDirectoryName   | String  | `assets`            | Folder name or path for copied images. Supports the `${filename}` variable.                 |
| imageNamingPreset            | String  | `timestamp`         | Default filename preset when pasting or saving local images (`timestamp`, `filename-timestamp`, `prompt`). |
| imageNamingTemplate          | String  | `image-${timestamp}` | Filename template applied to pasted images.                                                |
| imagePromptRenameOnPaste     | Boolean | `false`             | Prompt for an image filename after pasting an image.                                        |

## Editable via file

The following entries are marked `--internal` in the schema. They have no settings-window control and must be edited directly in `preferences.json`.

### View

| Key                   | Type    | Default | Description                                                               |
| --------------------- | ------- | ------- | ------------------------------------------------------------------------- |
| sideBarVisibility     | Boolean | `true`  | Initial sidebar visibility.                                               |
| tabBarVisibility      | Boolean | `true`  | Initial tab-bar visibility.                                               |
| sourceCodeModeEnabled | Boolean | `false` | Initial source-code mode.                                                 |
| pinOutlineRight       | Boolean | `false` | Pin Outline to a right sidebar when window width is `>=1200px`.            |

### General (internal)

| Key              | Type   | Default | Description                                                   |
| ---------------- | ------ | ------- | ------------------------------------------------------------- |
| lastOpenedFolder | String | `""`    | Last folder opened, used when restoring the previous session. |
| treeShowHiddenFiles | Boolean | `false` | Show hidden files and dot-directories in the sidebar Files tree (decoupled from `searchIncludeHidden`; `.git/` and `node_modules/` remain hard-ignored). |
| showImageCaption | Boolean | `true` | Render captions below standalone images in the editor. |
| fallbackImageCaptionToAlt | Boolean | `false` | Fall back to Alt text when a standalone image has no Title. |

### Custom CSS

| Key       | Type   | Default | Description                                                                           |
| --------- | ------ | ------- | ------------------------------------------------------------------------------------- |
| customCss | String | `""`    | CSS appended after the active application appearance stylesheet.                      |

### File system / Searcher

| Key                  | Type             | Default | Description                                                                                  |
| -------------------- | ---------------- | ------- | -------------------------------------------------------------------------------------------- |
| searchExclusions     | Array of Strings | `[]`    | Filename glob patterns excluded from in-folder search.                                      |
| searchMaxFileSize    | String           | `""`    | Maximum search size, such as `50K`, `10M`, or `2G`; empty means unlimited.                   |
| searchIncludeHidden  | Boolean          | `false` | Include hidden files and directories in folder search (independent of `treeShowHiddenFiles`). |
| searchNoIgnore       | Boolean          | `false` | Ignore ignore-files such as `.gitignore`.                                                  |
| searchFollowSymlinks | Boolean          | `true`  | Follow symbolic links while searching.                                                     |

### Markdown (compatibility)

| Key                | Type   | Default | Description                                                                                                  |
| ------------------ | ------ | ------- | ------------------------------------------------------------------------------------------------------------ |
| preferHeadingStyle | String | `atx`   | Heading style: `atx` or `setext`. Compatibility key in `preferences.json`; no longer shown in the settings UI. |

### Watcher

| Key               | Type    | Default | Description                                                                    |
| ----------------- | ------- | ------- | ------------------------------------------------------------------------------ |
| watcherUsePolling | Boolean | `false` | Use polling for file changes; useful for network shares but more CPU-intensive. |

### v0.13.0 Additions (KaTeX Macros & Theme CSS Snippets)

| Key | Type | Default | Description |
| --- | --- | ------- | ----------- |
| `katexMacros` | Object | `{}` | Global custom KaTeX LaTeX macro definitions applied across inline math, block math, and HTML/PDF export. |

Toggleable user CSS snippets and safe imported Typora `.css` themes are managed in **Preferences → Theme / Appearance** as standalone snippet files inside the application data directory (synchronized via `mt::css-snippets::*` IPC rather than stored in `preferences.json`).

### v0.14.0 & v0.15.0 Additions (Privacy, Plugins, WebP & Snippets)

| Key | Type | Default | Description |
| --- | --- | ------- | ----------- |
| `blockRemoteImages` | Boolean | `false` | Cancel outbound remote http(s) image requests and show placeholders (`BL-057`, with per-tab allow-once). |
| `customSnippets` | Array | `[]` | Custom editor snippet definitions (`BL-080`). |
| `imageWebpCompressionEnabled` | Boolean | `false` | Compress pasted local images to WebP (`BL-061`). |
| `imageWebpCompressionQuality` | Number | `82` | WebP compression quality (`1`–`100`). |
| `imageWebpCompressionMaxWidth` | Number | `1920` | Maximum pixel width when compressing pasted WebP images. |
| `bibtexPluginEnabled` | Boolean | `false` | Enable BibTeX / CSL-JSON citation lookup (`BL-063`). |
| `bibtexLibraryPath` / `bibtexCslPath` | String | `""` | Paths to your `.bib`/`.json` library and `.csl` style file. |
| `languagetoolPluginEnabled` | Boolean | `false` | Enable optional LanguageTool grammar & style checking (`BL-066`, PR #428). |
| `languagetoolEndpoint` | String | `"http://127.0.0.1:8081/v2/check"` | Local or external LanguageTool `/v2/check` endpoint URL. |
| `languagetoolLanguage` | String | `"auto"` | LanguageTool check language code (`auto` or BCP-47). |
| `languagetoolIgnoredRules` | Array of Strings | `[]` | Ignored LanguageTool rule IDs. |
| `styleLinterPluginEnabled` | Boolean | `false` | Enable offline style & AI-ism linter (`BL-076`, `view.style-linter`). |
| `styleLinterIgnoredItems` | Array of Strings | `[]` | Ignored style-linter rule IDs. |
| `blogPublishPluginEnabled` | Boolean | `false` | Enable optional blog draft plugin (`BL-081`, pushes **drafts only**). |
| `blogPublishPlatform` / `blogPublishEndpoint` / `blogPublishHashnodePubId` | String | `"devto"` / `"https://dev.to/api/articles"` / `""` | Target blog platform, endpoint, and Hashnode publication ID. |
| `codeRunPluginEnabled` | Boolean | `false` | Enable opt-in executable code blocks & `http` live request blocks (`BL-072`, `BL-118`, requires explicit click). |
| `codeRunTimeoutSeconds` / `codeRunMaxOutputKb` | Number | `15` / `64` | Execution timeout (seconds) and stdout/stderr cap (KB). |

### Project rules (`.inkivarc.json`), `Token-Diet` & local hooks (`BL-130`, `BL-131`)

Place a `.inkivarc.json` file (max `256 KB`) at a workspace root to configure project glossary terms, extra sensitive-pattern rules (`file.preflight-check`), and `Token-Diet` (`BL-111`) hygiene defaults. Explicit per-directory local hooks (`BL-131`) require per-directory trust and a per-run confirmation dialog (never `shell: true`), and are disabled in read-only or encrypted documents.
