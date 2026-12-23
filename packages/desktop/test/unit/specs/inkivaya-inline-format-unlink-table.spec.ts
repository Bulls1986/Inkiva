import { describe, expect, it, vi } from 'vitest'
import { attachInkivayaFloatTools } from '@/editor/inkivayaFloatTools'
import {
  clearInlineFormatting,
  isWrappedWithPair,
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

describe('P1-3: multi-span inline format detection and cross-block formatting', () => {
  it('isWrappedWithPair does not misclassify multiple separate spans as one wrapped span', () => {
    expect(isWrappedWithPair('**foo** and **bar**', '', '', '**', '**')).toBeNull()
    expect(isWrappedWithPair('~~a~~ ~~b~~', '', '', '~~', '~~')).toBeNull()
    expect(isWrappedWithPair('`a` + `b`', '', '', '`', '`')).toBeNull()
    expect(isWrappedWithPair('==a== ==b==', '', '', '==', '==')).toBeNull()
    expect(isWrappedWithPair('<u>a</u> <u>b</u>', '', '', '<u>', '</u>')).toBeNull()
    expect(isWrappedWithPair('$x$ + $y$', '', '', '$', '$')).toBeNull()
    expect(isWrappedWithPair('*a* and *b*', '', '', '*', '*')).toBeNull()

    // Valid single wrapped spans remain detected
    expect(isWrappedWithPair('**foo**', '', '', '**', '**')).toBe('inner')
    expect(isWrappedWithPair('**foo *bar* baz**', '', '', '**', '**')).toBe('inner')
    expect(isWrappedWithPair('<u>a <u>b</u> c</u>', '', '', '<u>', '</u>')).toBe('inner')
    expect(isWrappedWithPair('***both***', '', '', '**', '**')).toBe('inner')
  })

  it('toggleInlineFormat wraps multi-span selections instead of stripping outer markers', () => {
    const md = '**foo** and **bar**'
    const res = toggleInlineFormat(md, 0, md.length, 'strong')
    expect(res.markdown).not.toBe('foo** and **bar')
  })

  it('formatInline does not strip outer markers on multi-span selection and wraps cross-block non-empty lines individually', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      const multi = '**foo** and **bar**'
      adapter.mount(container, multi, { readOnly: false })
      adapter.selectRange(0, multi.length)
      expect(adapter.formatInline('strong')).toBe(true)
      expect(readMarkdown(adapter)).not.toBe('foo** and **bar')

      const cross = 'para1\n\npara2'
      adapter.replaceContent(cross)
      adapter.selectRange(0, cross.length)
      expect(adapter.formatInline('strong')).toBe(true)
      expect(readMarkdown(adapter)).toBe('**para1**\n\n**para2**')
      // Toggling again cleanly unwraps each non-empty line
      expect(adapter.formatInline('strong')).toBe(true)
      expect(readMarkdown(adapter)).toBe('para1\n\npara2')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})

describe('P1-5: unlinkAtText exact range targeting', () => {
  it('unlinks the targeted second occurrence without mutating an earlier identical link or code block', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      const md = '```\n[docs](https://example.com)\n```\n\nFirst [docs](https://example.com) and second [docs](https://example.com).'
      adapter.mount(container, md, { readOnly: false })
      const secondStart = md.lastIndexOf('[docs](https://example.com)')
      const secondEnd = secondStart + '[docs](https://example.com)'.length
      expect(adapter.unlinkAtText('docs', 'https://example.com', { start: secondStart, end: secondEnd })).toBe(true)
      expect(readMarkdown(adapter)).toBe(
        '```\n[docs](https://example.com)\n```\n\nFirst [docs](https://example.com) and second docs.'
      )
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('float toolbar passes link span range to unlinkAtText when DOM provides block/logical offsets', () => {
    const container = document.createElement('div')
    const p = document.createElement('p')
    p.setAttribute('data-block-index', '2')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://example.com')
    link.setAttribute('data-raw', '[docs](https://example.com)')
    link.setAttribute('data-logical-start', '8')
    link.textContent = 'docs'
    p.appendChild(link)
    container.appendChild(p)
    document.body.appendChild(container)

    const unlinkAtText = vi.fn(() => true)
    const md = 'First [docs](https://example.com)\n\nSecond [docs](https://example.com)'
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => md, release: () => {} }),
      getInkivayaEditor: () => ({
        getSelectionMapper: () => ({
          docPositionToGlobal: (pos: { blockIndex: number; utf16Offset: number }) =>
            (pos.blockIndex === 2 ? 35 : 0) + pos.utf16Offset
        }),
        getBlockText: () => ({ text: 'Second [docs](https://example.com)' })
      }),
      unlinkAtText
    } as unknown as Parameters<typeof attachInkivayaFloatTools>[0]['host']

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })
    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const unlinkBtn = document.body.querySelector('.mu-link-tools-container li.item.unlink') as HTMLElement | null
      expect(unlinkBtn).not.toBeNull()
      unlinkBtn?.click()
      expect(unlinkAtText).toHaveBeenCalledWith('docs', 'https://example.com', { start: 42, end: 69 })
    } finally {
      handle.dispose()
      container.remove()
    }
  })
})

describe('P1-6: createTable preserves non-empty paragraph text', () => {
  it('appends table after non-empty line instead of overwriting it, and replaces empty line in place', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'hello world', { readOnly: false })
      adapter.setCursorByOffset({ anchor: { line: 0, ch: 5 }, focus: { line: 0, ch: 5 } })
      expect(adapter.createTable({ rows: 2, columns: 2 })).toBe(true)
      const afterNonEmpty = readMarkdown(adapter)
      expect(afterNonEmpty.startsWith('hello world\n\n|')).toBe(true)
      const sel1 = adapter.getInkivayaEditor()?.getSelection()
      expect(sel1?.focus).toEqual({ blockIndex: 2, utf16Offset: 2 })

      adapter.replaceContent('')
      expect(adapter.createTable({ rows: 2, columns: 2 })).toBe(true)
      expect(readMarkdown(adapter).startsWith('|')).toBe(true)
      const sel2 = adapter.getInkivayaEditor()?.getSelection()
      expect(sel2?.focus).toEqual({ blockIndex: 0, utf16Offset: 2 })
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})

describe('P2-8: clearInlineFormatting protects inline code and currency', () => {
  it('preserves raw asterisks inside inline code and keeps currency amounts intact', () => {
    expect(clearInlineFormatting('`**raw**`')).toBe('**raw**')
    expect(clearInlineFormatting('`~~keep~~` and `==stay==`')).toBe('~~keep~~ and ==stay==')
    expect(clearInlineFormatting('$10 and $20')).toBe('$10 and $20')
    expect(clearInlineFormatting('Price $10+$20 or $5-$10')).toBe('Price $10+$20 or $5-$10')
    expect(clearInlineFormatting('Hello **<u>==`world`==</u>** [link](https://a.com)')).toBe('Hello world link')
    expect(clearInlineFormatting('$E=mc^2$')).toBe('E=mc^2')
  })
})
