import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachInkivayaImageTools,
  type InkivayaImageToolsHandle
} from '@/editor/inkivayaImageTools'
import {
  attachInkivayaTableTools,
  type InkivayaTableEngine,
  type InkivayaTableToolsHandle
} from '@/editor/inkivayaTableTools'
import type { EditorHostPort, EditorSnapshotHandle } from '@/editor/EditorHostPort'

function createStubHost(initialMarkdown: string) {
  let markdown = initialMarkdown
  const replaceContent = vi.fn((next: string) => {
    markdown = next
  })
  const host = {
    kernel: 'inkivaya',
    surface: {
      revealBlock: () => false,
      getBlockOffset: () => 0,
      isWindowed: () => false,
      prepareForNavigation: () => {}
    },
    mount: () => {},
    attachTab: () => {},
    detachTab: () => ({ tabId: 't1', kernel: 'inkivaya', estimatedBytes: 0, dispose: () => {} }),
    destroy: () => {},
    captureSnapshot: (): EditorSnapshotHandle => ({
      docVersion: 1,
      toUtf8Chunks: function * () {
        yield new TextEncoder().encode(markdown)
      },
      toMarkdownString: () => markdown,
      release: () => {}
    }),
    setContent: (next: string) => {
      markdown = next
    },
    replaceContent,
    undo: () => {},
    redo: () => {},
    focus: () => {},
    blur: () => {},
    hasFocus: () => true,
    selectAll: () => {},
    search: () => ({ total: 0, jumpTo: () => false, clear: () => {} }),
    getTOC: () => [],
    setOptions: () => {},
    on: () => () => {}
  } as unknown as EditorHostPort
  return { host, replaceContent, getMarkdown: () => markdown }
}

function createMockTableEngine(rows: string[][]): InkivayaTableEngine {
  return {
    getTableInfo: () => ({
      startIndex: 0,
      endIndex: rows.length,
      rows: rows.length,
      cols: rows[0]?.length ?? 1,
      alignments: new Array(rows[0]?.length ?? 1).fill(null),
      cells: rows.map((r) => [...r]),
      activeCell: null
    }),
    insertTableRow: () => true,
    deleteTableRow: () => true,
    insertTableColumn: () => true,
    deleteTableColumn: () => true,
    deleteTable: () => true,
    setTableColumnAlignment: () => true
  }
}

function buildTableDom(
  rows: string[][],
  options: { useThHeader?: boolean; top?: number; left?: number } = {}
) {
  const { useThHeader = false, top = 420, left = 200 } = options
  const container = document.createElement('div')
  container.className = 'editor-component'
  container.setAttribute('data-inkiva-kernel', 'inkivaya')
  const table = document.createElement('table')
  table.className = 'mu-table'
  table.setAttribute('data-block-index', '0')
  const rowHeight = 36
  const colWidth = 140
  const totalWidth = (rows[0]?.length ?? 1) * colWidth
  const totalHeight = rows.length * rowHeight

  table.getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      left,
      top,
      right: left + totalWidth,
      bottom: top + totalHeight,
      width: totalWidth,
      height: totalHeight,
      toJSON: () => ({})
    }) as DOMRect

  rows.forEach((cells, r) => {
    const tr = document.createElement('tr')
    tr.getBoundingClientRect = () =>
      ({
        x: left,
        y: top + r * rowHeight,
        left,
        top: top + r * rowHeight,
        right: left + totalWidth,
        bottom: top + (r + 1) * rowHeight,
        width: totalWidth,
        height: rowHeight,
        toJSON: () => ({})
      }) as DOMRect
    cells.forEach((text, c) => {
      const cellTag = useThHeader && r === 0 ? 'th' : 'td'
      const cell = document.createElement(cellTag)
      cell.className = 'mu-table-cell'
      cell.setAttribute('data-table-row', String(r))
      cell.setAttribute('data-table-col', String(c))
      cell.getBoundingClientRect = () =>
        ({
          x: left + c * colWidth,
          y: top + r * rowHeight,
          left: left + c * colWidth,
          top: top + r * rowHeight,
          right: left + (c + 1) * colWidth,
          bottom: top + (r + 1) * rowHeight,
          width: colWidth,
          height: rowHeight,
          toJSON: () => ({})
        }) as DOMRect
      const content = document.createElement('span')
      content.className = 'mu-table-cell-content'
      content.setAttribute('data-table-row', String(r))
      content.setAttribute('data-table-col', String(c))
      content.textContent = text
      cell.appendChild(content)
      tr.appendChild(cell)
    })
    table.appendChild(tr)
  })

  container.appendChild(table)
  document.body.appendChild(container)
  return { container, table }
}

function createDropEvent(type: 'dragover' | 'drop', files: File[], itemTypes?: string[]) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent
  const items = (itemTypes ?? files.map((f) => f.type)).map((t) => ({
    kind: 'file',
    type: t
  }))
  const dataTransfer = {
    types: ['Files'],
    items,
    files,
    dropEffect: 'none'
  } as unknown as DataTransfer
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer, configurable: true })
  return { event, dataTransfer }
}

describe('PR-I2 document area interactions', () => {
  let imageHandle: InkivayaImageToolsHandle | null = null
  let tableHandle: InkivayaTableToolsHandle | null = null

  afterEach(() => {
    imageHandle?.dispose()
    imageHandle = null
    tableHandle?.dispose()
    tableHandle = null
    document.body.innerHTML = ''
    document.getElementById('inkivaya-image-tools-style')?.remove()
    vi.restoreAllMocks()
  })

  it('P1-2: intercepts image file dragover/drop via onDropImageFiles and ignores non-image drops', async() => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    const onDropImageFiles = vi.fn(async() => {})
    const { host } = createStubHost('# Title\n')
    imageHandle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false,
      onDropImageFiles
    })

    const imgFile = new File(['png'], 'banner.png', { type: 'image/png' })
    const { event: dragOverImg, dataTransfer: dragDt } = createDropEvent('dragover', [imgFile])
    container.dispatchEvent(dragOverImg)
    expect(dragOverImg.defaultPrevented).toBe(true)
    expect(dragDt.dropEffect).toBe('copy')

    const { event: dropImg } = createDropEvent('drop', [imgFile])
    container.dispatchEvent(dropImg)
    expect(dropImg.defaultPrevented).toBe(true)
    expect(onDropImageFiles).toHaveBeenCalledTimes(1)
    expect(onDropImageFiles).toHaveBeenCalledWith([imgFile])

    const mdFile = new File(['# hi'], 'note.md', { type: 'text/markdown' })
    const { event: dropMd } = createDropEvent('drop', [mdFile])
    container.dispatchEvent(dropMd)
    expect(dropMd.defaultPrevented).toBe(false)
    expect(onDropImageFiles).toHaveBeenCalledTimes(1)
  })

  it('P1-7: default onDrop wraps image paths containing (), <>, or spaces in CommonMark <...>', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    document.body.appendChild(container)

    const { host, getMarkdown } = createStubHost('# Title\n')
    imageHandle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false
    })

    const parensImg = new File(['png'], 'image(1).png', { type: 'image/png' })
    const angleImg = new File(['png'], 'a<b>.png', { type: 'image/png' })
    const { event: dropEvent } = createDropEvent('drop', [parensImg, angleImg])
    container.dispatchEvent(dropEvent)
    expect(dropEvent.defaultPrevented).toBe(true)
    expect(getMarkdown()).toContain('![](<image(1).png>)')
    expect(getMarkdown()).toContain('![](<a\\<b\\>.png>)')
  })

  it('P1-3a: positions table context menu near click point without stale 600px vertical clamp', () => {
    const origW = window.innerWidth
    const origH = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true })
    try {
      const { container, table } = buildTableDom([
        ['H1', 'H2'],
        ['R1C1', 'R1C2'],
        ['R2C1', 'R2C2']
      ], { top: 460, left: 240 })
      const { host } = createStubHost('| H1 | H2 |\n| --- | --- |\n| R1C1 | R1C2 |\n| R2C1 | R2C2 |\n')
      tableHandle = attachInkivayaTableTools({
        container,
        host,
        getEngine: () => createMockTableEngine([['H1', 'H2'], ['R1C1', 'R1C2'], ['R2C1', 'R2C2']]),
        isReadOnly: () => false,
        confirmTableOverwrite: vi.fn(async() => true)
      })
      const targetCell = table.querySelector('tr:nth-child(2) td') as HTMLElement
      targetCell.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 380,
        clientY: 560
      }))
      const menuWrapper = document.body.querySelector('.mu-float-wrapper') as HTMLElement | null
      expect(menuWrapper).not.toBeNull()
      const menuTop = Number.parseFloat(menuWrapper!.style.top)
      expect(menuTop).toBeGreaterThanOrEqual(420)
      expect(menuTop).toBeLessThanOrEqual(720)
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origW, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: origH, configurable: true })
    }
  })

  it('P1-3b: supports th cells for drag bars, cancels activeDrag on scroll, and resolves live table on mouseup', () => {
    const { container, table } = buildTableDom([
      ['ColA', 'ColB'],
      ['V1', 'V2']
    ], { useThHeader: true, top: 200, left: 100 })
    const { host } = createStubHost('| ColA | ColB |\n| --- | --- |\n| V1 | V2 |\n')
    tableHandle = attachInkivayaTableTools({
      container,
      host,
      getEngine: () => createMockTableEngine([['ColA', 'ColB'], ['V1', 'V2']]),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    // Hover top header strip -> properties toolbar appears even with <th> header row
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 204, bubbles: true }))
    const propToolbar = document.body.querySelector('.mu-table-column-tools-container') as HTMLElement | null
    expect(propToolbar).not.toBeNull()
    expect(Number.parseFloat(propToolbar!.style.opacity || '0')).toBeGreaterThan(0)

    // Hover right edge of <th> header row -> right drag bar appears
    const thRight = 100 + 280
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: thRight + 6, clientY: 216, bubbles: true }))
    const rightBar = document.body.querySelector('.mu-table-drag-bar[data-drag="right"]') as HTMLElement | null
    expect(rightBar).not.toBeNull()
    expect(rightBar!.style.display).toBe('block')

    // Start drag on right bar, then scroll -> drag must cancel & clear classes/bars
    rightBar!.dispatchEvent(new MouseEvent('mousedown', { clientX: thRight + 6, clientY: 216, bubbles: true }))
    expect(table.querySelectorAll('.mu-cell-transform').length).toBeGreaterThan(0)
    container.dispatchEvent(new Event('scroll'))
    expect(rightBar!.style.display).toBe('none')
    expect(table.querySelectorAll('.mu-cell-transform, .mu-drag-cell').length).toBe(0)
  })

  it('P1-3c: supports rectangular cell selection on Inkivaya td[data-table-row="0"] tables', () => {
    const { container, table } = buildTableDom([
      ['H1', 'H2'],
      ['A', 'B']
    ], { useThHeader: false, top: 100, left: 100 })
    const { host } = createStubHost('| H1 | H2 |\n| --- | --- |\n| A | B |\n')
    tableHandle = attachInkivayaTableTools({
      container,
      host,
      getEngine: () => createMockTableEngine([['H1', 'H2'], ['A', 'B']]),
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    const cells = table.querySelectorAll('td.mu-table-cell')
    cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 120, clientY: 112 }))
    cells[3].dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 300, clientY: 152 }))
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    expect(table.querySelectorAll('.mu-table-cell-selected').length).toBe(4)
  })

  it('P1-3d: prevents inline math wrapping inside table cells via inkivayaSurface.css', () => {
    const cssPath = resolve(process.cwd(), 'src/renderer/src/assets/styles/inkivayaSurface.css')
    const css = readFileSync(cssPath, 'utf8')
    expect(css).toMatch(/table\.mu-table[^{]*\.(?:katex|mu-math-inline)[^}]*white-space:\s*nowrap/s)
  })

  it('P2-6a: closes open image edit popup on container scroll', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const { host } = createStubHost('![alt](./demo.png)\n')
    imageHandle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false
    })

    expect(imageHandle.openImageEditTool({ src: './demo.png', rawMatch: '![alt](./demo.png)' })).toBe(true)
    expect(document.body.querySelector('.mu-image-selector')).not.toBeNull()
    container.dispatchEvent(new Event('scroll'))
    expect(document.body.querySelector('.mu-image-selector')).toBeNull()
  })

  it('P2-6b: registers only one capture keydown listener so Space preview fires once', () => {
    const container = document.createElement('div')
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.textContent = '![demo](data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E)'
    container.appendChild(p)
    document.body.appendChild(container)

    const containerAddSpy = vi.spyOn(container, 'addEventListener')
    const docAddSpy = vi.spyOn(document, 'addEventListener')
    const onPreviewImage = vi.fn()
    const { host } = createStubHost(`${p.textContent}\n`)
    imageHandle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false,
      onPreviewImage
    })

    const captureKeydownCount =
      containerAddSpy.mock.calls.filter((c) => c[0] === 'keydown' && c[2] === true).length +
      docAddSpy.mock.calls.filter((c) => c[0] === 'keydown' && c[2] === true).length
    expect(captureKeydownCount).toBe(1)

    const img = container.querySelector('img') as HTMLImageElement
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    container.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(onPreviewImage).toHaveBeenCalledTimes(1)
  })

  it('P2-6c: routes Inkivaya preview in editor.vue to openImageLightbox instead of SimpleImageViewer', () => {
    const editorPath = resolve(process.cwd(), 'src/renderer/src/components/editorWithTabs/editor.vue')
    const src = readFileSync(editorPath, 'utf8')
    const match = src.match(/const openInkivayaImagePreview = [\s\S]{0,400}/)
    expect(match).not.toBeNull()
    expect(match![0]).toContain('openImageLightbox(')
    expect(match![0]).not.toContain('new SimpleImageViewer')
    expect(src).toContain('onDropImageFiles')
  })

  it('P2: renders themed failed-image placeholder card hiding broken img icon and opening edit tool on click', () => {
    const container = document.createElement('div')
    container.className = 'editor-component'
    container.setAttribute('data-inkiva-kernel', 'inkivaya')
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.textContent = '![missing](./missing-shot.png)'
    container.appendChild(p)
    document.body.appendChild(container)

    const { host } = createStubHost('![missing](./missing-shot.png)\n')
    imageHandle = attachInkivayaImageTools({
      container,
      host,
      isReadOnly: () => false,
      getDirname: () => '/tmp/docs',
      isRemoteImageBlocked: () => false
    })

    const styleEl = document.getElementById('inkivaya-image-tools-style')
    const cssText = styleEl?.textContent ?? ''
    expect(cssText).toMatch(/\.mu-image-fail\s+\.mu-image-container\s+img\s*\{[^}]*display:\s*none/)
    // Explicit px font-size avoids inheriting font-size: 0 from legacy .mu-inline-image/.mu-image-container
    const failTextRule = cssText.match(/\.mu-image-fail-text\s*\{[^}]*\}/)?.[0] ?? ''
    expect(failTextRule).toMatch(/font-size:\s*13px/)
    expect(failTextRule).not.toMatch(/font-size:\s*[\d.]+em/)
    const remotePlaceholderRule = cssText.match(/\.mu-remote-image-placeholder\s*\{[^}]*\}/)?.[0] ?? ''
    expect(remotePlaceholderRule).toMatch(/font-size:\s*13px/)
    expect(remotePlaceholderRule).not.toMatch(/font-size:\s*[\d.]+em/)
    // Override legacy Muya 50px gray bar and ::before pseudo-element on failed images
    const failWrapperRule = cssText.match(/\.mu-inline-image\.mu-image-fail\s*\{[^}]*\}/)?.[0] ?? ''
    expect(failWrapperRule).toMatch(/height:\s*auto/)
    expect(failWrapperRule).toMatch(/min-height:\s*0/)
    expect(failWrapperRule).toMatch(/background:\s*transparent/)
    expect(cssText).toMatch(/\.mu-inline-image\.mu-image-fail::before\s*\{[^}]*content:\s*none/)

    const wrapper = container.querySelector('[data-inkivaya-image="true"]') as HTMLElement
    const img = wrapper.querySelector('img') as HTMLImageElement
    img.dispatchEvent(new Event('error'))
    expect(wrapper.classList.contains('mu-image-fail')).toBe(true)

    const failCard = wrapper.querySelector('.mu-image-fail-text') as HTMLElement | null
    expect(failCard).not.toBeNull()
    expect(failCard!.querySelector('svg')).not.toBeNull()
    expect(failCard!.textContent).toContain('./missing-shot.png')

    failCard!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const srcInput = document.body.querySelector('.mu-image-selector input.src') as HTMLInputElement | null
    expect(srcInput?.value).toBe('./missing-shot.png')
  })
})
