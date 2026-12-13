import { lstatSync, readdirSync, statSync } from 'node:fs'
import type { Stats } from 'node:fs'
import path from 'node:path'

const volumeCaseInsensitiveCache = new Map<number, boolean>()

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

const findExistingAncestor = (resolvedPath: string): { path: string; stat: Stats } | null => {
  let current = resolvedPath
  while (true) {
    try {
      return { path: current, stat: statSync(current) }
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return null
      current = parent
    }
  }
}

const findSameVolumeProbeTarget = (existingPath: string, existingStat: Stats): string | null => {
  const parent = path.dirname(existingPath)
  const base = path.basename(existingPath)
  if (parent !== existingPath && hasAsciiLetters(base)) {
    try {
      if (statSync(parent).dev === existingStat.dev) {
        return existingPath
      }
    } catch {
      // Fall through to directory inspection when parent stat is unavailable.
    }
  }

  if (!existingStat.isDirectory()) return null
  try {
    const entries = readdirSync(existingPath)
    for (const entry of entries) {
      if (hasAsciiLetters(entry)) {
        return path.join(existingPath, entry)
      }
    }
  } catch {
    return null
  }
  return null
}

/**
 * Determine whether the filesystem volume containing `pathname` is case-insensitive.
 * Results are cached by `stat.dev` so editor hot paths incur no repeated probe I/O.
 */
export const isPathCaseInsensitive = (pathname: string): boolean => {
  if (process.platform === 'win32') return true
  if (process.platform !== 'darwin') return false

  const resolved = path.resolve(pathname)
  const ancestor = findExistingAncestor(resolved)
  if (!ancestor) return true

  const cached = volumeCaseInsensitiveCache.get(ancestor.stat.dev)
  if (cached !== undefined) return cached

  const probeTarget = findSameVolumeProbeTarget(ancestor.path, ancestor.stat)
  if (!probeTarget) {
    // Cannot determine safely on an empty mountpoint without lettered entries; do not cache.
    return true
  }

  try {
    const originalStat = lstatSync(probeTarget)
    const flippedPath = path.join(
      path.dirname(probeTarget),
      flipAsciiCase(path.basename(probeTarget))
    )
    let insensitive: boolean
    try {
      const alternateStat = lstatSync(flippedPath)
      insensitive = alternateStat.dev === originalStat.dev && alternateStat.ino === originalStat.ino
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        insensitive = false
      } else {
        return true
      }
    }
    volumeCaseInsensitiveCache.set(ancestor.stat.dev, insensitive)
    return insensitive
  } catch {
    return true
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

export const clearVolumeCaseSensitivityCache = (): void => {
  volumeCaseInsensitiveCache.clear()
}
