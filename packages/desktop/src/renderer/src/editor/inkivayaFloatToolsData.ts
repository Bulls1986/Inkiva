export const SAFE_SCHEME_RE = /^(?:https?:|mailto:|tel:|file:)/i
export const DANGEROUS_HREF_RE = /^\s*(?:javascript:|vbscript:|data\s*:\s*text\/html)/i

export const isDangerousHref = (rawHref: string | null | undefined): boolean => {
  if (!rawHref) return false
  return DANGEROUS_HREF_RE.test(rawHref)
}

export const isSafeHref = (rawHref: string | null | undefined): boolean => {
  if (!rawHref) return false
  const trimmed = rawHref.trim()
  if (!trimmed) return false
  if (isDangerousHref(trimmed)) return false
  if (trimmed.startsWith('#')) return true
  if (SAFE_SCHEME_RE.test(trimmed)) return true
  // Reject any explicit unknown/dangerous scheme such as custom:, data:, etc.
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return false
  return true
}

export interface RectLike {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export interface FloatPositionResult {
  readonly top: number
  readonly left: number
  readonly placement: 'top' | 'bottom'
}

export const computeFloatPopoverPosition = (
  anchorRect: RectLike,
  popWidth: number,
  popHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  options?: {
    readonly preferAbove?: boolean
    readonly align?: 'center' | 'left'
    readonly margin?: number
    readonly gap?: number
  }
): FloatPositionResult => {
  const margin = options?.margin ?? 12
  const gap = options?.gap ?? 6
  const preferAbove = options?.preferAbove ?? true
  const align = options?.align ?? 'center'
  const vw = viewportWidth > 0 ? viewportWidth : 1280
  const vh = viewportHeight > 0 ? viewportHeight : 720
  const width = Math.max(0, popWidth)
  const height = Math.max(0, popHeight)

  const maxLeft = Math.max(margin, vw - width - margin)
  const maxTop = Math.max(margin, vh - height - margin)
  const rawLeft =
    align === 'left'
      ? anchorRect.left
      : anchorRect.left + (anchorRect.width > 0 ? (anchorRect.width - width) / 2 : 0)
  const left = Math.min(Math.max(margin, rawLeft), maxLeft)

  const aboveTop = anchorRect.top - height - gap
  const belowTop = anchorRect.bottom + gap
  if (preferAbove) {
    if (aboveTop >= margin) {
      return { top: Math.round(aboveTop), left: Math.round(left), placement: 'top' }
    }
    return {
      top: Math.round(Math.min(Math.max(margin, belowTop), maxTop)),
      left: Math.round(left),
      placement: 'bottom'
    }
  }
  if (belowTop + height <= vh - margin) {
    return { top: Math.round(Math.max(margin, belowTop)), left: Math.round(left), placement: 'bottom' }
  }
  return {
    top: Math.round(Math.min(Math.max(margin, aboveTop), maxTop)),
    left: Math.round(left),
    placement: 'top'
  }
}

/* ============================================================================
 * Group A.1: Inline Format Toolbar Descriptors & Pure Transforms
 * ============================================================================ */

export type InlineFormatType =
  | 'strong'
  | 'em'
  | 'u'
  | 'sup'
  | 'sub'
  | 'del'
  | 'mark'
  | 'inline_code'
  | 'inline_math'
  | 'link'
  | 'image'
  | 'clear'

export type InlineWrapperFormatType = Exclude<InlineFormatType, 'link' | 'image' | 'clear'>

export interface InlineFormatItem {
  readonly type: InlineFormatType
  readonly group: 1 | 2 | 3 | 4
  readonly label: string
  readonly tip: string
  readonly svgPath: string
}

export const INLINE_FORMAT_ITEMS: readonly InlineFormatItem[] = [
  {
    type: 'strong',
    group: 1,
    label: '加粗',
    tip: '加粗 ⌘B',
    svgPath: 'M4.5 3h4.2a2.3 2.3 0 0 1 0 4.6H4.5zM4.5 7.6h4.8a2.5 2.5 0 0 1 0 5.4H4.5z'
  },
  {
    type: 'em',
    group: 1,
    label: '斜体',
    tip: '斜体 ⌘I',
    svgPath: 'M10 3H6.5M9.5 13H6M8.8 3 7.2 13'
  },
  {
    type: 'u',
    group: 1,
    label: '下划线',
    tip: '下划线 ⌘U',
    svgPath: 'M4.5 3v4.5a3.5 3.5 0 0 0 7 0V3M3.5 13.2h9'
  },
  {
    type: 'sup',
    group: 1,
    label: '上标',
    tip: '上标',
    svgPath: 'M3 12 8.2 6.5M3 6.5 8.2 12M10.4 3.8a1.4 1.4 0 0 1 2.7.5c0 .9-1.1 1.4-2.7 2.5h2.9'
  },
  {
    type: 'sub',
    group: 1,
    label: '下标',
    tip: '下标',
    svgPath: 'M3 9.5 8.2 4M3 4 8.2 9.5M10.4 9.8a1.4 1.4 0 0 1 2.7.5c0 .9-1.1 1.4-2.7 2.5h2.9'
  },
  {
    type: 'del',
    group: 1,
    label: '删除线',
    tip: '删除线 ⇧⌘X',
    svgPath: 'M2.5 8h11M10.8 5.2c0-1.3-1.2-2.2-2.8-2.2s-2.7.8-2.7 2c0 1 .7 1.6 2 2M5.2 10.8c.2 1.3 1.3 2.2 2.9 2.2 1.7 0 2.8-.9 2.8-2.2 0-.6-.2-1.1-.6-1.4'
  },
  {
    type: 'mark',
    group: 1,
    label: '高亮',
    tip: '高亮 ⇧⌘H',
    svgPath: 'm9.8 2.8 3.4 3.4-6.2 6.2H3.6V9zM3 13.5h10'
  },
  {
    type: 'inline_code',
    group: 2,
    label: '行内代码',
    tip: '行内代码 ⌘E',
    svgPath: 'M5.5 4.5 2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5M9 3.5 7 12.5'
  },
  {
    type: 'inline_math',
    group: 2,
    label: '行内公式',
    tip: '行内公式 ⇧⌘M',
    svgPath: 'M12 3.5H4.5L9 8l-4.5 4.5H12'
  },
  {
    type: 'link',
    group: 3,
    label: '插入链接',
    tip: '插入链接 ⌘K',
    svgPath: 'M6.8 9.2a3.2 3.2 0 0 0 4.5.1l1.5-1.5a3.2 3.2 0 0 0-4.5-4.5L7.5 4.1M9.2 6.8a3.2 3.2 0 0 0-4.5-.1L3.2 8.2a3.2 3.2 0 0 0 4.5 4.5l.8-.8'
  },
  {
    type: 'image',
    group: 3,
    label: '插入图片',
    tip: '插入图片 ⇧⌘I',
    svgPath: 'M4.3 3h7.4A1.8 1.8 0 0 1 13.5 4.8v6.4a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8V4.8A1.8 1.8 0 0 1 4.3 3Zm9.2 7.5-2.8-2.8-4.7 4.7'
  },
  {
    type: 'clear',
    group: 4,
    label: '清除格式',
    tip: '清除格式 ⌘\\',
    svgPath: 'M4.5 3.5h8M8.5 3.5 6.8 12.5M2.8 12.8l9.8-9.8'
  }
]

export const INLINE_FORMAT_WRAPPERS: Readonly<
  Record<InlineWrapperFormatType, readonly [string, string]>
> = {
  strong: ['**', '**'],
  em: ['*', '*'],
  u: ['<u>', '</u>'],
  sup: ['<sup>', '</sup>'],
  sub: ['<sub>', '</sub>'],
  del: ['~~', '~~'],
  mark: ['==', '=='],
  inline_code: ['`', '`'],
  inline_math: ['$', '$']
}

export const isInlineWrapperFormatType = (type: string): type is InlineWrapperFormatType =>
  Object.prototype.hasOwnProperty.call(INLINE_FORMAT_WRAPPERS, type)

const hasInternalSymmetricDelimiter = (inner: string, marker: string): boolean => {
  if (marker.length === 0) return false
  if (marker === '*') {
    let i = 0
    while (i < inner.length) {
      if (inner[i] === '*') {
        let len = 1
        while (i + len < inner.length && inner[i + len] === '*') len += 1
        if (len === 1) return true
        i += len
        continue
      }
      i += 1
    }
    return false
  }
  if (marker === '**') {
    let i = 0
    while (i < inner.length) {
      if (inner[i] === '*') {
        let len = 1
        while (i + len < inner.length && inner[i + len] === '*') len += 1
        if (len >= 2) return true
        i += len
        continue
      }
      i += 1
    }
    return false
  }
  return inner.includes(marker)
}

const isBalancedAsymmetricInner = (inner: string, open: string, close: string): boolean => {
  const lowerInner = inner.toLowerCase()
  const lowerOpen = open.toLowerCase()
  const lowerClose = close.toLowerCase()
  let depth = 0
  let i = 0
  while (i < lowerInner.length) {
    if (lowerInner.startsWith(lowerClose, i)) {
      if (depth === 0) return false
      depth -= 1
      i += lowerClose.length
      continue
    }
    if (lowerInner.startsWith(lowerOpen, i)) {
      depth += 1
      i += lowerOpen.length
      continue
    }
    i += 1
  }
  return depth === 0
}

const isSingleStarWrapped = (selected: string, before: string, after: string): boolean => {
  const innerMatch =
    selected.length >= 2 &&
    selected.startsWith('*') &&
    selected.endsWith('*') &&
    !selected.startsWith('**') &&
    !selected.endsWith('**') &&
    !hasInternalSymmetricDelimiter(selected.slice(1, -1), '*')
  if (innerMatch) return true
  return (
    before.endsWith('*') &&
    !before.endsWith('**') &&
    after.startsWith('*') &&
    !after.startsWith('**')
  )
}

export const isWrappedWithPair = (
  selected: string,
  before: string,
  after: string,
  open: string,
  close: string
): 'inner' | 'outer' | null => {
  if (open === '*' && close === '*') {
    if (
      selected.length >= 2 &&
      selected.startsWith('*') &&
      selected.endsWith('*') &&
      !selected.startsWith('**') &&
      !selected.endsWith('**') &&
      !hasInternalSymmetricDelimiter(selected.slice(1, -1), '*')
    ) {
      return 'inner'
    }
    if (
      before.endsWith('*') &&
      !before.endsWith('**') &&
      after.startsWith('*') &&
      !after.startsWith('**')
    ) {
      return 'outer'
    }
    return null
  }
  const isAsymmetricTag = open !== close && open.startsWith('<') && close.startsWith('</')
  const startsWithOpen = (value: string): boolean =>
    isAsymmetricTag ? value.toLowerCase().startsWith(open.toLowerCase()) : value.startsWith(open)
  const endsWithClose = (value: string): boolean =>
    isAsymmetricTag ? value.toLowerCase().endsWith(close.toLowerCase()) : value.endsWith(close)
  const endsWithOpen = (value: string): boolean =>
    isAsymmetricTag ? value.toLowerCase().endsWith(open.toLowerCase()) : value.endsWith(open)

  if (
    selected.length >= open.length + close.length &&
    startsWithOpen(selected) &&
    endsWithClose(selected)
  ) {
    const inner = selected.slice(open.length, selected.length - close.length)
    const isSingleSpan =
      open === close
        ? !hasInternalSymmetricDelimiter(inner, open)
        : isBalancedAsymmetricInner(inner, open, close)
    if (isSingleSpan) {
      return 'inner'
    }
  }
  if (endsWithOpen(before) && (isAsymmetricTag ? after.toLowerCase().startsWith(close.toLowerCase()) : after.startsWith(close))) {
    return 'outer'
  }
  return null
}

const isOffsetInsidePairedSpanOnLine = (
  markdown: string,
  offset: number,
  open: string,
  close: string
): boolean => {
  const lineStart = markdown.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  const nextNl = markdown.indexOf('\n', offset)
  const lineEnd = nextNl === -1 ? markdown.length : nextNl
  const line = markdown.slice(lineStart, lineEnd)
  const local = offset - lineStart
  if (local <= 0 || local >= line.length) return false

  if (open === close && open === '*') {
    let i = 0
    while (i < line.length) {
      if (line[i] === '*') {
        let len = 1
        while (i + len < line.length && line[i + len] === '*') len += 1
        if (len === 1) {
          let closeIdx = -1
          let j = i + 1
          while (j < line.length) {
            if (line[j] === '*') {
              let rlen = 1
              while (j + rlen < line.length && line[j + rlen] === '*') rlen += 1
              if (rlen === 1) {
                closeIdx = j
                break
              }
              j += rlen
              continue
            }
            j += 1
          }
          if (closeIdx !== -1) {
            if (local > i && local <= closeIdx) return true
            i = closeIdx + 1
            continue
          }
        }
        i += len
        continue
      }
      i += 1
    }
    return false
  }

  if (open === close && open === '$') {
    let i = 0
    while (i < line.length) {
      if (line[i] === '\\') {
        i += 2
        continue
      }
      if (line[i] === '$' && line[i + 1] !== '$') {
        const closeIdx = line.indexOf('$', i + 1)
        if (closeIdx === -1) break
        const inner = line.slice(i + 1, closeIdx)
        const nextChar = line[closeIdx + 1] ?? ''
        const isMath =
          inner.length > 0 &&
          !/^\s|\s$/.test(inner) &&
          nextChar !== '$' &&
          !/\d/.test(nextChar)
        if (isMath && local > i && local <= closeIdx) return true
        i = closeIdx + 1
        continue
      }
      i += 1
    }
    return false
  }

  const isTag = open !== close && open.startsWith('<') && close.startsWith('</')
  const hay = isTag ? line.toLowerCase() : line
  const o = isTag ? open.toLowerCase() : open
  const c = isTag ? close.toLowerCase() : close
  let i = 0
  while (i < hay.length) {
    const startIdx = hay.indexOf(o, i)
    if (startIdx === -1) break
    const closeIdx = hay.indexOf(c, startIdx + o.length)
    if (closeIdx === -1) break
    if (local >= startIdx + o.length && local <= closeIdx) return true
    i = closeIdx + c.length
  }
  return false
}

export const detectActiveInlineFormats = (
  markdown: string,
  startGlobal: number,
  endGlobal: number
): Set<InlineFormatType> => {
  const active = new Set<InlineFormatType>()
  const s = Math.max(0, Math.min(startGlobal, markdown.length))
  const e = Math.max(s, Math.min(endGlobal, markdown.length))
  const selected = markdown.slice(s, e)
  const before = markdown.slice(Math.max(0, s - 12), s)
  const after = markdown.slice(e, Math.min(markdown.length, e + 12))
  for (const [key, [open, close]] of Object.entries(INLINE_FORMAT_WRAPPERS)) {
    const matched =
      key === 'em'
        ? isSingleStarWrapped(selected, before, after) ||
          (e === s && isOffsetInsidePairedSpanOnLine(markdown, s, open, close))
        : isWrappedWithPair(selected, before, after, open, close) !== null ||
          (e === s && isOffsetInsidePairedSpanOnLine(markdown, s, open, close))
    if (matched) {
      active.add(key as InlineFormatType)
    }
  }
  if (
    (e > s && /^\[[^\]]+\]\([^)]*\)$/.test(selected)) ||
    (before.endsWith('[') && /^\][ (]/.test(after))
  ) {
    active.add('link')
  }
  return active
}

export interface InlineFormatEditResult {
  readonly markdown: string
  readonly editStart: number
  readonly editEnd: number
  readonly replacement: string
  readonly selStart: number
  readonly selEnd: number
}

export const toggleInlineFormat = (
  markdown: string,
  startGlobal: number,
  endGlobal: number,
  type: InlineWrapperFormatType
): InlineFormatEditResult => {
  const pair = INLINE_FORMAT_WRAPPERS[type]
  const [open, close] = pair
  const s = Math.max(0, Math.min(startGlobal, markdown.length))
  const e = Math.max(s, Math.min(endGlobal, markdown.length))
  const selected = markdown.slice(s, e)
  const before = markdown.slice(0, s)
  const after = markdown.slice(e)
  const wrapped = isWrappedWithPair(selected, before, after, open, close)

  let editStart = s
  let editEnd = e
  let replacement = `${open}${selected}${close}`
  let selStart = s + open.length
  let selEnd = e + open.length

  if (wrapped === 'inner') {
    replacement = selected.slice(open.length, selected.length - close.length)
    selStart = s
    selEnd = s + replacement.length
  } else if (wrapped === 'outer') {
    editStart = s - open.length
    editEnd = e + close.length
    replacement = selected
    selStart = editStart
    selEnd = editStart + selected.length
  }

  return {
    markdown: `${markdown.slice(0, editStart)}${replacement}${markdown.slice(editEnd)}`,
    editStart,
    editEnd,
    replacement,
    selStart,
    selEnd
  }
}

export const clearInlineFormatting = (selectedText: string): string => {
  // Protect inline code spans before stripping other formatting markers so raw syntax inside backticks survives.
  const codeSpans: string[] = []
  let sentinelBase = '__INKIVA_CODESPAN__'
  while (selectedText.includes(sentinelBase)) {
    sentinelBase += '_'
  }
  let out = ''
  let i = 0
  while (i < selectedText.length) {
    if (selectedText[i] === '`') {
      let tickLen = 1
      while (i + tickLen < selectedText.length && selectedText[i + tickLen] === '`') tickLen += 1
      const delim = '`'.repeat(tickLen)
      let closer = -1
      let scan = i + tickLen
      while (scan < selectedText.length) {
        if (selectedText[scan] === '`') {
          let run = 1
          while (scan + run < selectedText.length && selectedText[scan + run] === '`') run += 1
          if (run === tickLen) {
            closer = scan
            break
          }
          scan += run
          continue
        }
        scan += 1
      }
      if (closer !== -1) {
        let inner = selectedText.slice(i + tickLen, closer)
        if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && /[^ ]/.test(inner)) {
          inner = inner.slice(1, -1)
        }
        const token = `${sentinelBase}${codeSpans.length}__`
        codeSpans.push(inner)
        out += token
        i = closer + tickLen
        continue
      }
      out += delim
      i += tickLen
      continue
    }
    out += selectedText[i]
    i += 1
  }

  for (let pass = 0; pass < 4; pass++) {
    const prev = out
    out = out
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<u>([\s\S]*?)<\/u>/gi, '$1')
      .replace(/<sup>([\s\S]*?)<\/sup>/gi, '$1')
      .replace(/<sub>([\s\S]*?)<\/sub>/gi, '$1')
      .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
      .replace(/~~([\s\S]*?)~~/g, '$1')
      .replace(/==([\s\S]*?)==/g, '$1')
      // Match Pandoc-style inline math ($...$): non-whitespace edges, not adjacent to $/digit after closer.
      .replace(/(^|[^$\\])\$([^\s$\n](?:[^\n$]*[^\s$\n])?)\$(?![$\d])/g, '$1$2')
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1$2')
    if (out === prev) break
  }

  if (codeSpans.length > 0) {
    out = out.replace(new RegExp(`${sentinelBase}(\\d+)__`, 'g'), (_m, idx) => codeSpans[Number(idx)] ?? '')
  }
  return out
}

export const clearInlineFormattingInRange = (
  markdown: string,
  startGlobal: number,
  endGlobal: number
): InlineFormatEditResult => {
  let editStart = Math.max(0, Math.min(startGlobal, markdown.length))
  let editEnd = Math.max(editStart, Math.min(endGlobal, markdown.length))

  // Expand outward to strip wrapping markers immediately surrounding the selection.
  for (let pass = 0; pass < 8; pass++) {
    const before = markdown.slice(0, editStart)
    const after = markdown.slice(editEnd)
    const inner = markdown.slice(editStart, editEnd)
    let expanded = false

    // Markdown link [label](url)
    if (before.endsWith('[')) {
      const linkTail = /^\]\([^)]*\)/.exec(after)
      if (linkTail) {
        editStart -= 1
        editEnd += linkTail[0].length
        continue
      }
    }

    for (const [key, [open, close]] of Object.entries(INLINE_FORMAT_WRAPPERS)) {
      if (key === 'inline_math') {
        if (
          before.endsWith('$') &&
          !before.endsWith('\\$') &&
          !before.endsWith('$$') &&
          after.startsWith('$') &&
          !after.startsWith('$$') &&
          (inner.length === 0 || (!/\n/.test(inner) && !/^\s|\s$/.test(inner))) &&
          (after.length < 2 || !/\d/.test(after[1]))
        ) {
          editStart -= 1
          editEnd += 1
          expanded = true
          break
        }
        continue
      }
      if (key === 'inline_code') {
        if (before.endsWith('`') && after.startsWith('`')) {
          let leadTicks = 0
          while (leadTicks < before.length && before[before.length - 1 - leadTicks] === '`') leadTicks += 1
          let trailTicks = 0
          while (trailTicks < after.length && after[trailTicks] === '`') trailTicks += 1
          if (leadTicks === trailTicks && leadTicks > 0) {
            editStart -= leadTicks
            editEnd += trailTicks
            expanded = true
            break
          }
        }
        continue
      }
      if (isWrappedWithPair('', before, after, open, close) === 'outer') {
        editStart -= open.length
        editEnd += close.length
        expanded = true
        break
      }
    }

    if (!expanded) break
  }

  const replacement = clearInlineFormatting(markdown.slice(editStart, editEnd))
  return {
    markdown: `${markdown.slice(0, editStart)}${replacement}${markdown.slice(editEnd)}`,
    editStart,
    editEnd,
    replacement,
    selStart: editStart,
    selEnd: editStart + replacement.length
  }
}

export const isPureImageSelection = (selectedText: string): boolean => {
  const trimmed = selectedText.trim()
  return /^!\[[^\]]*\]\([^)]*\)$/.test(trimmed)
}

/* ============================================================================
 * Group A.2: Emoji Catalog, Trigger Detection & Recent Persistence
 * ============================================================================ */

export interface EmojiEntry {
  readonly char: string
  readonly code: string
  readonly desc: string
}

export const RECENT_EMOJI_STORAGE_KEY = 'inkiva:recent-emojis:v1'
export const MAX_RECENT_EMOJIS = 8

export const EMOJI_CATALOG: readonly EmojiEntry[] = [
  { char: '🚀', code: 'rocket', desc: '发布 / 启动' },
  { char: '✅', code: 'white_check_mark', desc: '通过 / 已完成' },
  { char: '🔥', code: 'fire', desc: '热点 / 高性能' },
  { char: '💡', code: 'bulb', desc: '灵感 / 提示' },
  { char: '⚡', code: 'zap', desc: '极速 / 闪电' },
  { char: '📌', code: 'pushpin', desc: '置顶 / 锚点' },
  { char: '🎉', code: 'tada', desc: '庆祝 / 达成' },
  { char: '⚠️', code: 'warning', desc: '警告 / 注意' },
  { char: '📝', code: 'memo', desc: '笔记 / 文档' },
  { char: '🧪', code: 'test_tube', desc: '测试 / 基准' },
  { char: '🪨', code: 'rock', desc: '岩石 / 稳固' },
  { char: '🐛', code: 'bug', desc: '缺陷 / Bug' },
  { char: '✨', code: 'sparkles', desc: '新特性 / 亮点' },
  { char: '🔧', code: 'wrench', desc: '修复 / 工具' },
  { char: '📦', code: 'package', desc: '打包 / 发布包' },
  { char: '🎯', code: 'dart', desc: '目标 / 精准' },
  { char: '🔍', code: 'mag', desc: '搜索 / 排查' },
  { char: '🔒', code: 'lock', desc: '安全 / 锁定' },
  { char: '🔑', code: 'key', desc: '密钥 / 关键' },
  { char: '⭐', code: 'star', desc: '收藏 / 重要' },
  { char: '❤️', code: 'heart', desc: '喜欢 / 感谢' },
  { char: '👍', code: 'thumbsup', desc: '赞同 / OK' },
  { char: '👎', code: 'thumbsdown', desc: '反对' },
  { char: '👏', code: 'clap', desc: '鼓掌 / 称赞' },
  { char: '🙌', code: 'raised_hands', desc: '欢呼' },
  { char: '🤔', code: 'thinking', desc: '思考 / 待定' },
  { char: '😄', code: 'smile', desc: '微笑 / 开心' },
  { char: '😂', code: 'joy', desc: '笑哭' },
  { char: '🥳', code: 'partying_face', desc: '派对 / 庆祝' },
  { char: '😎', code: 'sunglasses', desc: '酷' },
  { char: '👀', code: 'eyes', desc: '关注 / 查看' },
  { char: '🙏', code: 'pray', desc: '感谢 / 拜托' },
  { char: '❌', code: 'x', desc: '失败 / 拒绝' },
  { char: '❗', code: 'exclamation', desc: '感叹 / 强调' },
  { char: '❓', code: 'question', desc: '疑问 / 待确认' },
  { char: 'ℹ️', code: 'information_source', desc: '信息 / 说明' },
  { char: '📊', code: 'bar_chart', desc: '柱状图 / 指标' },
  { char: '📈', code: 'chart_with_upwards_trend', desc: '增长 / 上升' },
  { char: '📉', code: 'chart_with_downwards_trend', desc: '下降' },
  { char: '⏱️', code: 'stopwatch', desc: '计时 / 耗时' },
  { char: '📅', code: 'date', desc: '日期 / 排期' },
  { char: '🗂️', code: 'card_index_dividers', desc: '分类 / 索引' },
  { char: '📁', code: 'file_folder', desc: '文件夹 / 目录' },
  { char: '🔗', code: 'link', desc: '链接' },
  { char: '🧩', code: 'jigsaw', desc: '插件 / 扩展' },
  { char: '⚙️', code: 'gear', desc: '设置 / 配置' },
  { char: '💻', code: 'computer', desc: '开发 / 桌面' },
  { char: '🧠', code: 'brain', desc: '架构 / 智能' },
  { char: '🛡️', code: 'shield', desc: '防护 / 门禁' },
  { char: '🏁', code: 'checkered_flag', desc: '里程碑 / 终点' },
  { char: '🎨', code: 'art', desc: '设计 / 主题' },
  { char: '📚', code: 'books', desc: '知识库 / 手册' },
  { char: '💬', code: 'speech_balloon', desc: '评论 / 讨论' },
  { char: '🔔', code: 'bell', desc: '提醒 / 通知' },
  { char: '⏳', code: 'hourglass_flowing_sand', desc: '进行中 / 等待' },
  { char: '♻️', code: 'recycle', desc: '重构 / 复用' },
  { char: '🧹', code: 'broom', desc: '清理 / 精简' },
  { char: '🚦', code: 'traffic_light', desc: '状态 / 门禁' },
  { char: '🌙', code: 'crescent_moon', desc: '暗色主题 / 夜晚' },
  { char: '☀️', code: 'sunny', desc: '亮色主题 / 晴' },
  { char: '📄', code: 'page_facing_up', desc: '页面 / 文件' },
  { char: '🏷️', code: 'label', desc: '标签 / Tag' },
  { char: '🔖', code: 'bookmark', desc: '书签' },
  { char: '🛠️', code: 'hammer_and_wrench', desc: '维护 / 构建' },
  { char: '💎', code: 'gem', desc: '精品 / 价值' },
  { char: '🎉', code: 'congrats', desc: '恭喜 / 祝贺' },
  { char: '🤖', code: 'robot', desc: '自动化 / AI' },
  { char: '🧭', code: 'compass', desc: '导航 / 方向' }
]

export interface EmojiTriggerMatch {
  readonly query: string
  readonly start: number
  readonly end: number
  readonly immediate: boolean
}

const isInsideOddDelimiter = (prefix: string, delimiter: string): boolean => {
  let count = 0
  let i = 0
  while (i < prefix.length) {
    if (prefix[i] === '\\') {
      i += 2
      continue
    }
    if (prefix[i] === delimiter) {
      if (delimiter === '$' && prefix[i + 1] === '$') {
        i += 2
        continue
      }
      count += 1
    }
    i += 1
  }
  return count % 2 === 1
}

export const detectEmojiTrigger = (
  blockText: string,
  caretOffset: number
): EmojiTriggerMatch | null => {
  const safeOffset = Math.max(0, Math.min(blockText.length, Math.trunc(caretOffset)))
  const before = blockText.slice(0, safeOffset)
  if (!before) return null

  const match = /(^|[\s([{"'，。！？；：、])(:([a-zA-Z0-9_]*))$/.exec(before)
  if (!match) return null

  const fullToken = match[2]
  const query = match[3]
  const start = safeOffset - fullToken.length
  const prefix = before.slice(0, start)

  // Skip inside inline code (`...`) or inline math ($...$)
  if (isInsideOddDelimiter(prefix, '`')) return null
  if (isInsideOddDelimiter(prefix, '$')) return null
  // Skip inside URLs right before the colon token
  if (/(?:https?|ftp|mailto|file):\/\/[^\s]*$/i.test(before)) return null
  // Skip trailing digit colons like 10:30
  if (start > 0 && /\d/.test(before[start - 1])) return null

  return {
    query,
    start,
    end: safeOffset,
    immediate: query.length >= 1
  }
}

export const getInlineFormatItems = (
  locale = 'zh-CN',
  platform?: string
): readonly InlineFormatItem[] => {
  const isZh = isZhLocale(locale)
  const plat =
    platform ??
    (typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent || '' : '')
  const isMac = /mac|darwin/i.test(plat)
  const mod = isMac ? '⌘' : 'Ctrl+'
  const shiftMod = isMac ? '⇧⌘' : 'Ctrl+Shift+'
  const svgByType = new Map(INLINE_FORMAT_ITEMS.map((item) => [item.type, item.svgPath]))
  const svg = (type: InlineFormatType): string => svgByType.get(type) ?? ''
  return [
    { type: 'strong', group: 1, label: isZh ? '加粗' : 'Bold', tip: `${isZh ? '加粗' : 'Bold'} ${mod}B`, svgPath: svg('strong') },
    { type: 'em', group: 1, label: isZh ? '斜体' : 'Italic', tip: `${isZh ? '斜体' : 'Italic'} ${mod}I`, svgPath: svg('em') },
    { type: 'u', group: 1, label: isZh ? '下划线' : 'Underline', tip: `${isZh ? '下划线' : 'Underline'} ${mod}U`, svgPath: svg('u') },
    { type: 'sup', group: 1, label: isZh ? '上标' : 'Superscript', tip: isZh ? '上标' : 'Superscript', svgPath: svg('sup') },
    { type: 'sub', group: 1, label: isZh ? '下标' : 'Subscript', tip: isZh ? '下标' : 'Subscript', svgPath: svg('sub') },
    { type: 'del', group: 1, label: isZh ? '删除线' : 'Strikethrough', tip: `${isZh ? '删除线' : 'Strikethrough'} ${shiftMod}X`, svgPath: svg('del') },
    { type: 'mark', group: 1, label: isZh ? '高亮' : 'Highlight', tip: `${isZh ? '高亮' : 'Highlight'} ${shiftMod}H`, svgPath: svg('mark') },
    { type: 'inline_code', group: 2, label: isZh ? '行内代码' : 'Inline code', tip: `${isZh ? '行内代码' : 'Inline code'} ${mod}E`, svgPath: svg('inline_code') },
    { type: 'inline_math', group: 2, label: isZh ? '行内公式' : 'Inline math', tip: `${isZh ? '行内公式' : 'Inline math'} ${shiftMod}M`, svgPath: svg('inline_math') },
    { type: 'link', group: 3, label: isZh ? '插入链接' : 'Insert link', tip: `${isZh ? '插入链接' : 'Insert link'} ${mod}K`, svgPath: svg('link') },
    { type: 'image', group: 3, label: isZh ? '插入图片' : 'Insert image', tip: `${isZh ? '插入图片' : 'Insert image'} ${shiftMod}I`, svgPath: svg('image') },
    { type: 'clear', group: 4, label: isZh ? '清除格式' : 'Clear formatting', tip: `${isZh ? '清除格式' : 'Clear formatting'} ${mod}\\`, svgPath: svg('clear') }
  ]
}

export const filterEmojiItems = (query: string, locale = 'zh-CN'): readonly EmojiEntry[] => {
  const q = query.trim().toLowerCase()
  const isZh = isZhLocale(locale)
  const formatEntry = (item: EmojiEntry): EmojiEntry =>
    isZh ? item : { ...item, desc: item.code.replace(/_/g, ' ') }
  if (!q) return EMOJI_CATALOG.slice(0, 24).map(formatEntry)
  const prefixMatches: EmojiEntry[] = []
  const otherMatches: EmojiEntry[] = []
  for (const item of EMOJI_CATALOG) {
    const codeLower = item.code.toLowerCase()
    const codeWords = codeLower.replace(/_/g, ' ')
    if (codeLower.startsWith(q)) {
      prefixMatches.push(formatEntry(item))
    } else if (
      codeLower.includes(q) ||
      codeWords.includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      (q === 'launch' && codeLower === 'rocket')
    ) {
      otherMatches.push(formatEntry(item))
    }
  }
  return [...prefixMatches, ...otherMatches]
}

export const loadRecentEmojis = (): string[] => {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(RECENT_EMOJI_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, MAX_RECENT_EMOJIS)
  } catch {
    return []
  }
}

export const recordRecentEmoji = (emojiChar: string): string[] => {
  if (!emojiChar) return loadRecentEmojis()
  const existing = loadRecentEmojis().filter((item) => item !== emojiChar)
  const next = [emojiChar, ...existing].slice(0, MAX_RECENT_EMOJIS)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_EMOJI_STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore storage quota or sandbox errors
  }
  return next
}

/* ============================================================================
 * Group C.1: Quick Insert (/) Catalog & Fuzzy Filter
 * ============================================================================ */

export interface ExtraDiagramLanguage {
  readonly id: string
  readonly label?: string
  readonly aliases?: readonly string[]
  readonly sample?: string
}

export type QuickInsertTone = 'info' | 'success' | 'important' | 'warning' | 'danger' | 'accent'

export interface QuickInsertItem {
  readonly label: string
  readonly group: string
  readonly icon: string
  readonly tone?: QuickInsertTone
  readonly title: string
  readonly kbd: string
  readonly aliases: string
  readonly prefix: string
  readonly caretOffset?: number
  readonly insertMode?: 'replace-line' | 'frontmatter-top'
}

export const detectSlashQuery = (blockText: string, caretOffset?: number): string | null => {
  const cleaned = blockText.replace(/\u200b/g, '')
  const limit = caretOffset !== undefined ? Math.max(0, Math.min(cleaned.length, caretOffset)) : cleaned.length
  const uptoCaret = cleaned.slice(0, limit)
  if (!uptoCaret.startsWith('/')) return null
  // Only treat as slash command when there is no whitespace in the command token
  if (/\s/.test(uptoCaret)) return null
  if (cleaned.length > 33) return null
  if (/\s/.test(cleaned)) return null
  return cleaned.slice(1)
}

export const hasDocumentFrontMatter = (markdown: string): boolean => {
  const match = /^(?:---|\+\+\+|;;;)[ \t]*\r?\n/.exec(markdown)
  if (!match) return false
  const delim = match[0].slice(0, 3)
  let pos = match[0].length
  while (pos < markdown.length) {
    const nl = markdown.indexOf('\n', pos)
    const end = nl === -1 ? markdown.length : nl
    const line = markdown.slice(pos, end).replace(/\r$/, '').trim()
    if (line === delim || (delim === '---' && line === '...')) return true
    if (nl === -1) break
    pos = nl + 1
  }
  return false
}

const isZhLocale = (locale?: string): boolean => {
  if (!locale) return true
  return locale.trim().toLowerCase().startsWith('zh')
}

const BUILTIN_DIAGRAM_IDS = new Set(['mermaid', 'plantuml'])

export const getBuiltInQuickInsertItems = (
  extraDiagrams: readonly ExtraDiagramLanguage[] = [],
  locale = 'zh-CN'
): readonly QuickInsertItem[] => {
  const isZh = isZhLocale(locale)
  const BASIC_GROUP = isZh ? '基础块' : 'Basic Blocks'
  const CALLOUT_GROUP = isZh ? '提示块' : 'Callout / Alert'
  const DIAGRAM_GROUP = isZh ? '图表' : 'Diagrams'
  const items: QuickInsertItem[] = [
    // 基础块 (18 项，保留全部既有 data-label 兼容)
    { label: 'atx-heading 1', group: BASIC_GROUP, icon: 'H1', title: isZh ? '一级标题' : 'Heading 1', kbd: '#', aliases: 'h1 heading header 1 title 一级标题 标题', prefix: '# ', caretOffset: 2 },
    { label: 'atx-heading 2', group: BASIC_GROUP, icon: 'H2', title: isZh ? '二级标题' : 'Heading 2', kbd: '##', aliases: 'h2 heading header 2 二级标题 标题', prefix: '## ', caretOffset: 3 },
    { label: 'atx-heading 3', group: BASIC_GROUP, icon: 'H3', title: isZh ? '三级标题' : 'Heading 3', kbd: '###', aliases: 'h3 heading header 3 三级标题 标题', prefix: '### ', caretOffset: 4 },
    { label: 'atx-heading 4', group: BASIC_GROUP, icon: 'H4', title: isZh ? '四级标题' : 'Heading 4', kbd: '####', aliases: 'h4 heading header 4 四级标题 标题', prefix: '#### ', caretOffset: 5 },
    { label: 'atx-heading 5', group: BASIC_GROUP, icon: 'H5', title: isZh ? '五级标题' : 'Heading 5', kbd: '#####', aliases: 'h5 heading header 5 五级标题 标题', prefix: '##### ', caretOffset: 6 },
    { label: 'atx-heading 6', group: BASIC_GROUP, icon: 'H6', title: isZh ? '六级标题' : 'Heading 6', kbd: '######', aliases: 'h6 heading header 6 六级标题 标题', prefix: '###### ', caretOffset: 7 },
    { label: 'paragraph', group: BASIC_GROUP, icon: '¶', title: isZh ? '正文段落' : 'Paragraph', kbd: 'P', aliases: 'paragraph text plain 正文 段落', prefix: '', caretOffset: 0 },
    { label: 'bullet-list', group: BASIC_GROUP, icon: '•', title: isZh ? '无序列表' : 'Bullet List', kbd: '-', aliases: 'bullet ul list unordered 无序 列表', prefix: '- ', caretOffset: 2 },
    { label: 'order-list', group: BASIC_GROUP, icon: '1.', title: isZh ? '有序列表' : 'Ordered List', kbd: '1.', aliases: 'ordered ol list number 有序 列表', prefix: '1. ', caretOffset: 3 },
    { label: 'task-list', group: BASIC_GROUP, icon: '☑', title: isZh ? '任务列表' : 'Task List', kbd: '- [ ]', aliases: 'task todo checkbox 任务 待办', prefix: '- [ ] ', caretOffset: 6 },
    { label: 'block-quote', group: BASIC_GROUP, icon: '“', title: isZh ? '引用块' : 'Blockquote', kbd: '>', aliases: 'quote blockquote 引用', prefix: '> ', caretOffset: 2 },
    { label: 'pre', group: BASIC_GROUP, icon: '{}', title: isZh ? '代码块' : 'Code Block', kbd: '```', aliases: 'code fence pre 代码 代码块', prefix: '```\n\n```', caretOffset: 4 },
    {
      label: 'table',
      group: BASIC_GROUP,
      icon: '⊞',
      title: isZh ? '表格' : 'Table',
      kbd: '| |',
      aliases: 'table grid 表格',
      prefix: isZh
        ? '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |'
        : '| Col 1 | Col 2 | Col 3 |\n| --- | --- | --- |\n|  |  |  |',
      caretOffset: isZh ? 46 : 52
    },
    { label: 'math-block', group: BASIC_GROUP, icon: '∑', title: isZh ? '块级公式' : 'Math Block', kbd: '$$', aliases: 'math latex katex formula 公式 块级公式', prefix: '$$\n\n$$', caretOffset: 3 },
    { label: 'html-block', group: BASIC_GROUP, icon: '<>', title: isZh ? 'HTML 块' : 'HTML Block', kbd: '<div>', aliases: 'html raw div 网页', prefix: '<div>\n  \n</div>', caretOffset: 8 },
    { label: 'frontmatter', group: BASIC_GROUP, icon: 'FM', title: isZh ? 'Front Matter 元数据' : 'Front Matter', kbd: '---', aliases: 'frontmatter yaml meta 元数据 属性', prefix: '---\ntitle: \ndate: \n---', insertMode: 'frontmatter-top' },
    { label: 'hr', group: BASIC_GROUP, icon: '―', title: isZh ? '分割线' : 'Divider', kbd: '---', aliases: 'hr divider line horizontal 分割 分割线', prefix: '\n---\n\n', caretOffset: 6 },
    { label: 'page-break', group: BASIC_GROUP, icon: '⤓', title: isZh ? '分页符' : 'Page Break', kbd: 'pagebreak', aliases: 'page break print 分页 分页符', prefix: '<div style="page-break-after: always;"></div>', caretOffset: 45 },

    // Callout / Alert (6 项)
    { label: 'callout-note', group: CALLOUT_GROUP, icon: 'i', tone: 'info', title: isZh ? 'Note · 笔记' : 'Note', kbd: '[!NOTE]', aliases: 'callout alert note 笔记 信息', prefix: '> [!NOTE]\n> ', caretOffset: 12 },
    { label: 'callout-tip', group: CALLOUT_GROUP, icon: '✦', tone: 'success', title: isZh ? 'Tip · 技巧提示' : 'Tip', kbd: '[!TIP]', aliases: 'callout alert tip 提示 建议', prefix: '> [!TIP]\n> ', caretOffset: 11 },
    { label: 'callout-important', group: CALLOUT_GROUP, icon: '★', tone: 'important', title: isZh ? 'Important · 重要信息' : 'Important', kbd: '[!IMPORTANT]', aliases: 'callout alert important 重要', prefix: '> [!IMPORTANT]\n> ', caretOffset: 17 },
    { label: 'callout-warning', group: CALLOUT_GROUP, icon: '!', tone: 'warning', title: isZh ? 'Warning · 警告' : 'Warning', kbd: '[!WARNING]', aliases: 'callout alert warning warn 警告', prefix: '> [!WARNING]\n> ', caretOffset: 15 },
    { label: 'callout-caution', group: CALLOUT_GROUP, icon: '×', tone: 'danger', title: isZh ? 'Caution · 危险注意' : 'Caution', kbd: '[!CAUTION]', aliases: 'callout alert caution danger 危险 注意', prefix: '> [!CAUTION]\n> ', caretOffset: 15 },
    { label: 'callout-abstract', group: CALLOUT_GROUP, icon: '≡', tone: 'accent', title: isZh ? 'Abstract · 摘要' : 'Abstract', kbd: '[!ABSTRACT]', aliases: 'callout alert abstract summary foldable 摘要 折叠', prefix: '> [!ABSTRACT]-\n> ', caretOffset: 17 },

    // 内置图表 (2 项)
    {
      label: 'diagram-mermaid',
      group: DIAGRAM_GROUP,
      icon: '◈',
      tone: 'important',
      title: isZh ? 'Mermaid 图表' : 'Mermaid Diagram',
      kbd: 'mermaid',
      aliases: 'diagram chart flowchart sequence mermaid 图表 流程 时序',
      prefix: isZh
        ? '```mermaid\nflowchart LR\n  A[输入] --> B[渲染]\n```'
        : '```mermaid\nflowchart LR\n  A[Input] --> B[Render]\n```',
      caretOffset: 11
    },
    {
      label: 'diagram-plantuml',
      group: DIAGRAM_GROUP,
      icon: '❖',
      tone: 'important',
      title: isZh ? 'PlantUML 图表' : 'PlantUML Diagram',
      kbd: 'plantuml',
      aliases: 'diagram uml plantuml 图表',
      prefix: '```plantuml\n@startuml\nAlice -> Bob: Hello\n@enduml\n```',
      caretOffset: 12
    }
  ]

  const seen = new Set<string>(BUILTIN_DIAGRAM_IDS)
  for (const extra of extraDiagrams) {
    const id = extra.id?.trim().toLowerCase()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const display = extra.label?.trim() || `${id.toUpperCase()} 图表`
    const sample = extra.sample ?? `\`\`\`${id}\n\n\`\`\``
    items.push({
      label: `diagram-${id}`,
      group: DIAGRAM_GROUP,
      icon: '◇',
      tone: 'important',
      title: display,
      kbd: id,
      aliases: ['diagram', '图表', id, ...(extra.aliases ?? [])].join(' '),
      prefix: sample,
      caretOffset: id.length + 4
    })
  }

  return items
}

export const filterQuickInsertItems = (
  items: readonly QuickInsertItem[],
  query: string
): QuickInsertItem[] => {
  const q = query.trim().toLowerCase()
  if (!q) return [...items]
  return items.filter((item) =>
    `${item.title} ${item.label} ${item.kbd} ${item.aliases} ${item.group}`.toLowerCase().includes(q)
  )
}

/* ============================================================================
 * Group C.2: Multi-line Block Boundary Resolver & Mutations
 * ============================================================================ */

export type BlockFrontAction = 'new-paragraph' | 'duplicate' | 'divider' | 'delete'

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const FM_OPEN_RE = /^(?:---|\+\+\+|;;;)[ \t]*$/
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/

export const resolveBlockRangeFromLine = (
  lines: readonly string[],
  lineIndex: number
): { start: number; end: number } => {
  const clamped = Math.max(0, Math.min(lines.length - 1, Math.trunc(lineIndex)))
  if (lines.length === 0) return { start: 0, end: 0 }

  // 1. Check if inside frontmatter at document start
  if (FM_OPEN_RE.test(lines[0])) {
    const delim = lines[0].trim().slice(0, 3)
    for (let i = 1; i < lines.length; i++) {
      const t = lines[i].trim()
      if (t === delim || (delim === '---' && t === '...')) {
        if (clamped <= i) return { start: 0, end: i }
        break
      }
    }
  }

  // 2. Check if inside fenced code block
  let openFenceLine = -1
  let openFenceChar = ''
  let openFenceLen = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (openFenceLine === -1) {
      const m = FENCE_RE.exec(line)
      if (m) {
        openFenceLine = i
        openFenceChar = m[1][0]
        openFenceLen = m[1].length
      }
    } else {
      const closeRe = new RegExp(`^ {0,3}${openFenceChar}{${openFenceLen},}[ \\t]*$`)
      if (closeRe.test(line)) {
        if (clamped >= openFenceLine && clamped <= i) {
          return { start: openFenceLine, end: i }
        }
        openFenceLine = -1
      }
    }
  }
  if (openFenceLine !== -1 && clamped >= openFenceLine) {
    return { start: openFenceLine, end: lines.length - 1 }
  }

  // 3. Check if inside block math $$...$$
  let openMathLine = -1
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (t === '$$') {
      if (openMathLine === -1) {
        openMathLine = i
      } else {
        if (clamped >= openMathLine && clamped <= i) {
          return { start: openMathLine, end: i }
        }
        openMathLine = -1
      }
    }
  }
  if (openMathLine !== -1 && clamped >= openMathLine) {
    return { start: openMathLine, end: lines.length - 1 }
  }

  const currentLine = lines[clamped]

  // 4. Table contiguous rows
  if (TABLE_ROW_RE.test(currentLine)) {
    let start = clamped
    let end = clamped
    while (start > 0 && TABLE_ROW_RE.test(lines[start - 1])) start -= 1
    while (end < lines.length - 1 && TABLE_ROW_RE.test(lines[end + 1])) end += 1
    return { start, end }
  }

  // 5. Blockquote / Callout contiguous lines
  if (/^\s*>/.test(currentLine)) {
    let start = clamped
    let end = clamped
    while (start > 0 && /^\s*>/.test(lines[start - 1])) start -= 1
    while (end < lines.length - 1 && /^\s*>/.test(lines[end + 1])) end += 1
    return { start, end }
  }

  return { start: clamped, end: clamped }
}

export const utf16OffsetToLineIndex = (markdown: string, offset: number): number => {
  const clamped = Math.max(0, Math.min(markdown.length, offset))
  let line = 0
  for (let i = 0; i < clamped; i++) {
    if (markdown.charCodeAt(i) === 10) line += 1
  }
  return line
}

export const isOffsetInsideExcludedBlock = (markdown: string, offset: number): boolean => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const lineIdx = utf16OffsetToLineIndex(markdown.replace(/\r\n/g, '\n'), offset)
  if (lines.length === 0) return false

  // Frontmatter at document top
  if (FM_OPEN_RE.test(lines[0])) {
    const delim = lines[0].trim().slice(0, 3)
    for (let i = 1; i < lines.length; i++) {
      const t = lines[i].trim()
      if (t === delim || (delim === '---' && t === '...')) {
        if (lineIdx <= i) return true
        break
      }
    }
  }

  // Fenced code blocks
  let openFenceLine = -1
  let openFenceChar = ''
  let openFenceLen = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (openFenceLine === -1) {
      const m = FENCE_RE.exec(line)
      if (m) {
        openFenceLine = i
        openFenceChar = m[1][0]
        openFenceLen = m[1].length
      }
    } else {
      const closeRe = new RegExp(`^ {0,3}${openFenceChar}{${openFenceLen},}[ \\t]*$`)
      if (closeRe.test(line)) {
        if (lineIdx >= openFenceLine && lineIdx <= i) return true
        openFenceLine = -1
      }
    }
  }
  if (openFenceLine !== -1 && lineIdx >= openFenceLine) return true

  // Block math $$...$$
  let openMathLine = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '$$') {
      if (openMathLine === -1) {
        openMathLine = i
      } else {
        if (lineIdx >= openMathLine && lineIdx <= i) return true
        openMathLine = -1
      }
    }
  }
  if (openMathLine !== -1 && lineIdx >= openMathLine) return true

  return false
}

export const applyBlockFrontActionToMarkdown = (
  markdown: string,
  lineIndex: number,
  action: BlockFrontAction
): { markdown: string; caretGlobal: number } => {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const range = resolveBlockRangeFromLine(lines, lineIndex)

  const lineStartOffset = (idx: number): number => {
    let offset = 0
    for (let i = 0; i < idx; i++) {
      offset += lines[i].length + eol.length
    }
    return offset
  }

  if (action === 'new-paragraph') {
    const insertIdx = range.end + 1
    const inserted = insertIdx < lines.length && lines[insertIdx].trim() === '' ? [''] : ['', '']
    lines.splice(insertIdx, 0, ...inserted)
    const nextMd = lines.join(eol)
    return { markdown: nextMd, caretGlobal: lineStartOffset(Math.min(lines.length - 1, insertIdx + 1)) }
  }

  if (action === 'divider') {
    const insertIdx = range.end + 1
    lines.splice(insertIdx, 0, '', '---', '')
    const nextMd = lines.join(eol)
    return { markdown: nextMd, caretGlobal: lineStartOffset(insertIdx + 1) }
  }

  if (action === 'duplicate') {
    const blockLines = lines.slice(range.start, range.end + 1)
    const insertIdx = range.end + 1
    lines.splice(insertIdx, 0, '', ...blockLines)
    const nextMd = lines.join(eol)
    return { markdown: nextMd, caretGlobal: lineStartOffset(insertIdx + 1) }
  }

  // delete
  let delStart = range.start
  let delEnd = range.end
  if (delEnd + 1 < lines.length && lines[delEnd + 1].trim() === '') {
    delEnd += 1
  } else if (delStart > 0 && lines[delStart - 1].trim() === '') {
    delStart -= 1
  }
  lines.splice(delStart, delEnd - delStart + 1)
  if (lines.length === 0) lines.push('')
  const nextMd = lines.join(eol)
  const targetLine = Math.min(delStart, lines.length - 1)
  return { markdown: nextMd, caretGlobal: lineStartOffset(targetLine) }
}
