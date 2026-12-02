# Export a document

Inkiva can export the current Markdown document as a PDF or HTML file, or send it to the system print dialog. Open **File → Export** and choose the output format.

![Real Windows v0.6.0 PDF Export Options dialog with Info, Page, Style, Theme, Header and Footer, and Table of Contents tabs](../assets/inkiva-export.png)

The Windows v0.6.0 export dialog also includes an **Info** tab and a **Table of Contents** tab. The export options preview is separate from committing the final output-file save dialog.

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

PDF export and printing support optional headers and footers. Choose no header/footer, or use a single-cell or three-cell layout, then enter the text in the export options. Headers may be multiline; footers are single-line.

## Page numbers

**Show page numbers** in the Header and Footer tab is off by default and reserves no line when off. When on, each page shows "Page N / M" on its own centered line below the footer text, numbered from the first page to the real total. Page numbers appear in the PDF only; printing and HTML export are unchanged.

The number is drawn inside the bottom page margin. After every preview generation Inkiva checks the real layout: the body, the existing footer and the page number must each keep their own line. If a small bottom margin or a tall footer makes them collide, the preview is flagged, saving is refused and nothing is written; enlarge the bottom margin or shorten the footer text and generate again.

There are two paths for the setting: a new export from **File → Export → PDF** always starts with page numbers off, while **Export Again** after a successful save carries the page-number setting of that export and still needs a freshly generated preview before it can save again.
