import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const EDITOR_VUE_PATH = resolve(
  __dirname,
  '../../../src/renderer/src/components/editorWithTabs/editor.vue'
)

describe('M3-Stream B-3r: codeblock options passthrough & source-mode undo/cursor restore', () => {
  it('InkivayaHostAdapter.setOptions forwards wrapCodeBlocks and codeBlockLineNumbers to engine', () => {
    const engineSetOptions = vi.fn()
    const adapter = new InkivayaHostAdapter()
    ;(adapter as unknown as { editor: { setOptions?: typeof engineSetOptions } }).editor = {
      setOptions: engineSetOptions
    }

    adapter.setOptions({ wrapCodeBlocks: true, codeBlockLineNumbers: true })
    expect(engineSetOptions).toHaveBeenCalledWith({
      wrapCodeBlocks: true,
      codeBlockLineNumbers: true
    })
    expect(adapter.getOptions().wrapCodeBlocks).toBe(true)
    expect(adapter.getOptions().codeBlockLineNumbers).toBe(true)
  })

  it('InkivayaHostAdapter.mount passes initial wrapCodeBlocks and codeBlockLineNumbers to real engine DOM', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, '```js\nconst x = 1\n```\n', {
        wrapCodeBlocks: true,
        codeBlockLineNumbers: true
      })
      const pre = container.querySelector('.mu-code-block')
      expect(pre).not.toBeNull()
      expect(pre?.classList.contains('mu-line-numbers')).toBe(true)
      expect(container.classList.contains('mu-code-wrap')).toBe(true)

      adapter.setOptions({ wrapCodeBlocks: false, codeBlockLineNumbers: false })
      const preAfter = container.querySelector('.mu-code-block')
      expect(preAfter?.classList.contains('mu-line-numbers')).toBe(false)
      expect(container.classList.contains('mu-code-wrap')).toBe(false)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter.setCursorByOffset maps IndexCursor ({ anchor, focus }) onto the target block and syncs DOM selection', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, 'first para\n\nsecond para\n\nthird para here\n', {
        readOnly: false
      })
      const ok = adapter.setCursorByOffset({
        anchor: { line: 4, ch: 6 },
        focus: { line: 4, ch: 10 }
      })
      expect(ok).toBe(true)

      const sel = window.getSelection()
      expect(sel?.rangeCount ?? 0).toBeGreaterThan(0)
      let node: Node | null = sel?.getRangeAt(0).startContainer ?? null
      let enclosingText = ''
      while (node && node !== document.body) {
        if (node instanceof HTMLElement && node.matches('p, h1, h2, h3, li')) {
          enclosingText = node.textContent || ''
          break
        }
        node = node.parentNode
      }
      expect(enclosingText).toContain('third para')
      expect(adapter.getSelectedText()).toBe('para')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('editor.vue forwards wrapCodeBlocks/codeBlockLineNumbers and uses undo-safe replace + setCursorByOffset on source-mode handoff', () => {
    const src = readFileSync(EDITOR_VUE_PATH, 'utf8')

    const wrapStart = src.indexOf('watch(wrapCodeBlocks,')
    const wrapEnd = src.indexOf('watch(autoPairBracket,', wrapStart)
    expect(src.slice(wrapStart, wrapEnd)).toContain('editorHostPort.value?.setOptions({ wrapCodeBlocks: value })')

    const lnStart = src.indexOf('watch(codeBlockLineNumbers,')
    const lnEnd = src.indexOf('watch(codeFontFamily,', lnStart)
    expect(src.slice(lnStart, lnEnd)).toContain('editorHostPort.value?.setOptions({ codeBlockLineNumbers: value })')

    const mountStart = src.indexOf("if (activeKernel === 'inkivaya') {")
    const mountEnd = src.indexOf('const muya = markRaw', mountStart)
    const mountBlock = src.slice(mountStart, mountEnd)
    expect(mountBlock).toContain('wrapCodeBlocks: Boolean(options.wrapCodeBlocks)')
    expect(mountBlock).toContain('codeBlockLineNumbers: Boolean(options.codeBlockLineNumbers)')

    const fcStart = src.indexOf('const handleFileChange =')
    const fcEnd = src.indexOf('closeLatexCompletion()', fcStart)
    const fcBlock = src.slice(fcStart, fcEnd)
    expect(fcBlock).toContain('isHostSourceModeHandoff')
    expect(fcBlock).toContain('isBatchReplace || isHostSourceModeHandoff')
    expect(fcBlock).toContain('host.setCursorByOffset?.(')
  })

  it('ignores selectionchange inside fenced code block .mu-language-input and [data-fenced-end] so typing ```js never resets caret to 0', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, '```j', { readOnly: false })
      const editor = (
        adapter as unknown as {
          editor: {
            setSelection: (range: {
              anchor: { blockIndex: number; utf16Offset: number }
              focus: { blockIndex: number; utf16Offset: number }
              isCollapsed: boolean
              affinity: 'trailing'
            }) => void
            getSelection: () => {
              anchor: { blockIndex: number; utf16Offset: number }
              focus: { blockIndex: number; utf16Offset: number }
            } | null
          }
        }
      ).editor
      editor.setSelection({
        anchor: { blockIndex: 0, utf16Offset: 4 },
        focus: { blockIndex: 0, utf16Offset: 4 },
        isCollapsed: true,
        affinity: 'trailing'
      })

      const pre = container.querySelector('pre[data-fenced-end]')
      const langText = pre?.querySelector('.mu-language-input')?.firstChild
      const sel = window.getSelection()
      expect(pre).not.toBeNull()
      expect(langText).not.toBeNull()
      expect(sel).not.toBeNull()
      if (!pre || !langText || !sel) return

      const langRange = document.createRange()
      langRange.setStart(langText, 0)
      langRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(langRange)
      document.dispatchEvent(new Event('selectionchange'))

      expect(editor.getSelection()?.anchor.utf16Offset).toBe(4)
      expect(editor.getSelection()?.focus.utf16Offset).toBe(4)

      const preRange = document.createRange()
      preRange.setStart(pre, 0)
      preRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(preRange)
      document.dispatchEvent(new Event('selectionchange'))

      expect(editor.getSelection()?.anchor.utf16Offset).toBe(4)
      expect(editor.getSelection()?.focus.utf16Offset).toBe(4)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})
