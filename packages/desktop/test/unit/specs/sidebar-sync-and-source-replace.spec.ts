import { describe, it, expect, vi, beforeEach } from 'vitest'
import { parse, compileScript } from 'vue/compiler-sfc'
import ts from 'typescript'
import { computed, ref, shallowRef, watch } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import sourceCodeVueRaw from '../../../src/renderer/src/components/editorWithTabs/sourceCode.vue?raw'
import searchResultItemVueRaw from '../../../src/renderer/src/components/sideBar/searchResultItem.vue?raw'

const ipcMocks = vi.hoisted(() => ({
  emit: vi.fn(),
  on: vi.fn(),
  handle: vi.fn(),
  send: vi.fn(),
  invoke: vi.fn(async() => true)
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/inkiva-sidebar-sync-test', on: vi.fn() },
  BrowserWindow: class {},
  dialog: { showMessageBox: vi.fn(), showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  ipcMain: { emit: ipcMocks.emit, on: ipcMocks.on, handle: ipcMocks.handle },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false }
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

vi.mock('electron-window-state', () => ({
  default: vi.fn()
}))

vi.mock('../../../src/main/windows/base', () => ({
  default: class BaseWindowStub {},
  showWindowWhenRendererReady: vi.fn(),
  WindowLifecycle: { LOADING: 'loading', READY: 'ready' },
  WindowType: { EDITOR: 'editor' }
}))

vi.mock('../../../src/main/windows/utils', () => ({
  ensureWindowPosition: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn()
}))

vi.mock('../../../src/main/contextMenu/editor', () => ({
  showEditorContextMenu: vi.fn()
}))

vi.mock('../../../src/main/filesystem/markdown', () => ({
  loadMarkdownFile: vi.fn()
}))

vi.mock('../../../src/main/spellchecker', () => ({
  attachSpellcheckerSessionEvents: vi.fn(),
  setSpellCheckerLanguages: vi.fn()
}))

vi.mock('../../../src/main/config', () => ({
  TITLE_BAR_HEIGHT: 32,
  editorWinOptions: {},
  isLinux: true,
  isOsx: false,
  isWindows: false
}))

vi.mock('ced', () => ({
  default: vi.fn(() => 'UTF-8')
}))

vi.mock('@/bus', () => ({
  default: { emit: vi.fn(), on: vi.fn(), off: vi.fn() }
}))

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn() }
}))

const stripCompiledImports = (content: string): string =>
  content
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '')

const loadSourceCodeBindings = (deps: Record<string, unknown>) => {
  const { descriptor } = parse(sourceCodeVueRaw)
  const compiled = compileScript(descriptor, { id: 'source-replace-test' })
  const js = ts.transpileModule(stripCompiledImports(compiled.content), {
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

const loadSearchResultItemBindings = (deps: Record<string, unknown>) => {
  const { descriptor } = parse(searchResultItemVueRaw)
  const compiled = compileScript(descriptor, { id: 'search-result-item-test' })
  const js = ts.transpileModule(stripCompiledImports(compiled.content), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText
  // eslint-disable-next-line no-new-func
  const factory = new Function(
    '__deps',
    'exports',
    'module',
    `const { _defineComponent, ref, computed, watch, useEditorStore, useNavigationHistoryStore,
      buildNavigationAnchor, activeEditorHost, isImeComposing, formatRelativeSearchPath,
      middleTruncatePath, storeToRefs, bus, useI18n, ArrowRight } = __deps
    ${js}`
  )
  const mod = { exports: {} as Record<string, unknown> }
  factory(deps, mod.exports, mod)
  return mod.exports as {
    default: {
      setup: (
        props: { searchResult: unknown },
        ctx: { expose: () => void }
      ) => {
        handleSearchResultClick: (match: {
          range: [[number, number], [number, number]]
          lineText: string
        }) => void
      }
    }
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

describe('P0-2 EditorWindow.changeOpenedFilePaths real behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('updates single-file and directory-prefix moves while leaving unrelated/unopened files untouched', async() => {
    const { default: EditorWindow } = await import('../../../src/main/windows/editor')
    const fakeWin = { id: 7 }
    const opened = [
      '/vault/a.md',
      '/vault/docs/one.md',
      '/vault/docs-other/keep.md'
    ]
    const instance = Object.create(EditorWindow.prototype) as {
      _openedFiles: string[]
      browserWindow: typeof fakeWin
      _getOpeningPathKey: (p: string) => string
      changeOpenedFilePaths: (src: string, dest: string, pathKind?: 'file' | 'directory') => void
    }
    instance._openedFiles = opened
    instance.browserWindow = fakeWin
    instance._getOpeningPathKey = (p: string) => p

    // Single file move
    instance.changeOpenedFilePaths('/vault/a.md', '/vault/renamed-a.md', 'file')
    expect(opened).toEqual([
      '/vault/renamed-a.md',
      '/vault/docs/one.md',
      '/vault/docs-other/keep.md'
    ])
    expect(ipcMocks.emit).toHaveBeenCalledWith('watcher-unwatch-file', fakeWin, '/vault/a.md')
    expect(ipcMocks.emit).toHaveBeenCalledWith('watcher-watch-file', fakeWin, '/vault/renamed-a.md')

    // Directory move updates children only, never sibling prefix `docs-other` or unopened files
    ipcMocks.emit.mockClear()
    instance.changeOpenedFilePaths('/vault/docs', '/vault/archive/docs', 'directory')
    expect(opened).toEqual([
      '/vault/renamed-a.md',
      '/vault/archive/docs/one.md',
      '/vault/docs-other/keep.md'
    ])
    expect(ipcMocks.emit).toHaveBeenCalledWith('watcher-unwatch-file', fakeWin, '/vault/docs/one.md')
    expect(ipcMocks.emit).toHaveBeenCalledWith('watcher-watch-file', fakeWin, '/vault/archive/docs/one.md')
    expect(ipcMocks.emit).toHaveBeenCalledTimes(2)

    // Unopened file move is a no-op
    ipcMocks.emit.mockClear()
    instance.changeOpenedFilePaths('/vault/unopened.md', '/vault/unopened2.md', 'file')
    expect(opened).toHaveLength(3)
    expect(ipcMocks.emit).not.toHaveBeenCalled()
  })
})

describe('P1-5 project.ts unlinkDir sync behavior', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    ;(globalThis as unknown as { window?: Record<string, unknown> }).window = {
      electron: {
        process: { platform: 'linux', env: {} },
        ipcRenderer: { send: ipcMocks.send, on: ipcMocks.on, invoke: ipcMocks.invoke }
      },
      path: {
        sep: '/',
        isAbsolute: (v: string) => v.startsWith('/'),
        normalize: (v: string) => v.replace(/\\/g, '/'),
        basename: (v: string) => v.split(/[\\/]/).at(-1) ?? v,
        dirname: (v: string) => {
          const i = v.lastIndexOf('/')
          return i > 0 ? v.slice(0, i) : '/'
        },
        join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
        relative: (from: string, to: string) => to.replace(from, '').replace(/^\//, '')
      },
      fileUtils: {
        isSamePathSync: (a: string, b: string) => a === b,
        isChildOfDirectory: (dir: string, file: string) => file.startsWith(`${dir}/`)
      }
    }
  })

  it('calls SET_SAVE_STATUS_WHEN_REMOVE with isDirectory: true when unlinkDir arrives', async() => {
    const { useProjectStore } = await import('@/store/project')
    const { useEditorStore } = await import('@/store/editor')
    const projectStore = useProjectStore()
    const editorStore = useEditorStore()
    const removeSpy = vi.spyOn(editorStore, 'SET_SAVE_STATUS_WHEN_REMOVE').mockImplementation(() => {})

    projectStore.projectTree = {
      pathname: '/vault',
      name: 'vault',
      isDirectory: true,
      isFile: false,
      isMarkdown: false,
      folders: [
        {
          pathname: '/vault/notes',
          name: 'notes',
          isDirectory: true,
          isFile: false,
          isMarkdown: false,
          folders: [],
          files: []
        }
      ],
      files: []
    }
    projectStore.LISTEN_FOR_UPDATE_PROJECT()

    const treeHandler = ipcMocks.on.mock.calls.find(
      ([channel]) => channel === 'mt::update-object-tree'
    )?.[1] as ((_: unknown, payload: unknown) => void) | undefined
    expect(treeHandler).toBeTypeOf('function')

    treeHandler?.(null, {
      type: 'unlinkDir',
      change: { pathname: '/vault/notes' }
    })

    await vi.waitFor(
      () => {
        expect(removeSpy).toHaveBeenCalledWith({ pathname: '/vault/notes', isDirectory: true })
      },
      { timeout: 2000 }
    )
  })
})

describe('P1-3 & P1-4 sourceCode.vue search/replace and regex safety', () => {
  it('handles replaceValue single replace and replace-all via operation+replaceRange while updating search matches', () => {
    const h = createSourceHarness('foo 1 foo 2 foo 3\n')
    expect(h.busHandlers.get('replaceValue')?.length ?? 0).toBe(1)

    h.bus.emit('searchValue', { value: 'foo', opt: {} })
    expect(h.searchResults.at(-1)?.matches).toHaveLength(3)
    expect(h.searchResults.at(-1)?.index).toBe(0)

    h.bus.emit('find-action', 'next')
    h.bus.emit('replaceValue', { value: 'bar', opt: { isSingle: true } })
    expect(h.getDoc()).toBe('foo 1 bar 2 foo 3\n')
    expect(h.cm.operation).toHaveBeenCalled()
    expect(h.cm.replaceRange).toHaveBeenCalled()
    expect(h.searchResults.at(-1)?.matches).toHaveLength(2)
    expect(h.searchResults.at(-1)?.index).toBe(1)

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

describe('P2-8 searchResultItem.vue isCollapsed runtime behavior', () => {
  it('computes isCollapsed true only when start and end line and column both match', () => {
    const sendSpy = vi.fn()
    ;(globalThis as unknown as { window?: Record<string, unknown> }).window = {
      path: {
        basename: (p: string, ext = '') => p.split('/').pop()?.replace(ext, '') ?? p,
        extname: (p: string) => (p.includes('.') ? p.slice(p.lastIndexOf('.')) : '')
      },
      fileUtils: { isSamePathSync: (a: string, b: string) => a === b },
      electron: { ipcRenderer: { send: sendSpy } }
    }

    const loaded = loadSearchResultItemBindings({
      _defineComponent: (c: unknown) => c,
      ref,
      computed,
      watch,
      useEditorStore: () => ({
        tabs: ref([]),
        currentFile: ref(null),
        activeTocSlug: null,
        UPDATE_CURRENT_FILE: vi.fn()
      }),
      useNavigationHistoryStore: () => ({ recordJump: vi.fn() }),
      buildNavigationAnchor: () => null,
      activeEditorHost: { value: null },
      isImeComposing: () => false,
      formatRelativeSearchPath: () => '',
      middleTruncatePath: (p: string) => p,
      storeToRefs: (s: Record<string, unknown>) => s,
      bus: { emit: vi.fn() },
      useI18n: () => ({ t: (k: string) => k }),
      ArrowRight: {}
    })

    const bindings = loaded.default.setup(
      { searchResult: { filePath: '/vault/doc.md', matches: [] } },
      { expose: () => {} }
    )

    // Collapsed zero-width match
    bindings.handleSearchResultClick({ range: [[2, 5], [2, 5]], lineText: 'hello' })
    expect(sendSpy).toHaveBeenLastCalledWith('mt::open-file', '/vault/doc.md', {
      cursor: {
        isCollapsed: true,
        anchor: { line: 2, ch: 5 },
        focus: { line: 2, ch: 5 }
      }
    })

    // Same line, different column -> NOT collapsed
    bindings.handleSearchResultClick({ range: [[2, 5], [2, 9]], lineText: 'hello' })
    expect(sendSpy).toHaveBeenLastCalledWith('mt::open-file', '/vault/doc.md', {
      cursor: {
        isCollapsed: false,
        anchor: { line: 2, ch: 5 },
        focus: { line: 2, ch: 9 }
      }
    })

    // Different line, same column -> NOT collapsed
    bindings.handleSearchResultClick({ range: [[2, 5], [4, 5]], lineText: 'hello' })
    expect(sendSpy).toHaveBeenLastCalledWith('mt::open-file', '/vault/doc.md', {
      cursor: {
        isCollapsed: false,
        anchor: { line: 2, ch: 5 },
        focus: { line: 4, ch: 5 }
      }
    })
  })
})
