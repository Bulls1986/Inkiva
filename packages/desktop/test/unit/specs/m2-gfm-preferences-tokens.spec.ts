import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ref, shallowRef } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import bundledPrefsJson from '../../../static/preference.json'
import schemaJson from '../../../src/main/preferences/schema.json'
import sourceCodeVueRaw from '../../../src/renderer/src/components/editorWithTabs/sourceCode.vue?raw'
import { attachInkivayaFloatTools } from '../../../src/renderer/src/editor/inkivayaFloatTools'
import { renumberNumericFootnotes } from '@/util/markdownUtils'
import type { EditorHostPort } from '../../../src/renderer/src/editor/EditorHostPort'

const desktopRoot = path.resolve(__dirname, '../../..')

let mockUserDataDir = os.tmpdir()
const mockStoreDisk = new Map<string, string>()

vi.mock('electron', () => ({
  app: { getPath: () => mockUserDataDir },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false }
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('electron-store', () => ({
  default: class MemoryBackedMockStore {
    private filePath: string
    private data: Record<string, unknown>

    constructor(opts: { name?: string; schema?: Record<string, { default?: unknown }> }) {
      const name = opts?.name ?? 'config'
      this.filePath = path.join(mockUserDataDir, `${name}.json`)
      const existing = mockStoreDisk.get(this.filePath)
      this.data = existing ? (JSON.parse(existing) as Record<string, unknown>) : {}
      if (opts?.schema) {
        for (const [key, def] of Object.entries(opts.schema)) {
          if (!Object.prototype.hasOwnProperty.call(this.data, key) && def && 'default' in def) {
            this.data[key] = def.default
          }
        }
      }
    }

    private persist() {
      mockStoreDisk.set(this.filePath, JSON.stringify(this.data, null, 2))
    }

    get store() {
      return { ...this.data }
    }

    set store(next: Record<string, unknown>) {
      this.data = { ...next }
      this.persist()
    }

    get(key: string) {
      return this.data[key]
    }

    set(key: string | Record<string, unknown>, value?: unknown) {
      if (typeof key === 'string') {
        this.data[key] = value
      } else {
        Object.assign(this.data, key)
      }
      this.persist()
    }
  }
}))

const tempDirs: string[] = []
afterEach(async() => {
  document.body.replaceChildren()
  mockStoreDisk.clear()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

const stripImports = (content: string): string =>
  content
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '')

const extractCssBlock = (css: string, selector: string): string => {
  const start = css.indexOf(selector)
  if (start === -1) return ''
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}

describe('BL-017a / BL-017b preferences defaults, migration boundary, footnotes & design tokens', () => {
  it('sets footnote: true and wordCountExcludeFrontmatter: true for fresh installs without overwriting existing user preferences', async() => {
    const bundledPrefs = bundledPrefsJson as Record<string, unknown>
    expect(bundledPrefs.footnote).toBe(true)
    expect(bundledPrefs.wordCountExcludeFrontmatter).toBe(true)

    const schema = schemaJson as Record<string, { default?: unknown }>
    expect(schema.footnote?.default).toBe(true)
    expect(schema.wordCountExcludeFrontmatter?.default).toBe(true)

    const userDir = await mkdtemp(path.join(os.tmpdir(), 'inkiva-m2-pref-'))
    tempDirs.push(userDir)
    mockUserDataDir = userDir
    const initialPrefs = JSON.stringify({ footnote: false, fontSize: 16 })
    await writeFile(path.join(userDir, 'preferences.json'), initialPrefs, 'utf8')
    mockStoreDisk.set(path.join(userDir, 'preferences.json'), initialPrefs)

    const { default: Preference } = await import('../../../src/main/preferences/index')
    const pref = new Preference({ preferencesPath: userDir })
    const all = pref.getAll() as unknown as Record<string, unknown>
    expect(all.footnote).toBe(false)
    expect(all.wordCountExcludeFrontmatter).toBe(true)
  })

  it('defines --color-important, --color-important-text, and --color-important-soft across Light, Paper, and Dark themes', async() => {
    const tokensCssRaw = await readFile(
      path.join(desktopRoot, 'src/renderer/src/assets/styles/design-tokens.css'),
      'utf8'
    )
    const light = extractCssBlock(tokensCssRaw, ':root {')
    const paper = extractCssBlock(tokensCssRaw, ":root[data-inkiva-appearance='paper']")
    const dark = extractCssBlock(tokensCssRaw, ":root[data-inkiva-appearance='dark']")

    expect(light).toContain('--color-important: #6B46C1')
    expect(light).toContain('--color-important-text: #5B35B2')
    expect(light).toContain('--color-important-soft:')

    expect(paper).toContain('--color-important: #6445A8')
    expect(paper).toContain('--color-important-text: #553896')
    expect(paper).toContain('--color-important-soft:')

    expect(dark).toContain('--color-important: #B899F0')
    expect(dark).toContain('--color-important-text: #C9B2F6')
    expect(dark).toContain('--color-important-soft:')
  })

  it('sourceCode.vue renumbers numeric footnotes via operation+replaceRange (+renumberFootnotes) instead of setValue', () => {
    const { descriptor } = parse(sourceCodeVueRaw)
    const compiled = compileScript(descriptor, { id: 'm2-footnote-test' })
    const js = ts.transpileModule(stripImports(compiled.content), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText

    let doc = 'Text [^3] and [^1].\n\n[^3]: Third\n[^1]: First\n'
    const hooks: { mounted: (() => void) | null } = { mounted: null }
    const busHandlers = new Map<string, Array<() => void>>()
    const cm = {
      getValue: () => doc,
      lineCount: () => doc.split('\n').length,
      lastLine: () => doc.split('\n').length - 1,
      getLine: (line: number) => doc.split('\n')[line] ?? '',
      getCursor: () => ({ line: 0, ch: 0 }),
      listSelections: () => [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } }],
      getScrollInfo: () => ({ left: 0, top: 0 }),
      setSelection: vi.fn(),
      setCursor: vi.fn(),
      scrollTo: vi.fn(),
      setOption: vi.fn(),
      setValue: vi.fn((next: string) => { doc = next }),
      on: vi.fn(),
      focus: vi.fn(),
      destroy: vi.fn(),
      getScrollerElement: () => null,
      operation: vi.fn((fn: () => void) => fn()),
      replaceRange: vi.fn((next: string) => { doc = next })
    }
    const deps: Record<string, unknown> = {
      _defineComponent: (c: unknown) => c,
      ref,
      shallowRef,
      watch: () => () => {},
      onMounted: (fn: () => void) => { hooks.mounted = fn },
      onBeforeUnmount: () => {},
      nextTick: async() => {},
      useEditorStore: () => ({
        currentFile: ref({ id: 'tab-fn', pathname: '/a.md', markdown: doc, isReadOnly: false }),
        SEARCH: vi.fn(),
        NOTIFY_READ_ONLY_BLOCKED: vi.fn(),
        UPDATE_WORD_COUNT: vi.fn(),
        SET_DOCUMENT_STATUS: vi.fn(),
        LISTEN_FOR_CONTENT_CHANGE: vi.fn()
      }),
      usePreferencesStore: () => ({ tabSize: 2, sourceCode: true }),
      storeToRefs: (s: Record<string, unknown>) => ({
        currentFile: s.currentFile,
        sourceCode: ref(true)
      }),
      codeMirror: () => cm,
      setCursorAtFirstLine: vi.fn(),
      setTextDirection: vi.fn(),
      getWordCount: () => ({ word: 0, paragraph: 0, character: 0, all: 0 }),
      adjustCursor: (c: unknown) => c,
      bus: {
        on: (ev: string, fn: () => void) => {
          const list = busHandlers.get(ev) ?? []
          list.push(fn)
          busHandlers.set(ev, list)
        },
        off: vi.fn(),
        emit: vi.fn()
      },
      SourceSnapshotScheduler: class { schedule() {} flush() {} dispose() {} },
      resolveSourceLanguageMode: () => 'markdown',
      useI18n: () => ({ t: (k: string) => k }),
      formatCjkMarkdown: (s: string) => ({ markdown: s, changed: false }),
      transformSelectedText: (s: string) => s,
      scrollSourceEditorToLine: vi.fn(),
      pickAuthorImageLocation: () => null,
      clampLineNumber: (n: number) => n,
      isMarkdownWysiwygTransitionSafe: () => true,
      renumberNumericFootnotes,
      EXTREME_DOCUMENT_VIEWPORT_MARGIN: 10,
      documentRevisionSnapshots: {
        set: vi.fn(),
        clear: vi.fn(),
        currentRevision: () => 0,
        getWordCount: (_id: string, _rev: number, compute: () => unknown) => compute(),
        readMarkdown: () => null,
        seedMarkdown: vi.fn(),
        readWordCount: () => null
      }
    }

    // eslint-disable-next-line no-new-func
    const factory = new Function(
      '__deps',
      'exports',
      'module',
      `const { _defineComponent, ref, shallowRef, watch, onMounted, onBeforeUnmount, nextTick,
        useEditorStore, usePreferencesStore, storeToRefs, codeMirror,
        setCursorAtFirstLine, setTextDirection, getWordCount, adjustCursor, bus,
        SourceSnapshotScheduler, resolveSourceLanguageMode,
        useI18n, formatCjkMarkdown, transformSelectedText, scrollSourceEditorToLine,
        pickAuthorImageLocation, clampLineNumber, isMarkdownWysiwygTransitionSafe,
        renumberNumericFootnotes, EXTREME_DOCUMENT_VIEWPORT_MARGIN, documentRevisionSnapshots } = __deps
      ${js}`
    )
    const mod = { exports: {} as Record<string, unknown> }
    factory(deps, mod.exports, mod)
    const comp = mod.exports.default as {
      setup: (p: unknown, ctx: { expose: () => void }) => Record<string, unknown>
    }
    const bindings = comp.setup({ markdown: doc, textDirection: 'ltr', veryLargeDocument: false }, { expose: () => {} })
    ;(bindings.sourceCodeContainer as { value: HTMLElement | null }).value = document.createElement('div')
    hooks.mounted?.()
    ;(bindings.editor as { value: unknown }).value = cm

    for (const fn of busHandlers.get('renumberFootnotes') ?? []) fn()
    expect(cm.operation).toHaveBeenCalled()
    expect(cm.setValue).not.toHaveBeenCalled()
    expect(cm.replaceRange).toHaveBeenCalledWith(
      expect.stringContaining('[^1]'),
      { line: 0, ch: 0 },
      expect.any(Object),
      '+renumberFootnotes'
    )
  })

  it('defines :focus-visible outlines on callout/frontmatter toggles and displays footnote hover card in inkivayaFloatTools', async() => {
    const blockSyntaxCssRaw = await readFile(
      path.join(desktopRoot, 'src/renderer/src/assets/styles/blockSyntax.css'),
      'utf8'
    )
    expect(blockSyntaxCssRaw).toContain('.mu-callout-toggle:focus-visible')
    expect(blockSyntaxCssRaw).toContain('.mu-frontmatter-toggle:focus-visible')

    const container = document.createElement('div')
    const sup = document.createElement('sup')
    sup.className = 'mu-inline-footnote-identifier'
    sup.setAttribute('data-footnote-id', '1')
    sup.textContent = '1'
    container.appendChild(sup)
    document.body.appendChild(container)

    const markdown = 'Hello[^1]\n\n[^1]: Real footnote definition'
    const host = {
      kernel: 'inkivaya',
      captureSnapshot: () => ({
        docVersion: 1,
        toUtf8Chunks: function * () {},
        toMarkdownString: () => markdown,
        release: () => {}
      }),
      setContent: () => {},
      replaceContent: () => {},
      setOptions: () => {},
      focus: () => {},
      on: () => () => {}
    } as unknown as EditorHostPort

    const handle = attachInkivayaFloatTools({
      container,
      host,
      isReadOnly: () => false
    })
    sup.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const card = document.querySelector('.mu-footnote-tool')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain('Footnote [^1]')
    expect(card?.textContent).toContain('Real footnote definition')
    handle.dispose()
  })
})
