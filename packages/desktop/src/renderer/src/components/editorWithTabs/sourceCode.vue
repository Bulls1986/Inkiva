<template>
  <div
    ref="sourceCodeContainer"
    class="source-code"
  />
</template>

<script setup lang="ts">
import { ref, shallowRef, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { findMarkdownHeadingLine, scrollSourceEditorToLine } from '@/util/sourceModeToc'
import { pickAuthorImageLocation } from '@shared/pdf/authorImageDimensions'
import bus, { type BusEvents } from '../../bus'
import { storeToRefs } from 'pinia'
import codeMirror, {
  type Cm6EditorAdapter,
  setCursorAtFirstLine,
  setTextDirection
} from '../../codeMirror'
import { clampLineNumber } from '../../util/lineNavigation'
import { replaceSourceImageById } from '@/components/common/inputGuards'
import { resolveSourceLanguageMode } from '@shared/plainTextFiles'
import { isMarkdownWysiwygTransitionSafe, renumberNumericFootnotes, wordCount as getWordCount } from '@/util/markdownUtils'
import { adjustCursor } from '../../util'
import { EXTREME_DOCUMENT_VIEWPORT_MARGIN } from '@/util/largeDocumentMode'
import { SourceSnapshotScheduler } from './sourceCodeHotPath'
import { documentRevisionSnapshots } from '@/services/documentRevisionSnapshot'

// CodeMirror 6 adapter in src/renderer/src/codeMirror/index.ts
type CMInstance = Cm6EditorAdapter | null
type CMCursor = { line: number; ch: number }

interface MuyaIndexCursorLike {
  anchor: CMCursor
  focus: CMCursor
}

import { formatCjkMarkdown } from '@shared/markdown/cjkMarkdownFormatter'
import { lineChToUtf16Offset } from '@/editor/inkivayaEditorCommands'
import {
  shiftHeadingsInRange,
  shiftMarkdownHeadings,
  type HeadingShiftDirection
} from '@shared/markdown/headingShift'
import { transformSelectedText } from '@shared/snippets/textTransform'
import type { TextTransformKind } from '@shared/types/snippets'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  markdown?: string
  muyaIndexCursor?: unknown
  textDirection: string
  degraded?: boolean
}>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const sourceCodeContainer = ref<HTMLDivElement | null>(null)

const editor = shallowRef<CMInstance>(null)
const commitTimer = ref<ReturnType<typeof setTimeout> | null>(null)
const viewDestroyed = ref(false)
const tabId = ref<string | null>(null)
let applyingFileChange = false
let hasSourceEdits = false
const sourceSnapshotScheduler = new SourceSnapshotScheduler()
let latestMarkdown = props.markdown ?? ''
let latestWordCount: ReturnType<typeof getWordCount> | undefined

const { sourceCode } = storeToRefs(preferencesStore)

const isSourceSurface = (): boolean => sourceCode.value || props.degraded === true
const { currentFile: currentTab } = storeToRefs(editorStore)

type SourceSearchOptions = {
  isCaseSensitive?: boolean
  isWholeWord?: boolean
  isRegexp?: boolean
}

type SourceSearchMatch = { start: number; end: number; match: string }
let sourceSearchValue = ''
let sourceSearchOptions: SourceSearchOptions = {}
let sourceSearchMatches: SourceSearchMatch[] = []
let sourceSearchIndex = -1

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const buildSourceSearchRegExp = (value: string, options: SourceSearchOptions): RegExp | null => {
  if (!value) return null
  const pattern = options.isRegexp ? value : escapeRegExp(value)
  const boundedPattern = options.isWholeWord ? `\\b(?:${pattern})\\b` : pattern
  const flags = options.isCaseSensitive ? 'g' : 'gi'
  try {
    return new RegExp(boundedPattern, flags)
  } catch {
    return null
  }
}

const collectSourceSearchMatches = (markdown: string, regex: RegExp): SourceSearchMatch[] => {
  const matches: SourceSearchMatch[] = []
  regex.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(markdown)) !== null) {
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      match: match[0]
    })
    if (match[0].length === 0) {
      regex.lastIndex += 1
    }
  }
  return matches
}

const revealSourceSearchMatch = (index: number): void => {
  const cm = editor.value
  const match = sourceSearchMatches[index]
  if (!cm || !match) return
  const from = cm.posFromIndex(match.start)
  const to = cm.posFromIndex(match.end)
  cm.setSelection(from, to)
  scrollSourceEditorToLine(cm, from.line, sourceCodeContainer.value)
}

const publishSourceSearch = (): void => {
  editorStore.SEARCH({
    index: sourceSearchIndex,
    matches: sourceSearchMatches,
    value: sourceSearchValue
  })
}

const handleSourceSearch = (payload: unknown): void => {
  if (!isSourceSurface() || !editor.value) return
  const { value, opt } = payload as { value: string; opt?: SourceSearchOptions }
  sourceSearchValue = value ?? ''
  sourceSearchOptions = opt ? { ...opt } : {}
  sourceSearchMatches = []
  sourceSearchIndex = -1
  if (!sourceSearchValue) {
    publishSourceSearch()
    return
  }

  const regex = buildSourceSearchRegExp(sourceSearchValue, sourceSearchOptions)
  if (!regex) {
    publishSourceSearch()
    return
  }
  const markdown = editor.value.getValue() as string
  sourceSearchMatches = collectSourceSearchMatches(markdown, regex)
  sourceSearchIndex = sourceSearchMatches.length ? 0 : -1
  publishSourceSearch()
  if (sourceSearchIndex >= 0) revealSourceSearchMatch(sourceSearchIndex)
}

const handleSourceReplace = (payload: unknown): void => {
  if (!isSourceSurface() || !editor.value) return
  if (currentTab.value?.isReadOnly) {
    editorStore.NOTIFY_READ_ONLY_BLOCKED()
    return
  }
  if (!sourceSearchValue || sourceSearchMatches.length === 0) return

  const { value, opt } = payload as {
    value: string
    opt?: SourceSearchOptions & { isSingle?: boolean }
  }
  const replacement = value ?? ''
  const mergedOpt: SourceSearchOptions & { isSingle?: boolean } = {
    ...sourceSearchOptions,
    ...(opt ?? {})
  }
  const cm = editor.value
  let afterPos: number | null = null

  if (mergedOpt.isSingle) {
    const targetIdx =
      sourceSearchIndex >= 0 && sourceSearchIndex < sourceSearchMatches.length
        ? sourceSearchIndex
        : 0
    const target = sourceSearchMatches[targetIdx]
    if (!target) return
    afterPos = target.start + replacement.length
    const from = cm.posFromIndex(target.start)
    const to = cm.posFromIndex(target.end)
    cm.operation(() => {
      cm.replaceRange(replacement, from, to, 'replace')
    })
  } else {
    const regex = buildSourceSearchRegExp(sourceSearchValue, mergedOpt)
    if (!regex) return
    const markdown = cm.getValue() as string
    const nextMarkdown = markdown.replace(regex, () => replacement)
    if (nextMarkdown !== markdown) {
      cm.operation(() => {
        const lastLine = Math.max(0, cm.lineCount() - 1)
        const lastCh = cm.getLine(lastLine)?.length ?? 0
        cm.replaceRange(nextMarkdown, { line: 0, ch: 0 }, { line: lastLine, ch: lastCh }, 'replace')
      })
    }
  }

  sourceSearchOptions = {
    isCaseSensitive: mergedOpt.isCaseSensitive,
    isWholeWord: mergedOpt.isWholeWord,
    isRegexp: mergedOpt.isRegexp
  }
  const nextRegex = buildSourceSearchRegExp(sourceSearchValue, sourceSearchOptions)
  sourceSearchMatches = nextRegex
    ? collectSourceSearchMatches(cm.getValue() as string, nextRegex)
    : []
  if (sourceSearchMatches.length === 0) {
    sourceSearchIndex = -1
  } else if (afterPos !== null) {
    const threshold = afterPos
    const nextIdx = sourceSearchMatches.findIndex((m) => m.start >= threshold)
    sourceSearchIndex = nextIdx >= 0 ? nextIdx : 0
  } else {
    sourceSearchIndex = 0
  }
  publishSourceSearch()
  if (sourceSearchIndex >= 0) revealSourceSearchMatch(sourceSearchIndex)
}

const handleSourceFindAction = (action: unknown): void => {
  if (!isSourceSurface() || sourceSearchMatches.length === 0) return
  const delta = action === 'previous' ? -1 : 1
  sourceSearchIndex = (sourceSearchIndex + delta + sourceSearchMatches.length) % sourceSearchMatches.length
  publishSourceSearch()
  revealSourceSearchMatch(sourceSearchIndex)
}

const handleLocateExportImage = ({
  index,
  alt,
  displayName
}: BusEvents['locate-export-image-in-editor']): void => {
  if (!isSourceSurface() || !editor.value) return
  const cm = editor.value
  const markdown = (cm.getValue() as string) ?? ''
  const target = pickAuthorImageLocation(markdown, { index, alt, displayName })
  if (!target) return
  const from = { line: target.line, ch: target.ch }
  const to = { line: target.line, ch: target.ch + Math.max(1, target.length) }
  cm.setSelection(from, to)
  scrollSourceEditorToLine(cm, target.line, sourceCodeContainer.value)
  cm.focus()
}

const isValidMuyaIndexCursor = (cursor: unknown): cursor is MuyaIndexCursorLike => {
  const c = cursor as MuyaIndexCursorLike | null | undefined
  return !!(c && c.anchor && c.focus)
}

watch(
  () => props.textDirection,
  (value, oldValue) => {
    if (value !== oldValue && editor.value) {
      setTextDirection(editor.value, value)
    }
  }
)

const getCursor = (cm: Cm6EditorAdapter) => {
  let focus = cm.getCursor('head')
  let anchor = cm.getCursor('anchor')

  const convertToMuyaCursor = (cursor: CMCursor) => {
    const line = cm.getLine(cursor.line)
    const preLine = cm.getLine(cursor.line - 1)
    const nextLine = cm.getLine(cursor.line + 1)
    return adjustCursor(
      cursor,
      preLine,
      line,
      nextLine,
      (lineNumber) => {
        return cm.getLine(lineNumber)
      },
      cm.lineCount()
    )
  }

  anchor = convertToMuyaCursor(anchor) // Selection start as Muya cursor
  focus = convertToMuyaCursor(focus) // Selection end as Muya cursor

  // Normalize cursor that `anchor` is always before `focus` because
  // this is the expected behavior in Muya.
  if (anchor && focus && anchor.line > focus.line) {
    const tmpCursor = focus
    focus = anchor
    anchor = tmpCursor
  }
  return { focus, anchor }
}

const getMarkdownAndCursor = (cm: CMInstance) => {
  if (!cm) {
    return {
      cursor: {
        focus: { line: 0, ch: 0 },
        anchor: { line: 0, ch: 0 }
      },
      markdown: latestMarkdown
    }
  }
  return { cursor: getCursor(cm), markdown: latestMarkdown }
}

const commitWordCount = (id: string, markdown: string): void => {
  const revision = documentRevisionSnapshots.currentRevision(id)
  const wordCount = documentRevisionSnapshots.getWordCount(id, revision, () =>
    getWordCount(markdown, { excludeFrontmatter: preferencesStore.wordCountExcludeFrontmatter })
  )
  latestWordCount = wordCount
  editorStore.LISTEN_FOR_CONTENT_CHANGE({
    id,
    revision,
    markdown: documentRevisionSnapshots.readMarkdown(id, revision) ?? markdown,
    wordCount,
    preserveTrailingNewlines: true
  })
}

const captureSourceSnapshot = (id: string, revision: number, cm: Cm6EditorAdapter): void => {
  if (viewDestroyed.value || tabId.value !== id) return
  if (documentRevisionSnapshots.currentRevision(id) !== revision) return
  const markdown = cm.getValue() as string
  latestMarkdown = markdown
  documentRevisionSnapshots.seedMarkdown(id, revision, markdown)
  editorStore.LISTEN_FOR_CONTENT_CHANGE({
    id,
    markdown,
    revision,
    muyaIndexCursor: getCursor(cm),
    preserveTrailingNewlines: true
  })
}

const flushSourceSnapshot = (): void => {
  if (tabId.value) sourceSnapshotScheduler.flush(tabId.value)
}

/**
 * This is to write the OLD content of the editor before switching to another tab
 * @param id
 */
const prepareTabSwitch = () => {
  if (commitTimer.value) {
    clearTimeout(commitTimer.value)
    commitTimer.value = null
  }
  if (tabId.value) {
    const id = tabId.value
    flushSourceSnapshot()
    const { cursor, markdown: newMarkdown } = getMarkdownAndCursor(editor.value)
    const revision = documentRevisionSnapshots.currentRevision(id)
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id,
      revision,
      markdown: documentRevisionSnapshots.readMarkdown(id, revision) ?? newMarkdown,
      muyaIndexCursor: cursor,
      // The word-count timer is metadata-only. Reuse the last completed value
      // at a tab boundary so a large source document does not pay another full
      // text scan in the tab-switch critical path.
      wordCount: documentRevisionSnapshots.readWordCount(id, revision) ?? latestWordCount,
      preserveTrailingNewlines: true
    })
    tabId.value = null
  }
}

interface FileChangePayloadLike {
  id: string
  markdown?: string
  muyaIndexCursor?: unknown
  isBatchReplace?: boolean
  batchReplaceMode?: 'dirty-draft' | 'sync-saved'
}

const handleFileChange = (payload: unknown) => {
  const {
    id,
    markdown: newMarkdown,
    muyaIndexCursor,
    isBatchReplace,
    batchReplaceMode
  } = payload as FileChangePayloadLike
  if (!editor.value) return

  // On same-tab reload (external file change), preserve scroll across
  // setValue. Snapshot every plausible scroll element (the outer
  // .source-code div, CodeMirror's own scroller, and the nearest scrollable
  // ancestor) and restore each, since which one is actually active depends
  // on CodeMirror's height:auto + outer overflow:auto interplay. Re-apply
  // on nextTick and the next animation frame to outlast layout side-effects
  // from sibling handlers: muya editor.vue also listens for file-changed.
  // A cross-tab switch must instead commit the outgoing tab's state; the
  // fresh markdown from disk would otherwise overwrite uncommitted edits.
  const isSameTabReload = tabId.value && tabId.value === id
  const scrollTargets: Array<{ el: HTMLElement; top: number }> = []
  if (isSameTabReload) {
    const seen = new Set<HTMLElement>()
    const consider = (el: HTMLElement | null | undefined) => {
      if (el && !seen.has(el)) {
        seen.add(el)
        scrollTargets.push({ el, top: el.scrollTop })
      }
    }
    consider(sourceCodeContainer.value)
    consider(editor.value.getScrollerElement?.() as HTMLElement | null | undefined)
    let node: HTMLElement | null = sourceCodeContainer.value?.parentElement ?? null
    while (node && node !== document.body) {
      const overflowY = window.getComputedStyle(node).overflowY
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        node.scrollHeight > node.clientHeight
      ) {
        consider(node)
        break
      }
      node = node.parentElement
    }
  } else {
    prepareTabSwitch()
    tabId.value = id
  }

  if (typeof newMarkdown === 'string') {
    const isBatchReplaceUpdate = Boolean(isSameTabReload && isBatchReplace)
    hasSourceEdits = isBatchReplaceUpdate && batchReplaceMode === 'dirty-draft'
    latestMarkdown = newMarkdown
    applyingFileChange = true
    try {
      if (isBatchReplaceUpdate) {
        const cm = editor.value
        cm.operation(() => {
          const lastLine = Math.max(0, cm.lineCount() - 1)
          const lastCh = cm.getLine(lastLine)?.length ?? 0
          cm.replaceRange(
            newMarkdown,
            { line: 0, ch: 0 },
            { line: lastLine, ch: lastCh },
            'batch-replace'
          )
        })
      } else {
        editor.value.setValue(newMarkdown)
      }
    } finally {
      applyingFileChange = false
    }
  }

  // t('editor.sourceCode.cursorNullComment')
  if (isValidMuyaIndexCursor(muyaIndexCursor)) {
    const { anchor, focus } = muyaIndexCursor

    editor.value.setSelection(anchor, focus, { scroll: true }) // Scroll the focus into view.
  } else if (scrollTargets.length) {
    const restoreScroll = () => {
      for (const { el, top } of scrollTargets) el.scrollTop = top
    }
    restoreScroll()
    nextTick(restoreScroll)
    requestAnimationFrame(restoreScroll)
  } else {
    setCursorAtFirstLine(editor.value)
  }
}

const handleNavigateDocumentLine = (payload: unknown) => {
  const cm = editor.value
  if (!cm || !payload || typeof payload !== 'object') return
  const { documentId, line, column } = payload as {
    documentId?: string
    line?: number
    column?: number
  }
  if (!documentId || tabId.value !== documentId || typeof line !== 'number') return
  const totalLines = Math.max(1, cm.lineCount())
  const targetLine = clampLineNumber(line, totalLines) - 1
  const lineTextLength = cm.getLine(targetLine)?.length ?? 0
  const targetCh = Math.min(
    lineTextLength,
    Math.max(0, typeof column === 'number' && column > 0 ? Math.trunc(column) - 1 : 0)
  )
  cm.setCursor({ line: targetLine, ch: targetCh })
  cm.scrollIntoView({ line: targetLine, ch: targetCh }, 120)
}

const handleInvalidateImageCache = () => {
  if (editor.value) {
    editor.value.invalidateImageCache()
  }
}

const handleSelectAll = () => {
  if (!isSourceSurface()) {
    return
  }

  if (editor.value && editor.value.hasFocus()) {
    editor.value.execCommand('selectAll')
  } else {
    const activeElement = document.activeElement as HTMLElement | null
    const nodeName = activeElement?.nodeName
    if (nodeName === 'INPUT' || nodeName === 'TEXTAREA') {
      const selectable = activeElement as HTMLInputElement | HTMLTextAreaElement | null
      if (selectable && typeof selectable.select === 'function') {
        selectable.select()
      }
    }
  }
}

const handleUndo = () => {
  if (!isSourceSurface()) {
    return
  }

  if (editor.value) {
    editor.value.execCommand('undo')
  }
}

const handleRedo = () => {
  if (!isSourceSurface()) {
    return
  }

  if (editor.value) {
    editor.value.execCommand('redo')
  }
}

const handleRenumberFootnotes = () => {
  if (!isSourceSurface() || !editor.value) {
    return
  }

  const cm = editor.value
  const current = cm.getValue() as string
  const res = renumberNumericFootnotes(current)
  if (!res.changed) {
    return
  }

  const prevCursor = cm.getCursor()
  const scrollInfo = cm.getScrollInfo()
  const lastLine = cm.lastLine()
  const lastCh = cm.getLine(lastLine)?.length ?? 0

  cm.operation(() => {
    cm.replaceRange(
      res.markdown,
      { line: 0, ch: 0 },
      { line: lastLine, ch: lastCh },
      '+renumberFootnotes'
    )
    const nextLastLine = cm.lastLine()
    const targetLine = Math.min(prevCursor.line, nextLastLine)
    const targetCh = Math.min(prevCursor.ch, cm.getLine(targetLine)?.length ?? 0)
    cm.setCursor({ line: targetLine, ch: targetCh })
    cm.scrollTo(scrollInfo.left, scrollInfo.top)
  })
}

const { t } = useI18n()

const TRANSFORM_LABEL_KEYS: Record<TextTransformKind, string> = {
  uppercase: 'editor.textTransform.uppercase',
  lowercase: 'editor.textTransform.lowercase',
  'title-case': 'editor.textTransform.titleCase',
  'sentence-case': 'editor.textTransform.sentenceCase',
  'merge-lines': 'editor.textTransform.mergeLines',
  'smart-quotes': 'editor.textTransform.smartQuotes',
  'cjk-fullwidth': 'editor.textTransform.cjkFullwidth',
  'cjk-halfwidth': 'editor.textTransform.cjkHalfwidth'
}

const handleTransformText = (kind: unknown) => {
  if (!isSourceSurface() || !editor.value || currentTab.value?.isReadOnly) {
    return
  }
  const transformKind = kind as TextTransformKind
  if (!TRANSFORM_LABEL_KEYS[transformKind]) {
    return
  }
  const cm = editor.value
  const selected = cm.getSelection() as string
  if (!selected) return
  const next = transformSelectedText(selected, transformKind)
  if (next === selected) return
  cm.replaceSelection(next)
  bus.emit('editor:transform-text-feedback', {
    label: t('editor.textTransform.feedback', {
      action: t(TRANSFORM_LABEL_KEYS[transformKind])
    })
  })
}

const handleShiftHeadings = (payload: unknown) => {
  if (!isSourceSurface() || !editor.value || currentTab.value?.isReadOnly || currentTab.value?.isLocked) {
    return
  }
  const req = payload as { direction?: HeadingShiftDirection; scope?: string } | undefined
  const direction = req?.direction
  if (direction !== 'promote' && direction !== 'demote') {
    return
  }
  const cm = editor.value
  const current = cm.getValue() as string
  const forceDocument = req?.scope === 'document'
  const fromPos = cm.getCursor('from') as CMCursor
  const toPos = cm.getCursor('to') as CMCursor
  const startOffset = forceDocument ? 0 : lineChToUtf16Offset(current, fromPos.line, fromPos.ch)
  const endOffset = forceDocument ? 0 : lineChToUtf16Offset(current, toPos.line, toPos.ch)
  const rangeRes =
    !forceDocument && startOffset !== endOffset
      ? shiftHeadingsInRange(current, startOffset, endOffset, direction)
      : null
  const res = rangeRes ?? shiftMarkdownHeadings(current, direction)
  if (!res.changed) {
    return
  }
  const scrollInfo = cm.getScrollInfo()
  const lastLine = cm.lastLine()
  const lastCh = cm.getLine(lastLine)?.length ?? 0
  cm.operation(() => {
    cm.replaceRange(
      res.markdown,
      { line: 0, ch: 0 },
      { line: lastLine, ch: lastCh },
      'shiftHeadings'
    )
    if (rangeRes) {
      cm.setSelection(cm.posFromIndex(rangeRes.nextStartOffset), cm.posFromIndex(rangeRes.nextEndOffset))
    } else {
      const nextLastLine = cm.lastLine()
      const targetLine = Math.min(fromPos.line, nextLastLine)
      const targetCh = Math.min(fromPos.ch, cm.getLine(targetLine)?.length ?? 0)
      cm.setCursor({ line: targetLine, ch: targetCh })
    }
    cm.scrollTo(scrollInfo.left, scrollInfo.top)
  })
}

const handleFormatCjkMarkdown = () => {
  if (!isSourceSurface() || !editor.value) {
    return
  }
  const cm = editor.value
  if (currentTab.value?.isReadOnly) {
    return
  }
  const current = cm.getValue() as string
  const res = formatCjkMarkdown(current)
  if (!res.changed) {
    return
  }

  const prevCursor = cm.getCursor()
  const scrollInfo = cm.getScrollInfo()
  const lastLine = cm.lastLine()
  const lastCh = cm.getLine(lastLine)?.length ?? 0

  cm.operation(() => {
    cm.replaceRange(
      res.markdown,
      { line: 0, ch: 0 },
      { line: lastLine, ch: lastCh },
      '+formatCjkMarkdown'
    )
    const nextLastLine = cm.lastLine()
    const targetLine = Math.min(prevCursor.line, nextLastLine)
    const targetCh = Math.min(prevCursor.ch, cm.getLine(targetLine)?.length ?? 0)
    cm.setCursor({ line: targetLine, ch: targetCh })
    cm.scrollTo(scrollInfo.left, scrollInfo.top)
  })
}

interface ImageActionPayload {
  id: string
  result: string
  alt: string
}

const handleImageAction = (payload: unknown) => {
  if (!editor.value) return
  const { id, result, alt } = payload as ImageActionPayload
  const value: string = editor.value.getValue()
  const focus = editor.value.getCursor('focus')
  const anchor = editor.value.getCursor('anchor')
  const lines: string[] = value.split('\n')
  const index = lines.findIndex((line: string) => line.indexOf(id) > 0)

  if (index > -1) {
    const oldLine = lines[index]
    const replaced = replaceSourceImageById(oldLine, id, alt, result)
    lines[index] = replaced.nextLine
    const newValue = lines.join('\n')
    hasSourceEdits = true
    editor.value.setValue(newValue)
    const match = replaced.match
    if (!match) {
      // t('editor.sourceCode.imageStructureDeletedComment')
      return
    }
    const range = {
      start: match.index,
      end: match.index + match[1].length
    }
    const delta = alt.length + result.length + 5 - match[1].length

    const adjustPointer = (pointer: CMCursor) => {
      if (!pointer) {
        return
      }
      if (pointer.line !== index) {
        return
      }
      if (pointer.ch <= range.start) {
        // do nothing.
      } else if (pointer.ch > range.start && pointer.ch < range.end) {
        pointer.ch = range.start + alt.length + result.length + 5
      } else {
        pointer.ch += delta
      }
    }

    adjustPointer(focus)
    adjustPointer(anchor)
    if (focus && anchor && editor.value) {
      editor.value.setSelection(anchor, focus, { scroll: true })
    } else if (editor.value) {
      setCursorAtFirstLine(editor.value)
    }
  }
}

const saveContent = (cm: Cm6EditorAdapter) => {
  // The CodeMirror change event is the P0 input boundary. Mark the tab dirty
  // and persist the caret synchronously, but defer the O(document-size)
  // `getValue()` snapshot until the coalesced idle timer or a hard boundary.
  if (!viewDestroyed.value) {
    if (tabId.value) {
      hasSourceEdits = true
      const id = tabId.value
      const revision = editorStore.MARK_CONTENT_DIRTY(id)
      editorStore.PERSIST_MUYA_INDEX_CURSOR(id, getCursor(cm))
      sourceSnapshotScheduler.request(id, revision, (latestRevision) =>
        captureSourceSnapshot(id, latestRevision, cm)
      )

      // Word counting scans the whole source text. Keep it out of the
      // CodeMirror change callback and publish it once the user pauses. Flush
      // the pending snapshot first so this timer never performs a second full
      // document read.
      if (commitTimer.value) clearTimeout(commitTimer.value)
      commitTimer.value = setTimeout(() => {
        commitTimer.value = null
        if (viewDestroyed.value || tabId.value !== id) return
        sourceSnapshotScheduler.flush(id)
        commitWordCount(id, latestMarkdown)
      }, 120)
    } else {
      // This may occur during tab switching but should not occur otherwise.
      console.warn('LISTEN_FOR_CONTENT_CHANGE: Cannot commit changes because not tab id was set!')
    }
  }
}

const saveCursor = (cm: Cm6EditorAdapter) => {
  if (viewDestroyed.value || applyingFileChange || !tabId.value) return
  editorStore.PERSIST_MUYA_INDEX_CURSOR(tabId.value, getCursor(cm))
}

const listenChange = () => {
  if (!editor.value) return
  editor.value.on('change', (cm) => {
    if (!applyingFileChange && cm) saveContent(cm as Cm6EditorAdapter)
  })
  editor.value.on('cursorActivity', (cm) => {
    if (cm) saveCursor(cm as Cm6EditorAdapter)
  })
}

// #3580: in Source Code mode the WYSIWYG container is hidden, so the
// `scroll-to-header` bus event (emitted when a TOC entry is clicked) must scroll
// CodeMirror instead. Resolve the TOC entry to its heading line in the source.
const handleScrollToHeader = (slug: unknown) => {
  if (!editor.value) return
  const index = editorStore.listToc.findIndex((item) => item.slug === slug)
  if (index < 0) return
  const line = findMarkdownHeadingLine(editor.value.getValue(), index)
  if (line < 0) return
  // `.source-code` is the scroll container (CodeMirror renders full-height with
  // viewportMargin: Infinity, so its own scroller never scrolls).
  scrollSourceEditorToLine(editor.value, line, sourceCodeContainer.value)
}

const handleEditorFocus = (): void => {
  if (!isSourceSurface() || !editor.value) return
  editor.value.focus()
}

const handleSourceModeExitReadiness = (
  request: {
    documentId: string
    resolve: (safe: boolean) => void
  }
): void => {
  if (!editor.value || tabId.value !== request.documentId) {
    request.resolve(false)
    return
  }

  flushSourceSnapshot()
  const markdown = editor.value.getValue() as string
  request.resolve(
    isMarkdownWysiwygTransitionSafe(markdown, {
      footnote: preferencesStore.footnote,
      frontMatter: true,
      isGitlabCompatibilityEnabled: preferencesStore.isGitlabCompatibilityEnabled,
      math: true,
      trimUnnecessaryCodeBlockEmptyLines:
        preferencesStore.trimUnnecessaryCodeBlockEmptyLines
    })
  )
}

watch(
  () => preferencesStore.wordCountExcludeFrontmatter,
  (value, oldValue) => {
    if (value !== oldValue && currentTab.value) {
      const nextCount = getWordCount(latestMarkdown, { excludeFrontmatter: value })
      latestWordCount = nextCount
      currentTab.value.wordCount = nextCount
    }
  }
)

onMounted(() => {
  if (!currentTab.value) return
  const { id } = currentTab.value
  // reset currentTab scrollTop position because the codeMirror scroll position is completely different from the muya scroll position
  // reset blocks as well because the blocks are only valid in muya
  // reset cursor because this is a direct "key-cursor", not a muyaIndexCursor, which is {focus: number, anchor: number}
  currentTab.value.scrollTop = 0
  currentTab.value.blocks = undefined
  currentTab.value.cursor = undefined

  const { markdown, muyaIndexCursor, textDirection } = props
  hasSourceEdits = false
  latestMarkdown = markdown ?? ''
  latestWordCount = currentTab.value.wordCount
  const container = sourceCodeContainer.value
  const degraded = props.degraded === true
  const codeMirrorConfig: Record<string, unknown> = {
    value: markdown,
    lineNumbers: true,
    autofocus: true,
    lineWrapping: !degraded,
    styleActiveLine: true,
    direction: textDirection,
    tabSize: preferencesStore.tabSize,
    viewportMargin: degraded ? EXTREME_DOCUMENT_VIEWPORT_MARGIN : Infinity,
    lineNumberFormatter (line: number) {
      if (line % 10 === 0 || line === 1) {
        return line
      } else {
        return ''
      }
    }
  }

  bus.on('file-loaded', handleFileChange)
  bus.on('invalidate-image-cache', handleInvalidateImageCache)
  bus.on('file-changed', handleFileChange)
  bus.on('navigate-document-line', handleNavigateDocumentLine)
  bus.on('selectAll', handleSelectAll)
  bus.on('undo', handleUndo)
  bus.on('redo', handleRedo)
  bus.on('renumberFootnotes', handleRenumberFootnotes)
  bus.on('formatCjkMarkdown', handleFormatCjkMarkdown)
  bus.on('editor:transform-text', handleTransformText)
  bus.on('editor:shift-headings', handleShiftHeadings)
  bus.on('image-action', handleImageAction)
  bus.on('scroll-to-header', handleScrollToHeader)
  bus.on('searchValue', handleSourceSearch)
  bus.on('replaceValue', handleSourceReplace)
  bus.on('find-action', handleSourceFindAction)
  bus.on('locate-export-image-in-editor', handleLocateExportImage)
  bus.on('flush-active-editor', flushSourceSnapshot)
  bus.on('flush-active-editor-for-save', flushSourceSnapshot)
  bus.on('flush-active-editor-for-tab-switch', flushSourceSnapshot)
  bus.on('source-mode-exit-readiness', handleSourceModeExitReadiness)
  bus.on('editor-focus', handleEditorFocus)

  if (!container) return
  const codeMirrorInstance = codeMirror(container, codeMirrorConfig)

  codeMirrorInstance.setOption('mode', resolveSourceLanguageMode(currentTab.value?.pathname))
  codeMirrorInstance.setOption('readOnly', Boolean(currentTab.value?.isReadOnly))

  watch(
    () => currentTab.value?.pathname,
    (nextPath) => {
      editor.value?.setOption('mode', resolveSourceLanguageMode(nextPath))
    }
  )

  watch(
    () => preferencesStore.tabSize,
    (nextTabSize) => {
      editor.value?.setOption('tabSize', nextTabSize)
    }
  )

  codeMirrorInstance.on('contextmenu', (_cm, event) => {
    const e = event as Event
    e.preventDefault()
    e.stopPropagation()
  })

  codeMirrorInstance.on('keydown', (_cm, rawEvent) => {
    const event = rawEvent as KeyboardEvent
    if (!currentTab.value?.isReadOnly) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (
      event.key.length === 1 ||
      event.key === 'Backspace' ||
      event.key === 'Delete' ||
      event.key === 'Enter' ||
      event.key === 'Tab'
    ) {
      editorStore.NOTIFY_READ_ONLY_BLOCKED()
    }
  })

  codeMirrorInstance.on('paste', () => {
    if (currentTab.value?.isReadOnly) {
      editorStore.NOTIFY_READ_ONLY_BLOCKED()
    }
  })

  if (isValidMuyaIndexCursor(muyaIndexCursor)) {
    const { anchor, focus } = muyaIndexCursor
    codeMirrorInstance.setSelection(anchor, focus, { scroll: true })
  } else {
    setCursorAtFirstLine(codeMirrorInstance)
  }

  editor.value = codeMirrorInstance
  tabId.value = id

  watch(
    () => Boolean(currentTab.value?.isReadOnly),
    (isReadOnly) => {
      // Never use 'nocursor' so users can still copy, search, and navigate.
      editor.value?.setOption('readOnly', isReadOnly)
    }
  )

  listenChange()
})

onBeforeUnmount(() => {
  if (commitTimer.value) clearTimeout(commitTimer.value)

  bus.off('file-loaded', handleFileChange)
  bus.off('invalidate-image-cache', handleInvalidateImageCache)
  bus.off('file-changed', handleFileChange)
  bus.off('navigate-document-line', handleNavigateDocumentLine)
  bus.off('selectAll', handleSelectAll)
  bus.off('undo', handleUndo)
  bus.off('redo', handleRedo)
  bus.off('renumberFootnotes', handleRenumberFootnotes)
  bus.off('formatCjkMarkdown', handleFormatCjkMarkdown)
  bus.off('editor:transform-text', handleTransformText)
  bus.off('editor:shift-headings', handleShiftHeadings)
  bus.off('image-action', handleImageAction)
  bus.off('scroll-to-header', handleScrollToHeader)
  bus.off('searchValue', handleSourceSearch)
  bus.off('replaceValue', handleSourceReplace)
  bus.off('find-action', handleSourceFindAction)
  bus.off('locate-export-image-in-editor', handleLocateExportImage)
  bus.off('flush-active-editor', flushSourceSnapshot)
  bus.off('flush-active-editor-for-save', flushSourceSnapshot)
  bus.off('flush-active-editor-for-tab-switch', flushSourceSnapshot)
  bus.off('source-mode-exit-readiness', handleSourceModeExitReadiness)
  bus.off('editor-focus', handleEditorFocus)

  const id = tabId.value
  // Flush while the component is still current; the callback is guarded by
  // tabId/viewDestroyed and would otherwise reject the last edit.
  if (id) sourceSnapshotScheduler.flush(id)
  viewDestroyed.value = true
  const { cursor, markdown: newMarkdown } = getMarkdownAndCursor(editor.value)
  if (id) commitWordCount(id, newMarkdown)
  sourceSnapshotScheduler.dispose()
  editor.value?.destroy?.()
  bus.emit('file-changed', {
    id,
    markdown: newMarkdown,
    muyaIndexCursor: cursor,
    renderCursor: true,
    sourceEdited: hasSourceEdits
  })
})
</script>

<style scoped>
.source-code {
  flex: 1;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow: auto;
  padding-bottom: var(--editorBottomOverscrollPadding, 45vh);
}
.source-code :deep(.cm-editor) {
  height: auto;
  margin: 50px auto;
  max-width: var(--editorAreaWidth);
  background: transparent;
}
.source-code :deep(.cm-gutters) {
  border-right: none;
  background-color: transparent;
}
.source-code :deep(.cm-activeLine),
.source-code :deep(.cm-activeLineGutter) {
  background: var(--surface-hover);
}
</style>
