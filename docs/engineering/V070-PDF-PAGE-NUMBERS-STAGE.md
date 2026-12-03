# v0.7.0 PDF page numbers (P5) — implementation stage record

[Back to engineering index](README.md)

Scope: design review **P5 only** — the optional, default-off page-number line.
Missing-image placeholders (P6/P7) and the cross-session collapse store are
separate changes and are not touched here.

## Why Chromium's footer band

The design asks for "第 N / M 页" on every page, numbered from the first page to
the real total. A CSS fixed footer repeats the same content on every page, so a
second render could only bake in the *total*, never the *current* page; the only
dependency-free way to get both numbers per page is Chromium's own header/footer
band (`printToPDF({ displayHeaderFooter, footerTemplate })`).

The Windows x64 spike (Electron 42.1.0, three-page Chinese sample, `@page`
margins only) is recorded in
[artifacts/Inkiva-v0.7.0-p5-spike.md](<E:/workspace/artifacts/Inkiva-v0.7.0-p5-spike.md>).
Measured: the number is drawn inside the bottom margin 6.03 mm above the paper
edge, enabling it never reflows the body or moves the existing footer, the page
count and `/MediaBox` are unchanged, bookmarks and the tagged structure survive,
CJK glyphs are embedded, and the job stays single-pass (1057 ms vs 1155 ms).

Rejected: post-processing the PDF with `pdf-lib` (not a dependency; a second
artefact-mutating step and CJK subsetting on top of the "one artifact" invariant).

## Two paths for the setting

Page numbers deliberately do **not** ride the generic export-settings
persistence (#2287); they have two paths:

| Path | Initial state | Evidence |
|---|---|---|
| File → Export → PDF (menu) | always off, nothing reserved | `resolveInitialPageNumbers({ repeatExport: false, lastExportPageNumbers: true })` → false; the E2E reopens the menu dialog after a numbered save and finds the switch off |
| Export Again after a successful save | carries the page-number setting of that export, and still needs a freshly generated preview | the editor sends `pageNumbers` in the `ExportDialogRequest`; the E2E finds the switch on and the save button disabled until `generate` |

## Layout check: the artifact decides, not a margin rule

A margin threshold is not a valid criterion: the CSS footer grows upward from
the content bottom, so a large footer font collides with the body at any margin
(measured 20 px footer: 13.49 pt overlap even at 20 mm), and conversely a 10 mm
margin measured clean (6.96 pt to the footer, 0.74 pt footer-to-body) even though
a fixed 12 mm rule would have refused it.

So after every generation with page numbers on, the renderer measures the
artifact *before adopting it*, through the same PDF.js that renders the preview
(`src/renderer/src/services/pageNumberLayoutCheck.ts`). The first version of
this check (snapshot dd83cb59) was conditionally rejected by the independent
pre-verification: text-substring matching plus a loose line merge let four real
overlaps through. The current version is geometry-first and deliberately
conservative:

1. group items into visual rows by vertical overlap (>50 % of the smaller box), extending zero-height baseline glyphs upward (`[bottom - 1, bottom]`), then sort each row left-to-right by `x` and join horizontal fragments whose word gap is within `Math.min(8.5, Math.max(6, smallerHeight * 0.7))` pt without merging overlapping colliding boxes (>1 pt horizontal overlap) — two footer columns separated by `@bottom-*` padding (`>= 10.5 pt`) stay separate regardless of Chromium Skia PDF stream order;
2. the band must be the bottom-area line (`pageHeightPt - Math.max(bottomMarginPt, 30) - 2`, or `0.1 * pageHeightPt` when `bottomMarginPt` is omitted) whose NFKC-normalized compacted text **equals** the localized `%page%`/`%total%` pattern; a bottom-area line that merely *contains* it means band and body were merged → `number-touches-text`; nothing in the bottom area → `missing-number`. Body text that looks like a page number does not count: the band search stays clear of 20 mm body prose;
3. Mode 1-B invariant: any non-band line whose bottom reaches below `bandLine.top - 1 pt` (above or inverted below the band) → `number-touches-text`;
4. independent footer cells inside the bottom margin (`pageHeightPt - bottomMarginPt - 2`, including single-character cells) match `footerLines` directly; substring `smudgedFooter` detection (requiring `>= 2` characters) only runs when an expected non-empty footer cell is missing from independent `footerLines`, avoiding false blocks when body prose near a 20 mm bottom repeats footer wording;
5. footer and body lines collide when they overlap vertically (>0.5 pt) **and** horizontally (>1 pt where boxes are known; unknown boxes count as overlapping);
6. if the artifact cannot be read at all (no extractor, extraction throws, no text), the page is treated as unsafe → `extraction-unavailable`.

A failing page is never adopted: the **previous preview stays on screen** (with
its page count), a warning appears
(`data-testid="pdf-preview-layout-warning"`, `data-problem`), saving is disabled
and `PdfPreviewSession.save()` refuses even if called directly. Nothing is
written. The first generation has no previous preview to keep, so it lands on
`failed` with the same warning; correcting the setting and regenerating
recovers.

Main also refuses to write a *numbered* artifact unless the renderer reports
`layoutChecked` for it, so a renderer regression cannot silently save an
unmeasured numbered PDF. This is a regression guard, not a security boundary:
the layout check needs PDF.js (a renderer bundle) and the renderer is the same
trust domain — it can already write arbitrary files through
`mt::fs::write-file` / `mt::fs::output-file`.

Measured on the app's own output (Windows x64, three-page Chinese sample,
20 mm and 10 mm bottom margins):

| Bottom margin | Behaviour |
|---|---|
| 20 mm (default, 12 px–20 px footer, 1-col or 3-col) | `@page` footer sits inside bottom margin above Chromium's 9 px band (`6.03 mm`); body, footer, and page number keep `>= 1 pt` separation (`saves`) |
| 14 mm (12 px footer) | Clean three-tier separation measured in `P5-MARGINS` (`gapNumberToFooter: 3.75 pt`, `gapFooterToBody: 69.75 pt`; `saves`) |
| 10 mm / 5 mm (with footer + page number) | Bottom margin lift from PR #297 is disabled when `pageNumbers` is on (`hasFooter && !options.pageNumbers`), so narrow margins stay unmasked and are blocked (`number-touches-text`, nothing written) |

Note on PR #297 merge: after PR #297 replaced DOM `.page-footer` tables with pure CSS `@page` `@bottom-*` margin boxes (`vertical-align: top`) and `minFooterMm` reservation, long documents (50+ pages) and 20 px footers stay clear of body prose when bottom margin allows room for both layers. The P5 `pdf.ts` merge keeps PR #297's automatic bottom-margin lift strictly for `hasFooter && !options.pageNumbers` (with `effectiveFooterFontSize` clamped `>= 8` px) so P5's 5 mm / 10 mm narrow-margin block guard is never silently bypassed.

## Boundaries touched

| Boundary | Change |
|---|---|
| Print options (main) | `src/main/pdfPreview/pageNumberTemplate.ts`: empty header template, explicit font size/family, localized label with escaped literal text; `PdfPreviewService` merges it into `printToPDF` options. |
| IPC contract | `PdfPreviewPageOptions` gains `pageNumbers?`/`pageNumberPattern?`; `ExportDialogRequest` gains `pageNumbers?` for Export Again. |
| Renderer session | Adopts the artifact, then runs the layout check on every page; exposes `layoutProblem` and refuses to save when set. |
| PDF.js viewer | `src/renderer/src/util/pdfPreviewViewer.ts`: `collectLines(page)` / `mapPdfTextItems` returns text boxes in PDF points including normalized horizontal `x` and `width` (used by the layout check). |
| PDF CSS helper | `src/renderer/src/util/pdf.ts`: `PdfCssOptions.pageNumbers` disables PR #297 bottom-margin floor lift (`hasFooter && !options.pageNumbers`) and clamps `effectiveFooterFontSize >= 8` px. |
| Export dialog | Switch (default off, hidden outside PDF via `v-if="isPdf"`) in the Header and Footer tab; no longer in generic persistence; warning banner and disabled save when the artifact is blocked. |
| User docs | `packages/website/content/docs/zh-CN/export.md`, `docs/end-user/EXPORT.md`. |
| i18n | Four keys per locale in all ten locales; `.min.json` stays generated at build time. |

## Invariants kept

1. **Off adds nothing.** `getPageNumberPrintOptions(false)` returns `{}`.
2. **One artifact.** The number is drawn in the same single render; the preview
   bytes are the saved bytes.
3. **Settings identity.** Toggling the option changes `computeSettingsVersion`,
   so an older preview cannot be saved after the toggle.
4. **Existing export paths untouched.** System print and styled-HTML export hide `showPageNumber`, keep PR #297 `@page` / HTML behavior, and never emit `pageNumbers` options.

## Verification after rebase & P1 fixes

Rebased onto `origin/develop` (`0fe0f8c`) including PR #296/#297/#298; validated via `corepack pnpm lint` (0 errors), `corepack pnpm typecheck`, `corepack pnpm build`, affected PDF/page-number/missing-image unit specs, and Playwright E2E specs (`export-pdf-page-numbers.spec.ts`, `footer-reservation.spec.ts`, `export-pdf-missing-images.spec.ts`, including 20 px footer slider, 3-column styled footer + page numbers, 50-page Chinese report, system print, and missing-image + page-number combined scenarios).

## Not covered here

- macOS Intel/Apple Silicon real devices (release decision); Windows x64 dev build tested locally (Linux CI font-fallback ordering is covered by NFKC normalization and unit tests with out-of-order Skia runs).
- The real native save dialog and physical/virtual printer drivers (E2E stubs `showSaveDialog` and `webContents.print`).
- 150% DPI scaling, screen-reader AT walkthrough, and unrelated non-PDF test suites.
