import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import {
  stripAbsolutePathsFromMarkdown,
  stripImageMetadataBytes
} from '@shared/preflightExt/imageExifStripper'
import {
  convertIpynbJsonToMarkdown,
  DEFAULT_IPYNB_MAX_BYTES
} from '@shared/preflightExt/pasteAndImportConverter'
import type {
  CreateCleanCopyResponse,
  NotebookConvertResult,
  StripImageExifResponse
} from '@shared/types/preflightExt'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export interface WorkspaceStripImageExifOptions {
  workspaceRoot: string | null
  targetPath: string
  documentPath?: string | null
  readOnly?: boolean
}

export interface WorkspaceCleanCopyOptions {
  workspaceRoot: string | null
  markdown: string
  outputPath: string
  documentPath?: string | null
  readOnly?: boolean
}

export interface WorkspaceImportNotebookOptions {
  workspaceRoot: string | null
  targetPath: string
}

async function atomicWriteBytes(targetPath: string, bytes: Uint8Array, mode?: number): Promise<void> {
  const dir = path.dirname(targetPath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = path.join(dir, `.inkiva-preflight-ext-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmpPath, bytes, mode !== undefined ? { mode } : undefined)
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

async function resolveTargetInsideWorkspace(
  workspaceRoot: string | null,
  rawTargetPath: string,
  requireExistingFile: boolean
): Promise<{ ok: true; realRoot: string; realTarget: string } | { ok: false; error: string }> {
  if (!workspaceRoot || typeof workspaceRoot !== 'string' || workspaceRoot.includes('\0')) {
    return { ok: false, error: 'Missing or invalid workspace root' }
  }
  if (!rawTargetPath || typeof rawTargetPath !== 'string' || rawTargetPath.includes('\0')) {
    return { ok: false, error: 'Missing or invalid target path' }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(workspaceRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return { ok: false, error: 'Workspace root is not a directory' }
    }
  } catch {
    return { ok: false, error: 'Workspace root does not exist' }
  }

  const candidate = path.isAbsolute(rawTargetPath)
    ? path.resolve(rawTargetPath)
    : path.resolve(realRoot, rawTargetPath)

  // Lexical boundary check against resolved workspaceRoot first
  const lexicalCandidate = path.resolve(workspaceRoot, rawTargetPath)
  if (
    !isPathWithinRealRoot(workspaceRoot, candidate) &&
    !isPathWithinRealRoot(realRoot, candidate) &&
    !isPathWithinRealRoot(workspaceRoot, lexicalCandidate)
  ) {
    return { ok: false, error: 'Target path is lexically outside workspace root' }
  }

  if (requireExistingFile) {
    try {
      const lstat = await fs.lstat(candidate)
      if (!lstat.isFile() && !lstat.isSymbolicLink()) {
        return { ok: false, error: 'Target is not a file' }
      }
      const realTarget = await fs.realpath(candidate)
      const stat = await fs.stat(realTarget)
      if (!stat.isFile()) {
        return { ok: false, error: 'Resolved target is not a regular file' }
      }
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        return { ok: false, error: 'Resolved target escapes workspace root' }
      }
      return { ok: true, realRoot, realTarget }
    } catch {
      return { ok: false, error: 'Target file is inaccessible' }
    }
  }

  // Output path may not exist yet: validate nearest existing ancestor BEFORE creating any directory
  const parentDir = path.dirname(candidate)
  try {
    let probeDir = parentDir
    let existingAncestor: string | null = null
    while (probeDir) {
      try {
        await fs.lstat(probeDir)
        existingAncestor = probeDir
        break
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code !== 'ENOENT') {
          return { ok: false, error: 'Failed to inspect output ancestor directory' }
        }
        const nextParent = path.dirname(probeDir)
        if (nextParent === probeDir) break
        probeDir = nextParent
      }
    }
    if (!existingAncestor) {
      return { ok: false, error: 'Output parent ancestor does not exist' }
    }

    const realAncestor = await fs.realpath(existingAncestor)
    const ancestorStat = await fs.stat(realAncestor)
    if (!ancestorStat.isDirectory()) {
      return { ok: false, error: 'Output ancestor is not a directory' }
    }
    if (realAncestor !== realRoot && !isPathWithinRealRoot(realRoot, realAncestor)) {
      return { ok: false, error: 'Output ancestor symlink or path escapes workspace root' }
    }

    await fs.mkdir(parentDir, { recursive: true })
    const realParent = await fs.realpath(parentDir)
    const parentStat = await fs.stat(realParent)
    if (!parentStat.isDirectory()) {
      return { ok: false, error: 'Output parent is not a directory' }
    }
    const normalizedTarget = path.join(realParent, path.basename(candidate))
    if (!isPathWithinRealRoot(realRoot, normalizedTarget)) {
      return { ok: false, error: 'Output path escapes workspace root' }
    }
    try {
      const existingLstat = await fs.lstat(normalizedTarget)
      if (existingLstat.isSymbolicLink()) {
        const realExisting = await fs.realpath(normalizedTarget)
        if (!isPathWithinRealRoot(realRoot, realExisting)) {
          return { ok: false, error: 'Output symlink target escapes workspace root' }
        }
      }
    } catch {
      // Destination file does not exist yet — expected for clean copies
    }
    return { ok: true, realRoot, realTarget: normalizedTarget }
  } catch {
    return { ok: false, error: 'Failed to resolve output parent directory' }
  }
}

async function isEncryptedContext(
  documentPath?: string | null,
  markdown?: string
): Promise<boolean> {
  if (typeof markdown === 'string' && isEncryptedDocumentContent(markdown)) {
    return true
  }
  if (!documentPath) return false
  if (documentEncryptionSessions.isEncryptedPath(documentPath)) {
    return true
  }
  try {
    const realDoc = await fs.realpath(documentPath)
    if (documentEncryptionSessions.isEncryptedPath(realDoc)) {
      return true
    }
    return await isEncryptedFileOnDisk(realDoc)
  } catch {
    return false
  }
}

export async function stripImageExifInWorkspace(
  options: WorkspaceStripImageExifOptions
): Promise<StripImageExifResponse> {
  if (options.readOnly) {
    return {
      ok: false,
      skipped: false,
      removedCount: 0,
      originalBytes: 0,
      strippedBytes: 0,
      errorCode: 'READ_ONLY_BLOCKED',
      message: 'Blocked EXIF strip on read-only document'
    }
  }

  if (await isEncryptedContext(options.documentPath)) {
    return {
      ok: false,
      skipped: false,
      removedCount: 0,
      originalBytes: 0,
      strippedBytes: 0,
      errorCode: 'ENCRYPTION_BLOCKED',
      message: 'Blocked EXIF strip under encrypted BL-075 document'
    }
  }

  const resolved = await resolveTargetInsideWorkspace(options.workspaceRoot, options.targetPath, true)
  if (!resolved.ok) {
    return {
      ok: false,
      skipped: false,
      removedCount: 0,
      originalBytes: 0,
      strippedBytes: 0,
      errorCode: 'OUTSIDE_WORKSPACE',
      message: resolved.error
    }
  }

  try {
    const stat = await fs.stat(resolved.realTarget)
    const raw = await fs.readFile(resolved.realTarget)
    const stripped = stripImageMetadataBytes(new Uint8Array(raw), resolved.realTarget)
    if (!stripped.ok) {
      return {
        ok: false,
        skipped: stripped.skipped,
        skipReason: stripped.skipReason,
        removedCount: 0,
        originalBytes: stripped.originalBytes,
        strippedBytes: stripped.strippedBytes,
        errorCode: 'IO_ERROR',
        message: stripped.message
      }
    }
    if (!stripped.skipped && stripped.removedCount > 0) {
      await atomicWriteBytes(resolved.realTarget, stripped.bytes, stat.mode & 0o777)
    }
    return {
      ok: true,
      skipped: stripped.skipped,
      skipReason: stripped.skipReason,
      removedCount: stripped.removedCount,
      originalBytes: stripped.originalBytes,
      strippedBytes: stripped.strippedBytes
    }
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      removedCount: 0,
      originalBytes: 0,
      strippedBytes: 0,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed to strip image EXIF'
    }
  }
}

export async function createSanitizedCleanCopy(
  options: WorkspaceCleanCopyOptions
): Promise<CreateCleanCopyResponse> {
  if (options.readOnly) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      errorCode: 'READ_ONLY_BLOCKED',
      message: 'Blocked clean copy export on read-only document'
    }
  }

  if (await isEncryptedContext(options.documentPath, options.markdown)) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      errorCode: 'ENCRYPTION_BLOCKED',
      message: 'Blocked clean copy export for encrypted BL-075 document'
    }
  }

  const resolved = await resolveTargetInsideWorkspace(options.workspaceRoot, options.outputPath, false)
  if (!resolved.ok) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      errorCode: 'OUTSIDE_WORKSPACE',
      message: resolved.error
    }
  }

  try {
    const sanitized = stripAbsolutePathsFromMarkdown(options.markdown, resolved.realRoot)
    await atomicWriteBytes(resolved.realTarget, Buffer.from(sanitized.markdown, 'utf8'))
    return {
      ok: true,
      outputPath: resolved.realTarget,
      redactedCount: sanitized.redactedCount
    }
  } catch (err) {
    return {
      ok: false,
      outputPath: null,
      redactedCount: 0,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed to write clean sanitized copy'
    }
  }
}

export async function importNotebookFromWorkspace(
  options: WorkspaceImportNotebookOptions
): Promise<NotebookConvertResult> {
  const resolved = await resolveTargetInsideWorkspace(options.workspaceRoot, options.targetPath, true)
  if (!resolved.ok) {
    return {
      ok: false,
      markdown: '',
      language: 'python',
      cellCount: 0,
      truncatedOutputs: 0,
      errorCode: 'outside-workspace',
      message: resolved.error
    }
  }

  try {
    const stat = await fs.stat(resolved.realTarget)
    if (stat.size > DEFAULT_IPYNB_MAX_BYTES) {
      return {
        ok: false,
        markdown: '',
        language: 'python',
        cellCount: 0,
        truncatedOutputs: 0,
        errorCode: 'size-limit',
        message: `Notebook file exceeds limit (${DEFAULT_IPYNB_MAX_BYTES} bytes)`
      }
    }
    const raw = await fs.readFile(resolved.realTarget, 'utf8')
    return convertIpynbJsonToMarkdown(raw)
  } catch (err) {
    return {
      ok: false,
      markdown: '',
      language: 'python',
      cellCount: 0,
      truncatedOutputs: 0,
      errorCode: 'read-error',
      message: err instanceof Error ? err.message : 'Failed to read notebook file'
    }
  }
}
