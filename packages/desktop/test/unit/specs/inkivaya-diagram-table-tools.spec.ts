// Standard jsdom environment (matches repository default vitest.config.ts)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  attachInkivayaDiagramTools,
  INKIVAYA_DIAGRAM_ZOOM_EVENT,
  type InkivayaDiagramToolsHandle
} from '../../../src/renderer/src/editor/inkivayaDiagramTools'
import {
  attachInkivayaFloatTools,
  type InkivayaFloatToolsHandle
} from '../../../src/renderer/src/editor/inkivayaFloatTools'
import {
  attachInkivayaTableTools,
  type InkivayaTableEngine,
  type InkivayaTableToolsHandle
} from '../../../src/renderer/src/editor/inkivayaTableTools'
import { registerDiagramLanguage } from '../../../src/renderer/src/editor/plugins/builtin/diagramNodeViewPlugin'
import { InkivayaHostAdapter } from '../../../src/renderer/src/editor/InkivayaHostAdapter'
import type { EditorHostPort } from '../../../src/renderer/src/editor/EditorHostPort'

const flushMicrotasks = async(turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

const createEditorContainer = (): HTMLElement => {
  const wrap = document.createElement('div')
  wrap.className = 'editor-component'
  wrap.setAttribute('data-inkiva-kernel', 'inkivaya')
  const container = document.createElement('div')
  container.className = 'mu-container'
  container.tabIndex = -1
  wrap.appendChild(container)
  document.body.appendChild(wrap)
  return container
}

const createMermaidBlock = (code = 'flowchart LR\n  A --> B', blockIndex = 0): HTMLElement => {
  const pre = document.createElement('pre')
  pre.className = 'mu-fenced-code mu-code-block'
  pre.setAttribute('data-code-lang', 'mermaid')
  pre.setAttribute('data-block-index', String(blockIndex))
  const body = document.createElement('code')
  body.className = 'mu-code'
  body.setAttribute('data-code-body', 'true')
  body.textContent = code
  pre.appendChild(body)
  return pre
}

const createStubHost = (initialMd: string) => {
  let md = initialMd
  const replaceBlockText = vi.fn((_blockIndex: number, text: string, _caretOffset?: number) => {
    md = text
    return true
  })
  const replaceContent = vi.fn((next: string) => {
    md = next
  })
  const host = {
    captureSnapshot: () => ({
      toMarkdownString: () => md,
      release: () => {}
    }),
    replaceContent,
    replaceBlockText,
    on: () => () => {}
  } as unknown as EditorHostPort & {
    replaceBlockText: ReturnType<typeof vi.fn>
    replaceContent: ReturnType<typeof vi.fn>
  }
  return {
    host,
    getMarkdown: () => md,
    replaceBlockText,
    replaceContent
  }
}

const mockRect = (el: Element, left: number, top: number, width: number, height: number): void => {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      x: left,
      y: top,
      toJSON: () => ({})
    })
  })
}

const buildResizableTableDom = (container: HTMLElement): { table: HTMLTableElement; cells: HTMLElement[] } => {
  const table = document.createElement('table')
  table.className = 'mu-table'
  table.setAttribute('data-block-index', '0')
  const tbody = document.createElement('tbody')
  const rows = [
    ['H1', 'H2', 'H3'],
    ['A1', 'A2', 'A3']
  ]
  const allCells: HTMLElement[] = []
  rows.forEach((cols, r) => {
    const tr = document.createElement('tr')
    cols.forEach((text, c) => {
      const cell = document.createElement(r === 0 ? 'th' : 'td')
      cell.className = 'mu-table-cell'
      cell.setAttribute('data-table-row', String(r))
      cell.setAttribute('data-table-col', String(c))
      const inner = document.createElement('div')
      inner.className = 'mu-table-cell-content'
      inner.textContent = text
      cell.appendChild(inner)
      mockRect(cell, 100 + c * 120, 100 + r * 36, 120, 36)
      tr.appendChild(cell)
      allCells.push(cell)
    })
    tbody.appendChild(tr)
  })
  table.appendChild(tbody)
  mockRect(table, 100, 100, 360, 72)
  container.appendChild(table)
  return { table, cells: allCells }
}

const createMockTableEngine = (): InkivayaTableEngine => ({
  getTableInfo: () => ({
    startIndex: 0,
    endIndex: 0,
    rows: 2,
    cols: 3,
    alignments: [null, null, null],
    cells: [
      ['H1', 'H2', 'H3'],
      ['A1', 'A2', 'A3']
    ],
    activeCell: { row: 0, col: 0 }
  }),
  insertTableRow: () => true,
  deleteTableRow: () => true,
  insertTableColumn: () => true,
  deleteTableColumn: () => true,
  setTableColumnAlignment: () => true,
  deleteTable: () => true
})

describe('Group D: Inkivaya diagram preview toolbar (previewToolBar)', () => {
  let diagramHandle: InkivayaDiagramToolsHandle | null = null

  beforeEach(() => {
    document.body.textContent = ''
    document.head.querySelector('#inkivaya-diagram-tools-style')?.remove()
  })

  afterEach(() => {
    diagramHandle?.dispose()
    diagramHandle = null
    document.body.textContent = ''
    vi.restoreAllMocks()
  })

  it('mounts resting-hidden .mu-diagram-toolbar with chrome markers and keeps it clear of .mu-code-header', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  A --> B', 2)
    container.appendChild(block)

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100"/></svg>'
    })
    await flushMicrotasks()

    const toolbar = block.querySelector('.mu-diagram-toolbar') as HTMLElement | null
    expect(toolbar).not.toBeNull()
    expect(toolbar?.getAttribute('role')).toBe('toolbar')
    expect(toolbar?.getAttribute('data-inkiva-ui-chrome')).toBe('true')
    expect(toolbar?.getAttribute('data-inkiva-print-hide')).toBe('true')

    const styleText = document.head.querySelector('#inkivaya-diagram-tools-style')?.textContent ?? ''
    expect(styleText).toMatch(/\.mu-diagram-toolbar[\s\S]*?opacity:\s*0;/)
    expect(styleText).toMatch(/\.mu-diagram-editing\s*>\s*\.mu-diagram-toolbar[\s\S]*?display:\s*none;/)
    expect(styleText).not.toMatch(/\.mu-diagram-editing\s*>\s*\.mu-diagram-toolbar[\s\S]*?top:\s*42px;/)
    expect(container.getAttribute('data-diagram-renderer')).toBe('active')
    diagramHandle.dispose()
    diagramHandle = null
    expect(container.getAttribute('data-diagram-renderer')).toBeNull()
  })

  it('preserves mu-diagram-editing across virtual detach and remount for the same data-block-id', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('sequenceDiagram\n  A->>B: hi', 2)
    block.setAttribute('data-block-id', '42')
    container.appendChild(block)

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100"/></svg>'
    })
    await flushMicrotasks()

    diagramHandle.enterEditMode?.(block)
    expect(block.classList.contains('mu-diagram-editing')).toBe(true)

    // Simulate virtual scroll eviction + remount with a fresh <pre data-block-id="42">
    block.remove()
    const remounted = createMermaidBlock('sequenceDiagram\n  A->>B: hi', 2)
    remounted.setAttribute('data-block-id', '42')
    container.appendChild(remounted)
    await flushMicrotasks()

    expect(remounted.classList.contains('mu-diagram-editing')).toBe(true)
    expect(remounted.classList.contains('mu-diagram-preview-only')).toBe(false)

    // Explicit exit clears persisted edit state so a subsequent remount stays preview-only
    diagramHandle.exitEditMode?.(remounted)
    expect(remounted.classList.contains('mu-diagram-editing')).toBe(false)
    remounted.remove()
    const remountedAfterExit = createMermaidBlock('sequenceDiagram\n  A->>B: hi', 2)
    remountedAfterExit.setAttribute('data-block-id', '42')
    container.appendChild(remountedAfterExit)
    await flushMicrotasks()

    expect(remountedAfterExit.classList.contains('mu-diagram-editing')).toBe(false)
    expect(remountedAfterExit.classList.contains('mu-diagram-preview-only')).toBe(true)
  })

  it('clears editingBlockId and pending click timer on resetEditState() so a new tab with the same data-block-id does not inherit edit mode', async() => {
    const container = createEditorContainer()
    const blockA = createMermaidBlock('flowchart LR\n  A --> B', 2)
    blockA.setAttribute('data-block-id', '3')
    container.appendChild(blockA)

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100"/></svg>'
    })
    await flushMicrotasks()

    diagramHandle.enterEditMode?.(blockA)
    expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)

    // Plain refresh() (e.g. theme / PlantUML server change) preserves editing state
    diagramHandle.refresh()
    await flushMicrotasks()
    expect(blockA.classList.contains('mu-diagram-editing')).toBe(true)

    // Simulate switching to Tab B whose document also assigns data-block-id="3"
    expect(typeof diagramHandle.resetEditState).toBe('function')
    blockA.remove()
    diagramHandle.resetEditState?.()
    const blockB = createMermaidBlock('sequenceDiagram\n  X->>Y: tab b', 2)
    blockB.setAttribute('data-block-id', '3')
    container.appendChild(blockB)
    diagramHandle.refresh()
    await flushMicrotasks()

    expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
    expect(blockB.classList.contains('mu-diagram-preview-only')).toBe(true)

    // Verify an attached editing block also drops mu-diagram-editing on resetEditState()
    diagramHandle.enterEditMode?.(blockB)
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(true)
    diagramHandle.resetEditState?.()
    expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
    expect(blockB.classList.contains('mu-diagram-preview-only')).toBe(true)

    // Verify pending click-to-edit timer is cancelled by resetEditState()
    vi.useFakeTimers()
    try {
      const previewB = blockB.querySelector('.mu-diagram-preview') as HTMLElement | null
      expect(previewB).not.toBeNull()
      previewB?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      diagramHandle.resetEditState?.()
      vi.advanceTimersByTime(500)
      expect(blockB.classList.contains('mu-diagram-editing')).toBe(false)
    } finally {
      vi.useRealTimers()
    }

    // Verify editor.vue resets diagram edit state once on both handleFileChange paths
    // (before tab detach/attach and before same-tab reload/content replace),
    // while keeping theme / PlantUML server watchers untouched.
    const editorSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    const switchBranch = editorSrc.match(/if \(switchingTab && id\) \{[\s\S]*?return\r?\n\s*\}/)?.[0] ?? ''
    const switchResetCalls = switchBranch.match(/inkivayaDiagramTools\?\.resetEditState\?\.\(\)/g) ?? []
    expect(switchResetCalls).toHaveLength(1)
    expect(switchBranch.indexOf('inkivayaDiagramTools?.resetEditState?.()')).toBeLessThan(
      switchBranch.indexOf('host.attachTab(')
    )
    const reloadBranch = editorSrc.match(/if \(!\(isHostSourceModeHandoff && sourceEdited === false\) && typeof newMarkdown === 'string'\) \{[\s\S]*?if \(isHostSourceModeHandoff\) \{/)?.[0] ?? ''
    const reloadResetCalls = reloadBranch.match(/inkivayaDiagramTools\?\.resetEditState\?\.\(\)/g) ?? []
    expect(reloadResetCalls).toHaveLength(1)
    const reloadApplyIdx = reloadBranch.search(/applyHostMarkdown\(\s*host,\s*null,\s*newMarkdown\b/)
    expect(reloadApplyIdx).toBeGreaterThan(-1)
    expect(reloadBranch.indexOf('inkivayaDiagramTools?.resetEditState?.()')).toBeLessThan(
      reloadApplyIdx
    )
    const themeWatch = editorSrc.match(/watch\(theme,[\s\S]*?\r?\n\}\)/)?.[0] ?? ''
    expect(themeWatch).toContain('inkivayaDiagramTools?.refresh()')
    expect(themeWatch).not.toContain('resetEditState')
    const plantumlWatch = editorSrc.match(/preferencesStore\.plantumlServer,[\s\S]*?\r?\n\)/)?.[0] ?? ''
    expect(plantumlWatch).toContain('inkivayaDiagramTools?.refresh()')
    expect(plantumlWatch).not.toContain('resetEditState')
  })

  it('mounts toolbar on dynamically registered extension diagram blocks without fake renderers', async() => {
    const unregister = registerDiagramLanguage('d2-ext-test')
    try {
      const container = createEditorContainer()
      const block = document.createElement('pre')
      block.className = 'mu-fenced-code mu-code-block mu-diagram-block mu-diagram-preview-only'
      block.setAttribute('data-code-lang', 'd2-ext-test')
      block.setAttribute('data-block-index', '1')
      const body = document.createElement('code')
      body.className = 'mu-code'
      body.setAttribute('data-code-body', 'true')
      body.textContent = 'a -> b'
      const preview = document.createElement('div')
      preview.className = 'mu-diagram-preview'
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 100 60')
      preview.appendChild(svg)
      block.append(body, preview)
      container.appendChild(block)

      diagramHandle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid: async() => ''
      })
      await flushMicrotasks()

      expect(block.querySelector('.mu-diagram-toolbar')).not.toBeNull()
    } finally {
      unregister()
    }
  })

  it('supports edit, copy, zoom/reset, fullscreen lightbox (with Esc close), export error toast, and delete', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  Start --> End', 4)
    container.appendChild(block)

    const onRequestFocusBlock = vi.fn()
    const onDeleteBlock = vi.fn(() => true)
    const onNotify = vi.fn()
    const onExportDiagram = vi.fn(async() => {
      throw new Error('disk full')
    })
    const writeText = vi.fn(async() => {})
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const zoomEvents: CustomEvent[] = []
    container.addEventListener(INKIVAYA_DIAGRAM_ZOOM_EVENT, (ev) => zoomEvents.push(ev as CustomEvent))

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 90" width="180" height="90"><rect width="180" height="90"/></svg>',
      onRequestFocusBlock,
      onDeleteBlock,
      onNotify,
      onExportDiagram
    })
    await flushMicrotasks()

    const toolbar = block.querySelector('.mu-diagram-toolbar') as HTMLElement
    expect(toolbar).not.toBeNull()

    // Copy source
    const copyBtn = toolbar.querySelector('[data-action="copy"]') as HTMLButtonElement
    copyBtn.click()
    await flushMicrotasks()
    expect(writeText).toHaveBeenCalledWith('flowchart LR\n  Start --> End')
    expect(copyBtn.classList.contains('is-copied')).toBe(true)

    // Zoom in / out / reset with live percentage readout
    const pct = toolbar.querySelector('[data-role="zoom-percent"]') as HTMLElement
    const zoomInBtn = toolbar.querySelector('[data-action="zoom-in"]') as HTMLButtonElement
    const zoomOutBtn = toolbar.querySelector('[data-action="zoom-out"]') as HTMLButtonElement
    const zoomResetBtn = toolbar.querySelector('[data-action="zoom-reset"]') as HTMLButtonElement
    expect(pct.textContent).toBe('100%')
    zoomInBtn.click()
    expect(pct.textContent).toBe('125%')
    const svg = block.querySelector('.mu-diagram-preview svg') as SVGElement
    expect(svg.style.transform).toBe('scale(1.25)')
    zoomOutBtn.click()
    zoomOutBtn.click()
    expect(pct.textContent).toBe('75%')
    zoomResetBtn.click()
    expect(pct.textContent).toBe('100%')
    expect(svg.style.transform).toBe('')

    // Fullscreen fallback modal (no onDiagramZoom supplied) + Escape close
    const fullscreenBtn = toolbar.querySelector('[data-action="fullscreen"]') as HTMLButtonElement
    fullscreenBtn.click()
    expect(zoomEvents).toHaveLength(1)
    const lightbox = document.body.querySelector('.mu-diagram-lightbox') as HTMLElement | null
    expect(lightbox).not.toBeNull()
    expect(lightbox?.getAttribute('data-inkiva-ui-chrome')).toBe('true')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.body.querySelector('.mu-diagram-lightbox')).toBeNull()

    // Export failure -> toast & preserves original SVG block
    const exportSvgBtn = toolbar.querySelector('[data-action="export-svg"]') as HTMLButtonElement
    exportSvgBtn.click()
    await flushMicrotasks()
    expect(onExportDiagram).toHaveBeenCalledWith(expect.objectContaining({ format: 'svg', lang: 'mermaid' }))
    expect(onNotify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
    expect(document.body.querySelector('.mu-diagram-toast')?.getAttribute('data-inkiva-ui-chrome')).toBe('true')
    expect(block.querySelector('.mu-diagram-preview svg')).not.toBeNull()

    // Edit source
    const editBtn = toolbar.querySelector('[data-action="edit"]') as HTMLButtonElement
    editBtn.click()
    expect(block.classList.contains('mu-diagram-editing')).toBe(true)
    expect(onRequestFocusBlock).toHaveBeenCalledWith(4)

    // Delete block
    const deleteBtn = toolbar.querySelector('[data-action="delete"]') as HTMLButtonElement
    deleteBtn.click()
    expect(onDeleteBlock).toHaveBeenCalledWith(block, 4)

    // Cleanup on dispose
    diagramHandle.dispose()
    expect(block.querySelector('.mu-diagram-toolbar')).toBeNull()
    expect(document.body.querySelector('.mu-diagram-toast')).toBeNull()
  })

  it('hides edit and delete actions in read-only mode while preserving read-only browse actions', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  A --> B', 0)
    container.appendChild(block)

    diagramHandle = attachInkivayaDiagramTools({
      container,
      isReadOnly: () => true,
      getPlantumlServer: () => 'https://www.plantuml.com/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><rect width="100" height="50"/></svg>'
    })
    await flushMicrotasks()

    const toolbar = block.querySelector('.mu-diagram-toolbar') as HTMLElement
    expect(toolbar).not.toBeNull()
    expect((toolbar.querySelector('[data-action="edit"]') as HTMLElement).hidden).toBe(true)
    expect((toolbar.querySelector('[data-action="delete"]') as HTMLElement).hidden).toBe(true)
    expect((toolbar.querySelector('[data-action="copy"]') as HTMLElement).hidden).toBe(false)
    expect((toolbar.querySelector('[data-action="zoom-in"]') as HTMLElement).hidden).toBe(false)
    expect((toolbar.querySelector('[data-action="fullscreen"]') as HTMLElement).hidden).toBe(false)
    expect((toolbar.querySelector('[data-action="export-svg"]') as HTMLElement).hidden).toBe(false)
    expect((toolbar.querySelector('[data-action="export-png"]') as HTMLElement).hidden).toBe(false)
  })
})

describe('Group E: Table chessboard insert (tableChessboard) and column width resize (tableDragBar)', () => {
  let floatHandle: InkivayaFloatToolsHandle | null = null
  let tableHandle: InkivayaTableToolsHandle | null = null

  beforeEach(() => {
    document.body.textContent = ''
  })

  afterEach(() => {
    floatHandle?.dispose()
    floatHandle = null
    tableHandle?.dispose()
    tableHandle = null
    document.body.textContent = ''
    vi.restoreAllMocks()
  })

  it('opens 10x10 table chessboard from / menu, previews hover dimensions, and inserts standard GFM table on click', () => {
    const container = createEditorContainer()
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.setAttribute('data-block-index', '0')
    p.textContent = '/table'
    mockRect(p, 40, 80, 300, 24)
    container.appendChild(p)

    const { host, replaceBlockText, getMarkdown } = createStubHost('/table')
    const fakeSel = {
      rangeCount: 1,
      isCollapsed: true,
      anchorNode: p.firstChild,
      anchorOffset: 6,
      getRangeAt: () => ({
        startContainer: p.firstChild,
        startOffset: 6,
        endContainer: p.firstChild,
        endOffset: 6,
        collapsed: true,
        getBoundingClientRect: () => ({ left: 80, top: 80, right: 80, bottom: 100, width: 0, height: 20 })
      })
    }
    vi.spyOn(document, 'getSelection').mockReturnValue(fakeSel as unknown as Selection)

    floatHandle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })

    // Trigger / menu
    p.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', bubbles: true }))
    const tableItem = document.body.querySelector('.mu-quick-insert-popover [data-label="table"]') as HTMLButtonElement | null
    expect(tableItem).not.toBeNull()
    tableItem!.click()

    const chessboard = document.body.querySelector('.mu-table-chessboard') as HTMLElement | null
    expect(chessboard).not.toBeNull()
    expect(chessboard?.getAttribute('data-inkiva-ui-chrome')).toBe('true')
    expect(chessboard?.getAttribute('data-inkiva-print-hide')).toBe('true')
    expect(chessboard?.querySelectorAll('[role="gridcell"]').length).toBe(100)

    // Hover 3x4 highlights 12 cells and updates label
    const cell34 = chessboard!.querySelector('[data-row="3"][data-col="4"]') as HTMLElement
    cell34.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    expect(chessboard!.querySelector('.mu-table-chessboard-label')?.textContent).toBe('3 × 4')
    expect(chessboard!.querySelectorAll('[role="gridcell"].is-active').length).toBe(12)

    // Click inserts 3-row x 4-col standard GFM table
    cell34.click()
    expect(document.body.querySelector('.mu-table-chessboard')).toBeNull()
    expect(replaceBlockText).toHaveBeenCalledTimes(1)
    const lines = getMarkdown().split('\n')
    expect(lines).toHaveLength(4) // header + delimiter + 2 body rows = 3 data rows
    expect(lines[0]).toBe('|   |   |   |   |')
    expect(lines[1]).toBe('| --- | --- | --- | --- |')
  })

  it('supports keyboard navigation (Arrow keys, Enter, Escape) and clamps chessboard at 10x10', () => {
    const container = createEditorContainer()
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.setAttribute('data-block-index', '0')
    p.textContent = '/table'
    mockRect(p, 40, 80, 300, 24)
    container.appendChild(p)

    const { host, replaceBlockText, getMarkdown } = createStubHost('/table')
    const fakeSel = {
      rangeCount: 1,
      isCollapsed: true,
      anchorNode: p.firstChild,
      anchorOffset: 6,
      getRangeAt: () => ({
        startContainer: p.firstChild,
        startOffset: 6,
        endContainer: p.firstChild,
        endOffset: 6,
        collapsed: true,
        getBoundingClientRect: () => ({ left: 80, top: 80, right: 80, bottom: 100, width: 0, height: 20 })
      })
    }
    vi.spyOn(document, 'getSelection').mockReturnValue(fakeSel as unknown as Selection)

    floatHandle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })

    // First test Escape closes without mutating
    p.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', bubbles: true }))
    ;(document.body.querySelector('.mu-quick-insert-popover [data-label="table"]') as HTMLButtonElement).click()
    const board1 = document.body.querySelector('.mu-table-chessboard') as HTMLElement
    expect(board1.querySelector('.mu-table-chessboard-label')?.textContent).toBe('1 × 1')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.body.querySelector('.mu-table-chessboard')).toBeNull()
    expect(replaceBlockText).not.toHaveBeenCalled()

    // Reopen and navigate with arrows -> clamp check -> Enter
    p.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', bubbles: true }))
    ;(document.body.querySelector('.mu-quick-insert-popover [data-label="table"]') as HTMLButtonElement).click()
    const board2 = document.body.querySelector('.mu-table-chessboard') as HTMLElement
    for (let i = 0; i < 12; i++) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(board2.querySelector('.mu-table-chessboard-label')?.textContent).toBe('2 × 10')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(replaceBlockText).toHaveBeenCalledTimes(1)
    expect(getMarkdown().split('\n')[1].split('|').length - 2).toBe(10)
  })

  it('supports header column resize bar with col-resize cursor, min-width >= 48px, live badge, hides props toolbar during drag, and dblclick reset', () => {
    const container = createEditorContainer()
    const { table } = buildResizableTableDom(container)
    const { host } = createStubHost('| H1 | H2 | H3 |\n| --- | --- | --- |\n| A1 | A2 | A3 |')

    tableHandle = attachInkivayaTableTools({
      container,
      host,
      getEngine: createMockTableEngine,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    // First reveal properties toolbar above table
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 102, bubbles: true }))
    const propToolbar = document.body.querySelector('.mu-table-column-tools-container') as HTMLElement | null
    expect(propToolbar).not.toBeNull()
    expect(propToolbar?.style.opacity).toBe('1')

    // Hover internal divider between col 0 and col 1 (x = 100 + 120 = 220)
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, clientY: 118, bubbles: true }))
    const colBar = document.body.querySelector('.mu-table-drag-bar[data-drag="col-resize"]') as HTMLElement | null
    expect(colBar).not.toBeNull()
    expect(colBar?.style.display).toBe('block')
    expect(colBar?.style.cursor).toBe('col-resize')
    expect(colBar?.getAttribute('data-inkiva-ui-chrome')).toBe('true')
    expect(colBar?.getAttribute('data-inkiva-print-hide')).toBe('true')

    // Start dragging wider (+40px => 160px), props toolbar must hide during drag
    colBar!.dispatchEvent(new MouseEvent('mousedown', { clientX: 220, clientY: 118, bubbles: true }))
    expect(propToolbar?.style.opacity).toBe('0')
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 260, clientY: 118, bubbles: true }))
    const cols = table.querySelectorAll('colgroup col')
    expect(cols.length).toBe(3)
    expect((cols[0] as HTMLElement).style.width).toBe('160px')
    expect(table.style.tableLayout).toBe('fixed')
    const badge = document.body.querySelector('.mu-table-col-resize-badge') as HTMLElement | null
    expect(badge?.textContent).toContain('160px')

    // Drag way left (-200px) -> clamped to minimum 48px
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 118, bubbles: true }))
    expect((cols[0] as HTMLElement).style.width).toBe('48px')
    expect(badge?.textContent).toContain('48px')

    // Release hides badge
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 20, clientY: 118, bubbles: true }))
    expect(document.body.querySelector('.mu-table-col-resize-badge')?.getAttribute('data-visible')).toBe('false')

    // Double-click resets explicit column width back to auto
    colBar!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(table.style.tableLayout).toBe('')
    expect(table.querySelector('colgroup')).toBeNull()

    // Dispose cleans up bar & badge
    tableHandle.dispose()
    expect(document.body.querySelector('.mu-table-drag-bar[data-drag="col-resize"]')).toBeNull()
    expect(document.body.querySelector('.mu-table-col-resize-badge')).toBeNull()
  })

  it('blocks column resize bar in read-only mode', () => {
    const container = createEditorContainer()
    buildResizableTableDom(container)
    const { host } = createStubHost('| H1 | H2 | H3 |\n| --- | --- | --- |\n| A1 | A2 | A3 |')

    tableHandle = attachInkivayaTableTools({
      container,
      host,
      getEngine: createMockTableEngine,
      isReadOnly: () => true,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, clientY: 118, bubbles: true }))
    expect(document.body.querySelector('.mu-table-drag-bar[data-drag="col-resize"]')).toBeNull()
  })

  it('releases column resize drag and hides badge on pointercancel and window blur', () => {
    const container = createEditorContainer()
    const { table } = buildResizableTableDom(container)
    const { host } = createStubHost('| H1 | H2 | H3 |\n| --- | --- | --- |\n| A1 | A2 | A3 |')

    tableHandle = attachInkivayaTableTools({
      container,
      host,
      getEngine: createMockTableEngine,
      isReadOnly: () => false,
      confirmTableOverwrite: vi.fn(async() => true)
    })

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, clientY: 118, bubbles: true }))
    const colBar = document.body.querySelector('.mu-table-drag-bar[data-drag="col-resize"]') as HTMLElement | null
    expect(colBar).not.toBeNull()

    // Case 1: pointercancel ends drag
    colBar!.dispatchEvent(new MouseEvent('mousedown', { clientX: 220, clientY: 118, bubbles: true }))
    expect(document.body.querySelector('.mu-table-col-resize-badge')?.getAttribute('data-visible')).toBe('true')
    document.dispatchEvent(new Event('pointercancel', { bubbles: true }))
    expect(document.body.querySelector('.mu-table-col-resize-badge')?.getAttribute('data-visible')).toBe('false')
    // Further mousemove must not mutate column width after pointercancel
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 340, clientY: 118, bubbles: true }))
    expect(table.querySelector('colgroup')).toBeNull()

    // Case 2: window blur ends drag
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, clientY: 118, bubbles: true }))
    colBar!.dispatchEvent(new MouseEvent('mousedown', { clientX: 220, clientY: 118, bubbles: true }))
    expect(document.body.querySelector('.mu-table-col-resize-badge')?.getAttribute('data-visible')).toBe('true')
    window.dispatchEvent(new Event('blur'))
    expect(document.body.querySelector('.mu-table-col-resize-badge')?.getAttribute('data-visible')).toBe('false')
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 340, clientY: 118, bubbles: true }))
    expect(table.querySelector('colgroup')).toBeNull()
  })
})

describe('Regression guards: dynamic lang switch & modal Escape isolation', () => {
  let diagramHandle: InkivayaDiagramToolsHandle | null = null
  let floatHandle: InkivayaFloatToolsHandle | null = null

  afterEach(() => {
    diagramHandle?.dispose()
    diagramHandle = null
    floatHandle?.dispose()
    floatHandle = null
    document.body.innerHTML = ''
  })

  it('keeps dynamically registered diagram language active on data-code-lang switch', async() => {
    const unregister = registerDiagramLanguage('graphviz-dyn-switch')
    const container = createEditorContainer()
    const block = createMermaidBlock('digraph G { A -> B }', 0)
    block.setAttribute('data-code-lang', 'javascript')
    container.appendChild(block)

    const renderMermaid = vi.fn(async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>')
    try {
      diagramHandle = attachInkivayaDiagramTools({
        container,
        getPlantumlServer: () => 'https://example.invalid/plantuml',
        getMermaidTheme: () => 'default',
        renderMermaid
      })
      await flushMicrotasks()
      block.setAttribute('data-code-lang', 'graphviz-dyn-switch')
      diagramHandle.handleLanguageChanged?.(block, 'graphviz-dyn-switch', 'javascript')
      await flushMicrotasks()
      expect(block.classList.contains('mu-diagram-block')).toBe(true)
      expect(block.classList.contains('mu-diagram-editing')).toBe(true)
      expect(renderMermaid).not.toHaveBeenCalled()

      block.setAttribute('data-code-lang', 'javascript')
      diagramHandle.handleLanguageChanged?.(block, 'javascript', 'graphviz-dyn-switch')
      expect(block.classList.contains('mu-diagram-block')).toBe(false)
      expect(block.classList.contains('mu-diagram-editing')).toBe(false)
    } finally {
      unregister()
    }
  })

  it('does not swallow Escape or pop inline format bar while focus is inside .ag-link-completion-dialog', () => {
    vi.useFakeTimers()
    try {
      const container = createEditorContainer()
      const p = document.createElement('p')
      p.className = 'mu-paragraph'
      p.setAttribute('data-block-index', '0')
      p.textContent = 'Guide'
      container.appendChild(p)

      const mockEngine = {
        getSelection: () => ({
          anchor: { blockIndex: 0, utf16Offset: 0 },
          focus: { blockIndex: 0, utf16Offset: 5 },
          isCollapsed: false
        }),
        getSelectionMapper: () => ({
          docPositionToGlobal: (pos: { blockIndex: number; utf16Offset: number }) => pos.utf16Offset,
          globalToDocPosition: (offset: number) => ({ blockIndex: 0, utf16Offset: offset })
        }),
        getBlockKind: () => 'paragraph'
      }
      const { host } = createStubHost('Guide')
      ;(host as unknown as { getInkivayaEditor: () => typeof mockEngine }).getInkivayaEditor = () => mockEngine

      floatHandle = attachInkivayaFloatTools({
        container,
        host,
        isReadOnly: () => false
      })

      // Step 1: selecting text triggers delayed inline format bar (Shift+End)
      p.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', shiftKey: true, bubbles: true }))
      vi.advanceTimersByTime(150)
      expect(document.body.querySelector('.mu-inline-format-bar')).not.toBeNull()

      // Step 2: Ctrl+K opens .ag-link-completion-dialog and focuses its input
      const dialog = document.createElement('div')
      dialog.className = 'el-dialog ag-link-completion-dialog'
      const input = document.createElement('input')
      input.className = 'ag-link-completion-input'
      dialog.appendChild(input)
      document.body.appendChild(dialog)
      input.focus()

      // Pressing Escape inside the dialog must NOT be prevented or stopped by inkivayaFloatTools
      let inputReceivedEscape = false
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') inputReceivedEscape = true
      })
      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      input.dispatchEvent(escEvent)
      expect(inputReceivedEscape).toBe(true)
      expect(escEvent.defaultPrevented).toBe(false)

      // Delayed Shift+End timer firing while dialog input is focused must NOT re-open inline format bar
      floatHandle.dispose()
      document.body.querySelector('.mu-inline-format-bar')?.remove()
      floatHandle = attachInkivayaFloatTools({
        container,
        host,
        isReadOnly: () => false
      })
      p.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', shiftKey: true, bubbles: true }))
      input.focus()
      vi.advanceTimersByTime(200)
      expect(document.body.querySelector('.mu-inline-format-bar')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Print/PDF hide rules for Group D & E overlays', () => {
  it('hides diagram toolbar/toast/lightbox and table chessboard/resize overlays in @media print', () => {
    const pdfSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/util/pdf.ts'),
      'utf8'
    )
    expect(pdfSrc).toContain('.markdown-body .mu-diagram-toolbar')
    expect(pdfSrc).toContain('.markdown-body .mu-diagram-toast')
    expect(pdfSrc).toContain('.markdown-body .mu-diagram-lightbox')
    expect(pdfSrc).toContain('.markdown-body .mu-table-chessboard')
    expect(pdfSrc).toContain('.markdown-body .mu-table-drag-bar')
    expect(pdfSrc).toContain('.markdown-body .mu-table-col-resize-badge')
    expect(pdfSrc).toContain('.markdown-body [data-inkiva-ui-chrome="true"]')
  })
})

describe('Visual audit regressions (P0-1, P0-2, P1-2, P1-3)', () => {
  let diagramHandle: InkivayaDiagramToolsHandle | null = null
  let floatHandle: InkivayaFloatToolsHandle | null = null
  let adapter: InkivayaHostAdapter | null = null

  beforeEach(() => {
    document.body.textContent = ''
    document.head.querySelector('#inkivaya-diagram-tools-style')?.remove()
    document.documentElement.setAttribute('data-inkiva-appearance', 'light')
  })

  afterEach(() => {
    diagramHandle?.dispose()
    diagramHandle = null
    floatHandle?.dispose()
    floatHandle = null
    adapter?.destroy()
    adapter = null
    document.body.textContent = ''
    document.documentElement.removeAttribute('data-inkiva-appearance')
    vi.restoreAllMocks()
  })

  it('P0-1: declares position: fixed and width: max-content for .mu-table-chessboard and left-aligns it to the caret', () => {
    const floatCss = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/assets/styles/inkivayaFloatTools.css'),
      'utf8'
    )
    expect(floatCss).toMatch(/\.mu-float-wrapper\.mu-table-chessboard[^{]*\{[^}]*position:\s*fixed;/)
    expect(floatCss).toMatch(/\.mu-float-wrapper\.mu-table-chessboard\s*\{[^}]*width:\s*max-content;/)

    const container = createEditorContainer()
    const p = document.createElement('p')
    p.className = 'mu-paragraph'
    p.setAttribute('data-block-index', '0')
    p.textContent = '/table'
    mockRect(p, 240, 120, 800, 24)
    container.appendChild(p)

    const { host } = createStubHost('/table')
    vi.spyOn(document, 'getSelection').mockReturnValue({
      rangeCount: 1,
      isCollapsed: true,
      anchorNode: p.firstChild,
      anchorOffset: 6,
      getRangeAt: () => ({
        startContainer: p.firstChild,
        startOffset: 6,
        endContainer: p.firstChild,
        endOffset: 6,
        collapsed: true,
        getBoundingClientRect: () => ({ left: 260, top: 120, right: 260, bottom: 140, width: 0, height: 20 })
      })
    } as unknown as Selection)

    floatHandle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })
    p.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', bubbles: true }))
    ;(document.body.querySelector('.mu-quick-insert-popover [data-label="table"]') as HTMLButtonElement).click()
    const board = document.body.querySelector('.mu-table-chessboard') as HTMLElement
    expect(board).not.toBeNull()
    expect(Number.parseFloat(board.style.left)).toBe(260)
  })

  it('P0-2: prevents double lightbox when host handles diagram-zoom and closes fallback lightbox on captured Escape', async() => {
    const container = createEditorContainer()
    adapter = new InkivayaHostAdapter()
    adapter.mount(container, '```mermaid\nflowchart LR\n  A --> B\n```\n', { readOnly: false })
    const hostZoom = vi.fn()
    adapter.on('diagram-zoom', hostZoom)

    let block = container.querySelector('pre.mu-fenced-code') as HTMLElement | null
    if (!block) {
      block = createMermaidBlock('flowchart LR\n  A --> B', 0)
      container.appendChild(block)
    }
    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://example.invalid/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100"/></svg>'
    })
    await flushMicrotasks()

    const fullscreenBtn = block.querySelector('.mu-diagram-toolbar [data-action="fullscreen"]') as HTMLButtonElement
    expect(fullscreenBtn).not.toBeNull()
    fullscreenBtn.click()
    expect(hostZoom).toHaveBeenCalledTimes(1)
    expect(document.body.querySelector('.mu-diagram-lightbox')).toBeNull()

    // Fallback lightbox closes on Escape even when target prevents default
    const soloContainer = createEditorContainer()
    const soloBlock = createMermaidBlock('flowchart LR\n  X --> Y', 0)
    soloContainer.appendChild(soloBlock)
    const soloHandle = attachInkivayaDiagramTools({
      container: soloContainer,
      getPlantumlServer: () => 'https://example.invalid/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100"/></svg>'
    })
    await flushMicrotasks()
    try {
      const fbBtn = soloBlock.querySelector('.mu-diagram-toolbar [data-action="fullscreen"]') as HTMLButtonElement
      fbBtn.click()
      expect(document.body.querySelector('.mu-diagram-lightbox')).not.toBeNull()

      const blocker = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') ev.preventDefault()
      }
      soloContainer.addEventListener('keydown', blocker)
      try {
        soloContainer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        expect(document.body.querySelector('.mu-diagram-lightbox')).toBeNull()
      } finally {
        soloContainer.removeEventListener('keydown', blocker)
      }
    } finally {
      soloHandle.dispose()
    }

    const styleText = document.head.querySelector('#inkivaya-diagram-tools-style')?.textContent ?? ''
    expect(styleText).toMatch(/\.mu-diagram-lightbox-panel\s*\{[^}]*padding:\s*36px 28px 24px;/)
    expect(styleText).toMatch(/\.mu-diagram-lightbox-panel\s*\{[^}]*box-sizing:\s*border-box;/)
  })

  it('P1-2: re-renders Mermaid diagrams when data-inkiva-appearance changes and editor.vue refreshes on theme watch', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  A --> B', 0)
    container.appendChild(block)

    let appearance: 'light' | 'dark' = 'dark'
    document.documentElement.setAttribute('data-inkiva-appearance', appearance)
    const renderMermaid = vi.fn(async(_code: string, theme: 'default' | 'dark') =>
      `<svg xmlns="http://www.w3.org/2000/svg" data-theme="${theme}" viewBox="0 0 100 50"></svg>`
    )

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://example.invalid/plantuml',
      getMermaidTheme: () => (appearance === 'dark' ? 'dark' : 'default'),
      renderMermaid
    })
    await flushMicrotasks()
    expect(block.querySelector('.mu-diagram-preview svg')?.getAttribute('data-theme')).toBe('dark')

    appearance = 'light'
    document.documentElement.setAttribute('data-inkiva-appearance', 'light')
    await new Promise((resolve) => setTimeout(resolve, 20))
    await flushMicrotasks()
    expect(block.querySelector('.mu-diagram-preview svg')?.getAttribute('data-theme')).toBe('default')

    const editorSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorSrc).toMatch(/watch\(theme,\s*\(value,\s*oldValue\)\s*=>\s*\{[\s\S]*?inkivayaDiagramTools\?\.refresh\(\)/)
  })

  it('P1-3: adds language picker capsule, button spacing/divider, preview top safe zone, and dark border to diagram toolbar', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  A --> B', 0)
    container.appendChild(block)

    const onOpenLanguagePicker = vi.fn()
    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://example.invalid/plantuml',
      getMermaidTheme: () => 'default',
      onOpenLanguagePicker,
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100"/></svg>'
    })
    await flushMicrotasks()

    const toolbar = block.querySelector('.mu-diagram-toolbar') as HTMLElement
    const langBtn = toolbar.querySelector('[data-action="lang-picker"]') as HTMLButtonElement | null
    expect(langBtn).not.toBeNull()
    expect(langBtn?.textContent).toContain('mermaid')
    langBtn!.click()
    expect(onOpenLanguagePicker).toHaveBeenCalledWith(block, langBtn)

    // Ensure separator exists between fullscreen and export-svg
    const fullscreenBtn = toolbar.querySelector('[data-action="fullscreen"]') as HTMLElement
    expect(fullscreenBtn.nextElementSibling?.classList.contains('mu-diagram-toolbar-sep')).toBe(true)

    const styleText = document.head.querySelector('#inkivaya-diagram-tools-style')?.textContent ?? ''
    expect(styleText).toMatch(/\.mu-diagram-toolbar\s*\{[^}]*gap:\s*3px;/)
    expect(styleText).toMatch(/\.mu-diagram-toolbar\s*\{[^}]*padding:\s*3px 6px;/)
    expect(styleText).toMatch(/\.mu-diagram-toolbar-btn\s*\{[^}]*width:\s*auto;/)
    expect(styleText).toMatch(/\.mu-diagram-toolbar-btn\s*\{[^}]*flex-shrink:\s*0;/)
    expect(styleText).toMatch(/\.mu-diagram-toolbar-btn\s*\{[^}]*white-space:\s*nowrap;/)
    expect(styleText).toMatch(/\.mu-diagram-toolbar-btn[\s\S]*?letter-spacing:\s*0\.02em;/)
    expect(styleText).toMatch(/\.mu-diagram-lang-pill\s*\{[^}]*min-width:\s*max-content;/)
    expect(styleText).toMatch(/\.mu-diagram-lang-pill\s*\{[^}]*padding:\s*0 8px;/)
    expect(styleText).toMatch(/\.mu-diagram-lang-pill\s*\{[^}]*gap:\s*4px;/)
    expect(styleText).toMatch(/\[data-action="export-png"\][^{]*\{[^}]*padding:\s*0 7px;/)
    expect(styleText).toMatch(/\.mu-diagram-preview\s*\{[^}]*padding-top:\s*36px;/)
    expect(styleText).toMatch(/data-inkiva-appearance=['"]dark['"][\s\S]*?\.mu-diagram-toolbar\s*\{[^}]*border-color:\s*var\(--border-default\);/)
    expect(styleText).not.toContain('--border-strong')

    // Reusing existing toolbar refreshes the language pill label (mermaid -> plantuml)
    block.setAttribute('data-code-lang', 'plantuml')
    diagramHandle.refresh()
    expect(toolbar.querySelector('[data-action="lang-picker"] span')?.textContent).toBe('plantuml')
  })

  it('P2-1: hides write actions and guards edit/delete/lang-picker when toggling read-only mode', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  A --> B', 2)
    container.appendChild(block)

    let readOnly = false
    const onOpenLanguagePicker = vi.fn()
    const onRequestFocusBlock = vi.fn()
    const onDeleteBlock = vi.fn(() => true)
    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://example.invalid/plantuml',
      getMermaidTheme: () => 'default',
      isReadOnly: () => readOnly,
      onOpenLanguagePicker,
      onRequestFocusBlock,
      onDeleteBlock,
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 90" width="180" height="90"><rect width="180" height="90"/></svg>'
    })
    await flushMicrotasks()

    const toolbar = block.querySelector('.mu-diagram-toolbar') as HTMLElement
    const langBtn = toolbar.querySelector('[data-action="lang-picker"]') as HTMLButtonElement
    const editBtn = toolbar.querySelector('[data-action="edit"]') as HTMLButtonElement
    const deleteBtn = toolbar.querySelector('[data-action="delete"]') as HTMLButtonElement
    const langSep = langBtn.nextElementSibling as HTMLElement
    const deleteSep = deleteBtn.previousElementSibling as HTMLElement
    expect(langBtn.hidden).toBe(false)
    expect(editBtn.hidden).toBe(false)
    expect(deleteBtn.hidden).toBe(false)
    expect(langSep.hidden).toBe(false)
    expect(deleteSep.hidden).toBe(false)

    // Enter edit mode first, then toggle read-only: should exit edit mode and hide write controls
    diagramHandle.enterEditMode?.(block)
    expect(block.classList.contains('mu-diagram-editing')).toBe(true)

    readOnly = true
    diagramHandle.syncReadOnly?.()
    expect(block.classList.contains('mu-diagram-editing')).toBe(false)
    expect(langBtn.hidden).toBe(true)
    expect(langBtn.disabled).toBe(true)
    expect(editBtn.hidden).toBe(true)
    expect(deleteBtn.hidden).toBe(true)
    expect(langSep.hidden).toBe(true)
    expect(deleteSep.hidden).toBe(true)

    // Read-only actions stay visible
    for (const action of ['copy', 'zoom-out', 'zoom-in', 'zoom-reset', 'fullscreen', 'export-svg', 'export-png']) {
      const btn = toolbar.querySelector(`[data-action="${action}"]`) as HTMLElement
      expect(btn.hidden).toBe(false)
    }

    // Guards block clicking preview, enterEditMode, lang-picker, edit, delete
    onRequestFocusBlock.mockClear()
    const preview = block.querySelector('.mu-diagram-preview') as HTMLElement
    preview.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(block.classList.contains('mu-diagram-editing')).toBe(false)

    diagramHandle.enterEditMode?.(block)
    expect(block.classList.contains('mu-diagram-editing')).toBe(false)
    expect(onRequestFocusBlock).not.toHaveBeenCalled()

    langBtn.click()
    editBtn.click()
    deleteBtn.click()
    expect(onOpenLanguagePicker).not.toHaveBeenCalled()
    expect(onDeleteBlock).not.toHaveBeenCalled()

    // Restoring editable mode brings write actions back
    readOnly = false
    diagramHandle.syncReadOnly?.()
    expect(langBtn.hidden).toBe(false)
    expect(langBtn.disabled).toBe(false)
    expect(editBtn.hidden).toBe(false)
    expect(deleteBtn.hidden).toBe(false)
    expect(langSep.hidden).toBe(false)
    expect(deleteSep.hidden).toBe(false)

    const styleText = document.head.querySelector('#inkivaya-diagram-tools-style')?.textContent ?? ''
    expect(styleText).toMatch(/\.mu-diagram-toolbar-sep\[hidden\]\s*\{[^}]*display:\s*none;/)

    const editorSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorSrc).toMatch(/inkivayaDiagramTools\?\.syncReadOnly\?\.\(\)/)
  })

  it('stops Enter/Space/Tab/Backspace/Delete from bubbling out of .mu-diagram-toolbar without preventing native button activation', async() => {
    const container = createEditorContainer()
    const block = createMermaidBlock('flowchart LR\n  A --> B', 2)
    container.appendChild(block)

    const containerKeydown = vi.fn()
    container.addEventListener('keydown', containerKeydown)

    diagramHandle = attachInkivayaDiagramTools({
      container,
      getPlantumlServer: () => 'https://example.invalid/plantuml',
      getMermaidTheme: () => 'default',
      renderMermaid: async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 90" width="180" height="90"><rect width="180" height="90"/></svg>'
    })
    await flushMicrotasks()

    const fullscreenBtn = block.querySelector('.mu-diagram-toolbar button[data-action="fullscreen"]') as HTMLButtonElement
    expect(fullscreenBtn).not.toBeNull()
    fullscreenBtn.focus()

    for (const key of ['Enter', ' ', 'Tab', 'Backspace', 'Delete']) {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      fullscreenBtn.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(containerKeydown).not.toHaveBeenCalled()

    // Escape should still bubble normally
    const escEv = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    fullscreenBtn.dispatchEvent(escEv)
    expect(containerKeydown).toHaveBeenCalledTimes(1)
  })
})
