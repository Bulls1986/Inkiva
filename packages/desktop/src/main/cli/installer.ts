import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  CliActionResult,
  CliInstallOptions,
  CliInstallStatus,
  MacLaunchRestriction
} from '../../shared/types/cli'

const execFileAsync = promisify(execFile)

const INKIVA_SHIM_MARKER = '@rem Inkiva CLI shim'
const INKIVA_PROFILE_START = '# Added by Inkiva CLI'
const INKIVA_PROFILE_END = '# End Inkiva CLI'

export interface CliInstallerFs {
  exists: (p: string) => boolean
  readFile: (p: string) => string
  writeFile: (p: string, content: string, mode?: number) => void
  unlink: (p: string) => void
  mkdir: (p: string) => void
  symlink: (target: string, linkPath: string) => void
  readlink: (p: string) => string
  lstatIsSymlink: (p: string) => boolean
}

export interface WinRegistryAdapter {
  getHkcuPath: () => Promise<string>
  setHkcuPath: (nextPath: string) => Promise<void>
  broadcastSettingChange: () => Promise<void>
}

export interface CliInstallerDependencies {
  platform?: NodeJS.Platform
  execPath?: string
  appVersion?: string
  homeDir?: string
  localAppDataDir?: string
  fs?: CliInstallerFs
  winRegistry?: WinRegistryAdapter
}

export function buildHkcuPathReadScript(): string {
  return [
    "$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $false)",
    "if ($null -eq $key) { '' } else { try { $val = $key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); if ($null -eq $val) { '' } else { [string]$val } } finally { $key.Close() } }"
  ].join('; ')
}

export function buildHkcuPathWriteScript(): string {
  return [
    "$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')",
    "try { $key.SetValue('Path', $env:INKIVA_NEXT_PATH, [Microsoft.Win32.RegistryValueKind]::ExpandString) } finally { $key.Close() }"
  ].join('; ')
}

export function buildWindowsShimContent(execPath: string, appVersion: string): string {
  return [
    '@echo off',
    INKIVA_SHIM_MARKER,
    'setlocal',
    'if "%~1"=="--version" (',
    `  echo Inkiva ${appVersion}`,
    '  exit /b 0',
    ')',
    'set "_INKIVA_SYNC=0"',
    'for %%A in (%*) do (',
    '  if "%%~A"=="-w" set "_INKIVA_SYNC=1"',
    '  if "%%~A"=="--wait" set "_INKIVA_SYNC=1"',
    '  if "%%~A"=="--from-clipboard" set "_INKIVA_SYNC=1"',
    '  if "%%~A"=="-" set "_INKIVA_SYNC=1"',
    ')',
    'if "%_INKIVA_SYNC%"=="1" (',
    `  "${execPath}" %*`,
    '  exit /b %ERRORLEVEL%',
    ')',
    `start "" "${execPath}" %*`,
    ''
  ].join('\r\n')
}

export function detectMacLaunchRestriction(execPath: string): MacLaunchRestriction | null {
  if (/^\/Volumes\//.test(execPath)) {
    return 'dmg-mounted'
  }
  if (/\/AppTranslocation\//.test(execPath)) {
    return 'app-translocation'
  }
  return null
}

export function updateUserPathValue(
  currentPath: string,
  binDir: string,
  mode: 'add' | 'remove'
): string {
  const normalizedTarget = binDir.trim().replace(/[\\/]+$/, '').toLowerCase()
  const segments = currentPath
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)

  const filtered = segments.filter(
    (seg) => seg.replace(/[\\/]+$/, '').toLowerCase() !== normalizedTarget
  )

  if (mode === 'add') {
    filtered.push(binDir)
  }

  return filtered.join(';')
}

function createDefaultFs(): CliInstallerFs {
  return {
    exists: (p) => fs.existsSync(p),
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    writeFile: (p, content, mode) => fs.writeFileSync(p, content, { encoding: 'utf8', mode }),
    unlink: (p) => fs.unlinkSync(p),
    mkdir: (p) => fs.mkdirSync(p, { recursive: true }),
    symlink: (target, linkPath) => fs.symlinkSync(target, linkPath),
    readlink: (p) => fs.readlinkSync(p),
    lstatIsSymlink: (p) => {
      try {
        return fs.lstatSync(p).isSymbolicLink()
      } catch {
        return false
      }
    }
  }
}

function createDefaultWinRegistry(): WinRegistryAdapter {
  return {
    getHkcuPath: async() => {
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        buildHkcuPathReadScript()
      ])
      return stdout.trim()
    },
    setHkcuPath: async(nextPath: string) => {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        buildHkcuPathWriteScript()
      ], {
        env: { ...process.env, INKIVA_NEXT_PATH: nextPath }
      })
    },
    broadcastSettingChange: async() => {
      const broadcastScript = [
        '$sig = \'[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);\'',
        '$u32 = Add-Type -MemberDefinition $sig -Name NativeWin32 -Namespace InkivaCli -PassThru',
        '$res = [UIntPtr]::Zero',
        '[void]$u32::SendMessageTimeout([IntPtr]0xffff, 0x001A, [UIntPtr]::Zero, "Environment", 2, 5000, [ref]$res)'
      ].join('; ')
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        broadcastScript
      ]).catch(() => {})
    }
  }
}

function extractWinShimTarget(content: string): string | null {
  if (!content.includes(INKIVA_SHIM_MARKER)) return null
  const match = /"([^"]+)"\s+%\*/.exec(content)
  return match ? match[1] : null
}

function isInkivaMacTarget(target: string): boolean {
  return /inkiva/i.test(target)
}

function appendMacLocalBinToProfile(
  fsAdapter: CliInstallerFs,
  profilePath: string,
  localBinDir: string
): boolean {
  const existing = fsAdapter.exists(profilePath) ? fsAdapter.readFile(profilePath) : ''
  if (existing.includes(INKIVA_PROFILE_START) || existing.includes(localBinDir)) {
    return false
  }
  const block = `\n${INKIVA_PROFILE_START}\nexport PATH="${localBinDir}:$PATH"\n${INKIVA_PROFILE_END}\n`
  fsAdapter.writeFile(profilePath, existing + block)
  return true
}

function removeMacLocalBinFromProfile(fsAdapter: CliInstallerFs, profilePath: string): void {
  if (!fsAdapter.exists(profilePath)) return
  const existing = fsAdapter.readFile(profilePath)
  const blockRe = new RegExp(
    `\\n?${INKIVA_PROFILE_START}[\\s\\S]*?${INKIVA_PROFILE_END}\\n?`,
    'g'
  )
  const updated = existing.replace(blockRe, '\n')
  if (updated !== existing) {
    fsAdapter.writeFile(profilePath, updated)
  }
}

export function createCliInstaller(deps: CliInstallerDependencies = {}) {
  const platform = deps.platform ?? process.platform
  const execPath = deps.execPath ?? process.execPath
  const appVersion =
    deps.appVersion ?? (typeof INKIVA_VERSION_STRING !== 'undefined' ? INKIVA_VERSION_STRING : '0.12.0')
  const homeDir = deps.homeDir ?? os.homedir()
  const localAppDataDir =
    deps.localAppDataDir ?? process.env.LOCALAPPDATA ?? path.join(homeDir, 'AppData', 'Local')
  const fsAdapter = deps.fs ?? createDefaultFs()
  const winRegistry = deps.winRegistry ?? createDefaultWinRegistry()

  const getTargetPath = (options?: CliInstallOptions): string => {
    if (platform === 'win32') {
      return path.win32.join(localAppDataDir, 'Inkiva', 'bin', 'inkiva.cmd')
    }
    if (options?.targetScope === 'system') {
      return '/usr/local/bin/inkiva'
    }
    return path.posix.join(homeDir, '.local', 'bin', 'inkiva')
  }

  const getStatus = async(options?: CliInstallOptions): Promise<CliInstallStatus> => {
    const targetPath = getTargetPath(options)
    const restriction = platform === 'darwin' ? detectMacLaunchRestriction(execPath) : null

    if (!fsAdapter.exists(targetPath) && !fsAdapter.lstatIsSymlink(targetPath)) {
      return { platform, status: 'not-installed', targetPath, execPath, restriction }
    }

    if (platform === 'win32') {
      const content = fsAdapter.readFile(targetPath)
      const resolvedTarget = extractWinShimTarget(content)
      if (!resolvedTarget) {
        return { platform, status: 'conflict', targetPath, execPath, restriction }
      }
      const matchesCurrent = resolvedTarget.toLowerCase() === execPath.toLowerCase()
      const targetExists = matchesCurrent || fsAdapter.exists(resolvedTarget)
      return {
        platform,
        status: targetExists && matchesCurrent ? 'installed' : 'broken-path',
        targetPath,
        execPath,
        resolvedTarget,
        restriction
      }
    }

    if (fsAdapter.lstatIsSymlink(targetPath)) {
      const resolvedTarget = fsAdapter.readlink(targetPath)
      if (!isInkivaMacTarget(resolvedTarget)) {
        return { platform, status: 'conflict', targetPath, execPath, resolvedTarget, restriction }
      }
      const valid = resolvedTarget === execPath && fsAdapter.exists(resolvedTarget)
      return {
        platform,
        status: valid ? 'installed' : 'broken-path',
        targetPath,
        execPath,
        resolvedTarget,
        restriction
      }
    }

    return { platform, status: 'conflict', targetPath, execPath, restriction }
  }

  const install = async(options: CliInstallOptions = {}): Promise<CliActionResult> => {
    const targetPath = getTargetPath(options)

    if (platform === 'darwin') {
      const restriction = detectMacLaunchRestriction(execPath)
      if (restriction) {
        return {
          ok: false,
          status: 'not-installed',
          targetPath,
          code: restriction,
          message:
            restriction === 'dmg-mounted'
              ? 'Inkiva is running from a mounted DMG (/Volumes). Move Inkiva.app to /Applications first.'
              : 'Inkiva is running under Gatekeeper App Translocation. Move Inkiva.app to /Applications first.'
        }
      }
    } else if (platform !== 'win32') {
      return {
        ok: false,
        status: 'not-installed',
        targetPath,
        code: 'unsupported',
        message: `CLI installer is not supported on ${platform}.`
      }
    }

    const current = await getStatus(options)
    if (current.status === 'conflict') {
      return {
        ok: false,
        status: 'conflict',
        targetPath,
        code: 'conflict',
        message: `Refusing to overwrite non-Inkiva file at ${targetPath}.`
      }
    }

    if (platform === 'win32') {
      const binDir = path.win32.dirname(targetPath)
      fsAdapter.mkdir(binDir)
      const shimContent = buildWindowsShimContent(execPath, appVersion)
      fsAdapter.writeFile(targetPath, shimContent)

      const existingPath = await winRegistry.getHkcuPath()
      const nextPath = updateUserPathValue(existingPath, binDir, 'add')
      if (nextPath !== existingPath) {
        await winRegistry.setHkcuPath(nextPath)
        await winRegistry.broadcastSettingChange()
      }

      return {
        ok: true,
        status: 'installed',
        targetPath,
        message: `Installed Inkiva CLI shim at ${targetPath}.`
      }
    }

    const targetDir = path.posix.dirname(targetPath)
    try {
      fsAdapter.mkdir(targetDir)
      if (fsAdapter.exists(targetPath) || fsAdapter.lstatIsSymlink(targetPath)) {
        fsAdapter.unlink(targetPath)
      }
      fsAdapter.symlink(execPath, targetPath)
    } catch (error) {
      const errno = error as NodeJS.ErrnoException
      if (errno.code === 'EACCES' || errno.code === 'EPERM') {
        return {
          ok: false,
          status: current.status,
          targetPath,
          code: 'permission-required',
          manualCommand: `sudo mkdir -p "${targetDir}" && sudo ln -sf "${execPath}" "${targetPath}"`,
          message: `Write permission denied for ${targetPath}. Run the command manually or install to ~/.local/bin/inkiva.`
        }
      }
      throw error
    }

    let profileUpdated = false
    if (options.targetScope !== 'system' && options.confirmShellProfileUpdate) {
      const zshrc = path.posix.join(homeDir, '.zshrc')
      const bashProfile = path.posix.join(homeDir, '.bash_profile')
      profileUpdated =
        appendMacLocalBinToProfile(fsAdapter, zshrc, targetDir) ||
        appendMacLocalBinToProfile(fsAdapter, bashProfile, targetDir)
    }

    return {
      ok: true,
      status: 'installed',
      targetPath,
      profileUpdated,
      message: `Installed Inkiva CLI symlink at ${targetPath}.`
    }
  }

  const uninstall = async(options: CliInstallOptions = {}): Promise<CliActionResult> => {
    const targetPath = getTargetPath(options)
    const current = await getStatus(options)

    if (current.status === 'conflict') {
      return {
        ok: false,
        status: 'conflict',
        targetPath,
        code: 'conflict',
        message: `Refusing to remove non-Inkiva file at ${targetPath}.`
      }
    }

    if (current.status === 'not-installed') {
      return {
        ok: true,
        status: 'not-installed',
        targetPath,
        message: 'Inkiva CLI is not installed.'
      }
    }

    fsAdapter.unlink(targetPath)

    if (platform === 'win32') {
      const binDir = path.win32.dirname(targetPath)
      const existingPath = await winRegistry.getHkcuPath()
      const nextPath = updateUserPathValue(existingPath, binDir, 'remove')
      if (nextPath !== existingPath) {
        await winRegistry.setHkcuPath(nextPath)
        await winRegistry.broadcastSettingChange()
      }
    } else if (platform === 'darwin') {
      removeMacLocalBinFromProfile(fsAdapter, path.posix.join(homeDir, '.zshrc'))
      removeMacLocalBinFromProfile(fsAdapter, path.posix.join(homeDir, '.bash_profile'))
    }

    return {
      ok: true,
      status: 'not-installed',
      targetPath,
      message: `Uninstalled Inkiva CLI from ${targetPath}.`
    }
  }

  return {
    getStatus,
    install,
    uninstall
  }
}
