# Code Signing Policy

This project (**Inkiva**) uses free code signing provided by [SignPath.io](https://signpath.io/), using a certificate issued by the **SignPath Foundation**, for official Windows release binaries.

## Project & License

- **Project**: Inkiva (`https://github.com/Bulls1986/Inkiva`)
- **Homepage**: `https://www.inkiva.net`
- **License**: GNU General Public License v3.0 ([`GPL-3.0`](LICENSE))
- **Upstream Attribution**: See [`NOTICE.md`](NOTICE.md) and [`packages/desktop/build/THIRD-PARTY-LICENSES.txt`](packages/desktop/build/THIRD-PARTY-LICENSES.txt) for upstream and third-party notices. Retaining upstream notices does not change Inkiva's project-level `GPL-3.0` license.

## Scope & Purpose of Signing

Code signing is used exclusively to establish publisher authenticity and binary integrity for official Windows release artifacts distributed through GitHub Releases and package managers (such as WinGet and Scoop):

- `inkiva.exe` (included in the installed application directory and portable `inkiva-win-x64-<version>.zip`)
- `inkiva-win-x64-<version>-setup.exe` (NSIS installer)

Signing does not modify application behavior, and local/PR builds remain unsigned.

## Roles & Responsibilities

| Role | Assignee / Identity | Responsibilities |
| :--- | :--- | :--- |
| **Approver** | `Bulls1986` (Repository Owner / Maintainer) | Reviews release readiness and explicitly approves each signing request in SignPath before release publication. |
| **Submitter** | GitHub Actions workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) | Automatically submits signing requests exclusively on SemVer release tag pushes (`v*`). Pull requests, forks, and local developer builds never access signing secrets or submit signing requests. |
| **Reviewer** | `Bulls1986` and core maintainers | Reviews source changes, CI checks, update metadata (`latest.yml`), and release checksums (`SHA256SUMS.txt`). |

## Build Traceability & Artifact Integrity

1. **Reproducible CI Origin**: Signed Windows binaries are built exclusively from public repository source code on clean GitHub-hosted runners (`windows-latest`) triggered by protected `v*` release tags. Ad-hoc or locally built binaries are never submitted for signing.
2. **Post-Signing Metadata Consistency**: After signing `inkiva.exe` (re-packaged into both the portable `.zip` and the NSIS installer) and signing `setup.exe`, the release pipeline rebuilds `setup.exe.blockmap`, refreshes `latest.yml` (`sha512` and `size`), and generates `SHA256SUMS.txt` strictly after all signatures are applied.
3. **Automated Verification**: Every signed release passes:
   - `scripts/smokeWindowsPackage.ps1 -RequireSigned` (`Get-AuthenticodeSignature` status `Valid` and subject matching `SignPath Foundation`)
   - `scripts/verifyUpdateArtifacts.ts` (byte-level verification of `latest.yml`, `latest-mac.yml`, and `SHA256SUMS.txt`)

## Privacy & Telemetry

Inkiva is an offline-first desktop Markdown editor with **zero telemetry** and **zero background data collection** by default. Signing official binaries does not introduce any telemetry, analytics, or network reporting into the desktop application.
