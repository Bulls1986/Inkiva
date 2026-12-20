import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachInkivayaImageTools,
  parseHtmlImgTag,
  parseInlineImageSegments,
  resolveInkivayaImageSrc,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'
import type { EditorHostPort } from '@/editor/EditorHostPort'

const SVG_DATA_URI =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxIiBoZWlnaHQ9IjEiPjxyZWN0IHdpZHRoPSIxIiBoZWlnaHQ9IjEiIGZpbGw9IiNmMDAiLz48L3N2Zz4='

const createStubHost = (markdown = ''): {
  host: EditorHostPort
  getMarkdown: () => string
  replaceContent: ReturnType<typeof vi.fn>
} => {
  let doc = markdown
  const replaceContent = vi.fn((next: string) => {
    doc = next
  })
  const host = {
    kernel: 'inkivaya',
    surface: {
      revealBlock: () => false,
      getBlockOffset: () => null,
      isWindowed: () => false,
      prepareForNavigation: () => {}
    },
    mount: () => {},
    attachTab: () => {},
    detachTab: () => ({ tabId: 't', kernel: 'inkivaya', estimatedBytes: 0, dispose: () => {} }),
    destroy: () => {},
    captureSnapshot: () => ({
      toMarkdownString: () => doc,
      release: () => {}
    }),
    setContent: (next: string) => {
      doc = next
    },
    replaceContent,
    setOptions: () => {},
    setReadOnly: () => {},
    undo: () => {},
    redo: () => {},
    getOutline: () => [],
    search: () => ({ count: 0, jumpTo: () => {}, clear: () => {} }),
    getSelectionBlockRange: () => [0, 0] as const,
    getImeState: () => ({ composing: false }),
    on: () => () => {}
  } as unknown as EditorHostPort
  return { host, getMarkdown: () => doc, replaceContent }
}

describe('M4-Wave 5B: inkivayaImageTools', () => {
  let handle: InkivayaImageToolsHandle | null = null

  afterEach(() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
  })

  it('resolves relative image paths against dirname without duplicating file://', () => {
    expect(resolveInkivayaImageSrc('assets/cat.png', '/tmp/doc')).toBe(
      'file:///tmp/doc/assets/cat.png'
    )
    expect(resolveInkivayaImageSrc('./guide.assets/diagram.png', '/tmp/doc')).toBe(
      'file:///tmp/doc/guide.assets/diagram.png'
    )
    expect(resolveInkivayaImageSrc('https://example.com/a.png', '/tmp/doc')).toBe(
      'https://example.com/a.png'
    )
    expect(resolveInkivayaImageSrc(SVG_DATA_URI, '/tmp/doc')).toBe(SVG_DATA_URI)
    expect(resolveInkivayaImageSrc('file:///tmp/doc/x.png', '/tmp/doc')).toBe(
      'file:///tmp/doc/x.png'
    )
    expect(resolveInkivayaImageSrc('javascript:alert(1)', '/tmp/doc')).toBeNull()
  })

  it('parses markdown images and standalone HTML <img> tags safely', () => {
    expect(parseInlineImageSegments('Hi ![alt](./a.png "Cap")!')).toEqual([
      { kind: 'text', text: 'Hi ' },
      {
        kind: 'image',
        raw: '![alt](./a.png "Cap")',
        alt: 'alt',
        src: './a.png',
        title: 'Cap'
      },
      { kind: 'text', text: '!' }
    ])
    expect(parseHtmlImgTag('<img src="http://127.0.0.1:8080/inline.png" alt="remote-inline" />')).toEqual({
      src: 'http://127.0.0.1:8080/inline.png',
      alt: 'remote-inline',
      title: ''
    })
    expect(parseHtmlImgTag('<script>alert(1)</script>')).toBeNull()
  })

  it('blocks remote markdown and HTML images with zero <img> elements and switches cleanly on refresh', () => {
    let blocked = true
    const reported: Array<{ src: string; alt?: string; host: string }> = []
    const container = document.createElement('div')
    const pRemote = document.createElement('p')
    pRemote.className = 'mu-paragraph'
    pRemote.setAttribute('data-block-index', '0')
    pRemote.textContent = '![remote-md](http://127.0.0.1:9123/md.png)'
    const htmlFigure = document.createElement('figure')
    htmlFigure.className = 'mu-html-block'
    htmlFigure.setAttribute('data-block-index', '1')
    const preview = document.createElement('div')
    preview.className = 'mu-html-preview'
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = '<img src="http://127.0.0.1:9123/inline.png" alt="remote-inline" />'
    pre.appendChild(code)
    preview.appendChild(pre)
    htmlFigure.appendChild(preview)
    const pLocal = document.createElement('p')
    pLocal.className = 'mu-paragraph'
    pLocal.setAttribute('data-block-index', '2')
    pLocal.textContent = '![local](./local.png)'
    container.append(pRemote, htmlFigure, pLocal)
    document.body.appendChild(container)

    const { host } = createStubHost()
    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/bl057',
      isRemoteImageBlocked: (src) => blocked && /^https?:\/\//i.test(src),
      onRemoteImageBlocked: (item) => reported.push(item)
    })

    expect(container.querySelectorAll('[data-testid="remote-image-placeholder"]')).toHaveLength(2)
    expect(container.querySelectorAll('img[src*="127.0.0.1"]')).toHaveLength(0)
    expect(reported.map((r) => r.src)).toEqual([
      'http://127.0.0.1:9123/md.png',
      'http://127.0.0.1:9123/inline.png'
    ])
    const localImg = container.querySelector('img[src*="local.png"]')
    expect(localImg?.getAttribute('src')).toBe('file:///tmp/bl057/local.png')

    blocked = false
    handle.refresh()
    expect(container.querySelectorAll('[data-testid="remote-image-placeholder"]')).toHaveLength(0)
    expect(container.querySelectorAll('img[src*="127.0.0.1"]')).toHaveLength(2)

    blocked = true
    handle.refresh()
    expect(container.querySelectorAll('[data-testid="remote-image-placeholder"]')).toHaveLength(2)
  })

  it('renders standalone image caption, opens edit tool on caption click, and supports Space / Cmd+click preview', async() => {
    const previewed: string[] = []
    const container = document.createElement('div')
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.setAttribute('data-block-index', '0')
    p.textContent = `![Alt](${SVG_DATA_URI} "Caption Click Test")`
    container.appendChild(p)
    document.body.appendChild(container)

    const { host } = createStubHost(`![Alt](${SVG_DATA_URI} "Caption Click Test")\n`)
    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false,
      showImageCaption: () => true,
      onPreviewImage: (url) => previewed.push(url)
    })

    const caption = container.querySelector('.mu-standalone-image .mu-image-caption')
    expect(caption?.textContent).toBe('Caption Click Test')

    const img = container.querySelector('.mu-inline-image .mu-image-container img') as HTMLImageElement
    expect(img).not.toBeNull()

    // Ensure MutationObserver notifications do not destroy/recreate already-decorated image DOM
    await new Promise((resolve) => setTimeout(resolve, 20))
    const imgAfterTick = container.querySelector(
      '.mu-inline-image .mu-image-container img'
    ) as HTMLImageElement
    expect(imgAfterTick).toBe(img)

    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const spaceEv = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    container.dispatchEvent(spaceEv)
    expect(spaceEv.defaultPrevented).toBe(true)
    expect(previewed).toEqual([SVG_DATA_URI])

    const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
    img.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: isMac, ctrlKey: !isMac }))
    expect(previewed).toEqual([SVG_DATA_URI, SVG_DATA_URI])

    caption?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const titleInput = document.querySelector('.mu-image-selector input.title') as HTMLInputElement | null
    const wrapper = titleInput?.closest('.mu-float-wrapper') as HTMLElement | null
    expect(titleInput?.value).toBe('Caption Click Test')
    expect(Number.parseFloat(wrapper?.style.opacity || '0')).toBeGreaterThan(0)
  })

  it('opens empty focused src edit tool via openImageEditTool and cleans up on dispose', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const { host, getMarkdown, replaceContent } = createStubHost('\n')
    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/doc',
      isRemoteImageBlocked: () => false
    })

    expect(handle.openImageEditTool({ isNew: true })).toBe(true)
    const srcInput = document.querySelector('.mu-image-selector input.src') as HTMLInputElement | null
    expect(srcInput).not.toBeNull()
    expect(srcInput?.value).toBe('')
    expect(document.activeElement).toBe(srcInput)
    expect(replaceContent).toHaveBeenCalledTimes(1)
    expect(getMarkdown()).toContain('![]()')

    handle.dispose()
    handle = null
    expect(document.querySelector('.mu-image-selector')).toBeNull()
  })
})
