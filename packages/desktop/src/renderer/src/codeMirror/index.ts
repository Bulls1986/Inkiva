import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  selectAll,
  undo
} from '@codemirror/commands'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { yaml } from '@codemirror/lang-yaml'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { searchKeymap } from '@codemirror/search'
import { Compartment, EditorSelection, EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers
} from '@codemirror/view'
import './index.css'

export interface CodeMirrorPosition {
  line: number
  ch: number
  outside?: boolean
  hitSide?: boolean
  sticky?: string | null
}

export interface CodeMirrorConfig {
  value?: string
  mode?: string
  lineNumbers?: boolean
  lineWrapping?: boolean
  readOnly?: boolean
  direction?: 'ltr' | 'rtl'
  tabSize?: number
  [key: string]: unknown
}

export type SourceLanguageMode = 'markdown' | 'markdown-math' | 'json' | 'yaml'

const normalizeLanguageMode = (mode?: string): SourceLanguageMode => {
  const normalized = (mode ?? 'markdown').trim().toLowerCase()
  if (normalized === 'json' || normalized === 'application/json') return 'json'
  if (normalized === 'yaml' || normalized === 'yml' || normalized === 'text/x-yaml') return 'yaml'
  if (normalized === 'markdown-math') return 'markdown-math'
  return 'markdown'
}

export const createLanguageExtension = (mode?: string): Extension => {
  switch (normalizeLanguageMode(mode)) {
    case 'json':
      return json()
    case 'yaml':
      return yaml()
    case 'markdown':
    case 'markdown-math':
    default:
      return markdown()
  }
}

type EventHandler = (...args: unknown[]) => void

export class Cm6EditorAdapter {
  readonly view: EditorView
  private readonly _languageCompartment = new Compartment()
  private readonly _readOnlyCompartment = new Compartment()
  private readonly _lineNumbersCompartment = new Compartment()
  private readonly _lineWrappingCompartment = new Compartment()
  private readonly _directionCompartment = new Compartment()
  private readonly _listeners = new Map<string, Set<EventHandler>>()
  private _lastHeadPos: CodeMirrorPosition | null = null
  private _suppressEvents = false
  private _destroyed = false

  constructor(container: HTMLElement, config: CodeMirrorConfig = {}) {
    const initialDoc = typeof config.value === 'string' ? config.value : ''
    const initialMode = typeof config.mode === 'string' ? config.mode : 'markdown-math'
    const initialReadOnly = Boolean(config.readOnly)
    const initialLineNumbers = config.lineNumbers !== false
    const initialLineWrapping = config.lineWrapping !== false
    const initialDirection = config.direction === 'rtl' ? 'rtl' : 'ltr'

    const updateListener = EditorView.updateListener.of((update) => {
      if (this._suppressEvents || this._destroyed) return
      if (update.docChanged) {
        this._emit('change', this, update)
      }
      if (update.selectionSet || update.docChanged) {
        this._emit('cursorActivity', this, update)
      }
    })

    const domEvents = EditorView.domEventHandlers({
      contextmenu: (event) => {
        this._emit('contextmenu', this, event)
      },
      keydown: (event) => {
        this._emit('keydown', this, event)
      },
      paste: (event) => {
        this._emit('paste', this, event)
      }
    })

    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        history(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        this._languageCompartment.of(createLanguageExtension(initialMode)),
        this._readOnlyCompartment.of([
          EditorState.readOnly.of(initialReadOnly),
          EditorView.editable.of(!initialReadOnly)
        ]),
        this._lineNumbersCompartment.of(initialLineNumbers ? lineNumbers() : []),
        this._lineWrappingCompartment.of(initialLineWrapping ? EditorView.lineWrapping : []),
        this._directionCompartment.of(
          EditorView.contentAttributes.of({ dir: initialDirection })
        ),
        updateListener,
        domEvents
      ]
    })

    this.view = new EditorView({
      state,
      parent: container
    })
    ;(this.view.dom as HTMLElement & { cm6Adapter?: Cm6EditorAdapter }).cm6Adapter = this
  }

  private _emit(event: string, ...args: unknown[]): void {
    const handlers = this._listeners.get(event)
    if (!handlers) return
    for (const handler of handlers) {
      handler(...args)
    }
  }

  on(event: string, handler: EventHandler): void {
    let set = this._listeners.get(event)
    if (!set) {
      set = new Set()
      this._listeners.set(event, set)
    }
    set.add(handler)
  }

  off(event: string, handler: EventHandler): void {
    this._listeners.get(event)?.delete(handler)
  }

  getValue(): string {
    return this.view.state.doc.toString()
  }

  setValue(value: string): void {
    const current = this.getValue()
    if (current === value) return
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: value }
    })
  }

  replaceRange(
    replacement: string,
    from: CodeMirrorPosition,
    to?: CodeMirrorPosition,
    _origin?: string
  ): void {
    const fromOffset = this._posToOffset(from)
    const toOffset = to ? this._posToOffset(to) : fromOffset
    this.view.dispatch({
      changes: { from: fromOffset, to: toOffset, insert: replacement }
    })
  }

  lineCount(): number {
    return this.view.state.doc.lines
  }

  lastLine(): number {
    return Math.max(0, this.view.state.doc.lines - 1)
  }

  getLine(lineIndex: number): string {
    if (lineIndex < 0 || lineIndex >= this.view.state.doc.lines) return ''
    return this.view.state.doc.line(lineIndex + 1).text
  }

  getLineHandle(lineIndex: number): { text: string } {
    return { text: this.getLine(lineIndex) }
  }

  posFromIndex(index: number): CodeMirrorPosition {
    const clamped = Math.max(0, Math.min(index, this.view.state.doc.length))
    return this._offsetToPos(clamped)
  }

  private _posToOffset(pos: CodeMirrorPosition): number {
    const lineNum = Math.max(1, Math.min(pos.line + 1, this.view.state.doc.lines))
    const lineObj = this.view.state.doc.line(lineNum)
    const ch = Math.max(0, Math.min(pos.ch, lineObj.length))
    return lineObj.from + ch
  }

  private _offsetToPos(offset: number): CodeMirrorPosition {
    const clamped = Math.max(0, Math.min(offset, this.view.state.doc.length))
    const lineObj = this.view.state.doc.lineAt(clamped)
    return {
      line: lineObj.number - 1,
      ch: clamped - lineObj.from
    }
  }

  getCursor(which: 'head' | 'anchor' | 'from' | 'to' | 'focus' = 'head'): CodeMirrorPosition {
    const sel = this.view.state.selection.main
    let offset = sel.head
    if (which === 'anchor') offset = sel.anchor
    else if (which === 'from') offset = sel.from
    else if (which === 'to') offset = sel.to

    const pos = this._offsetToPos(offset)
    const hitSide =
      (pos.line === 0 && pos.ch === 0) ||
      (pos.line === this.lastLine() && pos.ch === this.getLine(pos.line).length)
    const outside =
      this._lastHeadPos !== null &&
      this._lastHeadPos.line === pos.line &&
      this._lastHeadPos.ch === pos.ch
    this._lastHeadPos = pos
    return { ...pos, hitSide, outside, sticky: null }
  }

  setCursor(
    posOrLine: CodeMirrorPosition | number,
    ch?: number | null,
    options?: { scroll?: boolean }
  ): void {
    const target: CodeMirrorPosition =
      typeof posOrLine === 'number' ? { line: posOrLine, ch: ch ?? 0 } : posOrLine
    const offset = this._posToOffset(target)
    this.view.dispatch({
      selection: EditorSelection.cursor(offset),
      scrollIntoView: options?.scroll === true
    })
  }

  setSelection(
    anchor: CodeMirrorPosition,
    head: CodeMirrorPosition,
    options?: { scroll?: boolean }
  ): void {
    const anchorOffset = this._posToOffset(anchor)
    const headOffset = this._posToOffset(head)
    this.view.dispatch({
      selection: EditorSelection.range(anchorOffset, headOffset),
      scrollIntoView: options?.scroll === true
    })
  }

  focus(): void {
    this.view.focus()
  }

  hasFocus(): boolean {
    return this.view.hasFocus
  }

  execCommand(command: string): void {
    if (command === 'selectAll') {
      selectAll(this.view)
    } else if (command === 'undo') {
      undo(this.view)
    } else if (command === 'redo') {
      redo(this.view)
    }
  }

  operation(fn: () => void): void {
    fn()
  }

  getScrollerElement(): HTMLElement {
    return this.view.scrollDOM
  }

  getScrollInfo(): { left: number; top: number; height: number; clientHeight: number } {
    const el = this.view.scrollDOM
    return {
      left: el.scrollLeft,
      top: el.scrollTop,
      height: el.scrollHeight,
      clientHeight: el.clientHeight
    }
  }

  scrollTo(left: number | null, top: number | null): void {
    const el = this.view.scrollDOM
    if (typeof left === 'number') el.scrollLeft = left
    if (typeof top === 'number') el.scrollTop = top
  }

  scrollIntoView(pos: CodeMirrorPosition, _margin?: number): void {
    const offset = this._posToOffset(pos)
    this.view.dispatch({
      effects: EditorView.scrollIntoView(offset, { y: 'nearest' })
    })
  }

  heightAtLine(lineIndex: number, _mode?: 'local' | 'page' | 'div'): number {
    const lineNum = Math.max(1, Math.min(lineIndex + 1, this.view.state.doc.lines))
    const lineObj = this.view.state.doc.line(lineNum)
    return this.view.lineBlockAt(lineObj.from).top
  }

  charCoords(pos: CodeMirrorPosition, _mode?: string): { left: number; top: number; bottom: number } {
    const offset = this._posToOffset(pos)
    const rect = this.view.coordsAtPos(offset)
    if (!rect) return { left: 0, top: 0, bottom: 0 }
    return { left: rect.left, top: rect.top, bottom: rect.bottom }
  }

  setOption(option: string, value: unknown): void {
    if (option === 'mode') {
      this.view.dispatch({
        effects: this._languageCompartment.reconfigure(
          createLanguageExtension(typeof value === 'string' ? value : 'markdown')
        )
      })
    } else if (option === 'readOnly') {
      const readOnly = Boolean(value)
      this.view.dispatch({
        effects: this._readOnlyCompartment.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly)
        ])
      })
    } else if (option === 'lineNumbers') {
      this.view.dispatch({
        effects: this._lineNumbersCompartment.reconfigure(value ? lineNumbers() : [])
      })
    } else if (option === 'lineWrapping') {
      this.view.dispatch({
        effects: this._lineWrappingCompartment.reconfigure(value ? EditorView.lineWrapping : [])
      })
    } else if (option === 'direction') {
      const dir = value === 'rtl' ? 'rtl' : 'ltr'
      this.view.dispatch({
        effects: this._directionCompartment.reconfigure(
          EditorView.contentAttributes.of({ dir })
        )
      })
    }
  }

  invalidateImageCache(): void {
    // CM6 source mode renders plain Markdown text without inline image widgets.
  }

  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    this._listeners.clear()
    this.view.destroy()
  }
}

export function createCodeMirrorEditor(
  container: HTMLElement,
  config: CodeMirrorConfig = {}
): Cm6EditorAdapter {
  return new Cm6EditorAdapter(container, config)
}

export const setCursorAtLastLine = (cm: Cm6EditorAdapter): void => {
  const lastLine = cm.lastLine()
  const lineText = cm.getLine(lastLine)
  cm.focus()
  cm.setCursor(lastLine, lineText.length)
}

export const isCursorAtFirstLine = (cm: Cm6EditorAdapter): boolean => {
  const { line, ch, outside } = cm.getCursor()
  return line === 0 && ch === 0 && !!outside
}

export const isCursorAtLastLine = (cm: Cm6EditorAdapter): boolean => {
  const lastLine = cm.lastLine()
  const { line, outside, sticky } = cm.getCursor()
  return line === lastLine && (!!outside || !sticky)
}

export const isCursorAtBegin = (cm: Cm6EditorAdapter): boolean => {
  const { line, ch, hitSide } = cm.getCursor()
  return line === 0 && ch === 0 && !!hitSide
}

export const onlyHaveOneLine = (cm: Cm6EditorAdapter): boolean => cm.lineCount() === 1

export const isCursorAtEnd = (cm: Cm6EditorAdapter): boolean => {
  const lastLine = cm.lastLine()
  const lastLineText = cm.getLine(lastLine)
  const { line, ch, hitSide } = cm.getCursor()
  return line === lastLine && ch === lastLineText.length && !!hitSide
}

export const getBeginPosition = (): {
  anchor: { line: number; ch: number }
  head: { line: number; ch: number }
} => ({
  anchor: { line: 0, ch: 0 },
  head: { line: 0, ch: 0 }
})

export const getEndPosition = (
  cm: Cm6EditorAdapter
): {
  anchor: { line: number; ch: number }
  head: { line: number; ch: number }
} => {
  const line = cm.lastLine()
  const ch = cm.getLine(line).length
  return { anchor: { line, ch }, head: { line, ch } }
}

export const setCursorAtFirstLine = (cm: Cm6EditorAdapter): void => {
  cm.focus()
  cm.setCursor(0, 0)
}

export const setMode = async(
  doc: Cm6EditorAdapter,
  text: string
): Promise<{ name: string; mode: SourceLanguageMode }> => {
  const mode = normalizeLanguageMode(text)
  doc.setOption('mode', mode)
  return { name: mode, mode }
}

export const setTextDirection = (cm: Cm6EditorAdapter, textDirection: string): void => {
  cm.setOption('direction', textDirection === 'rtl' ? 'rtl' : 'ltr')
}

export default createCodeMirrorEditor
