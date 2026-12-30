import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  clearInlineFormatting,
  clearInlineFormattingInRange,
  detectActiveInlineFormats,
  getBuiltInQuickInsertItems,
  getInlineFormatItems,
  INLINE_FORMAT_ITEMS,
  toggleInlineFormat
} from '@/editor/inkivayaFloatToolsData'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

const withAdapter = (initialMarkdown: string, fn: (adapter: InkivayaHostAdapter) => void): void => {
  const adapter = new InkivayaHostAdapter()
  const container = document.createElement('div')
  document.body.appendChild(container)
  try {
    adapter.mount(container, initialMarkdown, { readOnly: false })
    fn(adapter)
  } finally {
    adapter.destroy()
    container.remove()
  }
}

describe('Track B #1B & #3B: empty document headings, code fence, and math block', () => {
  it.each([
    ['heading 1', '# ', 2],
    ['heading 2', '## ', 3],
    ['heading 3', '### ', 4],
    ['heading 4', '#### ', 5],
    ['heading 5', '##### ', 6],
    ['heading 6', '###### ', 7]
  ])('applies %s on a completely empty document and places caret after prefix', (type, expectedMd, expectedOffset) => {
    withAdapter('', (adapter) => {
      expect(adapter.updateParagraph(type)).toBe(true)
      expect(readMarkdown(adapter)).toBe(expectedMd)
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      expect(editor?.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: expectedOffset })
      editor?.insertTextAtSelection('Title')
      expect(readMarkdown(adapter)).toBe(`${expectedMd}Title`)
    })
  })

  it('inserts an empty code fence on an empty document with caret on the inner empty line', () => {
    withAdapter('', (adapter) => {
      expect(adapter.updateParagraph('pre')).toBe(true)
      expect(readMarkdown(adapter)).toBe('```\n\n```')
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      editor?.insertTextAtSelection('x')
      expect(readMarkdown(adapter)).toBe('```\nx\n```')
    })
  })

  it('inserts an empty math block on an empty document with caret on the inner empty line', () => {
    withAdapter('', (adapter) => {
      expect(adapter.updateParagraph('mathblock')).toBe(true)
      expect(readMarkdown(adapter)).toBe('$$\n\n$$')
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      editor?.insertTextAtSelection('x')
      expect(readMarkdown(adapter)).toBe('$$\nx\n$$')
    })
  })
})

describe('Track B #2A & #3A: caret placement inside pre/mathblock and trailing paragraph after table', () => {
  it('keeps caret at end of existing line inside code fence when converting text', () => {
    withAdapter('const a = 1', (adapter) => {
      adapter.selectRange(0, 0)
      expect(adapter.updateParagraph('pre')).toBe(true)
      expect(readMarkdown(adapter)).toBe('```\nconst a = 1\n```')
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      editor?.insertTextAtSelection(';')
      expect(readMarkdown(adapter)).toBe('```\nconst a = 1;\n```')
    })
  })

  it('keeps caret on inner empty line when inserting code fence on blank line after paragraph', () => {
    withAdapter('a\n\n', (adapter) => {
      const md = readMarkdown(adapter)
      adapter.selectRange(md.length, md.length)
      expect(adapter.updateParagraph('pre')).toBe(true)
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      editor?.insertTextAtSelection('x')
      expect(readMarkdown(adapter)).not.toContain('```x')
      expect(readMarkdown(adapter)).toContain('```\nx\n```')
    })
  })

  it('keeps caret after x and before closing $$ when converting paragraph to mathblock', () => {
    withAdapter('x', (adapter) => {
      adapter.selectRange(1, 1)
      expect(adapter.updateParagraph('mathblock')).toBe(true)
      expect(readMarkdown(adapter)).toBe('$$\nx\n$$')
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      editor?.insertTextAtSelection('y')
      expect(readMarkdown(adapter)).toBe('$$\nxy\n$$')
    })
  })

  it('adds a trailing blank paragraph after createTable at end of document', () => {
    withAdapter('', (adapter) => {
      expect(adapter.createTable({ rows: 2, columns: 2 })).toBe(true)
      const md = readMarkdown(adapter)
      expect(md.startsWith('|')).toBe(true)
      expect(md.endsWith('\n\n')).toBe(true)
      const sel = adapter.getInkivayaEditor()?.getSelection()
      expect(sel?.focus).toEqual({ blockIndex: 0, utf16Offset: 2 })
    })

    withAdapter('hello world', (adapter) => {
      adapter.setCursorByOffset({ anchor: { line: 0, ch: 5 }, focus: { line: 0, ch: 5 } })
      expect(adapter.createTable({ rows: 2, columns: 2 })).toBe(true)
      const md = readMarkdown(adapter)
      expect(md.startsWith('hello world\n\n|')).toBe(true)
      expect(md.endsWith('\n\n')).toBe(true)
      const sel = adapter.getInkivayaEditor()?.getSelection()
      expect(sel?.focus).toEqual({ blockIndex: 2, utf16Offset: 2 })
    })
  })
})

describe('Track B #7: horizontal rule avoids Setext heading and lands caret in new empty paragraph', () => {
  it('inserts blank line before --- when immediately following non-empty paragraph and adds trailing paragraph', () => {
    withAdapter('Before\n\n', (adapter) => {
      const md = readMarkdown(adapter)
      adapter.selectRange(md.length, md.length)
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      const blocks = Array.from({ length: editor?.getBlockCount() ?? 0 }, (_, i) => editor?.getBlockText(i)?.text)
      expect(blocks.length).toBeGreaterThanOrEqual(2)
      expect(adapter.updateParagraph('hr')).toBe(true)
      expect(readMarkdown(adapter)).toBe('Before\n\n---\n\n')
      editor?.insertTextAtSelection('X')
      expect(readMarkdown(adapter)).toBe('Before\n\n---\n\nX')
    })

    withAdapter('Before', (adapter) => {
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      adapter.selectRange(6, 6)
      editor?.insertTextAtSelection('\n')
      editor?.insertTextAtSelection('\n')
      expect(adapter.updateParagraph('hr')).toBe(true)
      expect(readMarkdown(adapter)).toBe('Before\n\n---\n\n')
      editor?.insertTextAtSelection('X')
      expect(readMarkdown(adapter)).toBe('Before\n\n---\n\nX')
    })

    withAdapter('', (adapter) => {
      expect(adapter.updateParagraph('hr')).toBe(true)
      expect(readMarkdown(adapter)).toBe('---\n\n')
      adapter.getInkivayaEditor()?.insertTextAtSelection('X')
      expect(readMarkdown(adapter)).toBe('---\n\nX')
    })
  })

  it('slash menu hr item prevents Setext heading and places caret on trailing paragraph', () => {
    const hrItem = getBuiltInQuickInsertItems([], 'zh-CN').find((item) => item.label === 'hr')
    expect(hrItem).toBeDefined()
    expect(hrItem?.prefix).toBe('\n---\n\n')
    expect(hrItem?.caretOffset).toBe(hrItem?.prefix.length)
  })
})

describe('Track B #6A & #9–#12: authoritative inline formats, empty preset, clear inner/outer, and menu sync', () => {
  it('includes sup and sub in INLINE_FORMAT_ITEMS and getInlineFormatItems', () => {
    const baseTypes = INLINE_FORMAT_ITEMS.map((item) => item.type)
    expect(baseTypes).toContain('sup')
    expect(baseTypes).toContain('sub')

    const zhTypes = getInlineFormatItems('zh-CN', 'darwin').map((item) => item.type)
    expect(zhTypes).toContain('sup')
    expect(zhTypes).toContain('sub')
    const enItems = getInlineFormatItems('en', 'win32')
    expect(enItems.find((item) => item.type === 'sup')?.tip).toContain('Superscript')
    expect(enItems.find((item) => item.type === 'sub')?.tip).toContain('Subscript')
  })

  it('toggles, detects, and clears all 9 wrapper formats plus links including inner and outer clearing', () => {
    const cases: Array<[Exclude<Parameters<typeof toggleInlineFormat>[3], never>, string, string]> = [
      ['strong', '**', '**'],
      ['em', '*', '*'],
      ['u', '<u>', '</u>'],
      ['sup', '<sup>', '</sup>'],
      ['sub', '<sub>', '</sub>'],
      ['mark', '==', '=='],
      ['inline_code', '`', '`'],
      ['inline_math', '$', '$'],
      ['del', '~~', '~~']
    ]

    for (const [type, open, close] of cases) {
      const base = 'word'
      const wrapped = toggleInlineFormat(base, 0, base.length, type)
      expect(wrapped.markdown).toBe(`${open}${base}${close}`)
      expect(detectActiveInlineFormats(wrapped.markdown, wrapped.selStart, wrapped.selEnd).has(type)).toBe(true)
      expect(detectActiveInlineFormats(wrapped.markdown, 0, wrapped.markdown.length).has(type)).toBe(true)
      expect(clearInlineFormatting(wrapped.markdown)).toBe(base)
      expect(clearInlineFormattingInRange(wrapped.markdown, wrapped.selStart, wrapped.selEnd).markdown).toBe(base)
      expect(clearInlineFormattingInRange(wrapped.markdown, 0, wrapped.markdown.length).markdown).toBe(base)
    }

    expect(clearInlineFormatting('<sup>2</sup> and <sub>i</sub>')).toBe('2 and i')
    expect(clearInlineFormattingInRange('**<u>Bold</u>**', 5, 9).markdown).toBe('Bold')
    expect(clearInlineFormattingInRange('Read [docs](https://inkiva.net) now', 6, 10).markdown).toBe('Read docs now')
  })

  it('InkivayaHostAdapter.formatInline supports all 10 actions on selected text', () => {
    const cases: Array<[string, string, string]> = [
      ['strong', 'Bold', '**Bold**'],
      ['em', 'Italic', '*Italic*'],
      ['u', 'underline', '<u>underline</u>'],
      ['sup', '2', '<sup>2</sup>'],
      ['sub', 'i', '<sub>i</sub>'],
      ['mark', 'hi', '==hi=='],
      ['inline_code', 'code', '`code`'],
      ['inline_math', 'x^2', '$x^2$'],
      ['del', 'strike', '~~strike~~']
    ]

    for (const [type, input, expected] of cases) {
      withAdapter(input, (adapter) => {
        adapter.selectRange(0, input.length)
        expect(adapter.formatInline(type)).toBe(true)
        expect(readMarkdown(adapter)).toBe(expected)
        expect(adapter.getActiveInlineFormats()).toContain(type)
        expect(adapter.formatInline('clear')).toBe(true)
        expect(readMarkdown(adapter)).toBe(input)
      })
    }

    // #12: clear both full **Bold** selection and inner Bold selection
    withAdapter('**Bold**', (adapter) => {
      adapter.selectRange(0, 8)
      expect(adapter.formatInline('clear')).toBe(true)
      expect(readMarkdown(adapter)).toBe('Bold')
    })
  })

  it('#6A: collapsed cursor preset inserts paired markers, formats typed text, and second press cancels cleanly', () => {
    const cases: Array<[string, string, string]> = [
      ['strong', '****', '**hello**'],
      ['em', '**', '*hello*'],
      ['u', '<u></u>', '<u>hello</u>'],
      ['sup', '<sup></sup>', '<sup>hello</sup>'],
      ['sub', '<sub></sub>', '<sub>hello</sub>'],
      ['mark', '====', '==hello=='],
      ['inline_code', '``', '`hello`'],
      ['inline_math', '$$', '$hello$'],
      ['del', '~~~~', '~~hello~~']
    ]

    for (const [type, emptyPair, typed] of cases) {
      withAdapter('', (adapter) => {
        // First press: inserts empty paired markers with caret in middle
        expect(adapter.formatInline(type)).toBe(true)
        expect(readMarkdown(adapter)).toBe(emptyPair)
        expect(adapter.getActiveInlineFormats()).toContain(type)

        // Second press without typing: cancels empty markers cleanly
        expect(adapter.formatInline(type)).toBe(true)
        expect(readMarkdown(adapter)).toBe('')
        expect(adapter.getActiveInlineFormats()).not.toContain(type)

        // Re-apply and type inside markers
        expect(adapter.formatInline(type)).toBe(true)
        adapter.getInkivayaEditor()?.insertTextAtSelection('hello')
        expect(readMarkdown(adapter)).toBe(typed)
      })
    }
  })

  it('editor.vue syncs live active inline formats instead of hardcoding empty array and refreshes after handleInlineFormat', () => {
    const editorVuePath = resolve(
      __dirname,
      '../../../src/renderer/src/components/editorWithTabs/editor.vue'
    )
    const src = readFileSync(editorVuePath, 'utf8')
    const syncStart = src.indexOf('const syncInkivayaSelectionMenuState =')
    const syncEnd = src.indexOf('const pushSelectionMenuState =', syncStart)
    const syncBody = src.slice(syncStart, syncEnd)
    expect(syncBody).not.toContain('editorStore.SELECTION_FORMATS([])')
    expect(syncBody).toContain('getActiveInlineFormats')

    const fmtStart = src.indexOf('const handleInlineFormat =')
    const fmtEnd = src.indexOf('const handleToggleSectionFold =', fmtStart)
    const fmtBody = src.slice(fmtStart, fmtEnd)
    expect(fmtBody).toContain('syncInkivayaSelectionMenuState()')
  })

  it('#4: callout-tip creates collapsible [!TIP]- while alert-tip creates plain [!TIP]', () => {
    withAdapter('Helpful note', (adapter) => {
      adapter.selectRange(0, 12)
      expect(adapter.updateParagraph('callout-tip')).toBe(true)
      expect(readMarkdown(adapter)).toBe('> [!TIP]-\n> Helpful note')
    })

    withAdapter('Plain tip', (adapter) => {
      adapter.selectRange(0, 9)
      expect(adapter.updateParagraph('alert-tip')).toBe(true)
      expect(readMarkdown(adapter)).toBe('> [!TIP]\n> Plain tip')
    })
  })
})
