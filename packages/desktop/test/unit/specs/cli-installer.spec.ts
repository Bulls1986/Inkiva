import { describe, expect, it } from 'vitest'
import {
  buildHkcuPathReadScript,
  buildHkcuPathWriteScript,
  buildWindowsShimContent,
  createCliInstaller,
  detectMacLaunchRestriction,
  updateUserPathValue
} from '../../../src/main/cli/installer'

describe('BL-026 CLI installer base (Windows & macOS)', () => {
  it('installs Windows user-level .cmd shim and HKCU Path idempotently without UAC', async() => {
    const files = new Map<string, string>()
    let hkcuPath = 'C:\\Windows\\System32;C:\\Tools\\Git\\bin'
    let broadcastCount = 0

    const installer = createCliInstaller({
      platform: 'win32',
      execPath: 'D:\\Portable\\Inkiva-v1\\Inkiva.exe',
      localAppDataDir: 'C:\\Users\\Alice\\AppData\\Local',
      homeDir: 'C:\\Users\\Alice',
      fs: {
        exists: (p) => files.has(p),
        readFile: (p) => {
          const val = files.get(p)
          if (val === undefined) throw new Error('ENOENT')
          return val
        },
        writeFile: (p, content) => {
          files.set(p, content)
        },
        unlink: (p) => {
          files.delete(p)
        },
        mkdir: () => {},
        symlink: () => {},
        readlink: () => '',
        lstatIsSymlink: () => false
      },
      winRegistry: {
        getHkcuPath: async() => hkcuPath,
        setHkcuPath: async(next) => {
          hkcuPath = next
        },
        broadcastSettingChange: async() => {
          broadcastCount += 1
        }
      }
    })

    const shimPath = 'C:\\Users\\Alice\\AppData\\Local\\Inkiva\\bin\\inkiva.cmd'
    const binDir = 'C:\\Users\\Alice\\AppData\\Local\\Inkiva\\bin'

    expect((await installer.getStatus()).status).toBe('not-installed')

    const res1 = await installer.install()
    expect(res1.ok).toBe(true)
    expect(files.get(shimPath)).toContain('@rem Inkiva CLI shim')
    expect(files.get(shimPath)).toContain('start "" "D:\\Portable\\Inkiva-v1\\Inkiva.exe" %*')
    expect(files.get(shimPath)).toContain('if "%~1"=="--version"')
    expect(hkcuPath).toBe(`C:\\Windows\\System32;C:\\Tools\\Git\\bin;${binDir}`)
    expect(broadcastCount).toBe(1)

    // Portable move: reinstalling with a new execPath overwrites shim without duplicating PATH
    const movedInstaller = createCliInstaller({
      platform: 'win32',
      execPath: 'D:\\Portable\\Inkiva-v2\\Inkiva.exe',
      localAppDataDir: 'C:\\Users\\Alice\\AppData\\Local',
      homeDir: 'C:\\Users\\Alice',
      fs: {
        exists: (p) => files.has(p) || p === 'D:\\Portable\\Inkiva-v2\\Inkiva.exe',
        readFile: (p) => files.get(p) ?? '',
        writeFile: (p, content) => files.set(p, content),
        unlink: (p) => files.delete(p),
        mkdir: () => {},
        symlink: () => {},
        readlink: () => '',
        lstatIsSymlink: () => false
      },
      winRegistry: {
        getHkcuPath: async() => hkcuPath,
        setHkcuPath: async(next) => {
          hkcuPath = next
        },
        broadcastSettingChange: async() => {
          broadcastCount += 1
        }
      }
    })

    const res2 = await movedInstaller.install()
    expect(res2.ok).toBe(true)
    expect(files.get(shimPath)).toContain('start "" "D:\\Portable\\Inkiva-v2\\Inkiva.exe" %*')
    expect(hkcuPath.split(';').filter((seg) => seg === binDir)).toHaveLength(1)

    const uninst = await movedInstaller.uninstall()
    expect(uninst.ok).toBe(true)
    expect(files.has(shimPath)).toBe(false)
    expect(hkcuPath).toBe('C:\\Windows\\System32;C:\\Tools\\Git\\bin')
  })

  it('refuses to overwrite a non-Inkiva conflict on Windows', async() => {
    const shimPath = 'C:\\Users\\Alice\\AppData\\Local\\Inkiva\\bin\\inkiva.cmd'
    const files = new Map<string, string>([[shimPath, '@echo other tool']])

    const installer = createCliInstaller({
      platform: 'win32',
      execPath: 'C:\\Program Files\\Inkiva\\Inkiva.exe',
      localAppDataDir: 'C:\\Users\\Alice\\AppData\\Local',
      homeDir: 'C:\\Users\\Alice',
      fs: {
        exists: (p) => files.has(p),
        readFile: (p) => files.get(p) ?? '',
        writeFile: (p, content) => files.set(p, content),
        unlink: (p) => files.delete(p),
        mkdir: () => {},
        symlink: () => {},
        readlink: () => '',
        lstatIsSymlink: () => false
      },
      winRegistry: {
        getHkcuPath: async() => '',
        setHkcuPath: async() => {},
        broadcastSettingChange: async() => {}
      }
    })

    expect((await installer.getStatus()).status).toBe('conflict')
    const res = await installer.install()
    expect(res.ok).toBe(false)
    expect(res.code).toBe('conflict')
    expect(files.get(shimPath)).toBe('@echo other tool')
  })

  it('blocks macOS DMG (/Volumes) and App Translocation paths before install', () => {
    expect(detectMacLaunchRestriction('/Volumes/Inkiva/Inkiva.app/Contents/MacOS/Inkiva')).toBe(
      'dmg-mounted'
    )
    expect(
      detectMacLaunchRestriction(
        '/private/var/folders/ab/cd/T/AppTranslocation/12345/d/Inkiva.app/Contents/MacOS/Inkiva'
      )
    ).toBe('app-translocation')
    expect(detectMacLaunchRestriction('/Applications/Inkiva.app/Contents/MacOS/Inkiva')).toBeNull()
  })

  it('prefers ~/.local/bin/inkiva on macOS and requires confirmation before editing shell profile', async() => {
    const symlinks = new Map<string, string>()
    const files = new Map<string, string>([
      ['/Applications/Inkiva.app/Contents/MacOS/Inkiva', 'binary'],
      ['/Users/bob/.zshrc', 'export EDITOR=vim\n']
    ])

    const installer = createCliInstaller({
      platform: 'darwin',
      execPath: '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      homeDir: '/Users/bob',
      fs: {
        exists: (p) => files.has(p) || symlinks.has(p),
        readFile: (p) => files.get(p) ?? '',
        writeFile: (p, content) => files.set(p, content),
        unlink: (p) => {
          files.delete(p)
          symlinks.delete(p)
        },
        mkdir: () => {},
        symlink: (target, linkPath) => symlinks.set(linkPath, target),
        readlink: (p) => symlinks.get(p) ?? '',
        lstatIsSymlink: (p) => symlinks.has(p)
      }
    })

    const resNoProfile = await installer.install({ confirmShellProfileUpdate: false })
    expect(resNoProfile.ok).toBe(true)
    expect(symlinks.get('/Users/bob/.local/bin/inkiva')).toBe(
      '/Applications/Inkiva.app/Contents/MacOS/Inkiva'
    )
    expect(files.get('/Users/bob/.zshrc')).toBe('export EDITOR=vim\n')

    const resWithProfile = await installer.install({ confirmShellProfileUpdate: true })
    expect(resWithProfile.ok).toBe(true)
    expect(files.get('/Users/bob/.zshrc')).toContain('# Added by Inkiva CLI')
    expect(files.get('/Users/bob/.zshrc')).toContain('.local/bin')
  })

  it('returns permission-required with copyable ln -sf command when /usr/local/bin lacks write access', async() => {
    const installer = createCliInstaller({
      platform: 'darwin',
      execPath: '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
      homeDir: '/Users/bob',
      fs: {
        exists: (p) => p === '/Applications/Inkiva.app/Contents/MacOS/Inkiva',
        readFile: () => '',
        writeFile: () => {},
        unlink: () => {},
        mkdir: () => {},
        symlink: () => {
          const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException
          err.code = 'EACCES'
          throw err
        },
        readlink: () => '',
        lstatIsSymlink: () => false
      }
    })

    const res = await installer.install({ targetScope: 'system' })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('permission-required')
    expect(res.manualCommand).toContain('ln -sf')
    expect(res.manualCommand).toContain('/usr/local/bin/inkiva')
  })

  it('removes only Inkiva bin path segment on Windows PATH update', () => {
    const bin = 'C:\\Users\\Alice\\AppData\\Local\\Inkiva\\bin'
    const added = updateUserPathValue('%USERPROFILE%\\.local\\bin;C:\\Tools', bin, 'add')
    expect(added).toBe(`%USERPROFILE%\\.local\\bin;C:\\Tools;${bin}`)
    const removed = updateUserPathValue(added, bin, 'remove')
    expect(removed).toBe('%USERPROFILE%\\.local\\bin;C:\\Tools')
  })

  it('uses Registry DoNotExpandEnvironmentNames / ExpandString instead of EnvironmentVariable APIs (F1)', () => {
    const readScript = buildHkcuPathReadScript()
    const writeScript = buildHkcuPathWriteScript()

    expect(readScript).toContain('DoNotExpandEnvironmentNames')
    expect(readScript).toContain('OpenSubKey')
    expect(readScript).not.toContain('GetEnvironmentVariable')

    expect(writeScript).toContain('ExpandString')
    expect(writeScript).toContain('SetValue')
    expect(writeScript).not.toContain('SetEnvironmentVariable')
  })

  it('builds Windows shim with empty start title and --version fast-path (F2)', () => {
    const shim = buildWindowsShimContent('C:\\Program Files\\Inkiva\\Inkiva.exe', '0.10.0')
    expect(shim).toContain('if "%~1"=="--version" (')
    expect(shim).toContain('echo Inkiva 0.10.0')
    expect(shim).toContain('exit /b 0')
    expect(shim).toContain('start "" "C:\\Program Files\\Inkiva\\Inkiva.exe" %*')
  })
})
