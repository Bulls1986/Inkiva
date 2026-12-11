# Export a document

Inkiva can export the current Markdown document as a PDF or HTML file, or send it to the system print dialog. Open **File → Export** and choose the output format.

![Windows v0.8.0 PDF Export Options dialog showing the live page preview alongside the five settings tabs (Page, Style, Theme, Header & Footer, Table of Contents), keep-together toggle, and Quick Export PDF action](../assets/inkiva-export.png)

The dialog opens directly on the **Page** tab across five settings tabs (**Page**, **Style**, **Theme**, **Header & Footer**, and **Table of Contents**) alongside a live paginated PDF preview pane. You can keep code blocks and short tables together across page breaks, insert header/footer variable chips, inspect and locate any missing images reported before export, or use **Quick Export PDF** to reuse your last verified layout settings before committing the output file through the save dialog.

## Paginated PDF preview and saving

When exporting as PDF, Inkiva separates preview generation from writing the file to disk:

- **Generate and inspect**: Click **Generate preview** to render the paginated PDF preview inside the dialog, turn through pages, and verify the real page count and layout before saving.
- **Same-artifact save**: Clicking **Save PDF** writes the exact PDF artifact you just previewed without re-rendering it in the background.
- **Settings invalidation**: Changing page size, orientation, margins, theme, style, header/footer, or page-number settings marks the previous preview as stale and disables saving until you click **Refresh preview** to generate an updated preview.
- **Safe cancellation and failures**: Cancelling the export or hitting a save error leaves any existing destination file untouched and never alters the source Markdown file.

## Page options

For PDF export and printing, choose the page size, orientation, and margins before exporting.

## Style

Adjust the exported page without changing the document or its application appearance:

- Override the font family, font size, and line height.
- Automatically number headings.
- Show or hide front matter.

## Theme

Choose a page theme for the exported document. See [Export themes](EXPORT_THEMES.md) for the available styles and custom-theme guidance.

## Header and footer

PDF export and printing support optional headers and footers. Choose no header/footer, or use a single-cell or three-cell layout, then enter the text in the export options. Headers may be multiline; footers are single-line. Exported PDF and print footers are rendered inside CSS `@page` bottom-margin boxes so they stay clear of body lines on long documents instead of overlapping the last line of body text.

## Explicit page breaks

Use **Paragraph → Insert Page Break** or type `/pagebreak` in an empty paragraph to insert an explicit page break block. Inkiva stores it in standard Markdown as `<!-- pagebreak -->` so exported PDFs and printed pages break cleanly at that point without proprietary syntax.

## Document import and Pandoc

Choose **File → Import** to bring external documents into Inkiva. Built-in importers handle HTML, plain text, and TextBundle files natively; additional formats such as `.docx`, `.epub`, `.tex`, and `.rst` use Pandoc when installed. If Pandoc is not found on your system, the import dialog displays Pandoc setup guidance without modifying existing files.

## Missing images in PDF export

Missing local images do not block PDF export and never rewrite your source Markdown:

- **Visible placeholders**: Previewed and exported PDFs render visible placeholder boxes inside an isolated print shell. Where an image's original dimensions are known, the placeholder preserves that size; when dimensions are unknown, a compact placeholder is rendered and Inkiva notes that page breaks may shift once the image file is restored.
- **Privacy-safe summary banner**: A top banner summarizes the missing-image count using sanitized labels and never exposes local absolute filesystem paths.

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

## Compare PDF & HTML export across editors

Evaluating Inkiva's paginated PDF preview, automatic page numbers, or self-contained single-file Base64 HTML export alongside other editors? See the [Typora vs MarkText vs Inkiva comparison](/compare/typora/) and [Inkiva vs MarkText comparison](/compare/marktext/).
