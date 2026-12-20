import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachInkivayaFloatTools } from '@/editor/inkivayaFloatTools'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import type { EditorHostPort } from '@/editor/EditorHostPort'

describe('M4-Wave 4B: float link click/protocol guard, copy-anchor, fold UX, and PG1 menu state', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('plain click on a.mu-link prevents navigation without jumping; Cmd/Ctrl+click calls onJumpClick', () => {
    const container = document.createElement('div')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', '#target')
    link.textContent = 'Go'
    container.appendChild(link)
    document.body.appendChild(container)

    const onJumpClick = vi.fn()
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '[Go](#target)', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      onJumpClick
    })

    try {
      const plainEv = new MouseEvent('click', { bubbles: true, cancelable: true })
      link.dispatchEvent(plainEv)
      expect(plainEv.defaultPrevented).toBe(true)
      expect(onJumpClick).not.toHaveBeenCalled()

      const modEv = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        metaKey: process.platform === 'darwin',
        ctrlKey: process.platform !== 'darwin'
      })
      link.dispatchEvent(modEv)
      expect(modEv.defaultPrevented).toBe(true)
      expect(onJumpClick).toHaveBeenCalledWith({ href: '#target' })
    } finally {
      handle.dispose()
    }
  })

  it('unsupported custom protocol a.mu-link popover offers only unlink and passes data-raw-href to unlinkAtText', () => {
    const container = document.createElement('div')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('data-raw-href', 'sambesi://localhost/node/11164')
    link.setAttribute('data-raw', '[sambesi://localhost/node/11164](sambesi://localhost/node/11164)')
    link.textContent = 'sambesi://localhost/node/11164'
    container.appendChild(link)
    document.body.appendChild(container)

    const unlinkAtText = vi.fn()
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '', release: () => {} }),
      unlinkAtText
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })

    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const popover = document.body.querySelector('.mu-link-tools-container')
      expect(popover).not.toBeNull()
      expect(popover?.querySelectorAll('li.item.jump').length).toBe(0)
      expect(popover?.querySelectorAll('li.item.unlink').length).toBe(1)
      ;(popover?.querySelector('li.item.unlink') as HTMLElement).click()
      expect(unlinkAtText).toHaveBeenCalledWith(
        'sambesi://localhost/node/11164',
        'sambesi://localhost/node/11164'
      )
    } finally {
      handle.dispose()
    }
  })

  it('renders copy-anchor button, discoverable collapse toggle + ellipsis pill, and PG1 menu affiliation', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    document.body.appendChild(container)

    const adapter = new InkivayaHostAdapter()
    const copied: string[] = []
    ;(adapter as unknown as { setCopyAnchorHandler?: (fn: (slug: string) => void) => void })
      .setCopyAnchorHandler?.((slug) => copied.push(slug))

    await adapter.mount(container, '# Guide\n\n## My Section\n\nBody text.\n', {})
    try {
      const h2 = container.querySelector('h2')
      expect(h2).not.toBeNull()

      const copyBtn = h2?.querySelector('i.mu-copy-header-link') as HTMLElement | null
      expect(copyBtn).not.toBeNull()
      expect(copyBtn?.getAttribute('role')).toBe('button')
      expect(copyBtn?.getAttribute('tabindex')).toBe('0')
      copyBtn?.click()
      expect(copied).toHaveLength(1)

      const toggle = h2?.querySelector('[data-testid="heading-collapse-toggle"]') as HTMLElement | null
      expect(toggle).not.toBeNull()
      const restingOpacity = Number.parseFloat(toggle?.style.opacity || '0')
      expect(restingOpacity).toBeGreaterThanOrEqual(0.25)
      expect(restingOpacity).toBeLessThanOrEqual(0.45)
      expect(toggle?.getAttribute('title') ?? '').toContain(process.platform === 'darwin' ? '⌘⌥[' : 'Ctrl+[')

      toggle?.click()
      const ellipsis = h2?.querySelector('[data-testid="heading-collapse-ellipsis"]') as HTMLElement | null
      expect(ellipsis).not.toBeNull()
      ellipsis?.click()
      expect(toggle?.getAttribute('aria-expanded')).toBe('true')

      const h1State = adapter.getMenuSelectionState()
      expect(h1State?.affiliation.some((a) => a.type === 'h1')).toBe(true)
    } finally {
      adapter.destroy()
    }
  })
})
