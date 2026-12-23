import { afterEach, describe, expect, it } from 'vitest'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'

describe('InkivayaHostAdapter heading collapse expansion on jump', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it('syncs collapsedHeadingSlugs when search().jumpTo() reveals a match inside a collapsed section', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    cleanups.push(() => {
      adapter.destroy()
      container.remove()
    })

    const markdown = '# Alpha\n\nhidden needle\n\n# Beta\n\nvisible\n'
    await adapter.mount(container, markdown, {})

    const toc = adapter.getTOC()
    const alphaSlug = toc[0]?.slug
    expect(alphaSlug).toBeTruthy()
    adapter.setHeadingCollapsed(alphaSlug, true)
    expect(adapter.getHeadingCollapseState().find((item) => item.key === alphaSlug)?.collapsed).toBe(true)
    expect(container.textContent).not.toContain('hidden needle')

    const handle = adapter.search('needle')
    expect(handle.total).toBe(1)
    expect(handle.jumpTo(0)).toBe(true)

    expect(adapter.getHeadingCollapseState().find((item) => item.key === alphaSlug)?.collapsed).toBe(false)
    expect(container.textContent).toContain('hidden needle')
  })
})
