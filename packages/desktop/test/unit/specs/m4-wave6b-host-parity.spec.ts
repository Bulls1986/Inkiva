import { afterEach, describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import { attachInkivayaFloatTools, type InkivayaFloatToolsHandle } from '@/editor/inkivayaFloatTools'
import type { EditorHostPort } from '@/editor/EditorHostPort'

describe('M4-Wave 6B: host outline/empty-hint/cursor/quick-insert parity', () => {
  let adapter: InkivayaHostAdapter | null = null
  let floatHandle: InkivayaFloatToolsHandle | null = null

  afterEach(() => {
    floatHandle?.dispose()
    floatHandle = null
    adapter?.destroy()
    adapter = null
    document.body.innerHTML = ''
  })

  it('marks empty headings separated only by blank lines as non-collapsible', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(
      container,
      [
        '# Core',
        '',
        '## Leaf With Body',
        '',
        'Leaf body paragraph.',
        '',
        '## Empty Heading',
        '',
        '# Second Top',
        '',
        'Second body.'
      ].join('\n'),
      {}
    )

    const state = adapter.getHeadingCollapseState()
    const byKey = new Map(state.map((s) => [s.key, s]))
    expect(byKey.get('leaf-with-body')?.collapsible).toBe(true)
    expect(byKey.get('empty-heading')?.collapsible).toBe(false)
    expect(byKey.get('second-top')?.collapsible).toBe(true)
  })

  it('computes { line, ch } from live caret via getCursorOffset', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, 'first para\n\nsecond para\n\nthird para here\n', {})

    const line4Offset = 'first para\n\nsecond para\n\nthird '.length
    adapter.selectRange?.(line4Offset, line4Offset)
    const cursor = (adapter as unknown as {
      getCursorOffset?: () => {
        anchor: { line: number; ch: number }
        focus: { line: number; ch: number }
      } | null
    }).getCursorOffset?.()
    expect(cursor).toEqual({
      anchor: { line: 4, ch: 6 },
      focus: { line: 4, ch: 6 }
    })
  })

  it('updates empty paragraph empty-hint attribute when setLocale is called', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, '\n', {})

    const setLocale = (adapter as unknown as { setLocale?: (locale: string) => void }).setLocale
    expect(typeof setLocale).toBe('function')
    setLocale?.call(adapter, 'en')
    const p = container.querySelector('p, [data-block-kind="paragraph"]')
    expect(p?.getAttribute('empty-hint')).toBe('Type / to insert...')

    setLocale?.call(adapter, 'zh-CN')
    expect(p?.getAttribute('empty-hint')).toBe('输入 / 插入段落')
  })

  it('opens .mu-quick-insert on / in empty paragraph and transforms to heading 1 on click', () => {
    const container = document.createElement('div')
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.setAttribute('data-block-kind', 'paragraph')
    p.setAttribute('data-block-index', '0')
    p.textContent = '/'
    container.appendChild(p)
    document.body.appendChild(container)

    let markdown = '/'
    const replaceContent = vi.fn((next: string) => {
      markdown = next
    })
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => markdown, release: () => {} }),
      replaceContent,
      getSelectionBlockRange: () => [0, 0] as const
    } as unknown as EditorHostPort

    floatHandle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })

    const sel = window.getSelection()
    const range = document.createRange()
    range.setStart(p.firstChild!, 1)
    range.collapse(true)
    sel?.removeAllRanges()
    sel?.addRange(range)

    p.dispatchEvent(new KeyboardEvent('keyup', { key: '/', bubbles: true }))
    const heading1 = document.querySelector('.mu-quick-insert [data-label="atx-heading 1"]') as HTMLElement | null
    expect(heading1).not.toBeNull()
    const wrapper = heading1?.closest('.mu-float-wrapper') as HTMLElement | null
    expect(Number.parseFloat(wrapper?.style.opacity || '0')).toBeGreaterThan(0)

    heading1?.click()
    expect(replaceContent).toHaveBeenCalled()
    expect(markdown).toMatch(/^#\s?/)
    expect(document.querySelector('.mu-quick-insert')).toBeNull()
  })

  it('reorders a heading section atomically with moveHeadingSection and supports single-step undo/redo', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(
      container,
      ['# Alpha', '', 'Alpha body', '', '## Alpha Sub', '', 'Alpha sub body', '', '# Beta', '', 'Beta body'].join('\n'),
      {}
    )

    const outlineBefore = adapter.getOutlineSnapshot()
    expect(outlineBefore.map((h) => h.content)).toEqual(['Alpha', 'Alpha Sub', 'Beta'])
    const alphaIdx = outlineBefore[0].blockIndex
    const betaIdx = outlineBefore[2].blockIndex

    const move = (adapter as unknown as {
      moveHeadingSection?: (s: number, t: number, p: 'before' | 'after') => { moved: boolean; nextHeadingIndex: number }
    }).moveHeadingSection?.call(adapter, alphaIdx, betaIdx, 'after')
    expect(move?.moved).toBe(true)
    expect(adapter.getOutlineSnapshot().map((h) => h.content)).toEqual(['Beta', 'Alpha', 'Alpha Sub'])

    adapter.undo()
    expect(adapter.getOutlineSnapshot().map((h) => h.content)).toEqual(['Alpha', 'Alpha Sub', 'Beta'])
    adapter.redo()
    expect(adapter.getOutlineSnapshot().map((h) => h.content)).toEqual(['Beta', 'Alpha', 'Alpha Sub'])
  })

  it('handles Ctrl+End / Ctrl+Home respecting collapsed trailing sections and empty trailing structures', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(
      container,
      [
        '# Doc',
        '',
        '## Section 1',
        '',
        'Body 1.',
        '',
        '## Section 2',
        '',
        'Body 2.'
      ].join('\n'),
      {}
    )

    // Uncollapsed: Ctrl+End lands on Body 2.
    const firstBlock = container.querySelector('[data-block-index="0"]') as HTMLElement
    firstBlock.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true, cancelable: true }))
    const focusAfterEnd = () => {
      const sel = window.getSelection()
      const n = sel?.focusNode
      const el = n?.nodeType === 1 ? (n as Element) : n?.parentElement
      return (el?.closest('[data-block-index]')?.textContent ?? '').trim()
    }
    expect(focusAfterEnd()).toContain('Body 2.')

    // Collapsed trailing section: Ctrl+End lands on Section 2 heading, still collapsed.
    adapter.setHeadingCollapsed('section-2', true)
    firstBlock.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(focusAfterEnd()).toContain('Doc')

    firstBlock.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(focusAfterEnd()).toContain('Section 2')
    expect(adapter.getHeadingCollapseState().find((s) => s.key === 'section-2')?.collapsed).toBe(true)

    // Empty fenced code block at end is a valid landing target.
    adapter.setContent('# Doc\n\n## Section\n\nBody.\n\n```\n\n```\n')
    const blocks = container.querySelectorAll('[data-block-index]')
    const lastBlock = blocks[blocks.length - 1] as HTMLElement
    const firstAfter = container.querySelector('[data-block-index="0"]') as HTMLElement
    firstAfter.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true, cancelable: true }))
    const selCode = window.getSelection()
    const elCode = selCode?.focusNode?.nodeType === 1 ? (selCode.focusNode as Element) : selCode?.focusNode?.parentElement
    expect(elCode ? lastBlock.contains(elCode) : false).toBe(true)

    // List whose last item is empty is a valid landing target.
    adapter.setContent('# Doc\n\n## Section\n\nBody.\n\n- item one\n- \n')
    const listBlocks = container.querySelectorAll(':scope > [data-block-index]')
    const lastListBlock = listBlocks[listBlocks.length - 1] as HTMLElement
    const firstList = container.querySelector(':scope > [data-block-index="0"]') as HTMLElement
    firstList.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true, cancelable: true }))
    const selList = window.getSelection()
    const elList = selList?.focusNode?.nodeType === 1 ? (selList.focusNode as Element) : selList?.focusNode?.parentElement
    expect(lastListBlock.tagName).toBe('UL')
    expect(elList ? lastListBlock.contains(elList) : false).toBe(true)

    // Subsequent selectionchange inside grouped non-first <li> must NOT snap back to H1 (block 0).
    const lastLi = lastListBlock.querySelector('li:last-child') as HTMLElement
    const liIdx = Number(lastLi.getAttribute('data-block-index'))
    const r = document.createRange()
    r.setStart(lastLi.querySelector('p') ?? lastLi, 0)
    r.collapse(true)
    selList?.removeAllRanges()
    selList?.addRange(r)
    document.dispatchEvent(new Event('selectionchange'))
    const afterSc = window.getSelection()?.focusNode
    const afterEl = afterSc?.nodeType === 1 ? (afterSc as Element) : afterSc?.parentElement
    expect(Number.isInteger(liIdx)).toBe(true)
    expect(afterEl ? lastListBlock.contains(afterEl) : false).toBe(true)
  })

  it('re-hides collapsed body blocks after detachTab -> attachTab -> setHeadingCollapseState', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(
      container,
      [
        '# Core Architecture',
        '',
        'Overview paragraph.',
        '',
        '## Rendering Pipeline',
        '',
        'Pipeline paragraph.',
        '',
        '# Second Top Section',
        '',
        'Second top body.'
      ].join('\n'),
      {}
    )

    adapter.setHeadingCollapsed('core-architecture', true)
    const saved = adapter.getHeadingCollapseState()
    const cold1 = adapter.detachTab('tab-1')
    adapter.attachTab('tab-2', '# Tab Two\n\nBody two.\n')
    const cold2 = adapter.detachTab('tab-2')
    adapter.attachTab('tab-1', cold1)
    adapter.setHeadingCollapseState(saved)
    cold2.dispose()

    const overview = Array.from(container.querySelectorAll('p')).find(
      (p) => p.textContent?.trim() === 'Overview paragraph.'
    ) as HTMLElement | undefined
    // Under kernel-level collapsed ranges, collapsed body blocks are evicted from DOM (not merely display:none).
    expect(overview).toBeUndefined()

    // Expanding re-mounts the body block visibly.
    adapter.setHeadingCollapsed('core-architecture', false)
    const restoredOverview = Array.from(container.querySelectorAll('p')).find(
      (p) => p.textContent?.trim() === 'Overview paragraph.'
    ) as HTMLElement | undefined
    expect(restoredOverview).toBeDefined()
    expect(restoredOverview?.hidden).toBe(false)
    expect(restoredOverview?.style.display).not.toBe('none')
  })

  it('skips redundant DOM sync and collapse-listener notification when setHeadingCollapseState is unchanged', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(
      container,
      '# Section One\n\nBody paragraph.\n\n# Section Two\n\nAnother paragraph.\n',
      {}
    )

    const onCollapseChange = vi.fn()
    adapter.onHeadingCollapseChange(onCollapseChange)
    const qsaSpy = vi.spyOn(container, 'querySelectorAll')

    // Default state has zero collapsed headings; applying an empty/uncollapsed state must be a no-op.
    adapter.setHeadingCollapseState([
      { key: 'section-one', collapsed: false },
      { key: 'section-two', collapsed: false }
    ])

    expect(onCollapseChange).not.toHaveBeenCalled()
    expect(qsaSpy).not.toHaveBeenCalled()
  })

  it('syncs headings at most once per scroll frame and skips paragraph empty-hint scans on multi-block scroll', async() => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    adapter = new InkivayaHostAdapter()
    adapter.mount(
      container,
      [
        '# Heading 0',
        '',
        'Paragraph 0 body text.',
        '',
        '## Heading 1',
        '',
        'Paragraph 1 body text.',
        '',
        '## Heading 2',
        '',
        'Paragraph 2 body text.'
      ].join('\n'),
      {}
    )
    await Promise.resolve()
    await Promise.resolve()

    const qsaSpy = vi.spyOn(container, 'querySelectorAll')
    // Simulate a scroll event accompanied by a DOM child mutation (as renderViewport does)
    const extraP = document.createElement('p')
    extraP.className = 'mu-paragraph'
    extraP.setAttribute('data-block-kind', 'paragraph')
    extraP.textContent = 'Scrolled paragraph.'
    container.appendChild(extraP)
    container.scrollTop = 120
    container.dispatchEvent(new Event('scroll'))
    await Promise.resolve()
    await Promise.resolve()

    const headingQueries = qsaSpy.mock.calls.filter(([sel]) =>
      String(sel).includes('data-block-kind="heading"')
    )
    const paragraphQueries = qsaSpy.mock.calls.filter(([sel]) =>
      String(sel).includes('data-block-kind="paragraph"')
    )
    expect(headingQueries.length).toBeLessThanOrEqual(1)
    expect(paragraphQueries.length).toBe(0)
  })
})
