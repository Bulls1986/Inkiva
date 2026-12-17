import fs from 'node:fs/promises'
import path from 'node:path'
import { detectFrontmatterEnd } from '@inkiva/doc-core'
import { isEncryptedDocumentContent } from '@shared/encryption/documentEncryptionFormat'
import { countSectionWords } from '@shared/outlineStudio/chapterTree'
import type {
  CompileManuscriptRequest,
  CompileManuscriptResult,
  CompiledManuscriptChapter
} from '@shared/types/outlineStudio'
import { isEncryptedFileOnDisk } from '../encryption/documentEncryption'
import { documentEncryptionSessions } from '../encryption/encryptionSessionStore'
import { isPathWithinRealRoot } from '../workspaceRead/workspaceReadService'

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/

function stripFrontmatterAndResolveTitle(
  markdown: string,
  fallbackName: string,
  titleOverride?: string
): { body: string; title: string } {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const raw = markdown.startsWith('\uFEFF') ? markdown.slice(1) : markdown
  const lines = raw.split(/\r\n|\n|\r/)
  const fmEnd = detectFrontmatterEnd(lines)

  let fmTitle = ''
  if (fmEnd > 0) {
    for (let i = 1; i < fmEnd; i += 1) {
      const m = /^title[ \t]*:[ \t]*(.+)$/i.exec(lines[i] ?? '')
      if (m?.[1]) {
        fmTitle = m[1].trim().replace(/^["']|["']$/g, '')
        break
      }
    }
  }

  const bodyLines = fmEnd >= 0 ? lines.slice(fmEnd + 1) : lines
  let body = bodyLines.join(eol).replace(/^(?:\r?\n)+/, '')
  let headingTitle = ''
  for (const line of bodyLines) {
    const hMatch = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*$/.exec(line)
    if (hMatch?.[1]) {
      headingTitle = hMatch[1].trim()
      break
    }
  }

  const resolvedTitle =
    (typeof titleOverride === 'string' && titleOverride.trim()) ||
    fmTitle ||
    headingTitle ||
    fallbackName.replace(/\.(?:md|markdown)$/i, '')

  if (titleOverride && titleOverride.trim()) {
    body = `# ${titleOverride.trim()}${eol}${eol}${body}`
  }

  return { body: body.trimEnd(), title: resolvedTitle }
}

/**
 * BL-095: Read-only multi-file manuscript compilation in explicit chapter order.
 * Never mutates source files; automatically skips encrypted docs and path escapes.
 */
export async function compileReadOnlyManuscript(
  request: CompileManuscriptRequest
): Promise<CompileManuscriptResult> {
  const empty: CompileManuscriptResult = {
    workspaceRoot: null,
    totalWords: 0,
    totalReadingMinutes: 0,
    chapters: [],
    skippedEncryptedPaths: [],
    blockedEscapePaths: [],
    missingPaths: [],
    mergedMarkdown: ''
  }

  const rawRoot = request?.workspaceRoot
  if (!rawRoot || typeof rawRoot !== 'string' || rawRoot.includes('\0')) {
    return empty
  }

  let realRoot: string
  try {
    realRoot = await fs.realpath(rawRoot)
    const stat = await fs.stat(realRoot)
    if (!stat.isDirectory()) return empty
  } catch {
    return empty
  }

  const requestedChapters = Array.isArray(request.chapters) ? request.chapters : []
  const compiledChapters: CompiledManuscriptChapter[] = []
  const bodies: string[] = []
  const skippedEncryptedPaths: string[] = []
  const blockedEscapePaths: string[] = []
  const missingPaths: string[] = []
  let totalWords = 0

  for (const ch of requestedChapters) {
    const rawRel = String(ch?.relativePath ?? '')
    const normalizedRel = rawRel.replace(/\\/g, '/').trim()
    if (
      !normalizedRel ||
      normalizedRel.includes('\0') ||
      normalizedRel.startsWith('/') ||
      WINDOWS_DRIVE_RE.test(normalizedRel)
    ) {
      blockedEscapePaths.push(rawRel)
      continue
    }

    const segments = normalizedRel.split('/')
    if (segments.some((seg) => seg === '..' || seg === '.' || seg === '')) {
      blockedEscapePaths.push(rawRel)
      continue
    }

    const candidatePath = path.resolve(realRoot, segments.join('/'))
    const rawCandidatePath = path.resolve(rawRoot, segments.join('/'))
    if (!isPathWithinRealRoot(realRoot, candidatePath)) {
      blockedEscapePaths.push(rawRel)
      continue
    }

    let realTarget: string
    try {
      const linkStat = await fs.lstat(candidatePath)
      if (!linkStat.isFile()) {
        blockedEscapePaths.push(rawRel)
        continue
      }
      realTarget = await fs.realpath(candidatePath)
      if (!isPathWithinRealRoot(realRoot, realTarget)) {
        blockedEscapePaths.push(rawRel)
        continue
      }
      const stat = await fs.stat(realTarget)
      if (!stat.isFile()) {
        missingPaths.push(rawRel)
        continue
      }
    } catch (err: unknown) {
      const errno = err && typeof err === 'object' ? (err as { code?: unknown }).code : ''
      if (errno === 'ENOENT' || errno === 'ENOTDIR') {
        missingPaths.push(rawRel)
      } else {
        blockedEscapePaths.push(rawRel)
      }
      continue
    }

    if (!MARKDOWN_EXTENSIONS.has(path.extname(realTarget).toLowerCase())) {
      blockedEscapePaths.push(rawRel)
      continue
    }

    if (
      documentEncryptionSessions.isEncryptedPath(rawCandidatePath) ||
      documentEncryptionSessions.isEncryptedPath(candidatePath) ||
      documentEncryptionSessions.isEncryptedPath(realTarget) ||
      (await isEncryptedFileOnDisk(realTarget))
    ) {
      skippedEncryptedPaths.push(rawRel)
      continue
    }

    let content: string
    try {
      content = await fs.readFile(realTarget, 'utf8')
    } catch {
      missingPaths.push(rawRel)
      continue
    }

    if (isEncryptedDocumentContent(content)) {
      skippedEncryptedPaths.push(rawRel)
      continue
    }

    const { body, title } = stripFrontmatterAndResolveTitle(
      content,
      path.basename(realTarget),
      ch.titleOverride
    )
    const metrics = countSectionWords(body)
    totalWords += metrics.wordCount
    compiledChapters.push({
      relativePath: segments.join('/'),
      title,
      wordCount: metrics.wordCount,
      readingMinutes: metrics.readingMinutes
    })
    bodies.push(body)
  }

  const separator = typeof request.separator === 'string' ? request.separator : '\n\n---\n\n'
  return {
    workspaceRoot: realRoot,
    totalWords,
    totalReadingMinutes: totalWords > 0 ? Math.max(1, Math.ceil(totalWords / 250)) : 0,
    chapters: compiledChapters,
    skippedEncryptedPaths,
    blockedEscapePaths,
    missingPaths,
    mergedMarkdown: bodies.join(separator)
  }
}
