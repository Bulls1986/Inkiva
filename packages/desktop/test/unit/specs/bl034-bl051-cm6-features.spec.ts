import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EditorSelection, EditorState } from '@codemirror/state'
import { indentUnit } from '@codemirror/language'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('ced', () => ({
  default: () => 'UTF-8'
}))

vi.mock('electron-log', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))
import codeMirror, {
  type Cm6EditorAdapter,
  createLanguageExtension
} from '@/codeMirror'
import {
  PLAIN_TEXT_EXTENSIONS,
  isPlainTextDocumentPath,
  resolveSourceLanguageMode
} from '@shared/plainTextFiles'
import { hasMarkdownExtension } from 'common/filesystem/paths'
import {
  encodeMarkdownBuffer,
  loadMarkdownFile
} from '../../../src/main/filesystem/markdown'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DESKTOP_ROOT = path.resolve(__dirname, '../../..')

describe('BL-034 & BL-051: CM6 multi-cursor, smart indent & plain-text direct fast-open', () => {
  const activeAdapters: Cm6EditorAdapter[] = []
  const containers: HTMLElement[] = []
  const tempDirs: string[] = []

  const mountEditor = (value: string, options: Record<string, unknown> = {}) => {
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
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BL-034: supports multiple selections and simultaneous multi-cursor replacement', () => {
    const { adapter } = mountEditor('foo bar foo baz')

    adapter.view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.range(0, 3),
        EditorSelection.range(8, 11)
      ])
    })

    expect(adapter.listSelections()).toHaveLength(2)
    adapter.replaceSelection('qux')
    expect(adapter.getValue()).toBe('qux bar qux baz')
  })

  it('BL-034: selectNextOccurrence adds the next matching token to selections', () => {
    const { adapter } = mountEditor('alpha beta alpha gamma')

    adapter.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 5 })
    expect(adapter.listSelections()).toHaveLength(1)

    adapter.execCommand('selectNextOccurrence')
    expect(adapter.listSelections()).toHaveLength(2)

    adapter.replaceSelection('omega')
    expect(adapter.getValue()).toBe('omega beta omega gamma')
  })

  it('BL-034: configures tabSize and indentUnit dynamically via options', () => {
    const { adapter } = mountEditor('line 1', { tabSize: 4 })

    expect(adapter.view.state.facet(EditorState.tabSize)).toBe(4)
    expect(adapter.view.state.facet(indentUnit)).toBe('    ')

    adapter.setOption('tabSize', 2)
    expect(adapter.view.state.facet(EditorState.tabSize)).toBe(2)
    expect(adapter.view.state.facet(indentUnit)).toBe('  ')
  })

  it('BL-051: classifies .json/.yaml/.yml/.toml/.txt as plain-text engineering files', () => {
    expect(PLAIN_TEXT_EXTENSIONS).toEqual(['json', 'yaml', 'yml', 'toml', 'txt'])

    for (const ext of ['json', 'yaml', 'yml', 'toml', 'txt', 'JSON', 'YAML', 'TOML']) {
      const file = `/repo/config/settings.${ext}`
      expect(isPlainTextDocumentPath(file)).toBe(true)
      expect(hasMarkdownExtension(file)).toBe(true)
    }

    expect(isPlainTextDocumentPath('/repo/README.md')).toBe(false)
    expect(isPlainTextDocumentPath('/repo/notes.markdown')).toBe(false)
    expect(isPlainTextDocumentPath(null)).toBe(false)

    expect(resolveSourceLanguageMode('/repo/package.json')).toBe('json')
    expect(resolveSourceLanguageMode('/repo/config.yaml')).toBe('yaml')
    expect(resolveSourceLanguageMode('/repo/config.yml')).toBe('yaml')
    expect(resolveSourceLanguageMode('/repo/Cargo.toml')).toBe('toml')
    expect(resolveSourceLanguageMode('/repo/notes.txt')).toBe('text')
    expect(resolveSourceLanguageMode('/repo/README.md')).toBe('markdown-math')
  })

  it('BL-051: supports toml StreamLanguage and zero-overhead text mode without mutating content', () => {
    expect(createLanguageExtension('toml')).toBeTruthy()
    expect(createLanguageExtension('text')).toEqual([])

    const tomlSample = '[package]\nname = "inkiva"\nversion = "0.13.0"\n'
    const { adapter } = mountEditor(tomlSample, { mode: 'toml' })
    expect(adapter.getValue()).toBe(tomlSample)

    adapter.setOption('mode', 'text')
    expect(adapter.getValue()).toBe(tomlSample)
  })

  it('BL-051: routes plain-text tabs directly to SourceCode and skips Muya in editorWithTabs & status bar', () => {
    const tabsVue = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'src/renderer/src/components/editorWithTabs/index.vue'),
      'utf8'
    )
    expect(tabsVue).toContain('v-if="!isExtremeDocument && !isPlainTextDocument"')
    expect(tabsVue).toContain('v-if="(sourceCode || isPlainTextDocument) && !isExtremeDocument"')
    expect(tabsVue).toContain('isPlainTextDocument.value && !intent.target')

    const statusBarVue = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'src/renderer/src/components/statusBar/EditorStatusBar.vue'),
      'utf8'
    )
    expect(statusBarVue).toContain('isPlainTextDocumentPath')
    expect(statusBarVue).toContain(':disabled="isPlainTextDocument"')
    expect(statusBarVue).toContain("t('statusBar.plainTextMode')")
  })

  it('BL-051: preserves exact bytes when loading and saving .json/.toml/.yaml/.txt without Markdown reformat', async() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkiva-bl051-'))
    tempDirs.push(dir)

    const samples: Array<[string, string]> = [
      ['sample.json', '{\n  "name": "inkiva",\n  "tags": ["a", "b"]\n}'],
      ['sample.toml', '[tool.inkiva]\r\nenabled = true\r\n'],
      ['sample.yaml', 'key: value\nitems:\n  - one\n'],
      ['sample.txt', 'plain line 1\n# not a heading\n']
    ]

    for (const [filename, rawText] of samples) {
      const filePath = path.join(dir, filename)
      fs.writeFileSync(filePath, rawText, 'utf8')
      const loaded = await loadMarkdownFile(filePath, 'lf', true, 2, false)
      const encoded = encodeMarkdownBuffer(loaded.markdown, {
        adjustLineEndingOnSave: loaded.adjustLineEndingOnSave,
        lineEnding: loaded.lineEnding,
        encoding: loaded.encoding
      })
      expect(encoded.toString('utf8')).toBe(rawText)
    }
  })
})
