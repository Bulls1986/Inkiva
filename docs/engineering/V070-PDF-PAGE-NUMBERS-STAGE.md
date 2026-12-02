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

1. merge fragments that share a visual line (>50 % of the smaller box **and**
   horizontally contiguous — two cells far apart on one row are not one line);
2. the band must be the bottom-area line whose compacted text **equals** the
   localized `%page%`/`%total%` pattern; a bottom-area line that merely
   *contains* it means band and body were merged → `number-touches-text`;
   nothing in the bottom area → `missing-number`. Body text that looks like a
   page number does not count: the band is always inside the bottom margin
   (`bottomMarginPt`), body text is above it;
3. anything within 1 pt of the band → `number-touches-text`;
4. the footer is the line whose compacted text **equals** the concatenation of the
   configured footer cells (so body text repeating the footer string no longer
   shadows it, and a footer split into several text items is still recognised);
   a bottom-area line that contains that composition without being it means the
   footer was merged with the body → `footer-overlaps-body`;
5. footer and body lines collide when they overlap vertically (>0.5 pt) **and**
   horizontally (>1 pt where boxes are known; unknown boxes count as overlapping);
6. if the artifact cannot be read at all (no extractor, extraction throws, no
   text), the page is treated as unsafe → `extraction-unavailable`.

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

| Bottom margin | number top | footer bottom | gap number→footer | gap footer→body | result |
|---|---|---|---|---|---|
| 20 mm | 818.25 | 784.18 | 34.07 pt | 9.74 pt | saves |
| 10 mm | 818.99997 | 812.03619 | **6.96 pt** | **0.74 pt** | saves (the old 12 mm rule was over-conservative) |
| 5 mm | number and footer collapse onto one line | — | — | — | blocked, `number-touches-text`, nothing written |

Known limit, unchanged by P5: the reserved footer space from #290 is too small
as soon as a page is actually full. Measured on a real 43-page document with
page numbers **off**: the last body line reaches or passes the top of the CSS
footer band on most pages, by up to 4.44 pt (the footer's ascent box starts
4.44 pt above the body's last baseline). The three-page samples used elsewhere in this document never
fill a page, which is why earlier passes looked clean.

Consequences:

- with page numbers on, such a document is now **blocked** (nothing written)
  instead of producing an overlapped PDF — the safe outcome, and the 50-page
  E2E pins it;
- page numbers therefore cannot be accepted for long documents until the
  reserved space is fixed. That fix changes pagination for every export, so it
  belongs in its own change with its own P1 re-verification, not in this PR.

The 20 px footer case is the same defect in an extreme form and is also blocked
(the E2E drives the footer-size slider to 20 px and expects
`footer-overlaps-body`).

## Boundaries touched

| Boundary | Change |
|---|---|
| Print options (main) | `src/main/pdfPreview/pageNumberTemplate.ts`: empty header template, explicit font size/family, localized label with escaped literal text; `PdfPreviewService` merges it into `printToPDF` options. |
| IPC contract | `PdfPreviewPageOptions` gains `pageNumbers?`/`pageNumberPattern?`; `ExportDialogRequest` gains `pageNumbers?` for Export Again. |
| Renderer session | Adopts the artifact, then runs the layout check on every page; exposes `layoutProblem` and refuses to save when set. |
| PDF.js viewer | `collectLines(page)` returns the page's text boxes in PDF points (used only by the check). |
| Export dialog | Switch (default off) in the Header and Footer tab; no longer in the generic persistence; warning banner and disabled save when the artifact is blocked. |
| User docs | `packages/website/content/docs/zh-CN/export.md`, `docs/end-user/EXPORT.md`. |
| i18n | Four keys per locale in all ten locales; `.min.json` stays generated at build time. |

## Invariants kept

1. **Off adds nothing.** `getPageNumberPrintOptions(false)` returns `{}`.
2. **One artifact.** The number is drawn in the same single render; the preview
   bytes are the saved bytes.
3. **Settings identity.** Toggling the option changes `computeSettingsVersion`,
   so an older preview cannot be saved after the toggle.
4. **Existing export paths untouched.** Print and styled-HTML export never see
   the option; `exportHtml.ts` and `pdf.ts` are unchanged.

## Tests

| Gate | Command | Result |
|---|---|---|
| Red (independent pre-verify probes, snapshot dd83cb59) | `vitest run test/unit/specs/page-number-layout-adversarial.spec.ts` | 7 of 15 failed: the 5 QA misses plus 2 added geometry cases. |
| Red (previous-preview retention) | `vitest run test/unit/specs/pdf-preview-session-layout.spec.ts` | 4 of 6 failed (a blocked generation adopted the broken artifact and skipped the extraction guard). |
| Green (all P5 unit specs) | `vitest run test/unit/specs/` P5 specs | 42 passed |
| E2E (P5) | `playwright test test/e2e/export-pdf-page-numbers.spec.ts` | 5 passed: off ⇒ no number row and footer intact; on ⇒ `current == index`, `total == pages`, number 12–22 pt above the paper edge, number below footer below body; 5 mm ⇒ warning + save disabled + nothing written, 10 mm ⇒ saves (geometry logged); landscape keeps the number below the footer; menu export starts off while Export Again carries the setting and stays unsavable until regenerated. |
| Regression (whole desktop unit suite) | `vitest run test/unit` | 190 files passed, 1494 passed, 1 skipped (495 s, under load) |
| Regression (PDF E2E) | the four existing PDF specs + the P5 spec | 23 passed (4.3 min): `export-pdf`, `export-pdf-resources`, `export-pdf-acceptance`, `export-pdf-dialog-race` unchanged |
| Long document | 60-section Chinese report, 43 pages | generation + check 3377 ms (`P5-50P`); blocked with `footer-overlaps-body`; the same document without page numbers saves and shows the reserved-space defect on 21 of 43 pages, worst −4.44 pt |
| Type check | `vue-tsc --noEmit` | No errors in the changed files; `packages/muya` keeps its 39 pre-existing errors. |
| Lint | `eslint` on every changed file | 0 errors. |

## Not covered here

- macOS Intel/Apple Silicon real devices (release decision); Windows x64 dev
  build only. Linux CI pagination may differ by a fraction of a point, so the E2E
  asserts ranges, not exact coordinates.
- The real native save dialog (existing P3 gap): the E2E stubs `showSaveDialog`.
- A 20 px footer font is covered by the check's unit cases with measured
  geometry, but the E2E does not drive that slider; the installed-build
  verification should set it by hand.
