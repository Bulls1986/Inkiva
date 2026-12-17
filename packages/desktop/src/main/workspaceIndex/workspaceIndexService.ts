import type { Dirent } from 'node:fs'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  WorkspaceFrontmatterUpdateRequest,
  WorkspaceFrontmatterUpdateResult,
  WorkspaceIndexEntry,
  WorkspaceIndexScanRequest,
  WorkspaceIndexSnapshot
} from '@shared/types/workspaceIndex'
import { addFrontmatterHeader, updateFrontmatterProperty } from '@shared/markdown/frontmatterProperties'
import { extractWorkspaceDocumentMetadata } from '@shared/workspaceIndex/documentParser'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

const DEFAULT_MAX_INDEX_FILES = 5000
const DEFAULT_BATCH_SIZE = 25
const MAX_INDEX_FILE_BYTES = 10 * 1024 * 1024
const IGNORED_DIRS = new Set(['.git', 'node_modules'])
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/

interface DiscoveredMarkdownFile {
  relativePath: string
  realPath: string
  sizeBytes: number
  mtimeMs: number
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

async function discoverWorkspaceMarkdownFiles(
  realRoot: string,
  maxFiles: number
): Promise<{ files: DiscoveredMarkdownFile[]; truncated: boolean }> {
  const files: DiscoveredMarkdownFile[] = []
  const visitedDirs = new Set<string>([realRoot])
  const queue: string[] = [realRoot]
  let truncated = false

  while (queue.length > 0) {
    const currentDir = queue.shift()
    if (!currentDir) break

    let dirents: Dirent<string>[]
    try {
      dirents = await fs.readdir(currentDir, { withFileTypes: true })
    } catch {
      continue
    }

    dirents.sort((a, b) => a.name.localeCompare(b.name))
    for (const dirent of dirents) {
      if (files.length >= maxFiles) {
        truncated = true
        break
      }
      if (IGNORED_DIRS.has(dirent.name) || dirent.name.startsWith('.')) {
        continue
      }

      const fullPath = path.join(currentDir, dirent.name)
      let realTarget: string
      let stat: Awaited<ReturnType<typeof fs.stat>>
      try {
        realTarget = await fs.realpath(fullPath)
        if (!isPathWithinRealRoot(realRoot, realTarget)) continue
        stat = await fs.stat(realTarget)
      } catch {
        continue
      }

      if (stat.isDirectory()) {
        if (!visitedDirs.has(realTarget)) {
          visitedDirs.add(realTarget)
          queue.push(realTarget)
        }
      } else if (stat.isFile()) {
        const ext = path.extname(dirent.name).toLowerCase()
        if (MARKDOWN_EXTENSIONS.has(ext) && stat.size <= MAX_INDEX_FILE_BYTES) {
          files.push({
            relativePath: path.relative(realRoot, fullPath).replace(/\\/g, '/'),
            realPath: realTarget,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs
          })
        }
      }
    }

    if (files.length >= maxFiles) {
      truncated = true
      break
    }
  }

  return { files, truncated }
}

export async function scanWorkspaceIndex(
  request: WorkspaceIndexScanRequest
): Promise<WorkspaceIndexSnapshot> {
  const scannedAt = Date.now()
  const rawRoot = request?.workspaceRoot
  if (!rawRoot || typeof rawRoot !== 'string' || rawRoot.includes('\0')) {
    return {
      workspaceRoot: null,
      scannedAt,
      totalFiles: 0,
      skippedEncryptedCount: 0,
      truncated: false,
      entries: []
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(rawRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return {
        workspaceRoot: null,
        scannedAt,
        totalFiles: 0,
        skippedEncryptedCount: 0,
        truncated: false,
        entries: []
      }
    }
  } catch {
    return {
      workspaceRoot: null,
      scannedAt,
      totalFiles: 0,
      skippedEncryptedCount: 0,
      truncated: false,
      entries: []
    }
  }

  const maxFiles = Math.max(1, Math.min(10_000, request.maxFiles ?? DEFAULT_MAX_INDEX_FILES))
  const batchSize = Math.max(1, Math.min(200, request.batchSize ?? DEFAULT_BATCH_SIZE))

  const { files, truncated } = await discoverWorkspaceMarkdownFiles(realRoot, maxFiles)
  const entries: WorkspaceIndexEntry[] = []
  let skippedEncryptedCount = 0

  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize)
    await Promise.all(
      batch.map(async(file) => {
        const rawJoinedPath = path.join(path.resolve(rawRoot), file.relativePath)
        if (
          documentEncryptionSessions.isEncryptedPath(file.realPath) ||
          documentEncryptionSessions.isEncryptedPath(rawJoinedPath)
        ) {
          skippedEncryptedCount += 1
          return
        }
        try {
          const content = await fs.readFile(file.realPath, 'utf8')
          if (isEncryptedDocumentContent(content)) {
            skippedEncryptedCount += 1
            return
          }
          entries.push(
            extractWorkspaceDocumentMetadata(file.relativePath, content, {
              sizeBytes: file.sizeBytes,
              mtimeMs: file.mtimeMs
            })
          )
        } catch {
          // Skip unreadable files without breaking index
        }
      })
    )
    if (i + batchSize < files.length) {
      await yieldEventLoop()
    }
  }

  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return {
    workspaceRoot: realRoot,
    scannedAt,
    totalFiles: files.length,
    skippedEncryptedCount,
    truncated,
    entries
  }
}

async function atomicOverwriteMarkdownFile(
  targetPath: string,
  nextContent: string,
  mode?: number
): Promise<void> {
  const dir = path.dirname(targetPath)
  const tmpPath = path.join(dir, `.inkiva-fm-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmpPath, nextContent, {
      encoding: 'utf8',
      ...(mode !== undefined ? { mode } : {})
    })
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

export async function updateWorkspaceFileFrontmatter(
  request: WorkspaceFrontmatterUpdateRequest
): Promise<WorkspaceFrontmatterUpdateResult> {
  const relativePath = String(request?.relativePath ?? '')
  if (request?.readOnly) {
    return { ok: false, reason: 'read-only', relativePath, changed: false }
  }

  const key = String(request?.key ?? '').trim()
  if (!key || !/^[A-Za-z0-9_.-]+$/.test(key)) {
    return { ok: false, reason: 'invalid-key', relativePath, changed: false }
  }

  const rawRoot = request?.workspaceRoot
  const normalizedRel = relativePath.replace(/\\/g, '/').trim()
  if (
    !rawRoot ||
    typeof rawRoot !== 'string' ||
    rawRoot.includes('\0') ||
    !normalizedRel ||
    normalizedRel.includes('\0') ||
    normalizedRel.startsWith('/') ||
    WINDOWS_DRIVE_RE.test(normalizedRel)
  ) {
    return { ok: false, reason: 'path-escape', relativePath, changed: false }
  }

  const segments = normalizedRel.split('/')
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '')) {
    return { ok: false, reason: 'path-escape', relativePath, changed: false }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(rawRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return { ok: false, reason: 'path-escape', relativePath, changed: false }
    }
  } catch {
    return { ok: false, reason: 'path-escape', relativePath, changed: false }
  }

  const candidatePath = path.resolve(realRoot, segments.join('/'))
  const rawCandidatePath = path.resolve(rawRoot, segments.join('/'))
  if (!isPathWithinRealRoot(realRoot, candidatePath)) {
    return { ok: false, reason: 'path-escape', relativePath, changed: false }
  }

  let realTarget: string
  let targetStat: Awaited<ReturnType<typeof fs.stat>>
  try {
    const linkStat = await fs.lstat(candidatePath)
    if (!linkStat.isFile()) {
      return { ok: false, reason: 'path-escape', relativePath, changed: false }
    }
    realTarget = await fs.realpath(candidatePath)
    if (!isPathWithinRealRoot(realRoot, realTarget)) {
      return { ok: false, reason: 'path-escape', relativePath, changed: false }
    }
    targetStat = await fs.stat(realTarget)
    if (!targetStat.isFile()) {
      return { ok: false, reason: 'file-not-found', relativePath, changed: false }
    }
  } catch (err: unknown) {
    const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : ''
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ok: false, reason: 'file-not-found', relativePath, changed: false }
    }
    return { ok: false, reason: 'path-escape', relativePath, changed: false }
  }

  const ext = path.extname(realTarget).toLowerCase()
  if (!MARKDOWN_EXTENSIONS.has(ext)) {
    return { ok: false, reason: 'path-escape', relativePath, changed: false }
  }

  if (
    documentEncryptionSessions.isEncryptedPath(rawCandidatePath) ||
    documentEncryptionSessions.isEncryptedPath(candidatePath) ||
    documentEncryptionSessions.isEncryptedPath(realTarget) ||
    (await isEncryptedFileOnDisk(realTarget))
  ) {
    return { ok: false, reason: 'encrypted-blocked', relativePath, changed: false }
  }

  try {
    await fs.access(realTarget, fs.constants.W_OK)
  } catch {
    return { ok: false, reason: 'read-only', relativePath, changed: false }
  }

  const currentText = await fs.readFile(realTarget, 'utf8')
  if (isEncryptedDocumentContent(currentText)) {
    return { ok: false, reason: 'encrypted-blocked', relativePath, changed: false }
  }

  // Isolate Frontmatter header slice so body bytes (even mixed EOL) remain 100% untouched.
  const fmBoundaryMatch = /^(\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$))/.exec(
    currentText
  )
  let nextText: string
  if (fmBoundaryMatch?.[1]) {
    const fmSlice = fmBoundaryMatch[1]
    const bodySlice = currentText.slice(fmSlice.length)
    const mutation = updateFrontmatterProperty(fmSlice, key, String(request.value ?? ''))
    if (!mutation.supported) {
      return { ok: false, reason: 'unsupported-frontmatter', relativePath, changed: false }
    }
    if (!mutation.changed) {
      return { ok: true, reason: 'no-changes', relativePath, changed: false }
    }
    nextText = `${mutation.markdown}${bodySlice}`
  } else {
    const check = updateFrontmatterProperty(currentText, key, String(request.value ?? ''))
    if (!check.supported) {
      return { ok: false, reason: 'unsupported-frontmatter', relativePath, changed: false }
    }
    if (!request.createIfMissing) {
      return { ok: true, reason: 'no-changes', relativePath, changed: false }
    }
    const added = addFrontmatterHeader(currentText, { [key]: String(request.value ?? '') })
    if (!added.changed) {
      return { ok: true, reason: 'no-changes', relativePath, changed: false }
    }
    nextText = added.markdown
  }

  await atomicOverwriteMarkdownFile(realTarget, nextText, targetStat.mode)
  return { ok: true, relativePath, changed: true }
}
