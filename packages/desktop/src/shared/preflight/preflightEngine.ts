import {
  PREFLIGHT_BASE64_THRESHOLD_BYTES,
  type PreflightIssue,
  type PreflightLocalTargetCheckRequest,
  type PreflightLocalTargetCheckResult,
  type PreflightReport
} from '../types/preflight'

export { PREFLIGHT_BASE64_THRESHOLD_BYTES }

export interface AnalyzePreflightOptions {
  localTargetExists?: PreflightLocalTargetCheckResult
  now?: number
}

const EXTERNAL_SCHEME_RE = /^(?:https?:|mailto:|tel:|data:|blob:|javascript:|vscode:)/i
const BASE64_DATA_URL_RE = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=\s]+)$/i

const stripInlineCodeSpans = (line: string): string =>
  line.replace(/(`+)([^`]*?)\1/g, (full) => ' '.repeat(full.length))

const parseLinkDestination = (raw: string): string => {
  let trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('<')) {
    const closeAngle = trimmed.indexOf('>')
    if (closeAngle > 0) {
      trimmed = trimmed.slice(1, closeAngle).trim()
    }
  } else {
    const wsMatch = trimmed.match(/^(\S+)(?:\s+["'(].*)?$/)
    if (wsMatch) trimmed = wsMatch[1] ?? ''
  }
  return trimmed
}

const normalizeLocalTargetPath = (dest: string): string | null => {
  const cleaned = parseLinkDestination(dest)
  if (!cleaned || cleaned.startsWith('#') || EXTERNAL_SCHEME_RE.test(cleaned)) {
    return null
  }
  const withoutHash = cleaned.split('#')[0] ?? ''
  const withoutQuery = withoutHash.split('?')[0] ?? ''
  const trimmed = withoutQuery.trim()
  return trimmed || null
}

const estimateBase64Bytes = (base64Payload: string): number => {
  const compact = base64Payload.replace(/\s+/g, '')
  if (!compact) return 0
  let padding = 0
  if (compact.endsWith('==')) padding = 2
  else if (compact.endsWith('=')) padding = 1
  return Math.max(0, Math.floor((compact.length * 3) / 4) - padding)
}

const findClosingFrontmatterLine = (lines: readonly string[]): number => {
  if (lines.length < 3 || lines[0]?.trim() !== '---') return -1
  for (let i = 1; i < lines.length; i += 1) {
    const t = lines[i]?.trim()
    if (t === '---' || t === '...') return i
  }
  return -1
}

export const toPlainPreflightTargetRequest = (
  request: PreflightLocalTargetCheckRequest
): PreflightLocalTargetCheckRequest => ({
  baseFilePath: request.baseFilePath ? String(request.baseFilePath) : null,
  workspaceRoot: request.workspaceRoot ? String(request.workspaceRoot) : null,
  targets: Array.isArray(request.targets) ? Array.from(request.targets, (t) => String(t)) : []
})

export const extractLocalTargetPaths = (markdown: string): string[] => {
  const report = analyzeMarkdownPreflight(markdown)
  return report.localTargets
}

export const analyzeMarkdownPreflight = (
  markdown: string,
  options: AnalyzePreflightOptions = {}
): PreflightReport => {
  const normalized = (markdown ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const existsMap = options.localTargetExists ?? {}
  const now = options.now ?? Date.now()

  const issues: PreflightIssue[] = []
  const localTargetsSet = new Set<string>()

  const frontmatterEnd = findClosingFrontmatterLine(lines)
  const startIdx = frontmatterEnd > 0 ? frontmatterEnd + 1 : 0

  let activeFence: { char: '`' | '~'; len: number; line: number } | null = null
  let openMathLine: number | null = null
  let prevHeadingLevel = 0
  let consecutiveBlankLines = 0
  let blankRunStartLine = 0
  const activeListMarkers = new Map<number, '-' | '*' | '+'>()
  let issueSeq = 0

  const nextId = (ruleId: string, line: number): string => {
    issueSeq += 1
    return `${ruleId}:${line}:${issueSeq}`
  }

  const flushBlankLineRun = (): void => {
    if (consecutiveBlankLines >= 3) {
      issues.push({
        id: nextId('excessive-blank-lines', blankRunStartLine),
        severity: 'warning',
        ruleId: 'excessive-blank-lines',
        line: blankRunStartLine,
        blankLineCount: consecutiveBlankLines,
        fixable: true
      })
    }
    consecutiveBlankLines = 0
    blankRunStartLine = 0
  }

  for (let idx = startIdx; idx < lines.length; idx += 1) {
    const rawLine = lines[idx] ?? ''
    const lineNo = idx + 1

    const fenceOpenMatch = rawLine.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (activeFence === null && fenceOpenMatch) {
      flushBlankLineRun()
      activeListMarkers.clear()
      const marker = fenceOpenMatch[1] ?? '```'
      const char = (marker[0] === '~' ? '~' : '`') as '`' | '~'
      activeFence = { char, len: marker.length, line: lineNo }
      continue
    }

    if (activeFence !== null) {
      const trimmed = rawLine.trim()
      if (
        trimmed.startsWith(activeFence.char.repeat(activeFence.len)) &&
        trimmed.replace(new RegExp(`^\\${activeFence.char}+`), '').trim() === ''
      ) {
        activeFence = null
      }
      continue
    }

    const trimmedLine = rawLine.trim()
    if (trimmedLine.startsWith('$$')) {
      flushBlankLineRun()
      activeListMarkers.clear()
      const isSingleLineMath = trimmedLine.length > 2 && trimmedLine.endsWith('$$')
      if (!isSingleLineMath) {
        if (openMathLine === null) {
          openMathLine = lineNo
        } else {
          openMathLine = null
        }
      }
      continue
    }
    if (openMathLine !== null) {
      continue
    }

    // Track excessive consecutive blank lines (>= 3) & trailing whitespace (BL-079)
    if (trimmedLine === '') {
      if (consecutiveBlankLines === 0) {
        blankRunStartLine = lineNo
      }
      consecutiveBlankLines += 1
      if (/[ \t]+$/.test(rawLine)) {
        issues.push({
          id: nextId('trailing-whitespace', lineNo),
          severity: 'warning',
          ruleId: 'trailing-whitespace',
          line: lineNo,
          fixable: true
        })
      }
      continue
    }

    flushBlankLineRun()

    if (/[ \t]+$/.test(rawLine)) {
      issues.push({
        id: nextId('trailing-whitespace', lineNo),
        severity: 'warning',
        ruleId: 'trailing-whitespace',
        line: lineNo,
        fixable: true
      })
    }

    // Mixed unordered list markers at same indentation level (BL-079)
    const listMatch = rawLine.match(/^(\s*)([-*+])(\s+)\S/)
    if (listMatch) {
      const indentLen = (listMatch[1] ?? '').length
      const marker = listMatch[2] as '-' | '*' | '+'
      // Reset deeper nested markers when returning to a shallower indent
      for (const depth of Array.from(activeListMarkers.keys())) {
        if (depth > indentLen) activeListMarkers.delete(depth)
      }
      const expectedMarker = activeListMarkers.get(indentLen)
      if (!expectedMarker) {
        activeListMarkers.set(indentLen, marker)
      } else if (expectedMarker !== marker) {
        issues.push({
          id: nextId('mixed-list-markers', lineNo),
          severity: 'warning',
          ruleId: 'mixed-list-markers',
          line: lineNo,
          fixable: true,
          listFixMeta: {
            expectedMarker,
            actualMarker: marker
          }
        })
      }
    } else if (!/^\s+\S/.test(rawLine)) {
      activeListMarkers.clear()
    }

    const lineWithoutInlineCode = stripInlineCodeSpans(rawLine)

    // 1. Heading hierarchy jump (outside code/math)
    const headingMatch = lineWithoutInlineCode.match(/^\s{0,3}(#{1,6})\s+\S/)
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 1
      if (prevHeadingLevel > 0 && level > prevHeadingLevel + 1) {
        issues.push({
          id: nextId('heading-level-skip', lineNo),
          severity: 'warning',
          ruleId: 'heading-level-skip',
          line: lineNo,
          fixable: true,
          fixMeta: {
            prevLevel: prevHeadingLevel,
            currentLevel: level,
            suggestedLevel: prevHeadingLevel + 1
          }
        })
      }
      prevHeadingLevel = level
    }

    // 2. Markdown images: ![alt](target)
    const mdImageRe = /!\[[^\]]*\]\(([^)\n]*)\)/g
    let match: RegExpExecArray | null
    while ((match = mdImageRe.exec(lineWithoutInlineCode)) !== null) {
      const dest = parseLinkDestination(match[1] ?? '')
      const b64Match = dest.match(BASE64_DATA_URL_RE)
      if (b64Match) {
        const bytes = estimateBase64Bytes(b64Match[1] ?? '')
        if (bytes > PREFLIGHT_BASE64_THRESHOLD_BYTES) {
          issues.push({
            id: nextId('oversized-base64-image', lineNo),
            severity: 'warning',
            ruleId: 'oversized-base64-image',
            line: lineNo,
            sizeKb: Math.round(bytes / 1024),
            fixable: false
          })
        }
        continue
      }
      const localTarget = normalizeLocalTargetPath(dest)
      if (localTarget) {
        localTargetsSet.add(localTarget)
        if (existsMap[localTarget] === false) {
          issues.push({
            id: nextId('missing-local-image', lineNo),
            severity: 'error',
            ruleId: 'missing-local-image',
            line: lineNo,
            target: localTarget,
            fixable: false
          })
        }
      }
    }

    // 3. HTML <img src="...">
    const htmlImgRe = /<img\b[^>]*\bsrc\s*=\s*["']([^"']*)["'][^>]*>/gi
    while ((match = htmlImgRe.exec(lineWithoutInlineCode)) !== null) {
      const dest = (match[1] ?? '').trim()
      const b64Match = dest.match(BASE64_DATA_URL_RE)
      if (b64Match) {
        const bytes = estimateBase64Bytes(b64Match[1] ?? '')
        if (bytes > PREFLIGHT_BASE64_THRESHOLD_BYTES) {
          issues.push({
            id: nextId('oversized-base64-image', lineNo),
            severity: 'warning',
            ruleId: 'oversized-base64-image',
            line: lineNo,
            sizeKb: Math.round(bytes / 1024),
            fixable: false
          })
        }
        continue
      }
      const localTarget = normalizeLocalTargetPath(dest)
      if (localTarget) {
        localTargetsSet.add(localTarget)
        if (existsMap[localTarget] === false) {
          issues.push({
            id: nextId('missing-local-image', lineNo),
            severity: 'error',
            ruleId: 'missing-local-image',
            line: lineNo,
            target: localTarget,
            fixable: false
          })
        }
      }
    }

    // 4. Markdown links: [text](target) skipping images (![...])
    const mdLinkRe = /(^|[^!])\[([^\]]*)\]\(([^)\n]*)\)/g
    while ((match = mdLinkRe.exec(lineWithoutInlineCode)) !== null) {
      const text = match[2] ?? ''
      const rawDest = match[3] ?? ''
      const dest = parseLinkDestination(rawDest)

      if (dest === '' || dest === '#') {
        issues.push({
          id: nextId('empty-link-target', lineNo),
          severity: 'warning',
          ruleId: 'empty-link-target',
          line: lineNo,
          target: dest,
          linkText: text,
          fixable: true
        })
        continue
      }

      const localTarget = normalizeLocalTargetPath(dest)
      if (localTarget) {
        localTargetsSet.add(localTarget)
        if (existsMap[localTarget] === false) {
          issues.push({
            id: nextId('broken-local-link', lineNo),
            severity: 'error',
            ruleId: 'broken-local-link',
            line: lineNo,
            target: localTarget,
            linkText: text,
            fixable: false
          })
        }
      }
    }

    // 5. HTML <a href=""> / <a href="#">
    const htmlEmptyLinkRe = /<a\b[^>]*\bhref\s*=\s*["']\s*(?:#|)\s*["'][^>]*>/gi
    while (htmlEmptyLinkRe.exec(lineWithoutInlineCode) !== null) {
      issues.push({
        id: nextId('empty-link-target', lineNo),
        severity: 'warning',
        ruleId: 'empty-link-target',
        line: lineNo,
        target: '',
        fixable: false
      })
    }
  }

  flushBlankLineRun()

  if (activeFence !== null) {
    issues.push({
      id: nextId('unclosed-code-fence', activeFence.line),
      severity: 'error',
      ruleId: 'unclosed-code-fence',
      line: activeFence.line,
      fixable: false
    })
  }

  if (openMathLine !== null) {
    issues.push({
      id: nextId('unclosed-math-block', openMathLine),
      severity: 'error',
      ruleId: 'unclosed-math-block',
      line: openMathLine,
      fixable: false
    })
  }

  const errors = issues.filter((i) => i.severity === 'error').sort((a, b) => a.line - b.line)
  const warnings = issues.filter((i) => i.severity === 'warning').sort((a, b) => a.line - b.line)

  return {
    errors,
    warnings,
    issues: [...errors, ...warnings],
    localTargets: Array.from(localTargetsSet),
    checkedAt: now
  }
}

export const applyPreflightQuickFix = (markdown: string, issue: PreflightIssue): string => {
  if (!issue.fixable) return markdown
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const lineIdx = issue.line - 1
  if (lineIdx < 0 || lineIdx >= lines.length) return markdown

  const lineText = lines[lineIdx] ?? ''
  if (issue.ruleId === 'heading-level-skip' && issue.fixMeta) {
    const nextHashes = '#'.repeat(Math.max(1, Math.min(6, issue.fixMeta.suggestedLevel)))
    lines[lineIdx] = lineText.replace(/^(\s{0,3})#{1,6}(\s+)/, `$1${nextHashes}$2`)
    return lines.join(eol)
  }

  if (issue.ruleId === 'empty-link-target') {
    lines[lineIdx] = lineText.replace(
      /(^|[^!])\[([^\]]*)\]\(\s*#?\s*\)/g,
      (_full, prefix: string, label: string) => `${prefix}${label.trim() ? label : ''}`
    )
    return lines.join(eol)
  }

  if (issue.ruleId === 'trailing-whitespace') {
    lines[lineIdx] = lineText.replace(/[ \t]+$/, '')
    return lines.join(eol)
  }

  if (issue.ruleId === 'mixed-list-markers' && issue.listFixMeta) {
    const marker = issue.listFixMeta.expectedMarker
    lines[lineIdx] = lineText.replace(/^(\s*)[-*+](\s+)/, `$1${marker}$2`)
    return lines.join(eol)
  }

  if (issue.ruleId === 'excessive-blank-lines') {
    let endIdx = lineIdx
    while (endIdx + 1 < lines.length && (lines[endIdx + 1] ?? '').trim() === '') {
      endIdx += 1
    }
    const blankCount = endIdx - lineIdx + 1
    if (blankCount >= 3) {
      lines.splice(lineIdx, blankCount, '', '')
      return lines.join(eol)
    }
  }

  return markdown
}

export const applyAllPreflightQuickFixes = (
  markdown: string,
  options: AnalyzePreflightOptions = {}
): string => {
  let current = markdown
  for (let pass = 0; pass < 100; pass += 1) {
    const report = analyzeMarkdownPreflight(current, options)
    // Apply from bottom line upward when collapsing lines so earlier line numbers stay stable
    const fixable = report.issues
      .filter((item) => item.fixable)
      .sort((a, b) => b.line - a.line)
    if (fixable.length === 0) break
    let updated = current
    for (const issue of fixable) {
      updated = applyPreflightQuickFix(updated, issue)
    }
    if (updated === current) break
    current = updated
  }
  return current
}
