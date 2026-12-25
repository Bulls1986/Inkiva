import fs from 'node:fs/promises'
import path from 'node:path'
import {
  isEncryptedDocumentContent,
  isEncryptedDocumentPrefix
} from '@shared/encryption/documentEncryptionFormat'
import {
  LIVE_LINKS_MAX_FILE_BYTES,
  type LiveLinkReadTargetRequest,
  type LiveLinkReadTargetResult
} from '@shared/types/liveLinks'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

const hasNullByte = (value: unknown): boolean =>
  typeof value !== 'string' || value.length === 0 || value.includes('\0')

const isUrlLike = (target: string): boolean =>
  /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith('//')

const normalizeComparePath = (p: string): string =>
  process.platform === 'win32' ? p.toLowerCase() : p

const isSameOrWithin = (realRoot: string, candidate: string): boolean =>
  normalizeComparePath(path.resolve(realRoot)) === normalizeComparePath(path.resolve(candidate)) ||
  isPathWithinRealRoot(realRoot, candidate)

const hasIgnoredSegment = (relFromRoot: string): boolean =>
  relFromRoot
    .split(/[/\\]+/)
    .some((seg) => seg.toLowerCase() === '.git')

const checkSymlinkSegmentsWithinRoot = async(
  realRoot: string,
  lexicalCandidate: string
): Promise<'ok' | 'escaped' | 'error'> => {
  const rel = path.relative(realRoot, lexicalCandidate)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return 'escaped'
  }
  const parts = rel.split(path.sep).filter(Boolean)
  let current = realRoot
  for (const part of parts) {
    current = path.join(current, part)
    let st: Awaited<ReturnType<typeof fs.lstat>>
    try {
      st = await fs.lstat(current)
    } catch {
      return 'error'
    }
    if (st.isSymbolicLink()) {
      try {
        const resolvedLink = await fs.realpath(current)
        if (!isSameOrWithin(realRoot, resolvedLink)) {
          return 'escaped'
        }
      } catch {
        return 'escaped'
      }
    }
  }
  return 'ok'
}

/**
 * BL-085/087/104: Security-hardened main-process reader for standard relative Live Links.
 * Enforces workspace root containment, lexical + lstat + realpath anti-escape checks,
 * size bounds (<= 1 MB), and BL-075 encrypted document isolation.
 */
export async function readLiveLinkTarget(
  workspaceRoot: string | null | undefined,
  request: LiveLinkReadTargetRequest
): Promise<LiveLinkReadTargetResult> {
  if (!workspaceRoot || hasNullByte(workspaceRoot)) {
    return {
      ok: false,
      code: 'NO_WORKSPACE_ROOT',
      error: 'Active workspace root is not available for live link reads.'
    }
  }

  if (
    !request ||
    hasNullByte(request.sourceFilePath) ||
    hasNullByte(request.relativePath)
  ) {
    return {
      ok: false,
      code: 'INVALID_PATH',
      error: 'Invalid live link path arguments.'
    }
  }

  const trimmedRel = request.relativePath.trim().split('#')[0] ?? ''
  if (!trimmedRel || isUrlLike(trimmedRel) || path.isAbsolute(trimmedRel)) {
    return {
      ok: false,
      code: 'INVALID_PATH',
      error: 'Live link targets must be workspace-relative paths.'
    }
  }

  let realRoot: string
  let realSourcePath: string
  try {
    realRoot = await fs.realpath(path.resolve(workspaceRoot))
    const rootStat = await fs.lstat(realRoot)
    if (!rootStat.isDirectory()) {
      return {
        ok: false,
        code: 'NO_WORKSPACE_ROOT',
        error: 'Workspace root is not a valid directory.'
      }
    }
    realSourcePath = await fs.realpath(path.resolve(request.sourceFilePath))
  } catch {
    return {
      ok: false,
      code: 'PATH_ESCAPED',
      error: 'Workspace root or source document path could not be verified.'
    }
  }

  if (!isSameOrWithin(realRoot, realSourcePath)) {
    return {
      ok: false,
      code: 'PATH_ESCAPED',
      error: 'Source document resides outside the active workspace root.'
    }
  }

  const lexicalTarget = path.resolve(path.dirname(realSourcePath), trimmedRel)
  if (!isPathWithinRealRoot(realRoot, lexicalTarget)) {
    return {
      ok: false,
      code: 'PATH_ESCAPED',
      error: 'Relative live link traverses outside workspace boundaries.'
    }
  }

  const relLexical = path.relative(realRoot, lexicalTarget)
  if (hasIgnoredSegment(relLexical)) {
    return {
      ok: false,
      code: 'PATH_ESCAPED',
      error: 'Access to .git internal paths is blocked.'
    }
  }

  const segCheck = await checkSymlinkSegmentsWithinRoot(realRoot, lexicalTarget)
  if (segCheck === 'escaped') {
    return {
      ok: false,
      code: 'SYMLINK_BLOCKED',
      error: 'Symlink target resolves outside workspace boundaries.'
    }
  }
  if (segCheck === 'error') {
    return {
      ok: false,
      code: 'READ_ERROR',
      error: 'Target file does not exist or cannot be inspected.'
    }
  }

  let realTarget: string
  let targetStat: Awaited<ReturnType<typeof fs.stat>>
  try {
    realTarget = await fs.realpath(lexicalTarget)
    if (!isPathWithinRealRoot(realRoot, realTarget) || hasIgnoredSegment(path.relative(realRoot, realTarget))) {
      return {
        ok: false,
        code: 'SYMLINK_BLOCKED',
        error: 'Resolved target escapes active workspace root.'
      }
    }
    targetStat = await fs.stat(realTarget)
  } catch {
    return {
      ok: false,
      code: 'READ_ERROR',
      error: 'Target file could not be resolved.'
    }
  }

  if (!targetStat.isFile()) {
    return {
      ok: false,
      code: 'NOT_REGULAR_FILE',
      error: 'Target path is not a regular file.'
    }
  }

  const maxBytes =
    typeof request.maxBytes === 'number' && Number.isFinite(request.maxBytes) && request.maxBytes > 0
      ? Math.min(LIVE_LINKS_MAX_FILE_BYTES, Math.trunc(request.maxBytes))
      : LIVE_LINKS_MAX_FILE_BYTES

  if (targetStat.size > maxBytes) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      error: `Live link target exceeds maximum limit of ${maxBytes} bytes.`
    }
  }

  if (
    documentEncryptionSessions.isEncryptedPath(realTarget) ||
    documentEncryptionSessions.isEncryptedPath(lexicalTarget)
  ) {
    return {
      ok: false,
      code: 'ENCRYPTED_BLOCKED',
      error: 'Reading encrypted BL-075 documents via live links is blocked.'
    }
  }

  try {
    const buffer = await fs.readFile(realTarget)
    if (buffer.byteLength > maxBytes) {
      return {
        ok: false,
        code: 'FILE_TOO_LARGE',
        error: `Live link target exceeds maximum limit of ${maxBytes} bytes.`
      }
    }
    const content = buffer.toString('utf8')
    if (isEncryptedDocumentContent(content) || isEncryptedDocumentPrefix(content)) {
      return {
        ok: false,
        code: 'ENCRYPTED_BLOCKED',
        error: 'Reading encrypted BL-075 envelope files via live links is blocked.'
      }
    }
    return {
      ok: true,
      realPath: realTarget,
      content,
      byteLength: buffer.byteLength
    }
  } catch (error) {
    return {
      ok: false,
      code: 'READ_ERROR',
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
