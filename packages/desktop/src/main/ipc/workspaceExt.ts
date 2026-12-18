import { randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { detectFrontmatterEnd } from '@inkiva/doc-core'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { updateFrontmatterProperty, addFrontmatterHeader } from '@shared/markdown/frontmatterProperties'
import type {
  BatchRefactorExecuteResult,
  BatchRefactorRequest,
  BatchRefactorRollbackRequest,
  BatchRefactorRollbackResult,
  CreateTodayNoteRequest,
  CreateTodayNoteResult,
  ExportMocPageRequest,
  ExportMocPageResult,
  ExportPortableBundleRequest,
  ExportPortableBundleResult,
  ReadCanvasFileRequest,
  ReadCanvasFileResult,
  WorkspaceBatchFrontmatterUpdateRequest,
  WorkspaceBatchFrontmatterUpdateResult,
  WorkspaceMemoryRecordRequest,
  WorkspaceSwitchRecordSummary,
  WriteCanvasFileRequest,
  WriteCanvasFileResult
} from '@shared/types/workspaceExt'
import { WORKSPACE_EXT_CHANNELS } from '@shared/types/workspaceExt'
import { parseJsonCanvas, serializeJsonCanvas } from '@shared/workspaceExt/jsonCanvasModel'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { getDocumentIntelligenceService } from './documentIntelligence'
import { executeBatchRefactor, rollbackBatchRefactor } from '../workspaceExt/batchRefactorService'
import { exportPortableProjectBundle } from '../workspaceExt/portableProjectBundleService'
import { getWorkspaceSwitchStore } from '../workspaceExt/workspaceSwitchStore'
import { updateWorkspaceFileFrontmatter } from '../workspaceIndex/workspaceIndexService'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'
import { resolveWindowWorkspaceRoot } from './workspaceRead'

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/
const IGNORED_DIRS = new Set(['.git', 'node_modules'])
const SAFE_TAG_RE = /^[A-Za-z0-9_.\-/\u4e00-\u9fff]+$/

function sanitizeRelativeWorkspacePath(rawRel: string): string | null {
  const normalized = String(rawRel ?? '').replace(/\\/g, '/').trim()
  if (!normalized || normalized.includes('\0') || normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    return null
  }
  const segments = normalized.split('/')
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '')) {
    return null
  }
  return segments.join('/')
}

async function resolveVerifiedWorkspaceRoot(rawRoot: string | null): Promise<string | null> {
  if (!rawRoot || typeof rawRoot !== 'string' || rawRoot.includes('\0')) return null
  try {
    const realRoot = await fs.realpath(rawRoot)
    const stat = await fs.stat(realRoot)
    return stat.isDirectory() ? realRoot : null
  } catch {
    return null
  }
}

type SafeWriteTargetResult =
  | { ok: true; safeTargetPath: string }
  | { ok: false; errorCode: 'PATH_ESCAPE' | 'READ_ONLY' | 'IO_ERROR'; message: string }

/**
 * Validates that a workspace write target (whether existing or not yet created)
 * cannot escape `realRoot` through an ancestor symlink before `mkdir` runs.
 */
async function resolveSafeWorkspaceWriteTarget(
  realRoot: string,
  candidateAbs: string,
  options: { checkExistingWritable?: boolean } = {}
): Promise<SafeWriteTargetResult> {
  if (!isPathWithinRealRoot(realRoot, candidateAbs)) {
    return { ok: false, errorCode: 'PATH_ESCAPE', message: 'Target path escapes workspace root' }
  }

  const parentDir = path.dirname(candidateAbs)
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
        return {
          ok: false,
          errorCode: 'IO_ERROR',
          message: 'Failed to inspect output ancestor directory'
        }
      }
      const nextParent = path.dirname(probeDir)
      if (nextParent === probeDir) break
      probeDir = nextParent
    }
  }

  if (!existingAncestor) {
    return {
      ok: false,
      errorCode: 'PATH_ESCAPE',
      message: 'Output parent ancestor does not exist'
    }
  }

  let realAncestor: string
  let ancestorStat: Awaited<ReturnType<typeof fs.stat>>
  try {
    realAncestor = await fs.realpath(existingAncestor)
    ancestorStat = await fs.stat(realAncestor)
  } catch {
    return {
      ok: false,
      errorCode: 'PATH_ESCAPE',
      message: 'Output ancestor symlink or path is invalid'
    }
  }

  if (!ancestorStat.isDirectory()) {
    return {
      ok: false,
      errorCode: 'IO_ERROR',
      message: 'Output ancestor is not a directory'
    }
  }

  if (realAncestor !== realRoot && !isPathWithinRealRoot(realRoot, realAncestor)) {
    return {
      ok: false,
      errorCode: 'PATH_ESCAPE',
      message: 'Output ancestor symlink escapes workspace root'
    }
  }

  try {
    const existingLstat = await fs.lstat(candidateAbs)
    if (existingLstat.isDirectory()) {
      return { ok: false, errorCode: 'IO_ERROR', message: 'Target path is a directory' }
    }
    let realExisting: string
    try {
      realExisting = await fs.realpath(candidateAbs)
    } catch {
      return { ok: false, errorCode: 'PATH_ESCAPE', message: 'Target is a dangling symlink' }
    }
    if (!isPathWithinRealRoot(realRoot, realExisting)) {
      return {
        ok: false,
        errorCode: 'PATH_ESCAPE',
        message: 'Target symlink escapes workspace root'
      }
    }
    if (options.checkExistingWritable) {
      try {
        await fs.access(realExisting, fs.constants.W_OK)
      } catch {
        return { ok: false, errorCode: 'READ_ONLY', message: 'Target file is read-only' }
      }
    }
    return { ok: true, safeTargetPath: realExisting }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT') {
      return { ok: false, errorCode: 'IO_ERROR', message: 'Failed to inspect target file' }
    }
  }

  const relFromAncestor = path.relative(existingAncestor, candidateAbs)
  const canonicalCandidate = path.resolve(realAncestor, relFromAncestor)
  if (!isPathWithinRealRoot(realRoot, canonicalCandidate)) {
    return { ok: false, errorCode: 'PATH_ESCAPE', message: 'Target path escapes workspace root' }
  }
  return { ok: true, safeTargetPath: canonicalCandidate }
}

export function sanitizePortableBundleBaseName(rawName?: string): string {
  const raw = typeof rawName === 'string' ? rawName : ''
  let cleaned = ''
  for (const ch of raw) {
    const code = ch.charCodeAt(0)
    if (code < 0x20 || '/\\<>:"|?*'.includes(ch)) continue
    cleaned += ch
  }
  cleaned = cleaned.trim()
  while (cleaned.includes('..')) {
    cleaned = cleaned.replace(/\.{2,}/g, '')
  }
  cleaned = cleaned.replace(/^\.+/, '').replace(/[. ]+$/, '').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'inkiva-project-bundle'
  }
  return cleaned
}

async function atomicWriteUtf8(targetPath: string, content: string, mode?: number): Promise<void> {
  const dir = path.dirname(targetPath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = path.join(dir, `.inkiva-ext-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmpPath, content, {
      encoding: 'utf8',
      ...(mode !== undefined ? { mode } : {})
    })
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

function mutateFrontmatterTagList(
  markdown: string,
  tag: string,
  op: 'add-tag' | 'remove-tag'
): { changed: boolean; nextText: string; supported: boolean } {
  const normalizedTag = tag.trim().replace(/^#+/, '')
  if (!normalizedTag || !SAFE_TAG_RE.test(normalizedTag)) {
    return { changed: false, nextText: markdown, supported: false }
  }
  const fmBoundaryMatch = /^(\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$))/.exec(
    markdown
  )

  if (!fmBoundaryMatch?.[1]) {
    if (op === 'remove-tag') {
      return { changed: false, nextText: markdown, supported: true }
    }
    const added = addFrontmatterHeader(markdown, { tags: `[${normalizedTag}]` })
    return { changed: added.changed, nextText: added.markdown, supported: true }
  }

  const fmSlice = fmBoundaryMatch[1]
  const bodySlice = markdown.slice(fmSlice.length)
  const fmLines = fmSlice.split(/\r\n|\n/)
  const fmEnd = detectFrontmatterEnd(fmLines)

  // Check for existing tags property in frontmatter
  let existingTags: string[] = []
  let foundTagsLine = false
  for (let i = 1; i < fmEnd; i += 1) {
    const line = fmLines[i]?.trim() ?? ''
    const inlineMatch = /^tags\s*:\s*\[([^\]]*)\]\s*$/i.exec(line)
    if (inlineMatch) {
      foundTagsLine = true
      existingTags = inlineMatch[1]
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, '').replace(/^#+/, ''))
        .filter(Boolean)
      break
    }
    const singleMatch = /^tags\s*:\s*(.+)$/i.exec(line)
    if (singleMatch && !/^tags\s*:\s*$/i.test(line)) {
      foundTagsLine = true
      existingTags = singleMatch[1]
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, '').replace(/^#+/, ''))
        .filter(Boolean)
      break
    }
  }

  if (!foundTagsLine && op === 'remove-tag') {
    return { changed: false, nextText: markdown, supported: true }
  }

  const hasTag = existingTags.some((t) => t.toLowerCase() === normalizedTag.toLowerCase())
  let nextTags = [...existingTags]
  if (op === 'add-tag') {
    if (hasTag) return { changed: false, nextText: markdown, supported: true }
    nextTags.push(normalizedTag)
  } else {
    if (!hasTag) return { changed: false, nextText: markdown, supported: true }
    nextTags = existingTags.filter((t) => t.toLowerCase() !== normalizedTag.toLowerCase())
  }

  const nextValue = `[${nextTags.join(', ')}]`
  const mutated = updateFrontmatterProperty(fmSlice, 'tags', nextValue)
  if (!mutated.supported) {
    return { changed: false, nextText: markdown, supported: false }
  }
  if (!mutated.changed) {
    return { changed: false, nextText: markdown, supported: true }
  }
  return {
    changed: true,
    nextText: `${mutated.markdown}${bodySlice}`,
    supported: true
  }
}

export async function runBatchUpdateFrontmatter(
  workspaceRoot: string | null,
  request: WorkspaceBatchFrontmatterUpdateRequest
): Promise<WorkspaceBatchFrontmatterUpdateResult> {
  if (request?.readOnly) {
    return {
      ok: false,
      modifiedFiles: [],
      skippedEncryption: [],
      skippedReadOnly: request.relativePaths ?? [],
      failedFiles: [],
      message: 'Read-only mode blocks batch frontmatter updates'
    }
  }

  const realRoot = await resolveVerifiedWorkspaceRoot(workspaceRoot)
  if (!realRoot) {
    return {
      ok: false,
      modifiedFiles: [],
      skippedEncryption: [],
      skippedReadOnly: [],
      failedFiles: [],
      message: 'Workspace root is required'
    }
  }

  const modifiedFiles: string[] = []
  const skippedEncryption: string[] = []
  const skippedReadOnly: string[] = []
  const failedFiles: Array<{ relativePath: string; reason: string }> = []

  const uniquePaths = Array.from(new Set(Array.isArray(request.relativePaths) ? request.relativePaths : []))
  for (const rawRel of uniquePaths) {
    const cleanRel = sanitizeRelativeWorkspacePath(rawRel)
    if (!cleanRel) {
      failedFiles.push({ relativePath: String(rawRel), reason: 'path-escape' })
      continue
    }

    const candidateAbs = path.resolve(realRoot, ...cleanRel.split('/'))
    if (!isPathWithinRealRoot(realRoot, candidateAbs)) {
      failedFiles.push({ relativePath: cleanRel, reason: 'path-escape' })
      continue
    }

    let realTarget: string
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      realTarget = await fs.realpath(candidateAbs)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        failedFiles.push({ relativePath: cleanRel, reason: 'path-escape' })
        continue
      }
      stat = await fs.stat(realTarget)
      if (!stat.isFile()) {
        failedFiles.push({ relativePath: cleanRel, reason: 'file-not-found' })
        continue
      }
    } catch {
      failedFiles.push({ relativePath: cleanRel, reason: 'file-not-found' })
      continue
    }

    if (
      documentEncryptionSessions.isEncryptedPath(candidateAbs) ||
      documentEncryptionSessions.isEncryptedPath(realTarget) ||
      (await isEncryptedFileOnDisk(realTarget))
    ) {
      skippedEncryption.push(cleanRel)
      continue
    }

    try {
      await fs.access(realTarget, fs.constants.W_OK)
    } catch {
      skippedReadOnly.push(cleanRel)
      continue
    }

    let rawContent: string
    try {
      rawContent = await fs.readFile(realTarget, 'utf8')
    } catch {
      failedFiles.push({ relativePath: cleanRel, reason: 'read-failed' })
      continue
    }

    if (isEncryptedDocumentContent(rawContent)) {
      skippedEncryption.push(cleanRel)
      continue
    }

    // Create pre-write local history checkpoint when available
    try {
      await getDocumentIntelligenceService().createSnapshot({
        filePath: realTarget,
        content: rawContent,
        reason: 'manual',
        label: 'Batch Frontmatter Update'
      })
    } catch {
      // Non-Electron unit test environments may not have app.getPath('userData') initialized
    }

    if (request.mode === 'add-tag' || request.mode === 'remove-tag') {
      const tagRes = mutateFrontmatterTagList(rawContent, request.tag ?? '', request.mode)
      if (!tagRes.supported) {
        failedFiles.push({ relativePath: cleanRel, reason: 'unsupported-frontmatter' })
        continue
      }
      if (tagRes.changed) {
        await atomicWriteUtf8(realTarget, tagRes.nextText, stat.mode)
        modifiedFiles.push(cleanRel)
      }
      continue
    }

    const res = await updateWorkspaceFileFrontmatter({
      workspaceRoot: realRoot,
      relativePath: cleanRel,
      key: request.key ?? '',
      value: request.value ?? '',
      createIfMissing: true,
      readOnly: Boolean(request.readOnly)
    })

    if (res.ok && res.changed) {
      modifiedFiles.push(cleanRel)
    } else if (!res.ok) {
      if (res.reason === 'encrypted-blocked') skippedEncryption.push(cleanRel)
      else if (res.reason === 'read-only') skippedReadOnly.push(cleanRel)
      else failedFiles.push({ relativePath: cleanRel, reason: res.reason ?? 'error' })
    }
  }

  return {
    ok: failedFiles.length === 0,
    modifiedFiles,
    skippedEncryption,
    skippedReadOnly,
    failedFiles
  }
}

export async function runExportMocPage(
  workspaceRoot: string | null,
  request: ExportMocPageRequest
): Promise<ExportMocPageResult> {
  if (request?.readOnly) {
    return { ok: false, linkCount: 0, errorCode: 'READ_ONLY', message: 'Workspace is read-only' }
  }
  const realRoot = await resolveVerifiedWorkspaceRoot(workspaceRoot)
  if (!realRoot) {
    return { ok: false, linkCount: 0, errorCode: 'INVALID_WORKSPACE', message: 'Workspace root is required' }
  }

  const rawFileName = (request.fileName?.trim() || 'moc-index.md').replace(/\\/g, '/')
  const ensuredName = /\.(?:md|markdown)$/i.test(rawFileName) ? rawFileName : `${rawFileName}.md`
  const cleanRel = sanitizeRelativeWorkspacePath(ensuredName)
  if (!cleanRel) {
    return { ok: false, linkCount: 0, errorCode: 'PATH_ESCAPE', message: 'Invalid MOC file path' }
  }

  const destAbs = path.resolve(realRoot, ...cleanRel.split('/'))
  if (!isPathWithinRealRoot(realRoot, destAbs)) {
    return { ok: false, linkCount: 0, errorCode: 'PATH_ESCAPE', message: 'MOC file path escapes workspace' }
  }

  if (documentEncryptionSessions.isEncryptedPath(destAbs)) {
    return { ok: false, linkCount: 0, errorCode: 'ENCRYPTED_BLOCKED', message: 'Target is encrypted' }
  }

  const safeTarget = await resolveSafeWorkspaceWriteTarget(realRoot, destAbs, {
    checkExistingWritable: true
  })
  if (!safeTarget.ok) {
    return {
      ok: false,
      linkCount: 0,
      errorCode: safeTarget.errorCode,
      message: safeTarget.message
    }
  }

  if (documentEncryptionSessions.isEncryptedPath(safeTarget.safeTargetPath)) {
    return { ok: false, linkCount: 0, errorCode: 'ENCRYPTED_BLOCKED', message: 'Target is encrypted' }
  }

  const validRelPaths = Array.from(
    new Set(
      (request.relativePaths ?? [])
        .map((p) => sanitizeRelativeWorkspacePath(p))
        .filter((p): p is string => Boolean(p))
    )
  )

  const title = request.title?.trim() || 'Map of Content (MOC)'
  const lines: string[] = [
    '---',
    `title: ${JSON.stringify(title)}`,
    'type: moc',
    ...(request.filterQuery?.trim() ? [`query: ${JSON.stringify(request.filterQuery.trim())}`] : []),
    `generatedAt: ${new Date().toISOString()}`,
    '---',
    '',
    `# ${title}`,
    ''
  ]

  const fromDir = path.posix.dirname(cleanRel)
  for (const rel of validRelPaths) {
    const relLink = fromDir === '.' ? `./${rel}` : path.posix.relative(fromDir, rel)
    const normalizedLink = relLink.startsWith('.') ? relLink : `./${relLink}`
    const label = path.posix.basename(rel, path.posix.extname(rel))
    lines.push(`- [${label}](${normalizedLink})`)
  }
  lines.push('')

  try {
    await atomicWriteUtf8(safeTarget.safeTargetPath, lines.join('\n'))
    return {
      ok: true,
      relativePath: cleanRel,
      filePath: safeTarget.safeTargetPath,
      linkCount: validRelPaths.length
    }
  } catch (err) {
    return {
      ok: false,
      linkCount: 0,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed writing MOC page'
    }
  }
}

export async function runCreateTodayNote(
  workspaceRoot: string | null,
  request: CreateTodayNoteRequest = {}
): Promise<CreateTodayNoteResult> {
  if (request?.readOnly) {
    return { ok: false, created: false, errorCode: 'READ_ONLY', message: 'Workspace is read-only' }
  }
  const realRoot = await resolveVerifiedWorkspaceRoot(workspaceRoot)
  if (!realRoot) {
    return { ok: false, created: false, errorCode: 'INVALID_WORKSPACE', message: 'Workspace root is required' }
  }

  const todayIso =
    typeof request.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(request.dateIso.trim())
      ? request.dateIso.trim()
      : new Date().toISOString().slice(0, 10)
  const relPath = `${todayIso}.md`
  const absPath = path.resolve(realRoot, relPath)

  const safeTarget = await resolveSafeWorkspaceWriteTarget(realRoot, absPath)
  if (!safeTarget.ok) {
    return {
      ok: false,
      created: false,
      errorCode: safeTarget.errorCode === 'READ_ONLY' ? 'READ_ONLY' : 'IO_ERROR',
      message: safeTarget.message
    }
  }

  try {
    await fs.access(safeTarget.safeTargetPath)
    return {
      ok: true,
      relativePath: relPath,
      filePath: safeTarget.safeTargetPath,
      created: false
    }
  } catch {
    // File does not exist yet — create safely
  }

  const content = ['---', `title: ${todayIso}`, `date: ${todayIso}`, 'tags: [daily]', '---', '', `# ${todayIso}`, '', '- [ ] ', ''].join('\n')
  try {
    await atomicWriteUtf8(safeTarget.safeTargetPath, content)
    return {
      ok: true,
      relativePath: relPath,
      filePath: safeTarget.safeTargetPath,
      created: true
    }
  } catch (err) {
    return {
      ok: false,
      created: false,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed creating today note'
    }
  }
}

export async function runListCanvasFiles(workspaceRoot: string | null): Promise<string[]> {
  const realRoot = await resolveVerifiedWorkspaceRoot(workspaceRoot)
  if (!realRoot) return []

  const results: string[] = []
  const queue: string[] = [realRoot]
  const visited = new Set<string>([realRoot])

  while (queue.length > 0 && results.length < 500) {
    const dir = queue.shift()!
    let dirents: Dirent<string>[]
    try {
      dirents = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name))
    for (const dirent of dirents) {
      if (dirent.name.startsWith('.') || IGNORED_DIRS.has(dirent.name)) continue
      const full = path.join(dir, dirent.name)
      try {
        const real = await fs.realpath(full)
        if (!isPathWithinRealRoot(realRoot, real)) continue
        const st = await fs.stat(real)
        if (st.isDirectory()) {
          if (!visited.has(real)) {
            visited.add(real)
            queue.push(real)
          }
        } else if (st.isFile() && dirent.name.toLowerCase().endsWith('.canvas')) {
          results.push(path.relative(realRoot, real).replace(/\\/g, '/'))
        }
      } catch {
        continue
      }
    }
  }
  return results.sort((a, b) => a.localeCompare(b))
}

export async function runReadCanvasFile(
  workspaceRoot: string | null,
  request: ReadCanvasFileRequest
): Promise<ReadCanvasFileResult> {
  const cleanRel = sanitizeRelativeWorkspacePath(request?.relativePath ?? '')
  if (!cleanRel || !cleanRel.toLowerCase().endsWith('.canvas')) {
    return {
      ok: false,
      relativePath: String(request?.relativePath ?? ''),
      document: null,
      errorCode: 'PATH_ESCAPE',
      message: 'Valid workspace-relative .canvas path required'
    }
  }
  const realRoot = await resolveVerifiedWorkspaceRoot(workspaceRoot)
  if (!realRoot) {
    return {
      ok: false,
      relativePath: cleanRel,
      document: null,
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is required'
    }
  }
  const candidateAbs = path.resolve(realRoot, ...cleanRel.split('/'))
  if (!isPathWithinRealRoot(realRoot, candidateAbs)) {
    return { ok: false, relativePath: cleanRel, document: null, errorCode: 'PATH_ESCAPE' }
  }

  let realTarget: string
  try {
    realTarget = await fs.realpath(candidateAbs)
    if (!isPathWithinRealRoot(realRoot, realTarget)) {
      return { ok: false, relativePath: cleanRel, document: null, errorCode: 'PATH_ESCAPE' }
    }
  } catch {
    return { ok: false, relativePath: cleanRel, document: null, errorCode: 'FILE_NOT_FOUND' }
  }

  let readOnly = false
  try {
    await fs.access(realTarget, fs.constants.W_OK)
  } catch {
    readOnly = true
  }

  try {
    const raw = await fs.readFile(realTarget, 'utf8')
    const parsed = parseJsonCanvas(raw)
    if (!parsed.ok || !parsed.document) {
      return {
        ok: false,
        relativePath: cleanRel,
        document: null,
        readOnly,
        errorCode: 'PARSE_ERROR',
        message: parsed.message
      }
    }
    return { ok: true, relativePath: cleanRel, document: parsed.document, readOnly }
  } catch (err) {
    return {
      ok: false,
      relativePath: cleanRel,
      document: null,
      readOnly,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed reading .canvas file'
    }
  }
}

export async function runWriteCanvasFile(
  workspaceRoot: string | null,
  request: WriteCanvasFileRequest
): Promise<WriteCanvasFileResult> {
  if (request?.readOnly) {
    return {
      ok: false,
      relativePath: String(request?.relativePath ?? ''),
      errorCode: 'READ_ONLY',
      message: 'Read-only mode blocks .canvas writes'
    }
  }
  const cleanRel = sanitizeRelativeWorkspacePath(request?.relativePath ?? '')
  if (!cleanRel || !cleanRel.toLowerCase().endsWith('.canvas')) {
    return {
      ok: false,
      relativePath: String(request?.relativePath ?? ''),
      errorCode: 'PATH_ESCAPE',
      message: 'Valid workspace-relative .canvas path required'
    }
  }
  const realRoot = await resolveVerifiedWorkspaceRoot(workspaceRoot)
  if (!realRoot) {
    return { ok: false, relativePath: cleanRel, errorCode: 'INVALID_WORKSPACE' }
  }
  const candidateAbs = path.resolve(realRoot, ...cleanRel.split('/'))
  if (!isPathWithinRealRoot(realRoot, candidateAbs)) {
    return { ok: false, relativePath: cleanRel, errorCode: 'PATH_ESCAPE' }
  }

  const serialized = serializeJsonCanvas(request.document ?? { nodes: [], edges: [] })
  const validated = parseJsonCanvas(serialized)
  if (!validated.ok || !validated.document) {
    return {
      ok: false,
      relativePath: cleanRel,
      errorCode: 'INVALID_SCHEMA',
      message: validated.message
    }
  }

  try {
    const safeTarget = await resolveSafeWorkspaceWriteTarget(realRoot, candidateAbs, {
      checkExistingWritable: true
    })
    if (!safeTarget.ok) {
      return {
        ok: false,
        relativePath: cleanRel,
        errorCode: safeTarget.errorCode,
        message: safeTarget.message
      }
    }
    await atomicWriteUtf8(safeTarget.safeTargetPath, serialized)
    return { ok: true, relativePath: cleanRel }
  } catch (err) {
    return {
      ok: false,
      relativePath: cleanRel,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed writing .canvas file'
    }
  }
}

export interface ExportPortableBundleDialogDeps {
  showSaveDialog: (
    options: Electron.SaveDialogOptions
  ) => Promise<Electron.SaveDialogReturnValue>
  showOpenDialog: (
    options: Electron.OpenDialogOptions
  ) => Promise<Electron.OpenDialogReturnValue>
}

/**
 * Always resolves the destination path through the OS file dialog and sanitizes
 * `bundleName` as a single path segment; never trusts a renderer-supplied path.
 */
export async function runExportPortableBundleViaDialog(
  workspaceRoot: string | null,
  request: ExportPortableBundleRequest,
  dialogDeps: ExportPortableBundleDialogDeps
): Promise<ExportPortableBundleResult> {
  const format = request?.format === 'directory' ? 'directory' : 'zip'
  const safeBaseName = sanitizePortableBundleBaseName(request?.bundleName)
  let targetPath: string

  if (format === 'zip') {
    const defaultZipName = safeBaseName.toLowerCase().endsWith('.zip')
      ? safeBaseName
      : `${safeBaseName}.zip`
    const picked = await dialogDeps.showSaveDialog({
      defaultPath: defaultZipName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }]
    })
    if (picked.canceled || !picked.filePath) {
      return {
        ok: false,
        canceled: true,
        format,
        docCount: 0,
        assetCount: 0,
        skippedRemoteCount: 0,
        skippedEncryptedCount: 0,
        missingLinks: []
      }
    }
    targetPath = picked.filePath
  } else {
    const picked = await dialogDeps.showOpenDialog({
      properties: ['openDirectory', 'createDirectory']
    })
    if (picked.canceled || !picked.filePaths?.[0]) {
      return {
        ok: false,
        canceled: true,
        format,
        docCount: 0,
        assetCount: 0,
        skippedRemoteCount: 0,
        skippedEncryptedCount: 0,
        missingLinks: []
      }
    }
    const selectedRoot = path.resolve(picked.filePaths[0])
    const joinedTarget = path.join(selectedRoot, safeBaseName)
    if (!isPathWithinRealRoot(selectedRoot, joinedTarget)) {
      return {
        ok: false,
        format,
        docCount: 0,
        assetCount: 0,
        skippedRemoteCount: 0,
        skippedEncryptedCount: 0,
        missingLinks: [],
        errorCode: 'PATH_ESCAPE',
        message: 'Bundle name escapes selected directory'
      }
    }
    targetPath = joinedTarget
  }

  return exportPortableProjectBundle({
    workspaceRoot,
    relativePaths: Array.isArray(request?.relativePaths) ? request.relativePaths : [],
    format,
    targetPath
  })
}

export const registerWorkspaceExtHandlers = (): void => {
  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.batchUpdateFrontmatter,
    (event, request: WorkspaceBatchFrontmatterUpdateRequest): Promise<WorkspaceBatchFrontmatterUpdateResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return runBatchUpdateFrontmatter(trustedRoot, request)
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.exportMocPage,
    (event, request: ExportMocPageRequest): Promise<ExportMocPageResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return runExportMocPage(trustedRoot, request)
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.createTodayNote,
    (event, request: CreateTodayNoteRequest = {}): Promise<CreateTodayNoteResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return runCreateTodayNote(trustedRoot, request)
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.exportPortableBundle,
    async(event, request: ExportPortableBundleRequest): Promise<ExportPortableBundleResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      return runExportPortableBundleViaDialog(trustedRoot, request, {
        showSaveDialog: (options) =>
          win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options),
        showOpenDialog: (options) =>
          win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)
      })
    }
  )

  ipcMain.handle(WORKSPACE_EXT_CHANNELS.listCanvasFiles, (event): Promise<string[]> => {
    const trustedRoot = resolveWindowWorkspaceRoot(event)
    return runListCanvasFiles(trustedRoot)
  })

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.readCanvasFile,
    (event, request: ReadCanvasFileRequest): Promise<ReadCanvasFileResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return runReadCanvasFile(trustedRoot, request)
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.writeCanvasFile,
    (event, request: WriteCanvasFileRequest): Promise<WriteCanvasFileResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return runWriteCanvasFile(trustedRoot, request)
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.previewBatchRefactor,
    (event, request: BatchRefactorRequest): Promise<BatchRefactorExecuteResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return executeBatchRefactor({
        workspaceRoot: trustedRoot,
        rules: Array.isArray(request?.rules) ? request.rules : [],
        readOnlyPaths: Array.isArray(request?.readOnlyPaths) ? request.readOnlyPaths : undefined,
        dryRun: true
      })
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.executeBatchRefactor,
    (event, request: BatchRefactorRequest): Promise<BatchRefactorExecuteResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return executeBatchRefactor({
        workspaceRoot: trustedRoot,
        rules: Array.isArray(request?.rules) ? request.rules : [],
        readOnlyPaths: Array.isArray(request?.readOnlyPaths) ? request.readOnlyPaths : undefined,
        dryRun: false
      })
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.rollbackBatchRefactor,
    (event, request: BatchRefactorRollbackRequest): Promise<BatchRefactorRollbackResult> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event)
      return rollbackBatchRefactor({
        workspaceRoot: trustedRoot,
        snapshotId: String(request?.snapshotId ?? '')
      })
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.listRecentWorkspaces,
    (): Promise<WorkspaceSwitchRecordSummary[]> => {
      return getWorkspaceSwitchStore().listWorkspaces()
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.recordWorkspaceMemory,
    (event, request: WorkspaceMemoryRecordRequest): Promise<WorkspaceSwitchRecordSummary | null> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event) ?? request?.workspaceRoot ?? null
      return getWorkspaceSwitchStore().recordSnapshot(trustedRoot, request?.snapshot ?? {})
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.loadWorkspaceMemory,
    (event, workspaceRoot?: string | null): Promise<WorkspaceSwitchRecordSummary | null> => {
      const trustedRoot = resolveWindowWorkspaceRoot(event) ?? workspaceRoot ?? null
      return getWorkspaceSwitchStore().loadSnapshot(trustedRoot)
    }
  )

  ipcMain.handle(
    WORKSPACE_EXT_CHANNELS.removeWorkspaceMemory,
    (_event, workspaceRoot?: string | null): Promise<boolean> => {
      return getWorkspaceSwitchStore().removeWorkspace(workspaceRoot ?? null)
    }
  )
}
