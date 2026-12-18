import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isFenceClose, matchFenceOpen } from '@inkiva/doc-core'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import type { ExportPortableBundleResult, PortableBundleFormat } from '@shared/types/workspaceExt'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { buildMiniZip, MiniZipOverflowError, type MiniZipEntry } from '../export/miniZipWriter'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

export const PORTABLE_BUNDLE_MAX_DEPTH = 5
export const PORTABLE_BUNDLE_MAX_TOTAL_BYTES = 120 * 1024 * 1024

const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const INLINE_LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g
const HTML_ATTR_RE = /<(?:img|audio|video|source|embed|iframe)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi
const BIB_FM_RE = /^bibliography\s*:\s*(.+)$/i
const IMAGE_OR_COMPRESSED_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|mp4|webm|mp3|wav|ogg|pdf|zip)$/i

interface CollectedBundleFile {
  relPosix: string
  realPath: string
  sizeBytes: number
  isMarkdown: boolean
}

function cleanLinkDestination(rawDest: string): string {
  let cleaned = rawDest.trim()
  if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
    cleaned = cleaned.slice(1, -1).trim()
  }
  return cleaned
}

function extractLocalDependenciesFromMarkdown(markdown: string): {
  localTargets: string[]
  skippedRemoteCount: number
} {
  const localTargets: string[] = []
  let skippedRemoteCount = 0
  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  let fence: { char: string; len: number } | null = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (!fence) {
      const opened = matchFenceOpen(line)
      if (opened) {
        fence = opened
        continue
      }
    } else {
      if (isFenceClose(line, fence.char, fence.len)) {
        fence = null
      }
      continue
    }

    const bibMatch = BIB_FM_RE.exec(line.trim())
    if (bibMatch?.[1]) {
      const rawBib = bibMatch[1].trim().replace(/^["']|["']$/g, '')
      if (rawBib && !URL_SCHEME_RE.test(rawBib)) {
        localTargets.push(rawBib)
      }
    }

    INLINE_LINK_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = INLINE_LINK_RE.exec(line)) !== null) {
      const raw = cleanLinkDestination(match[1] ?? '')
      if (!raw || raw.startsWith('#')) continue
      if (URL_SCHEME_RE.test(raw)) {
        if (/^https?:/i.test(raw)) skippedRemoteCount += 1
        continue
      }
      localTargets.push(raw)
    }

    HTML_ATTR_RE.lastIndex = 0
    let htmlMatch: RegExpExecArray | null
    while ((htmlMatch = HTML_ATTR_RE.exec(line)) !== null) {
      const raw = cleanLinkDestination(htmlMatch[1] ?? '')
      if (!raw || raw.startsWith('#')) continue
      if (URL_SCHEME_RE.test(raw)) {
        if (/^https?:/i.test(raw)) skippedRemoteCount += 1
        continue
      }
      localTargets.push(raw)
    }
  }

  return { localTargets, skippedRemoteCount }
}

function resolveCandidateRelativePath(fromRelPosix: string, rawDest: string): string | null {
  const withoutHash = rawDest.split('#')[0] ?? ''
  const withoutQuery = withoutHash.split('?')[0] ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(withoutQuery).replace(/\\/g, '/').trim()
  } catch {
    decoded = withoutQuery.replace(/\\/g, '/').trim()
  }
  if (!decoded || decoded.startsWith('/') || /^[a-zA-Z]:/.test(decoded)) {
    return null
  }
  const baseDir = fromRelPosix.replace(/\\/g, '/').split('/').slice(0, -1)
  const stack = [...baseDir]
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (stack.length === 0) return null
      stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack.length > 0 ? stack.join('/') : null
}

export interface PortableProjectBundleOptions {
  workspaceRoot: string | null
  relativePaths: readonly string[]
  format: PortableBundleFormat
  targetPath: string
  maxTotalBytes?: number
  maxDepth?: number
}

export async function exportPortableProjectBundle(
  options: PortableProjectBundleOptions
): Promise<ExportPortableBundleResult> {
  const format: PortableBundleFormat = options.format === 'directory' ? 'directory' : 'zip'
  const maxTotalBytes = options.maxTotalBytes ?? PORTABLE_BUNDLE_MAX_TOTAL_BYTES
  const maxDepth = Math.min(PORTABLE_BUNDLE_MAX_DEPTH, Math.max(1, options.maxDepth ?? PORTABLE_BUNDLE_MAX_DEPTH))

  if (!options.workspaceRoot || typeof options.workspaceRoot !== 'string' || options.workspaceRoot.includes('\0')) {
    return {
      ok: false,
      format,
      docCount: 0,
      assetCount: 0,
      skippedRemoteCount: 0,
      skippedEncryptedCount: 0,
      missingLinks: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is required'
    }
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(options.workspaceRoot)
    const stat = await fs.stat(realRoot)
    if (!stat.isDirectory()) {
      return {
        ok: false,
        format,
        docCount: 0,
        assetCount: 0,
        skippedRemoteCount: 0,
        skippedEncryptedCount: 0,
        missingLinks: [],
        errorCode: 'INVALID_WORKSPACE',
        message: 'Workspace root must be a directory'
      }
    }
  } catch {
    return {
      ok: false,
      format,
      docCount: 0,
      assetCount: 0,
      skippedRemoteCount: 0,
      skippedEncryptedCount: 0,
      missingLinks: [],
      errorCode: 'INVALID_WORKSPACE',
      message: 'Workspace root is inaccessible'
    }
  }

  const collected = new Map<string, CollectedBundleFile>()
  const visited = new Set<string>()
  const missingLinksSet = new Set<string>()
  let skippedRemoteCount = 0
  let skippedEncryptedCount = 0
  let totalBytes = 0

  interface QueueItem {
    relPosix: string
    depth: number
  }
  const queue: QueueItem[] = []
  for (const rawRel of options.relativePaths) {
    const cleanRel = String(rawRel ?? '').replace(/\\/g, '/').trim()
    if (!cleanRel || cleanRel.startsWith('/') || cleanRel.split('/').some((s) => s === '..' || s === '' || s === '.')) {
      continue
    }
    queue.push({ relPosix: cleanRel, depth: 0 })
  }

  while (queue.length > 0) {
    const item = queue.shift()!
    const normRel = item.relPosix
    if (visited.has(normRel)) continue
    visited.add(normRel)

    const candidateAbs = path.resolve(realRoot, ...normRel.split('/'))
    if (!isPathWithinRealRoot(realRoot, candidateAbs)) {
      missingLinksSet.add(normRel)
      continue
    }

    let realTarget: string
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      realTarget = await fs.realpath(candidateAbs)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        missingLinksSet.add(normRel)
        continue
      }
      stat = await fs.stat(realTarget)
      if (!stat.isFile()) {
        missingLinksSet.add(normRel)
        continue
      }
    } catch {
      missingLinksSet.add(normRel)
      continue
    }

    const canonicalRel = path.relative(realRoot, realTarget).replace(/\\/g, '/')
    if (
      documentEncryptionSessions.isEncryptedPath(candidateAbs) ||
      documentEncryptionSessions.isEncryptedPath(realTarget) ||
      (await isEncryptedFileOnDisk(realTarget))
    ) {
      skippedEncryptedCount += 1
      continue
    }

    const isMarkdown = MARKDOWN_EXT_RE.test(realTarget)
    let markdownText: string | null = null
    if (isMarkdown) {
      try {
        markdownText = await fs.readFile(realTarget, 'utf8')
      } catch {
        missingLinksSet.add(normRel)
        continue
      }
      if (isEncryptedDocumentContent(markdownText)) {
        skippedEncryptedCount += 1
        continue
      }
    }

    if (totalBytes + stat.size > maxTotalBytes) {
      return {
        ok: false,
        format,
        docCount: 0,
        assetCount: 0,
        skippedRemoteCount,
        skippedEncryptedCount,
        missingLinks: Array.from(missingLinksSet),
        errorCode: 'LIMIT_EXCEEDED',
        message: `Portable project bundle exceeds ${maxTotalBytes}-byte limit`
      }
    }

    totalBytes += stat.size
    collected.set(canonicalRel, {
      relPosix: canonicalRel,
      realPath: realTarget,
      sizeBytes: stat.size,
      isMarkdown
    })

    if (markdownText !== null && item.depth < maxDepth) {
      const deps = extractLocalDependenciesFromMarkdown(markdownText)
      skippedRemoteCount += deps.skippedRemoteCount
      for (const rawTarget of deps.localTargets) {
        const resolved = resolveCandidateRelativePath(canonicalRel, rawTarget)
        if (!resolved) {
          missingLinksSet.add(rawTarget)
          continue
        }
        if (!visited.has(resolved)) {
          queue.push({ relPosix: resolved, depth: item.depth + 1 })
        }
      }
    }
  }

  const files = Array.from(collected.values()).sort((a, b) => a.relPosix.localeCompare(b.relPosix))
  const docCount = files.filter((f) => f.isMarkdown).length
  const assetCount = files.length - docCount
  const resolvedTarget = path.resolve(options.targetPath)

  try {
    if (format === 'zip') {
      const entries: MiniZipEntry[] = []
      for (const file of files) {
        const data = await fs.readFile(file.realPath)
        entries.push({
          name: file.relPosix,
          data,
          method: IMAGE_OR_COMPRESSED_EXT_RE.test(file.relPosix) ? 'store' : 'deflate'
        })
      }
      const zip = buildMiniZip(entries, { maxOutputBytes: maxTotalBytes + 1024 * 1024 })
      await fs.mkdir(path.dirname(resolvedTarget), { recursive: true })
      const tmpZip = path.join(path.dirname(resolvedTarget), `.inkiva-bundle-${randomUUID()}.tmp`)
      try {
        await fs.writeFile(tmpZip, zip.buffer)
        await fs.rename(tmpZip, resolvedTarget)
      } catch (err) {
        await fs.rm(tmpZip, { force: true }).catch(() => undefined)
        throw err
      }
    } else {
      await fs.mkdir(resolvedTarget, { recursive: true })
      for (const file of files) {
        const destFile = path.resolve(resolvedTarget, ...file.relPosix.split('/'))
        if (!isPathWithinRealRoot(resolvedTarget, destFile)) {
          return {
            ok: false,
            format,
            docCount: 0,
            assetCount: 0,
            skippedRemoteCount,
            skippedEncryptedCount,
            missingLinks: Array.from(missingLinksSet),
            errorCode: 'PATH_ESCAPE',
            message: `Invalid output destination for ${file.relPosix}`
          }
        }
        await fs.mkdir(path.dirname(destFile), { recursive: true })
        await fs.copyFile(file.realPath, destFile)
      }
    }
  } catch (err) {
    if (err instanceof MiniZipOverflowError) {
      return {
        ok: false,
        format,
        docCount,
        assetCount,
        skippedRemoteCount,
        skippedEncryptedCount,
        missingLinks: Array.from(missingLinksSet),
        errorCode: 'LIMIT_EXCEEDED',
        message: err.message
      }
    }
    return {
      ok: false,
      format,
      docCount,
      assetCount,
      skippedRemoteCount,
      skippedEncryptedCount,
      missingLinks: Array.from(missingLinksSet),
      errorCode: 'IO_ERROR',
      message: err instanceof Error ? err.message : 'Failed writing portable bundle'
    }
  }

  return {
    ok: true,
    outputPath: resolvedTarget,
    format,
    docCount,
    assetCount,
    skippedRemoteCount,
    skippedEncryptedCount,
    missingLinks: Array.from(missingLinksSet).sort()
  }
}
