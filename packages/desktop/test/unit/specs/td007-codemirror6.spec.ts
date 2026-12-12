import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import codeMirror, {
  Cm6EditorAdapter,
  createLanguageExtension,
  isCursorAtLastLine,
  setCursorAtFirstLine,
  setCursorAtLastLine,
  setMode,
  setTextDirection
} from '@/codeMirror'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DESKTOP_ROOT = path.resolve(__dirname, '../../..')

const collectFiles = (dir: string, exts: string[]): string[] => {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'out' || entry.name === 'dist') continue
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, exts))
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath)
    }
  }
  return results
}

describe('TD-007 CodeMirror 6 Source Mode adapter', () => {
  const activeAdapters: Cm6EditorAdapter[] = []
  const containers: HTMLElement[] = []

  const mountEditor = (value = '# Hello\n\nWorld\nLine 4', options: Record<string, unknown> = {}) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    containers.push(container)
    const adapter = codeMirror(container, {
      value,
      lineNumbers: true,
      lineWrapping: true,
      ...options
    })
    activeAdapters.push(adapter)
    return { container, adapter }
  }

  afterEach(() => {
    for (const adapter of activeAdapters.splice(0)) {
      adapter.destroy()
    }
    for (const container of containers.splice(0)) {
      container.remove()
    }
  })

  it('initializes CM6 editor with .cm-editor DOM and cm6Adapter reference', () => {
    const { container, adapter } = mountEditor('# Title\n\nParagraph')

    expect(adapter).toBeInstanceOf(Cm6EditorAdapter)
    expect(adapter.getValue()).toBe('# Title\n\nParagraph')
    expect(adapter.lineCount()).toBe(3)
    const cmDom = container.querySelector('.cm-editor') as (HTMLElement & { cm6Adapter?: unknown }) | null
    expect(cmDom).not.toBeNull()
    expect(cmDom?.cm6Adapter).toBe(adapter)
    expect(container.querySelector('.CodeMirror')).toBeNull()
  })

  it('switches Markdown, JSON, and YAML modes cleanly without dropping content', () => {
    const { adapter } = mountEditor('{"key": "value"}')

    expect(createLanguageExtension('markdown')).toBeTruthy()
    expect(createLanguageExtension('json')).toBeTruthy()
    expect(createLanguageExtension('yaml')).toBeTruthy()

    setMode(adapter, 'json')
    expect(adapter.getValue()).toBe('{"key": "value"}')

    setMode(adapter, 'yaml')
    expect(adapter.getValue()).toBe('{"key": "value"}')

    adapter.setOption('mode', 'markdown-math')
    expect(adapter.getValue()).toBe('{"key": "value"}')
  })

  it('supports cursor positioning, GotoLine, selection, and line boundary helpers', () => {
    const { adapter } = mountEditor('first line\nsecond line\nthird line')

    setCursorAtFirstLine(adapter)
    expect(adapter.getCursor()).toMatchObject({ line: 0, ch: 0 })

    setCursorAtLastLine(adapter)
    expect(isCursorAtLastLine(adapter)).toBe(true)
    expect(adapter.getCursor().line).toBe(2)

    adapter.setCursor({ line: 1, ch: 3 })
    expect(adapter.getCursor()).toMatchObject({ line: 1, ch: 3 })

    adapter.setSelection({ line: 1, ch: 0 }, { line: 1, ch: 6 })
    expect(adapter.getSelection()).toBe('second')
    expect(adapter.listSelections()).toHaveLength(1)
    expect(typeof adapter.heightAtLine(1, 'local')).toBe('number')
  })

  it('keeps underscores inside $...$ math out of Emphasis nodes in markdown-math mode', () => {
    const { container, adapter } = mountEditor('Inline $x_1 + x_2$ end.', {
      mode: 'markdown-math'
    })

    expect(container.querySelectorAll('.cm-math-inline').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.tok-emphasis').length).toBe(0)
    const token = adapter.getTokenAt({ line: 0, ch: 10 }, true)
    expect(token.type).toBe('InlineMath')
  })

  it('toggles readOnly state and text direction via compartments', () => {
    const { adapter } = mountEditor('read only test')

    expect(adapter.view.state.readOnly).toBe(false)
    adapter.setOption('readOnly', true)
    expect(adapter.view.state.readOnly).toBe(true)
    expect(adapter.view.contentDOM.getAttribute('contenteditable')).toBe('true')
    adapter.setOption('readOnly', false)
    expect(adapter.view.state.readOnly).toBe(false)

    setTextDirection(adapter, 'rtl')
    expect(adapter.view.contentDOM.getAttribute('dir')).toBe('rtl')
    setTextDirection(adapter, 'ltr')
    expect(adapter.view.contentDOM.getAttribute('dir')).toBe('ltr')
  })

  it('supports replaceRange, change events, undo/redo, and destroy cleanup', () => {
    const { container, adapter } = mountEditor('hello world')
    const onChange = vi.fn()
    adapter.on('change', onChange)

    adapter.replaceRange('Inkiva', { line: 0, ch: 6 }, { line: 0, ch: 11 })
    expect(adapter.getValue()).toBe('hello Inkiva')
    expect(onChange).toHaveBeenCalled()

    adapter.execCommand('undo')
    expect(adapter.getValue()).toBe('hello world')

    adapter.execCommand('redo')
    expect(adapter.getValue()).toBe('hello Inkiva')

    adapter.setSelection({ line: 0, ch: 6 }, { line: 0, ch: 12 })
    adapter.replaceSelection('CM6')
    expect(adapter.getValue()).toBe('hello CM6')

    onChange.mockClear()
    adapter.setValue('fresh document')
    expect(adapter.getValue()).toBe('fresh document')
    expect(onChange).toHaveBeenCalledTimes(1)
    adapter.execCommand('undo')
    expect(adapter.getValue()).toBe('fresh document')

    const domEl = adapter.view.dom as HTMLElement & { cm6Adapter?: unknown }
    expect(domEl.cm6Adapter).toBe(adapter)
    adapter.destroy()
    expect(domEl.cm6Adapter).toBeUndefined()
    expect(container.querySelector('.cm-editor')).toBeNull()
  })

  it('has zero CodeMirror 5 package or source residue in packages/desktop', () => {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(DESKTOP_ROOT, 'package.json'), 'utf8'))
    const allDeps = {
      ...(pkgJson.dependencies ?? {}),
      ...(pkgJson.devDependencies ?? {})
    }
    expect(allDeps.codemirror).toBeUndefined()
    expect(allDeps['@types/codemirror']).toBeUndefined()
    expect(allDeps['@codemirror/state']).toBeTruthy()
    expect(allDeps['@codemirror/view']).toBeTruthy()

    const srcFiles = collectFiles(path.join(DESKTOP_ROOT, 'src'), ['.ts', '.tsx', '.vue', '.css'])
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8')
      expect(content, `${file} should not import codemirror v5`).not.toMatch(
        /from\s+['"]codemirror(?:\/[^'"]*)?['"]/
      )
      expect(content, `${file} should not reference .CodeMirror`).not.toContain('.CodeMirror')
    }

    const bootstrap = fs.readFileSync(path.join(DESKTOP_ROOT, 'src/renderer/src/bootstrap.ts'), 'utf8')
    expect(bootstrap).not.toContain('isCodeMirrorRaceCondition')
  })
})
