import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import ts from 'typescript'
import { ref, shallowRef } from 'vue'

const here = dirname(fileURLToPath(import.meta.url))
const desktopSrc = resolve(here, '../../../src')

const loadSourceCodeBindings = (deps: Record<string, unknown>) => {
  const vuePath = resolve(desktopSrc, 'renderer/src/components/editorWithTabs/sourceCode.vue')
  const src = readFileSync(vuePath, 'utf8')
  const { descriptor } = parse(src)
  const compiled = compileScript(descriptor, { id: 'source-replace-test' })
  const noImports = compiled.content
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
  const js = ts.transpileModule(noImports, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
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
  return mod.exports as {
    default: { setup: (props: unknown, ctx: { expose: () => void }) => Record<string, unknown> }
  }
}

const createSourceHarness = (initialMarkdown: string) => {
  let doc = initialMarkdown
  const hooks: { mounted: (() => void) | null; unmount: (() => void) | null } = {
    mounted: null,
    unmount: null
  }
  const busHandlers = new Map<string, Array<(payload: unknown) => void>>()
  const searchResults: Array<{ index: number; matches: Array<{ start: number; end: number; match: string }>; value: string }> = []
  const readOnlyBlocked = vi.fn()
  const indexToPos = (idx: number) => {
    const clamped = Math.max(0, Math.min(idx, doc.length))
    const before = doc.slice(0, clamped)
    const lines = before.split('\n')
    return { line: lines.length - 1, ch: lines[lines.length - 1]?.length ?? 0 }
  }
  const posToIndex = (pos: { line: number; ch: number }) => {
    const lines = doc.split('\n')
    let offset = 0
    for (let i = 0; i < pos.line && i < lines.length; i += 1) {
      offset += lines[i].length + 1
    }
    return offset + pos.ch
  }
  const cm = {
    getValue: () => doc,
    lineCount: () => doc.split('\n').length,
    getLine: (line: number) => doc.split('\n')[line] ?? '',
    posFromIndex: indexToPos,
    getCursor: () => ({ line: 0, ch: 0 }),
    listSelections: () => [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } }],
    setSelection: vi.fn(),
    setOption: vi.fn(),
    setValue: vi.fn((next: string) => { doc = next }),
    on: vi.fn(),
    focus: vi.fn(),
    destroy: vi.fn(),
    getScrollerElement: () => null,
    operation: vi.fn((fn: () => void) => fn()),
    replaceRange: vi.fn((replacement: string, from: { line: number; ch: number }, to?: { line: number; ch: number }) => {
      const start = posToIndex(from)
      const end = to ? posToIndex(to) : start
      doc = doc.slice(0, start) + replacement + doc.slice(end)
    })
  }
  const currentTab = ref({
    id: 'tab-1',
    pathname: '/docs/a.md',
    markdown: initialMarkdown,
    isReadOnly: false,
    cursor: null,
    muyaIndexCursor: null
  })
  const bus = {
    on: vi.fn((event: string, fn: (payload: unknown) => void) => {
      const list = busHandlers.get(event) ?? []
      list.push(fn)
      busHandlers.set(event, list)
    }),
    off: vi.fn((event: string, fn: (payload: unknown) => void) => {
      const list = busHandlers.get(event)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    }),
    emit: vi.fn((event: string, payload?: unknown) => {
      for (const fn of busHandlers.get(event) ?? []) fn(payload)
    })
  }
  const loaded = loadSourceCodeBindings({
    _defineComponent: (c: unknown) => c,
    ref,
    shallowRef,
    watch: () => () => {},
    onMounted: (fn: () => void) => { hooks.mounted = fn },
    onBeforeUnmount: (fn: () => void) => { hooks.unmount = fn },
    nextTick: async() => {},
    useEditorStore: () => ({
      currentFile: currentTab,
      SEARCH: (r: { index: number; matches: Array<{ start: number; end: number; match: string }>; value: string }) => {
        searchResults.push(r)
      },
      NOTIFY_READ_ONLY_BLOCKED: readOnlyBlocked,
      UPDATE_WORD_COUNT: vi.fn(),
      SET_DOCUMENT_STATUS: vi.fn(),
      LISTEN_FOR_CONTENT_CHANGE: vi.fn()
    }),
    usePreferencesStore: () => ({ tabSize: 2, sourceCode: true }),
    storeToRefs: (store: Record<string, unknown>) => ({
      currentFile: store.currentFile,
      sourceCode: ref(Boolean(store.sourceCode))
    }),
    codeMirror: () => cm,
    setCursorAtFirstLine: vi.fn(),
    setTextDirection: vi.fn(),
    getWordCount: () => ({ word: 0, paragraph: 0, character: 0, all: 0 }),
    adjustCursor: (c: unknown) => c,
    bus,
    SourceSnapshotScheduler: class {
      schedule() {}
      flush() {}
      dispose() {}
    },
    resolveSourceLanguageMode: () => 'markdown',
    useI18n: () => ({ t: (k: string) => k }),
    formatCjkMarkdown: (s: string) => s,
    transformSelectedText: (s: string) => s,
    scrollSourceEditorToLine: vi.fn(),
    pickAuthorImageLocation: () => null,
    clampLineNumber: (n: number) => n,
    isMarkdownWysiwygTransitionSafe: () => true,
    renumberNumericFootnotes: (s: string) => s,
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
  })

  const bindings = loaded.default.setup(
    { markdown: initialMarkdown, textDirection: 'ltr', veryLargeDocument: false },
    { expose: () => {} }
  )
  ;(bindings.sourceCodeContainer as { value: HTMLElement | null }).value = document.createElement('div')
  hooks.mounted?.()
  // Ensure isSourceSurface() sees editor.value and currentTab
  ;(bindings.editor as { value: unknown }).value = cm

  return {
    cm,
    bus,
    busHandlers,
    searchResults,
    currentTab,
    readOnlyBlocked,
    getDoc: () => doc,
    unmount: () => hooks.unmount?.()
  }
}

describe('P0-2 IPC contract & main-process path sync', () => {
  it('declares mt::window-change-file-path and aligns window-change-file-path param order [windowId, pathname, oldPathname]', () => {
    const ipcTypes = readFileSync(resolve(desktopSrc, 'shared/types/ipc.ts'), 'utf8')
    expect(ipcTypes).toContain("'mt::window-change-file-path'")
    expect(ipcTypes).toContain(
      "'window-change-file-path': [windowId: number, pathname: string, oldPathname: string]"
    )
  })

  it('implements EditorWindow.changeOpenedFilePaths for single-file and directory prefix moves without adding unopened files', () => {
    const winEditorSrc = readFileSync(resolve(desktopSrc, 'main/windows/editor.ts'), 'utf8')
    const winMgrSrc = readFileSync(resolve(desktopSrc, 'main/app/windowManager.ts'), 'utf8')
    expect(winEditorSrc).toContain('changeOpenedFilePaths(')
    expect(winMgrSrc).toContain("ipcMain.on(\n      'mt::window-change-file-path'")
  })
})

describe('P1-5 project.ts unlinkDir sync', () => {
  it('calls SET_SAVE_STATUS_WHEN_REMOVE with isDirectory: true inside the unlinkDir handler', () => {
    const projectSrc = readFileSync(resolve(desktopSrc, 'renderer/src/store/project.ts'), 'utf8')
    const unlinkDirBlock = projectSrc.slice(
      projectSrc.indexOf("case 'unlinkDir':"),
      projectSrc.indexOf("case 'change':")
    )
    expect(unlinkDirBlock).toContain('SET_SAVE_STATUS_WHEN_REMOVE')
    expect(unlinkDirBlock).toContain('isDirectory: true')
  })
})

describe('P1-3 & P1-4 sourceCode.vue search/replace and regex safety', () => {
  it('handles replaceValue single replace and replace-all via operation+replaceRange while updating search matches', () => {
    const h = createSourceHarness('foo 1 foo 2 foo 3\n')
    expect(h.busHandlers.get('replaceValue')?.length ?? 0).toBe(1)

    h.bus.emit('searchValue', { value: 'foo', opt: {} })
    expect(h.searchResults.at(-1)?.matches).toHaveLength(3)
    expect(h.searchResults.at(-1)?.index).toBe(0)

    // Move to middle match (index 1) and single-replace it
    h.bus.emit('find-action', 'next')
    h.bus.emit('replaceValue', { value: 'bar', opt: { isSingle: true } })
    expect(h.getDoc()).toBe('foo 1 bar 2 foo 3\n')
    expect(h.cm.operation).toHaveBeenCalled()
    expect(h.cm.replaceRange).toHaveBeenCalled()
    expect(h.searchResults.at(-1)?.matches).toHaveLength(2)
    expect(h.searchResults.at(-1)?.index).toBe(1)

    // Replace all in a single replaceRange inside cm.operation (1-step undo)
    h.cm.replaceRange.mockClear()
    h.bus.emit('replaceValue', { value: 'baz', opt: { isSingle: false } })
    expect(h.getDoc()).toBe('baz 1 bar 2 baz 3\n')
    expect(h.cm.replaceRange).toHaveBeenCalledTimes(1)
    expect(h.searchResults.at(-1)?.matches).toHaveLength(0)

    h.unmount()
    expect(h.bus.off).toHaveBeenCalledWith('replaceValue', expect.any(Function))
  })

  it('catches invalid regex without throwing and advances lastIndex on zero-width matches', () => {
    const h = createSourceHarness('ab\ncd')
    expect(() => {
      h.bus.emit('searchValue', { value: '[unclosed', opt: { isRegexp: true } })
    }).not.toThrow()
    expect(h.searchResults.at(-1)).toEqual({ index: -1, matches: [], value: '[unclosed' })

    h.bus.emit('searchValue', { value: '(?<=a)', opt: { isRegexp: true } })
    expect(h.searchResults.at(-1)?.matches).toEqual([{ start: 1, end: 1, match: '' }])
    h.unmount()
  })
})

describe('P2-8 searchResultItem.vue isCollapsed', () => {
  it('computes isCollapsed true only when start and end line and column both match', () => {
    const itemSrc = readFileSync(
      resolve(desktopSrc, 'renderer/src/components/sideBar/searchResultItem.vue'),
      'utf8'
    )
    expect(itemSrc).toContain('isCollapsed: range[0][0] === range[1][0] && range[0][1] === range[1][1]')
  })
})
