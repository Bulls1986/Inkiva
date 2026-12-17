import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  PreflightLocalTargetCheckRequest,
  PreflightLocalTargetCheckResult
} from '@shared/types/preflight'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

const MAX_PREFLIGHT_TARGET_CHECKS = 250
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

const resolveFilePathTarget = (baseDir: string, rawTarget: string): string | null => {
  const normalized = rawTarget.replace(/\\/g, '/').trim()
  if (!normalized || normalized.includes('\0') || normalized.startsWith('#')) {
    return null
  }
  if (URL_SCHEME_RE.test(normalized) || WINDOWS_DRIVE_RE.test(normalized)) {
    return null
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(normalized)
  } catch {
    decoded = normalized
  }
  if (decoded.startsWith('/')) {
    return path.resolve(decoded)
  }
  return path.resolve(baseDir, decoded)
}

export async function checkPreflightLocalTargets(
  request: PreflightLocalTargetCheckRequest
): Promise<PreflightLocalTargetCheckResult> {
  const result: PreflightLocalTargetCheckResult = {}
  const targets = Array.isArray(request?.targets) ? request.targets : []
  if (targets.length === 0) return result

  let baseDir: string | null = null
  let realBoundaryRoot: string | null = null

  if (request.workspaceRoot && !request.workspaceRoot.includes('\0')) {
    try {
      const realWs = await fs.realpath(request.workspaceRoot)
      const wsStat = await fs.stat(realWs)
      if (wsStat.isDirectory()) {
        realBoundaryRoot = realWs
      }
    } catch {
      realBoundaryRoot = null
    }
  }

  if (request.baseFilePath && !request.baseFilePath.includes('\0')) {
    try {
      const realFile = await fs.realpath(request.baseFilePath)
      const fileStat = await fs.stat(realFile)
      if (fileStat.isFile()) {
        baseDir = path.dirname(realFile)
      }
    } catch {
      baseDir = null
    }
  }

  if (!baseDir) {
    baseDir = realBoundaryRoot
  }
  if (!realBoundaryRoot && baseDir) {
    realBoundaryRoot = baseDir
  }

  const seen = new Set<string>()
  for (const rawTarget of targets) {
    if (seen.size >= MAX_PREFLIGHT_TARGET_CHECKS) break
    if (typeof rawTarget !== 'string') continue
    const key = rawTarget.trim()
    if (!key || seen.has(key)) continue
    seen.add(key)

    if (!baseDir || !realBoundaryRoot) {
      result[key] = false
      continue
    }

    const candidate = resolveFilePathTarget(baseDir, key)
    if (!candidate) {
      result[key] = false
      continue
    }

    try {
      const realTarget = await fs.realpath(candidate)
      if (realTarget !== realBoundaryRoot && !isPathWithinRealRoot(realBoundaryRoot, realTarget)) {
        result[key] = false
        continue
      }
      const stat = await fs.stat(realTarget)
      result[key] = stat.isFile() || stat.isDirectory()
    } catch {
      result[key] = false
    }
  }

  return result
}
