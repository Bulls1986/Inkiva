import { afterEach, describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'
import { InkivayaEditor } from '../src/view/editorView'
import {
  type BoundsRectLike,
  type EditContextLike,
  type TextFormatLike
} from '../src/view/imeBridge'
import {
  type HighlightLike,
  type StaticRangeInitLike,
  type VirtualHighlightDriver
} from '../src/view/highlightLayer'

type Listener = (ev: unknown) => void

class HarnessEditContext implements EditContextLike {
  text = ''
  selectionStart = 0
  selectionEnd = 0
  updateTextCalls = 0
  updateSelectionCalls = 0
  controlBoundsCalls: BoundsRectLike[] = []
  selectionBoundsCalls: BoundsRectLike[] = []
  characterBoundsCalls: Array<{ rangeStart: number; bounds: readonly BoundsRectLike[] }> = []

  private readonly _listeners = new Map<string, Listener[]>()

  addEventListener(type: string, listener: Listener): void {
    const list = this._listeners.get(type) ?? []
    list.push(listener)
    this._listeners.set(type, list)
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.indexOf(listener)
    if (idx >= 0) list.splice(idx, 1)
  }

  updateText(rangeStart: number, rangeEnd: number, text: string): void {
    this.updateTextCalls += 1
    this.text = this.text.slice(0, rangeStart) + text + this.text.slice(rangeEnd)
  }

  updateSelection(selectionStart: number, selectionEnd: number): void {
    this.updateSelectionCalls += 1
    this.selectionStart = selectionStart
    this.selectionEnd = selectionEnd
  }

  updateControlBounds(bounds: BoundsRectLike): void {
    this.controlBoundsCalls.push(bounds)
  }

  updateSelectionBounds(bounds: BoundsRectLike): void {
    this.selectionBoundsCalls.push(bounds)
  }

  updateCharacterBounds(rangeStart: number, characterBounds: readonly BoundsRectLike[]): void {
    this.characterBoundsCalls.push({ rangeStart, bounds: characterBounds })
  }

  emit(type: string, ev: unknown = {}): void {
    for (const fn of [...(this._listeners.get(type) ?? [])]) {
      fn(ev)
    }
  }

  emitTextUpdate(
    updateRangeStart: number,
    updateRangeEnd: number,
    text: string,
    selectionEnd = updateRangeStart + text.length
  ): void {
    this.text = this.text.slice(0, updateRangeStart) + text + this.text.slice(updateRangeEnd)
    this.selectionStart = selectionEnd
    this.selectionEnd = selectionEnd
    this.emit('textupdate', {
      updateRangeStart,
      updateRangeEnd,
      text,
      selectionStart: selectionEnd,
      selectionEnd
    })
  }

  emitTextFormatUpdate(formats: readonly TextFormatLike[]): void {
    this.emit('textformatupdate', {
      getTextFormats: () => formats
    })
  }

  resetCallCounters(): void {
    this.updateTextCalls = 0
    this.updateSelectionCalls = 0
  }
}

function createFakeHighlightEnv(): {
  store: Map<string, StaticRangeInitLike[]>
  driver: VirtualHighlightDriver
} {
  const store = new Map<string, StaticRangeInitLike[]>()
  const driver: VirtualHighlightDriver = {
    registry: {
      set(name: string, highlight: HighlightLike) {
        store.set(name, highlight as StaticRangeInitLike[])
      },
      delete(name: string) {
        store.delete(name)
      },
      clear() {
        store.clear()
      }
    },
    createHighlight(ranges) {
      return [...ranges] as unknown as HighlightLike
    },
    createStaticRange(init) {
      return init
    }
  }
  return { store, driver }
}

function setupJsdomWithEditContext(): {
  win: JSDOM['window']
  container: HTMLDivElement & { editContext?: EditContextLike | null }
  cleanup: () => void
} {
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const prevWindow = (globalThis as { window?: unknown }).window
  const prevDocument = (globalThis as { document?: unknown }).document
  const prevGetSelection = (globalThis as { getSelection?: unknown }).getSelection
  const prevEditContext = (globalThis as { EditContext?: unknown }).EditContext

  ;(globalThis as { window?: unknown }).window = dom.window
  ;(globalThis as { document?: unknown }).document = dom.window.document
  ;(globalThis as { getSelection?: unknown }).getSelection = () => dom.window.getSelection()
  ;(globalThis as { EditContext?: unknown }).EditContext = HarnessEditContext

  const container = dom.window.document.createElement('div') as HTMLDivElement & {
    editContext?: EditContextLike | null
  }
  container.editContext = null
  dom.window.document.body.appendChild(container)

  return {
    win: dom.window,
    container,
    cleanup: () => {
      container.remove()
      ;(globalThis as { window?: unknown }).window = prevWindow
      ;(globalThis as { document?: unknown }).document = prevDocument
      ;(globalThis as { getSelection?: unknown }).getSelection = prevGetSelection
      if (prevEditContext === undefined) {
        delete (globalThis as { EditContext?: unknown }).EditContext
      } else {
        ;(globalThis as { EditContext?: unknown }).EditContext = prevEditContext
      }
      dom.window.close()
    }
  }
}

describe('macOS EditContext Chinese IME P0 fixes', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  it('prevents duplicate first letter, reverse updateText/updateSelection, and supports single Undo + Escape rollback', () => {
    const { win, container, cleanup } = setupJsdomWithEditContext()
    const { store, driver } = createFakeHighlightEnv()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], '', {
      factory: win.document as unknown as NonNullable<Parameters<InkivayaEditor['mount']>[2]>['factory'],
      imeMode: 'edit-context',
      viewportHeight: 400,
      highlightDriver: driver
    })

    const ec = container.editContext as HarnessEditContext
    expect(ec).toBeInstanceOf(HarnessEditContext)
    ec.resetCallCounters()

    // Simulate macOS sequence where textupdate('z') arrives BEFORE compositionstart
    editor.handleKeyDown({ key: 'Process', keyCode: 229 })
    ec.emitTextUpdate(0, 0, 'z', 1)
    expect(ec.updateTextCalls).toBe(0)
    expect(ec.updateSelectionCalls).toBe(0)
    expect(editor.getLastUndoMetadata()).toBeNull()

    ec.emit('compositionstart', {})
    ec.emitTextUpdate(0, 1, "zhe'ge", 6)
    expect(editor.captureSnapshot().toMarkdownString()).toBe("zhe'ge")
    expect(ec.updateTextCalls).toBe(0)
    expect(ec.updateSelectionCalls).toBe(0)

    // Partial incremental update keeps preedit covering the full activeComposition span
    ec.emitTextUpdate(0, 3, '这', 1)
    expect(editor.captureSnapshot().toMarkdownString()).toBe("这'ge")
    const fullRanges = store.get('inkivaya-ime-preedit')
    expect(fullRanges).toHaveLength(1)
    expect(fullRanges?.[0].startOffset).toBe(0)
    expect(fullRanges?.[0].endOffset).toBe(4)

    ec.emitTextUpdate(0, 4, '这个', 2)
    ec.emit('compositionend', {})

    expect(editor.captureSnapshot().toMarkdownString()).toBe('这个')
    expect(store.has('inkivaya-ime-preedit')).toBe(false)
    expect(store.has('inkivaya-ime-preedit-active')).toBe(false)

    // Exactly 1 atomic Undo entry for the entire composition
    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('')
    expect(editor.undo()).toBe(false)

    // Escape rollback leaves doc and undo stack completely clean
    editor.handleKeyDown({ key: 'Process', keyCode: 229 })
    ec.emitTextUpdate(0, 0, 'z', 1)
    ec.emit('compositionstart', {})
    ec.emitTextUpdate(0, 1, "zhe'ge", 6)
    expect(editor.captureSnapshot().toMarkdownString()).toBe("zhe'ge")
    expect(editor.handleKeyDown({ key: 'Escape' })).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('')
    expect(editor.getSelection()?.focus).toEqual({ blockIndex: 0, utf16Offset: 0 })
    expect(editor.undo()).toBe(false)
    expect(store.has('inkivaya-ime-preedit')).toBe(false)

    // Real DOM compositionend targeting container itself must not double-commit in EditContext mode
    editor.handleKeyDown({ key: 'Process', keyCode: 229 })
    ec.emitTextUpdate(0, 0, 'n', 1)
    ec.emit('compositionstart', {})
    ec.emitTextUpdate(0, 1, '你', 1)
    const domCompEnd = new win.Event('compositionend', { bubbles: true })
    Object.defineProperty(domCompEnd, 'data', { value: '你' })
    container.dispatchEvent(domCompEnd)
    expect(editor.imeBridge?.isComposing).toBe(true)
    ec.emit('compositionend', {})
    expect(editor.captureSnapshot().toMarkdownString()).toBe('你')
    expect(editor.undo()).toBe(true)
    expect(editor.captureSnapshot().toMarkdownString()).toBe('')
  })

  it('wires EditContext textformatupdate into preedit and preedit-active highlights and clears on end', () => {
    const { win, container, cleanup } = setupJsdomWithEditContext()
    const { store, driver } = createFakeHighlightEnv()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], '前 ', {
      factory: win.document as unknown as NonNullable<Parameters<InkivayaEditor['mount']>[2]>['factory'],
      imeMode: 'edit-context',
      viewportHeight: 400,
      highlightDriver: driver
    })

    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 2 },
      focus: { blockIndex: 0, utf16Offset: 2 },
      isCollapsed: true,
      affinity: 'trailing'
    })

    const ec = container.editContext as HarnessEditContext
    ec.emit('compositionstart', {})
    ec.emitTextUpdate(2, 2, "zhe'ge", 8)

    // Without textformatupdate, fallback preedit highlight spans the whole composing text
    expect(store.get('inkivaya-ime-preedit')).toHaveLength(1)
    expect(store.get('inkivaya-ime-preedit')?.[0]).toMatchObject({ startOffset: 2, endOffset: 8 })
    expect(store.has('inkivaya-ime-preedit-active')).toBe(false)

    // With textformatupdate, active thick clause routes to inkivaya-ime-preedit-active
    ec.emitTextFormatUpdate([
      { rangeStart: 2, rangeEnd: 5, underlineStyle: 'solid', underlineThickness: 'thick' },
      { rangeStart: 5, rangeEnd: 8, underlineStyle: 'solid', underlineThickness: 'thin' }
    ])
    expect(store.get('inkivaya-ime-preedit-active')?.[0]).toMatchObject({ startOffset: 2, endOffset: 5 })
    expect(store.get('inkivaya-ime-preedit')?.[0]).toMatchObject({ startOffset: 5, endOffset: 8 })

    ec.emit('compositionend', {})
    expect(store.has('inkivaya-ime-preedit')).toBe(false)
    expect(store.has('inkivaya-ime-preedit-active')).toBe(false)
  })

  it('keeps DOM caret collapsed at end of composing string instead of offset 0', () => {
    const { win, container, cleanup } = setupJsdomWithEditContext()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], '', {
      factory: win.document as unknown as NonNullable<Parameters<InkivayaEditor['mount']>[2]>['factory'],
      imeMode: 'edit-context',
      viewportHeight: 400
    })

    const ec = container.editContext as HarnessEditContext
    editor.handleKeyDown({ key: 'Process', keyCode: 229 })
    ec.emitTextUpdate(0, 0, 'z', 1)
    ec.emit('compositionstart', {})
    ec.emitTextUpdate(0, 1, "zhe'ge", 6)

    const domSel = win.getSelection()
    expect(domSel?.isCollapsed).toBe(true)
    expect(domSel?.anchorOffset).toBe(6)
    expect(domSel?.focusOffset).toBe(6)

    ec.emitTextUpdate(0, 6, '这个', 2)
    ec.emit('compositionend', {})
    expect(win.getSelection()?.anchorOffset).toBe(2)
  })

  it('reports non-zero control, selection, and character bounds to EditContext', () => {
    const { win, container, cleanup } = setupJsdomWithEditContext()
    const editor = new InkivayaEditor()
    cleanups.push(() => {
      editor.destroy()
      cleanup()
    })

    container.getBoundingClientRect = () =>
      ({ x: 200, y: 60, left: 200, top: 60, right: 1000, bottom: 760, width: 800, height: 700, toJSON: () => ({}) }) as DOMRect

    const origRangeRect = win.Range.prototype.getBoundingClientRect
    win.Range.prototype.getBoundingClientRect = function() {
      const start = this.startOffset
      return {
        x: 240 + start * 10,
        y: 180,
        left: 240 + start * 10,
        top: 180,
        right: 250 + start * 10,
        bottom: 202,
        width: 10,
        height: 22,
        toJSON: () => ({})
      } as DOMRect
    }

    editor.mount(container as unknown as Parameters<InkivayaEditor['mount']>[0], "zhe'ge", {
      factory: win.document as unknown as NonNullable<Parameters<InkivayaEditor['mount']>[2]>['factory'],
      imeMode: 'edit-context',
      viewportHeight: 400
    })

    const ec = container.editContext as HarnessEditContext
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 3 },
      focus: { blockIndex: 0, utf16Offset: 3 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    container.dispatchEvent(new win.Event('focus'))
    ec.emit('characterboundsupdate', { rangeStart: 0, rangeEnd: 6 })

    expect(ec.controlBoundsCalls.length).toBeGreaterThan(0)
    expect(ec.controlBoundsCalls.at(-1)).toMatchObject({ x: 200, y: 60, width: 800, height: 700 })

    expect(ec.selectionBoundsCalls.length).toBeGreaterThan(0)
    expect(ec.selectionBoundsCalls.at(-1)?.x).toBeGreaterThan(0)
    expect(ec.selectionBoundsCalls.at(-1)?.y).toBeGreaterThan(0)

    expect(ec.characterBoundsCalls.length).toBeGreaterThan(0)
    const lastCharCall = ec.characterBoundsCalls.at(-1)
    expect(lastCharCall).toBeDefined()
    expect(lastCharCall?.rangeStart).toBe(0)
    expect(lastCharCall?.bounds).toHaveLength(6)
    expect(lastCharCall?.bounds[0].x).toBe(240)
    expect(lastCharCall?.bounds[5].x).toBe(290)

    win.Range.prototype.getBoundingClientRect = origRangeRect
  })
})
