import { afterEach, describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

describe('InkivayaHostAdapter / EditorView .mu-active single-writer ownership (P1-3)', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it('does not strip .mu-active from editorView during range selection and restores cleanly when collapsing back', async() => {
    const markdown = [
      '<a id="a1"></a>',
      '',
      'Tail paragraph'
    ].join('\n')

    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    await adapter.mount(container, markdown, { readOnly: false })

    const htmlEl = container.querySelector('.mu-html-block') as HTMLElement | null
    const tailEl = container.querySelector('[data-block-index="2"]') as HTMLElement | null
    expect(htmlEl).not.toBeNull()
    expect(tailEl).not.toBeNull()

    // 1. Focus collapsed on <a id="a1"></a>
    adapter.selectRange(0, 0)
    expect(htmlEl!.classList.contains('mu-active')).toBe(true)
    expect(htmlEl!.classList.contains('mu-focus-selection')).toBe(false)

    // 2. Extend range selection from <a id="a1"></a> to Tail paragraph
    const endOffset = markdown.length
    adapter.selectRange(0, endOffset)
    expect(htmlEl!.classList.contains('mu-focus-selection')).toBe(true)
    expect(tailEl!.classList.contains('mu-focus-selection')).toBe(true)
    // editorView owns .mu-active (focus is on tailEl); adapter must NOT strip .mu-active from focus block
    expect(tailEl!.classList.contains('mu-active')).toBe(true)

    // 3. Collapse back to <a id="a1"></a> — must keep .mu-active and clear .mu-focus-selection
    adapter.selectRange(0, 0)
    expect(htmlEl!.classList.contains('mu-active')).toBe(true)
    expect(htmlEl!.classList.contains('mu-focus-selection')).toBe(false)
    expect(tailEl!.classList.contains('mu-focus-selection')).toBe(false)
  })
})
