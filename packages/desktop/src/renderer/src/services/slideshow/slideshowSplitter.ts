export interface SlideItem {
  index: number
  markdown: string
  startLine: number
  endLine: number
  title: string
}

export interface SlideSplitResult {
  slides: SlideItem[]
  initialSlideIndex: number
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/
const SLIDE_SEPARATOR_RE = /^[ \t]*---[ \t]*$/
const ATX_HEADING_RE = /^[ \t]{0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/

export const clampSlideIndex = (index: number, total: number): number => {
  if (total <= 0 || !Number.isFinite(index)) return 0
  return Math.min(total - 1, Math.max(0, Math.trunc(index)))
}

const detectClosedFrontmatterEnd = (lines: string[]): number => {
  if (lines.length < 2) return -1
  const first = lines[0].replace(/^\uFEFF/, '')
  if (first.trim() !== '---') return -1
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '---' || trimmed === '...') {
      return i + 1
    }
  }
  return -1
}

const extractSlideTitle = (markdown: string, index: number): string => {
  for (const line of markdown.split('\n')) {
    const match = ATX_HEADING_RE.exec(line)
    if (match && match[1].trim()) {
      return match[1].trim()
    }
  }
  return `Slide ${index + 1}`
}

/**
 * Split standard Markdown into slides on top-level `---` separators while
 * skipping closed YAML frontmatter and fenced code blocks.
 */
export const splitMarkdownSlides = (
  markdown: string,
  cursorLine?: number
): SlideSplitResult => {
  const normalized = (markdown ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const bodyStartIndex = Math.max(0, detectClosedFrontmatterEnd(lines))

  const slides: SlideItem[] = []
  let buffer: string[] = []
  let slideStartLine = bodyStartIndex + 1
  let activeFenceChar: '`' | '~' | null = null
  let activeFenceLength = 0

  const flushSlide = (endLine: number): void => {
    const text = buffer.join('\n').replace(/^\n+|\n+$/g, '')
    const idx = slides.length
    slides.push({
      index: idx,
      markdown: text,
      startLine: slideStartLine,
      endLine: Math.max(slideStartLine, endLine),
      title: extractSlideTitle(text, idx)
    })
    buffer = []
  }

  for (let i = bodyStartIndex; i < lines.length; i++) {
    const line = lines[i]
    const lineNum = i + 1

    if (activeFenceChar) {
      const closeRe = new RegExp(`^[ \\t]{0,3}${activeFenceChar}{${activeFenceLength},}[ \\t]*$`)
      if (closeRe.test(line)) {
        activeFenceChar = null
        activeFenceLength = 0
      }
      buffer.push(line)
      continue
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const char = marker[0] as '`' | '~'
      // Backtick info strings cannot contain backticks in CommonMark
      const rest = line.slice(fenceMatch[0].length)
      if (char === '~' || !rest.includes('`')) {
        activeFenceChar = char
        activeFenceLength = marker.length
        buffer.push(line)
        continue
      }
    }

    if (SLIDE_SEPARATOR_RE.test(line)) {
      flushSlide(Math.max(slideStartLine, lineNum - 1))
      slideStartLine = lineNum + 1
      continue
    }

    buffer.push(line)
  }

  flushSlide(Math.max(slideStartLine, lines.length))

  if (slides.length === 0) {
    slides.push({
      index: 0,
      markdown: '',
      startLine: 1,
      endLine: 1,
      title: 'Slide 1'
    })
  }

  let initialSlideIndex = 0
  if (typeof cursorLine === 'number' && Number.isFinite(cursorLine)) {
    const targetLine = Math.max(1, Math.trunc(cursorLine))
    const found = slides.findIndex(
      (slide) => targetLine >= slide.startLine && targetLine <= slide.endLine
    )
    if (found >= 0) {
      initialSlideIndex = found
    } else if (targetLine > slides[slides.length - 1].endLine) {
      initialSlideIndex = slides.length - 1
    }
  }

  return { slides, initialSlideIndex }
}
