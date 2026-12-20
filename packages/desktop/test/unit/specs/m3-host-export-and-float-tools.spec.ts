import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditorHostPort } from '@/editor/EditorHostPort'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import * as editorHostActions from '@/editor/editorHostActions'
import { getHeadlessMarkdownRenderer } from '@/util/headlessMarkdownRenderer'

const readMarkdown = (adapter: InkivayaHostAdapter): string => {
  const snap = adapter.captureSnapshot()
  try {
    return snap.toMarkdownString()
  } finally {
    snap.release()
  }
}

describe('M3-Stream B-3z: host export pipeline, float tools & optimizations', () => {
  it('routes renumberFootnotes and markdown snapshot to legacy Muya when mounted, else Inkivaya host', () => {
    const actions = editorHostActions as Record<string, (...args: unknown[]) => unknown>
    expect(typeof actions.runHostRenumberFootnotes).toBe('function')
    expect(typeof actions.getHostMarkdownSnapshot).toBe('function')

    const host = {
      kernel: 'inkivaya',
      renumberNumericFootnotes: vi.fn(() => true),
      captureSnapshot: vi.fn(() => ({
        docVersion: 1,
        toUtf8Chunks: function * () {},
        toMarkdownString: () => '# from inkivaya',
        release: vi.fn()
      }))
    } as unknown as EditorHostPort

    const legacy = {
      renumberNumericFootnotes: vi.fn()
    }

    expect(actions.runHostRenumberFootnotes(host, legacy)).toBe(true)
    expect(legacy.renumberNumericFootnotes).toHaveBeenCalledTimes(1)
    expect(host.renumberNumericFootnotes).not.toHaveBeenCalled()

    expect(actions.runHostRenumberFootnotes(host, null)).toBe(true)
    expect(host.renumberNumericFootnotes).toHaveBeenCalledTimes(1)

    const legacySnap = vi.fn(() => '# from muya')
    expect(actions.getHostMarkdownSnapshot(host, legacy, legacySnap)).toBe('# from muya')
    expect(legacySnap).toHaveBeenCalledTimes(1)

    const onFlush = vi.fn()
    expect(actions.getHostMarkdownSnapshot(host, null, legacySnap, onFlush)).toBe('# from inkivaya')
    expect(onFlush).toHaveBeenCalledTimes(1)
  })

  it('InkivayaHostAdapter.renumberNumericFootnotes renumbers numeric refs/defs, skips frontmatter/code, preserves named refs, and undoes in 1 step', () => {
    const initial = [
      '---',
      'title: Demo [^88]',
      '---',
      '',
      'Lead ref[^9], named[^rfc-2119], second[^2], literal `[^99]`.',
      '',
      '```md',
      'Keep [^9] inside code',
      '```',
      '',
      '[^2]: Second definition.',
      '',
      '[^9]: First appeared definition.',
      '',
      '[^rfc-2119]: Named RFC stays intact.'
    ].join('\n')

    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, initial, { readOnly: false })
      const method = (adapter as unknown as { renumberNumericFootnotes?: () => boolean }).renumberNumericFootnotes
      expect(typeof method).toBe('function')
      expect(method?.call(adapter)).toBe(true)

      const updated = readMarkdown(adapter)
      expect(updated).toContain('title: Demo [^88]')
      expect(updated).toContain('Lead ref[^1], named[^rfc-2119], second[^2], literal `[^99]`.')
      expect(updated).toContain('Keep [^9] inside code')
      expect(updated).toContain('[^1]: First appeared definition.')
      expect(updated).toContain('[^2]: Second definition.')
      expect(updated).toContain('[^rfc-2119]: Named RFC stays intact.')

      adapter.undo()
      expect(readMarkdown(adapter)).toBe(initial)

      adapter.setOptions({ readOnly: true })
      const blocked = vi.fn()
      adapter.on('readonly-blocked', blocked)
      expect(method?.call(adapter)).toBe(false)
      expect(blocked).toHaveBeenCalledTimes(1)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter.unlinkAtText unlinks markdown links atomically with undo and honors readOnly', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    try {
      adapter.mount(container, 'Visit [Inkiva](https://inkiva.net) and [top](#top).', { readOnly: false })
      const method = (adapter as unknown as { unlinkAtText?: (label: string, href: string) => boolean }).unlinkAtText
      expect(typeof method).toBe('function')
      expect(method?.call(adapter, 'Inkiva', 'https://inkiva.net')).toBe(true)
      expect(readMarkdown(adapter)).toBe('Visit Inkiva and [top](#top).')

      adapter.undo()
      expect(readMarkdown(adapter)).toBe('Visit [Inkiva](https://inkiva.net) and [top](#top).')

      adapter.setOptions({ readOnly: true })
      expect(method?.call(adapter, 'top', '#top')).toBe(false)
      expect(readMarkdown(adapter)).toBe('Visit [Inkiva](https://inkiva.net) and [top](#top).')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('InkivayaHostAdapter.syncSearchMatchBlocks clips matches to mounted viewport blocks', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i} needle`)
    try {
      adapter.mount(container, lines.join('\n'), { readOnly: false })
      const mapper = (adapter as unknown as { editor: { getSelectionMapper: () => { globalToDocPosition: (n: number) => { blockIndex: number; utf16Offset: number } } } }).editor.getSelectionMapper()
      const spy = vi.spyOn(mapper, 'globalToDocPosition')

      const matches = [
        { start: 0, end: 6 },
        { start: lines.join('\n').length - 6, end: lines.join('\n').length }
      ]
      adapter.syncSearchMatchBlocks(matches)
      expect(container.querySelectorAll('[data-inkiva-search-match="true"]').length).toBeGreaterThanOrEqual(1)
      // At least verify mounted range clipping avoids calling mapper on matches outside mounted range
      expect(spy.mock.calls.length).toBeLessThanOrEqual(matches.length * 2)
      spy.mockRestore()
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('renders Inkivaya standalone HTML with alert SVGs, --color-important, break-inside: avoid, and collapsible callout <details>', async() => {
    const md = [
      '# Alerts',
      '',
      '> [!IMPORTANT]',
      '> Purple body.',
      '',
      '> [!TIP]+ Expanded Callout',
      '> Default open body.',
      '',
      '> [!WARNING]- Collapsed <script>alert(1)</script>',
      '> Default collapsed body.'
    ].join('\n')

    const renderer = getHeadlessMarkdownRenderer('inkivaya')
    const screenHtml = await renderer.renderStandaloneDocument(md, {
      title: 'Alerts Test',
      forceOpenCallouts: false
    })

    expect(screenHtml).toContain('markdown-alert-important')
    expect(screenHtml).toContain('--color-important')
    expect(screenHtml).toContain('break-inside: avoid')
    expect(screenHtml).toContain('<svg')
    expect(screenHtml).toMatch(/<details[^>]*data-callout-fold="open"[^>]*open/)
    expect(screenHtml).toMatch(/<details[^>]*data-callout-fold="collapsed"(?![^>]*\bopen\b)/)
    expect(screenHtml).not.toContain('<script>alert(1)</script>')
    expect(screenHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')

    const printHtml = await renderer.renderStandaloneDocument(md, {
      title: 'Alerts PDF',
      forceOpenCallouts: true
    })
    expect(printHtml).toMatch(/<details[^>]*data-callout-fold="collapsed"[^>]*open/)

    const dollarDoc = await renderer.renderStandaloneDocument('Literal tokens: $$100 and $` stay intact.', {
      title: 'Dollar Pattern Test'
    })
    expect(dollarDoc).toContain('Literal tokens: $$100 and $` stay intact.')
    expect(dollarDoc.match(/<!doctype html>/gi)?.length).toBe(1)

    // No double-wrapped <article class="markdown-body"> in standalone exports
    expect(screenHtml.match(/<article class="markdown-body">/g)?.length).toBe(1)
    expect(screenHtml.match(/<\/article>/g)?.length).toBe(1)
    expect(dollarDoc.match(/<article class="markdown-body">/g)?.length).toBe(1)
    expect(dollarDoc.match(/<\/article>/g)?.length).toBe(1)
  })

  it('attaches Inkivaya footnote & link float tools cleanly and tears down DOM and listeners on dispose', async() => {
    const floatToolsPath = '@/editor/' + 'inkivayaFloatTools'
    const mod = await import(/* @vite-ignore */ floatToolsPath)
    const attach = mod.attachInkivayaFloatTools

    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const onJumpClick = vi.fn()
    let readOnly = false
    const md = [
      '# Top',
      '',
      'Ref[^9] and [go to top](#top) and [site](https://inkiva.net).',
      '',
      '[^9]: First appeared definition.'
    ].join('\n')

    adapter.mount(container, md, { readOnly: false })
    const handle = attach({
      container,
      host: adapter,
      isReadOnly: () => readOnly,
      onJumpClick
    })

    try {
      const ref9 = container.querySelector('sup#noteref-9.mu-inline-footnote-identifier') as HTMLElement
      expect(ref9).toBeTruthy()
      ref9.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const fnCard = document.querySelector('.mu-float-wrapper.mu-footnote-tool-container .mu-footnote-tool')
      expect(fnCard).toBeTruthy()
      expect(fnCard?.textContent).toContain('First appeared definition.')

      const link = container.querySelector('a.mu-link') as HTMLAnchorElement
      expect(link).toBeTruthy()
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const linkPopover = document.querySelector('.mu-float-wrapper.mu-link-tools-container')
      expect(linkPopover).toBeTruthy()
      const jumpBtn = linkPopover?.querySelector('li.item.jump') as HTMLElement
      expect(jumpBtn).toBeTruthy()
      jumpBtn.click()
      expect(onJumpClick).toHaveBeenCalledWith({ href: '#top' })

      // readOnly hides/blocks unlink action
      readOnly = true
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const roUnlink = document.querySelector('.mu-float-wrapper.mu-link-tools-container li.item.unlink')
      expect(roUnlink).toBeNull()

      handle.dispose()
      expect(document.querySelector('.mu-float-wrapper.mu-footnote-tool-container')).toBeNull()
      expect(document.querySelector('.mu-float-wrapper.mu-link-tools-container')).toBeNull()
    } finally {
      handle.dispose()
      adapter.destroy()
      container.remove()
    }
  })

  it('wires export, renumberFootnotes, and safe markdown snapshot in editor.vue Inkivaya mount path', () => {
    const editorVue = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain("registerBusHandler('renumberFootnotes', handleRenumberFootnotes)")
    expect(editorVue).toContain('runHostRenumberFootnotes')
    expect(editorVue).toContain('getHostMarkdownSnapshot')
    expect(editorVue).toContain('attachInkivayaFloatTools')
  })
})
