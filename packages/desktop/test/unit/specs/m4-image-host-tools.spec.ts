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

  it('resolves relative image paths against dirname as inkiva-media:// without duplicating file://', () => {
    expect(resolveInkivayaImageSrc('assets/cat.png', '/tmp/doc')).toBe(
      `inkiva-media://local?path=${encodeURIComponent('/tmp/doc/assets/cat.png')}`
    )
    expect(resolveInkivayaImageSrc('./guide.assets/diagram.png', '/tmp/doc')).toBe(
      `inkiva-media://local?path=${encodeURIComponent('/tmp/doc/guide.assets/diagram.png')}`
    )
    expect(resolveInkivayaImageSrc('https://example.com/a.png', '/tmp/doc')).toBe(
      'https://example.com/a.png'
    )
    expect(resolveInkivayaImageSrc(SVG_DATA_URI, '/tmp/doc')).toBe(SVG_DATA_URI)
    expect(resolveInkivayaImageSrc('file:///tmp/doc/x.png', '/tmp/doc')).toBe(
      `inkiva-media://local?path=${encodeURIComponent('/tmp/doc/x.png')}`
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
    expect(localImg?.getAttribute('src')).toBe(
      `inkiva-media://local?path=${encodeURIComponent('/tmp/bl057/local.png')}`
    )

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
    expect(replaceContent).not.toHaveBeenCalled()
    expect(getMarkdown()).not.toContain('![]()')

    handle.dispose()
    handle = null
    expect(document.querySelector('.mu-image-selector')).toBeNull()
  })

  it('reports decoded image evidence on load (stripping ?mucache=), ignores zero dimensions, and preserves HTML width/height', () => {
    const decoded: Array<{
      sourceUrl: string
      rawSrc: string
      naturalWidth: number
      naturalHeight: number
      alt?: string
      width?: string
      height?: string
    }> = []
    const container = document.createElement('div')
    const pMd = document.createElement('p')
    pMd.className = 'mu-paragraph'
    pMd.setAttribute('data-block-index', '0')
    pMd.textContent = '![编辑器解码后即删除](editor-only.png)'

    const pZero = document.createElement('p')
    pZero.className = 'mu-paragraph'
    pZero.setAttribute('data-block-index', '1')
    pZero.textContent = '![破图](broken.png)'

    const htmlFig = document.createElement('figure')
    htmlFig.className = 'mu-html-block'
    htmlFig.setAttribute('data-block-index', '2')
    const preview = document.createElement('div')
    preview.className = 'mu-html-preview'
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = '<img src="html-bilateral.png?mucache=99" alt="双边声明图表" width="240" height="120">'
    pre.appendChild(code)
    preview.appendChild(pre)
    htmlFig.appendChild(preview)

    container.append(pMd, pZero, htmlFig)
    document.body.appendChild(container)

    const { host } = createStubHost()
    handle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/pdf-doc',
      isRemoteImageBlocked: () => false,
      onImageDecoded: (evidence) => decoded.push(evidence)
    })

    const mdImg = container.querySelector('img[src*="editor-only.png"]') as HTMLImageElement
    const zeroImg = container.querySelector('img[src*="broken.png"]') as HTMLImageElement
    const htmlImg = container.querySelector('img[src*="html-bilateral.png"]') as HTMLImageElement

    Object.defineProperty(mdImg, 'naturalWidth', { value: 420, configurable: true })
    Object.defineProperty(mdImg, 'naturalHeight', { value: 240, configurable: true })
    mdImg.dispatchEvent(new Event('load'))
    // Duplicate load event must not emit twice
    mdImg.dispatchEvent(new Event('load'))

    Object.defineProperty(zeroImg, 'naturalWidth', { value: 0, configurable: true })
    Object.defineProperty(zeroImg, 'naturalHeight', { value: 0, configurable: true })
    zeroImg.dispatchEvent(new Event('load'))

    Object.defineProperty(htmlImg, 'naturalWidth', { value: 600, configurable: true })
    Object.defineProperty(htmlImg, 'naturalHeight', { value: 300, configurable: true })
    htmlImg.dispatchEvent(new Event('load'))

    expect(decoded).toEqual([
      {
        sourceUrl: `inkiva-media://local?path=${encodeURIComponent('/tmp/pdf-doc/editor-only.png')}`,
        rawSrc: 'editor-only.png',
        naturalWidth: 420,
        naturalHeight: 240,
        alt: '编辑器解码后即删除'
      },
      {
        sourceUrl: `inkiva-media://local?path=${encodeURIComponent('/tmp/pdf-doc/html-bilateral.png')}`,
        rawSrc: 'html-bilateral.png?mucache=99',
        naturalWidth: 600,
        naturalHeight: 300,
        alt: '双边声明图表',
        width: '240',
        height: '120'
      }
    ])
  })

  it('batches offscreen getBoundingClientRect reads before DOM mutations and avoids full-container scans on unrelated mutations', async() => {
    const origIO = globalThis.IntersectionObserver
    const origInnerHeight = window.innerHeight
    const origGetRect = HTMLElement.prototype.getBoundingClientRect
    const origAppend = Node.prototype.appendChild
    const ops: string[] = []
    const observed: Element[] = []
    let measuring = false

    class MockIntersectionObserver {
      observe(el: Element): void {
        observed.push(el)
      }

      unobserve(): void {}

      disconnect(): void {}
    }

    globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true })

    try {
      const container = document.createElement('div')
      const paragraphs: HTMLParagraphElement[] = []
      for (let i = 0; i < 6; i++) {
        const p = document.createElement('p')
        p.className = 'mu-paragraph'
        p.setAttribute('data-block-index', String(i))
        p.textContent = `![img-${i}](https://example.com/img-${i}.png)`
        container.appendChild(p)
        paragraphs.push(p)
      }
      document.body.appendChild(container)

      const paragraphSet = new Set<Node>(paragraphs)
      HTMLElement.prototype.getBoundingClientRect = function(this: HTMLElement): DOMRect {
        if (measuring && paragraphSet.has(this)) {
          ops.push(`read:${this.getAttribute('data-block-index')}`)
        }
        const idx = Number(this.getAttribute('data-block-index') ?? '0')
        const top = idx < 2 ? idx * 100 : 800 + idx * 100
        return { top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect
      }
      Node.prototype.appendChild = function<T extends Node>(this: Node, child: T): T {
        if (measuring && paragraphSet.has(this)) {
          ops.push(`write:${(this as Element).getAttribute('data-block-index')}`)
        }
        return origAppend.call(this, child) as T
      }

      const { host } = createStubHost()
      measuring = true
      handle = attachInkivayaImageTools({
        container,
        host,
        isReadOnly: () => false,
        getDirname: () => '/tmp/perf-doc',
        isRemoteImageBlocked: () => false
      })
      measuring = false

      const firstWriteIdx = ops.findIndex((op) => op.startsWith('write:'))
      const readsAfterWrite = firstWriteIdx >= 0 ? ops.slice(firstWriteIdx).filter((op) => op.startsWith('read:')) : []
      expect(firstWriteIdx).toBeGreaterThan(0)
      expect(readsAfterWrite).toEqual([])
      expect(container.querySelectorAll('[data-image-lazy="pending"]')).toHaveLength(4)
      expect(observed).toHaveLength(4)
      expect(container.querySelectorAll('img')).toHaveLength(2)

      // Unrelated DOM mutation must not re-scan the entire container
      const querySpy = vi.spyOn(container, 'querySelectorAll')
      const unrelated = document.createElement('div')
      unrelated.className = 'unrelated-scroll-chrome'
      unrelated.textContent = 'chrome'
      container.appendChild(unrelated)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(querySpy).not.toHaveBeenCalled()
      querySpy.mockRestore()

      // Newly appended image paragraph must still be decorated incrementally
      const added = document.createElement('p')
      added.className = 'mu-paragraph'
      added.setAttribute('data-block-index', '6')
      added.textContent = '![added](./added.png)'
      container.appendChild(added)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(added.querySelector('[data-inkivaya-image="true"]')).not.toBeNull()
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect
      Node.prototype.appendChild = origAppend
      globalThis.IntersectionObserver = origIO
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true })
    }
  })
})
