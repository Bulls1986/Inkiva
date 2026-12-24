import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachInkivayaFloatTools } from '@/editor/inkivayaFloatTools'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import type { EditorHostPort } from '@/editor/EditorHostPort'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('BL-136: non-exploding WYSIWYG link floating card & cross-syntax selection guard', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('opens compact link card on plain click (collapsed selection), skips during drag selection, and jumps on Cmd/Ctrl+click', () => {
    const container = document.createElement('div')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://inkiva.net')
    link.setAttribute('data-raw', '[Inkiva](https://inkiva.net)')
    link.textContent = 'Inkiva'
    container.appendChild(link)
    document.body.appendChild(container)

    const onJumpClick = vi.fn()
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '[Inkiva](https://inkiva.net)', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      onJumpClick,
      getLocale: () => 'en'
    })

    try {
      // Plain click opens compact card without navigating
      const sel = window.getSelection()
      sel?.removeAllRanges()
      const plainEv = new MouseEvent('click', { bubbles: true, cancelable: true })
      link.dispatchEvent(plainEv)
      expect(plainEv.defaultPrevented).toBe(true)
      expect(onJumpClick).not.toHaveBeenCalled()
      expect(document.body.querySelector('.mu-link-tools-container .mu-link-tools')).not.toBeNull()

      // Dismiss and verify active drag selection does not open link popover
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(document.body.querySelector('.mu-link-tools-container')).toBeNull()

      const range = document.createRange()
      range.setStart(link.firstChild!, 0)
      range.setEnd(link.firstChild!, 4)
      sel?.removeAllRanges()
      sel?.addRange(range)
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(document.body.querySelector('.mu-link-tools-container')).toBeNull()
      sel?.removeAllRanges()

      // Cmd/Ctrl+click navigates directly
      const modEv = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        metaKey: process.platform === 'darwin',
        ctrlKey: process.platform !== 'darwin'
      })
      link.dispatchEvent(modEv)
      expect(onJumpClick).toHaveBeenCalledWith({ href: 'https://inkiva.net' })
    } finally {
      handle.dispose()
      container.remove()
    }
  })

  it('opens link card when keyboard caret enters a.mu-link and keeps Escape dismissal clean', () => {
    const container = document.createElement('div')
    container.setAttribute('tabindex', '0')
    const p = document.createElement('p')
    p.setAttribute('data-block-index', '0')
    const lead = document.createTextNode('See ')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://inkiva.net/guide')
    link.setAttribute('data-raw', '[guide](https://inkiva.net/guide)')
    link.setAttribute('data-logical-start', '5')
    link.setAttribute('data-logical-end', '10')
    link.textContent = 'guide'
    const tail = document.createTextNode(' now')
    p.append(lead, link, tail)
    container.appendChild(p)
    document.body.appendChild(container)
    container.focus()

    const host = {
      captureSnapshot: () => ({
        toMarkdownString: () => 'See [guide](https://inkiva.net/guide) now',
        release: () => {}
      })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      getLocale: () => 'en'
    })

    try {
      const sel = window.getSelection()!
      const r = document.createRange()
      r.setStart(link.firstChild!, 2)
      r.collapse(true)
      sel.removeAllRanges()
      sel.addRange(r)
      container.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))

      const popover = document.body.querySelector('.mu-link-tools-container .mu-link-tools')
      expect(popover).not.toBeNull()
      // Editor keeps focus when card opens passively on caret entry
      expect(document.activeElement).toBe(container)

      // Escape closes the card
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(document.body.querySelector('.mu-link-tools-container')).toBeNull()
    } finally {
      handle.dispose()
      container.remove()
    }
  })

  it('tracks Ctrl/Meta hover modifier flag on container and clears it on keyup, blur, visibilitychange, and dispose', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })

    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta', metaKey: true }))
      expect(container.getAttribute('data-inkiva-mod-pressed')).toBe('true')

      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta', metaKey: false }))
      expect(container.getAttribute('data-inkiva-mod-pressed')).toBeNull()

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))
      expect(container.getAttribute('data-inkiva-mod-pressed')).toBe('true')

      window.dispatchEvent(new Event('blur'))
      expect(container.getAttribute('data-inkiva-mod-pressed')).toBeNull()

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta', metaKey: true }))
      expect(container.getAttribute('data-inkiva-mod-pressed')).toBe('true')

      handle.dispose()
      expect(container.getAttribute('data-inkiva-mod-pressed')).toBeNull()
    } finally {
      handle.dispose()
      container.remove()
    }
  })

  it('uses bilingual en/zh-CN copy in link popover and inline editor and supports ArrowLeft/ArrowRight navigation', () => {
    const container = document.createElement('div')
    const p = document.createElement('p')
    p.setAttribute('data-block-index', '0')
    const link = document.createElement('a')
    link.className = 'mu-link'
    link.setAttribute('href', 'https://inkiva.net')
    link.setAttribute('data-raw', '[Inkiva](https://inkiva.net)')
    link.setAttribute('data-logical-start', '1')
    link.textContent = 'Inkiva'
    p.appendChild(link)
    container.appendChild(p)
    document.body.appendChild(container)

    let locale = 'en'
    const host = {
      captureSnapshot: () => ({ toMarkdownString: () => '[Inkiva](https://inkiva.net)', release: () => {} })
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false,
      getLocale: () => locale
    })

    try {
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const items = Array.from(document.body.querySelectorAll('.mu-link-tools li.item')) as HTMLElement[]
      expect(items.length).toBeGreaterThanOrEqual(3)
      items[0].focus()
      items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      expect(document.activeElement).toBe(items[1])

      // Open edit dialog in English locale — no hardcoded Chinese labels
      const editBtn = document.body.querySelector('.mu-link-tools li.item.edit') as HTMLElement
      editBtn.click()
      const enPanel = document.body.querySelector('.mu-link-edit-panel')!
      expect(enPanel.textContent).toContain('Cancel')
      expect(enPanel.textContent).toContain('Apply')
      expect(enPanel.textContent).not.toContain('显示文本')

      // Switch to zh-CN
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      locale = 'zh-CN'
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const zhEdit = document.body.querySelector('.mu-link-tools li.item.edit') as HTMLElement
      expect(zhEdit.getAttribute('aria-label')).toBe('编辑链接')
      zhEdit.click()
      const zhPanel = document.body.querySelector('.mu-link-edit-panel')!
      expect(zhPanel.textContent).toContain('取消')
      expect(zhPanel.textContent).toContain('应用')
    } finally {
      handle.dispose()
      container.remove()
    }
  })

  it('editing a link whose DOM logical offset drifts never overwrites the surrounding paragraph', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const initial = 'Keep prefix [docs](https://old.example) keep suffix.'
    adapter.mount(container, initial, { readOnly: false })

    const handle = attachInkivayaFloatTools({
      container,
      host: adapter,
      isReadOnly: () => false,
      getLocale: () => 'en'
    })

    try {
      const link = container.querySelector('a.mu-link') as HTMLAnchorElement
      expect(link).not.toBeNull()
      // Force stale logical offset to exercise exact-span fallback
      link.setAttribute('data-logical-start', '2')
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      ;(document.body.querySelector('.mu-link-tools li.item.edit') as HTMLElement).click()
      const urlInput = document.body.querySelector('.mu-link-field-input[data-field="url"]') as HTMLInputElement
      urlInput.value = 'https://new.example'
      ;(document.body.querySelector('.mu-link-edit-actions [data-action="apply"]') as HTMLButtonElement).click()

      expect(readMarkdown(adapter)).toBe('Keep prefix [docs](https://new.example) keep suffix.')
    } finally {
      handle.dispose()
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter preserves data-content-offset when dragging inside a link in a list item', async() => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    const md = '- See [docs](https://inkiva.net) end'
    await adapter.mount(container, md, {})

    try {
      const li = container.querySelector('li')!
      const link = li.querySelector('a.mu-link')!
      const sel = window.getSelection()!
      const range = document.createRange()
      range.setStart(link.firstChild!, 0)
      range.setEnd(link.firstChild!, 4)
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))

      expect(adapter.getSelectedText()).toBe('docs')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('keeps link syntax markers collapsed inside .mu-active and gates pointer cursor behind Ctrl/Cmd modifier', () => {
    const css = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/assets/styles/inkivayaSurface.css'),
      'utf8'
    )
    expect(css).toMatch(/\.mu-active\s+\.mu-syntax-marker\.mu-link-marker[\s\S]*?width:\s*0/)
    expect(css).toMatch(/\[data-inkiva-mod-pressed='true'\]\s+a\.mu-link[\s\S]*?cursor:\s*pointer/)
    expect(css).toMatch(/a\.mu-link[\s\S]*?cursor:\s*text/)
  })
})
