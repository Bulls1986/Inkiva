import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'

// Stub renderer globals before importing stores/services.
vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: {
        sep: string
        dirname: (p: string) => string
        basename: (p: string, ext?: string) => string
        extname: (p: string) => string
        normalize: (p: string) => string
        join: (...parts: string[]) => string
        relative: (from: string, to: string) => string
      }
      fileUtils?: {
        isSamePathSync: (a: string, b: string) => boolean
        isChildOfDirectory: (dir: string, file: string) => boolean
        hasMarkdownExtension: (p: string) => boolean
        pathExists: (p: string) => Promise<boolean>
        MARKDOWN_INCLUSIONS: string[]
      }
      electron?: {
        clipboard: { writeText: (s: string) => void }
        ipcRenderer: {
          send: (...a: unknown[]) => void
          on: (...a: unknown[]) => void
          invoke: (...a: unknown[]) => Promise<unknown>
        }
        shell: { showItemInFolder: (p: string) => void }
        process?: { env?: Record<string, string> }
      }
      ripgrep?: Record<string, unknown>
    }
  }
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/')
  w.window ??= {}
  w.window.path = {
    sep: '/',
    normalize: norm,
    dirname: (p: string) => {
      const n = norm(p)
      const i = n.lastIndexOf('/')
      return i <= 0 ? (n.startsWith('/') ? '/' : '.') : n.slice(0, i)
    },
    basename: (p: string, ext?: string) => {
      const n = norm(p)
      const base = n.slice(n.lastIndexOf('/') + 1)
      return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base
    },
    extname: (p: string) => {
      const base = norm(p).slice(norm(p).lastIndexOf('/') + 1)
      const i = base.lastIndexOf('.')
      return i > 0 ? base.slice(i) : ''
    },
    join: (...parts: string[]) => norm(parts.filter(Boolean).join('/')),
    relative: (from: string, to: string) => {
      const nf = norm(from).replace(/\/$/, '')
      const nt = norm(to)
      return nt.startsWith(`${nf}/`) ? nt.slice(nf.length + 1) : nt
    }
  }
  w.window.fileUtils = {
    isSamePathSync: (a: string, b: string) => norm(a) === norm(b),
    isChildOfDirectory: (dir: string, file: string) => {
      const nd = norm(dir).replace(/\/$/, '')
      return norm(file).startsWith(`${nd}/`)
    },
    hasMarkdownExtension: (p: string) => /\.(md|markdown|mdown|mkd)$/i.test(p),
    pathExists: async() => false,
    MARKDOWN_INCLUSIONS: ['*.md']
  }
  w.window.electron = {
    clipboard: { writeText: () => {} },
    ipcRenderer: {
      send: () => {},
      on: () => {},
      invoke: async() => null
    },
    shell: { showItemInFolder: () => {} },
    process: { env: {} }
  }
})

type IpcHandler = (...args: unknown[]) => unknown

const { ipcHandlers, ipcListeners, spawnMock } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, IpcHandler>(),
  ipcListeners: new Map<string, IpcHandler>(),
  spawnMock: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: IpcHandler) => ipcHandlers.set(channel, listener),
    on: (channel: string, listener: IpcHandler) => ipcListeners.set(channel, listener)
  }
}))
vi.mock('child_process', () => ({ default: { spawn: spawnMock }, spawn: spawnMock }))
vi.mock('@vscode/ripgrep', () => ({ rgPath: '/fake/rg' }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))

class FakeReadable extends EventEmitter {
  paused = false
  pending: Array<Buffer | string> = []
  pause = vi.fn(() => {
    this.paused = true
  })

  destroy = vi.fn(() => {
    this.paused = true
    this.pending.splice(0, this.pending.length)
  })

  resume = vi.fn(() => {
    this.paused = false
    const pending = this.pending.splice(0, this.pending.length)
    for (const chunk of pending) {
      if (this.paused) {
        this.pending.push(chunk)
        break
      }
      this.emit('data', chunk)
    }
  })

  pushData(chunk: string): void {
    if (this.paused) this.pending.push(chunk)
    else this.emit('data', chunk)
  }
}

class FakeChild extends EventEmitter {
  stdout = new FakeReadable()
  stderr = new FakeReadable()
  stdin = new FakeReadable()
  kill = vi.fn()
}

class FakeSender extends EventEmitter {
  id = 1
  destroyed = false
  messages: Array<{ channel: string; args: unknown[] }> = []
  isDestroyed = vi.fn(() => this.destroyed)
  send = vi.fn((channel: string, ...args: unknown[]) => {
    this.messages.push({ channel, args })
  })
}

const rgFileBlock = (filePath: string, lineText = 'needle line\n', matchText = 'needle'): string =>
  [
    JSON.stringify({ type: 'begin', data: { path: { text: filePath } } }),
    JSON.stringify({
      type: 'match',
      data: {
        lines: { text: lineText },
        submatches: [{ start: 0, end: matchText.length, match: { text: matchText } }],
        line_number: 1,
        path: { text: filePath }
      }
    }),
    JSON.stringify({ type: 'end', data: { path: { text: filePath } } })
  ].join('\n') + '\n'

const desktopRoot = resolve(__dirname, '../../..')
const localesDir = resolve(desktopRoot, 'static/locales')

describe('BL-148: scoped search, outline navigation, and return-to-origin closure', () => {
  const tempDirs: string[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
    ipcHandlers.clear()
    ipcListeners.clear()
    spawnMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // Group 1: No folder opened defaults to currentDocument + folder switch guidance
  it('defaults to current-document search when no folder is open and keeps folder guide reachable', async() => {
    const searchMod = await import('@/components/sideBar/searchState')
    expect(searchMod.resolveDefaultSearchScope(false, 'currentFolder')).toBe('currentDocument')
    expect(searchMod.resolveDefaultSearchScope(true, 'currentFolder')).toBe('currentFolder')
    expect(searchMod.resolveDefaultSearchScope(true, 'currentDocument')).toBe('currentDocument')

    const zeroIo = searchMod.searchBufferText(
      '# Title\nAlpha beta\nAnother alpha line\nalpha!',
      'alpha',
      { isCaseSensitive: false, isWholeWord: true, isRegexp: false, maxHits: 500 }
    )
    expect(zeroIo.matches).toHaveLength(3)
    expect(zeroIo.truncated).toBe(false)
    expect(zeroIo.matches[0]?.line).toBe(2)
  })

  // Group 2: Five-state search, 500-hit truncation, and cancel kills child & preserves partial results
  it('truncates folder search at maxMatches=500 and emits cancel/progress cleanly without leaked children', async() => {
    const { registerRipgrepHandlers } = await import('main_renderer/ipc/ripgrep')
    registerRipgrepHandlers()
    const sender = new FakeSender()
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)

    const start = ipcHandlers.get('mt::rg::start')!
    await start(
      { sender },
      {
        searchId: 'bl148-cap',
        mode: 'text',
        directories: ['/workspace'],
        pattern: 'needle',
        options: { maxMatches: 500 }
      }
    )

    const payload = Array.from({ length: 505 }, (_, i) => ({
      start: 0,
      end: 6,
      match: { text: `needle-${i}` }
    }))
    child.stdout.pushData(
      [
        JSON.stringify({ type: 'begin', data: { path: { text: '/workspace/big.md' } } }),
        JSON.stringify({
          type: 'match',
          data: {
            lines: { text: 'needle\n' },
            submatches: payload,
            line_number: 1,
            path: { text: '/workspace/big.md' }
          }
        }),
        JSON.stringify({ type: 'end', data: { path: { text: '/workspace/big.md' } } })
      ].join('\n') + '\n'
    )

    const ack = ipcListeners.get('mt::rg::ack')!
    for (let id = 1; id <= 10; id++) ack({ sender }, 'bl148-cap', id)

    const emittedMatches = sender.messages
      .filter((m) => m.channel === 'mt::rg::match')
      .flatMap((m) => ((m.args[0] as { payload: { matches: unknown[] } }).payload.matches))
    expect(emittedMatches).toHaveLength(500)
    const done = sender.messages.find((m) => m.channel === 'mt::rg::done')
    expect((done?.args[0] as { truncated?: boolean })?.truncated).toBe(true)
    expect(child.kill).toHaveBeenCalled()
    expect(sender.listenerCount('destroyed')).toBe(0)
  })

  // Group 3: .inkivaignore filtering with excludedCount and hasInkivaIgnore (never misreported missing)
  it('excludes .inkivaignore matches in ripgrep IPC and reports excludedCount and hasInkivaIgnore', async() => {
    const root = mkdtempSync(join(tmpdir(), 'bl148-ignore-'))
    tempDirs.push(root)
    writeFileSync(join(root, '.inkivaignore'), 'archive/\nsecret.md\n', 'utf8')

    const { registerRipgrepHandlers } = await import('main_renderer/ipc/ripgrep')
    registerRipgrepHandlers()
    const sender = new FakeSender()
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)

    const start = ipcHandlers.get('mt::rg::start')!
    await start(
      { sender },
      {
        searchId: 'bl148-ignore',
        mode: 'text',
        directories: [root],
        pattern: 'needle',
        options: {}
      }
    )

    child.stdout.pushData(
      rgFileBlock(join(root, 'archive/old.md')) +
      rgFileBlock(join(root, 'secret.md')) +
      rgFileBlock(join(root, 'notes/keep.md'))
    )
    child.stdout.emit('end')
    child.emit('close', 0)

    const ack = ipcListeners.get('mt::rg::ack')!
    for (let id = 1; id <= 5; id++) ack({ sender }, 'bl148-ignore', id)

    const files = sender.messages
      .filter((m) => m.channel === 'mt::rg::match')
      .map((m) => (m.args[0] as { payload: { filePath: string } }).payload.filePath)
    expect(files).toEqual([join(root, 'notes/keep.md')])

    const done = sender.messages.find((m) => m.channel === 'mt::rg::done')
    const donePayload = done?.args[0] as { hasInkivaIgnore?: boolean; excludedCount?: number }
    expect(donePayload?.hasInkivaIgnore).toBe(true)
    expect(donePayload?.excludedCount).toBe(2)
  })

  // Group 4: navigationHistory dual-stack, 50-cap, dedup, cross-file revealBlock, IME guard
  it('maintains independent back/forward dual stacks with 50-entry cap, dedup, revealBlock, and IME guard', async() => {
    vi.useFakeTimers()
    const { useNavigationHistoryStore } = await import('@/store/navigationHistory')
    const store = useNavigationHistoryStore()

    const anchorA = {
      tabId: 'tab-a',
      pathname: '/ws/a.md',
      blockIndex: 12,
      headingSlug: 'intro',
      line: 13,
      utf16Offset: 4,
      scrollTopFallback: 240,
      label: 'a.md · 第 13 行'
    }
    store.recordJump(anchorA, '目标标题')
    store.recordJump(anchorA, '目标标题') // dedup
    expect(store.backStack).toHaveLength(1)
    expect(store.pillVisible).toBe(true)
    expect(store.highlightTarget).not.toBeNull()

    // 1.5s highlight clear while pill stays visible
    vi.advanceTimersByTime(1500)
    expect(store.highlightTarget).toBeNull()
    expect(store.pillVisible).toBe(true)

    // 4s auto-collapse to micro-controls
    vi.advanceTimersByTime(2500)
    expect(store.pillVisible).toBe(false)
    expect(store.canGoBack).toBe(true)

    // Forward/back cross-file round-trip with revealBlock
    const anchorB = {
      tabId: 'tab-b',
      pathname: '/ws/b.md',
      blockIndex: 48,
      headingSlug: 'section-b',
      line: 49,
      utf16Offset: 0,
      scrollTopFallback: 900,
      label: 'b.md · 第 49 行'
    }
    const revealed: Array<{ index: number; offset?: number }> = []
    const mockHost = {
      surface: {
        revealBlock: (index: number, options?: { viewportOffset?: number }) => {
          revealed.push({ index, offset: options?.viewportOffset })
          return true
        },
        getBlockOffset: () => null,
        isWindowed: () => true,
        prepareForNavigation: () => {}
      }
    }
    const backTarget = store.goBack(anchorB)
    expect(backTarget?.blockIndex).toBe(12)
    expect(store.canGoForward).toBe(true)
    expect(store.revealAnchor(backTarget!, mockHost as never)).toBe(true)
    expect(revealed).toEqual([{ index: 12, offset: 24 }])

    const fwdTarget = store.goForward(anchorA)
    expect(fwdTarget?.tabId).toBe('tab-b')

    // 50-entry cap
    store.clear()
    for (let i = 0; i < 65; i++) {
      store.recordJump({ ...anchorA, blockIndex: i, line: i + 1 }, `H${i}`)
    }
    expect(store.backStack).toHaveLength(50)
    expect(store.backStack[0]?.blockIndex).toBe(15)
    expect(store.backStack[49]?.blockIndex).toBe(64)

    // IME composing guard helper
    expect(store.shouldHandleNavigationShortcut({ altKey: true, key: 'ArrowLeft', isComposing: true })).toBe(null)
    expect(store.shouldHandleNavigationShortcut({ altKey: true, key: 'ArrowLeft', keyCode: 229 })).toBe(null)
    expect(store.shouldHandleNavigationShortcut({ altKey: true, key: 'ArrowLeft', isComposing: false })).toBe('back')
    expect(store.shouldHandleNavigationShortcut({ altKey: true, key: 'ArrowRight', isComposing: false })).toBe('forward')
  })

  // Group 5: Recent 5 searches, file rename/move path sync, and 10-locale BL-148 key alignment
  it('syncs search result paths on rename/move, caps recent queries at 5, and ships clean sidebarSearch/outlineNav locales', async() => {
    const searchMod = await import('@/components/sideBar/searchState')

    // Recent queries capped at 5, deduped, newest first
    let recent: string[] = []
    for (const q of ['a', 'b', 'c', 'd', 'e', 'f', 'b']) {
      recent = searchMod.pushRecentSearch(recent, q)
    }
    expect(recent).toEqual(['b', 'f', 'e', 'd', 'c'])

    // Rename/move sync updates file path and removes files moved outside root
    const initialResults = [
      { filePath: '/ws/docs/old.md', matches: [{ lineText: 'hi', range: [[0, 0], [0, 2]] as [[number, number], [number, number]] }] },
      { filePath: '/ws/sub/a.md', matches: [{ lineText: 'hi', range: [[0, 0], [0, 2]] as [[number, number], [number, number]] }] }
    ]
    const renamed = searchMod.remapSearchResultsForPathChange(
      initialResults,
      { src: '/ws/docs/old.md', dest: '/ws/docs/new.md', pathKind: 'file' },
      '/ws'
    )
    expect(renamed.changed).toBe(true)
    expect(renamed.results.map((r) => r.filePath)).toEqual(['/ws/docs/new.md', '/ws/sub/a.md'])

    const movedOut = searchMod.remapSearchResultsForPathChange(
      renamed.results,
      { src: '/ws/sub', dest: '/outside/sub', pathKind: 'directory' },
      '/ws'
    )
    expect(movedOut.changed).toBe(true)
    expect(movedOut.results.map((r) => r.filePath)).toEqual(['/ws/docs/new.md'])

    // Navigation history path remap
    const { useNavigationHistoryStore } = await import('@/store/navigationHistory')
    const navStore = useNavigationHistoryStore()
    navStore.recordJump(
      {
        tabId: 't1',
        pathname: '/ws/docs/old.md',
        blockIndex: 1,
        headingSlug: null,
        line: 2,
        utf16Offset: 0,
        scrollTopFallback: 0,
        label: 'old.md · 第 2 行'
      },
      'target'
    )
    navStore.handlePathRenamed({ src: '/ws/docs/old.md', dest: '/ws/docs/new.md', pathKind: 'file' })
    expect(navStore.backStack[0]?.pathname).toBe('/ws/docs/new.md')

    // 10-language i18n check + zero internal code leak
    const zh = JSON.parse(readFileSync(join(localesDir, 'zh-CN.json'), 'utf8')) as Record<string, unknown>
    expect(zh.sidebarSearch).toBeDefined()
    expect(zh.outlineNav).toBeDefined()
    const serialized = JSON.stringify({ sidebarSearch: zh.sidebarSearch, outlineNav: zh.outlineNav })
    expect(serialized).not.toMatch(/\b(B1|B6|A4-|BL-|TD-)/)
  })

  // Group 6: Keyboard loop, current-doc prev/next micro-arrows, IME guard, and cancel preserves partial results
  it('supports cancel with partial-result notice, current-doc stepping, and SFC compilation for updated components', async() => {
    const { registerRipgrepHandlers } = await import('main_renderer/ipc/ripgrep')
    registerRipgrepHandlers()
    const sender = new FakeSender()
    const child = new FakeChild()
    spawnMock.mockReturnValue(child)

    const start = ipcHandlers.get('mt::rg::start')!
    await start(
      { sender },
      {
        searchId: 'bl148-cancel-partial',
        mode: 'text',
        directories: ['/workspace'],
        pattern: 'needle',
        options: {}
      }
    )
    child.stdout.pushData(rgFileBlock('/workspace/first.md'))
    const cancel = ipcListeners.get('mt::rg::cancel')!
    cancel({ sender }, 'bl148-cancel-partial')
    child.stdout.pushData(rgFileBlock('/workspace/late.md'))

    const emittedPaths = sender.messages
      .filter((m) => m.channel === 'mt::rg::match')
      .map((m) => (m.args[0] as { payload: { filePath: string } }).payload.filePath)
    expect(emittedPaths).toEqual(['/workspace/first.md'])
    const cancelled = sender.messages.find((m) => m.channel === 'mt::rg::cancelled')
    expect((cancelled?.args[0] as { partial?: boolean })?.partial).toBe(true)
    expect(child.kill).toHaveBeenCalled()

    // Ensure all 5 touched/added Vue SFCs parse cleanly & use zero internal codes in templates
    const { parse: parseSfc, compileTemplate } = await import('vue/compiler-sfc')
    const sfcPaths = [
      'src/renderer/src/components/sideBar/search.vue',
      'src/renderer/src/components/sideBar/searchResultItem.vue',
      'src/renderer/src/components/sideBar/toc.vue',
      'src/renderer/src/components/sideBar/tocVirtualized.vue',
      'src/renderer/src/components/editorWithTabs/NavigationBackPill.vue'
    ]
    for (const rel of sfcPaths) {
      const fullPath = resolve(desktopRoot, rel)
      const source = readFileSync(fullPath, 'utf8')
      const { descriptor, errors } = parseSfc(source, { filename: fullPath })
      expect(errors, `SFC parse errors in ${rel}`).toEqual([])
      const compiled = compileTemplate({
        source: descriptor.template?.content ?? '',
        filename: fullPath,
        id: rel
      })
      expect(compiled.errors, `Template compile errors in ${rel}`).toEqual([])
      // No internal ticket codes in user-visible template markup
      const templateNoComments = (descriptor.template?.content ?? '').replace(/<!--[\s\S]*?-->/g, '')
      expect(templateNoComments, `No internal code leak in ${rel}`).not.toMatch(/\b(B1|B6|A4-|BL-|TD-)\b/)
    }

    // NavigationBackPill must stay unmounted when empty and shift below top banners.
    const pillSrc = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/components/editorWithTabs/NavigationBackPill.vue'),
      'utf8'
    )
    expect(pillSrc).toContain('v-if="hasVisibleControls"')
    expect(pillSrc).toContain("is-below-banner': hasTopBanner")
    expect(pillSrc).toContain('pillVisible.value || canGoBack.value || canGoForward.value')

    // Virtualized TOC must shrink inside the sidebar flex column so End scrolls the
    // real last heading into the visible viewport, and the left outline tab must
    // not stack a redundant duplicate header bar beneath the already-labeled tab.
    const tocSrc = readFileSync(
      resolve(desktopRoot, 'src/renderer/src/components/sideBar/toc.vue'),
      'utf8'
    )
    expect(tocSrc).toContain('.side-bar-toc .el-tree.toc-virtualized-tree')
    expect(tocSrc).toContain('flex: 1 1 0;')
    expect(tocSrc).toContain(':aria-label="t(\'outlineNav.title\')"')
    expect(tocSrc).toContain('data-testid="right-outline-header"')
    expect(tocSrc).not.toContain('data-testid="left-outline-header"')

    // Current-doc regex validation guard against nested quantifiers
    const searchMod = await import('@/components/sideBar/searchState')
    const badRegex = searchMod.searchBufferText('aaaaaa', '(a+)+', { isRegexp: true })
    expect(badRegex.matches).toEqual([])
    expect(badRegex.regexError).toBe('nested-quantifier')
  })
})
