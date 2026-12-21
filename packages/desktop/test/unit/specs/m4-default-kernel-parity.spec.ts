import { describe, expect, it, vi } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

describe('M4-Wave 12B: InkivayaHostAdapter spellcheck parity', () => {
  it('syncs spellcheckEnabled to container spellcheck attribute on mount and setOptions', async() => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    try {
      await adapter.mount(container, 'Hello world', { spellcheckEnabled: true })
      expect(container.getAttribute('spellcheck')).toBe('true')

      adapter.setOptions({ spellcheckEnabled: false })
      expect(container.getAttribute('spellcheck')).toBe('false')

      adapter.setOptions({ spellcheckEnabled: true })
      expect(container.getAttribute('spellcheck')).toBe('true')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('intercepts Control+End before earlier container AT_TARGET listeners and lands on collapsed trailing heading', async() => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const earlierContainerKeydown = vi.fn()
    // Simulate a listener registered on container BEFORE attachBoundaryNavHandler().
    // Per DOM Event spec, AT_TARGET listeners on the same target fire in registration order,
    // so only a document-level capture listener reliably runs before container listeners.
    container.addEventListener('keydown', earlierContainerKeydown, true)
    const md = [
      '# Title',
      '',
      '## Section 0006',
      '',
      'Body of section 0006.',
      ''
    ].join('\n')
    const adapter = new InkivayaHostAdapter()
    try {
      await adapter.mount(container, md, {})
      const outline = adapter.getOutlineSnapshot()
      const sec6 = outline.find((item) => item.content.includes('Section 0006'))
      expect(sec6).toBeTruthy()
      adapter.setHeadingCollapsed(sec6!.slug, true)

      const event = new KeyboardEvent('keydown', {
        key: 'End',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
      container.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expect(earlierContainerKeydown).not.toHaveBeenCalled()
      // Kernel selection MUST also move to Section 0006 so delayed syncDomSelection() cannot clobber it back to block 0.
      const inkivaya = (adapter as unknown as { getInkivayaEditor?: () => { getSelection?: () => { focus?: { blockIndex?: number } } | null } | null }).getInkivayaEditor?.()
      expect(inkivaya?.getSelection?.()?.focus?.blockIndex).toBe(sec6!.blockIndex)
    } finally {
      container.removeEventListener('keydown', earlierContainerKeydown, true)
      adapter.destroy()
      container.remove()
    }
  })
})
