import { lstatSync, readdirSync, statSync } from 'node:fs'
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

const findExistingAncestor = (resolvedPath: string): { path: string; stat: BigIntStats } | null => {
  let current = resolvedPath
  while (true) {
    try {
      return { path: current, stat: statSync(current, { bigint: true }) }
    } catch {
      const parent = path.dirname(current)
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
      if (statSync(parent, { bigint: true }).dev === existingStat.dev) {
        return existingPath
      }
    } catch {
      // Fall through to directory inspection when parent stat is unavailable.
    }
  }

  if (existingStat.isDirectory()) {
    try {
      const entries = readdirSync(existingPath)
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
      if (statSync(cursorParent, { bigint: true }).dev !== existingStat.dev) break
      if (hasAsciiLetters(path.basename(cursor))) {
        return cursor
      }
      try {
        for (const entry of readdirSync(cursorParent)) {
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

  const resolved = path.resolve(pathname)
  const ancestor = findExistingAncestor(resolved)
  if (!ancestor) return false

  const cacheKey =
    process.platform === 'win32'
      ? path.dirname(resolved).toLowerCase()
      : String(ancestor.stat.dev)
  const cached = volumeCaseInsensitiveCache.get(cacheKey)
  if (cached !== undefined) return cached

  const probeTarget = findSameVolumeProbeTarget(ancestor.path, ancestor.stat)
  if (!probeTarget) {
    // Cannot determine safely on an empty mountpoint without lettered entries;
    // do not cache and conservatively distinguish case variants.
    return false
  }

  try {
    const originalStat = lstatSync(probeTarget, { bigint: true })
    const originalKey = identityKey({
      dev: originalStat.dev,
      ino: originalStat.ino,
      birthtimeNs: originalStat.birthtimeNs
    })
    if (!originalKey) {
      return false
    }
    const flippedPath = path.join(
      path.dirname(probeTarget),
      flipAsciiCase(path.basename(probeTarget))
    )
    let insensitive: boolean
    try {
      const alternateStat = lstatSync(flippedPath, { bigint: true })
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
    const finalCacheKey =
      process.platform === 'win32'
        ? path.dirname(probeTarget).toLowerCase()
        : String(ancestor.stat.dev)
    volumeCaseInsensitiveCache.set(finalCacheKey, insensitive)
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
