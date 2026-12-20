import { slugifyHeading, type ActiveOutlineHeading } from '@inkiva/inkivaya'
import type {
  InkivaBenchHook,
  InkivaBenchIpcBridge
} from '@shared/types/inkivaBench'
import {
  EDITOR_COMPOSING_ATTR,
  type ColdTabHandle,
  type EditorHostPort
} from './EditorHostPort'
import type { InkivayaHostAdapter } from './InkivayaHostAdapter'
import type { MuyaHostAdapter } from './MuyaHostAdapter'

interface BenchWindowLike {
  __INKIVA_BENCH__?: InkivaBenchHook
  __inkivaBenchIpc?: InkivaBenchIpcBridge
  electron?: {
    process?: {
      env?: Readonly<Record<string, string | undefined>>
    }
  }
  requestAnimationFrame?: (cb: (ts: number) => void) => number
  getSelection?: () => Selection | null
  document?: Document
}

interface ActiveCaretState {
  blockIndex: number
  blockId: string
  caretUtf16Offset: number
}

interface PerformanceMemoryLike {
  memory?: {
    usedJSHeapSize?: number
  }
}

const nowMs = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()

const roundMs = (value: number): number =>
  Number(Math.max(0, value).toFixed(4))

const readHeapMb = (): number => {
  const perf = typeof performance !== 'undefined'
    ? (performance as unknown as PerformanceMemoryLike)
    : undefined
  const used = perf?.memory?.usedJSHeapSize
  return typeof used === 'number' && Number.isFinite(used) ? used / (1024 * 1024) : 0
}

export const isRendererBenchModeEnabled = (
  win: BenchWindowLike | undefined = typeof window !== 'undefined'
    ? (window as unknown as BenchWindowLike)
    : undefined
): boolean => win?.electron?.process?.env?.INKIVA_BENCH_MODE === '1'

const isInkivayaHost = (host: EditorHostPort): host is InkivayaHostAdapter =>
  host.kernel === 'inkivaya' && typeof (host as Partial<InkivayaHostAdapter>).getInkivayaEditor === 'function'

const resolveHostContainer = (host: EditorHostPort, fallback: HTMLElement): HTMLElement => {
  if (!isInkivayaHost(host)) {
    const rawDomNode = (host as Partial<MuyaHostAdapter>).rawInstance?.domNode
    if (rawDomNode) return rawDomNode
  }
  return fallback
}

function setDomRangeInElement(
  el: HTMLElement,
  utf16Offset: number,
  win: BenchWindowLike
): number {
  const doc = el.ownerDocument ?? win.document
  const sel = win.getSelection?.()
  const totalLen = (el.textContent ?? '').length
  const targetOffset = Math.max(0, Math.min(utf16Offset, totalLen))
  if (!doc || !sel || typeof doc.createRange !== 'function') {
    return targetOffset
  }

  let remaining = targetOffset
  const stack: Node[] = [el]
  let placed = false

  while (stack.length > 0) {
    const node = stack.shift()
    if (!node) break
    if (node.nodeType === 3) {
      const len = (node.textContent ?? '').length
      if (remaining <= len) {
        const range = doc.createRange()
        range.setStart(node, remaining)
        range.collapse(true)
        sel.removeAllRanges()
        sel.addRange(range)
        placed = true
        break
      }
      remaining -= len
    } else if (node.childNodes && node.childNodes.length > 0) {
      stack.unshift(...Array.from(node.childNodes))
    }
  }

  if (!placed) {
    const range = doc.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    sel.removeAllRanges()
    sel.addRange(range)
  }
  return targetOffset
}

function readDomCaretOffsetWithin(el: HTMLElement, win: BenchWindowLike): number | null {
  const sel = win.getSelection?.()
  if (!sel || sel.rangeCount === 0 || typeof el.contains !== 'function') return null
  const range = sel.getRangeAt(0)
  if (!el.contains(range.startContainer)) return null
  const doc = el.ownerDocument ?? win.document
  if (!doc || typeof doc.createRange !== 'function') return null
  try {
    const prefix = doc.createRange()
    prefix.selectNodeContents(el)
    prefix.setEnd(range.startContainer, range.startOffset)
    return prefix.toString().length
  } catch {
    return null
  }
}

function findBlockElement(container: HTMLElement, blockIndex: number): HTMLElement | null {
  const byIndex = container.querySelector?.(`[data-block-index="${blockIndex}"]`) as HTMLElement | null
  if (byIndex) return byIndex
  const muyaEditable = container.querySelectorAll?.(
    '.mu-container [contenteditable="true"], .mu-content[contenteditable="true"]'
  )
  if (muyaEditable && muyaEditable.length > 0) {
    return (muyaEditable[blockIndex] as HTMLElement | undefined) ?? (muyaEditable[0] as HTMLElement | undefined) ?? null
  }
  const candidates = container.querySelectorAll?.(
    '[data-block-id], p, h1, h2, h3, h4, h5, h6, li, blockquote, pre'
  )
  if (!candidates || candidates.length === 0) return null
  return (candidates[blockIndex] as HTMLElement | undefined) ?? (candidates[0] as HTMLElement | undefined) ?? null
}

function waitAnimationFrame(win: BenchWindowLike): Promise<number> {
  const raf = win.requestAnimationFrame
  if (typeof raf === 'function') {
    return new Promise((resolve) => {
      raf((ts) => resolve(ts))
    })
  }
  return new Promise((resolve) => {
    setTimeout(() => resolve(nowMs()), 16)
  })
}

function splitMarkdownTableCells(rowText: string): string[] {
  let trimmed = rowText.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

function isModelDomTextSynced(
  el: HTMLElement | null,
  domText: string | undefined,
  modelText: string
): boolean {
  if (domText === undefined) return false
  if (el?.tagName?.toUpperCase() === 'TR') {
    const cellNodes = el.querySelectorAll?.('td, th')
    if (!cellNodes || cellNodes.length === 0) return false
    const modelCells = splitMarkdownTableCells(modelText)
    if (cellNodes.length !== modelCells.length) return false
    for (let i = 0; i < cellNodes.length; i += 1) {
      if ((cellNodes[i]?.textContent ?? '').trim() !== modelCells[i]) return false
    }
    return true
  }
  return domText === modelText
}

function hasOutlineDrift(
  expected: ActiveOutlineHeading | null,
  observed: ActiveOutlineHeading | null
): boolean {
  if (!expected && !observed) return false
  if (!expected || !observed) return true
  return observed.slug !== expected.slug || observed.blockIndex !== expected.blockIndex
}

function readObservedHeadingFromDom(
  container: HTMLElement,
  expected: ActiveOutlineHeading | null,
  host: EditorHostPort,
  scrollTop: number
): ActiveOutlineHeading | null | undefined {
  const attrSlug = container.getAttribute?.('data-active-toc-slug')
  if (typeof attrSlug === 'string' && attrSlug.trim().length > 0) {
    const matched = host.getTOC().find((entry) => entry.slug === attrSlug)
    return {
      blockIndex: matched ? matched.blockIndex : -1,
      slug: attrSlug,
      lvl: matched ? matched.lvl : 0,
      offsetY: matched ? (host.surface.getBlockOffset(matched.blockIndex) ?? -1) : -1
    }
  }

  if (!expected) return undefined

  const indexedNodes = container.querySelectorAll?.('[data-block-index]')
  if (!indexedNodes || indexedNodes.length === 0) return undefined

  let minIdx = Infinity
  let maxIdx = -Infinity
  let expectedEl: HTMLElement | null = null
  let laterVisibleHeading: ActiveOutlineHeading | null = null

  for (let i = 0; i < indexedNodes.length; i++) {
    const el = indexedNodes[i] as HTMLElement
    const rawIdx = el.getAttribute?.('data-block-index')
    const idx = rawIdx != null ? Number(rawIdx) : Number.NaN
    if (!Number.isInteger(idx)) continue
    if (idx < minIdx) minIdx = idx
    if (idx > maxIdx) maxIdx = idx
    if (idx === expected.blockIndex) expectedEl = el

    if (idx > expected.blockIndex && el.getAttribute?.('data-block-kind') === 'heading') {
      const offsetY = host.surface.getBlockOffset(idx)
      if (offsetY !== null && offsetY <= scrollTop + 1) {
        const rawText = (el.textContent ?? '').replace(/^#+\s*/, '')
        laterVisibleHeading = {
          blockIndex: idx,
          slug: slugifyHeading(rawText),
          lvl: Number(el.getAttribute?.('data-heading-level') ?? 1) || 1,
          offsetY
        }
      }
    }
  }

  if (laterVisibleHeading) {
    return laterVisibleHeading
  }

  if (minIdx === Infinity || expected.blockIndex < minIdx || expected.blockIndex > maxIdx) {
    // Active heading is outside the virtual overscan window (e.g. long body section)
    return undefined
  }

  if (!expectedEl || expectedEl.getAttribute?.('data-block-kind') !== 'heading') {
    return { blockIndex: -1, slug: '__missing-heading__', lvl: 0, offsetY: -1 }
  }

  const domText = (expectedEl.textContent ?? '').replace(/^\s*#+\s*/, '')
  return {
    blockIndex: expected.blockIndex,
    slug: slugifyHeading(domText),
    lvl: Number(expectedEl.getAttribute?.('data-heading-level') ?? expected.lvl) || expected.lvl,
    offsetY: host.surface.getBlockOffset(expected.blockIndex) ?? expected.offsetY
  }
}

export interface AttachInkivaBenchHookOptions {
  win?: BenchWindowLike
  host: EditorHostPort
  container: HTMLElement
  /**
   * Optional truth reader returning the outline panel's currently active heading
   * for a given `scrollTop`. When provided, each frame in `scrollSweepAndMeasure`
   * compares it against `getActiveHeadingAtY(scrollTop)`.
   */
  getObservedActiveHeading?: (scrollTop: number) => ActiveOutlineHeading | null
}

/**
 * Mounts `window.__INKIVA_BENCH__` strictly when `INKIVA_BENCH_MODE === '1'`.
 * Returns a disposer that releases cold-tab handles and clears the global hook.
 */
export const attachInkivaBenchHook = (
  options: AttachInkivaBenchHookOptions
): (() => void) => {
  const win = options.win ?? (typeof window !== 'undefined' ? (window as unknown as BenchWindowLike) : undefined)
  if (!win || !isRendererBenchModeEnabled(win)) {
    return () => {}
  }

  const { host } = options
  const container = resolveHostContainer(host, options.container)
  const baselineHeapMb = readHeapMb()
  const coldHandles = new Map<number, ColdTabHandle>()
  const tabMarkdownCache = new Map<number, string>()
  let activeTabIndex = 0
  let activeCaret: ActiveCaretState | null = null
  let activeBlockEl: HTMLElement | null = null

  const getIpcBridge = (): InkivaBenchIpcBridge => {
    const bridge = win.__inkivaBenchIpc
    if (!bridge || typeof bridge.readFixture !== 'function') {
      throw new Error('Inkiva bench IPC bridge is unavailable')
    }
    return bridge
  }

  const clearColdHandles = (): void => {
    for (const handle of coldHandles.values()) {
      handle.dispose()
    }
    coldHandles.clear()
    tabMarkdownCache.clear()
  }

  const hook: InkivaBenchHook = {
    async readFixture(absPath: string): Promise<string> {
      return getIpcBridge().readFixture(absPath)
    },

    async openAndMeasureEditable(markdown: string, opts?: { operationId?: string }) {
      const t0 = nowMs()
      host.setContent(markdown, opts)
      const editableMs = roundMs(nowMs() - t0)
      activeCaret = null
      activeBlockEl = null
      return { editableMs, firstScreenMs: editableMs }
    },

    async focusBlock(blockIndex: number, utf16Offset = 0) {
      const inkEditor = isInkivayaHost(host) ? host.getInkivayaEditor() : null
      if (inkEditor) {
        const res = inkEditor.focusBlock(blockIndex, utf16Offset)
        if (!res.focused || res.blockId === undefined || res.actualOffset === undefined) {
          return { focused: false }
        }
        const el = findBlockElement(container, blockIndex)
        const blockId = String(res.blockId)
        activeBlockEl = el
        activeCaret = {
          blockIndex,
          blockId,
          caretUtf16Offset: res.actualOffset
        }
        return {
          focused: true,
          blockId,
          actualOffset: res.actualOffset
        }
      }

      host.surface.revealBlock(blockIndex, { viewportOffset: 24 })
      const el = findBlockElement(container, blockIndex)
      if (!el) {
        return { focused: false }
      }

      const textLen = (el.textContent ?? '').length
      const clampedOffset = Math.max(0, Math.min(utf16Offset, textLen))
      const blockId = el.getAttribute?.('data-block-id') ?? String(blockIndex)

      if (typeof el.focus === 'function') {
        el.focus()
      }
      setDomRangeInElement(el, clampedOffset, win)

      activeBlockEl = el
      activeCaret = {
        blockIndex,
        blockId,
        caretUtf16Offset: clampedOffset
      }

      return {
        focused: true,
        blockId,
        actualOffset: clampedOffset
      }
    },

    async measureTypingKeystroke(text: string) {
      if (!activeCaret) {
        throw new Error('focusBlock must succeed before measureTypingKeystroke')
      }

      const inkEditor = isInkivayaHost(host) ? host.getInkivayaEditor() : null
      if (inkEditor) {
        const t0 = nowMs()
        const result = inkEditor.insertTextInBlock(
          activeCaret.blockIndex,
          activeCaret.caretUtf16Offset,
          text
        )
        const inputToCommitMs = roundMs(nowMs() - t0)
        if (!result) {
          throw new Error(`Failed to insert text into block ${activeCaret.blockIndex}`)
        }
        inkEditor.setSelection({
          anchor: { blockIndex: activeCaret.blockIndex, utf16Offset: result.caretUtf16Offset },
          focus: { blockIndex: activeCaret.blockIndex, utf16Offset: result.caretUtf16Offset },
          isCollapsed: true,
          affinity: 'trailing'
        })
        activeCaret = {
          blockIndex: activeCaret.blockIndex,
          blockId: String(result.id),
          caretUtf16Offset: result.caretUtf16Offset
        }
        return { inputToCommitMs, totalMs: inputToCommitMs }
      }

      // Muya path: measure synchronous native editable insertion in renderer (no vsync wait).
      const doc = container.ownerDocument ?? win.document
      if (activeBlockEl && typeof activeBlockEl.focus === 'function') {
        activeBlockEl.focus()
      }
      const t0 = nowMs()
      if (doc && typeof doc.execCommand === 'function') {
        doc.execCommand('insertText', false, text)
      }
      const inputToCommitMs = roundMs(nowMs() - t0)
      activeCaret = {
        ...activeCaret,
        caretUtf16Offset: activeCaret.caretUtf16Offset + text.length
      }
      return { inputToCommitMs, totalMs: inputToCommitMs }
    },

    async getActiveBlockSnapshot() {
      if (!activeCaret) return null
      const composing = container.getAttribute?.(EDITOR_COMPOSING_ATTR) === 'true'
      const inkEditor = isInkivayaHost(host) ? host.getInkivayaEditor() : null
      if (inkEditor) {
        const info = inkEditor.getBlockText(activeCaret.blockIndex)
        if (!info) return null
        const sel = inkEditor.getSelection()
        const modelCaretUtf16Offset = sel?.focus.utf16Offset ?? activeCaret.caretUtf16Offset
        const el = findBlockElement(container, activeCaret.blockIndex) ?? activeBlockEl
        const domText = el ? (el.textContent ?? '') : undefined
        const domCaretUtf16Offset = el ? readDomCaretOffsetWithin(el, win) : null
        const doc = container.ownerDocument ?? win.document
        return {
          blockId: String(info.id),
          text: info.text,
          caretUtf16Offset: modelCaretUtf16Offset,
          composing,
          domText,
          domCaretUtf16Offset,
          modelDomTextSynced: isModelDomTextSynced(el, domText, info.text),
          activeElementIsEditorRoot: Boolean(doc && doc.activeElement === container)
        }
      }

      const el = activeBlockEl ?? findBlockElement(container, activeCaret.blockIndex)
      if (!el) return null
      const domOffset = readDomCaretOffsetWithin(el, win)
      return {
        blockId: el.getAttribute?.('data-block-id') ?? activeCaret.blockId,
        text: el.textContent ?? '',
        caretUtf16Offset: domOffset ?? activeCaret.caretUtf16Offset,
        composing
      }
    },

    async switchTabAndMeasure(tabIndex: number, fixturePath?: string) {
      const cachedHandle = coldHandles.get(tabIndex)
      let preloadedMarkdown = tabMarkdownCache.get(tabIndex)
      if (!cachedHandle && preloadedMarkdown === undefined && fixturePath) {
        preloadedMarkdown = await hook.readFixture(fixturePath)
        tabMarkdownCache.set(tabIndex, preloadedMarkdown)
      }

      const t0 = nowMs()
      const detached = host.detachTab(`bench-tab-${activeTabIndex}`)
      const prevHandle = coldHandles.get(activeTabIndex)
      if (prevHandle && prevHandle !== detached) {
        prevHandle.dispose()
      }
      coldHandles.set(activeTabIndex, detached)

      if (cachedHandle) {
        coldHandles.delete(tabIndex)
        host.attachTab(`bench-tab-${tabIndex}`, cachedHandle)
      } else {
        host.attachTab(`bench-tab-${tabIndex}`, preloadedMarkdown ?? '')
      }
      const switchMs = roundMs(nowMs() - t0)
      activeTabIndex = tabIndex
      activeCaret = null
      activeBlockEl = null
      return { switchMs }
    },

    async triggerSaveSnapshotAndMeasure() {
      const t0 = nowMs()
      const snapshot = host.captureSnapshot()
      const mainThreadMs = roundMs(nowMs() - t0)
      try {
        const savedMarkdown = snapshot.toMarkdownString()
        return { mainThreadMs, savedMarkdown }
      } finally {
        snapshot.release()
      }
    },

    async searchInDocumentAndMeasure(query: string) {
      const t0 = nowMs()
      const handle = host.search(query)
      if (handle.total > 0) {
        handle.jumpTo(0)
      }
      const firstHitMs = roundMs(nowMs() - t0)
      const matchCount = handle.total
      handle.clear()
      return { firstHitMs, matchCount }
    },

    async scrollSweepAndMeasure(samples: number) {
      const count = Math.max(2, Math.min(Number.isFinite(samples) ? samples : 10, 60))
      const warmupFrames = 2
      const windowSize = 4
      const dtTargetCount = count + (windowSize - 1)
      const maxScroll = Math.max(0, (container.scrollHeight || 0) - (container.clientHeight || 0))
      const step = maxScroll > 0 ? maxScroll / (dtTargetCount + warmupFrames) : 120
      const dts: number[] = []
      let blankFrameCount = 0
      let outlineDriftCount = 0
      const inkEditor = isInkivayaHost(host) ? host.getInkivayaEditor() : null
      const getObservedActiveHeading = options.getObservedActiveHeading

      // Run 2 warmup scroll frames before timing so cold-start layer promotion
      // and initial layout reads do not pollute steady-state minFps.
      for (let w = 1; w <= warmupFrames; w++) {
        const warmupTop = maxScroll > 0 ? Math.min(maxScroll, w * step) : w * step
        container.scrollTop = warmupTop
        if (inkEditor) {
          inkEditor.scrollTo(warmupTop)
        }
        await waitAnimationFrame(win)
      }

      // Sample `samples + 3` frame intervals so 4-frame sliding window (~67ms) yields exactly `samples` points,
      // filtering split BeginFrame phase jitter while still catching real single slow/dropped frames (< 58 fps).
      let prevTs = await waitAnimationFrame(win)
      for (let i = 1; i <= dtTargetCount; i++) {
        const nextTop = maxScroll > 0 ? Math.min(maxScroll, (warmupFrames + i) * step) : (warmupFrames + i) * step
        container.scrollTop = nextTop
        if (inkEditor) {
          inkEditor.scrollTo(nextTop)
        }
        const ts = await waitAnimationFrame(win)
        const dt = ts - prevTs
        prevTs = ts
        if (Number.isFinite(dt) && dt > 0) {
          dts.push(dt)
        }
        if ((container.childElementCount ?? container.childNodes.length) === 0) {
          blankFrameCount += 1
        }
        const expectedHeading = inkEditor
          ? inkEditor.getActiveHeadingAtY(nextTop)
          : null
        if (getObservedActiveHeading) {
          const observedHeading = getObservedActiveHeading(nextTop)
          if (hasOutlineDrift(expectedHeading, observedHeading)) {
            outlineDriftCount += 1
          }
        } else {
          const observedHeading = readObservedHeadingFromDom(container, expectedHeading, host, nextTop)
          if (observedHeading !== undefined && hasOutlineDrift(expectedHeading, observedHeading)) {
            outlineDriftCount += 1
          }
        }
      }

      const rawFpsSamples = dts.map((dt) => Number(Math.min(240, 1000 / dt).toFixed(2)))
      const rawMinFps = rawFpsSamples.length > 0 ? Math.min(...rawFpsSamples) : 0
      const totalDt = dts.reduce((acc, v) => acc + v, 0)
      const avgFps = totalDt > 0 ? Number(Math.min(240, (dts.length * 1000) / totalDt).toFixed(2)) : 0

      const window2Fps: number[] = []
      let consecutiveSlowFramePairs = 0
      for (let i = 0; i < dts.length - 1; i++) {
        window2Fps.push(Number(Math.min(240, 2000 / (dts[i] + dts[i + 1])).toFixed(2)))
        if (dts[i] > 17.5 && dts[i + 1] > 17.5) {
          consecutiveSlowFramePairs += 1
        }
      }
      const window4Fps: number[] = []
      for (let i = 0; i <= dts.length - windowSize; i++) {
        let sum = 0
        for (let j = 0; j < windowSize; j++) {
          sum += dts[i + j]
        }
        window4Fps.push(Number(Math.min(240, (windowSize * 1000) / sum).toFixed(2)))
      }
      const hardSpikeFrameCount = dts.filter((dt) => dt > 25.0).length
      const fpsSamples = window4Fps.length > 0 ? window4Fps : window2Fps
      const minFps = fpsSamples.length > 0 ? Math.min(...fpsSamples) : 0

      return {
        fpsSamples,
        window2Fps,
        window4Fps,
        minFps,
        rawMinFps,
        avgFps,
        rawFpsSamples,
        consecutiveSlowFramePairs,
        hardSpikeFrameCount,
        blankFrameCount,
        outlineDriftCount
      }
    },

    async sampleMemoryMb() {
      const heapDelta500kMb = Number(Math.max(0, readHeapMb() - baselineHeapMb).toFixed(3))
      let coldBytes = 0
      for (const handle of coldHandles.values()) {
        coldBytes += Math.max(0, handle.estimatedBytes)
      }
      const coldTabMb = Number((coldBytes / (1024 * 1024)).toFixed(3))
      return { heapDelta500kMb, coldTabMb }
    }
  }

  win.__INKIVA_BENCH__ = hook

  return () => {
    clearColdHandles()
    if (win.__INKIVA_BENCH__ === hook) {
      delete win.__INKIVA_BENCH__
    }
  }
}
