import { randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { detectFrontmatterEnd, isFenceClose, matchFenceOpen } from '@inkiva/doc-core'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type {
  BatchRefactorExecuteResult,
  BatchRefactorPreviewEntry,
  BatchRefactorRollbackResult,
  BatchRefactorRule,
  BatchRefactorSnapshotManifest
} from '@shared/types/workspaceExt'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const BATCH_REFACTOR_MAX_FILES = 2000
const IGNORED_DIRS = new Set(['.git', 'node_modules'])
const MARKDOWN_EXTS = new Set(['.md', '.markdown'])
const SAFE_SNAPSHOT_ID_RE = /^[A-Za-z0-9_-]{4,80}$/

export interface BatchRefactorExecuteOptions {
  workspaceRoot: string | null
  rules: readonly BatchRefactorRule[]
  snapshotBaseDir?: string
  readOnlyPaths?: readonly string[]
  dryRun?: boolean
  createSnapshotHook?: (manifest: BatchRefactorSnapshotManifest) => Promise<void>
}

export interface BatchRefactorRollbackOptions {
  workspaceRoot: string | null
  snapshotId: string
  snapshotBaseDir?: string
}

async function atomicWriteFile(targetPath: string, data: string | Buffer, mode?: number): Promise<void> {
  const dir = path.dirname(targetPath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = path.join(dir, `.inkiva-refactor-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmpPath, data, mode !== undefined ? { mode } : undefined)
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined)
    throw err
  }
}

function getDefaultSnapshotBaseDir(): string {
  // Lazy require keeps unit tests isolated from Electron startup
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as { app: { getPath: (name: string) => string } }
  return path.join(electron.app.getPath('userData'), 'sidecar', 'batch-refactor-snapshots')
}

function applyRulesToMarkdown(
  originalText: string,
  rules: readonly BatchRefactorRule[]
): { nextText: string; changeCount: number } {
  const eol = originalText.includes('\r\n') ? '\r\n' : '\n'
  const lines = originalText.split(/\r\n|\n/)
  const fmEnd = detectFrontmatterEnd(lines)
  let changeCount = 0

  // 1. Line-level frontmatter key renames preserving body byte-for-byte
  const fmRenameRules = rules.filter(
    (r): r is Extract<BatchRefactorRule, { kind: 'frontmatter-rename-key' }> =>
      r.kind === 'frontmatter-rename-key' && Boolean(r.fromKey.trim()) && Boolean(r.toKey.trim())
  )
  if (fmEnd > 0 && fmRenameRules.length > 0) {
    for (let i = 1; i < fmEnd; i += 1) {
      let line = lines[i] ?? ''
      for (const rule of fmRenameRules) {
        const escaped = rule.fromKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const keyRe = new RegExp(`^(\\s*)${escaped}(\\s*:)`)
        if (keyRe.test(line)) {
          line = line.replace(keyRe, (_m, lead: string, sep: string) => `${lead}${rule.toKey}${sep}`)
          changeCount += 1
        }
      }
      lines[i] = line
    }
  }

  // 2. Body rules outside YAML frontmatter & fenced code blocks
  const hasWikiRule = rules.some((r) => r.kind === 'wikilink-to-markdown')
  const prefixRules = rules.filter(
    (r): r is Extract<BatchRefactorRule, { kind: 'replace-link-prefix' }> =>
      r.kind === 'replace-link-prefix' && Boolean(r.fromPrefix)
  )

  if (hasWikiRule || prefixRules.length > 0) {
    let fence: { char: string; len: number } | null = null
    const bodyStart = fmEnd >= 0 ? fmEnd + 1 : 0
    for (let i = bodyStart; i < lines.length; i += 1) {
      let line = lines[i] ?? ''
      if (fence) {
        if (isFenceClose(line, fence.char, fence.len)) {
          fence = null
        }
        continue
      }
      const opened = matchFenceOpen(line)
      if (opened) {
        fence = opened
        continue
      }

      if (hasWikiRule) {
        line = line.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, rawTarget, rawAlias) => {
          const target = String(rawTarget).trim().replace(/^\/+/, '')
          const alias = String(rawAlias ?? path.posix.basename(target)).trim()
          const relTarget = target.startsWith('./') || target.startsWith('../') ? target : `./${target}`
          changeCount += 1
          return `![${alias}](${relTarget})`
        })
        line = line.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, rawTarget, rawAlias) => {
          const targetClean = String(rawTarget).trim().replace(/^\/+/, '')
          const alias = String(rawAlias ?? targetClean).trim()
          const withExt = targetClean.includes('.') ? targetClean : `${targetClean}.md`
          const relTarget = withExt.startsWith('./') || withExt.startsWith('../') ? withExt : `./${withExt}`
          changeCount += 1
          return `[${alias}](${relTarget})`
        })
      }

      for (const rule of prefixRules) {
        const escaped = rule.fromPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const linkRe = new RegExp(`(\\]\\()${escaped}`, 'g')
        if (linkRe.test(line)) {
          linkRe.lastIndex = 0
          line = line.replace(linkRe, () => {
            changeCount += 1
            return `](${rule.toPrefix}`
          })
        }
      }

      lines[i] = line
    }
  }

  return {
    nextText: lines.join(eol),
    changeCount
  }
}

async function normalizeReadOnlySet(paths: readonly string[] | undefined): Promise<Set<string>> {
  const out = new Set<string>()
  if (!paths) return out
  for (const p of paths) {
    if (!p) continue
    out.add(path.resolve(p))
    try {
      out.add(await fs.realpath(p))
    } catch {
      // ignore nonexistent path
    }
  }
  return out
}

export async function executeBatchRefactor(
  options: BatchRefactorExecuteOptions
): Promise<BatchRefactorExecuteResult> {
  if (!options.workspaceRoot || typeof options.workspaceRoot !== 'string' || options.workspaceRoot.includes('\0')) {
    return {
      ok: false,
      snapshotId: null,
      modifiedFiles: [],
      skippedEncryption: [],
      skippedReadOnly: [],
      skippedSymlinks: [],
      previews: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is required'
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(options.workspaceRoot)
    const rootStat = await fs.stat(realRoot)
    if (!rootStat.isDirectory()) {
      return {
        ok: false,
        snapshotId: null,
        modifiedFiles: [],
        skippedEncryption: [],
        skippedReadOnly: [],
        skippedSymlinks: [],
        previews: [],
        errorCode: 'INVALID_WORKSPACE',
        message: 'Workspace root must be a directory'
      }
    }
  } catch {
    return {
      ok: false,
      snapshotId: null,
      modifiedFiles: [],
      skippedEncryption: [],
      skippedReadOnly: [],
      skippedSymlinks: [],
      previews: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is inaccessible'
    }
  }

  const readOnlySet = await normalizeReadOnlySet(options.readOnlyPaths)
  const skippedEncryption: string[] = []
  const skippedReadOnly: string[] = []
  const skippedSymlinks: string[] = []
  const previews: BatchRefactorPreviewEntry[] = []

  interface PendingEdit {
    realTarget: string
    mode: number
    originalText: string
    nextText: string
  }
  const pendingEdits: PendingEdit[] = []

  const stack: string[] = [realRoot]
  let scannedCount = 0

  while (stack.length > 0 && scannedCount < BATCH_REFACTOR_MAX_FILES) {
    const dir = stack.pop()
    if (!dir) continue
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (scannedCount >= BATCH_REFACTOR_MAX_FILES) break
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue

      const candidate = path.join(dir, entry.name)
      let lstat: Awaited<ReturnType<typeof fs.lstat>>
      try {
        lstat = await fs.lstat(candidate)
      } catch {
        continue
      }

      if (lstat.isSymbolicLink()) {
        try {
          const realTarget = await fs.realpath(candidate)
          if (!isPathWithinRealRoot(realRoot, realTarget)) {
            skippedSymlinks.push(candidate)
          } else {
            skippedSymlinks.push(realTarget)
          }
        } catch {
          skippedSymlinks.push(candidate)
        }
        continue
      }

      if (lstat.isDirectory()) {
        stack.push(candidate)
        continue
      }

      if (!lstat.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (!MARKDOWN_EXTS.has(ext)) continue
      scannedCount += 1

      const realTarget = await fs.realpath(candidate)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        skippedSymlinks.push(candidate)
        continue
      }

      const mode = lstat.mode & 0o777
      if (readOnlySet.has(candidate) || readOnlySet.has(realTarget) || (mode & 0o200) === 0) {
        skippedReadOnly.push(realTarget)
        continue
      }

      const lexicalPath = path.resolve(options.workspaceRoot, path.relative(realRoot, realTarget))
      if (
        documentEncryptionSessions.isEncryptedPath(candidate) ||
        documentEncryptionSessions.isEncryptedPath(realTarget) ||
        documentEncryptionSessions.isEncryptedPath(lexicalPath)
      ) {
        skippedEncryption.push(realTarget)
        continue
      }

      let rawText: string
      try {
        rawText = await fs.readFile(realTarget, 'utf8')
      } catch {
        continue
      }

      if (isEncryptedDocumentContent(rawText)) {
        skippedEncryption.push(realTarget)
        continue
      }

      const applied = applyRulesToMarkdown(rawText, options.rules)
      const changed = applied.changeCount > 0 && applied.nextText !== rawText
      previews.push({
        filePath: realTarget,
        changed,
        changeCount: applied.changeCount
      })
      if (changed) {
        pendingEdits.push({
          realTarget,
          mode,
          originalText: rawText,
          nextText: applied.nextText
        })
      }
    }
  }

  if (options.dryRun || pendingEdits.length === 0) {
    return {
      ok: true,
      snapshotId: null,
      modifiedFiles: [],
      skippedEncryption,
      skippedReadOnly,
      skippedSymlinks,
      previews
    }
  }

  // Mandatory pre-write atomic directory snapshot
  const snapshotBase = options.snapshotBaseDir ?? getDefaultSnapshotBaseDir()
  const snapshotId = `snap_${Date.now()}_${randomUUID().slice(0, 8)}`
  const snapshotDir = path.join(snapshotBase, snapshotId)
  const manifest: BatchRefactorSnapshotManifest = {
    snapshotId,
    workspaceRoot: realRoot,
    createdAt: Date.now(),
    files: pendingEdits.map((edit, idx) => ({
      filePath: edit.realTarget,
      backupRelPath: `${idx}.bak`,
      mode: edit.mode
    }))
  }

  try {
    await fs.mkdir(snapshotDir, { recursive: true })
    for (let idx = 0; idx < pendingEdits.length; idx += 1) {
      await atomicWriteFile(path.join(snapshotDir, `${idx}.bak`), pendingEdits[idx].originalText)
    }
    await atomicWriteFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
    if (options.createSnapshotHook) {
      await options.createSnapshotHook(manifest)
    }
  } catch (err) {
    // Abort completely before touching any workspace file
    await fs.rm(snapshotDir, { recursive: true, force: true }).catch(() => undefined)
    return {
      ok: false,
      snapshotId: null,
      modifiedFiles: [],
      skippedEncryption,
      skippedReadOnly,
      skippedSymlinks,
      previews,
      errorCode: 'SNAPSHOT_FAILED',
      message: err instanceof Error ? err.message : 'Failed to create mandatory atomic snapshot'
    }
  }

  const modifiedFiles: string[] = []
  try {
    for (const edit of pendingEdits) {
      await atomicWriteFile(edit.realTarget, edit.nextText, edit.mode)
      modifiedFiles.push(edit.realTarget)
    }
  } catch (err) {
    return {
      ok: false,
      snapshotId,
      modifiedFiles,
      skippedEncryption,
      skippedReadOnly,
      skippedSymlinks,
      previews,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed writing batch refactor changes'
    }
  }

  return {
    ok: true,
    snapshotId,
    modifiedFiles,
    skippedEncryption,
    skippedReadOnly,
    skippedSymlinks,
    previews
  }
}

export async function rollbackBatchRefactor(
  options: BatchRefactorRollbackOptions
): Promise<BatchRefactorRollbackResult> {
  if (!options.workspaceRoot || !SAFE_SNAPSHOT_ID_RE.test(options.snapshotId ?? '')) {
    return {
      ok: false,
      snapshotId: options.snapshotId ?? '',
      restoredFiles: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Invalid workspace root or snapshotId'
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(options.workspaceRoot)
  } catch {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is inaccessible'
    }
  }

  const snapshotBase = options.snapshotBaseDir ?? getDefaultSnapshotBaseDir()
  const snapshotDir = path.join(snapshotBase, options.snapshotId)
  const manifestPath = path.join(snapshotDir, 'manifest.json')

  let manifest: BatchRefactorSnapshotManifest
  try {
    const rawManifest = await fs.readFile(manifestPath, 'utf8')
    manifest = JSON.parse(rawManifest) as BatchRefactorSnapshotManifest
  } catch {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles: [],
      errorCode: 'SNAPSHOT_NOT_FOUND',
      message: 'Snapshot manifest not found'
    }
  }

  if (path.resolve(manifest.workspaceRoot) !== path.resolve(realRoot)) {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles: [],
      errorCode: 'OUTSIDE_WORKSPACE',
      message: 'Snapshot does not belong to target workspace root'
    }
  }

  const restoredFiles: string[] = []
  try {
    for (const item of manifest.files) {
      const targetReal = await fs.realpath(item.filePath).catch(() => path.resolve(item.filePath))
      if (!isPathWithinRealRoot(realRoot, targetReal)) {
        return {
          ok: false,
          snapshotId: options.snapshotId,
          restoredFiles,
          errorCode: 'OUTSIDE_WORKSPACE',
          message: 'Snapshot entry targets file outside workspace root'
        }
      }
      const backupBytes = await fs.readFile(path.join(snapshotDir, item.backupRelPath))
      await atomicWriteFile(targetReal, backupBytes, item.mode)
      restoredFiles.push(targetReal)
    }
  } catch (err) {
    return {
      ok: false,
      snapshotId: options.snapshotId,
      restoredFiles,
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed restoring snapshot files'
    }
  }

  return {
    ok: true,
    snapshotId: options.snapshotId,
    restoredFiles
  }
}
