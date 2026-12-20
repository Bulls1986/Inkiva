import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import {
  createHostSearchState,
  runHostSearch,
  buildInkivayaSelectionChange
} from '@/editor/editorHostActions'

const EDITOR_VUE_PATH = resolve(
  __dirname,
  '../../../src/renderer/src/components/editorWithTabs/editor.vue'
)

describe('M3-Stream B-3j: host regex search, spellchecker null guard, tab undo isolation & source-mode wiring', () => {
  it('forwards isRegexp=true to host.search() instead of gating it out', () => {
    const jumpTo = vi.fn(() => true)
    const clear = vi.fn()
    const search = vi.fn(() => ({ total: 2, jumpTo, clear }))
    const host = {
      kernel: 'inkivaya',
      captureSnapshot: () => ({
        docVersion: 1,
        * toUtf8Chunks() {},
        toMarkdownString: () => 'foo123 bar foo456\n',
        release: () => {}
      }),
      search
    } as unknown as EditorHostPort

    const state = createHostSearchState()
    const res = runHostSearch(host, 'foo\\d+', { isRegexp: true, isCaseSensitive: true }, state)
    expect(res.matches.map((m) => m.match)).toEqual(['foo123', 'foo456'])
    expect(res.index).toBe(0)
    expect(search).toHaveBeenCalledWith('foo\\d+', {
      caseSensitive: true,
      wholeWord: false,
      regexp: true
    })
    expect(jumpTo).toHaveBeenCalledWith(0)
  })

  it('InkivayaHostAdapter.search() forwards regexp option to the underlying engine', () => {
    const engineSearch = vi.fn(() => ({ total: 1, jumpTo: () => true, clear: () => {} }))
    const adapter = new InkivayaHostAdapter()
    ;(adapter as unknown as { editor: { search: typeof engineSearch } }).editor = {
      search: engineSearch
    }

    adapter.search('foo\\d+', { caseSensitive: true, wholeWord: false, regexp: true })
    expect(engineSearch).toHaveBeenCalledWith('foo\\d+', {
      caseSensitive: true,
      wholeWord: false,
      regexp: true
    })
  })

  it('editor.vue guards spellchecker and editor.value in all spellchecker watchers', () => {
    const src = readFileSync(EDITOR_VUE_PATH, 'utf8')
    const start = src.indexOf('watch(spellcheckerEnabled')
    const end = src.indexOf('watch(currentFile', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)

    const block = src.slice(start, end)
    expect(block).toContain('editor.value?.setOptions({ spellcheckEnabled: value })')
    expect(block).toContain('editor.value?.setOptions({ spellcheckHideMarks: value })')
    expect(block).toContain('if (spellchecker) {')
    expect(block).toContain('if (!spellchecker) return')
  })

  it('keeps Tab A and Tab B undo stacks completely isolated across detachTab/attachTab round-trip', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    const readText = () => {
      const snap = adapter.captureSnapshot()
      try {
        return snap.toMarkdownString()
      } finally {
        snap.release()
      }
    }

    try {
      adapter.mount(container, 'alpha\n', { readOnly: false })
      adapter.attachTab('tab-a', 'alpha\n')
      adapter.replaceContent('alpha MARKERA\n')
      expect(readText()).toBe('alpha MARKERA\n')

      const coldA = adapter.detachTab('tab-a')
      adapter.attachTab('tab-b', 'bravo\n')
      adapter.replaceContent('bravo MARKERB\n')
      expect(readText()).toBe('bravo MARKERB\n')

      // Switch back to Tab A using its cold handle
      const coldB = adapter.detachTab('tab-b')
      adapter.attachTab('tab-a', coldA)
      expect(readText()).toBe('alpha MARKERA\n')
      adapter.undo()
      expect(readText()).toBe('alpha\n')
      expect(readText()).not.toContain('MARKERB')

      // Switch back to Tab B: B's edit and undo stack remain intact
      const coldA2 = adapter.detachTab('tab-a')
      adapter.attachTab('tab-b', coldB)
      expect(readText()).toBe('bravo MARKERB\n')
      adapter.undo()
      expect(readText()).toBe('bravo\n')

      coldA2.dispose()
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('detects code-block cursor context for Inkivaya menu state and wires paragraph handler + sourceCode sync', () => {
    const container = document.createElement('div')
    const codeEl = document.createElement('pre')
    codeEl.setAttribute('data-block-index', '0')
    codeEl.setAttribute('data-block-kind', 'code')
    const pEl = document.createElement('p')
    pEl.setAttribute('data-block-index', '1')
    pEl.setAttribute('data-block-kind', 'paragraph')
    container.appendChild(codeEl)
    container.appendChild(pEl)

    let activeBlock = 0
    const host = {
      kernel: 'inkivaya',
      getSelectionBlockRange: () => [activeBlock, activeBlock] as const
    } as unknown as EditorHostPort

    const codeSelection = buildInkivayaSelectionChange(host, container)
    expect(codeSelection?.start.block?.functionType).toBe('codeContent')
    expect(codeSelection?.end.block?.functionType).toBe('codeContent')

    activeBlock = 1
    const paraSelection = buildInkivayaSelectionChange(host, container)
    expect(paraSelection?.start.block?.functionType).toBe('paragraphContent')

    const src = readFileSync(EDITOR_VUE_PATH, 'utf8')
    const inkivayaMountStart = src.indexOf("if (activeKernel === 'inkivaya') {")
    const inkivayaMountEnd = src.indexOf('const muya = markRaw', inkivayaMountStart)
    const inkivayaBlock = src.slice(inkivayaMountStart, inkivayaMountEnd)
    expect(inkivayaBlock).toContain("registerBusHandler('paragraph', handleEditParagraph)")
    expect(inkivayaBlock).toContain('syncInkivayaSelectionMenuState')

    const watchSourceStart = src.indexOf('watch(sourceCode,')
    const watchSourceEnd = src.indexOf('watch(fontSize,', watchSourceStart)
    const watchSourceBlock = src.slice(watchSourceStart, watchSourceEnd)
    expect(watchSourceBlock).toContain('syncInkivayaSelectionMenuState')
  })
})
