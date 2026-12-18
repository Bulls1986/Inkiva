import type { PreflightIssue } from '../types/preflight'
import type {
  StyleLintOptions,
  StyleLintStats
} from '../types/styleLinter'

const DEFAULT_MAX_EN_WORDS = 38
const DEFAULT_MAX_ZH_CHARS = 85
const DEFAULT_REPETITION_THRESHOLD = 3

interface AiPatternEntry {
  key: string
  pattern: RegExp
  suggestion: string
  label: string
}

const AI_ISM_PATTERNS: readonly AiPatternEntry[] = [
  {
    key: 'ai-ism:delve',
    pattern: /\bdelv(?:e|es|ed|ing)\b/gi,
    label: 'AI cliché phrase',
    suggestion: 'Use a direct verb such as "examine", "inspect", or "analyze".'
  },
  {
    key: 'ai-ism:tapestry',
    pattern: /\btapestry\b/gi,
    label: 'AI cliché metaphor',
    suggestion: 'Describe the specific structure or mix of components instead.'
  },
  {
    key: 'ai-ism:multifaceted',
    pattern: /\bmultifaceted\b/gi,
    label: 'AI filler adjective',
    suggestion: 'State the concrete dimensions directly instead of "multifaceted".'
  },
  {
    key: 'ai-ism:in-conclusion',
    pattern: /\bin conclusion\b/gi,
    label: 'Formulaic transition',
    suggestion: 'Summarize the concrete takeaway directly without "In conclusion".'
  },
  {
    key: 'ai-ism:furthermore-moreover',
    pattern: /\b(?:furthermore|moreover|notably)\b/gi,
    label: 'Formulaic transition',
    suggestion: 'Connect ideas via logical progression or cut the filler adverb.'
  },
  {
    key: 'ai-ism:worth-noting',
    pattern: /\bit(?:'s| is) (?:worth|important to) not(?:e|ing)\b/gi,
    label: 'Formulaic throat-clearing',
    suggestion: 'Start directly with the point that matters.'
  },
  {
    key: 'ai-ism:testament-to',
    pattern: /\btestament to\b/gi,
    label: 'AI cliché idiom',
    suggestion: 'State concrete evidence instead of "testament to".'
  },
  {
    key: 'ai-ism:fast-paced-world',
    pattern: /\bin today'?s fast-paced (?:world|landscape)\b/gi,
    label: 'AI opener cliché',
    suggestion: 'Replace vague framing with the specific problem context.'
  },
  {
    key: 'ai-ism:seamlessly',
    pattern: /\bseamlessly\b/gi,
    label: 'Overused marketing adverb',
    suggestion: 'Specify how integration works instead of claiming "seamlessly".'
  },
  {
    key: 'ai-ism:passive-voice',
    pattern: /\b(?:is|are|was|were|be|been|being)\s+[a-z]{3,}ed\s+by\b/gi,
    label: 'Passive voice construction',
    suggestion: 'Prefer active voice with an explicit subject performing the action.'
  },
  {
    key: 'ai-ism:zh-zongshangsuoshu',
    pattern: /综上所述|总而言之/g,
    label: '公式化收尾',
    suggestion: '直接给出结论或下一步行动，省去模板化总结前缀。'
  },
  {
    key: 'ai-ism:zh-zhidezuyi',
    pattern: /值得注意的是|不可否认的是|显而易见的是/g,
    label: '冗余提示腔',
    suggestion: '删去铺垫词，直接写出关键事实或论断。'
  },
  {
    key: 'ai-ism:zh-bujinruci',
    pattern: /不仅如此|与此同时/g,
    label: '高频机械衔接',
    suggestion: '结合上下文因果关系自然衔接，避免模板过渡词。'
  },
  {
    key: 'ai-ism:zh-buzzword',
    pattern: /抓手|赋能|全链路闭环|全景式画卷|里程碑式/g,
    label: '抽象黑话 / AI 腔',
    suggestion: '替换为具体动作、机制或可度量的结果描述。'
  }
]

const EN_STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'always', 'among', 'another',
  'because', 'before', 'being', 'between', 'could', 'doing', 'during', 'every',
  'first', 'found', 'great', 'having', 'other', 'should', 'since', 'small',
  'still', 'their', 'there', 'these', 'thing', 'things', 'think', 'those',
  'through', 'under', 'using', 'water', 'where', 'which', 'while', 'would',
  'makes', 'using', 'when'
])

const FILLER_ADVERB_RE = /\b(?:really|actually|basically|literally|very|obviously)\b|非常|十分|其实|基本上/gi

function findClosingFrontmatterLine(lines: readonly string[]): number {
  if (lines.length < 3 || lines[0]?.trim() !== '---') return -1
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i]?.trim()
    if (trimmed === '---' || trimmed === '...') return i
  }
  return -1
}

function maskProseLine(line: string): string {
  // Replace inline code spans, math spans, markdown link URLs, and HTML tags
  // with same-length spaces so character column offsets remain exact.
  const blank = (match: string): string => ' '.repeat(match.length)
  let masked = line
  masked = masked.replace(/(`+)([^`]*?)\1/g, blank)
  masked = masked.replace(/\$[^$\n]+?\$/g, blank)
  masked = masked.replace(/\]\([^)\n]+\)/g, (m) => `](${' '.repeat(Math.max(0, m.length - 3))})`)
  masked = masked.replace(/<[^>]+>/g, blank)
  return masked
}

function countEnglishWords(text: string): number {
  const matches = text.match(/[A-Za-z]+(?:'[A-Za-z]+)*/g)
  return matches ? matches.length : 0
}

function countCjkChars(text: string): number {
  const matches = text.match(/[\u4e00-\u9fff]/g)
  return matches ? matches.length : 0
}

function splitSentencesWithOffsets(line: string): Array<{ text: string; startCol: number; endCol: number }> {
  const results: Array<{ text: string; startCol: number; endCol: number }> = []
  let start = 0
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    const isSentenceEnd =
      ch === '。' ||
      ch === '！' ||
      ch === '？' ||
      ((ch === '.' || ch === '!' || ch === '?') &&
        (i + 1 === line.length || /\s/.test(line[i + 1] ?? '')))
    if (isSentenceEnd) {
      const slice = line.slice(start, i + 1).trim()
      if (slice.length > 0) {
        const leadingSpaces = line.slice(start, i + 1).search(/\S/)
        const actualStart = start + Math.max(0, leadingSpaces)
        results.push({
          text: slice,
          startCol: actualStart + 1,
          endCol: actualStart + slice.length + 1
        })
      }
      start = i + 1
    }
  }
  if (start < line.length) {
    const slice = line.slice(start).trim()
    if (slice.length > 0) {
      const leadingSpaces = line.slice(start).search(/\S/)
      const actualStart = start + Math.max(0, leadingSpaces)
      results.push({
        text: slice,
        startCol: actualStart + 1,
        endCol: actualStart + slice.length + 1
      })
    }
  }
  return results
}

function buildDiagnosticId(ruleId: string, line: number, seq: number): string {
  return `${ruleId}:${line}:${seq}`
}

/**
 * 100% offline deterministic Style & AI-ism rule engine (BL-076).
 * Returns `PreflightIssue[]` aligned with Engine 5 preflight aggregation
 * while skipping YAML frontmatter, fenced code blocks, math, inline code, and URLs.
 */
export function runStyleChecks(
  markdown: string,
  options: StyleLintOptions = {}
): PreflightIssue[] {
  if (!markdown || typeof markdown !== 'string') return []

  const maxEnWords = Math.max(15, options.maxEnWords ?? DEFAULT_MAX_EN_WORDS)
  const maxZhChars = Math.max(30, options.maxZhChars ?? DEFAULT_MAX_ZH_CHARS)
  const repThreshold = Math.max(2, options.repetitionThreshold ?? DEFAULT_REPETITION_THRESHOLD)
  const ignoredSet = new Set(
    (options.ignoredKeys ?? []).map((key) => String(key).trim()).filter(Boolean)
  )

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const frontmatterEnd = findClosingFrontmatterLine(lines)
  const startIdx = frontmatterEnd > 0 ? frontmatterEnd + 1 : 0

  let activeFence: { char: '`' | '~'; len: number } | null = null
  let inMathBlock = false
  let seq = 0
  const issues: PreflightIssue[] = []

  const isIgnored = (ignoreKey: string): boolean => ignoredSet.has(ignoreKey)

  for (let idx = startIdx; idx < lines.length; idx += 1) {
    const rawLine = lines[idx] ?? ''
    const lineNo = idx + 1
    const trimmed = rawLine.trim()

    const fenceOpenMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(rawLine)
    if (activeFence) {
      const closeRe = new RegExp(`^ {0,3}${activeFence.char}{${activeFence.len},}\\s*$`)
      if (closeRe.test(rawLine)) {
        activeFence = null
      }
      continue
    }
    if (fenceOpenMatch) {
      const fenceToken = fenceOpenMatch[1]
      activeFence = {
        char: fenceToken[0] === '~' ? '~' : '`',
        len: fenceToken.length
      }
      continue
    }

    if (trimmed === '$$') {
      inMathBlock = !inMathBlock
      continue
    }
    if (inMathBlock) continue
    if (!trimmed) continue

    const masked = maskProseLine(rawLine)

    // 1. AI-ism / cliché & passive voice patterns
    for (const rule of AI_ISM_PATTERNS) {
      if (isIgnored(rule.key)) continue
      rule.pattern.lastIndex = 0
      let match = rule.pattern.exec(masked)
      while (match) {
        const matchedText = rawLine.slice(match.index, match.index + match[0].length)
        if (matchedText.trim()) {
          seq += 1
          issues.push({
            id: buildDiagnosticId('style-ai-ism', lineNo, seq),
            severity: 'warning',
            ruleId: 'style-ai-ism',
            category: 'ai-ism',
            line: lineNo,
            startLine: lineNo,
            endLine: lineNo,
            startColumn: match.index + 1,
            endColumn: match.index + matchedText.length + 1,
            matchedText,
            target: matchedText,
            ignoreKey: rule.key,
            message: `${rule.label}: "${matchedText}"`,
            suggestion: rule.suggestion,
            fixable: false
          })
        }
        if (match[0].length === 0) break
        match = rule.pattern.exec(masked)
      }
    }

    // 2. Overlong sentences (EN word threshold or ZH char threshold)
    if (!isIgnored('long-sentence')) {
      const sentences = splitSentencesWithOffsets(masked)
      for (const sentence of sentences) {
        const enWords = countEnglishWords(sentence.text)
        const zhChars = countCjkChars(sentence.text)
        if (enWords > maxEnWords || zhChars > maxZhChars) {
          const snippet = rawLine.slice(sentence.startCol - 1, Math.min(sentence.endCol - 1, sentence.startCol + 47))
          seq += 1
          issues.push({
            id: buildDiagnosticId('style-long-sentence', lineNo, seq),
            severity: 'warning',
            ruleId: 'style-long-sentence',
            category: 'long-sentence',
            line: lineNo,
            startLine: lineNo,
            endLine: lineNo,
            startColumn: sentence.startCol,
            endColumn: sentence.endCol,
            matchedText: rawLine.slice(sentence.startCol - 1, sentence.endCol - 1),
            target: snippet,
            ignoreKey: 'long-sentence',
            message:
              enWords > maxEnWords
                ? `Long sentence (${enWords} words > ${maxEnWords}).`
                : `长难句提示（约 ${zhChars} 字，建议拆分为短句）。`,
            suggestion:
              enWords > maxEnWords
                ? 'Split into two concise sentences to improve readability.'
                : '可拆分为 2 个短句，保留每句单一核心动作。',
            fixable: false
          })
        }
      }
    }

    // 3. Repeated content words & redundant adverbs on the same paragraph line
    const wordCounts = new Map<string, { count: number; lastIndex: number; text: string }>()
    const wordRe = /\b[A-Za-z]{5,}\b/g
    let wMatch = wordRe.exec(masked)
    while (wMatch) {
      const lower = wMatch[0].toLowerCase()
      if (!EN_STOPWORDS.has(lower)) {
        const prev = wordCounts.get(lower)
        wordCounts.set(lower, {
          count: (prev?.count ?? 0) + 1,
          lastIndex: wMatch.index,
          text: wMatch[0]
        })
      }
      wMatch = wordRe.exec(masked)
    }
    for (const [lower, info] of wordCounts.entries()) {
      if (info.count < repThreshold) continue
      const ignoreKey = `repetition:${lower}`
      if (isIgnored(ignoreKey)) continue
      const matchedText = rawLine.slice(info.lastIndex, info.lastIndex + info.text.length)
      seq += 1
      issues.push({
        id: buildDiagnosticId('style-repetition', lineNo, seq),
        severity: 'warning',
        ruleId: 'style-repetition',
        category: 'repetition',
        line: lineNo,
        startLine: lineNo,
        endLine: lineNo,
        startColumn: info.lastIndex + 1,
        endColumn: info.lastIndex + matchedText.length + 1,
        matchedText,
        target: matchedText,
        ignoreKey,
        message: `Repeated word "${matchedText}" (${info.count} times in paragraph).`,
        suggestion: 'Vary phrasing or merge nearby clauses to reduce repetition.',
        fixable: false
      })
    }

    // Check filler adverbs appearing >= 2 times on the line
    let fillerCount = 0
    let lastFiller: { index: number; text: string } | null = null
    FILLER_ADVERB_RE.lastIndex = 0
    let fMatch = FILLER_ADVERB_RE.exec(masked)
    while (fMatch) {
      fillerCount += 1
      lastFiller = { index: fMatch.index, text: fMatch[0] }
      if (fMatch[0].length === 0) break
      fMatch = FILLER_ADVERB_RE.exec(masked)
    }
    if (fillerCount >= 2 && lastFiller && !isIgnored('repetition:filler-adverbs')) {
      const matchedText = rawLine.slice(lastFiller.index, lastFiller.index + lastFiller.text.length)
      seq += 1
      issues.push({
        id: buildDiagnosticId('style-repetition', lineNo, seq),
        severity: 'warning',
        ruleId: 'style-repetition',
        category: 'repetition',
        line: lineNo,
        startLine: lineNo,
        endLine: lineNo,
        startColumn: lastFiller.index + 1,
        endColumn: lastFiller.index + matchedText.length + 1,
        matchedText,
        target: matchedText,
        ignoreKey: 'repetition:filler-adverbs',
        message: `Redundant modifier "${matchedText}" repeated (${fillerCount} times).`,
        suggestion: 'Drop weak modifiers and keep the concrete statement.',
        fixable: false
      })
    }
  }

  return issues
}

export function computeStyleLintStats(issues: readonly PreflightIssue[]): StyleLintStats {
  let longSentence = 0
  let repetition = 0
  let aiIsm = 0
  for (const issue of issues) {
    if (issue.ruleId === 'style-long-sentence' || issue.category === 'long-sentence') {
      longSentence += 1
    } else if (issue.ruleId === 'style-repetition' || issue.category === 'repetition') {
      repetition += 1
    } else if (issue.ruleId === 'style-ai-ism' || issue.category === 'ai-ism') {
      aiIsm += 1
    }
  }
  return {
    total: longSentence + repetition + aiIsm,
    longSentence,
    repetition,
    aiIsm
  }
}
