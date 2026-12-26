import fs from 'fs'
import path from 'path'
import { isPathCaseInsensitive } from '../filesystem/pathCaseSensitivity'
import {
  inspectPhysicalFileSync,
  type PhysicalFileIdentity
} from '../filesystem/atomicSaveReceipt'

export interface CanonicalPath {
  /** Normalized path used when opening or displaying the document. */
  path: string
  /** Stable comparison key for the target platform. */
  key: string
}

export interface CanonicalizePathOptions {
  /** Force case-sensitive or case-insensitive comparison when known. */
  isCaseSensitive?: boolean
  /** Optional custom directory/volume case-insensitivity probe. */
  isCaseInsensitive?: (targetPath: string) => boolean
}

export interface PhysicalIdentityComparisonOptions extends CanonicalizePathOptions {
  platform?: NodeJS.Platform
  /** Optional override for physical file identity inspection (used in tests). */
  inspectIdentity?: (pathname: string) => PhysicalFileIdentity | null
}

const getPathApi = (platform: NodeJS.Platform): typeof path.posix | typeof path.win32 =>
  platform === 'win32' ? path.win32 : path.posix

const normalizeForPlatform = (pathname: string, platform: NodeJS.Platform): string => {
  const pathApi = getPathApi(platform)
  let normalized = pathApi.normalize(pathApi.resolve(pathname))

  if (platform === process.platform) {
    try {
      normalized = pathApi.normalize(fs.realpathSync.native(normalized))
    } catch {
      // Missing recovery files and paths from a not-yet-mounted volume are
      // still valid inputs. Keep the lexical normalization in that case.
    }
  }

  if (platform === 'win32') {
    normalized = normalized.replace(/^([a-z]):/, (_, drive: string) => `${drive.toUpperCase()}:`)
  }
  return normalized
}

/**
 * Normalize a path using the rules of the target operating system.
 *
 * `realpath` is intentionally best-effort: a recovery entry may point at a
 * deleted file, but the missing path still has to be stable enough to dedupe
 * repeated startup/open requests. Existing paths additionally collapse
 * symlink aliases when the process is running on the target platform.
 *
 * On live Windows volumes (`platform === 'win32' && platform === process.platform`),
 * per-directory case sensitivity is probed instead of blindly lowercasing so
 * case-sensitive directories keep `b.md` and `B.md` strictly separated.
 */
export const canonicalizePath = (
  pathname: string,
  platform: NodeJS.Platform = process.platform,
  options: CanonicalizePathOptions = {}
): CanonicalPath => {
  if (typeof pathname !== 'string' || pathname.length === 0) {
    return { path: '', key: '' }
  }

  const normalized = normalizeForPlatform(pathname, platform)

  let isCaseInsensitive: boolean
  if (typeof options.isCaseSensitive === 'boolean') {
    isCaseInsensitive = !options.isCaseSensitive
  } else if (options.isCaseInsensitive) {
    isCaseInsensitive = options.isCaseInsensitive(normalized)
  } else if (platform === 'win32') {
    isCaseInsensitive = platform !== process.platform || isPathCaseInsensitive(normalized)
  } else if (platform === 'darwin') {
    isCaseInsensitive = platform !== process.platform || isPathCaseInsensitive(normalized)
  } else {
    isCaseInsensitive = false
  }

  const key = isCaseInsensitive ? normalized.toLowerCase() : normalized
  return { path: normalized, key }
}

export const canonicalPathKey = (
  pathname: string,
  platform: NodeJS.Platform = process.platform,
  options: CanonicalizePathOptions = {}
): string | null => {
  const { key } = canonicalizePath(pathname, platform, options)
  return key || null
}

/**
 * Compare two paths using full-precision physical identity (`dev:ino:birthtimeNs`
 * via `bigint`) whenever paths differ only in case. When identity cannot be
 * confirmed on the live platform (or when an `inspectIdentity` probe returns
 * null/unconfirmed), conservatively returns `false` so distinct files are never
 * merged or deleted (FU-658-01).
 */
export const areSamePhysicalPathsSync = (
  pathA: string,
  pathB: string,
  options: PhysicalIdentityComparisonOptions = {}
): boolean => {
  if (!pathA || !pathB) return false
  const platform = options.platform ?? process.platform
  const normA = normalizeForPlatform(pathA, platform)
  const normB = normalizeForPlatform(pathB, platform)
  if (!normA || !normB) return false
  if (normA === normB) return true

  if (normA.toLowerCase() !== normB.toLowerCase()) {
    return false
  }

  if (options.isCaseSensitive === true) {
    return false
  }

  const hasCustomInspector = typeof options.inspectIdentity === 'function'
  if (hasCustomInspector || platform === process.platform) {
    const inspect = options.inspectIdentity ?? inspectPhysicalFileSync
    const idA = inspect(normA)
    const idB = inspect(normB)
    if (!idA?.key || !idB?.key) {
      return false
    }
    return idA.key === idB.key
  }

  const keyA = canonicalPathKey(pathA, platform, options)
  const keyB = canonicalPathKey(pathB, platform, options)
  return keyA !== null && keyA === keyB
}
