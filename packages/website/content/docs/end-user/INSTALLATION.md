# Installation

Inkiva is a free, open-source WYSIWYG Markdown desktop editor for Windows x64 and macOS on Intel or Apple silicon. Pre-built binaries are published with every stable release on [GitHub Releases](https://github.com/Bulls1986/Inkiva/releases/latest).

## Windows x64

| Artifact | When to choose |
| --- | --- |
| `inkiva-win-x64-<version>-setup.exe` | Recommended NSIS installer. It creates Start Menu and Desktop shortcuts and registers Markdown files. |
| `inkiva-win-x64-<version>.zip` | Portable zip. Extract anywhere and run `inkiva.exe`. See [Portable mode](PORTABLE.md). |

## macOS

| Artifact | When to choose |
| --- | --- |
| `inkiva-mac-arm64-<version>.dmg` | Apple Silicon Macs (M-series). |
| `inkiva-mac-x64-<version>.dmg` | Intel Macs. |
| `inkiva-mac-<arch>-<version>.zip` | Plain zip alternative to the DMG. |

Open the DMG and drag Inkiva into your **Applications** folder (`/Applications`).

macOS builds are currently unsigned and not notarized (no Apple Developer ID), so Gatekeeper may block first launch or report the app as damaged. After copying `Inkiva.app` to `/Applications`, remove the quarantine attribute in Terminal:

```sh
sudo xattr -r -d com.apple.quarantine /Applications/Inkiva.app
```

If there are no permission conflicts, `xattr -cr /Applications/Inkiva.app` also works.

> Note: When macOS only blocks an unidentified developer (and does **not** report the app as damaged), you can alternatively open **System Settings → Privacy & Security** and click **Open Anyway**. Do not disable Gatekeeper globally.

## Verify the download

Every stable release publishes SHA-512 updater metadata for Windows and macOS. The release page also contains `SHA256SUMS.txt` for the complete artifact set.

```sh
# macOS example
shasum -a 512 inkiva-mac-arm64-<version>.dmg
```

Compare the result with the matching artifact entry in `latest-mac.yml` on the release page. For Windows, use PowerShell:

```powershell
Get-FileHash .\inkiva-win-x64-<version>-setup.exe -Algorithm SHA512
```

## Build from source

If you want to track `develop`, contribute, or build locally, see the [Build instructions](../dev/BUILD.md):

```sh
git clone https://github.com/Bulls1986/Inkiva.git
cd inkiva
pnpm install
pnpm run build
```

Output installers land in the repository's `dist/` folder.

## Updating

Inkiva checks for updates on launch and displays update status in a compact status-bar update pill and under the **Help** menu. When an update is available, a non-blocking update card appears at the top right with download progress, ready-to-restart action, and stall/error recovery controls:

- **Windows**: Supports in-app installer updates (portable installs on Windows must still be updated by downloading the new zip).
- **macOS**: When installed in a writable `/Applications/Inkiva.app`, supports SHA-256 verified in-app overwrite updates and safe restart with unsaved-document protection. Starting with `v0.15.0`, Inkiva ships macOS (`x64` and `arm64`) delta update support, upgraded to schema v2 in PR #553 (adding `app.asar.unpacked` to the incremental replacement set and dropping the non-deterministic native-module fingerprint). Upgrading from `v0.15.1` to the next release still downloads one final full package; subsequent updates on the same Electron base reliably use delta packages (Windows and Linux do not use this delta path; if delta metadata or verification fails, macOS falls back automatically to the full update). If launched from a read-only DMG, App Translocation, or non-writable folder, it falls back to manual download guidance. Note that **initial fresh installations** of unsigned macOS builds still require running `xattr` once as described above.

## Uninstall

| Platform | How |
| --- | --- |
| Windows | **Settings → Apps**, or run the bundled `Uninstall Inkiva.exe`. |
| macOS | Drag **Inkiva.app** to the Trash. Optionally also remove `~/Library/Application Support/inkiva`. |

To remove Inkiva's user data as well, see the [application data directory](APPLICATION_DATA_DIRECTORY.md).

## Compare Inkiva with other Markdown editors

If you are choosing between Inkiva, Typora and MarkText, read the [Typora vs MarkText vs Inkiva comparison](/compare/typora/) or the focused [Inkiva vs MarkText guide](/compare/marktext/) for differences in license, platform support, navigation, local history, and export.
