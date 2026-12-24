import { emitMarkdownArticleHtml, stripInlineMarkdown } from '@inkiva/export-renderer'
import { EXPORT_DOMPURIFY_CONFIG, sanitize } from '@/util/dompurify'
import type { EditorHostPort, EditorSearchHandle, EditorTocItem } from './EditorHostPort'

export interface LegacyEditorActionsLike {
  undo?: () => void
  redo?: () => void
  hasFocus?: () => boolean
  selectAll?: () => void
  getTOC?: () => EditorTocItem[]
  replaceContent?: (markdown: string) => void
  setContent?: (markdown: string) => void
  format?: (type: unknown) => void
  updateParagraph?: (type: unknown) => void
  createTable?: (spec: { rows: number; columns: number }) => void
  duplicate?: () => void
  insertParagraph?: (location: 'before' | 'after', text?: string, outMost?: boolean) => void
  deleteParagraph?: () => void
  copyAsPlainText?: () => void
  copyAsRich?: () => void
  copyAsMarkdown?: () => void
  copyAsHtml?: () => void
  pasteAsPlainText?: () => void
}

export type HostCopyMode =
  | 'copyAsPlainText'
  | 'copyAsRich'
  | 'copyAsMarkdown'
  | 'copyAsHtml'

export interface HostClipboardPayload {
  plainText: string
  html: string
}

export interface HostSearchOpt {
  isCaseSensitive?: boolean
  isWholeWord?: boolean
  isRegexp?: boolean
  selectHighlight?: boolean
  isSingle?: boolean
}

export interface HostSearchMatch {
  start: number
  end: number
  match: string
}

export interface HostSearchResult {
  index: number
  matches: HostSearchMatch[]
  value: string
}

export interface HostSearchState {
  value: string
  opt: HostSearchOpt
  index: number
  matches: HostSearchMatch[]
  handle: EditorSearchHandle | null
}

export function createHostSearchState(): HostSearchState {
  return {
    value: '',
    opt: {},
    index: -1,
    matches: [],
    handle: null
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildSearchRegExp(value: string, opt?: HostSearchOpt): RegExp | null {
  if (!value) return null
  const flags = opt?.isCaseSensitive ? 'g' : 'gi'
  const raw = opt?.isRegexp ? value : escapeRegExp(value)
  const pattern = opt?.isWholeWord ? `\\b(?:${raw})\\b` : raw
  try {
    return new RegExp(pattern, flags)
  } catch {
    return null
  }
}

function readHostMarkdown(host: EditorHostPort): string {
  const snap = host.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

function collectHostMatches(markdown: string, regex: RegExp): HostSearchMatch[] {
  const matches: HostSearchMatch[] = []
  regex.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = regex.exec(markdown)) !== null) {
    if (m[0].length === 0) {
      // Align with kernel searchRegexImmediate(): skip zero-width matches and step over surrogate pairs.
      const code = markdown.charCodeAt(regex.lastIndex)
      const isSurrogatePair =
        code >= 0xd800 &&
        code <= 0xdbff &&
        regex.lastIndex + 1 < markdown.length &&
        markdown.charCodeAt(regex.lastIndex + 1) >= 0xdc00 &&
        markdown.charCodeAt(regex.lastIndex + 1) <= 0xdfff
      regex.lastIndex += isSurrogatePair ? 2 : 1
      if (regex.lastIndex > markdown.length) break
      continue
    }
    matches.push({
      start: m.index,
      end: m.index + m[0].length,
      match: m[0]
    })
  }
  return matches
}

function toResult(state: HostSearchState): HostSearchResult {
  return {
    index: state.index,
    matches: state.matches,
    value: state.value
  }
}

export function runHostSetContent(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  markdown: string
): boolean {
  if (legacy?.setContent) {
    legacy.setContent(markdown)
    return true
  }
  if (host) {
    host.setContent(markdown)
    return true
  }
  return false
}

export function runHostSearch(
  host: EditorHostPort,
  value: string,
  opt: HostSearchOpt | undefined,
  state: HostSearchState
): HostSearchResult {
  const shouldSelectHighlight = Boolean(!value && opt?.selectHighlight)
  const restoreMatch =
    shouldSelectHighlight && state.index >= 0 && state.index < state.matches.length
      ? state.matches[state.index]
      : null

  state.handle?.clear()
  state.handle = null
  state.value = value
  state.opt = opt ? { ...opt } : {}
  state.index = -1
  state.matches = []

  if (!value) {
    if (restoreMatch) {
      host.selectRange?.(restoreMatch.start, restoreMatch.end)
    }
    return toResult(state)
  }

  const regex = buildSearchRegExp(value, state.opt)
  if (!regex) {
    return toResult(state)
  }

  const markdown = readHostMarkdown(host)
  const matches = collectHostMatches(markdown, regex)
  state.matches = matches
  state.index = matches.length > 0 ? 0 : -1

  const handle = host.search(value, {
    caseSensitive: Boolean(state.opt.isCaseSensitive),
    wholeWord: Boolean(state.opt.isWholeWord),
    regexp: Boolean(state.opt.isRegexp)
  })
  state.handle = handle
  if (matches.length > 0) {
    handle.jumpTo(0)
  }

  return toResult(state)
}

export function runHostFind(state: HostSearchState, action: unknown): HostSearchResult {
  const len = state.matches.length
  if (len === 0) {
    state.index = -1
    return toResult(state)
  }
  const isPrev = action === 'previous' || action === 'prev'
  const delta = isPrev ? -1 : 1
  const current = state.index < 0 ? 0 : state.index
  const nextIndex = (current + delta + len) % len
  state.index = nextIndex
  state.handle?.jumpTo(nextIndex)
  return toResult(state)
}

export function runHostReplace(
  host: EditorHostPort,
  replacement: string,
  opt: HostSearchOpt | undefined,
  state: HostSearchState
): HostSearchResult {
  if (!state.value || state.matches.length === 0) {
    return toResult(state)
  }
  const mergedOpt: HostSearchOpt = { ...state.opt, ...(opt ?? {}) }
  const isSingle = Boolean(mergedOpt.isSingle)
  const markdown = readHostMarkdown(host)
  let nextMarkdown: string
  let afterPos: number | null = null

  if (isSingle) {
    const targetIdx = state.index >= 0 && state.index < state.matches.length ? state.index : 0
    const target = state.matches[targetIdx]
    if (!target) return toResult(state)
    afterPos = target.start + replacement.length
    nextMarkdown =
      markdown.slice(0, target.start) + replacement + markdown.slice(target.end)
  } else {
    const regex = buildSearchRegExp(state.value, mergedOpt)
    if (!regex) return toResult(state)
    nextMarkdown = markdown.replace(regex, () => replacement)
  }

  if (nextMarkdown !== markdown) {
    host.replaceContent(nextMarkdown)
  }
  const result = runHostSearch(host, state.value, mergedOpt, state)
  if (afterPos !== null && state.matches.length > 0) {
    const threshold = afterPos
    const nextIdx = state.matches.findIndex((m) => m.start >= threshold)
    state.index = nextIdx >= 0 ? nextIdx : 0
    state.handle?.jumpTo(state.index)
    return toResult(state)
  }
  return result
}

export function runHostUndo(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): boolean {
  if (legacy?.undo) {
    legacy.undo()
    return true
  }
  if (host) {
    host.undo()
    return true
  }
  return false
}

export function runHostRedo(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): boolean {
  if (legacy?.redo) {
    legacy.redo()
    return true
  }
  if (host) {
    host.redo()
    return true
  }
  return false
}

export function runHostInlineFormat(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  type: unknown
): boolean {
  if (legacy?.format) {
    legacy.format(type)
    return true
  }
  if (host?.formatInline && typeof type === 'string') {
    return host.formatInline(type)
  }
  return false
}

export function runHostEditParagraph(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  type: unknown
): boolean {
  if (legacy?.updateParagraph) {
    legacy.updateParagraph(type)
    return true
  }
  if (host?.updateParagraph && typeof type === 'string') {
    return host.updateParagraph(type)
  }
  return false
}

export function runHostCreateTable(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  spec: { rows: number; columns: number }
): boolean {
  if (legacy?.createTable) {
    legacy.createTable(spec)
    return true
  }
  if (host?.createTable) {
    return host.createTable(spec)
  }
  return false
}

export function runHostParagraphAction(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  type: unknown
): boolean {
  if (legacy) {
    switch (type) {
      case 'duplicate':
        if (legacy.duplicate) {
          legacy.duplicate()
          return true
        }
        break
      case 'createParagraph':
        if (legacy.insertParagraph) {
          legacy.insertParagraph('after', '', true)
          return true
        }
        break
      case 'deleteParagraph':
        if (legacy.deleteParagraph) {
          legacy.deleteParagraph()
          return true
        }
        break
      default:
        return false
    }
  }
  if (!host) return false
  switch (type) {
    case 'duplicate':
      return host.duplicateParagraph?.() ?? false
    case 'createParagraph':
      return host.createParagraph?.() ?? false
    case 'deleteParagraph':
      return host.deleteParagraph?.() ?? false
    default:
      return false
  }
}

export function runHostRenumberFootnotes(
  host: EditorHostPort | null | undefined,
  legacy: { renumberNumericFootnotes?: () => unknown } | null | undefined
): boolean {
  if (legacy?.renumberNumericFootnotes) {
    legacy.renumberNumericFootnotes()
    return true
  }
  if (host?.renumberNumericFootnotes) {
    return host.renumberNumericFootnotes()
  }
  return false
}

export function getHostMarkdownSnapshot(
  host: EditorHostPort | null | undefined,
  legacy: unknown,
  readLegacySnapshot: () => string,
  flushHost?: () => void
): string {
  if (legacy) {
    return readLegacySnapshot()
  }
  if (host) {
    flushHost?.()
    const snapshot = host.captureSnapshot()
    try {
      return snapshot.toMarkdownString()
    } finally {
      snapshot.release()
    }
  }
  return ''
}

export function runHostSelectAll(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): boolean {
  if (legacy?.hasFocus && legacy.selectAll) {
    if (!legacy.hasFocus()) return false
    legacy.selectAll()
    return true
  }
  if (host && host.hasFocus()) {
    host.selectAll()
    return true
  }
  return false
}

export type HostTocItem = EditorTocItem & {
  githubSlug: string
  [key: string]: unknown
}

export function getHostToc(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined
): HostTocItem[] {
  const raw = legacy?.getTOC ? legacy.getTOC() : (host?.getTOC() ?? [])
  return raw.map((item) => {
    const githubSlug = (item as { githubSlug?: unknown }).githubSlug
    return {
      ...item,
      githubSlug: typeof githubSlug === 'string' ? githubSlug : item.slug
    }
  })
}

export interface InkivayaMenuSelectionChange {
  start: {
    key: string
    offset: number
    type: string
    block: { text?: string; functionType: string }
  }
  end: {
    key: string
    offset: number
    type: string
    block: { functionType: string }
  }
  affiliation: Array<{ type: string; functionType?: string }>
  hasFrontMatter: boolean
}

export function buildInkivayaSelectionChange(
  host: EditorHostPort | null | undefined,
  container: HTMLElement | null | undefined
): InkivayaMenuSelectionChange | null {
  if (!host || !container) return null
  const range = host.getSelectionBlockRange?.() ?? null
  const blockIndex = range?.[0] ?? null
  if (blockIndex === null || blockIndex < 0) return null

  let blockEl = container.querySelector(`[data-block-index="${blockIndex}"]`)
  if (!blockEl) {
    for (const candidate of Array.from(container.querySelectorAll('[data-fenced-end]'))) {
      const start = Number(candidate.getAttribute('data-block-index'))
      const end = Number(candidate.getAttribute('data-fenced-end'))
      if (Number.isInteger(start) && Number.isInteger(end) && blockIndex >= start && blockIndex <= end) {
        blockEl = candidate
        break
      }
    }
  }
  const blockKind = blockEl?.getAttribute('data-block-kind') ?? ''
  const isCodeBlock =
    blockKind === 'code' ||
    Boolean(blockEl?.matches?.('pre.mu-code-block')) ||
    Boolean(blockEl?.closest?.('pre.mu-code-block, [data-block-kind="code"]'))

  const functionType = isCodeBlock ? 'codeContent' : 'paragraphContent'
  const key = `inkivaya-block-${blockIndex}`
  return {
    start: {
      key,
      offset: 0,
      type: 'span',
      block: { functionType }
    },
    end: {
      key,
      offset: 0,
      type: 'span',
      block: { functionType }
    },
    affiliation: isCodeBlock ? [{ type: 'pre', functionType: 'code' }] : [],
    hasFrontMatter: false
  }
}

export function isHostCommandReadyForFocus(
  host: EditorHostPort | null | undefined,
  container: HTMLElement | null | undefined
): boolean {
  if (!host) return false
  if (container && container.style?.visibility === 'hidden') return false
  if (!host.hasFocus()) {
    container?.focus?.()
    host.focus()
  }
  return host.hasFocus()
}

function defaultWriteClipboardFlavors(payload: HostClipboardPayload): void {
  if (typeof document === 'undefined') return
  const onCopy = (event: ClipboardEvent): void => {
    const data = event.clipboardData
    if (!data) return
    event.preventDefault()
    data.setData('text/plain', payload.plainText)
    data.setData('text/html', payload.html)
  }
  document.addEventListener('copy', onCopy, { once: true })
  try {
    if (typeof document.execCommand === 'function') {
      document.execCommand('copy')
    }
  } finally {
    document.removeEventListener('copy', onCopy)
  }
}

const ARTICLE_OPEN_TAG = '<article class="markdown-body">'
const ARTICLE_CLOSE_TAG = '</article>'

function renderSanitizedCopyHtml(
  markdown: string,
  options?: { strictDoubleTildeStrikethrough?: boolean }
): string {
  const articleHtml = emitMarkdownArticleHtml(markdown, {
    strictDoubleTildeStrikethrough: options?.strictDoubleTildeStrikethrough
  })
  const innerHtml =
    articleHtml.startsWith(ARTICLE_OPEN_TAG) && articleHtml.endsWith(ARTICLE_CLOSE_TAG)
      ? articleHtml.slice(ARTICLE_OPEN_TAG.length, articleHtml.length - ARTICLE_CLOSE_TAG.length)
      : articleHtml
  return sanitize(innerHtml, EXPORT_DOMPURIFY_CONFIG)
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/
const HR_RE = /^ {0,3}(?:[-*_][ \t]*){3,}$/
const TABLE_DELIM_LINE_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/

function markdownToPlainText(markdown: string): string {
  const lines = markdown.replace(/\r\n|\r/g, '\n').split('\n')
  const out: string[] = []
  let fenceChar = ''
  let fenceLen = 0

  for (const rawLine of lines) {
    if (fenceChar) {
      const closeRe = new RegExp(`^ {0,3}\\${fenceChar}{${fenceLen},}[ \\t]*$`)
      if (closeRe.test(rawLine)) {
        fenceChar = ''
        fenceLen = 0
        continue
      }
      out.push(rawLine)
      continue
    }

    const fenceMatch = FENCE_OPEN_RE.exec(rawLine)
    if (fenceMatch) {
      fenceChar = fenceMatch[1][0]
      fenceLen = fenceMatch[1].length
      continue
    }

    const trimmed = rawLine.trim()
    if (!trimmed) {
      out.push('')
      continue
    }
    if (HR_RE.test(rawLine) || TABLE_DELIM_LINE_RE.test(trimmed)) {
      continue
    }

    let line = rawLine.replace(/^ {0,3}(?:>[ \t]?)+/, '')
    line = line.replace(/^ {0,3}#{1,6}[ \t]+/, '').replace(/[ \t]+#+[ \t]*$/, '')
    line = line.replace(/^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '$1')

    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const cells = line
        .trim()
        .slice(1, -1)
        .split('|')
        .map((c) => stripInlineMarkdown(c))
      out.push(cells.join('\t'))
      continue
    }

    out.push(stripInlineMarkdown(line))
  }

  return out.join('\n')
}

function dispatchPlainTextPaste(plainText: string): boolean {
  if (!plainText || typeof document === 'undefined') {
    return false
  }
  const target =
    document.querySelector('[data-inkiva-editor-root]') ??
    document.querySelector('.editor-component') ??
    document.activeElement
  if (!(target instanceof HTMLElement)) {
    return false
  }
  if (typeof DataTransfer !== 'undefined' && typeof ClipboardEvent !== 'undefined') {
    const dt = new DataTransfer()
    dt.setData('text/plain', plainText)
    target.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true
      })
    )
    return true
  }
  const ev = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? plainText : '')
    }
  })
  target.dispatchEvent(ev)
  return true
}

function readPlainTextFromClipboard(): Promise<string> {
  const g = globalThis as {
    window?: { electron?: { clipboard?: { readText?: () => Promise<string> } } }
    navigator?: { clipboard?: { readText?: () => Promise<string> } }
  }
  const electronRead = g.window?.electron?.clipboard?.readText
  if (typeof electronRead === 'function') {
    return electronRead().then((text) => (typeof text === 'string' ? text : ''))
  }
  const navRead = g.navigator?.clipboard?.readText
  if (typeof navRead === 'function') {
    return navRead().then((text) => (typeof text === 'string' ? text : ''))
  }
  return Promise.resolve('')
}

export interface HostCopyPasteOptions {
  readonly strictDoubleTildeStrikethrough?: boolean
}

export function runHostCopyPaste(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  method: HostCopyMode | 'pasteAsPlainText',
  writeClipboard: (payload: HostClipboardPayload) => void = defaultWriteClipboardFlavors,
  options?: HostCopyPasteOptions
): boolean {
  if (legacy && typeof legacy[method] === 'function') {
    legacy[method]()
    return true
  }
  if (!host) {
    return false
  }
  if (method === 'pasteAsPlainText') {
    void readPlainTextFromClipboard().then((plainText) => {
      dispatchPlainTextPaste(plainText)
    }).catch(() => {})
    return true
  }
  const selected = host.getSelectedText?.() ?? ''
  const markdown = selected.length > 0 ? selected : readHostMarkdown(host)

  if (method === 'copyAsMarkdown') {
    writeClipboard({ plainText: markdown, html: '' })
    return true
  }

  if (method === 'copyAsPlainText') {
    writeClipboard({ plainText: markdownToPlainText(markdown), html: '' })
    return true
  }

  const sanitizedHtml = renderSanitizedCopyHtml(markdown, {
    strictDoubleTildeStrikethrough: options?.strictDoubleTildeStrikethrough
  })
  if (method === 'copyAsHtml') {
    writeClipboard({ plainText: sanitizedHtml, html: '' })
    return true
  }

  // copyAsRich: theme-free light container with sanitized HTML in text/html, markdown source in text/plain.
  const lightHtml = `<div style="background-color:#ffffff;color:#1f2328;">\n${sanitizedHtml}\n</div>`
  writeClipboard({ plainText: markdown, html: lightHtml })
  return true
}

export function applyHostMarkdown(
  host: EditorHostPort | null | undefined,
  legacy: LegacyEditorActionsLike | null | undefined,
  markdown: string,
  options?: { readonly allowReadOnly?: boolean }
): boolean {
  if (legacy) {
    if (typeof legacy.replaceContent === 'function') {
      legacy.replaceContent(markdown)
      return true
    }
    if (typeof legacy.setContent === 'function') {
      legacy.setContent(markdown)
      return true
    }
  }
  if (host) {
    if (options) {
      host.replaceContent(markdown, options)
    } else {
      host.replaceContent(markdown)
    }
    return true
  }
  return false
}
