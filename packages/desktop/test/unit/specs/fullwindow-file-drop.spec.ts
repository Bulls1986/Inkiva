// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createWindowFileDropController,
  extractDroppedFilePaths,
  hasFilesTransferType,
  isDragLeaveOutsideWindow,
  isImageOnlyFileDrag,
  type WindowFileDropController
} from '@/util/fileDrop'

const desktopRoot = resolve(__dirname, '../../..')
const readRenderer = (rel: string): string =>
  readFileSync(resolve(desktopRoot, 'src/renderer/src', rel), 'utf8')
const readLocale = (name: string): Record<string, Record<string, string>> =>
  JSON.parse(readFileSync(resolve(desktopRoot, 'static/locales', name), 'utf8'))

interface MockDataTransferInit {
  types?: string[]
  items?: Array<{ kind: string; type: string; file?: File | null }>
  files?: File[]
}

function createMockDataTransfer(init: MockDataTransferInit = {}): DataTransfer {
  const dt = {
    types: init.types ?? [],
    items: (init.items ?? []).map((item) => ({
      kind: item.kind,
      type: item.type,
      getAsFile: () => item.file ?? null
    })),
    files: init.files ?? [],
    dropEffect: 'none'
  }
  return dt as unknown as DataTransfer
}

function dispatchDragEvent(
  target: EventTarget,
  type: string,
  init: {
    dataTransfer?: DataTransfer | null
    cancelable?: boolean
    relatedTarget?: EventTarget | null
    clientX?: number
    clientY?: number
    alreadyPrevented?: boolean
  } = {}
): Event {
  const event = new Event(type, {
    bubbles: true,
    cancelable: init.cancelable ?? true
  }) as Event & {
    dataTransfer: DataTransfer | null
    relatedTarget: EventTarget | null
    clientX: number
    clientY: number
  }
  Object.defineProperty(event, 'dataTransfer', { value: init.dataTransfer ?? null })
  Object.defineProperty(event, 'relatedTarget', { value: init.relatedTarget ?? null })
  Object.defineProperty(event, 'clientX', { value: init.clientX ?? 100 })
  Object.defineProperty(event, 'clientY', { value: init.clientY ?? 100 })
  if (init.alreadyPrevented) {
    event.preventDefault()
  }
  target.dispatchEvent(event)
  return event
}

describe('Full-window document file drop', () => {
  let controller: WindowFileDropController | null = null

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    controller?.dispose()
    controller = null
    vi.useRealTimers()
  })

  it('replaces dragover importDialog popup with full-window drop overlay controller in app.vue', () => {
    const appSrc = readRenderer('pages/app.vue')

    expect(appSrc).toContain('FullWindowDropOverlay')
    expect(appSrc).toContain('createWindowFileDropController')
    expect(appSrc).not.toContain("bus.emit('importDialog', true)")
  })

  it('isolates importDialog drop events with .stop, shared path extractor, and close sync', () => {
    const importSrc = readRenderer('components/import/index.vue')

    expect(importSrc).toContain('@dragenter.prevent.stop="dragOverHandler"')
    expect(importSrc).toContain('@dragover.prevent.stop="dragOverHandler"')
    expect(importSrc).toContain('@drop.prevent.stop="dropHandler"')
    expect(importSrc).toContain('extractDroppedFilePaths')
    expect(importSrc).toContain("bus.emit('importDialog', false)")
  })

  it('follows the semantic token, pointer-events, and reduced-motion design contract in FullWindowDropOverlay.vue', () => {
    const overlaySrc = readRenderer('components/import/FullWindowDropOverlay.vue')

    expect(overlaySrc).toContain('pointer-events: none')
    expect(overlaySrc).toContain('user-select: none')
    expect(overlaySrc).toContain('app-region: no-drag')
    expect(overlaySrc).toContain('--surface-editor')
    expect(overlaySrc).toContain('--split-dropzone-border')
    expect(overlaySrc).toContain('--color-accent-soft')
    expect(overlaySrc).toContain('--color-accent')
    expect(overlaySrc).toContain('prefers-reduced-motion: reduce')
    expect(overlaySrc).toContain("t('import.dropOverlayTitle')")
  })

  it('defines bilingual en and zh-CN copy for the full-window drop overlay', () => {
    const en = readLocale('en.json')
    const zh = readLocale('zh-CN.json')

    expect(en.import?.dropOverlayTitle).toBeTruthy()
    expect(zh.import?.dropOverlayTitle).toBeTruthy()
  })

  it('extracts dropped file paths preferring files, falling back to items, and filtering empties', () => {
    const mdFile = new File(['# hi'], 'note.md', { type: 'text/markdown' })
    const emptyFile = new File([''], 'empty.md', { type: 'text/markdown' })
    const itemFile = new File(['<p>hi</p>'], 'page.html', { type: 'text/html' })
    const pathMap = new Map<File, string>([
      [mdFile, '/tmp/note.md'],
      [emptyFile, ''],
      [itemFile, '/tmp/page.html']
    ])
    const getPathForFile = (file: File): string => pathMap.get(file) ?? ''

    expect(extractDroppedFilePaths(null, getPathForFile)).toEqual([])
    expect(
      extractDroppedFilePaths(
        createMockDataTransfer({
          files: [mdFile, emptyFile],
          items: [{ kind: 'file', type: 'text/html', file: itemFile }]
        }),
        getPathForFile
      )
    ).toEqual(['/tmp/note.md'])

    expect(
      extractDroppedFilePaths(
        createMockDataTransfer({
          files: [],
          items: [
            { kind: 'string', type: 'text/plain', file: null },
            { kind: 'file', type: 'text/html', file: null },
            { kind: 'file', type: 'text/html', file: itemFile }
          ]
        }),
        getPathForFile
      )
    ).toEqual(['/tmp/page.html'])
  })

  it('detects Files transfer type, pure-image drags, and out-of-window dragleave accurately', () => {
    const imgDt = createMockDataTransfer({
      types: ['Files'],
      items: [{ kind: 'file', type: 'image/png' }]
    })
    const mixedDt = createMockDataTransfer({
      types: ['Files'],
      items: [
        { kind: 'file', type: 'image/png' },
        { kind: 'file', type: 'text/markdown' }
      ]
    })
    const textDt = createMockDataTransfer({ types: ['text/plain'] })

    expect(hasFilesTransferType(imgDt)).toBe(true)
    expect(hasFilesTransferType(textDt)).toBe(false)
    expect(isImageOnlyFileDrag(imgDt)).toBe(true)
    expect(isImageOnlyFileDrag(mixedDt)).toBe(false)
    expect(isImageOnlyFileDrag(createMockDataTransfer({ types: ['Files'] }))).toBe(false)

    const insideLeave = dispatchDragEvent(window, 'dragleave', {
      relatedTarget: document.body,
      clientX: 0,
      clientY: 0
    }) as DragEvent
    const outsideLeave = dispatchDragEvent(window, 'dragleave', {
      relatedTarget: null,
      clientX: -1,
      clientY: 50
    }) as DragEvent
    expect(isDragLeaveOutsideWindow(insideLeave, { width: 1200, height: 800 })).toBe(false)
    expect(isDragLeaveOutsideWindow(outsideLeave, { width: 1200, height: 800 })).toBe(true)
  })

  it('shows overlay for document dragover, sends mt drop once, and ignores empty path lists', () => {
    const overlayStates: boolean[] = []
    const dropped: string[][] = []
    const mdFile = new File(['# doc'], 'doc.md', { type: 'text/markdown' })

    controller = createWindowFileDropController({
      getIsImportDialogOpen: () => false,
      onOverlayChange: (v) => overlayStates.push(v),
      onDropFiles: (paths) => dropped.push(paths),
      getPathForFile: (f) => (f === mdFile ? '/Users/test/doc.md' : '')
    })
    controller.attach()

    const dragOverDt = createMockDataTransfer({
      types: ['Files'],
      items: [{ kind: 'file', type: 'text/markdown' }]
    })
    const overEvent = dispatchDragEvent(window, 'dragover', { dataTransfer: dragOverDt })
    expect(overEvent.defaultPrevented).toBe(true)
    expect(dragOverDt.dropEffect).toBe('copy')
    expect(controller.isOverlayVisible()).toBe(true)

    const dropEvent = dispatchDragEvent(window, 'drop', {
      dataTransfer: createMockDataTransfer({
        types: ['Files'],
        files: [mdFile],
        items: [{ kind: 'file', type: 'text/markdown', file: mdFile }]
      })
    })
    expect(dropEvent.defaultPrevented).toBe(true)
    expect(controller.isOverlayVisible()).toBe(false)
    expect(dropped).toEqual([['/Users/test/doc.md']])
    expect(overlayStates).toEqual([true, false])

    // Empty path resolution should not call onDropFiles.
    dispatchDragEvent(window, 'drop', {
      dataTransfer: createMockDataTransfer({
        types: ['Files'],
        files: [new File(['x'], 'no-path.md', { type: 'text/markdown' })]
      })
    })
    expect(dropped).toEqual([['/Users/test/doc.md']])
  })

  it('lets pure-image drags pass through to editor while preventing browser navigation on welcome page', () => {
    const overlayStates: boolean[] = []
    const dropped: string[][] = []
    const pngFile = new File(['png'], 'pic.png', { type: 'image/png' })

    controller = createWindowFileDropController({
      getIsImportDialogOpen: () => false,
      onOverlayChange: (v) => overlayStates.push(v),
      onDropFiles: (paths) => dropped.push(paths),
      getPathForFile: () => '/Users/test/pic.png'
    })
    controller.attach()

    const imgDt = createMockDataTransfer({
      types: ['Files'],
      files: [pngFile],
      items: [{ kind: 'file', type: 'image/png', file: pngFile }]
    })

    // No open doc / editor did not claim event: preventDefault stops Electron navigation, no overlay, no import.
    const overEvent = dispatchDragEvent(window, 'dragover', { dataTransfer: imgDt })
    expect(overEvent.defaultPrevented).toBe(true)
    expect(controller.isOverlayVisible()).toBe(false)
    expect(overlayStates).toEqual([])

    const dropEvent = dispatchDragEvent(window, 'drop', { dataTransfer: imgDt })
    expect(dropEvent.defaultPrevented).toBe(true)
    expect(dropped).toEqual([])

    // Already handled by editor (defaultPrevented): never triggers import.
    dispatchDragEvent(window, 'drop', {
      dataTransfer: imgDt,
      alreadyPrevented: true
    })
    expect(dropped).toEqual([])
  })

  it('never triggers overlay or mutates dropEffect for internal drags or non-Files drags', () => {
    const overlayStates: boolean[] = []
    const dropped: string[][] = []
    const imgFile = new File(['img'], 'inline.png', { type: 'image/png' })

    controller = createWindowFileDropController({
      getIsImportDialogOpen: () => false,
      onOverlayChange: (v) => overlayStates.push(v),
      onDropFiles: (paths) => dropped.push(paths),
      getPathForFile: () => '/Users/test/inline.png'
    })
    controller.attach()

    // Non-Files drag (e.g. tab reorder) must not be mutated or stopped.
    const tabDt = createMockDataTransfer({ types: ['text/plain'] })
    tabDt.dropEffect = 'move'
    const tabOver = dispatchDragEvent(window, 'dragover', { dataTransfer: tabDt })
    expect(tabOver.defaultPrevented).toBe(false)
    expect(tabDt.dropEffect).toBe('move')
    expect(overlayStates).toEqual([])

    // Internal drag carrying Files (e.g. dragging rendered <img> or doc element).
    dispatchDragEvent(window, 'dragstart')
    const internalDt = createMockDataTransfer({
      types: ['Files'],
      files: [imgFile],
      items: [{ kind: 'file', type: 'text/markdown', file: imgFile }]
    })
    internalDt.dropEffect = 'move'
    const internalOver = dispatchDragEvent(window, 'dragover', { dataTransfer: internalDt })
    expect(internalOver.defaultPrevented).toBe(false)
    expect(internalDt.dropEffect).toBe('move')
    expect(controller.isOverlayVisible()).toBe(false)

    dispatchDragEvent(window, 'drop', { dataTransfer: internalDt })
    expect(dropped).toEqual([])

    // After drop resets internal drag flag, external file drag works again.
    dispatchDragEvent(window, 'dragover', {
      dataTransfer: createMockDataTransfer({
        types: ['Files'],
        items: [{ kind: 'file', type: 'text/markdown' }]
      })
    })
    expect(controller.isOverlayVisible()).toBe(true)
  })

  it('auto-hides overlay on heartbeat timeout, dragend, blur, Escape, and outside dragleave', () => {
    const mdDt = createMockDataTransfer({
      types: ['Files'],
      items: [{ kind: 'file', type: 'text/markdown' }]
    })
    controller = createWindowFileDropController({
      getIsImportDialogOpen: () => false,
      onOverlayChange: () => {},
      onDropFiles: () => {},
      getPathForFile: () => '/tmp/a.md',
      hideDelayMs: 280
    })
    controller.attach()

    // Heartbeat renewal keeps overlay visible until 280ms after the last dragover.
    dispatchDragEvent(window, 'dragover', { dataTransfer: mdDt })
    vi.advanceTimersByTime(200)
    expect(controller.isOverlayVisible()).toBe(true)
    dispatchDragEvent(window, 'dragover', { dataTransfer: mdDt })
    vi.advanceTimersByTime(200)
    expect(controller.isOverlayVisible()).toBe(true)
    vi.advanceTimersByTime(81)
    expect(controller.isOverlayVisible()).toBe(false)

    // dragend clears overlay immediately.
    dispatchDragEvent(window, 'dragover', { dataTransfer: mdDt })
    expect(controller.isOverlayVisible()).toBe(true)
    dispatchDragEvent(window, 'dragend')
    expect(controller.isOverlayVisible()).toBe(false)

    // blur clears overlay immediately.
    dispatchDragEvent(window, 'dragover', { dataTransfer: mdDt })
    window.dispatchEvent(new Event('blur'))
    expect(controller.isOverlayVisible()).toBe(false)

    // Escape clears overlay immediately.
    dispatchDragEvent(window, 'dragover', { dataTransfer: mdDt })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(controller.isOverlayVisible()).toBe(false)

    // dragleave to child element keeps overlay; outside window hides it.
    dispatchDragEvent(window, 'dragover', { dataTransfer: mdDt })
    dispatchDragEvent(window, 'dragleave', {
      relatedTarget: document.body,
      clientX: 0,
      clientY: 0
    })
    expect(controller.isOverlayVisible()).toBe(true)
    dispatchDragEvent(window, 'dragleave', {
      relatedTarget: null,
      clientX: 0,
      clientY: 120
    })
    expect(controller.isOverlayVisible()).toBe(false)
  })

  it('suppresses overlay and prevents double-send while importDialog is open', () => {
    let dialogOpen = true
    const dropped: string[][] = []
    const mdFile = new File(['# x'], 'x.md', { type: 'text/markdown' })

    controller = createWindowFileDropController({
      getIsImportDialogOpen: () => dialogOpen,
      onOverlayChange: () => {},
      onDropFiles: (paths) => dropped.push(paths),
      getPathForFile: () => '/Users/test/x.md'
    })
    controller.attach()

    const dt = createMockDataTransfer({
      types: ['Files'],
      files: [mdFile],
      items: [{ kind: 'file', type: 'text/markdown', file: mdFile }]
    })

    const overEvent = dispatchDragEvent(window, 'dragover', { dataTransfer: dt })
    expect(overEvent.defaultPrevented).toBe(true)
    expect(controller.isOverlayVisible()).toBe(false)

    // Drop already handled inside importDialog (.prevent.stop): no second send.
    dispatchDragEvent(window, 'drop', { dataTransfer: dt, alreadyPrevented: true })
    expect(dropped).toEqual([])

    // Drop outside dialog box bubbles to window: sent once.
    dispatchDragEvent(window, 'drop', { dataTransfer: dt })
    expect(dropped).toEqual([['/Users/test/x.md']])

    // Once dialog closes, full-window overlay activates again.
    dialogOpen = false
    dispatchDragEvent(window, 'dragover', { dataTransfer: dt })
    expect(controller.isOverlayVisible()).toBe(true)
  })
})
