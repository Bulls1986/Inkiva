import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  attachInkivayaImageTools,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'
import {
  classifyImageSource,
  computeAnchoredToolbarPosition,
  computeResizeWidth,
  isImageUploaderConfigured,
  serializeImageMarkup
} from '@/editor/inkivayaImageToolsModel'
import type { EditorHostPort } from '@/editor/EditorHostPort'

const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const createStubHost = (markdown = '') => {
  let doc = markdown
  const history: string[] = []
  const replaceContent = vi.fn((next: string) => {
    history.push(doc)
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
    undo: () => {
      const prev = history.pop()
      if (prev !== undefined) doc = prev
    },
    redo: () => {},
    focus: () => {},
    blur: () => {},
    hasFocus: () => true,
    selectAll: () => {},
    getTOC: () => [],
    search: () => ({ total: 0, jumpTo: () => false, clear: () => {} }),
    on: () => () => {}
  } as unknown as EditorHostPort
  return { host, getMarkdown: () => doc, replaceContent }
}

const mockRect = (el: Element, rect: Partial<DOMRect>) => {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top: 200,
      bottom: 380,
      left: 200,
      right: 680,
      width: 480,
      height: 180,
      x: 200,
      y: 200,
      toJSON: () => ({}),
      ...rect
    })
  })
}

describe('Group B: inkivayaImageToolsModel pure helpers', () => {
  it('classifies remote, local, base64, and empty image sources', () => {
    expect(classifyImageSource('https://cdn.example.com/a.png')).toBe('remote')
    expect(classifyImageSource('http://127.0.0.1:8080/b.jpg')).toBe('remote')
    expect(classifyImageSource(TINY_PNG_DATA_URI)).toBe('base64')
    expect(classifyImageSource('./assets/local.png')).toBe('local')
    expect(classifyImageSource('/abs/path/img.webp')).toBe('local')
    expect(classifyImageSource('file:///tmp/img.png')).toBe('local')
    expect(classifyImageSource('   ')).toBe('empty')
  })

  it('serializes custom width as escaped HTML <img> and resets clean images back to Markdown', () => {
    expect(
      serializeImageMarkup({
        src: './a.png',
        alt: 'Diagram "v1"',
        title: 'Caption',
        width: '480',
        align: 'right'
      })
    ).toBe('<img src="./a.png" alt="Diagram &quot;v1&quot;" title="Caption" width="480" data-align="right">')

    expect(
      serializeImageMarkup({
        src: './a.png',
        alt: 'Diagram',
        title: 'Caption',
        width: undefined,
        align: 'center'
      })
    ).toBe('![Diagram](./a.png "Caption")')

    expect(
      serializeImageMarkup({
        src: './a.png',
        alt: 'Diagram',
        title: '',
        width: undefined,
        align: 'left'
      })
    ).toBe('<img src="./a.png" alt="Diagram" data-align="left">')
  })

  it('anchors toolbar 6px above with 12px safe margin, flips below near top, and clamps horizontally', () => {
    const above = computeAnchoredToolbarPosition(
      { top: 200, bottom: 380, left: 300, right: 700, width: 400, height: 180 },
      { width: 260, height: 36 },
      { width: 1280, height: 720 }
    )
    expect(above.placement).toBe('top')
    expect(above.top).toBe(200 - 36 - 6)
    expect(above.left).toBe(300 + 200 - 130)

    const flipped = computeAnchoredToolbarPosition(
      { top: 24, bottom: 180, left: 10, right: 160, width: 150, height: 156 },
      { width: 260, height: 36 },
      { width: 1280, height: 720 }
    )
    expect(flipped.placement).toBe('bottom')
    expect(flipped.top).toBe(180 + 6)
    expect(flipped.left).toBe(12)

    const rightClamped = computeAnchoredToolbarPosition(
      { top: 200, bottom: 320, left: 1180, right: 1270, width: 90, height: 120 },
      { width: 260, height: 36 },
      { width: 1280, height: 720 }
    )
    expect(rightClamped.left).toBe(1280 - 260 - 12)
  })

  it('P2-1: places toolbar inside top of tall images and falls back outside for short images', () => {
    const inside = computeAnchoredToolbarPosition(
      { top: 200, bottom: 420, left: 300, right: 700, width: 400, height: 220 },
      { width: 260, height: 36 },
      { width: 1280, height: 720 },
      12,
      6,
      { preferInside: true, insideInsetTop: 8 }
    )
    expect(inside.placement).toBe('inside-top')
    expect(inside.top).toBe(208)
    expect(inside.left).toBe(300 + 200 - 130)

    const shortFallback = computeAnchoredToolbarPosition(
      { top: 200, bottom: 236, left: 300, right: 700, width: 400, height: 36 },
      { width: 260, height: 36 },
      { width: 1280, height: 720 },
      12,
      6,
      { preferInside: true, insideInsetTop: 8 }
    )
    expect(shortFallback.placement).toBe('top')
    expect(shortFallback.top).toBe(200 - 36 - 6)
  })

  it('clamps resize width between 48px and containerWidth and reports percentage', () => {
    expect(computeResizeWidth(400, 120, 1, 800)).toEqual({ widthPx: 520, percent: 65 })
    expect(computeResizeWidth(400, -500, 1, 800)).toEqual({ widthPx: 48, percent: 6 })
    expect(computeResizeWidth(400, 900, 1, 800)).toEqual({ widthPx: 800, percent: 100 })
    expect(computeResizeWidth(400, -100, -1, 800)).toEqual({ widthPx: 500, percent: 63 })
  })

  it('checks whether image uploader is configured', () => {
    expect(isImageUploaderConfigured({ currentUploader: 'none' })).toBe(false)
    expect(isImageUploaderConfigured({ currentUploader: 'picgoApp', picgoAppPath: '' })).toBe(false)
    expect(isImageUploaderConfigured({ currentUploader: 'picgoApp', picgoAppPath: '/Applications/PicGo.app' })).toBe(true)
    expect(isImageUploaderConfigured({ currentUploader: 'picgo' })).toBe(true)
    expect(isImageUploaderConfigured({ currentUploader: 'piclist', piclistMode: 'http', piclistPort: 36677 })).toBe(true)
    expect(isImageUploaderConfigured({ currentUploader: 'piclist', piclistMode: 'cli', piclistAppPath: '' })).toBe(false)
    expect(isImageUploaderConfigured({ currentUploader: 'cliScript', cliCommand: '', cliScript: '' })).toBe(false)
    expect(isImageUploaderConfigured({ currentUploader: 'cliScript', cliCommand: 'my-upload' })).toBe(true)
  })
})

describe('Group B: preload bridge & print hide contracts', () => {
  const desktopRoot = resolve(process.cwd())

  it('exposes askForImagePath in preload/index.ts and global.d.ts', () => {
    const preload = readFileSync(resolve(desktopRoot, 'src/preload/index.ts'), 'utf8')
    const globalDts = readFileSync(resolve(desktopRoot, 'src/types/global.d.ts'), 'utf8')
    expect(preload).toContain("askForImagePath: () => invoke('mt::ask-for-image-path')")
    expect(globalDts).toContain('askForImagePath(): Promise<string>')
  })

  it('hides image toolbar, resize handles, badge, and edit selector in pdf.ts print CSS', () => {
    const pdfTs = readFileSync(resolve(desktopRoot, 'src/renderer/src/util/pdf.ts'), 'utf8')
    expect(pdfTs).toContain('.mu-image-toolbar')
    expect(pdfTs).toContain('.mu-image-resize-bar')
    expect(pdfTs).toContain('.mu-image-resize-badge')
    expect(pdfTs).toContain('.mu-image-selector')
  })

  it('defines image tool semantic tokens across Light, Dark, and Paper themes', () => {
    const tokens = readFileSync(resolve(desktopRoot, 'src/renderer/src/assets/styles/design-tokens.css'), 'utf8')
    expect(tokens.match(/--image-outline-color:/g)?.length ?? 0).toBeGreaterThanOrEqual(3)
    expect(tokens).toContain('--image-toolbar-height:')
  })
})

describe('Group B: imageToolbar, imageEditTool, imagePicker & imageResizeBar', () => {
  let handle: InkivayaImageToolsHandle | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    document.getElementById('inkivaya-image-tools-style')?.remove()
  })

  afterEach(() => {
    handle?.dispose()
    handle = null
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const mountDoc = (md: string, opts: Partial<Parameters<typeof attachInkivayaImageTools>[0]> = {}) => {
    handle?.dispose()
    handle = null
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    Object.defineProperty(container, 'clientWidth', { configurable: true, value: 800 })
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.textContent = md.trim()
    container.appendChild(p)
    document.body.appendChild(container)
    const stub = createStubHost(md)
    handle = attachInkivayaImageTools({
      container,
      host: stub.host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false,
      ...opts
    })
    const wrapper = container.querySelector('[data-inkivaya-image="true"]') as HTMLElement
    const img = wrapper.querySelector('img') as HTMLImageElement
    mockRect(wrapper, { top: 240, bottom: 420, left: 160, right: 640, width: 480, height: 180 })
    mockRect(img, { top: 240, bottom: 420, left: 160, right: 640, width: 480, height: 180 })
    return { container, wrapper, img, ...stub }
  }

  it('blocks toolbar/edit/resize in read-only mode and opens lightbox on click', () => {
    const onPreviewImage = vi.fn()
    const { img, wrapper } = mountDoc(`![Demo](${TINY_PNG_DATA_URI})\n`, {
      isReadOnly: () => true,
      onPreviewImage
    })

    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(wrapper.classList.contains('mu-image-selected')).toBe(false)
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()
    expect(wrapper.querySelector('.mu-image-resize-bar')).toBeNull()
    expect(onPreviewImage).toHaveBeenCalledWith(TINY_PNG_DATA_URI, 'Demo')
    expect(handle!.openImageEditTool({ src: TINY_PNG_DATA_URI })).toBe(false)

    // Hover in read-only mode must also stay silent
    wrapper.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    vi.advanceTimersByTime(300)
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()
  })

  it('shows imageToolbar on single-click and 250ms hover, opens lightbox on dblclick, and dismisses on scroll > 24px / Esc / blank click', () => {
    const onPreviewImage = vi.fn()
    const { container, wrapper, img } = mountDoc(`![Demo](${TINY_PNG_DATA_URI})\n`, {
      onPreviewImage
    })

    // Hover 250ms light-show
    wrapper.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    vi.advanceTimersByTime(200)
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()
    vi.advanceTimersByTime(60)
    const hoverBar = document.querySelector('.mu-image-toolbar') as HTMLElement | null
    expect(hoverBar).not.toBeNull()
    expect(hoverBar?.getAttribute('role')).toBe('toolbar')
    expect(hoverBar?.getAttribute('data-inkiva-ui-chrome')).toBe('true')
    expect(hoverBar?.getAttribute('data-inkiva-print-hide')).toBe('true')

    // Single-click selects & keeps toolbar
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(wrapper.classList.contains('mu-image-selected')).toBe(true)
    expect(document.querySelector('.mu-image-toolbar')).not.toBeNull()

    // Double-click opens existing lightbox
    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(onPreviewImage).toHaveBeenCalledWith(TINY_PNG_DATA_URI, 'Demo')

    // Scroll > 24px closes toolbar
    Object.defineProperty(container, 'scrollTop', { configurable: true, writable: true, value: 0 })
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(document.querySelector('.mu-image-toolbar')).not.toBeNull()
    container.scrollTop = 10
    container.dispatchEvent(new Event('scroll'))
    expect(document.querySelector('.mu-image-toolbar')).not.toBeNull()
    container.scrollTop = 30
    container.dispatchEvent(new Event('scroll'))
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()

    // Esc closes toolbar
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(document.querySelector('.mu-image-toolbar')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()

    // Blank click closes toolbar
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(document.querySelector('.mu-image-toolbar')).not.toBeNull()
    container.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()
  })

  it('switches 4-state alignment, hides reset-width until custom width exists, and deletes in one undoable transaction', () => {
    const { img, getMarkdown, replaceContent, host } = mountDoc('![Shot](./shot.png "Cap")\n')
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    const toolbar = document.querySelector('.mu-image-toolbar') as HTMLElement
    // No custom width yet -> reset-width button hidden
    expect(toolbar.querySelector('[data-action="reset-width"]')).toBeNull()

    const alignRight = toolbar.querySelector('[data-align="right"]') as HTMLButtonElement
    expect(alignRight).not.toBeNull()
    alignRight.click()
    expect(replaceContent).toHaveBeenCalledTimes(1)
    expect(getMarkdown()).toContain('data-align="right"')
    host.undo()
    expect(getMarkdown()).toBe('![Shot](./shot.png "Cap")\n')

    // Re-open with explicit width image
    handle?.dispose()
    const withWidth = mountDoc('<img src="./shot.png" alt="Shot" title="Cap" width="360" data-align="center">\n')
    withWidth.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const widthToolbar = document.querySelector('.mu-image-toolbar') as HTMLElement
    const resetBtn = widthToolbar.querySelector('[data-action="reset-width"]') as HTMLButtonElement | null
    expect(resetBtn).not.toBeNull()
    resetBtn!.click()
    expect(withWidth.replaceContent).toHaveBeenCalledTimes(1)
    expect(withWidth.getMarkdown().trim()).toBe('![Shot](./shot.png "Cap")')

    // Delete in one undoable step
    withWidth.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const delToolbar = document.querySelector('.mu-image-toolbar') as HTMLElement
    const delBtn = delToolbar.querySelector('[data-action="delete"]') as HTMLButtonElement
    expect(delBtn.classList.contains('is-danger')).toBe(true)
    delBtn.click()
    expect(withWidth.getMarkdown().trim()).toBe('')
    withWidth.host.undo()
    expect(withWidth.getMarkdown().trim()).toBe('![Shot](./shot.png "Cap")')
  })

  it('shows only real applicable processing action per image type and keeps original image on failure', async() => {
    const localizeRemoteImage = vi.fn().mockResolvedValueOnce({
      ok: true,
      savedPath: '/tmp/docs/assets/pic.png',
      markdownSrc: './assets/pic.png',
      fileName: 'pic.png',
      byteLength: 1024,
      mimeType: 'image/png'
    }).mockResolvedValueOnce({
      ok: false,
      code: 'HTTP_ERROR',
      message: 'Network failed'
    })
    const onNotify = vi.fn()

    // 1. Remote image -> only localize
    const remote = mountDoc('![Remote](https://example.com/pic.png)\n', {
      localizeRemoteImage,
      onNotify
    })
    remote.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const moreBtn = document.querySelector('.mu-image-toolbar [data-action="more"]') as HTMLButtonElement
    moreBtn.click()
    const items = Array.from(document.querySelectorAll('.mu-image-dropdown [role="menuitem"]'))
    expect(items).toHaveLength(1)
    expect(items[0].getAttribute('data-op')).toBe('localize')
    ;(items[0] as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(localizeRemoteImage).toHaveBeenCalledTimes(1)
      expect(remote.getMarkdown()).toContain('./assets/pic.png')
    })

    // Failure keeps original image and notifies error
    const failRemote = mountDoc('![RemoteFail](https://example.com/fail.png)\n', {
      localizeRemoteImage,
      onNotify
    })
    failRemote.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    ;(document.querySelector('.mu-image-toolbar [data-action="more"]') as HTMLButtonElement).click()
    ;(document.querySelector('.mu-image-dropdown [data-op="localize"]') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
    })
    expect(failRemote.getMarkdown()).toContain('https://example.com/fail.png')
    handle?.dispose()

    // 2. Local image -> only toBase64
    const readLocalImageForBase64 = vi.fn().mockResolvedValue({
      ok: true,
      dataUrl: TINY_PNG_DATA_URI,
      byteLength: 100,
      estimatedBase64Bytes: 140,
      mimeType: 'image/png'
    })
    const local = mountDoc('![Local](./pic.png)\n', { readLocalImageForBase64 })
    local.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    ;(document.querySelector('.mu-image-toolbar [data-action="more"]') as HTMLButtonElement).click()
    const localItems = Array.from(document.querySelectorAll('.mu-image-dropdown [role="menuitem"]'))
    expect(localItems).toHaveLength(1)
    expect(localItems[0].getAttribute('data-op')).toBe('toBase64')
    ;(localItems[0] as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(readLocalImageForBase64).toHaveBeenCalledTimes(1)
      expect(local.getMarkdown()).toContain('data:image/png;base64,')
    })
    handle?.dispose()

    // 3. Base64 image -> only extractLocal
    const extractBase64Image = vi.fn().mockResolvedValue({
      ok: true,
      savedPath: '/tmp/docs/assets/extracted.png',
      markdownSrc: './assets/extracted.png',
      fileName: 'extracted.png',
      byteLength: 100,
      mimeType: 'image/png'
    })
    const b64 = mountDoc(`![Inline](${TINY_PNG_DATA_URI})\n`, { extractBase64Image })
    b64.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    ;(document.querySelector('.mu-image-toolbar [data-action="more"]') as HTMLButtonElement).click()
    const b64Items = Array.from(document.querySelectorAll('.mu-image-dropdown [role="menuitem"]'))
    expect(b64Items).toHaveLength(1)
    expect(b64Items[0].getAttribute('data-op')).toBe('extractLocal')
    ;(b64Items[0] as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(extractBase64Image).toHaveBeenCalledTimes(1)
      expect(b64.getMarkdown()).toContain('./assets/extracted.png')
    })
  })

  it('enhances imageEditTool with imagePicker local browse and uploader button states', async() => {
    const pickLocalImage = vi.fn().mockResolvedValue('/abs/new-shot.png')
    const resolvePickedImagePath = vi.fn().mockResolvedValue('./assets/new-shot.png')
    const uploadLocalImage = vi.fn()
      .mockResolvedValueOnce('https://cdn.inkiva.dev/new-shot.png')
      .mockRejectedValueOnce(new Error('Upload timeout'))
    const onOpenImageSettings = vi.fn()

    // Configured state
    mountDoc('![Alt](./old.png)\n', {
      pickLocalImage,
      resolvePickedImagePath,
      uploadLocalImage,
      isUploaderConfigured: () => true,
      onOpenImageSettings
    })
    expect(handle!.openImageEditTool({ src: './old.png', alt: 'Alt', rawMatch: '![Alt](./old.png)' })).toBe(true)

    const srcInput = document.querySelector('.mu-image-selector input.src') as HTMLInputElement
    const pickBtn = document.querySelector('.mu-image-selector [data-action="pick-local"]') as HTMLButtonElement
    const uploadBtn = document.querySelector('.mu-image-selector [data-action="upload-image"]') as HTMLButtonElement
    expect(pickBtn).not.toBeNull()
    expect(uploadBtn).not.toBeNull()
    expect(uploadBtn.disabled).toBe(false)

    pickBtn.click()
    await vi.waitFor(() => {
      expect(pickLocalImage).toHaveBeenCalledTimes(1)
      expect(resolvePickedImagePath).toHaveBeenCalledWith('/abs/new-shot.png')
      expect(srcInput.value).toBe('./assets/new-shot.png')
    })

    uploadBtn.click()
    await vi.waitFor(() => {
      expect(uploadLocalImage).toHaveBeenCalledWith('./assets/new-shot.png')
      expect(srcInput.value).toBe('https://cdn.inkiva.dev/new-shot.png')
    })

    // Failure keeps original path and displays readable error
    srcInput.value = './keep-me.png'
    uploadBtn.click()
    await vi.waitFor(() => {
      expect(document.querySelector('.mu-image-selector .mu-image-edit-error')?.textContent).toContain('Upload timeout')
    })
    expect(srcInput.value).toBe('./keep-me.png')

    // Unconfigured state disables upload and guides to Preferences -> Image
    handle?.dispose()
    mountDoc('![Alt](./old.png)\n', {
      isUploaderConfigured: () => false,
      onOpenImageSettings
    })
    expect(handle!.openImageEditTool({ src: './old.png', alt: 'Alt', rawMatch: '![Alt](./old.png)' })).toBe(true)
    const disabledUpload = document.querySelector('.mu-image-selector [data-action="upload-image"]') as HTMLButtonElement
    expect(disabledUpload.disabled).toBe(true)
    const hint = document.querySelector('.mu-image-selector .mu-image-uploader-hint') as HTMLElement
    expect(hint.textContent).toContain('偏好设置')
    expect(hint.textContent).toContain('图片')
    hint.click()
    expect(onOpenImageSettings).toHaveBeenCalledTimes(1)
  })

  it('supports imageResizeBar drag resize with live badge, toolbar hide/restore, single-tx commit, and dblclick reset', () => {
    const { wrapper, img, getMarkdown, replaceContent, host } = mountDoc('![Arch](./arch.png "Pipe")\n')
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    const containerEl = wrapper.querySelector('.mu-image-container') as HTMLElement
    const handles = containerEl.querySelectorAll(':scope > .mu-image-resize-bar')
    expect(handles).toHaveLength(2)
    expect(wrapper.querySelectorAll(':scope > .mu-image-resize-bar')).toHaveLength(0)
    expect(handles[0].getAttribute('data-inkiva-ui-chrome')).toBe('true')
    const rightHandle = containerEl.querySelector('.mu-image-resize-bar.is-right') as HTMLElement

    // Drag right handle from 480 -> 360
    rightHandle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 500, button: 0 }))
    // Fallback if PointerEvent exists: also ensure toolbar hides while dragging
    expect(document.querySelector('.mu-image-toolbar')).toBeNull()
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 380 }))
    const badge = containerEl.querySelector(':scope > .mu-image-resize-badge') as HTMLElement | null
    expect(badge?.textContent).toMatch(/360 px\s*·\s*45%/)
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 380 }))

    expect(document.querySelector('.mu-image-toolbar')).not.toBeNull()
    expect(replaceContent).toHaveBeenCalledTimes(1)
    expect(getMarkdown().trim()).toBe('<img src="./arch.png" alt="Arch" title="Pipe" width="360">')

    // Undo in 1 step
    host.undo()
    expect(getMarkdown().trim()).toBe('![Arch](./arch.png "Pipe")')

    // Double-click handle resets width to adaptive
    replaceContent.mockClear()
    const widthDoc = mountDoc('<img src="./arch.png" alt="Arch" title="Pipe" width="360">\n')
    widthDoc.img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const r2 = widthDoc.wrapper.querySelector('.mu-image-resize-bar.is-right') as HTMLElement
    r2.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(widthDoc.replaceContent).toHaveBeenCalledTimes(1)
    expect(widthDoc.getMarkdown().trim()).toBe('![Arch](./arch.png "Pipe")')
  })

  it('P3: flips image edit popup above anchor and clamps within viewport when near bottom edge', () => {
    const origInnerHeight = window.innerHeight
    const origInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })

    const origGetRect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function(this: HTMLElement): DOMRect {
      if (this.classList.contains('mu-float-wrapper')) {
        return {
          top: 0,
          left: 0,
          bottom: 340,
          right: 380,
          width: 380,
          height: 340,
          x: 0,
          y: 0,
          toJSON: () => ({})
        } as DOMRect
      }
      if (this.getAttribute('data-test-anchor') === 'bottom') {
        return {
          top: 520,
          left: 200,
          bottom: 700,
          right: 680,
          width: 480,
          height: 180,
          x: 200,
          y: 520,
          toJSON: () => ({})
        } as DOMRect
      }
      return origGetRect.call(this)
    }

    try {
      mountDoc('![Bottom](./bottom.png)\n')
      const anchor = document.createElement('div')
      anchor.setAttribute('data-test-anchor', 'bottom')
      document.body.appendChild(anchor)

      expect(
        handle!.openImageEditTool({
          src: './bottom.png',
          alt: 'Bottom',
          rawMatch: '![Bottom](./bottom.png)',
          anchorEl: anchor
        })
      ).toBe(true)

      const popup = document.querySelector('.mu-float-wrapper') as HTMLElement
      expect(popup).not.toBeNull()
      const top = Number.parseFloat(popup.style.top)
      // Popup height is 340px, viewport height is 720px, safe margin is 12px.
      // Must flip above anchor (top: 520 -> 520 - 8 - 340 = 172) and never clip past 708px.
      expect(top).toBe(172)
      expect(top + 340).toBeLessThanOrEqual(720 - 12)
      anchor.remove()
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight })
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth })
    }
  })

  it('P2-2 & P3-1: exposes dialog ARIA, traps Tab/Shift+Tab focus, labels inputs, restores focus on Escape, and defines input focus ring CSS', () => {
    mountDoc('![Hero](./hero.png "Title")\n')
    const triggerBtn = document.createElement('button')
    triggerBtn.type = 'button'
    triggerBtn.textContent = 'Trigger'
    document.body.appendChild(triggerBtn)
    triggerBtn.focus()

    expect(
      handle!.openImageEditTool({
        src: './hero.png',
        alt: 'Hero',
        title: 'Title',
        rawMatch: '![Hero](./hero.png "Title")',
        anchorEl: triggerBtn
      })
    ).toBe(true)

    const dialog = document.querySelector('.mu-float-wrapper') as HTMLElement
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-label')?.trim().length).toBeGreaterThan(0)

    // Inputs must have associated <label for="..."> and aria-label
    const srcInput = dialog.querySelector('input.src') as HTMLInputElement
    const altInput = dialog.querySelector('input.alt') as HTMLInputElement
    const titleInput = dialog.querySelector('input.title') as HTMLInputElement
    for (const input of [srcInput, altInput, titleInput]) {
      expect(input.id).toBeTruthy()
      const label = dialog.querySelector(`label[for="${input.id}"]`)
      expect(label?.textContent?.trim().length).toBeGreaterThan(0)
      expect(input.getAttribute('aria-label')?.trim().length).toBeGreaterThan(0)
    }

    // Focus trap cycles Tab forward from last focusable to first and Shift+Tab backward from first to last
    const confirmBtn = dialog.querySelector('button.role-button.primary') as HTMLButtonElement
    confirmBtn.focus()
    const tabForward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    confirmBtn.dispatchEvent(tabForward)
    expect(tabForward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(srcInput)

    const tabBackward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    srcInput.dispatchEvent(tabBackward)
    expect(tabBackward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(confirmBtn)

    // Escape closes dialog and restores focus to trigger
    srcInput.focus()
    const escEv = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    srcInput.dispatchEvent(escEv)
    expect(document.querySelector('.mu-float-wrapper')).toBeNull()
    expect(document.activeElement).toBe(triggerBtn)

    // Input focus ring styles must be present
    const styleText = document.head.querySelector('#inkivaya-image-tools-style')?.textContent ?? ''
    expect(styleText).toMatch(/\.mu-image-selector\s+input\[type="text"\]:focus[\s\S]*?--focus-ring/)
    triggerBtn.remove()
  })
})
