#!/usr/bin/env bash
set -euo pipefail

artifact_dir="${1:-dist}"
dmg="$(find "$artifact_dir" -maxdepth 1 -type f -name '*.dmg' -print -quit)"
zip="$(find "$artifact_dir" -maxdepth 1 -type f -name '*.zip' ! -name '*-delta.zip' -print -quit)"
delta_zip="$(find "$artifact_dir" -maxdepth 1 -type f -name '*-delta.zip' -print -quit)"
[[ -n "$dmg" ]] || { echo 'macOS package smoke: DMG artifact not found' >&2; exit 1; }
[[ -n "$zip" ]] || { echo 'macOS package smoke: ZIP artifact not found' >&2; exit 1; }

hdiutil verify "$dmg"
mount_dir="$(mktemp -d)"
install_dir="$(mktemp -d)"
cleanup() {
  hdiutil detach "$mount_dir" >/dev/null 2>&1 || hdiutil detach -force "$mount_dir" >/dev/null 2>&1 || true
  rm -rf "$mount_dir" "$install_dir"
}
trap cleanup EXIT

hdiutil attach "$dmg" -nobrowse -readonly -mountpoint "$mount_dir" >/dev/null
app="$(find "$mount_dir" -maxdepth 1 -type d -name '*.app' -print -quit)"
[[ -n "$app" ]] || { echo 'macOS package smoke: mounted DMG contains no .app bundle' >&2; exit 1; }
executable_name="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
[[ -x "$app/Contents/MacOS/$executable_name" ]] || {
  echo 'macOS package smoke: app bundle executable is missing or not executable' >&2
  exit 1
}

cp -R "$app" "$install_dir/"
installed_app="$install_dir/$(basename "$app")"
[[ -x "$installed_app/Contents/MacOS/$executable_name" ]] || {
  echo 'macOS install smoke: copied app bundle is not runnable' >&2
  exit 1
}

case "$(basename "$dmg")" in
  *-arm64-*) expected_arch="arm64" ;;
  *-x64-*) expected_arch="x64" ;;
  *)
    case "$(uname -m)" in
      arm64) expected_arch="arm64" ;;
      x86_64) expected_arch="x64" ;;
      *) echo "macOS package smoke: unsupported architecture $(uname -m)" >&2; exit 1 ;;
    esac
    ;;
esac
expected_ripgrep="ripgrep-darwin-${expected_arch}"

ripgrep_scope="$installed_app/Contents/Resources/app.asar.unpacked/node_modules/@vscode"
ripgrep_dirs=()
while IFS= read -r dir; do
  [[ -n "$dir" ]] && ripgrep_dirs+=("$(basename "$dir")")
done < <(find "$ripgrep_scope" -maxdepth 1 -type d -name 'ripgrep-*' 2>/dev/null | sort)
if [[ "${#ripgrep_dirs[@]}" -ne 1 || "${ripgrep_dirs[0]}" != "$expected_ripgrep" ]]; then
  echo "macOS package smoke expected exactly 1 @vscode/ripgrep-* platform package ($expected_ripgrep), found ${#ripgrep_dirs[@]} (${ripgrep_dirs[*]:-none})" >&2
  exit 1
fi

unzip -tq "$zip" >/dev/null
if [[ -n "$delta_zip" ]]; then
  unzip -tq "$delta_zip" >/dev/null
fi
echo "Verified macOS DMG install copy and ZIP from $artifact_dir"
