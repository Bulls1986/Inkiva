import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { MacUpdateRestriction } from '../../shared/types/update'

export interface MacUpdateEnvironmentFsDeps {
  writeFile(filePath: string, data: string, options: { flag: string }): Promise<void>
  rm(filePath: string, options: { force: boolean }): Promise<void>
}

export type MacUpdateEnvironmentResult =
  | {
    supported: true
    appBundlePath: string
    parentDir: string
  }
  | {
    supported: false
    restriction: MacUpdateRestriction
    message: string
    appBundlePath?: string
  }

const DEFAULT_FS_DEPS: MacUpdateEnvironmentFsDeps = {
  writeFile: (filePath, data, options) => fs.writeFile(filePath, data, options),
  rm: (filePath, options) => fs.rm(filePath, options)
}

const RESTRICTION_MESSAGES: Record<MacUpdateRestriction, string> = {
  'app-translocation':
    'Inkiva is running from a macOS App Translocation path. Move Inkiva.app to /Applications before updating.',
  'dmg-mounted':
    'Inkiva is running from a mounted disk image (/Volumes). Copy Inkiva.app to /Applications before updating.',
  'read-only-volume':
    'The application folder is on a read-only volume. Move Inkiva.app to a writable /Applications folder.',
  'not-writable':
    'The current user does not have write permission to update the application bundle in this folder.',
  'non-app-bundle':
    'In-app update requires running Inkiva from a packaged macOS .app bundle.'
}

/**
 * Resolves `<parent>/<Name>.app` from `<parent>/<Name>.app/Contents/MacOS/<bin>`.
 * Returns null if `execPath` is not inside a standard macOS `.app` bundle.
 */
export const resolveMacAppBundlePath = (execPath: string): string | null => {
  if (!execPath || typeof execPath !== 'string') return null
  const normalized = path.posix.normalize(execPath)
  const macOsDir = path.posix.dirname(normalized)
  if (path.posix.basename(macOsDir) !== 'MacOS') return null

  const contentsDir = path.posix.dirname(macOsDir)
  if (path.posix.basename(contentsDir) !== 'Contents') return null

  const appBundleDir = path.posix.dirname(contentsDir)
  if (!appBundleDir.endsWith('.app') || path.posix.basename(appBundleDir) === '.app') {
    return null
  }
  return appBundleDir
}

const getErrorCode = (error: unknown): string | undefined => {
  if (!error || typeof error !== 'object') return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

export const checkMacInAppUpdateEnvironment = async(
  execPath: string,
  fsDeps: MacUpdateEnvironmentFsDeps = DEFAULT_FS_DEPS
): Promise<MacUpdateEnvironmentResult> => {
  const appBundlePath = resolveMacAppBundlePath(execPath)
  if (!appBundlePath) {
    return {
      supported: false,
      restriction: 'non-app-bundle',
      message: RESTRICTION_MESSAGES['non-app-bundle']
    }
  }

  if (execPath.includes('/AppTranslocation/') || appBundlePath.includes('/AppTranslocation/')) {
    return {
      supported: false,
      restriction: 'app-translocation',
      message: RESTRICTION_MESSAGES['app-translocation'],
      appBundlePath
    }
  }

  if (/^\/Volumes\//.test(appBundlePath)) {
    return {
      supported: false,
      restriction: 'dmg-mounted',
      message: RESTRICTION_MESSAGES['dmg-mounted'],
      appBundlePath
    }
  }

  const parentDir = path.posix.dirname(appBundlePath)
  const probeFile = path.posix.join(
    parentDir,
    `.inkiva-write-probe-${process.pid}-${randomUUID()}`
  )

  try {
    await fsDeps.writeFile(probeFile, '', { flag: 'wx' })
    await fsDeps.rm(probeFile, { force: true }).catch(() => {})
    return {
      supported: true,
      appBundlePath,
      parentDir
    }
  } catch (error) {
    await fsDeps.rm(probeFile, { force: true }).catch(() => {})
    const code = getErrorCode(error)
    const restriction: MacUpdateRestriction =
      code === 'EROFS' ? 'read-only-volume' : 'not-writable'
    return {
      supported: false,
      restriction,
      message: RESTRICTION_MESSAGES[restriction],
      appBundlePath
    }
  }
}
