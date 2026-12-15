# Windows Packaging & Distribution Templates

This directory contains repository-side manifest templates and generation helpers for distributing **Inkiva** on Windows via **WinGet** and **Scoop** once official SignPath-signed release artifacts are published.

> **Important:** Do not submit external PRs to `microsoft/winget-pkgs` or `ScoopInstaller/Extras` until the signed release tag is published and maintainer approval is granted.

## 1. SignPath Code Signing Prerequisites

Before generating final package manager manifests for a release:

1. Ensure [`CODE_SIGNING_POLICY.md`](../CODE_SIGNING_POLICY.md) (`GPL-3.0`) is published on the default branch and SignPath Foundation approval is complete.
2. Configure the repository signing credentials and variables:
   - Secret: `SIGNPATH_API_TOKEN`
   - Secret or Variable: `SIGNPATH_ORGANIZATION_ID`
   - Optional Variables: `SIGNPATH_PROJECT_SLUG` (default: `inkiva`), `SIGNPATH_SIGNING_POLICY_SLUG` (default: `release-signing`), `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` (leave unset to use the SignPath project's default artifact configuration), `ENABLE_WINDOWS_SIGNING` (`false` forces unsigned fallback)
3. Trigger a release tag (`vX.Y.Z`) and verify both:
   - `scripts/smokeWindowsPackage.ps1 -RequireSigned` passes on `setup.exe`, installed `inkiva.exe`, and portable `.zip` `inkiva.exe`.
   - `SHA256SUMS.txt` and `latest.yml` are generated/refreshed *after* signing.

## 2. WinGet (`Bulls1986.Inkiva`)

Templates live in `packaging/winget/templates/` and align with `packages/desktop/electron-builder.yml` (`InstallerType: nullsoft`, `Scope: user`, silent switch `/S`, `perMachine: false`).

### Generate manifests from a release `SHA256SUMS.txt`

```bash
pnpm tsx packaging/winget/generate-manifests.ts --version 0.11.0 --checksums dist/SHA256SUMS.txt
```

Or pass the SHA-256 directly:

```bash
pnpm tsx packaging/winget/generate-manifests.ts --version 0.11.0 --sha256 <64-HEX-SHA256>
```

### Local validation on Windows

```powershell
winget validate --manifest packaging\winget\manifests\b\Bulls1986\Inkiva\0.11.0
```

Submit to `microsoft/winget-pkgs` under `manifests/b/Bulls1986/Inkiva/<version>/` only after testing silent install (`winget install --manifest ...`), upgrade, and uninstall on Windows.

## 3. Scoop (`inkiva.json`)

The Scoop manifest template is at [`packaging/scoop/inkiva.json`](scoop/inkiva.json), targeting the portable archive `inkiva-win-x64-<version>.zip` (`bin` and `shortcuts` pointing to `inkiva.exe`, with `checkver` and `autoupdate` reading `SHA256SUMS.txt`).

### Updating version & hash

Update `version`, `architecture.64bit.url`, and `architecture.64bit.hash` from the release `SHA256SUMS.txt` (for `inkiva-win-x64-<version>.zip`), then validate with Scoop's built-in validator on Windows:

```powershell
scoop checkver -f packaging\scoop\inkiva.json
# Or with Scoop's official test suite:
# .\bin\checkhashes.ps1 -Manifest packaging\scoop\inkiva.json
```

### Submission & Fallback Bucket (`scoop-inkiva`)

1. **Primary (`ScoopInstaller/Extras`)**: Verify current `ScoopInstaller/Extras` eligibility requirements (minimum GitHub stars, activity, and manifest checks) before opening a PR.
2. **Fallback standalone bucket (`Bulls1986/scoop-inkiva`)**: If `ScoopInstaller/Extras` thresholds or review queues block timely availability, host `bucket/inkiva.json` in a dedicated `https://github.com/Bulls1986/scoop-inkiva` repository so users can install immediately via:
   ```powershell
   scoop bucket add inkiva https://github.com/Bulls1986/scoop-inkiva
   scoop install inkiva
   ```
