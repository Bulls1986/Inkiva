import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type {
  BookExportFileEntry,
  BookExportScanResult
} from '@shared/types/bookExport'
import { sharedEmbedService } from '../embed/embedService'

const BOOK_MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])

const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif',
  '.ico'
])

export interface BookHeadingAnchor {
  level: number
  text: string
  baseSlug: string
  id: string
}

export interface ParsedAtxHeading {
  level: number
  content: string
}

export interface ResolvedBookImage {
  rawSrc: string
  absPath: string
  fileUrl: string
}

export interface MergedBookChapter {
  index: number
  sourcePath: string
  filename: string
  title: string
  wordCount: number
  headings: BookHeadingAnchor[]
  normalizedMarkdown: string
  pandocMarkdown: string
  localImages: ResolvedBookImage[]
}

export interface MergeBookOptions {
  chapters: string[]
  baseDir?: string | null
  title: string
  author?: string
  language?: string
  includeCover: boolean
  includeToc: boolean
  pageBreakBetweenChapters: boolean
}

export interface MergedBookResult {
  title: string
  author: string
  language: string
  includeCover: boolean
  includeToc: boolean
  pageBreakBetweenChapters: boolean
  totalWords: number
  chapters: MergedBookChapter[]
  mergedMarkdown: string
  pandocMarkdown: string
  tocHtml: string
  resourcePaths: string[]
  skippedRemote: string[]
  missingImages: string[]
  escapedImages: string[]
}

export interface StrippedFrontmatterResult {
  body: string
  title?: string
  author?: string
}

export const escapeHtmlText = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/**
 * Matches `@inkiva/export-renderer` `generateGithubSlug` so merged TOC links
 * align 1:1 with exported heading anchors.
 */
export const generateGithubSlug = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')

/**
 * Parse an ATX heading line with a single shared rule for book merging and
 * built-in EPUB rendering. Closing `#` runs are stripped only when preceded by
 * whitespace or at the start of the heading content (preserving e.g. `C#`),
 * while marker-only headings return an empty `content` string so callers can
 * skip them without falling through to Setext or paragraph parsing.
 */
export const parseAtxHeading = (line: string): ParsedAtxHeading | null => {
  const match = /^ {0,3}(#{1,6})\s+(.*)$/.exec(line)
  if (!match) return null
  return {
    level: match[1].length,
    content: match[2].replace(/(?:^|\s+)#+\s*$/, '').trim()
  }
}

const stripScalarQuotes = (value: string): string => {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

/**
 * Strip leading YAML frontmatter (`--- ... ---` or `--- ... ...`) while keeping
 * mid-document thematic breaks (`---`) untouched.
 */
export const stripYamlFrontmatter = (markdown: string): StrippedFrontmatterResult => {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---')) {
    return { body: normalized }
  }
  const firstNewline = normalized.indexOf('\n')
  if (firstNewline === -1) {
    return { body: normalized }
  }
  const openingLine = normalized.slice(0, firstNewline).trim()
  if (openingLine !== '---') {
    return { body: normalized }
  }

  const lines = normalized.split('\n')
  let closingIndex = -1
  let title: string | undefined
  let author: string | undefined

  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (trimmed === '---' || trimmed === '...') {
      closingIndex = i
      break
    }
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(lines[i])
    if (kv) {
      const key = kv[1].toLowerCase()
      const val = stripScalarQuotes(kv[2])
      if (key === 'title' && val) title = val
      if (key === 'author' && val) author = val
    }
  }

  if (closingIndex === -1) {
    return { body: normalized }
  }

  const rest = lines.slice(closingIndex + 1).join('\n').replace(/^\n+/, '')
  return { body: rest, title, author }
}

/**
 * Count words accurately across CJK scripts and Latin/numeric tokens, ignoring
 * YAML frontmatter delimiters.
 */
export const countBookWords = (markdown: string): number => {
  const { body } = stripYamlFrontmatter(markdown)
  const cjkMatches = body.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const nonCjk = body.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ')
  const latinMatches = nonCjk.match(/[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g)
  const latinCount = latinMatches ? latinMatches.length : 0
  return cjkCount + latinCount
}

/**
 * Build a mask marking fenced code blocks, indented code lines, and inline
 * backtick spans so relative link/image/heading scanning leaves code untouched.
 */
const computeCodeProtectedMask = (markdown: string): Uint8Array => {
  const mask = new Uint8Array(markdown.length)
  const markRange = (start: number, end: number): void => {
    for (let i = start; i < end; i += 1) mask[i] = 1
  }

  const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
  let openFence: { marker: string; length: number } | null = null
  let lineStart = 0
  while (lineStart <= markdown.length) {
    const newline = markdown.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? markdown.length : newline
    const line = markdown.slice(lineStart, lineEnd)
    const fence = FENCE_RE.exec(line)
    if (!openFence && fence) {
      openFence = { marker: fence[1][0], length: fence[1].length }
      markRange(lineStart, lineEnd)
    } else if (openFence) {
      markRange(lineStart, lineEnd)
      const closing = new RegExp(`^ {0,3}${openFence.marker}{${openFence.length},}\\s*$`).test(line)
      if (closing) openFence = null
    } else if (/^(?: {4}|\t)/.test(line)) {
      markRange(lineStart, lineEnd)
    }
    if (newline === -1) break
    lineStart = newline + 1
  }

  let idx = 0
  while (idx < markdown.length) {
    if (mask[idx] === 1 || markdown[idx] !== '`') {
      idx += 1
      continue
    }
    let tickLen = 1
    while (idx + tickLen < markdown.length && markdown[idx + tickLen] === '`') {
      tickLen += 1
    }
    const closer = '`'.repeat(tickLen)
    const closeIdx = markdown.indexOf(closer, idx + tickLen)
    if (closeIdx !== -1) {
      let exact = closeIdx
      let found = false
      while (exact !== -1) {
        const after = exact + tickLen
        const nextIsTick = after < markdown.length && markdown[after] === '`'
        const prevIsTick = exact > 0 && markdown[exact - 1] === '`'
        if (!nextIsTick && !prevIsTick) {
          found = true
          break
        }
        exact = markdown.indexOf(closer, exact + 1)
      }
      if (found) {
        markRange(idx, exact + tickLen)
        idx = exact + tickLen
        continue
      }
    }
    idx += tickLen
  }

  return mask
}

const stripInlineMarkdownForHeading = (raw: string): string =>
  raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    .replace(/<[^>]+>/g, '')
    .trim()

const extractHeadingsAndDeduplicate = (
  markdown: string,
  mask: Uint8Array,
  usedSlugs: Set<string>
): { headings: BookHeadingAnchor[]; localAnchorMap: Map<string, string> } => {
  const headings: BookHeadingAnchor[] = []
  const localAnchorMap = new Map<string, string>()
  const chapterSeenBase = new Set<string>()
  const lines = markdown.split('\n')

  let offset = 0
  const reserveUniqueSlug = (rawText: string, level: number): void => {
    const cleanText = stripInlineMarkdownForHeading(rawText)
    if (!cleanText) return
    const baseSlug = generateGithubSlug(cleanText) || 'heading'
    let slug = baseSlug
    let counter = 1
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${counter}`
      counter += 1
    }
    usedSlugs.add(slug)
    if (!chapterSeenBase.has(baseSlug)) {
      chapterSeenBase.add(baseSlug)
      localAnchorMap.set(baseSlug, slug)
    }
    headings.push({
      level,
      text: cleanText,
      baseSlug,
      id: slug
    })
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const inCode = line.length > 0 && mask[offset] === 1
    if (!inCode) {
      const atx = parseAtxHeading(line)
      if (atx) {
        if (atx.content) {
          reserveUniqueSlug(atx.content, atx.level)
        }
      } else if (i + 1 < lines.length && line.trim().length > 0) {
        const nextLine = lines[i + 1]
        const nextOffset = offset + line.length + 1
        const nextInCode = nextLine.length > 0 && mask[nextOffset] === 1
        if (!nextInCode) {
          if (/^ {0,3}=+\s*$/.test(nextLine)) {
            reserveUniqueSlug(line.trim(), 1)
          } else if (/^ {0,3}-+\s*$/.test(nextLine)) {
            reserveUniqueSlug(line.trim(), 2)
          }
        }
      }
    }
    offset += line.length + 1
  }

  return { headings, localAnchorMap }
}

const stripQueryAndHash = (value: string): string => {
  const withoutHash = value.split('#')[0] ?? value
  const qIdx = withoutHash.indexOf('?')
  return qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx)
}

const isRemoteHttp = (raw: string): boolean => /^https?:\/\//i.test(raw.trim())

const isDataUri = (raw: string): boolean => /^data:/i.test(raw.trim())

const isPathContainedIn = (rootReal: string, targetReal: string): boolean => {
  const rel = path.relative(rootReal, targetReal)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

type AssetResolution =
  | { kind: 'remote'; url: string }
  | { kind: 'data' }
  | { kind: 'ignore' }
  | { kind: 'escaped'; rawSrc: string }
  | { kind: 'missing'; rawSrc: string }
  | { kind: 'ok'; rawSrc: string; absPath: string; fileUrl: string }

const resolveSafeBookImage = async(
  rawSrc: string,
  chapterDirReal: string,
  allowedRootReal: string
): Promise<AssetResolution> => {
  const trimmed = rawSrc.trim()
  if (!trimmed || trimmed.startsWith('#')) {
    return { kind: 'ignore' }
  }
  if (trimmed.includes('\u0000')) {
    return { kind: 'escaped', rawSrc: trimmed }
  }
  if (isRemoteHttp(trimmed)) {
    return { kind: 'remote', url: trimmed }
  }
  if (isDataUri(trimmed)) {
    return { kind: 'data' }
  }

  let candidatePath: string
  if (/^file:\/\//i.test(trimmed)) {
    try {
      candidatePath = fileURLToPath(stripQueryAndHash(trimmed))
    } catch {
      return { kind: 'missing', rawSrc: trimmed }
    }
  } else {
    const cleanTarget = stripQueryAndHash(trimmed)
    let decoded: string
    try {
      decoded = decodeURIComponent(cleanTarget)
    } catch {
      decoded = cleanTarget
    }
    candidatePath = path.isAbsolute(decoded)
      ? path.resolve(decoded)
      : path.resolve(chapterDirReal, decoded)
  }

  const ext = path.extname(candidatePath).toLowerCase()
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    if (!isPathContainedIn(allowedRootReal, candidatePath)) {
      return { kind: 'escaped', rawSrc: trimmed }
    }
    return { kind: 'ignore' }
  }

  if (!isPathContainedIn(allowedRootReal, candidatePath)) {
    return { kind: 'escaped', rawSrc: trimmed }
  }

  try {
    const realTarget = await fs.realpath(candidatePath)
    if (!isPathContainedIn(allowedRootReal, realTarget)) {
      return { kind: 'escaped', rawSrc: trimmed }
    }
    const stat = await fs.stat(realTarget)
    if (!stat.isFile()) {
      return { kind: 'missing', rawSrc: trimmed }
    }
    return {
      kind: 'ok',
      rawSrc: trimmed,
      absPath: realTarget,
      fileUrl: pathToFileURL(realTarget).href
    }
  } catch {
    return { kind: 'missing', rawSrc: trimmed }
  }
}

const isEscapedAt = (value: string, offset: number): boolean => {
  let slashes = 0
  for (let i = offset - 1; i >= 0 && value[i] === '\\'; i -= 1) slashes += 1
  return slashes % 2 === 1
}

const normalizeDestinationToken = (rawDest: string): { target: string; titleSuffix: string; wrapped: boolean } => {
  const trimmed = rawDest.trim()
  if (trimmed.startsWith('<')) {
    const endAngle = trimmed.indexOf('>')
    if (endAngle !== -1) {
      return {
        target: trimmed.slice(1, endAngle).trim(),
        titleSuffix: trimmed.slice(endAngle + 1),
        wrapped: true
      }
    }
  }
  const spaceMatch = /^(\S+)([\s\S]*)$/.exec(trimmed)
  if (!spaceMatch) {
    return { target: trimmed, titleSuffix: '', wrapped: false }
  }
  return {
    target: spaceMatch[1],
    titleSuffix: spaceMatch[2] ?? '',
    wrapped: false
  }
}

const rewriteChapterMarkdown = async(
  body: string,
  mask: Uint8Array,
  localAnchorMap: Map<string, string>,
  chapterDirReal: string,
  allowedRootReal: string,
  mode: 'fileUrl' | 'absPath'
): Promise<{
  text: string
  localImages: ResolvedBookImage[]
  skippedRemote: string[]
  missingImages: string[]
  escapedImages: string[]
}> => {
  const resolutions = new Map<string, AssetResolution>()
  const localImagesByPath = new Map<string, ResolvedBookImage>()
  const skippedRemote = new Set<string>()
  const missingImages = new Set<string>()
  const escapedImages = new Set<string>()

  const resolveCached = async(rawSrc: string): Promise<AssetResolution> => {
    const cached = resolutions.get(rawSrc)
    if (cached) return cached
    const res = await resolveSafeBookImage(rawSrc, chapterDirReal, allowedRootReal)
    resolutions.set(rawSrc, res)
    if (res.kind === 'ok') {
      if (!localImagesByPath.has(res.absPath)) {
        localImagesByPath.set(res.absPath, {
          rawSrc: res.rawSrc,
          absPath: res.absPath,
          fileUrl: res.fileUrl
        })
      }
    } else if (res.kind === 'remote') {
      skippedRemote.add(res.url)
    } else if (res.kind === 'escaped') {
      escapedImages.add(res.rawSrc)
    } else if (res.kind === 'missing') {
      missingImages.add(res.rawSrc)
    }
    return res
  }

  // Pass 1: discover all candidate asset targets outside code spans.
  const MD_LINK_OR_IMG_RE = /(!?)\[([^\]]*)\]\(([^)\n]+)\)/g
  const HTML_IMG_SRC_RE = /(<(?:img|source)\b[^>]*?\s(?:src|srcset)\s*=\s*)(["'])([^"']+)\2/gi

  for (const m of body.matchAll(MD_LINK_OR_IMG_RE)) {
    const matchIndex = m.index ?? 0
    if (mask[matchIndex] === 1 || isEscapedAt(body, matchIndex)) continue
    if (m[1] === '!') {
      const { target } = normalizeDestinationToken(m[3])
      await resolveCached(target)
    }
  }
  for (const m of body.matchAll(HTML_IMG_SRC_RE)) {
    const matchIndex = m.index ?? 0
    if (mask[matchIndex] === 1) continue
    await resolveCached(m[3])
  }

  // Pass 2: rewrite image paths and deduplicated local #anchor links.
  let out = body.replace(
    MD_LINK_OR_IMG_RE,
    (full, bang: string, label: string, rawDest: string, offset: number) => {
      if (mask[offset] === 1 || isEscapedAt(body, offset)) return full
      const { target, titleSuffix, wrapped } = normalizeDestinationToken(rawDest)
      if (bang === '!') {
        const res = resolutions.get(target)
        if (!res || res.kind !== 'ok') return full
        const replacement = mode === 'fileUrl' ? res.fileUrl : res.absPath
        const formatted = wrapped || /\s/.test(replacement) ? `<${replacement}>` : replacement
        return `![${label}](${formatted}${titleSuffix})`
      }
      if (target.startsWith('#')) {
        const rawSlug = target.slice(1).toLowerCase()
        const mapped = localAnchorMap.get(rawSlug)
        if (mapped && mapped !== target.slice(1)) {
          return `[${label}](#${mapped}${titleSuffix})`
        }
      }
      return full
    }
  )

  // Compute fresh mask for HTML attributes after Markdown link replacements.
  const htmlMask = computeCodeProtectedMask(out)
  out = out.replace(HTML_IMG_SRC_RE, (full, prefix: string, quote: string, srcValue: string, offset: number) => {
    if (htmlMask[offset] === 1) return full
    const res = resolutions.get(srcValue)
    if (!res || res.kind !== 'ok') return full
    const replacement = mode === 'fileUrl' ? res.fileUrl : res.absPath
    return `${prefix}${quote}${replacement}${quote}`
  })

  return {
    text: out,
    localImages: Array.from(localImagesByPath.values()),
    skippedRemote: Array.from(skippedRemote),
    missingImages: Array.from(missingImages),
    escapedImages: Array.from(escapedImages)
  }
}

export const buildMasterTocHtml = (bookTitle: string, chapters: MergedBookChapter[]): string => {
  const items: string[] = []
  for (const ch of chapters) {
    if (ch.headings.length === 0) continue
    for (const h of ch.headings) {
      const indentClass = `book-toc-level-${Math.min(4, Math.max(1, h.level))}`
      items.push(
        `<li class="book-toc-item ${indentClass}"><a href="#${escapeHtmlText(h.id)}">${escapeHtmlText(h.text)}</a></li>`
      )
    }
  }
  if (items.length === 0) return ''
  return `<nav class="book-toc" aria-label="${escapeHtmlText(bookTitle)} Table of Contents"><ul class="book-toc-list">${items.join('')}</ul></nav>`
}

/**
 * Scan only the top-level directory for `.md`/`.markdown` files (read-only)
 * with size and word count metrics for BL-064 chapter selection.
 */
export const scanBookMarkdownFiles = async(dirPath: string): Promise<BookExportScanResult> => {
  if (!dirPath || !path.isAbsolute(dirPath)) {
    throw new TypeError('dirPath must be an absolute path')
  }
  const resolvedDir = path.resolve(dirPath)
  const stat = await fs.stat(resolvedDir)
  if (!stat.isDirectory()) {
    throw new TypeError('dirPath must point to an existing directory')
  }

  const entries = await fs.readdir(resolvedDir, { withFileTypes: true })
  const files: BookExportFileEntry[] = []

  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (!BOOK_MARKDOWN_EXTENSIONS.has(ext)) continue
    const fullPath = path.join(resolvedDir, entry.name)
    try {
      const fileStat = await fs.stat(fullPath)
      if (!fileStat.isFile()) continue
      const content = await fs.readFile(fullPath, 'utf8')
      files.push({
        path: fullPath,
        filename: entry.name,
        sizeBytes: fileStat.size,
        wordCount: countBookWords(content),
        mtimeMs: fileStat.mtimeMs
      })
    } catch {
      // Ignore unreadable entries without aborting the scan
    }
  }

  files.sort((a, b) => a.filename.localeCompare(b.filename))
  return { dirPath: resolvedDir, files }
}

const findCommonDirectory = (dirs: string[]): string => {
  if (dirs.length === 0) return path.parse(process.cwd()).root
  const splitDirs = dirs.map((d) => path.resolve(d).split(path.sep))
  const minLen = Math.min(...splitDirs.map((parts) => parts.length))
  const common: string[] = []
  for (let i = 0; i < minLen; i += 1) {
    const seg = splitDirs[0][i]
    if (splitDirs.every((parts) => parts[i] === seg)) {
      common.push(seg)
    } else {
      break
    }
  }
  if (common.length === 0) return path.parse(dirs[0]).root
  const joined = common.join(path.sep)
  return joined || path.sep
}

/**
 * Merge multiple read-only Markdown chapters into a single unified book model:
 * strips conflicting YAML frontmatter, rewrites safe relative image paths,
 * deduplicates heading anchors across chapters, and constructs a Master TOC.
 */
export const mergeBookChapters = async(options: MergeBookOptions): Promise<MergedBookResult> => {
  if (!Array.isArray(options.chapters) || options.chapters.length === 0) {
    throw new TypeError('At least one chapter is required')
  }

  const chapterDirsReal: string[] = []
  const chapterRealPaths: string[] = []
  for (const rawPath of options.chapters) {
    if (!rawPath || !path.isAbsolute(rawPath)) {
      throw new TypeError(`Chapter path must be absolute: ${String(rawPath)}`)
    }
    const realPath = await fs.realpath(path.resolve(rawPath))
    const stat = await fs.stat(realPath)
    if (!stat.isFile()) {
      throw new TypeError(`Chapter path must be a regular file: ${rawPath}`)
    }
    chapterRealPaths.push(realPath)
    chapterDirsReal.push(path.dirname(realPath))
  }

  const allowedRootReal = options.baseDir
    ? await fs.realpath(path.resolve(options.baseDir))
    : findCommonDirectory(chapterDirsReal)

  const usedSlugs = new Set<string>()
  const chapters: MergedBookChapter[] = []
  const resourcePathSet = new Set<string>(chapterDirsReal)
  const skippedRemote = new Set<string>()
  const missingImages = new Set<string>()
  const escapedImages = new Set<string>()
  let totalWords = 0

  for (let i = 0; i < chapterRealPaths.length; i += 1) {
    const sourcePath = chapterRealPaths[i]
    const chapterDirReal = chapterDirsReal[i]
    const effectiveRoot = isPathContainedIn(allowedRootReal, chapterDirReal) || allowedRootReal === chapterDirReal
      ? allowedRootReal
      : chapterDirReal

    const rawMarkdown = await fs.readFile(sourcePath, 'utf8')
    const stripped = stripYamlFrontmatter(rawMarkdown)
    const body = await sharedEmbedService.expandDocumentForExport({
      docPath: sourcePath,
      allowedRoot: effectiveRoot,
      markdown: stripped.body
    })
    const mask = computeCodeProtectedMask(body)
    const { headings, localAnchorMap } = extractHeadingsAndDeduplicate(body, mask, usedSlugs)

    const fileUrlRewritten = await rewriteChapterMarkdown(
      body,
      mask,
      localAnchorMap,
      chapterDirReal,
      effectiveRoot,
      'fileUrl'
    )
    const pandocRewritten = await rewriteChapterMarkdown(
      body,
      mask,
      localAnchorMap,
      chapterDirReal,
      effectiveRoot,
      'absPath'
    )

    for (const img of fileUrlRewritten.localImages) {
      resourcePathSet.add(path.dirname(img.absPath))
    }
    for (const r of fileUrlRewritten.skippedRemote) skippedRemote.add(r)
    for (const m of fileUrlRewritten.missingImages) missingImages.add(m)
    for (const e of fileUrlRewritten.escapedImages) escapedImages.add(e)

    const filename = path.basename(sourcePath)
    const fallbackTitle = path.basename(sourcePath, path.extname(sourcePath))
    const title = headings[0]?.text || stripped.title || fallbackTitle
    const wordCount = countBookWords(rawMarkdown)
    totalWords += wordCount

    chapters.push({
      index: i,
      sourcePath,
      filename,
      title,
      wordCount,
      headings,
      normalizedMarkdown: fileUrlRewritten.text,
      pandocMarkdown: pandocRewritten.text,
      localImages: fileUrlRewritten.localImages
    })
  }

  const bookTitle = options.title.trim() || 'Untitled Book'
  const author = (options.author ?? '').trim()
  const language = (options.language ?? 'en').trim() || 'en'
  const tocHtml = options.includeToc ? buildMasterTocHtml(bookTitle, chapters) : ''

  const pdfParts: string[] = []
  if (options.includeToc && tocHtml) {
    pdfParts.push('[TOC]')
  }
  const chapterSeparator = options.pageBreakBetweenChapters ? '\n\n<!-- pagebreak -->\n\n' : '\n\n'
  pdfParts.push(chapters.map((ch) => ch.normalizedMarkdown.trim()).join(chapterSeparator))
  const mergedMarkdown = pdfParts.filter(Boolean).join('\n\n')

  const pandocSeparator = options.pageBreakBetweenChapters
    ? '\n\n```{=html}\n<div style="page-break-after: always;"></div>\n```\n\n'
    : '\n\n'
  const pandocMarkdown = chapters.map((ch) => ch.pandocMarkdown.trim()).join(pandocSeparator)

  return {
    title: bookTitle,
    author,
    language,
    includeCover: options.includeCover,
    includeToc: options.includeToc,
    pageBreakBetweenChapters: options.pageBreakBetweenChapters,
    totalWords,
    chapters,
    mergedMarkdown,
    pandocMarkdown,
    tocHtml,
    resourcePaths: Array.from(resourcePathSet),
    skippedRemote: Array.from(skippedRemote),
    missingImages: Array.from(missingImages),
    escapedImages: Array.from(escapedImages)
  }
}
