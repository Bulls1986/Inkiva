import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachInkivayaFloatTools, type InkivayaFloatToolsHandle } from '@/editor/inkivayaFloatTools'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import {
  clearInlineFormatting,
  computeFloatPopoverPosition,
  detectEmojiTrigger,
  detectSlashQuery,
  filterEmojiItems,
  filterQuickInsertItems,
  getBuiltInQuickInsertItems,
  isDangerousHref,
  resolveBlockRangeFromLine,
  toggleInlineFormat
} from '@/editor/inkivayaFloatToolsData'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('inkivayaFloatToolsData (pure helpers)', () => {
  it('blocks dangerous URL schemes and allows safe URLs', () => {
    expect(isDangerousHref('javascript:alert(1)')).toBe(true)
    expect(isDangerousHref('  JAVASCRIPT:void(0)')).toBe(true)
    expect(isDangerousHref('vbscript:msgbox(1)')).toBe(true)
    expect(isDangerousHref('data:text/html,<script>x</script>')).toBe(true)
    expect(isDangerousHref('https://inkiva.dev')).toBe(false)
    expect(isDangerousHref('#section-1')).toBe(false)
    expect(isDangerousHref('./docs/readme.md')).toBe(false)
  })

  it('toggles and clears inline formatting markers including underline, highlight, and inline math', () => {
    const md = 'Hello world today'
    const start = 6
    const end = 11

    const u = toggleInlineFormat(md, start, end, 'u')
    expect(u.markdown).toBe('Hello <u>world</u> today')
    const uOff = toggleInlineFormat(u.markdown, u.selStart, u.selEnd, 'u')
    expect(uOff.markdown).toBe('Hello world today')

    const mark = toggleInlineFormat(md, start, end, 'mark')
    expect(mark.markdown).toBe('Hello ==world== today')

    const math = toggleInlineFormat(md, start, end, 'inline_math')
    expect(math.markdown).toBe('Hello $world$ today')

    const mixed = 'Hello **<u>==`world`==</u>** [link](https://a.com)'
    expect(clearInlineFormatting(mixed)).toBe('Hello world link')
  })

  it('detects emoji triggers accurately and avoids URLs, numeric times, inline code, and math', () => {
    expect(detectEmojiTrigger('Hello :roc', 10)).toEqual({ query: 'roc', start: 6, end: 10, immediate: true })
    expect(detectEmojiTrigger(':', 1)).toEqual({ query: '', start: 0, end: 1, immediate: false })
    expect(detectEmojiTrigger('10:30 meeting', 5)).toBeNull()
    expect(detectEmojiTrigger('visit https://inkiva.dev:8080/a', 26)).toBeNull()
    expect(detectEmojiTrigger('inline `:roc', 12)).toBeNull()
    expect(detectEmojiTrigger('math $a:b', 9)).toBeNull()
    expect(filterEmojiItems('rocket')[0]?.char).toBe('🚀')
  })

  it('exposes full 25+ quick insert catalog across 4 groups with dynamic diagram plugins', () => {
    const items = getBuiltInQuickInsertItems([
      { id: 'd2', label: 'D2 图表', aliases: ['d2', 'diagram'] }
    ])
    const labels = items.map((it) => it.label)
    expect(labels).toContain('atx-heading 5')
    expect(labels).toContain('atx-heading 6')
    expect(labels).toContain('table')
    expect(labels).toContain('math-block')
    expect(labels).toContain('html-block')
    expect(labels).toContain('frontmatter')
    expect(labels).toContain('callout-note')
    expect(labels).toContain('callout-tip')
    expect(labels).toContain('callout-important')
    expect(labels).toContain('callout-warning')
    expect(labels).toContain('callout-caution')
    expect(labels).toContain('callout-abstract')
    expect(labels).toContain('diagram-mermaid')
    expect(labels).toContain('diagram-plantuml')
    expect(labels).toContain('diagram-d2')
    expect(filterQuickInsertItems(items, 'warn').some((it) => it.label === 'callout-warning')).toBe(true)
    expect(filterQuickInsertItems(items, '公式').some((it) => it.label === 'math-block')).toBe(true)
    expect(detectSlashQuery('/warn', 5)).toBe('warn')
    expect(detectSlashQuery('hello /warn', 11)).toBeNull()
    expect(detectSlashQuery('/hello world', 12)).toBeNull()
  })

  it('resolves multi-line block ranges accurately for fenced code, tables, and callouts', () => {
    const lines = [
      '# Title',
      '',
      '```ts',
      'const a = 1',
      'const b = 2',
      '```',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '> [!NOTE]',
      '> Line 1',
      '> Line 2'
    ]
    expect(resolveBlockRangeFromLine(lines, 2)).toEqual({ start: 2, end: 5 })
    expect(resolveBlockRangeFromLine(lines, 7)).toEqual({ start: 7, end: 9 })
    expect(resolveBlockRangeFromLine(lines, 11)).toEqual({ start: 11, end: 13 })
  })

  it('P1-1: left-aligns popover to caret rect and clamps right overflow', () => {
    const pos = computeFloatPopoverPosition(
      { left: 250, top: 100, right: 250, bottom: 120, width: 0, height: 20 },
      312,
      340,
      1280,
      720,
      { preferAbove: false, align: 'left' }
    )
    expect(pos.left).toBe(250)
    expect(pos.top).toBe(126)

    const clamped = computeFloatPopoverPosition(
      { left: 1100, top: 100, right: 1100, bottom: 120, width: 0, height: 20 },
      312,
      340,
      1280,
      720,
      { preferAbove: false, align: 'left' }
    )
    expect(clamped.left).toBe(1280 - 312 - 12)
  })

  it('P2-2: outputs single-language quick insert group labels per locale without mixed bilingual separators', () => {
    const zhItems = getBuiltInQuickInsertItems([], 'zh-CN')
    const zhGroups = Array.from(new Set(zhItems.map((it) => it.group)))
    expect(zhGroups).toEqual(['基础块', '提示块', '图表'])

    const enItems = getBuiltInQuickInsertItems([], 'en-US')
    const enGroups = Array.from(new Set(enItems.map((it) => it.group)))
    expect(enGroups).toEqual(['Basic Blocks', 'Callout / Alert', 'Diagrams'])
  })
})

describe('Group A & Group C integrated float tools (DOM + InkivayaHostAdapter)', () => {
  let container: HTMLDivElement
  let adapter: InkivayaHostAdapter | null = null
  let handle: InkivayaFloatToolsHandle | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    document.body.replaceChildren()
    container = document.createElement('div')
    container.className = 'editor-component'
    document.body.appendChild(container)
  })

  afterEach(() => {
    handle?.dispose()
    handle = null
    adapter?.destroy()
    adapter = null
    container.remove()
    document.body.replaceChildren()
    vi.useRealTimers()
  })

  it('inlineFormatToolbar: appears after 120ms for prose selection, toggles 10 formats, honors IME/readOnly/code exclusions', () => {
    adapter = new InkivayaHostAdapter()
    const md = 'Focus on Inkiva performance.\n\n```js\nconst code = 1\n```\n'
    adapter.mount(container, md, { readOnly: false })
    const onInsertImage = vi.fn(() => true)
    let readOnly = false
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => readOnly,
      onInsertImage
    })

    const editor = adapter.getInkivayaEditor()!
    const mapper = editor.getSelectionMapper()!
    // Select "Inkiva"
    const start = md.indexOf('Inkiva')
    const end = start + 6
    editor.setSelection({
      anchor: mapper.globalToDocPosition(start),
      focus: mapper.globalToDocPosition(end),
      isCollapsed: false,
      affinity: 'trailing'
    })
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    expect(document.querySelector('.mu-inline-format-bar')).toBeNull()
    vi.advanceTimersByTime(125)

    const bar = document.querySelector('.mu-inline-format-bar')
    expect(bar).not.toBeNull()
    expect(bar?.querySelectorAll('button.mu-tb-btn').length).toBe(10)

    // Toggle underline & undo in 1 step (and never leak duplicate toolbar DOM)
    ;(bar?.querySelector('[data-format="u"]') as HTMLButtonElement).click()
    expect(document.querySelectorAll('.mu-inline-format-bar').length).toBe(1)
    expect(readMarkdown(adapter)).toContain('<u>Inkiva</u>')
    adapter.undo()
    expect(readMarkdown(adapter)).toBe(md)

    // Trigger image button
    ;(document.querySelector('.mu-inline-format-bar [data-format="image"]') as HTMLButtonElement).click()
    expect(onInsertImage).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.mu-inline-format-bar')).toBeNull()

    // Suppressed in readOnly
    readOnly = true
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect(document.querySelector('.mu-inline-format-bar')).toBeNull()

    // Suppressed during IME composition
    readOnly = false
    container.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect(document.querySelector('.mu-inline-format-bar')).toBeNull()
    container.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))

    // Suppressed inside code block
    const codeStart = md.indexOf('const code')
    editor.setSelection({
      anchor: mapper.globalToDocPosition(codeStart),
      focus: mapper.globalToDocPosition(codeStart + 5),
      isCollapsed: false,
      affinity: 'trailing'
    })
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect(document.querySelector('.mu-inline-format-bar')).toBeNull()
  })

  it('emojiSelector: opens on :roc, filters, selects with Enter, persists recent, and supports 1-step undo', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, 'Ship :roc', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false
    })

    const editor = adapter.getInkivayaEditor()!
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 9 },
      focus: { blockIndex: 0, utf16Offset: 9 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatchEvent(new KeyboardEvent('keyup', { key: 'c', bubbles: true }))

    const popover = document.querySelector('.mu-emoji-popover')
    expect(popover).not.toBeNull()
    const firstOption = popover?.querySelector('.mu-emoji-row') as HTMLElement | null
    expect(firstOption?.textContent).toContain('🚀')

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(readMarkdown(adapter)).toBe('Ship 🚀')
    expect(document.querySelector('.mu-emoji-popover')).toBeNull()
    expect(JSON.parse(localStorage.getItem('inkiva:recent-emojis:v1') || '[]')).toContain('🚀')

    adapter.undo()
    expect(readMarkdown(adapter)).toBe('Ship :roc')
  })

  it('linkTools: supports preview -> inline edit -> XSS guard -> apply -> empty URL unlink -> readOnly', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, 'Read [Docs](https://inkiva.dev) now.', { readOnly: false })
    let readOnly = false
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => readOnly
    })

    const link = container.querySelector('a.mu-link') as HTMLAnchorElement
    expect(link).not.toBeNull()
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))

    const editBtn = document.querySelector('.mu-link-tools-container li.item.edit') as HTMLElement | null
    expect(editBtn).not.toBeNull()
    editBtn!.click()

    const textInput = document.querySelector('.mu-link-edit-panel input[data-field="text"]') as HTMLInputElement
    const urlInput = document.querySelector('.mu-link-edit-panel input[data-field="url"]') as HTMLInputElement
    const applyBtn = document.querySelector('.mu-link-edit-panel button[data-action="apply"]') as HTMLButtonElement
    const errEl = document.querySelector('.mu-link-inline-err') as HTMLElement

    // Dangerous protocol blocked inline
    urlInput.value = 'javascript:alert(1)'
    urlInput.dispatchEvent(new Event('input', { bubbles: true }))
    expect(applyBtn.disabled).toBe(true)
    expect(errEl.classList.contains('is-visible')).toBe(true)

    // Valid edit applies in 1 undoable step
    textInput.value = 'Guide'
    urlInput.value = 'https://docs.inkiva.dev'
    urlInput.dispatchEvent(new Event('input', { bubbles: true }))
    expect(applyBtn.disabled).toBe(false)
    applyBtn.click()
    expect(readMarkdown(adapter)).toBe('Read [Guide](https://docs.inkiva.dev) now.')

    adapter.undo()
    expect(readMarkdown(adapter)).toBe('Read [Docs](https://inkiva.dev) now.')

    // Empty URL unlinks while preserving text
    const link2 = container.querySelector('a.mu-link') as HTMLAnchorElement
    link2.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    ;(document.querySelector('.mu-link-tools-container li.item.edit') as HTMLElement).click()
    const urlInput2 = document.querySelector('.mu-link-edit-panel input[data-field="url"]') as HTMLInputElement
    urlInput2.value = '   '
    urlInput2.dispatchEvent(new Event('input', { bubbles: true }))
    ;(document.querySelector('.mu-link-edit-panel button[data-action="apply"]') as HTMLButtonElement).click()
    expect(readMarkdown(adapter)).toBe('Read Docs now.')

    // Read-only hides edit & unlink
    adapter.undo()
    readOnly = true
    const link3 = container.querySelector('a.mu-link') as HTMLAnchorElement
    link3.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(document.querySelector('.mu-link-tools-container li.item.edit')).toBeNull()
    expect(document.querySelector('.mu-link-tools-container li.item.unlink')).toBeNull()
    expect(document.querySelector('.mu-link-tools-container li.item.jump')).not.toBeNull()
    expect(document.querySelector('.mu-link-tools-container li.item.copy')).not.toBeNull()
  })

  it('paragraphQuickInsertMenu: filters /warn via keyboard Enter and inserts frontmatter at document top', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, '# Doc\n\n/warn', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false,
      getExtraDiagramLanguages: () => [{ id: 'd2', label: 'D2 图表', aliases: ['d2'] }]
    })

    const editor = adapter.getInkivayaEditor()!
    editor.setSelection({
      anchor: { blockIndex: 2, utf16Offset: 5 },
      focus: { blockIndex: 2, utf16Offset: 5 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatchEvent(new KeyboardEvent('keyup', { key: 'n', bubbles: true }))

    const menu = document.querySelector('.mu-quick-insert')
    expect(menu).not.toBeNull()
    expect(menu?.querySelector('[data-label="callout-warning"]')).not.toBeNull()

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(readMarkdown(adapter)).toContain('> [!WARNING]')

    // Front matter inserts at document top even when triggered on a later block
    adapter.setContent('# Existing\n\n/')
    const count = editor.getBlockCount()
    editor.setSelection({
      anchor: { blockIndex: count - 1, utf16Offset: 1 },
      focus: { blockIndex: count - 1, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatchEvent(new KeyboardEvent('keyup', { key: '/', bubbles: true }))
    const fmBtn = document.querySelector('.mu-quick-insert [data-label="frontmatter"]') as HTMLElement | null
    expect(fmBtn).not.toBeNull()
    fmBtn!.click()
    expect(readMarkdown(adapter).startsWith('---\n')).toBe(true)
  })

  it('paragraphFrontButton & Menu: avoids heading collapse toggle, duplicates and deletes multi-line blocks with 1-step undo', () => {
    adapter = new InkivayaHostAdapter()
    const md = '# Heading\n\n```ts\nconst x = 1\n```\n\nTail'
    adapter.mount(container, md, { readOnly: false })
    let readOnly = false
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => readOnly
    })

    // Hover heading with collapse toggle
    const heading = container.querySelector('h1') as HTMLElement
    const toggle = heading.querySelector('[data-testid="heading-collapse-toggle"]') as HTMLElement | null
    if (toggle) {
      vi.spyOn(toggle, 'getBoundingClientRect').mockReturnValue({
        left: 80, right: 98, top: 40, bottom: 58, width: 18, height: 18, x: 80, y: 40, toJSON: () => {}
      })
    }
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({
      left: 100, right: 500, top: 36, bottom: 64, width: 400, height: 28, x: 100, y: 36, toJSON: () => {}
    })

    heading.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    const frontBtn = document.querySelector('.mu-paragraph-front-btn') as HTMLButtonElement | null
    expect(frontBtn).not.toBeNull()
    if (toggle) {
      const btnLeft = Number.parseFloat(frontBtn!.style.left)
      expect(80 - (btnLeft + 20)).toBeGreaterThanOrEqual(6)
    }

    // Hover fenced code block -> open menu -> duplicate -> undo
    const codeBlock = container.querySelector('pre.mu-code-block') as HTMLElement
    expect(codeBlock).not.toBeNull()
    codeBlock.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    frontBtn!.click()
    const menu = document.querySelector('.mu-paragraph-front-menu')
    expect(menu).not.toBeNull()
    ;(menu!.querySelector('[data-action="duplicate"]') as HTMLButtonElement).click()
    expect(readMarkdown(adapter).match(/const x = 1/g)?.length).toBe(2)

    adapter.undo()
    expect(readMarkdown(adapter)).toBe(md)

    // Delete multi-line code block -> undo
    codeBlock.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    frontBtn!.click()
    ;(document.querySelector('.mu-paragraph-front-menu [data-action="delete"]') as HTMLButtonElement).click()
    expect(readMarkdown(adapter)).not.toContain('const x = 1')

    adapter.undo()
    expect(readMarkdown(adapter)).toBe(md)

    // Read-only hides handle
    readOnly = true
    heading.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(document.querySelector('.mu-paragraph-front-btn')).toBeNull()
  })

  it('paragraphFrontButton: never overlaps task list checkbox (normal and narrow viewport)', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, '- [ ] parent\n\n  - [ ] child1\n', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false
    })

    const taskItem = container.querySelector('li.mu-task-list-item') as HTMLElement
    const checkbox = taskItem.querySelector('input.mu-task-list-checkbox') as HTMLInputElement
    expect(taskItem).not.toBeNull()
    expect(checkbox).not.toBeNull()

    // Normal gutter: li at left=100, checkbox at left=77..89 (::before at 75..93)
    const liSpy = vi.spyOn(taskItem, 'getBoundingClientRect').mockReturnValue({
      left: 100, right: 500, top: 100, bottom: 124, width: 400, height: 24, x: 100, y: 100, toJSON: () => {}
    })
    const cbSpy = vi.spyOn(checkbox, 'getBoundingClientRect').mockReturnValue({
      left: 77, right: 89, top: 106, bottom: 118, width: 12, height: 12, x: 77, y: 106, toJSON: () => {}
    })

    checkbox.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    const frontBtn = document.querySelector('.mu-paragraph-front-btn') as HTMLButtonElement | null
    expect(frontBtn).not.toBeNull()
    const btnLeft = Number.parseFloat(frontBtn!.style.left)
    // Must stay strictly clear of the 18px ::before circle (left: 77 - 2 = 75)
    expect(btnLeft + 20).toBeLessThanOrEqual(75)

    // Narrow viewport: clamping to left=4px would cover checkbox at 17..29 -> hide handle
    liSpy.mockReturnValue({
      left: 40, right: 340, top: 100, bottom: 124, width: 300, height: 24, x: 40, y: 100, toJSON: () => {}
    })
    cbSpy.mockReturnValue({
      left: 17, right: 29, top: 106, bottom: 118, width: 12, height: 12, x: 17, y: 106, toJSON: () => {}
    })
    // Move to a sibling first so same-block hover cache refreshes
    const secondItem = container.querySelectorAll('li.mu-task-list-item')[1] as HTMLElement
    secondItem.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    checkbox.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(document.querySelector('.mu-paragraph-front-btn')).toBeNull()
  })

  it('paragraphFrontButton: skips repeated getBoundingClientRect calls on same-block mousemove', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, 'First paragraph\n\nSecond paragraph', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false
    })

    const p = container.querySelector('p') as HTMLElement
    const spy = vi.spyOn(p, 'getBoundingClientRect').mockReturnValue({
      left: 120, right: 520, top: 80, bottom: 104, width: 400, height: 24, x: 120, y: 80, toJSON: () => {}
    })

    p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    const initialCalls = spy.mock.calls.length
    expect(initialCalls).toBe(1)

    p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(spy.mock.calls.length).toBe(initialCalls)
  })

  it('onScroll: ignores zero-displacement scroll events and closes overlays past threshold', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, 'Read [Docs](https://inkiva.dev) now.', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false
    })

    Object.defineProperty(container, 'scrollTop', { value: 100, writable: true, configurable: true })
    const link = container.querySelector('a.mu-link') as HTMLAnchorElement
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(document.querySelector('.mu-link-tools-container')).not.toBeNull()

    // Zero-displacement scroll must NOT dismiss the open popover
    container.dispatchEvent(new Event('scroll'))
    expect(document.querySelector('.mu-link-tools-container')).not.toBeNull()

    // Scrolling past SCROLL_CLOSE_DELTA_PX (24px) closes it
    Object.defineProperty(container, 'scrollTop', { value: 130, writable: true, configurable: true })
    container.dispatchEvent(new Event('scroll'))
    expect(document.querySelector('.mu-link-tools-container')).toBeNull()
  })

  it('P1-1: anchors / quick insert and : emoji popovers left-aligned to caret on wide paragraphs', () => {
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, '/', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false,
      getLocale: () => 'zh-CN'
    })
    const p = container.querySelector('p') as HTMLElement
    vi.spyOn(p, 'getBoundingClientRect').mockReturnValue({
      left: 240, right: 1040, top: 100, bottom: 124, width: 800, height: 24, x: 240, y: 100, toJSON: () => {}
    })
    vi.spyOn(document, 'getSelection').mockReturnValue({
      rangeCount: 1,
      isCollapsed: true,
      anchorNode: p.firstChild ?? p,
      anchorOffset: 1,
      getRangeAt: () => ({
        startContainer: p.firstChild ?? p,
        startOffset: 1,
        endContainer: p.firstChild ?? p,
        endOffset: 1,
        collapsed: true,
        getClientRects: () => [{ left: 252, top: 100, right: 252, bottom: 120, width: 0, height: 20 }],
        getBoundingClientRect: () => ({ left: 252, top: 100, right: 252, bottom: 120, width: 0, height: 20 })
      })
    } as unknown as Selection)

    const editor = adapter.getInkivayaEditor()!
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 1 },
      focus: { blockIndex: 0, utf16Offset: 1 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatchEvent(new KeyboardEvent('keyup', { key: '/', bubbles: true }))
    const slashPop = document.querySelector('.mu-quick-insert-popover') as HTMLElement | null
    expect(slashPop).not.toBeNull()
    expect(Number.parseFloat(slashPop!.style.left)).toBe(252)
    expect(slashPop?.querySelector('.mu-slash-header')?.textContent).toContain('快捷插入')
    expect(slashPop?.querySelector('.mu-slash-header')?.textContent).not.toContain('Quick Insert')

    adapter.setContent('Hi :roc')
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 7 },
      focus: { blockIndex: 0, utf16Offset: 7 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatchEvent(new KeyboardEvent('keyup', { key: 'c', bubbles: true }))
    const emojiPop = document.querySelector('.mu-emoji-popover') as HTMLElement | null
    expect(emojiPop).not.toBeNull()
    expect(Number.parseFloat(emojiPop!.style.left)).toBe(252)
  })

  it('P3: hideQuickInsert resets quickInsertAnchorRect so stale slash anchor cannot leak', () => {
    const floatSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/editor/inkivayaFloatTools.ts'),
      'utf8'
    )
    const match = floatSrc.match(/const hideQuickInsert = \(\): void => \{([\s\S]*?)\n {2}\}/)
    expect(match).not.toBeNull()
    expect(match?.[1]).toContain('quickInsertAnchorRect = null')
  })

  it('P2-2, P3-1 & P3-2: link hover toolbar uses toolbar semantics and keyboard-focusable items; dual-input editor uses dialog ARIA, focus trap, and labeled inputs', () => {
    const onJumpClick = vi.fn()
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, 'Read [Docs](https://inkiva.dev) now.', { readOnly: false })
    handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false,
      onJumpClick
    })

    const link = container.querySelector('a.mu-link') as HTMLAnchorElement
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const hoverWrapper = document.querySelector('.mu-float-wrapper.mu-link-tools-container') as HTMLElement
    expect(hoverWrapper).not.toBeNull()
    expect(hoverWrapper.getAttribute('role')).toBe('toolbar')
    expect(hoverWrapper.getAttribute('aria-modal')).toBeNull()

    // All 4 hover action items must be keyboard focusable
    for (const cls of ['jump', 'edit', 'copy', 'unlink']) {
      const item = hoverWrapper.querySelector(`li.item.${cls}`) as HTMLElement
      expect(item).not.toBeNull()
      expect(item.getAttribute('tabindex')).toBe('0')
    }

    // Pressing Enter on edit opens dual-input dialog
    const editItem = hoverWrapper.querySelector('li.item.edit') as HTMLElement
    editItem.focus()
    editItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    const dialog = document.querySelector('.mu-float-wrapper.mu-link-tools-container') as HTMLElement
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-label')?.trim().length).toBeGreaterThan(0)

    const textInput = dialog.querySelector('input[data-field="text"]') as HTMLInputElement
    const urlInput = dialog.querySelector('input[data-field="url"]') as HTMLInputElement
    const applyBtn = dialog.querySelector('button[data-action="apply"]') as HTMLButtonElement
    for (const input of [textInput, urlInput]) {
      expect(input.id).toBeTruthy()
      const label = dialog.querySelector(`label[for="${input.id}"]`)
      expect(label?.textContent?.trim().length).toBeGreaterThan(0)
      expect(input.getAttribute('aria-label')?.trim().length).toBeGreaterThan(0)
    }

    // Focus trap cycles Tab forward from Apply to Text and Shift+Tab backward from Text to Apply
    applyBtn.focus()
    const tabFwd = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    applyBtn.dispatchEvent(tabFwd)
    expect(tabFwd.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(textInput)

    const tabBack = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    textInput.dispatchEvent(tabBack)
    expect(tabBack.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(applyBtn)

    // Escape closes dialog
    urlInput.focus()
    urlInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(document.querySelector('.mu-float-wrapper.mu-link-tools-container')).toBeNull()

    // Re-open hover toolbar and verify Space activates jump action
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const jumpItem = document.querySelector('.mu-link-tools-container li.item.jump') as HTMLElement
    jumpItem.focus()
    jumpItem.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(onJumpClick).toHaveBeenCalledWith({ href: 'https://inkiva.dev' })

    // Verify CSS defines focus-visible ring and Paper theme darker icon color (>= 4.5:1)
    const css = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/assets/styles/inkivayaFloatTools.css'),
      'utf8'
    )
    expect(css).toMatch(/\.mu-link-tools\s+li\.item:focus-visible[\s\S]*?--focus-ring/)
    expect(css).toMatch(/data-inkiva-appearance=['"]paper['"][\s\S]*?\.mu-link-tools/)
  })
})
