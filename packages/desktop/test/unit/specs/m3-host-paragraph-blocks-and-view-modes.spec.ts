import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import * as editorHostActions from '@/editor/editorHostActions'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('M3-Stream B-3w: host paragraph blocks & view-mode parity', () => {
  it('routes editParagraph, createTable, and paragraph actions to legacy Muya when mounted, else Inkivaya host', () => {
    const actions = editorHostActions as Record<string, (...args: unknown[]) => unknown>
    expect(typeof actions.runHostEditParagraph).toBe('function')
    expect(typeof actions.runHostCreateTable).toBe('function')
    expect(typeof actions.runHostParagraphAction).toBe('function')

    const host = {
      kernel: 'inkivaya',
      updateParagraph: vi.fn(() => true),
      createTable: vi.fn(() => true),
      duplicateParagraph: vi.fn(() => true),
      createParagraph: vi.fn(() => true),
      deleteParagraph: vi.fn(() => true)
    } as unknown as EditorHostPort

    const legacy = {
      updateParagraph: vi.fn(),
      createTable: vi.fn(),
      duplicate: vi.fn(),
      insertParagraph: vi.fn(),
      deleteParagraph: vi.fn()
    }

    expect(actions.runHostEditParagraph(host, legacy, 'heading 1')).toBe(true)
    expect(legacy.updateParagraph).toHaveBeenCalledWith('heading 1')
    expect(host.updateParagraph).not.toHaveBeenCalled()

    expect(actions.runHostEditParagraph(host, null, 'heading 2')).toBe(true)
    expect(host.updateParagraph).toHaveBeenCalledWith('heading 2')

    expect(actions.runHostCreateTable(host, legacy, { rows: 4, columns: 3 })).toBe(true)
    expect(legacy.createTable).toHaveBeenCalledWith({ rows: 4, columns: 3 })
    expect(host.createTable).not.toHaveBeenCalled()

    expect(actions.runHostCreateTable(host, null, { rows: 4, columns: 3 })).toBe(true)
    expect(host.createTable).toHaveBeenCalledWith({ rows: 4, columns: 3 })

    expect(actions.runHostParagraphAction(host, legacy, 'duplicate')).toBe(true)
    expect(legacy.duplicate).toHaveBeenCalledTimes(1)
    expect(actions.runHostParagraphAction(host, null, 'duplicate')).toBe(true)
    expect(actions.runHostParagraphAction(host, null, 'createParagraph')).toBe(true)
    expect(actions.runHostParagraphAction(host, null, 'deleteParagraph')).toBe(true)
    expect(host.duplicateParagraph).toHaveBeenCalledTimes(1)
    expect(host.createParagraph).toHaveBeenCalledTimes(1)
    expect(host.deleteParagraph).toHaveBeenCalledTimes(1)
  })

  it('InkivayaHostAdapter.updateParagraph transforms single & multi-block selections with atomic single-step undo', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'sample text\nsecond line', { readOnly: false })
      adapter.selectRange(0, 11)

      expect(adapter.updateParagraph('heading 1')).toBe(true)
      expect(readMarkdown(adapter)).toBe('# sample text\nsecond line')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('sample text\nsecond line')

      adapter.selectRange(0, 5)
      expect(adapter.updateParagraph('heading 2')).toBe(true)
      expect(readMarkdown(adapter)).toBe('## sample text\nsecond line')
      expect(adapter.updateParagraph('upgrade heading')).toBe(true)
      expect(readMarkdown(adapter)).toBe('### sample text\nsecond line')
      expect(adapter.updateParagraph('degrade heading')).toBe(true)
      expect(readMarkdown(adapter)).toBe('## sample text\nsecond line')
      expect(adapter.updateParagraph('heading 2')).toBe(true)
      expect(readMarkdown(adapter)).toBe('sample text\nsecond line')

      // Multi-block list conversion
      adapter.selectRange(0, 23)
      expect(adapter.updateParagraph('ul-bullet')).toBe(true)
      expect(readMarkdown(adapter)).toBe('- sample text\n- second line')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('sample text\nsecond line')

      adapter.selectRange(0, 23)
      expect(adapter.updateParagraph('ol-order')).toBe(true)
      expect(readMarkdown(adapter)).toBe('1. sample text\n2. second line')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('sample text\nsecond line')

      adapter.selectRange(0, 5)
      expect(adapter.updateParagraph('ul-task')).toBe(true)
      expect(readMarkdown(adapter)).toBe('- [ ] sample text\nsecond line')
      expect(adapter.updateParagraph('blockquote')).toBe(true)
      expect(readMarkdown(adapter)).toBe('> sample text\nsecond line')
      expect(adapter.updateParagraph('pre')).toBe(true)
      expect(readMarkdown(adapter)).toBe('```\nsample text\n```\nsecond line')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('> sample text\nsecond line')

      expect(adapter.updateParagraph('paragraph')).toBe(true)
      expect(readMarkdown(adapter)).toBe('sample text\nsecond line')
      expect(adapter.updateParagraph('mathblock')).toBe(true)
      expect(readMarkdown(adapter)).toBe('$$\nsample text\n$$\nsecond line')
      adapter.undo()
      expect(adapter.updateParagraph('html')).toBe(true)
      expect(readMarkdown(adapter)).toBe('<div>sample text</div>\nsecond line')
      adapter.undo()
      expect(adapter.updateParagraph('hr')).toBe(true)
      expect(readMarkdown(adapter)).toBe('---\nsecond line')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter.createTable inserts a 4x3 GFM table atomically and blocks edits in readOnly mode', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'placeholder', { readOnly: false })
      adapter.selectRange(0, 0)
      expect(adapter.createTable({ rows: 4, columns: 3 })).toBe(true)
      const md = readMarkdown(adapter)
      const lines = md.split('\n')
      // Non-empty line: preserves 'placeholder' + blank line + 5-line table + trailing blank paragraph = 9 lines
      expect(lines).toHaveLength(9)
      expect(lines[0]).toBe('placeholder')
      expect(lines[1]).toBe('')
      expect(lines[3]).toMatch(/^\|\s*---\s*\|\s*---\s*\|\s*---\s*\|$/)
      expect(lines[7]).toBe('')
      expect(lines[8]).toBe('')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('placeholder')

      const onBlocked = vi.fn()
      adapter.on('readonly-blocked', onBlocked)
      adapter.setOptions({ readOnly: true })
      expect(adapter.updateParagraph('heading 1')).toBe(false)
      expect(adapter.createTable({ rows: 2, columns: 2 })).toBe(false)
      expect(onBlocked).toHaveBeenCalledTimes(2)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter supports duplicateParagraph, createParagraph, and deleteParagraph with single-step undo', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'alpha\nbeta', { readOnly: false })
      adapter.selectRange(0, 0)

      expect(adapter.duplicateParagraph()).toBe(true)
      expect(readMarkdown(adapter)).toBe('alpha\nalpha\nbeta')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('alpha\nbeta')

      adapter.selectRange(0, 0)
      expect(adapter.createParagraph()).toBe(true)
      expect(readMarkdown(adapter)).toBe('alpha\n\nbeta')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('alpha\nbeta')

      adapter.selectRange(0, 0)
      expect(adapter.deleteParagraph()).toBe(true)
      expect(readMarkdown(adapter)).toBe('beta')
      adapter.undo()
      expect(readMarkdown(adapter)).toBe('alpha\nbeta')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter tracks .mu-active, .mu-focus-selection, and data-inkiva-search-match blocks for Focus mode', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      const md = 'first block\nsecond block\nthird block\nfourth match'
      adapter.mount(container, md, { readOnly: false })

      adapter.selectRange(0, 0)
      expect(container.querySelector('[data-block-index="0"]')?.classList.contains('mu-active')).toBe(true)
      expect(container.querySelector('[data-block-index="1"]')?.classList.contains('mu-active')).toBe(false)

      // Cross-block selection spans block 0 and block 1
      adapter.selectRange(0, 18)
      expect(container.querySelector('[data-block-index="0"]')?.classList.contains('mu-focus-selection')).toBe(true)
      expect(container.querySelector('[data-block-index="1"]')?.classList.contains('mu-focus-selection')).toBe(true)
      expect(container.querySelector('[data-block-index="2"]')?.classList.contains('mu-focus-selection')).toBe(false)

      const matchStart = md.indexOf('fourth match')
      adapter.syncSearchMatchBlocks([{ start: matchStart, end: matchStart + 12 }])
      expect(container.querySelector('[data-block-index="3"]')?.getAttribute('data-inkiva-search-match')).toBe('true')
      expect(container.querySelector('[data-block-index="2"]')?.getAttribute('data-inkiva-search-match')).toBeNull()

      adapter.syncSearchMatchBlocks([])
      expect(container.querySelector('[data-block-index="3"]')?.getAttribute('data-inkiva-search-match')).toBeNull()
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('editor.vue wires handleEditParagraph, handleDialogTableConfirm, handleParagraph, typewriter listeners, and Focus CSS', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf8')
    expect(src).toContain('runHostEditParagraph(editorHostPort.value, editor.value, type)')
    expect(src).toContain('runHostCreateTable(editorHostPort.value, editor.value, tableChecker)')
    expect(src).toContain('runHostParagraphAction(editorHostPort.value, editor.value, type)')

    const inkivayaMountStart = src.indexOf("if (activeKernel === 'inkivaya') {")
    const inkivayaMountEnd = src.indexOf('const muya = markRaw', inkivayaMountStart)
    const inkivayaBlock = src.slice(inkivayaMountStart, inkivayaMountEnd)
    expect(inkivayaBlock).toContain("registerBusHandler('duplicate', handleParagraph)")
    expect(inkivayaBlock).toContain("registerBusHandler('createParagraph', handleParagraph)")
    expect(inkivayaBlock).toContain("registerBusHandler('deleteParagraph', handleParagraph)")
    expect(inkivayaBlock).toContain("addEventListener('beforeinput', handleTypewriterBeforeInput, true)")
    expect(inkivayaBlock).toContain('markExplicitEditorInteraction')
    expect(inkivayaBlock).toContain('typewriterFollow.shouldFollow()')

    expect(src).toContain(".editor-component.mu-focus-mode[data-inkiva-kernel='inkivaya']")
    expect(src).toContain("data-inkiva-search-match='true'")
    expect(src).toContain('syncSearchMatchBlocks')
  })
})
