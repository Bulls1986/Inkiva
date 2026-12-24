# Export a document

Inkiva brings all document exports into a single **Export Center** (**File → Export → Export…**). You can also run **File → Export → Quick Export PDF** or **Export Again** directly without opening the modal, or choose **File → Print** to open the native system print dialog directly using your saved export preferences.

The **File → Export** submenu is intentionally streamlined to 3 items (**Export…**, **Quick Export PDF**, and **Export Again**), while **File → Import** is converged into a matching 3-item submenu (**Import Document…**, **TextBundle / TextPack…**, and **Clip Web Page…**).

## Unified Export Center (6×3 matrix)

The Export Center uses a **6 formats × 3 scopes** orthogonal matrix so you can combine format and scope from one place:

| Format | Supported scopes | Notes |
| --- | --- | --- |
| **PDF Document** (`.pdf`) | Current Doc, Batch Export, Merge Book | Under **Current Doc**, switch inline between **Standard (Live Preview)** and **Typst Typeset** (`INKIVA_TYPST`). |
| **Web HTML** (`.html`) | Current Doc, Batch Export | Self-contained offline single-file HTML by default with live size estimation. |
| **Long PNG Image** (`.png`) | Current Doc | Shareable vertical long image with size check. |
| **EPUB eBook** (`.epub`) | Merge Book (auto-preselects active doc) | Single-document EPUB works without opening a folder by automatically preselecting the current document; converts via local `pandoc` (`INKIVA_PANDOC`). |
| **Word / ODT** (`.docx · .odt`) | Current Doc | Converts via local `pandoc` (`INKIVA_PANDOC`) with inline setup guidance when missing. |
| **Archive Package** (`.zip · TextBundle`) | Current Doc | Zero-dependency Portable ZIP, `.textbundle`, or `.textpack` archive. |

- **Deadlock-free scope transitions**: Selecting a format whose current scope is unavailable automatically falls back to a supported scope with a brief footer notice; unsupported scope buttons display `aria-disabled` with a tooltip explaining why.
- **Background execution & race protection**: Exports continue in a lightweight background toast after closing the modal. Switching away from **PDF × Current Doc × Standard** immediately cancels in-flight preview requests and debounce timers, and switching back reuses cached previews when settings have not changed.
- **Native print bypass**: **File → Print** opens the system print dialog directly with your saved export settings without popping up the Export Center.

![Windows v0.8.0 PDF Export Options dialog showing the live page preview alongside the five settings tabs (Page, Style, Theme, Header & Footer, Table of Contents), keep-together toggle, and Quick Export PDF action](../assets/inkiva-export.png)

Inside **PDF Document → Current Doc → Standard (Live Preview)**, the pane opens directly on the **Page** tab across five settings tabs (**Page**, **Style**, **Theme**, **Header & Footer**, and **Table of Contents**) alongside a live paginated PDF preview pane. You can keep code blocks and short tables together across page breaks, insert header/footer variable chips, inspect and locate any missing images reported before export, or use **Quick Export PDF** to reuse your last verified layout settings before committing the output file through the save dialog.

## Paginated PDF preview and saving

When exporting as PDF, Inkiva separates preview generation from writing the file to disk:

- **Generate and inspect**: Click **Generate preview** to render the paginated PDF preview inside the dialog, turn through pages, and verify the real page count and layout before saving.
- **Same-artifact save**: Clicking **Save PDF** writes the exact PDF artifact you just previewed without re-rendering it in the background.
- **Settings invalidation**: Changing page size, orientation, margins, theme, style, header/footer, or page-number settings marks the previous preview as stale and disables saving until you click **Refresh preview** to generate an updated preview.
- **Safe cancellation and failures**: Cancelling the export or hitting a save error leaves any existing destination file untouched and never alters the source Markdown file.

## Page options

For PDF export and printing, choose the page size, orientation, and margins before exporting.

- **Paper size quick presets**: pick **A4**, **Letter**, or **A5** in one click, or keep a custom width/height (each side at least 100 mm).
- **Margin presets**: **Compact (12 mm)**, **Standard (20 mm)**, or **Wide (28 mm)** applied to all four sides; custom per-side values are still accepted within 0–100 mm.

## Print fidelity and keep-together

**Keep code blocks and short tables together** prevents short blocks from splitting across a page break. Beyond code blocks and short tables, the same protection now covers Mermaid, flowchart, sequence, Vega-Lite, and PlantUML diagrams, display math blocks, and figures. Blocks taller than one printed page are detected automatically and allowed to split, so a very long block never strands itself behind a mostly empty page.

Print output also improves fidelity:

- **Repeating table headers**: table header and footer rows repeat at the top and bottom of every printed page.
- **Mermaid fidelity**: exported Mermaid SVGs keep their arrowheads and foreignObject labels instead of clipping them, and use the same three-theme adaptive palette (`light`, `dark`, `paper`) as the editor across HTML, PDF, and Book exports (`BL-141`).
- **No editor chrome**: editor-only UI (fold and copy buttons, diagram toolbars, remote-image banners, and other overlay controls) is hidden in PDF and print output.

## Style

Adjust the exported page without changing the document or its application appearance:

- Override the font family, font size, and line height.
- Automatically number headings.
- Show or hide front matter.

## Theme

Choose a page theme for the exported document. See [Export themes](EXPORT_THEMES.md) for the available styles and custom-theme guidance.

## Header and footer

PDF export and printing support optional headers and footers. Choose no header/footer, or use a single-cell or three-cell layout, then enter the text in the export options. Headers may be multiline; footers are single-line. Exported PDF and print footers are rendered inside CSS `@page` bottom-margin boxes so they stay clear of body lines on long documents instead of overlapping the last line of body text.

Four **header & footer presets** fill the layout fields in one click: **None**, **Minimal page** (centered `page / pages` footer), **Title + page** (centered document title header with a `page / pages` footer), and **Academic** (styled header with title and date, styled footer with filename and `page / pages`). Every field remains editable after choosing a preset.

## Explicit page breaks

Use **Paragraph → Insert Page Break** or type `/pagebreak` in an empty paragraph to insert an explicit page break block. Inkiva stores it in standard Markdown as `<!-- pagebreak -->` so exported PDFs and printed pages break cleanly at that point without proprietary syntax.

## Document import and Pandoc

Choose **File → Import → Import Document…** (or **TextBundle / TextPack…** / **Clip Web Page…**) to bring external documents into Inkiva. Built-in importers handle HTML, plain text, and TextBundle files natively; additional formats such as `.docx`, `.epub`, `.tex`, and `.rst` use Pandoc when installed. If Pandoc is not found on your system, the import dialog displays Pandoc setup guidance without modifying existing files.

For vaults exported from Notion, open the workspace folder first and then choose **Clean Notion Export** in the Import dialog to launch the **Notion Export Cleanup** batch-refactor preset (`BL-138`), which strips Notion hex ID suffixes and repairs exported Markdown links and image paths.

## Missing images in PDF export

Missing local images do not block PDF export and never rewrite your source Markdown:

- **Visible placeholders**: Previewed and exported PDFs render visible placeholder boxes inside an isolated print shell. Where an image's original dimensions are known, the placeholder preserves that size; when dimensions are unknown, a compact placeholder is rendered and Inkiva notes that page breaks may shift once the image file is restored.
- **Privacy-safe summary banner**: A top banner summarizes the missing-image count using sanitized labels and never exposes local absolute filesystem paths.

## Blocked remote images during export

When **Block remote images (offline privacy mode)** is on (see [Image support](IMAGES.md)), remote images are not loaded, and the export dialog surfaces this before anything is written:

- **Counted warning**: the dialog reports how many remote images are blocked by privacy mode — or, when you are offline or a load failed, how many simply did not load.
- **Choices per situation**: for privacy-blocked images, **Continue Export (Keep Placeholders)** exports with visible placeholders, or **Temporarily Allow & Export** loads them once for this export. For offline or failed loads you can **Retry load** / **Allow once & reload**, or continue with placeholders.
- **Placeholders in output**: blocked remote images render as visible placeholder boxes in the isolated PDF print shell, tagged with the privacy-blocked reason; your source Markdown is never rewritten.

## Self-contained HTML export

When exporting to HTML, the **Self-contained single-file HTML** option is enabled by default so exported pages work offline in any browser:

- **Inline assets**: Local images (including SVGs) are streamed and embedded directly as Base64 data URIs in the main process, while KaTeX fonts and Mermaid diagram SVGs are embedded inline without relying on external CDNs.
- **Size estimate and non-blocking alerts**: The export dialog shows a live resource count and estimated file size before saving, and highlights unusually large embeds (`>10 MB` per image or `>25 MB` total) without blocking export.
- **Anomaly list**: Missing local files, remote external URLs, and PlantUML diagrams are surfaced in a collapsible summary list so you can inspect any non-inlined resources cleanly.
- **Standalone image captions**: Standalone images with captions export semantically as `<figure>` and `<figcaption>` elements in both HTML and PDF output.

## Page numbers

**Show page numbers** in the Header and Footer tab is off by default and reserves no line when off. When on, each page shows "Page N / M" on its own centered line below the footer text, numbered from the first page to the real total. Page numbers appear in the PDF only; printing and HTML export are unchanged.

The number is drawn inside the bottom page margin. After every preview generation Inkiva checks the real layout: the body, the existing footer and the page number must each keep their own line. If a small bottom margin or a tall footer makes them collide, the preview is flagged, saving is refused and nothing is written; enlarge the bottom margin or shorten the footer text and generate again.

There are two paths for the setting: a new export from **File → Export → PDF** always starts with page numbers off, while **Export Again** after a successful save carries the page-number setting of that export and still needs a freshly generated preview before it can save again.

## Batch export a folder

In the Export Center, select **PDF Document** or **Web HTML** and switch Scope to **Batch Export** (also reachable via the command palette) to export every Markdown file in a folder in one run:

- **Source folder**: pre-filled with the folder you currently have open; **Choose Folder...** picks another one. The scan is top-level only (not recursive) and covers `.md` / `.markdown` files, listed by name.
- **Selection**: keep the listed files or adjust the export scope with **Select All** / **Invert**.
- **Output folder**: defaults to the source folder; **Browse...** moves the output elsewhere.
- **Format**: **PDF** (the same paginated print pipeline as single-document export) or **self-contained HTML**. HTML export honors privacy mode: when remote-image blocking is active, blocked remote images stay blocked.
- **Progress and cancellation**: files export one at a time with per-file progress and succeeded/failed counts; **Cancel** stops the run and marks the remaining files as cancelled.
- **Output files**: names mirror the source names, sanitized for filesystem-illegal characters, made collision-safe with ` (1)`, ` (2)`, … suffixes, and written atomically; **Open Output Folder** jumps to the result when the run finishes.

## Compare PDF & HTML export across editors

Evaluating Inkiva's paginated PDF preview, automatic page numbers, or self-contained single-file Base64 HTML export alongside other editors? See the [Typora vs MarkText vs Inkiva comparison](/compare/typora/) and [Inkiva vs MarkText comparison](/compare/marktext/).

## Pandoc DOCX / ODT, Typst PDF & Portable ZIP (`BL-014`, `BL-073`)

In the Export Center (**File → Export → Export…**) or via the command palette (`file.export-file-docx`, `file.export-file-odt`, `file.export-file-typst-pdf`, `file.export-file-portable-zip`, `file.export-file-book`):

- **Word / ODT (Pandoc)**: Reuses your local `pandoc` binary (`INKIVA_PANDOC`). Missing `pandoc` displays inline setup guidance directly inside the pane (no nested dialogs).
- **Typst PDF (`BL-073`)**: Select **PDF Document → Current Doc → Typst Typeset** to preview and export PDFs via local `typst` CLI (`INKIVA_TYPST`), with inline setup guidance when the CLI is absent.
- **Archive Package (Portable ZIP / TextBundle / TextPack)**: Zero-dependency archive bundling the Markdown document and its relative `.assets` resources, or open-standard `.textbundle` / `.textpack` packages.

## Book Merge (PDF / EPUB 3) & Single-Doc EPUB (`BL-064`, `BL-077`)

- **EPUB eBook & Book Merge (`BL-064`)**: Combine multiple chapters in order into a single PDF or EPUB 3 book via **Scope: Merge Book**. When no folder is open, choosing **EPUB eBook** automatically injects and preselects the active document so single-document EPUB export works in one step.
- **TextBundle v2 / TextPack (`BL-077`)**: Export via **Archive Package** and import via **File → Import → TextBundle / TextPack…**.

## Interactive single-file docs, speaker PPTX & Print Tweaker (`BL-095`, `BL-098`, `BL-108`–`109`)

- Export interactive single-file HTML docs, speaker-ready PPTX decks (via `pandoc`), and fine-tune page breaks/headers with Print Tweaker or `<!-- audience: ... -->` conditional filters.

## Pre-publish preflight, secret redaction & Clean-Room export (`BL-099`, `BL-101`, `BL-129`)

- Run `file.preflight-check` or `view.style-linter` before publishing to catch broken links, style/AI-ism patterns, or sensitive strings, strip EXIF/GPS metadata, and export Clean-Room bundles.

## Multi-platform rich copy & optional blog draft plugins (`BL-081`)

- Copy clean rich text for external publishing platforms, or enable the opt-in blog draft plugin (`blogPublishPluginEnabled: false` by default; pushes **drafts only**).
