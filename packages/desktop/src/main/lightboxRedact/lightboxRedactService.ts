import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  isAnimatedOrVectorImagePath,
  resolveBitmapFormatFromPath
} from '@shared/lightboxRedact'
import type {
  LightboxRedactOverwriteRequest,
  LightboxRedactOverwriteResult,
  LightboxRedactRevertRequest,
  LightboxRedactRevertResult,
  SupportedBitmapMimeType
} from '@shared/types/lightboxRedact'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import { toNodeBuffer } from '../ipc/imageFileOperations'

const MAX_REDACT_PAYLOAD_BYTES = 50 * 1024 * 1024

interface RedactBackupRecord {
  token: string
  tabId: string
  windowId: number
  targetPath: string
  documentPath: string | null
  allowedRealRoots: string[]
  backupFilePath: string
  mimeType: SupportedBitmapMimeType
  fileMode: number
  createdAt: number
}

export interface LightboxRedactServiceOptions {
  backupRootDir?: string
}

function getErrnoCode(err: unknown): string {
  if (!err || typeof err !== 'object') return ''
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

function isLexicallyWithinDir(baseDir: string, targetPath: string): boolean {
  const normalizedBase = path.resolve(baseDir)
  const normalizedTarget = path.resolve(targetPath)
  if (normalizedBase === normalizedTarget) return false
  const rel = path.relative(normalizedBase, normalizedTarget)
  return rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
}

async function resolveRealExistingDirs(candidates: readonly string[]): Promise<string[]> {
  const seen = new Set<string>()
  const out: string[] = []
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const real = await fs.realpath(candidate)
      const stat = await fs.stat(real)
      if (!stat.isDirectory()) continue
      if (!seen.has(real)) {
        seen.add(real)
        out.push(real)
      }
    } catch {
      // Directory does not exist yet or is inaccessible; skip.
    }
  }
  return out
}

async function atomicWriteFile(
  targetPath: string,
  bytes: Buffer,
  mode?: number
): Promise<void> {
  const dir = path.dirname(targetPath)
  const tmpPath = path.join(dir, `.inkiva-redact-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmpPath, bytes, mode !== undefined ? { mode } : undefined)
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

export class LightboxRedactService {
  private readonly backupRootDir: string
  private readonly backups = new Map<string, RedactBackupRecord>()

  constructor(options: LightboxRedactServiceOptions = {}) {
    this.backupRootDir =
      options.backupRootDir ??
      path.join(os.tmpdir(), `inkiva-lightbox-redact-${process.pid}`)
  }

  private collectCandidateRoots(request: {
    workspaceRoot?: string | null
    documentPath?: string | null
  }): string[] {
    const roots: string[] = []
    if (typeof request.workspaceRoot === 'string' && request.workspaceRoot.trim()) {
      roots.push(path.resolve(request.workspaceRoot))
    }
    if (typeof request.documentPath === 'string' && request.documentPath.trim()) {
      const resolvedDoc = path.resolve(request.documentPath)
      const docDir = path.dirname(resolvedDoc)
      const ext = path.extname(resolvedDoc)
      const docStem = path.basename(resolvedDoc, ext)
      // In single-file mode (without an open workspaceRoot), constrain local image writes to assets folders.
      if (roots.length === 0) {
        if (docStem) {
          roots.push(path.join(docDir, `${docStem}.assets`))
        }
        roots.push(path.join(docDir, '.assets'))
        roots.push(path.join(docDir, 'assets'))
      }
    }
    return roots
  }

  private resolveCandidateImagePath(request: {
    imagePath: string
    workspaceRoot?: string | null
    documentPath?: string | null
  }): string {
    const raw = request.imagePath.trim()
    if (path.isAbsolute(raw)) {
      return path.resolve(raw)
    }
    if (typeof request.documentPath === 'string' && request.documentPath.trim()) {
      return path.resolve(path.dirname(path.resolve(request.documentPath)), raw)
    }
    if (typeof request.workspaceRoot === 'string' && request.workspaceRoot.trim()) {
      return path.resolve(request.workspaceRoot, raw)
    }
    return path.resolve(raw)
  }

  private isEncryptedContext(
    tabId: string,
    documentPath: string | null | undefined,
    explicitFlag?: boolean
  ): boolean {
    if (explicitFlag === true) return true
    if (tabId && documentEncryptionSessions.hasActiveSession(tabId)) return true
    if (documentPath && documentEncryptionSessions.isEncryptedPath(documentPath)) return true
    return false
  }

  async overwriteBitmap(
    request: LightboxRedactOverwriteRequest
  ): Promise<LightboxRedactOverwriteResult> {
    const fail = (
      errorCode: NonNullable<LightboxRedactOverwriteResult['errorCode']>,
      message: string
    ): LightboxRedactOverwriteResult => ({
      ok: false,
      targetPath: null,
      mimeType: null,
      backupToken: null,
      canRevert: false,
      errorCode,
      message
    })

    const tabId = String(request.tabId ?? '').trim()
    const rawImagePath = String(request.imagePath ?? '').trim()
    if (!tabId || !rawImagePath || rawImagePath.includes('\0')) {
      return fail('invalid-payload', 'Missing tabId or invalid image path')
    }

    if (
      isAnimatedOrVectorImagePath(rawImagePath) ||
      resolveBitmapFormatFromPath(rawImagePath) === null
    ) {
      return fail(
        'unsupported-format',
        'Only PNG, JPEG, and WebP bitmaps can be modified in place (GIF/SVG are skipped)'
      )
    }

    if (this.isEncryptedContext(tabId, request.documentPath, request.isEncryptedDocument)) {
      return fail(
        'encrypted-blocked',
        'Image redaction writeback is disabled for BL-075 encrypted documents'
      )
    }

    let payloadBytes: Buffer
    try {
      payloadBytes = toNodeBuffer(request.data)
    } catch {
      return fail('invalid-payload', 'Invalid binary image buffer')
    }
    if (payloadBytes.length === 0 || payloadBytes.length > MAX_REDACT_PAYLOAD_BYTES) {
      return fail('invalid-payload', 'Image payload is empty or exceeds size limit')
    }

    const rawRoots = this.collectCandidateRoots(request)
    if (rawRoots.length === 0) {
      return fail('path-escape', 'No authorized workspace or .assets root available')
    }

    const candidatePath = this.resolveCandidateImagePath({
      imagePath: rawImagePath,
      workspaceRoot: request.workspaceRoot,
      documentPath: request.documentPath
    })

    const lexicallyAllowed = rawRoots.some((root) => isLexicallyWithinDir(root, candidatePath))
    if (!lexicallyAllowed) {
      return fail('path-escape', 'Target image escapes authorized workspace or .assets root')
    }

    const realRoots = await resolveRealExistingDirs(rawRoots)
    if (realRoots.length === 0) {
      return fail('path-escape', 'Authorized workspace or .assets root does not exist')
    }

    let lstatEntry: Awaited<ReturnType<typeof fs.lstat>>
    let realTarget: string
    try {
      lstatEntry = await fs.lstat(candidatePath)
      realTarget = await fs.realpath(candidatePath)
    } catch (err) {
      const code = getErrnoCode(err)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return fail('not-found', 'Target image file does not exist')
      }
      return fail('io-error', err instanceof Error ? err.message : 'Unable to inspect image path')
    }

    if (!isAnimatedOrVectorImagePath(realTarget)) {
      // Also re-check resolved extension in case a symlink renamed .svg/.gif to .png
      if (resolveBitmapFormatFromPath(realTarget) === null) {
        return fail('unsupported-format', 'Resolved image format is not an editable bitmap')
      }
    } else {
      return fail('unsupported-format', 'Resolved image is animated/vector and cannot be edited')
    }

    const containedInRealRoot = realRoots.some((realRoot) =>
      isPathWithinRealRoot(realRoot, realTarget)
    )
    if (!containedInRealRoot) {
      return fail(
        lstatEntry.isSymbolicLink() ? 'symlink-escape' : 'symlink-escape',
        'Resolved target escapes authorized root via symlink'
      )
    }

    let targetStat: Awaited<ReturnType<typeof fs.stat>>
    try {
      targetStat = await fs.stat(realTarget)
      if (!targetStat.isFile()) {
        return fail('not-found', 'Target image path is not a regular file')
      }
      await fs.access(realTarget, fsConstants.W_OK)
    } catch (err) {
      const code = getErrnoCode(err)
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        return fail('read-only', 'Target image file is read-only')
      }
      return fail('io-error', err instanceof Error ? err.message : 'Target image is not writable')
    }

    const mimeType = resolveBitmapFormatFromPath(realTarget)
    if (!mimeType) {
      return fail('unsupported-format', 'Unsupported bitmap format')
    }

    const backupToken = randomUUID()
    const backupFilePath = path.join(this.backupRootDir, `${backupToken}.bak`)

    try {
      const originalBytes = await fs.readFile(realTarget)
      await fs.mkdir(this.backupRootDir, { recursive: true, mode: 0o700 })
      await atomicWriteFile(backupFilePath, originalBytes, 0o600)

      const fileMode = targetStat.mode & 0o777
      await atomicWriteFile(realTarget, payloadBytes, fileMode || undefined)

      this.backups.set(backupToken, {
        token: backupToken,
        tabId,
        windowId: typeof request.windowId === 'number' ? request.windowId : -1,
        targetPath: realTarget,
        documentPath: request.documentPath ? path.resolve(request.documentPath) : null,
        allowedRealRoots: realRoots,
        backupFilePath,
        mimeType,
        fileMode,
        createdAt: Date.now()
      })

      return {
        ok: true,
        targetPath: realTarget,
        mimeType,
        backupToken,
        canRevert: true
      }
    } catch (err) {
      await fs.unlink(backupFilePath).catch(() => undefined)
      const code = getErrnoCode(err)
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        return fail('read-only', 'Failed to overwrite read-only image file')
      }
      return fail('io-error', err instanceof Error ? err.message : 'Atomic image overwrite failed')
    }
  }

  async revertBitmap(request: LightboxRedactRevertRequest): Promise<LightboxRedactRevertResult> {
    const tabId = String(request.tabId ?? '').trim()
    const token = String(request.backupToken ?? '').trim()
    const record = this.backups.get(token)
    if (!record || record.tabId !== tabId) {
      return {
        ok: false,
        targetPath: null,
        errorCode: 'backup-missing',
        message: 'No active session backup found for this image edit'
      }
    }

    if (this.isEncryptedContext(record.tabId, record.documentPath)) {
      return {
        ok: false,
        targetPath: record.targetPath,
        errorCode: 'encrypted-blocked',
        message: 'Cannot restore backup in encrypted document context'
      }
    }

    try {
      const currentReal = await fs.realpath(record.targetPath)
      const stillWithinRoot = record.allowedRealRoots.some((root) =>
        isPathWithinRealRoot(root, currentReal)
      )
      if (!stillWithinRoot || currentReal !== record.targetPath) {
        return {
          ok: false,
          targetPath: record.targetPath,
          errorCode: 'symlink-escape',
          message: 'Target image path changed unexpectedly before revert'
        }
      }

      const originalBytes = await fs.readFile(record.backupFilePath)
      await atomicWriteFile(
        record.targetPath,
        originalBytes,
        record.fileMode || undefined
      )
      this.backups.delete(token)
      await fs.unlink(record.backupFilePath).catch(() => undefined)

      return {
        ok: true,
        targetPath: record.targetPath,
        restoredBytes: originalBytes.length
      }
    } catch (err) {
      const code = getErrnoCode(err)
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        return {
          ok: false,
          targetPath: record.targetPath,
          errorCode: 'read-only',
          message: 'Target image file is read-only'
        }
      }
      return {
        ok: false,
        targetPath: record.targetPath,
        errorCode: 'io-error',
        message: err instanceof Error ? err.message : 'Failed to restore original image'
      }
    }
  }

  getBackupCountForTab(tabId: string): number {
    let count = 0
    for (const record of this.backups.values()) {
      if (record.tabId === tabId) count += 1
    }
    return count
  }

  async clearTabBackups(tabId: string): Promise<number> {
    const key = String(tabId ?? '').trim()
    if (!key) return 0
    let removed = 0
    for (const [token, record] of this.backups.entries()) {
      if (record.tabId !== key) continue
      this.backups.delete(token)
      await fs.unlink(record.backupFilePath).catch(() => undefined)
      removed += 1
    }
    return removed
  }

  async clearWindowBackups(windowId: number): Promise<number> {
    if (!Number.isFinite(windowId) || windowId < 0) return 0
    let removed = 0
    for (const [token, record] of this.backups.entries()) {
      if (record.windowId !== windowId) continue
      this.backups.delete(token)
      await fs.unlink(record.backupFilePath).catch(() => undefined)
      removed += 1
    }
    return removed
  }

  async clearAllBackups(): Promise<number> {
    let removed = 0
    for (const [token, record] of this.backups.entries()) {
      this.backups.delete(token)
      await fs.unlink(record.backupFilePath).catch(() => undefined)
      removed += 1
    }
    return removed
  }
}

export const sharedLightboxRedactService = new LightboxRedactService()
