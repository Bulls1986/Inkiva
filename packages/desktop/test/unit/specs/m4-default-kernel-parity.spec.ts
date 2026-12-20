import { describe, expect, it } from 'vitest'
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
})
