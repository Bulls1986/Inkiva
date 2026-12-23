import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditorHostPort, EditorTocItem } from '@/editor/EditorHostPort'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import {
  applyHostMarkdown,
  createHostSearchState,
  getHostToc,
  runHostFind,
  runHostInlineFormat,
  runHostRedo,
  runHostReplace,
  runHostSearch,
  runHostSelectAll,
  runHostSetContent,
  runHostUndo
} from '@/editor/editorHostActions'

function createFakeHost(kernel: 'muya' | 'inkivaya', toc: EditorTocItem[] = []) {
  return {
    kernel,
    undo: vi.fn(),
    redo: vi.fn(),
    hasFocus: vi.fn(() => true),
    selectAll: vi.fn(),
    getTOC: vi.fn(() => toc),
    replaceContent: vi.fn(),
    setContent: vi.fn()
  } as unknown as EditorHostPort
}

describe('M3-Stream B-2: editorHostActions (Inkivaya fallback without regressing Muya)', () => {
  it('routes undo, redo, selectAll, getTOC, and replaceContent to Inkivaya host when legacy editor is null', () => {
    const toc: EditorTocItem[] = [{ content: 'Intro', lvl: 1, slug: 'intro', blockIndex: 0 }]
    const host = createFakeHost('inkivaya', toc)

    expect(runHostUndo(host, null)).toBe(true)
    expect(runHostRedo(host, null)).toBe(true)
    expect(runHostSelectAll(host, null)).toBe(true)
    expect(getHostToc(host, null)).toEqual([{ ...toc[0], githubSlug: 'intro' }])
    expect(applyHostMarkdown(host, null, '# Updated')).toBe(true)

    expect(host.undo).toHaveBeenCalledTimes(1)
    expect(host.redo).toHaveBeenCalledTimes(1)
    expect(host.selectAll).toHaveBeenCalledTimes(1)
    expect(host.getTOC).toHaveBeenCalledTimes(1)
    expect(host.replaceContent).toHaveBeenCalledWith('# Updated')
  })

  it('prefers legacy Muya instance when mounted (zero Muya behavior change)', () => {
    const host = createFakeHost('muya', [{ content: 'Wrong', lvl: 1, slug: 'wrong', blockIndex: 0 }])
    const legacy = {
      undo: vi.fn(),
      redo: vi.fn(),
      hasFocus: vi.fn(() => true),
      selectAll: vi.fn(),
      getTOC: vi.fn(() => [{ content: 'Muya', lvl: 1, slug: 'muya', blockIndex: 0 }]),
      replaceContent: vi.fn(),
      setContent: vi.fn()
    }

    expect(runHostUndo(host, legacy)).toBe(true)
    expect(runHostRedo(host, legacy)).toBe(true)
    expect(runHostSelectAll(host, legacy)).toBe(true)
    expect(getHostToc(host, legacy)).toEqual([{ content: 'Muya', lvl: 1, slug: 'muya', githubSlug: 'muya', blockIndex: 0 }])
    expect(applyHostMarkdown(host, legacy, '# Muya')).toBe(true)

    expect(legacy.undo).toHaveBeenCalledTimes(1)
    expect(legacy.redo).toHaveBeenCalledTimes(1)
    expect(legacy.selectAll).toHaveBeenCalledTimes(1)
    expect(legacy.replaceContent).toHaveBeenCalledWith('# Muya')
    expect(host.undo).not.toHaveBeenCalled()
    expect(host.replaceContent).not.toHaveBeenCalled()
  })

  it('returns false / empty cleanly when neither host nor legacy editor is mounted', () => {
    expect(runHostUndo(null, null)).toBe(false)
    expect(runHostRedo(null, null)).toBe(false)
    expect(runHostSelectAll(null, null)).toBe(false)
    expect(getHostToc(null, null)).toEqual([])
    expect(applyHostMarkdown(null, null, '# Ignored')).toBe(false)
  })

  it('B-3d: routes setContent, search, find next/prev wrap, and single/all replace via EditorHostPort', () => {
    let md = 'apple banana apple cherry\n'
    const jumpTo = vi.fn(() => true)
    const clear = vi.fn()
    const host = {
      kernel: 'inkivaya',
      captureSnapshot: () => ({
        docVersion: 1,
        * toUtf8Chunks() {},
        toMarkdownString: () => md,
        release: () => {}
      }),
      setContent: vi.fn((next: string) => { md = next }),
      replaceContent: vi.fn((next: string) => { md = next }),
      search: vi.fn((query: string) => ({
        total: query === 'apple' ? 2 : 0,
        jumpTo,
        clear
      }))
    } as unknown as EditorHostPort

    expect(runHostSetContent(host, null, 'apple banana apple cherry\n')).toBe(true)
    expect(host.setContent).toHaveBeenCalledWith('apple banana apple cherry\n')

    const state = createHostSearchState()
    const found = runHostSearch(host, 'apple', { isCaseSensitive: false }, state)
    expect(found.index).toBe(0)
    expect(found.matches).toHaveLength(2)
    expect(jumpTo).toHaveBeenCalledWith(0)

    const next = runHostFind(state, 'next')
    expect(next.index).toBe(1)
    expect(jumpTo).toHaveBeenCalledWith(1)

    const wrapped = runHostFind(state, 'next')
    expect(wrapped.index).toBe(0)

    const prev = runHostFind(state, 'previous')
    expect(prev.index).toBe(1)

    const replacedOne = runHostReplace(host, 'pear', { isSingle: true }, state)
    expect(md).toBe('apple banana pear cherry\n')
    expect(replacedOne.matches).toHaveLength(1)

    runHostSearch(host, 'a', {}, state)
    runHostReplace(host, 'A', { isSingle: false }, state)
    expect(md).toBe('Apple bAnAnA peAr cherry\n')

    // P2-9: single replace keeps index near the next match instead of resetting to 0
    md = 'foo 1 foo 2 foo 3\n'
    runHostSearch(host, 'foo', {}, state)
    runHostFind(state, 'next') // index = 1 (second 'foo')
    const afterMiddle = runHostReplace(host, 'bar', { isSingle: true }, state)
    expect(md).toBe('foo 1 bar 2 foo 3\n')
    expect(afterMiddle.matches).toHaveLength(2)
    expect(afterMiddle.index).toBe(1)
    expect(jumpTo).toHaveBeenLastCalledWith(1)

    // Self-matching replacement advances past inserted text instead of re-selecting it
    md = 'a 1 a 2 a 3\n'
    runHostSearch(host, 'a', {}, state)
    runHostFind(state, 'next') // index = 1 (second 'a')
    const afterSelfMatch = runHostReplace(host, 'aa', { isSingle: true }, state)
    expect(afterSelfMatch.index).toBe(3)
    expect(afterSelfMatch.matches[afterSelfMatch.index]?.start).toBe(9)

    const invalid = runHostSearch(host, '[unclosed', { isRegexp: true }, state)
    expect(invalid).toEqual({ index: -1, matches: [], value: '[unclosed' })

    const cleared = runHostSearch(host, '', {}, state)
    expect(cleared).toEqual({ index: -1, matches: [], value: '' })
    expect(clear).toHaveBeenCalled()
  })

  it('B-3f: InkivayaHostAdapter.focus() focuses container and seeds a collapsed caret inside it', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, 'Hello tab.\n', { readOnly: false })
      window.getSelection()?.removeAllRanges()
      adapter.focus()

      const sel = window.getSelection()
      expect(document.activeElement).toBe(container)
      expect(sel?.rangeCount ?? 0).toBeGreaterThan(0)
      expect(sel?.isCollapsed).toBe(true)
      expect(sel?.anchorNode ? container.contains(sel.anchorNode) : false).toBe(true)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('B-3f: editor.vue initializes currentFile before any immediate watcher references it (no TDZ)', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf8')
    const scriptStart = src.indexOf('<script setup')
    const scriptEnd = src.indexOf('</script>', scriptStart)
    const script = src.slice(scriptStart, scriptEnd)

    const declIdx = script.indexOf('const { currentFile, tabs, listToc } = storeToRefs(editorStore)')
    const embedWatchIdx = script.indexOf('embedStore.scheduleResolveForCurrentDocument')
    expect(declIdx).toBeGreaterThan(-1)
    expect(embedWatchIdx).toBeGreaterThan(declIdx)
  })

  it('B-3h: runHostInlineFormat prefers legacy Muya and delegates to host.formatInline on Inkivaya', () => {
    const host = {
      kernel: 'inkivaya',
      formatInline: vi.fn(() => true)
    } as unknown as EditorHostPort
    const legacy = { format: vi.fn() }

    expect(runHostInlineFormat(host, legacy, 'strong')).toBe(true)
    expect(legacy.format).toHaveBeenCalledWith('strong')
    expect(host.formatInline).not.toHaveBeenCalled()

    expect(runHostInlineFormat(host, null, 'strong')).toBe(true)
    expect(host.formatInline).toHaveBeenCalledWith('strong')

    expect(runHostInlineFormat(null, null, 'strong')).toBe(false)
  })

  it('B-3h: runHostSearch restores active match selection on empty Escape close with selectHighlight', () => {
    const selectRange = vi.fn(() => true)
    const clear = vi.fn()
    const host = {
      kernel: 'inkivaya',
      captureSnapshot: () => ({
        docVersion: 1,
        * toUtf8Chunks() {},
        toMarkdownString: () => 'The quick needleAlpha brown fox.\n',
        release: () => {}
      }),
      search: vi.fn(() => ({ total: 1, jumpTo: vi.fn(() => true), clear })),
      selectRange
    } as unknown as EditorHostPort

    const state = createHostSearchState()
    const found = runHostSearch(host, 'needleAlpha', {}, state)
    expect(found.index).toBe(0)
    expect(found.matches).toHaveLength(1)

    const closed = runHostSearch(host, '', { selectHighlight: true }, state)
    expect(closed).toEqual({ index: -1, matches: [], value: '' })
    expect(clear).toHaveBeenCalled()
    expect(selectRange).toHaveBeenCalledWith(10, 21)
  })

  it('B-3h: editor.vue wires format handler, selection prefill, and Inkivaya mu-focus-mode toggle', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf8')
    const inkivayaMountStart = src.indexOf("if (activeKernel === 'inkivaya') {")
    const inkivayaMountEnd = src.indexOf('onBeforeUnmount(() => {', inkivayaMountStart)
    expect(inkivayaMountStart).toBeGreaterThan(-1)
    expect(inkivayaMountEnd).toBeGreaterThan(inkivayaMountStart)

    const inkivayaBlock = src.slice(inkivayaMountStart, inkivayaMountEnd)
    expect(inkivayaBlock).toContain("registerBusHandler('format', handleInlineFormat)")
    expect(inkivayaBlock).toContain("host.on('selection-change'")
    expect(inkivayaBlock).toContain("classList.toggle('mu-focus-mode'")
    expect(src).toContain('runHostInlineFormat(editorHostPort.value, editor.value, type)')
    expect(src).toContain("editorRef.value.classList.toggle('mu-focus-mode', value)")
  })
})
