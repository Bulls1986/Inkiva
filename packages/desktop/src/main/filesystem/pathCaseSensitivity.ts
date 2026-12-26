import fs from 'node:fs'
import type { BigIntStats } from 'node:fs'
import path from 'node:path'
import { identityKey } from './atomicSaveReceipt'

const volumeCaseInsensitiveCache = new Map<string, boolean>()

const hasAsciiLetters = (value: string): boolean => /[A-Za-z]/.test(value)

const flipAsciiCase = (value: string): string => {
  let flipped = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 65 && code <= 90) {
      flipped += String.fromCharCode(code + 32)
    } else if (code >= 97 && code <= 122) {
      flipped += String.fromCharCode(code - 32)
    } else {
      flipped += value[i]
    }
  }
  return flipped
}

const findExistingAncestor = (
  resolvedPath: string,
  pathApi: typeof path.posix | typeof path.win32 = path
): { path: string; stat: BigIntStats } | null => {
  let current = resolvedPath
  while (true) {
    try {
      return { path: current, stat: fs.statSync(current, { bigint: true }) }
    } catch {
      const parent = pathApi.dirname(current)
      if (parent === current) return null
      current = parent
    }
  }
}

const findSameVolumeProbeTarget = (
  existingPath: string,
  existingStat: BigIntStats
): string | null => {
  const parent = path.dirname(existingPath)
  const base = path.basename(existingPath)
  if (parent !== existingPath && hasAsciiLetters(base)) {
    try {
      if (fs.statSync(parent, { bigint: true }).dev === existingStat.dev) {
        return existingPath
      }
    } catch {
      // Fall through to directory inspection when parent stat is unavailable.
    }
  }

  if (existingStat.isDirectory()) {
    try {
      const entries = fs.readdirSync(existingPath)
      for (const entry of entries) {
        if (hasAsciiLetters(entry)) {
          return path.join(existingPath, entry)
        }
      }
    } catch {
      // Fall through to ancestor walk when directory listing is unavailable.
    }
  }

  let cursor = existingPath
  while (true) {
    const cursorParent = path.dirname(cursor)
    if (cursorParent === cursor) break
    try {
      if (fs.statSync(cursorParent, { bigint: true }).dev !== existingStat.dev) break
      if (hasAsciiLetters(path.basename(cursor))) {
        return cursor
      }
      try {
        for (const entry of fs.readdirSync(cursorParent)) {
          if (hasAsciiLetters(entry)) {
            return path.join(cursorParent, entry)
          }
        }
      } catch {
        // Ignore unreadable parent directory and keep walking up the same volume.
      }
      cursor = cursorParent
    } catch {
      break
    }
  }
  return null
}

/**
 * Determine whether the filesystem directory/volume containing `pathname` is
 * case-insensitive.
 *
 * - On macOS results are cached by full-precision `String(stat.dev)`.
 * - On Windows NTFS supports per-directory case sensitivity, so probing is
 *   cached per directory and uses full-precision bigint identity keys.
 * - When physical identity cannot be confirmed, conservatively returns `false`
 *   so distinct files are never collapsed or deleted.
 */
export const isPathCaseInsensitive = (pathname: string): boolean => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return false

  const pathApi = process.platform === 'win32' ? path.win32 : path
  const resolved = pathApi.resolve(pathname)
  const ancestor = findExistingAncestor(resolved, pathApi)
  if (!ancestor) return false

  let cacheKey: string
  let targetDir: string | null = null
  if (process.platform === 'win32') {
    targetDir = ancestor.stat.isDirectory() ? ancestor.path : pathApi.dirname(ancestor.path)
    let dirKey: string | null
    try {
      const dirStat = fs.statSync(targetDir, { bigint: true })
      dirKey = identityKey({
        dev: dirStat.dev,
        ino: dirStat.ino,
        birthtimeNs: dirStat.birthtimeNs
      })
    } catch {
      return false
    }
    if (!dirKey) {
      // Cannot confirm physical directory identity; never cache and
      // conservatively distinguish case variants (FU-658-01 / C3).
      return false
    }
    cacheKey = `win32:${dirKey}`
  } else {
    cacheKey = String(ancestor.stat.dev)
  }

  const cached = volumeCaseInsensitiveCache.get(cacheKey)
  if (cached !== undefined) return cached

  let probeTarget: string | null = null
  if (process.platform === 'win32' && targetDir) {
    // NTFS case sensitivity is per-directory. Never walk up to a parent
    // directory or share cache keys across case-variant sibling directories
    // (`Docs` vs `docs`).
    if (!ancestor.stat.isDirectory() && hasAsciiLetters(pathApi.basename(ancestor.path))) {
      probeTarget = ancestor.path
    } else {
      try {
        for (const entry of fs.readdirSync(targetDir)) {
          if (hasAsciiLetters(entry)) {
            probeTarget = pathApi.join(targetDir, entry)
            break
          }
        }
      } catch {
        return false
      }
    }
  } else {
    probeTarget = findSameVolumeProbeTarget(ancestor.path, ancestor.stat)
  }

  if (!probeTarget) {
    // Cannot determine safely on an empty directory/mountpoint without lettered
    // entries; do not cache and conservatively distinguish case variants.
    return false
  }

  try {
    const originalStat = fs.lstatSync(probeTarget, { bigint: true })
    const originalKey = identityKey({
      dev: originalStat.dev,
      ino: originalStat.ino,
      birthtimeNs: originalStat.birthtimeNs
    })
    if (!originalKey) {
      return false
    }
    const flippedPath = pathApi.join(
      pathApi.dirname(probeTarget),
      flipAsciiCase(pathApi.basename(probeTarget))
    )
    let insensitive: boolean
    try {
      const alternateStat = fs.lstatSync(flippedPath, { bigint: true })
      const alternateKey = identityKey({
        dev: alternateStat.dev,
        ino: alternateStat.ino,
        birthtimeNs: alternateStat.birthtimeNs
      })
      insensitive = alternateKey !== null && alternateKey === originalKey
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        insensitive = false
      } else {
        return false
      }
    }
    volumeCaseInsensitiveCache.set(cacheKey, insensitive)
    return insensitive
  } catch {
    return false
  }
}

export interface CanonicalPathOptions {
  nfc?: boolean
}

/**
 * Canonicalize a filesystem path into a comparison key that respects the
 * case sensitivity of its underlying volume.
 */
export const canonicalizeFsPath = (pathname: string, options?: CanonicalPathOptions): string => {
  const resolved = path.resolve(pathname)
  const normalized = options?.nfc ? resolved.normalize('NFC') : resolved
  return isPathCaseInsensitive(normalized) ? normalized.toLowerCase() : normalized
}

export const isLexicallyCaseOnlyRename = (src: string, dest: string): boolean => {
  const srcResolved = path.resolve(src)
  const destResolved = path.resolve(dest)
  return (
    srcResolved !== destResolved &&
    srcResolved.toLowerCase() === destResolved.toLowerCase()
  )
}

export const isCaseOnlyRenameOnVolume = (
  src: string,
  dest: string,
  isCaseInsensitive: (targetPath: string) => boolean = isPathCaseInsensitive
): boolean => isLexicallyCaseOnlyRename(src, dest) && isCaseInsensitive(src)

export const clearVolumeCaseSensitivityCache = (): void => {
  volumeCaseInsensitiveCache.clear()
}
