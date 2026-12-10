# REL-091-L2: Dependabot Moderate Alerts Triage & Exemption Record (v0.9.0 -> v0.10.0)

- **Date**: 2026-12-10
- **Baseline**: `develop@ba31a73` (`v0.9.0`)
- **Total Open Alerts at Triage**: 7 (`medium` / moderate; **0 critical, 0 high**)

## Summary

| Alert | Package | Locked Version(s) | Workspace & Dependency Path | Disposition |
| :--- | :--- | :--- | :--- | :--- |
| `#211` | `postcss-selector-parser` | `7.1.4` | `packages/desktop` (`devDependencies`) -> `postcss-preset-env@11.6.3` | **Fixed (PR-1)**: `overrides` `"postcss-selector-parser": ">=7.1.6 <8"` (dedupes to `7.2.1`) |
| `#229`, `#236` | `minimatch` | `9.0.9`, `10.2.6` | `packages/desktop` (`devDependencies`) -> `electron-builder@26.18.0` -> `app-builder-lib@26.18.0` / `@electron/universal@2.0.3` | **Fixed / Tested (PR-2)**: `overrides` `"minimatch@>=7.0.0 <11.0.8": ">=11.0.10 <12"` (runtime `minimatch` in `packages/desktop` was already `11.0.10`) |
| `#260`, `#261`, `#262` | `css-what` | `6.2.2` | `packages/desktop` (`devDependencies`) -> `vite-svg-loader@5.1.3` -> `svgo@3.3.5` (and `css-select@5.2.2`) | **Exempted (Tolerable / Dev-Only)**: build-time SVG bundling of trusted repo assets only; no runtime exposure; `vite-svg-loader@5.1.3` is latest and even `svgo@4.1.0` only targets `css-what@^7.0.0` (not `>=8.1.0`) |
| `#259` | `glob` | `7.2.3` | `packages/desktop` (`devDependencies`) -> `electron-builder@26.18.0` -> `@electron/asar@3.4.1`; `.` (`devDependencies`) -> `license-checker@25.0.1` -> `read-package-json@2.1.2` | **Exempted (Tolerable / Dev-Only)**: packaging & license-check scripts only; no runtime exposure; both `electron-builder@26.18.0` and `license-checker@25.0.1` are latest and `glob` v7 -> v14 is a breaking API rewrite |

## Exemption Rationale & Evidence

### 1. `css-what@6.2.2` (`#260` CVE-2026-141399, `#261` CVE-2026-141400, `#262` CVE-2026-141401)
- **Exposure**: Zero runtime exposure. `css-what@6.2.2` is only reachable via `packages/desktop` `devDependencies` (`vite-svg-loader@5.1.3` -> `svgo@3.3.5`). It runs exclusively during Vite bundling on trusted repository `.svg` icon files and never processes untrusted user SVG/CSS input.
- **Upgrade Feasibility**: `vite-svg-loader@5.1.3` is already at latest (`svgo@^3.2.0`). Upstream `svgo@4.1.0` itself only depends on `css-what@^7.0.0` (still below the `8.1.0` patched version). Forcing `css-what@>=8.1.0` via `overrides` across two major versions risks breaking `svgo@3.3.5` / `css-select@5.2.2` with no security benefit.

### 2. `glob@7.2.3` (`#259` CVE-2026-144291)
- **Exposure**: Zero runtime exposure. `glob@7.2.3` is only reachable via `devDependencies` (`electron-builder@26.18.0` -> `@electron/asar@3.4.1`, and root `license-checker@25.0.1` -> `read-installed@4.0.3` -> `read-package-json@2.1.2`). Neither is bundled into the Electron app runtime.
- **Upgrade Feasibility**: Both `electron-builder@26.18.0` and `license-checker@25.0.1` are already at their latest published versions. `glob` v7 (callback API) -> v14 (Promise/sync-only, ESM/CJS changes) is a 7-major-version breaking rewrite; forcing `14.0.6+` via `overrides` breaks `@electron/asar@3.4.1` and `read-package-json@2.1.2`. Note that `glob@14.0.7` is already resolved for modern consumers in `pnpm-lock.yaml`.
