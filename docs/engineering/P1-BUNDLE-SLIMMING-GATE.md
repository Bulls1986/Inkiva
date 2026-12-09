# P1 bundle slimming — appEntry size gate

**Status:** Step 3 (P1 first-screen on-demand splitting + source slimming) gate recorded after the engineering-manager ruling of 2026-12-09: Plan B — do **not** enable renderer minify; accept the measured uncompressed result and keep stacks debuggable.

## Gate

- **Scope:** the renderer `appEntry-*.js` chunk produced by `pnpm --filter inkiva build` (electron-vite default `minify: false`, no `.map` files shipped). The async-split emoji table chunk (`emojis-*.js`, 237.8 KB) is out of scope.
- **Hard ceiling:** `appEntry-*.js` must stay **<= 3.3 MiB (3,460,300 bytes) uncompressed**.
- **Reduction floor:** at least **45% below the pre-P1 baseline of 6,565,495 bytes (6.26 MiB)** measured at `develop@06ff4b61`.
- **Enforcement:** `packages/desktop/test/unit/specs/p1-app-entry-size-gate.spec.ts` asserts both clauses whenever `packages/desktop/out/renderer/assets/appEntry-*.js` exists in the checkout; it skips when the renderer has not been built (e.g. CI jobs that run unit tests before a build).

## Measured result

- `appEntry-B6OhJoOs.js` = **3,369,279 bytes = 3.213 MiB**, **48.7% below baseline** — passes with ~91 KB headroom under the 3.3 MiB ceiling.
- Trajectory on the P1 branch: 6.26 -> 4.010 -> 3.824 -> 3.746 -> 3.680 -> 3.468 -> 3.370 -> 3.213 MiB.

## 218 KB gap attribution (why the ceiling is 3.3 MiB, not 3.0 MiB)

The remaining ~218 KB above the original 3.0 MiB draft target is first-screen weight that cannot be cut without breaking red lines (sourcemap-verified):

- **Element Plus first-screen necessity (~195 KB connected parts):** the `ElMessageBox` red line pulls in `input`, `tooltip`, `popper`, `button`, `icon`, and `config-provider`.
- **`vue-i18n` message compiler (44 KB):** the `safeMessageCompiler` crash guard (issue #4046) is a red line and must stay synchronous.
- **Prism dynamic language manifest (89 KB):** intrinsic to per-language lazy loading.
- **`symbolIcon` (46.5 KB) first-screen SVG sprite:** deferring it risks a blank flash on first paint.
- **`marked`, `dompurify`, `ot-json1`, `snabbdom-to-html`, `fast-diff`** and other core dependencies.

## Why renderer minify is rejected for now

1. `bootstrap.ts` `isCodeMirrorRaceCondition()` matches CodeMirror 5 internal function names (`prepareMeasureForLine` / `coordsChar` / `posFromMouse`) inside `error.stack`; default minify renames them and silently disables that live race-condition guard.
2. No sourcemap archival / symbolication pipeline exists (`exceptionHandler.ts` `uploadToServer: false`). Minified user-reported stacks collapse to single-line short symbols and become unreadable, while shipping `.map` files inside `app.asar` inflates the installer.
3. PR #340 already enables `compression: maximum`; the 218 KB uncompressed delta compresses away in the packaged artifacts, so the benefit/risk trade is inverted.

Reopening minify later requires **all three** preconditions: (a) race detection no longer depends on internal function names, or `keepNames` is enabled with an automated regression lock; (b) `sourcemap: 'hidden'` is archived separately from `app.asar` with an offline restore script; (c) Performance Fast Gate evidence that JS parse time is the actual cold-start bottleneck.
