param(
  [string]$ArtifactDirectory = 'dist',
  [switch]$RequireSigned,
  [switch]$AllowTestSigned
)

$ErrorActionPreference = 'Stop'

function Assert-AuthenticodeSigned {
  param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath
  )

  $signature = Get-AuthenticodeSignature -FilePath $FilePath
  $subject = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { '' }
  if ($AllowTestSigned) {
    if (-not $signature.SignerCertificate) {
      throw "Windows test signature check failed for ${FilePath}: missing SignerCertificate (Status=$($signature.Status), StatusMessage=$($signature.StatusMessage))"
    }
    if ($signature.Status -in @('NotSigned', 'HashMismatch')) {
      throw "Windows test signature check failed for ${FilePath}: Status=$($signature.Status), StatusMessage=$($signature.StatusMessage)"
    }
    Write-Output "Verified test Authenticode signature for ${FilePath}: Subject=$subject, Status=$($signature.Status)"
    return
  }
  if ($signature.Status -ne 'Valid') {
    throw "Windows signature check failed for ${FilePath}: Status=$($signature.Status), StatusMessage=$($signature.StatusMessage)"
  }
  if ($subject -notlike '*SignPath Foundation*') {
    throw "Windows signature subject mismatch for ${FilePath}: expected 'SignPath Foundation', got '$subject'"
  }
  Write-Output "Verified Authenticode signature for ${FilePath}: $subject"
}

$directory = (Resolve-Path $ArtifactDirectory).Path
$installer = Get-ChildItem -Path $directory -Filter '*-setup.exe' | Select-Object -First 1
$zip = Get-ChildItem -Path $directory -Filter '*.zip' | Select-Object -First 1
if (-not $installer) { throw 'Windows package smoke: setup.exe artifact not found' }
if (-not $zip) { throw 'Windows package smoke: zip artifact not found' }

$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
$installDir = Join-Path $tempRoot 'inkiva-install-smoke'
$zipDir = Join-Path $tempRoot 'inkiva-zip-smoke'
$arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
$expectedRipgrep = "ripgrep-win32-$arch"
Remove-Item $installDir, $zipDir -Recurse -Force -ErrorAction SilentlyContinue

try {
  $process = Start-Process -FilePath $installer.FullName -ArgumentList @('/S', "/D=$installDir") -PassThru -Wait
  if ($process.ExitCode -ne 0) { throw "Windows installer exited with code $($process.ExitCode)" }

  $installedExe = Join-Path $installDir 'inkiva.exe'
  if (-not (Test-Path $installedExe)) {
    throw "Windows installer smoke did not produce $installedExe"
  }

  $ripgrepDirs = @(Get-ChildItem -Path (Join-Path $installDir 'resources\app.asar.unpacked\node_modules\@vscode') -Directory -Filter 'ripgrep-*' -ErrorAction SilentlyContinue)
  if ($ripgrepDirs.Count -ne 1 -or $ripgrepDirs[0].Name -ne $expectedRipgrep) {
    $names = ($ripgrepDirs | ForEach-Object { $_.Name }) -join ', '
    throw "Windows installer smoke expected exactly 1 @vscode/ripgrep-* platform package ($expectedRipgrep), found $($ripgrepDirs.Count) ($names)"
  }

  Expand-Archive -Path $zip.FullName -DestinationPath $zipDir -Force
  $zipExe = Get-ChildItem -Path $zipDir -Filter 'inkiva.exe' -Recurse | Select-Object -First 1
  if (-not $zipExe) { throw 'Windows ZIP smoke did not contain inkiva.exe' }

  $zipRoot = Split-Path -Parent $zipExe.FullName
  $zipRipgrepDirs = @(Get-ChildItem -Path (Join-Path $zipRoot 'resources\app.asar.unpacked\node_modules\@vscode') -Directory -Filter 'ripgrep-*' -ErrorAction SilentlyContinue)
  if ($zipRipgrepDirs.Count -ne 1 -or $zipRipgrepDirs[0].Name -ne $expectedRipgrep) {
    $names = ($zipRipgrepDirs | ForEach-Object { $_.Name }) -join ', '
    throw "Windows ZIP smoke expected exactly 1 @vscode/ripgrep-* platform package ($expectedRipgrep), found $($zipRipgrepDirs.Count) ($names)"
  }

  if ($RequireSigned) {
    Assert-AuthenticodeSigned -FilePath $installer.FullName
    Assert-AuthenticodeSigned -FilePath $installedExe
    Assert-AuthenticodeSigned -FilePath $zipExe.FullName
  }

  Write-Output "Verified Windows installer and ZIP from $directory"
} finally {
  Remove-Item $installDir, $zipDir -Recurse -Force -ErrorAction SilentlyContinue
}
