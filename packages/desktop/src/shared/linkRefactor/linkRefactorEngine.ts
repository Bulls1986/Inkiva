import type {
  LinkRefactorApplyRequest,
  LinkRefactorInspectRequest,
  LinkRefactorOccurrence,
  LinkRefactorOccurrenceKind,
  LinkRefactorOpenTabInput,
  LinkRefactorPathKind
} from '../types/linkRefactor'

export interface PlanMarkdownLinkRefactorOptions {
  docPath: string
  content: string
  fromPath: string
  toPath: string
  pathKind: LinkRefactorPathKind
  caseInsensitive?: boolean
}

interface InternalEdit {
  start: number
  end: number
  replacement: string
  occurrence: LinkRefactorOccurrence
}

export interface PlanMarkdownLinkRefactorResult {
  occurrences: LinkRefactorOccurrence[]
  edits: InternalEdit[]
}

export interface ApplyMarkdownLinkRefactorResult {
  markdown: string
  updatedCount: number
  occurrences: LinkRefactorOccurrence[]
}

interface TextSpan {
  start: number
  end: number
}

const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const WINDOWS_DRIVE_RE = /^([a-zA-Z]:)(\/.*)?$/

const countPrecedingBackslashes = (line: string, index: number): number => {
  let count = 0
  let cursor = index - 1
  while (cursor >= 0 && line[cursor] === '\\') {
    count += 1
    cursor -= 1
  }
  return count
}

const isEscaped = (line: string, index: number): boolean =>
  countPrecedingBackslashes(line, index) % 2 === 1

const toPosixSlashes = (value: string): string => value.replaceAll('\\', '/')

const splitDrivePrefix = (posixPath: string): { prefix: string; rest: string } => {
  const driveMatch = WINDOWS_DRIVE_RE.exec(posixPath)
  if (driveMatch) {
    return {
      prefix: driveMatch[1].toLowerCase(),
      rest: driveMatch[2] || '/'
    }
  }
  if (posixPath.startsWith('/')) {
    return { prefix: '', rest: posixPath }
  }
  return { prefix: '', rest: '/' + posixPath }
}

const normalizePosixPath = (inputPath: string): string => {
  const cleaned = toPosixSlashes(inputPath)
  const { prefix, rest } = splitDrivePrefix(cleaned)
  const parts = rest.split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (stack.length > 0) stack.pop()
      continue
    }
    stack.push(part)
  }
  return `${prefix}/${stack.join('/')}`
}

const posixDirname = (normalizedPath: string): string => {
  const { prefix, rest } = splitDrivePrefix(normalizedPath)
  const idx = rest.lastIndexOf('/')
  if (idx <= 0) return `${prefix}/`
  return `${prefix}${rest.slice(0, idx)}`
}

const posixResolve = (baseDir: string, relativeRef: string): string => {
  const cleanedRef = toPosixSlashes(relativeRef)
  return normalizePosixPath(`${baseDir}/${cleanedRef}`)
}

const posixRelative = (fromDir: string, toTarget: string): string => {
  const fromNorm = normalizePosixPath(fromDir)
  const toNorm = normalizePosixPath(toTarget)
  const fromSplit = splitDrivePrefix(fromNorm)
  const toSplit = splitDrivePrefix(toNorm)
  if (fromSplit.prefix !== toSplit.prefix) {
    return toNorm
  }
  const fromParts = fromSplit.rest.split('/').filter(Boolean)
  const toParts = toSplit.rest.split('/').filter(Boolean)
  let common = 0
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1
  }
  const ups = Array.from({ length: fromParts.length - common }, () => '..')
  const downs = toParts.slice(common)
  const joined = [...ups, ...downs].join('/')
  return joined || '.'
}

const normalizeForCompare = (value: string, caseInsensitive: boolean): string =>
  caseInsensitive ? value.toLowerCase() : value

const collectInlineCodeAndMathSpans = (line: string): TextSpan[] => {
  const spans: TextSpan[] = []
  let i = 0
  while (i < line.length) {
    if (line[i] === '`' && !isEscaped(line, i)) {
      let tickCount = 1
      while (i + tickCount < line.length && line[i + tickCount] === '`') {
        tickCount += 1
      }
      const marker = '`'.repeat(tickCount)
      let searchFrom = i + tickCount
      let closeIdx = -1
      while (searchFrom < line.length) {
        const idx = line.indexOf(marker, searchFrom)
        if (idx === -1) break
        const beforeOk = idx === 0 || line[idx - 1] !== '`'
        const afterOk = idx + tickCount >= line.length || line[idx + tickCount] !== '`'
        if (beforeOk && afterOk) {
          closeIdx = idx + tickCount
          break
        }
        searchFrom = idx + 1
      }
      if (closeIdx !== -1) {
        spans.push({ start: i, end: closeIdx })
        i = closeIdx
        continue
      }
      i += tickCount
      continue
    }

    if (
      line[i] === '$' &&
      line[i + 1] === '$' &&
      !isEscaped(line, i)
    ) {
      let searchFrom = i + 2
      while (searchFrom < line.length) {
        const closeIdx = line.indexOf('$$', searchFrom)
        if (closeIdx === -1) break
        if (!isEscaped(line, closeIdx)) {
          spans.push({ start: i, end: closeIdx + 2 })
          i = closeIdx + 2
          searchFrom = -1
          break
        }
        searchFrom = closeIdx + 2
      }
      if (searchFrom === -1) continue
    }

    i += 1
  }
  return spans
}

const isInsideSpans = (index: number, spans: readonly TextSpan[]): boolean => {
  for (const span of spans) {
    if (index >= span.start && index < span.end) return true
  }
  return false
}

const isExternalOrNonRelative = (rawDest: string): boolean => {
  const trimmed = rawDest.trim()
  if (!trimmed) return true
  if (trimmed.startsWith('#')) return true
  if (trimmed.startsWith('//')) return true
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) return true
  if (WINDOWS_DRIVE_RE.test(toPosixSlashes(trimmed))) return true
  if (URL_SCHEME_RE.test(trimmed)) return true
  return false
}

const splitDestinationSuffix = (rawDest: string): { targetPart: string; suffix: string } => {
  const qIdx = rawDest.indexOf('?')
  const hIdx = rawDest.indexOf('#')
  const splitAt =
    qIdx !== -1 && hIdx !== -1 ? Math.min(qIdx, hIdx) : Math.max(qIdx, hIdx)
  if (splitAt === -1) {
    return { targetPart: rawDest, suffix: '' }
  }
  return {
    targetPart: rawDest.slice(0, splitAt),
    suffix: rawDest.slice(splitAt)
  }
}

const safeDecodeUriComponent = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const computeUpdatedDestination = (input: {
  rawDestination: string
  docDirPosix: string
  fromPosix: string
  toPosix: string
  pathKind: LinkRefactorPathKind
  caseInsensitive: boolean
}): { nextDestination: string; rawTargetPath: string; nextTargetPath: string } | null => {
  if (isExternalOrNonRelative(input.rawDestination)) return null
  const { targetPart, suffix } = splitDestinationSuffix(input.rawDestination)
  if (!targetPart) return null

  const hadPercentSpace = targetPart.includes('%20')
  const normalizedInput = toPosixSlashes(targetPart)
  const hadDotSlash = normalizedInput.startsWith('./')
  const decodedTarget = safeDecodeUriComponent(normalizedInput)
  const resolved = posixResolve(input.docDirPosix, decodedTarget)

  const cmpResolved = normalizeForCompare(resolved, input.caseInsensitive)
  const cmpFrom = normalizeForCompare(input.fromPosix, input.caseInsensitive)

  let nextAbsTarget: string | null = null
  if (input.pathKind === 'file') {
    if (cmpResolved === cmpFrom) {
      nextAbsTarget = input.toPosix
    }
  } else {
    if (cmpResolved === cmpFrom || cmpResolved.startsWith(`${cmpFrom}/`)) {
      const tail = resolved.slice(input.fromPosix.length)
      nextAbsTarget = `${input.toPosix}${tail}`
    }
  }

  if (!nextAbsTarget) return null

  let rel = posixRelative(input.docDirPosix, nextAbsTarget)
  if (hadDotSlash && !rel.startsWith('../') && !rel.startsWith('./') && rel !== '.') {
    rel = `./${rel}`
  }
  if (hadPercentSpace) {
    rel = rel.replaceAll(' ', '%20')
  }

  const nextDestination = `${rel}${suffix}`
  if (nextDestination === input.rawDestination) return null

  return {
    nextDestination,
    rawTargetPath: targetPart,
    nextTargetPath: rel
  }
}

const findMatchingBracketClose = (
  line: string,
  openIdx: number,
  excludedSpans: readonly TextSpan[]
): number => {
  let depth = 1
  let i = openIdx + 1
  while (i < line.length) {
    if (isInsideSpans(i, excludedSpans)) {
      i += 1
      continue
    }
    const ch = line[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '[') {
      depth += 1
    } else if (ch === ']') {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return -1
}

const parseParenthesizedDestination = (
  line: string,
  openParenIdx: number
): {
  destStart: number
  destEnd: number
  rawDestination: string
  closeParenIdx: number
} | null => {
  let i = openParenIdx + 1
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
    i += 1
  }
  if (i >= line.length) return null

  let destStart: number
  let destEnd: number
  let rawDestination: string

  if (line[i] === '<') {
    destStart = i + 1
    let cursor = destStart
    let foundClose = false
    while (cursor < line.length) {
      if (line[cursor] === '\\') {
        cursor += 2
        continue
      }
      if (line[cursor] === '>') {
        foundClose = true
        break
      }
      if (line[cursor] === '<') return null
      cursor += 1
    }
    if (!foundClose) return null
    destEnd = cursor
    rawDestination = line.slice(destStart, destEnd)
    i = cursor + 1
  } else {
    destStart = i
    let parenBalance = 0
    while (i < line.length) {
      const ch = line[i]
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === ' ' || ch === '\t') break
      if (ch === '(') {
        parenBalance += 1
      } else if (ch === ')') {
        if (parenBalance === 0) break
        parenBalance -= 1
      }
      i += 1
    }
    if (parenBalance !== 0) return null
    destEnd = i
    rawDestination = line.slice(destStart, destEnd)
  }

  if (!rawDestination) return null

  // Validate remaining whitespace + optional title until closing ')'
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
    i += 1
  }
  if (i < line.length && line[i] !== ')') {
    const quoteChar = line[i]
    if (quoteChar === '"' || quoteChar === "'" || quoteChar === '(') {
      const closeQuote = quoteChar === '(' ? ')' : quoteChar
      i += 1
      let closed = false
      while (i < line.length) {
        if (line[i] === '\\') {
          i += 2
          continue
        }
        if (line[i] === closeQuote) {
          closed = true
          i += 1
          break
        }
        i += 1
      }
      if (!closed) return null
      while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
        i += 1
      }
    }
  }

  if (i >= line.length || line[i] !== ')') return null
  return {
    destStart,
    destEnd,
    rawDestination,
    closeParenIdx: i
  }
}

export const planMarkdownLinkRefactorForContent = (
  options: PlanMarkdownLinkRefactorOptions
): PlanMarkdownLinkRefactorResult => {
  const caseInsensitive =
    options.caseInsensitive ?? (typeof process !== 'undefined' && process.platform === 'win32')
  const docNorm = normalizePosixPath(options.docPath)
  const docDirPosix = posixDirname(docNorm)
  const fromPosix = normalizePosixPath(options.fromPath)
  const toPosix = normalizePosixPath(options.toPath)

  const occurrences: LinkRefactorOccurrence[] = []
  const edits: InternalEdit[] = []

  const content = options.content
  let lineStart = 0
  let lineNumber = 1
  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let inMathBlock = false

  while (lineStart <= content.length) {
    const lfIdx = content.indexOf('\n', lineStart)
    const lineEndWithCr = lfIdx === -1 ? content.length : lfIdx
    const lineEnd =
      lineEndWithCr > lineStart && content[lineEndWithCr - 1] === '\r'
        ? lineEndWithCr - 1
        : lineEndWithCr
    const rawLine = content.slice(lineStart, lineEnd)
    const trimmed = (lineNumber === 1 ? rawLine.replace(/^\uFEFF/, '') : rawLine).trim()

    if (activeFenceChar) {
      const closeFenceRe = activeFenceChar === '`' ? /^`{3,}\s*$/ : /^~{3,}\s*$/
      if (closeFenceRe.test(trimmed)) {
        const markerLen = trimmed.replace(/\s+$/, '').length
        if (markerLen >= activeFenceLen) {
          activeFenceChar = null
          activeFenceLen = 0
        }
      }
    } else if (inMathBlock) {
      if (/^\$\$\s*$/.test(trimmed)) {
        inMathBlock = false
      }
    } else {
      const openFenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
      if (openFenceMatch) {
        const marker = openFenceMatch[1]
        const info = openFenceMatch[2]
        const fenceChar = marker[0] as '`' | '~'
        if (fenceChar === '~' || !info.includes('`')) {
          activeFenceChar = fenceChar
          activeFenceLen = marker.length
          if (lfIdx === -1) break
          lineStart = lfIdx + 1
          lineNumber += 1
          continue
        }
      }
      if (/^\$\$\s*$/.test(trimmed)) {
        inMathBlock = true
        if (lfIdx === -1) break
        lineStart = lfIdx + 1
        lineNumber += 1
        continue
      }

      const excludedSpans = collectInlineCodeAndMathSpans(rawLine)
      const matchedPositions = new Set<number>()

      // 1. Markdown links and images
      let idx = 0
      while (idx < rawLine.length) {
        if (isInsideSpans(idx, excludedSpans)) {
          idx += 1
          continue
        }
        if (rawLine[idx] === '[' && !isEscaped(rawLine, idx)) {
          const isImage = idx > 0 && rawLine[idx - 1] === '!' && !isEscaped(rawLine, idx - 1)
          const closeBracket = findMatchingBracketClose(rawLine, idx, excludedSpans)
          if (closeBracket !== -1 && rawLine[closeBracket + 1] === '(') {
            const parsed = parseParenthesizedDestination(rawLine, closeBracket + 1)
            if (parsed) {
              const computed = computeUpdatedDestination({
                rawDestination: parsed.rawDestination,
                docDirPosix,
                fromPosix,
                toPosix,
                pathKind: options.pathKind,
                caseInsensitive
              })
              if (computed) {
                const absStart = lineStart + parsed.destStart
                const absEnd = lineStart + parsed.destEnd
                if (!matchedPositions.has(absStart)) {
                  matchedPositions.add(absStart)
                  const kind: LinkRefactorOccurrenceKind = isImage ? 'image' : 'link'
                  const occ: LinkRefactorOccurrence = {
                    line: lineNumber,
                    kind,
                    rawDestination: parsed.rawDestination,
                    nextDestination: computed.nextDestination,
                    rawTargetPath: computed.rawTargetPath,
                    nextTargetPath: computed.nextTargetPath
                  }
                  occurrences.push(occ)
                  edits.push({
                    start: absStart,
                    end: absEnd,
                    replacement: computed.nextDestination,
                    occurrence: occ
                  })
                }
              }
              idx = parsed.closeParenIdx + 1
              continue
            }
          }
        }
        idx += 1
      }

      // 2. HTML <img> / <a> tags
      const htmlTagRe = /<(img|a)\b([^>]*)>/gi
      let tagMatch: RegExpExecArray | null
      while ((tagMatch = htmlTagRe.exec(rawLine)) !== null) {
        const tagOffset = tagMatch.index
        if (isInsideSpans(tagOffset, excludedSpans)) continue
        const tagName = tagMatch[1].toLowerCase()
        const attrs = tagMatch[2]
        const attrsStart = tagOffset + 1 + tagMatch[1].length
        const attrRe = /\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
        let attrMatch: RegExpExecArray | null
        while ((attrMatch = attrRe.exec(attrs)) !== null) {
          const attrName = attrMatch[1].toLowerCase()
          if (tagName === 'img' && attrName !== 'src') continue
          if (tagName === 'a' && attrName !== 'href') continue
          const rawDestination = attrMatch[2] ?? attrMatch[3] ?? ''
          const fullAttr = attrMatch[0]
          const quoteIdx = fullAttr.search(/["']/)
          if (quoteIdx === -1) continue
          const valRelStart = attrMatch.index + quoteIdx + 1
          const absStart = lineStart + attrsStart + valRelStart
          const absEnd = absStart + rawDestination.length
          if (isInsideSpans(attrsStart + valRelStart, excludedSpans)) continue

          const computed = computeUpdatedDestination({
            rawDestination,
            docDirPosix,
            fromPosix,
            toPosix,
            pathKind: options.pathKind,
            caseInsensitive
          })
          if (computed && !matchedPositions.has(absStart)) {
            matchedPositions.add(absStart)
            const kind: LinkRefactorOccurrenceKind = tagName === 'img' ? 'html-image' : 'html-link'
            const occ: LinkRefactorOccurrence = {
              line: lineNumber,
              kind,
              rawDestination,
              nextDestination: computed.nextDestination,
              rawTargetPath: computed.rawTargetPath,
              nextTargetPath: computed.nextTargetPath
            }
            occurrences.push(occ)
            edits.push({
              start: absStart,
              end: absEnd,
              replacement: computed.nextDestination,
              occurrence: occ
            })
          }
        }
      }
    }

    if (lfIdx === -1) break
    lineStart = lfIdx + 1
    lineNumber += 1
  }

  return { occurrences, edits }
}

export const applyMarkdownLinkRefactorEdits = (
  options: PlanMarkdownLinkRefactorOptions
): ApplyMarkdownLinkRefactorResult => {
  const { occurrences, edits } = planMarkdownLinkRefactorForContent(options)
  if (edits.length === 0) {
    return {
      markdown: options.content,
      updatedCount: 0,
      occurrences: []
    }
  }

  const sorted = [...edits].sort((a, b) => b.start - a.start)
  let nextMarkdown = options.content
  for (const edit of sorted) {
    nextMarkdown =
      nextMarkdown.slice(0, edit.start) + edit.replacement + nextMarkdown.slice(edit.end)
  }

  return {
    markdown: nextMarkdown,
    updatedCount: occurrences.length,
    occurrences
  }
}

const toPlainOpenTabs = (
  tabs?: readonly LinkRefactorOpenTabInput[]
): LinkRefactorOpenTabInput[] | undefined => {
  if (!Array.isArray(tabs) || tabs.length === 0) return undefined
  return tabs.map((tab) => ({
    id: String(tab.id),
    pathname: String(tab.pathname),
    markdown: String(tab.markdown),
    isSaved: Boolean(tab.isSaved)
  }))
}

export const toPlainLinkRefactorInspectRequest = (
  request: LinkRefactorInspectRequest
): LinkRefactorInspectRequest => ({
  workspaceRoot: String(request.workspaceRoot),
  fromPath: String(request.fromPath),
  toPath: String(request.toPath),
  pathKind: request.pathKind === 'directory' ? 'directory' : 'file',
  openTabs: toPlainOpenTabs(request.openTabs)
})

export const toPlainLinkRefactorApplyRequest = (
  request: LinkRefactorApplyRequest
): LinkRefactorApplyRequest => ({
  workspaceRoot: String(request.workspaceRoot),
  fromPath: String(request.fromPath),
  toPath: String(request.toPath),
  pathKind: request.pathKind === 'directory' ? 'directory' : 'file',
  selectedFilePaths: Array.isArray(request.selectedFilePaths)
    ? request.selectedFilePaths.map((p) => String(p))
    : [],
  openTabs: toPlainOpenTabs(request.openTabs)
})
