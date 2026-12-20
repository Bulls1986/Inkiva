import { BlockKind, createPastePreprocessor } from '@inkiva/inkivaya'

export interface WordCountOptions {
  excludeFrontmatter?: boolean
}

export interface WordCountResult {
  word: number
  paragraph: number
  character: number
  all: number
}

export interface FootnoteRenumberMapping {
  from: string
  to: string
}

export interface FootnoteRenumberResult {
  markdown: string
  changed: boolean
  mapping: FootnoteRenumberMapping[]
}

export interface MarkdownWysiwygSafetyOptions {
  footnote?: boolean
  frontMatter?: boolean
  isGitlabCompatibilityEnabled?: boolean
  math?: boolean
  trimUnnecessaryCodeBlockEmptyLines?: boolean
}

const UNESCAPE_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&#39;': '\'',
  '&quot;': '"'
}

export function unescapeHTML(str: string): string {
  return str.replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, (tag) => UNESCAPE_MAP[tag] ?? tag)
}

const CLOSED_YAML_FRONTMATTER_REG = /^\uFEFF?---[ \t]*(?:\r?\n[\s\S]*?)?\r?\n---[ \t]*(?:\r?\n|$)/

export function stripYamlFrontmatterForWordCount(markdown: string): string {
  if (!markdown) return markdown
  const match = CLOSED_YAML_FRONTMATTER_REG.exec(markdown)
  return match ? markdown.slice(match[0].length) : markdown
}

export function wordCount(markdown: string, options: WordCountOptions = {}): WordCountResult {
  const source = options.excludeFrontmatter
    ? stripYamlFrontmatterForWordCount(markdown)
    : markdown
  const paragraph = source.split(/\n{2,}/).filter((line) => line).length
  const removedChinese = source.replace(/[\u4E00-\u9FA5]/g, '')
  const tokens = removedChinese.split(/\s+/).filter((t) => t)
  const chineseWordLength = source.length - removedChinese.length
  return {
    word: chineseWordLength + tokens.length,
    paragraph,
    character: tokens.reduce((acc, t) => acc + t.length, 0) + chineseWordLength,
    all: source.length
  }
}

const FENCE_OPEN_REG = /^ {0,3}(`{3,}|~{3,})/
const BQ_STEP_REG = /^ {0,3}> ?/
const LIST_MARKER_PREFIX_REG = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/
const FRONTMATTER_DELIM_MAP: Record<string, RegExp> = {
  '---': /^ {0,3}---[ \t]*$/,
  '+++': /^ {0,3}\+\+\+[ \t]*$/,
  ';;;': /^ {0,3};;;[ \t]*$/
}
const NUMERIC_DEF_LINE_REG = /^( {0,3})\[\^(\d+)\]:(.*)$/

interface TextReplacement {
  start: number
  end: number
  value: string
}

function stripLeadingBlockquotes(raw: string): { depth: number; bodyOffset: number; rest: string } {
  let depth = 0
  let bodyOffset = 0
  let rest = raw
  while (true) {
    const match = BQ_STEP_REG.exec(rest)
    if (!match) break
    depth += 1
    bodyOffset += match[0].length
    rest = rest.slice(match[0].length)
  }
  return { depth, bodyOffset, rest }
}

function tryMatchNestedFenceOpen(
  raw: string,
  bqDepth: number,
  bqRest: string,
  insideFootnoteDef: boolean
): { fenceChar: '`' | '~'; fenceLen: number } | null {
  let candidate = bqRest
  const listMatch = LIST_MARKER_PREFIX_REG.exec(candidate)
  if (listMatch) {
    candidate = candidate.slice(listMatch[0].length)
  } else if (bqDepth === 0) {
    if (/^ {4}/.test(raw) || /^\t/.test(raw)) {
      if (!insideFootnoteDef) return null
      candidate = raw.replace(/^ {4}|^\t/, '')
    } else if (/^ {2,3}(?:`{3,}|~{3,})/.test(raw)) {
      candidate = raw.trimStart()
    }
  }
  const fenceMatch = FENCE_OPEN_REG.exec(candidate)
  if (!fenceMatch) return null
  const fenceToken = fenceMatch[1]
  const fenceChar = fenceToken[0] as '`' | '~'
  const infoString = candidate.slice(fenceMatch[0].length)
  if (fenceChar === '`' && infoString.includes('`')) return null
  return { fenceChar, fenceLen: fenceToken.length }
}

function splitLineOffsets(markdown: string): Array<{ text: string; start: number; end: number }> {
  const lines: Array<{ text: string; start: number; end: number }> = []
  let pos = 0
  while (pos <= markdown.length) {
    const nl = markdown.indexOf('\n', pos)
    if (nl === -1) {
      lines.push({ text: markdown.slice(pos), start: pos, end: markdown.length })
      break
    }
    const lineEnd = nl > pos && markdown[nl - 1] === '\r' ? nl - 1 : nl
    lines.push({ text: markdown.slice(pos, lineEnd), start: pos, end: lineEnd })
    pos = nl + 1
    if (pos === markdown.length) break
  }
  return lines
}

function findInlineRefsInLine(lineText: string): Array<{ id: string; start: number; end: number }> {
  const refs: Array<{ id: string; start: number; end: number }> = []
  let i = 0
  while (i < lineText.length) {
    const ch = lineText[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      let tickLen = 1
      while (i + tickLen < lineText.length && lineText[i + tickLen] === '`') tickLen += 1
      let j = i + tickLen
      let closed = false
      while (j < lineText.length) {
        if (lineText[j] === '`') {
          let closeLen = 1
          while (j + closeLen < lineText.length && lineText[j + closeLen] === '`') closeLen += 1
          if (closeLen === tickLen) {
            i = j + closeLen
            closed = true
            break
          }
          j += closeLen
        } else {
          j += 1
        }
      }
      if (closed) continue
      i += tickLen
      continue
    }
    if (ch === '[' && lineText[i + 1] === '^') {
      const closeIdx = lineText.indexOf(']', i + 2)
      if (closeIdx > i + 2) {
        const candidate = lineText.slice(i + 2, closeIdx)
        if (/^\d+$/.test(candidate) && lineText[closeIdx + 1] !== ':') {
          refs.push({ id: candidate, start: i, end: closeIdx + 1 })
          i = closeIdx + 1
          continue
        }
      }
    }
    i += 1
  }
  return refs
}

function applyReplacements(source: string, edits: TextReplacement[]): string {
  if (edits.length === 0) return source
  const sorted = [...edits].sort((a, b) => a.start - b.start)
  let result = ''
  let cursor = 0
  for (const edit of sorted) {
    if (edit.start < cursor) continue
    result += source.slice(cursor, edit.start) + edit.value
    cursor = edit.end
  }
  return result + source.slice(cursor)
}

export function renumberNumericFootnotes(markdown: string): FootnoteRenumberResult {
  if (!markdown) return { markdown, changed: false, mapping: [] }
  const lines = splitLineOffsets(markdown)
  if (lines.length === 0) return { markdown, changed: false, mapping: [] }

  let lineIndex = 0
  const firstTrimmed = lines[0].text.trim()
  if (firstTrimmed in FRONTMATTER_DELIM_MAP) {
    const closeReg = FRONTMATTER_DELIM_MAP[firstTrimmed]
    for (let i = 1; i < lines.length; i++) {
      if (closeReg.test(lines[i].text)) {
        lineIndex = i + 1
        break
      }
    }
  } else if (firstTrimmed === '{') {
    for (let i = 1; i < lines.length; i++) {
      if (/^\}[ \t]*$/.test(lines[i].text.trim())) {
        lineIndex = i + 1
        break
      }
    }
  }

  const refOccurrences: Array<{ id: string; start: number; end: number }> = []
  const defOccurrences: Array<{ id: string; start: number; end: number }> = []
  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let activeFenceBqDepth = 0
  let consecutiveBlankLines = 0
  let insideFootnoteDef = false

  for (; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]
    const raw = line.text
    const { depth: bqDepth, rest: bqRest } = stripLeadingBlockquotes(raw)

    if (activeFenceChar !== null) {
      if (bqDepth < activeFenceBqDepth) {
        activeFenceChar = null
        activeFenceLen = 0
        activeFenceBqDepth = 0
      } else {
        const closeTarget = bqDepth >= activeFenceBqDepth ? bqRest.trimStart() : raw
        if (new RegExp(`^${activeFenceChar}{${activeFenceLen},}[ \\t]*$`).test(closeTarget)) {
          activeFenceChar = null
          activeFenceLen = 0
          activeFenceBqDepth = 0
        }
        continue
      }
    }

    if (raw.trim() === '') {
      consecutiveBlankLines += 1
      if (consecutiveBlankLines >= 2) insideFootnoteDef = false
      continue
    }

    const nestedFence = tryMatchNestedFenceOpen(raw, bqDepth, bqRest, insideFootnoteDef)
    if (nestedFence) {
      activeFenceChar = nestedFence.fenceChar
      activeFenceLen = nestedFence.fenceLen
      activeFenceBqDepth = bqDepth
      if (bqDepth === 0 && !insideFootnoteDef) insideFootnoteDef = false
      consecutiveBlankLines = 0
      continue
    }

    const defMatch = NUMERIC_DEF_LINE_REG.exec(raw)
    if (defMatch) {
      const indent = defMatch[1]
      const id = defMatch[2]
      defOccurrences.push({
        id,
        start: line.start + indent.length,
        end: line.start + indent.length + 3 + id.length
      })
      insideFootnoteDef = true
      consecutiveBlankLines = 0
      const bodyStartOffset = indent.length + 4 + id.length
      for (const ref of findInlineRefsInLine(defMatch[3])) {
        refOccurrences.push({
          id: ref.id,
          start: line.start + bodyStartOffset + ref.start,
          end: line.start + bodyStartOffset + ref.end
        })
      }
      continue
    }

    const hasIndentedCodeLead = /^ {4}/.test(raw) || /^\t/.test(raw)
    if (insideFootnoteDef) {
      if (consecutiveBlankLines > 0 && !hasIndentedCodeLead) insideFootnoteDef = false
      else if (consecutiveBlankLines === 0 && !/^ {2,}|\t/.test(raw)) insideFootnoteDef = false
    }

    consecutiveBlankLines = 0
    if (!insideFootnoteDef && hasIndentedCodeLead) continue

    for (const ref of findInlineRefsInLine(raw)) {
      refOccurrences.push({
        id: ref.id,
        start: line.start + ref.start,
        end: line.start + ref.end
      })
    }
  }

  const idMap = new Map<string, string>()
  const mapping: FootnoteRenumberMapping[] = []
  let counter = 0

  for (const ref of refOccurrences) {
    if (!idMap.has(ref.id)) {
      counter += 1
      const target = String(counter)
      idMap.set(ref.id, target)
      mapping.push({ from: ref.id, to: target })
    }
  }
  for (const def of defOccurrences) {
    if (!idMap.has(def.id)) {
      counter += 1
      const target = String(counter)
      idMap.set(def.id, target)
      mapping.push({ from: def.id, to: target })
    }
  }

  const edits: TextReplacement[] = []
  for (const ref of refOccurrences) {
    const mapped = idMap.get(ref.id)
    if (mapped && mapped !== ref.id) {
      edits.push({ start: ref.start, end: ref.end, value: `[^${mapped}]` })
    }
  }
  for (const def of defOccurrences) {
    const mapped = idMap.get(def.id)
    if (mapped && mapped !== def.id) {
      edits.push({ start: def.start, end: def.end, value: `[^${mapped}]` })
    }
  }

  if (edits.length === 0) return { markdown, changed: false, mapping }
  return { markdown: applyReplacements(markdown, edits), changed: true, mapping }
}

/**
 * Zero-dependency guard detecting unclosed fenced code / diagram blocks or
 * unclosed display math (`$$`) blocks that would make a Source -> WYSIWYG
 * transition carry an incomplete structural node.
 */
export function isMarkdownWysiwygTransitionSafe(
  markdown: string,
  options: MarkdownWysiwygSafetyOptions = {}
): boolean {
  if (!markdown) return true
  const checkMath = options.math !== false
  const checkFrontMatter = options.frontMatter !== false
  const lines = markdown.split(/\r?\n/)

  let i = 0
  if (checkFrontMatter && lines.length > 0) {
    const first = lines[0].trim()
    if (first in FRONTMATTER_DELIM_MAP) {
      const closeReg = FRONTMATTER_DELIM_MAP[first]
      for (let j = 1; j < lines.length; j++) {
        if (closeReg.test(lines[j])) {
          i = j + 1
          break
        }
      }
    }
  }

  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLen = 0
  let activeFenceBqDepth = 0
  let inMathBlock = false

  for (; i < lines.length; i++) {
    const raw = lines[i]
    const { depth: bqDepth, rest: bqRest } = stripLeadingBlockquotes(raw)

    if (activeFenceChar !== null) {
      if (bqDepth < activeFenceBqDepth) {
        return false
      }
      const closeTarget = bqRest.trimStart()
      if (new RegExp(`^${activeFenceChar}{${activeFenceLen},}[ \\t]*$`).test(closeTarget)) {
        activeFenceChar = null
        activeFenceLen = 0
        activeFenceBqDepth = 0
      }
      continue
    }

    if (inMathBlock) {
      if (/^ {0,3}\$\$[ \t]*$/.test(bqRest)) {
        inMathBlock = false
      }
      continue
    }

    const fence = tryMatchNestedFenceOpen(raw, bqDepth, bqRest, false)
    if (fence) {
      activeFenceChar = fence.fenceChar
      activeFenceLen = fence.fenceLen
      activeFenceBqDepth = bqDepth
      continue
    }

    if (checkMath && /^ {0,3}\$\$[ \t]*$/.test(bqRest)) {
      inMathBlock = true
    }
  }

  return activeFenceChar === null && !inMathBlock
}

const sharedPastePreprocessor = createPastePreprocessor()

export function htmlToMarkdown(html: string): string {
  if (!html) return ''
  return sharedPastePreprocessor.process({
    plainText: '',
    html,
    lineEnding: '\n',
    targetBlockKind: BlockKind.Paragraph
  }).markdown
}
