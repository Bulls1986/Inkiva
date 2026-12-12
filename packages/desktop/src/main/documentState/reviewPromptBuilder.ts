import path from 'node:path'
import type {
  ReviewAnnotation,
  ReviewPromptBuildResult,
  ReviewPromptFormat,
  ReviewPromptLanguage,
  ReviewPromptOptions
} from '../../shared/types/reviewAnnotation'

const formatPathLineRef = (fileLabel: string, startLine: number, endLine?: number): string => {
  if (endLine !== undefined && endLine > startLine) {
    return `${fileLabel}:L${startLine}-L${endLine}`
  }
  return `${fileLabel}:L${startLine}`
}

const isSafeRelativePath = (candidate: string): boolean => {
  if (!candidate || candidate.includes('\0')) return false
  if (candidate.startsWith('/') || candidate.startsWith('\\') || /^[A-Za-z]:/.test(candidate)) {
    return false
  }
  const normalized = candidate.replace(/\\/g, '/')
  const segments = normalized.split('/')
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

const toSafeDisplayPath = (options: ReviewPromptOptions): string => {
  const rel = options.relativePath?.trim()
  if (rel && isSafeRelativePath(rel)) {
    return rel.replace(/\\/g, '/')
  }
  const rawPath = options.filePath?.trim()
  if (rawPath) {
    return path.posix.basename(rawPath.replace(/\\/g, '/')) || 'document.md'
  }
  if (rel) {
    const base = path.posix.basename(rel.replace(/\\/g, '/'))
    if (base && base !== '.' && base !== '..') {
      return base
    }
  }
  return 'document.md'
}

const computeFence = (texts: readonly string[]): string => {
  let maxBackticks = 0
  for (const text of texts) {
    const matches = text.match(/`+/g)
    if (!matches) continue
    for (const run of matches) {
      if (run.length > maxBackticks) maxBackticks = run.length
    }
  }
  return '`'.repeat(Math.max(3, maxBackticks + 1))
}

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const sortAnnotations = (items: readonly ReviewAnnotation[]): ReviewAnnotation[] =>
  [...items].sort((left, right) => {
    const leftOrphaned = left.anchorState === 'orphaned' ? 1 : 0
    const rightOrphaned = right.anchorState === 'orphaned' ? 1 : 0
    if (leftOrphaned !== rightOrphaned) return leftOrphaned - rightOrphaned
    const leftLine = leftOrphaned ? left.lastKnownStartLine : left.anchor.startLine
    const rightLine = rightOrphaned ? right.lastKnownStartLine : right.anchor.startLine
    if (leftLine !== rightLine) return leftLine - rightLine
    if (left.anchor.endLine !== right.anchor.endLine) return left.anchor.endLine - right.anchor.endLine
    return left.createdAt - right.createdAt
  })

const orphanedMarker = (annotation: ReviewAnnotation): string => {
  const start = annotation.lastKnownStartLine || annotation.anchor.startLine
  const end = annotation.lastKnownEndLine || annotation.anchor.endLine
  const range = end > start ? `L${start}-L${end}` : `L${start}`
  return `[orphaned · previously ${range}]`
}

const buildMarkdownPrompt = (
  items: readonly ReviewAnnotation[],
  fileLabel: string,
  language: ReviewPromptLanguage
): string => {
  const fence = computeFence(items.map((item) => item.anchor.quote))
  const header =
    language === 'zh-CN'
      ? `请根据以下针对 \`${fileLabel}\` 的文档批注进行修改：`
      : `Please revise \`${fileLabel}\` according to the following review annotations:`

  const sections = items.map((item, idx) => {
    const isOrphaned = item.anchorState === 'orphaned'
    const ref = isOrphaned
      ? `${fileLabel} ${orphanedMarker(item)}`
      : formatPathLineRef(fileLabel, item.anchor.startLine, item.anchor.endLine)
    const statusLabel = item.status === 'resolved' ? ' (resolved)' : ''
    const heading = `### ${idx + 1}. \`${ref}\`${statusLabel}`
    const quoteBlock = `${fence}markdown\n${item.anchor.quote}\n${fence}`
    const commentPrefix = language === 'zh-CN' ? '**批注**：' : '**Comment**: '
    return `${heading}\n${quoteBlock}\n${commentPrefix}${item.comment}`
  })

  return `${header}\n\n${sections.join('\n\n')}`
}

const buildXmlPrompt = (
  items: readonly ReviewAnnotation[],
  fileLabel: string,
  language: ReviewPromptLanguage
): string => {
  const nodes = items.map((item) => {
    const isOrphaned = item.anchorState === 'orphaned'
    const ref = isOrphaned
      ? fileLabel
      : formatPathLineRef(fileLabel, item.anchor.startLine, item.anchor.endLine)
    const orphanedAttr = isOrphaned
      ? ` orphaned_label="${escapeXml(orphanedMarker(item))}"`
      : ''
    return [
      `  <annotation id="${escapeXml(item.id)}" status="${escapeXml(item.status)}" anchor_state="${escapeXml(item.anchorState)}" ref="${escapeXml(ref)}"${orphanedAttr}>`,
      `    <quote>${escapeXml(item.anchor.quote)}</quote>`,
      `    <comment>${escapeXml(item.comment)}</comment>`,
      '  </annotation>'
    ].join('\n')
  })

  return [
    `<review_annotations file="${escapeXml(fileLabel)}" language="${escapeXml(language)}">`,
    ...nodes,
    '</review_annotations>'
  ].join('\n')
}

export const buildReviewPrompt = (
  annotations: readonly ReviewAnnotation[],
  options: ReviewPromptOptions = {}
): ReviewPromptBuildResult => {
  const format: ReviewPromptFormat = options.format === 'xml' ? 'xml' : 'markdown'
  const language: ReviewPromptLanguage = options.language === 'zh-CN' ? 'zh-CN' : 'en'
  const includeResolved = options.includeResolved === true
  const includeOrphaned = options.includeOrphaned !== false

  let skippedResolvedCount = 0
  const filtered: ReviewAnnotation[] = []
  for (const annotation of annotations) {
    if (!includeResolved && annotation.status === 'resolved') {
      skippedResolvedCount += 1
      continue
    }
    if (!includeOrphaned && annotation.anchorState === 'orphaned') {
      continue
    }
    filtered.push(annotation)
  }

  if (filtered.length === 0) {
    return {
      prompt: '',
      includedCount: 0,
      skippedResolvedCount,
      orphanedCount: 0,
      format,
      language
    }
  }

  const ordered = sortAnnotations(filtered)
  const fileLabel = toSafeDisplayPath(options)
  const orphanedCount = ordered.filter((item) => item.anchorState === 'orphaned').length
  const prompt =
    format === 'xml'
      ? buildXmlPrompt(ordered, fileLabel, language)
      : buildMarkdownPrompt(ordered, fileLabel, language)

  return {
    prompt,
    includedCount: ordered.length,
    skippedResolvedCount,
    orphanedCount,
    format,
    language
  }
}
