import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EDITOR_KERNEL_ATTR,
  EDITOR_ROOT_ATTR,
  type EditorHostPort,
  type ViewportDomPoolHook
} from '@/editor/EditorHostPort'
import {
  createEditorHost,
  getKernelDiagnostics,
  resolveActiveKernel
} from '@/editor/kernelSwitch'
import { MuyaHostAdapter } from '@/editor/MuyaHostAdapter'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import parseArgs from '../../../src/main/cli/parser'

const repositoryRoot = path.resolve(process.cwd(), '../..')
const desktopSrc = path.join(repositoryRoot, 'packages/desktop/src')

const makeFakeContainer = () => {
  const attrs = new Map<string, string>()
  return {
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    removeAttribute: (k: string) => attrs.delete(k)
  } as unknown as HTMLElement & { getAttribute: (k: string) => string | null }
}

const makeFakeMuya = () => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  let markdown = '# Hello\n'
  let readOnly = false
  let focused = false
  const scrollPage = {
    revealBlock: vi.fn(() => true),
    getBlockOffset: vi.fn(() => 128),
    isWindowed: vi.fn(() => true),
    prepareForNavigation: vi.fn()
  }
  const instance = {
    editor: { scrollPage },
    options: { readOnly },
    init: vi.fn(),
    destroy: vi.fn(),
    getMarkdown: vi.fn(() => markdown),
    setContent: vi.fn((next: string) => { markdown = next }),
    replaceContent: vi.fn((next: string) => { markdown = next }),
    undo: vi.fn(),
    redo: vi.fn(),
    focus: vi.fn(() => { focused = true }),
    blur: vi.fn(() => { focused = false }),
    hasFocus: vi.fn(() => focused),
    selectAll: vi.fn(),
    setOptions: vi.fn((partial: Record<string, unknown>) => {
      if (typeof partial.readOnly === 'boolean') {
        readOnly = partial.readOnly
        instance.options.readOnly = readOnly
      }
    }),
    setReadOnly: vi.fn((next: boolean) => {
      readOnly = next
      instance.options.readOnly = next
    }),
    getTOC: vi.fn(() => [{ content: 'Hello', lvl: 1, slug: 'hello', blockIndex: 0 }]),
    search: vi.fn((q: string) => ({
      index: q ? 0 : -1,
      value: q,
      matches: q ? [{ start: 0, end: q.length, match: q }] : []
    })),
    find: vi.fn(() => ({ index: 0, value: 'Hello', matches: [{ start: 0, end: 5, match: 'Hello' }] })),
    on: vi.fn((event: string, fn: (payload: unknown) => void) => {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(fn)
    }),
    off: vi.fn((event: string, fn: (payload: unknown) => void) => {
      listeners.get(event)?.delete(fn)
    }),
    emit: (event: string, payload?: unknown) => {
      for (const fn of listeners.get(event) ?? []) fn(payload)
    }
  }
  return instance
}

afterEach(() => {
  delete process.env.INKIVA_KERNEL
})

describe('INKIVA_KERNEL decoupled default-inkivaya switch and diagnostics', () => {
  it('always resolves to inkivaya and marks legacy/unknown kernel requests as fallback', () => {
    expect(resolveActiveKernel(undefined)).toBe('inkivaya')
    expect(resolveActiveKernel('')).toBe('inkivaya')
    expect(resolveActiveKernel('unknown-kernel')).toBe('inkivaya')
    expect(resolveActiveKernel('  INKIVAYA  ')).toBe('inkivaya')
    expect(resolveActiveKernel('muya')).toBe('inkivaya')
    expect(resolveActiveKernel('  MUYA  ')).toBe('inkivaya')

    const fallbackDiag = getKernelDiagnostics('bogus')
    expect(fallbackDiag.activeKernel).toBe('inkivaya')
    expect(fallbackDiag.requestedKernel).toBe('bogus')
    expect(fallbackDiag.fallbackUsed).toBe(true)
    expect(fallbackDiag.supportedKernels).toEqual(['inkivaya'])

    const defaultDiag = getKernelDiagnostics(undefined)
    expect(defaultDiag.activeKernel).toBe('inkivaya')
    expect(defaultDiag.source).toBe('default')
    expect(defaultDiag.fallbackUsed).toBe(false)

    const muyaDiag = getKernelDiagnostics('muya')
    expect(muyaDiag.activeKernel).toBe('inkivaya')
    expect(muyaDiag.fallbackUsed).toBe(true)
  })

  it('exposes INKIVA_KERNEL in main bootInfo allowlist and parses --kernel CLI flag', () => {
    const bootInfoSource = fs.readFileSync(path.join(desktopSrc, 'main/ipc/bootInfo.ts'), 'utf8')
    expect(bootInfoSource).toContain("'INKIVA_KERNEL'")

    const parsed = parseArgs(['--kernel', 'inkivaya'], true) as Record<string, unknown>
    expect(parsed['--kernel']).toBe('inkivaya')
  })

  it('creates InkivayaHostAdapter regardless of requested legacy kernel and decouples kernelSwitch from MuyaHostAdapter', () => {
    const fallbackHost = createEditorHost('muya')
    const inkivayaHost = createEditorHost('inkivaya')

    expect(fallbackHost.kernel).toBe('inkivaya')
    expect(inkivayaHost.kernel).toBe('inkivaya')

    const kernelSwitchSource = fs.readFileSync(
      path.join(desktopSrc, 'renderer/src/editor/kernelSwitch.ts'),
      'utf8'
    )
    expect(kernelSwitchSource).not.toContain('MuyaHostAdapter')
    expect(kernelSwitchSource).not.toContain('@muyajs/core')
  })
})

describe('MuyaHostAdapter implements EditorHostPort and IDocumentSurface', () => {
  it('delegates lifecycle, surface, snapshot, events, and cold tab handoff without changing Muya semantics', () => {
    const container = makeFakeContainer()
    const fakeMuya = makeFakeMuya()
    const adapter: EditorHostPort = new MuyaHostAdapter({
      createInstance: () => fakeMuya
    })

    adapter.mount(container, '# Hello\n', { readOnly: false })
    expect(container.getAttribute(EDITOR_ROOT_ATTR)).toBe('true')
    expect(container.getAttribute(EDITOR_KERNEL_ATTR)).toBe('muya')
    expect(container.getAttribute('data-composing')).toBe('false')

    expect(adapter.surface.revealBlock(2, { viewportOffset: 8 })).toBe(true)
    expect(adapter.surface.getBlockOffset(2)).toBe(128)
    expect(adapter.surface.isWindowed()).toBe(true)
    adapter.surface.prepareForNavigation()
    expect(fakeMuya.editor.scrollPage.prepareForNavigation).toHaveBeenCalledTimes(1)

    const onChange = vi.fn()
    const disposeChange = adapter.on('content-change', onChange)
    fakeMuya.emit('json-change', {})
    expect(onChange).toHaveBeenCalledTimes(1)
    disposeChange()
    fakeMuya.emit('json-change', {})
    expect(onChange).toHaveBeenCalledTimes(1)

    const snap = adapter.captureSnapshot()
    const chunks = [...snap.toUtf8Chunks()]
    expect(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')).toBe('# Hello\n')
    expect(snap.toMarkdownString()).toBe('# Hello\n')
    snap.release()

    const coldHandle = adapter.detachTab('tab-1')
    expect(coldHandle.kernel).toBe('muya')
    expect(coldHandle.tabId).toBe('tab-1')
    adapter.setContent('# Changed\n')
    adapter.attachTab('tab-1', coldHandle)
    expect(adapter.captureSnapshot().toMarkdownString()).toBe('# Hello\n')

    coldHandle.dispose()
    adapter.destroy()
    expect(fakeMuya.destroy).toHaveBeenCalledTimes(1)
  })
})

describe('InkivayaHostAdapter delegates to real InkivayaEditor (M0-Wire-1)', () => {
  it('mounts real InkivayaEditor with ResizeObserver, passive scroll listener, milestones, and <2MB cold tab handle', () => {
    const container = document.createElement('div')
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 420 })
    const addListenerSpy = vi.spyOn(container, 'addEventListener')
    const removeListenerSpy = vi.spyOn(container, 'removeEventListener')

    const observe = vi.fn()
    const disconnect = vi.fn()
    const OriginalResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = class MockResizeObserver {
      observe = observe
      unobserve = vi.fn()
      disconnect = disconnect
    } as unknown as typeof ResizeObserver

    try {
      const domPool: ViewportDomPoolHook = {
        releaseAll: vi.fn(),
        stats: vi.fn(() => ({ active: 0, pooled: 0, createdTotal: 0, reusedTotal: 0 }))
      }
      const adapter = new InkivayaHostAdapter({ domPool })
      const milestones: Array<{ openStartAt: number; firstScreenAt: number; editableAt: number; operationId?: string }> = []
      adapter.on('milestones', (ev) => milestones.push(ev))

      adapter.mount(container, '# Inkivaya\n\nBody\n' + 'Paragraph line.\n'.repeat(80), {
        readOnly: false,
        operationId: 'op-wire-1'
      })

      expect(container.getAttribute(EDITOR_ROOT_ATTR)).toBe('true')
      expect(container.getAttribute(EDITOR_KERNEL_ATTR)).toBe('inkivaya')
      expect(container.getAttribute('data-composing')).toBe('false')
      expect(container.getAttribute('data-virtual-window')).toMatch(/^mounted=\d+,total=\d+$/)
      expect(observe).toHaveBeenCalledWith(container)

      const scrollCall = addListenerSpy.mock.calls.find(([event]) => event === 'scroll')
      expect(scrollCall).toBeTruthy()
      expect(scrollCall?.[2]).toMatchObject({ passive: true })

      expect(milestones).toHaveLength(1)
      expect(milestones[0].operationId).toBe('op-wire-1')
      expect(milestones[0].firstScreenAt).toBeGreaterThanOrEqual(milestones[0].openStartAt)
      expect(milestones[0].editableAt).toBeGreaterThanOrEqual(milestones[0].firstScreenAt)

      expect(adapter.surface.isWindowed()).toBe(true)
      expect(adapter.surface.revealBlock(0, { viewportOffset: 8 })).toBe(true)
      expect(adapter.surface.getBlockOffset(0)).toBe(0)
      adapter.surface.prepareForNavigation()

      const handle = adapter.detachTab('tab-a')
      expect(domPool.releaseAll).toHaveBeenCalledTimes(1)
      expect(handle.kernel).toBe('inkivaya')
      expect(handle.estimatedBytes).toBeLessThan(2 * 1024 * 1024)
      expect('markdown' in handle).toBe(false)

      adapter.attachTab('tab-b', '# Second\n')
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('# Second\n')
      adapter.attachTab('tab-a', handle)
      const snap = adapter.captureSnapshot()
      const decoded = Buffer.concat([...snap.toUtf8Chunks()].map((c) => Buffer.from(c))).toString('utf8')
      expect(decoded.startsWith('# Inkivaya\n\nBody\n')).toBe(true)
      snap.release()

      const toc = adapter.getTOC()
      expect(toc[0]).toMatchObject({ content: 'Inkivaya', lvl: 1, blockIndex: 0 })
      const search = adapter.search('Body')
      expect(search.total).toBe(1)
      expect(search.jumpTo(0)).toBe(true)
      search.clear()

      adapter.destroy()
      expect(disconnect).toHaveBeenCalledTimes(1)
      expect(removeListenerSpy.mock.calls.some(([event]) => event === 'scroll')).toBe(true)
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver
    }
  })

  it('keeps cold tab snapshot under 2 MB even for a 2 MB+ document without duplicating full text in adapter', () => {
    const container = document.createElement('div')
    const adapter = new InkivayaHostAdapter()
    const oversizedMarkdown = 'a'.repeat(2 * 1024 * 1024 + 1024)

    adapter.mount(container, oversizedMarkdown, { readOnly: false })
    const handle = adapter.detachTab('tab-oversized')

    expect(handle.estimatedBytes).toBeLessThan(2 * 1024 * 1024)
    expect('markdown' in handle).toBe(false)
    handle.dispose()
    adapter.destroy()
  })

  it('B-3d: tracks real DOM activeElement in hasFocus and selects whole document in selectAll', () => {
    const container = document.createElement('div')
    const externalInput = document.createElement('input')
    document.body.appendChild(container)
    document.body.appendChild(externalInput)

    const adapter = new InkivayaHostAdapter()
    try {
      adapter.mount(container, 'First paragraph alpha.\n\nLast paragraph gamma.\n', {
        readOnly: false
      })
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      if (!editor) return
      const selectAllSpy = vi.spyOn(editor, 'selectAll')

      // Focus inside container -> hasFocus() true
      const inner = container.querySelector('[contenteditable]') as HTMLElement | null ?? container
      inner.tabIndex = 0
      inner.focus()
      expect(adapter.hasFocus()).toBe(true)

      adapter.selectAll()
      expect(selectAllSpy).toHaveBeenCalledTimes(1)
      const selected = window.getSelection()?.toString() ?? ''
      expect(selected).toContain('First paragraph alpha.')
      expect(selected).toContain('Last paragraph gamma.')

      // Moving focus to an external <input> (e.g. search bar) -> hasFocus() false
      externalInput.focus()
      expect(adapter.hasFocus()).toBe(false)
    } finally {
      adapter.destroy()
      container.remove()
      externalInput.remove()
    }
  })

  it('B-3h: replaceContent() preserves Undo/Redo stack across multi-block replacement and respects readOnly', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()
    const readOnlyBlocked = vi.fn()
    adapter.on('readonly-blocked', readOnlyBlocked)

    try {
      const initial = '# alpha heading\n\nalpha paragraph\n\n- alpha item\n'
      const replaced = '# omega heading\n\nomega paragraph\n\n- omega item\n'
      adapter.mount(container, initial, { readOnly: false })

      adapter.replaceContent(replaced)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe(replaced)

      adapter.undo()
      expect(adapter.captureSnapshot().toMarkdownString()).toBe(initial)

      adapter.redo()
      expect(adapter.captureSnapshot().toMarkdownString()).toBe(replaced)

      adapter.setOptions({ readOnly: true })
      adapter.replaceContent('# blocked\n')
      expect(readOnlyBlocked).toHaveBeenCalledTimes(1)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe(replaced)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('B-3h: formatInline() toggles strong/em/inline_code/del via undoable transactions and selectRange() syncs DOM selection', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()

    try {
      adapter.mount(container, 'Hello Palette world.\n', { readOnly: false })
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      if (!editor) return

      // Select "Palette" [6, 13]
      expect(adapter.selectRange?.(6, 13)).toBe(true)
      expect(window.getSelection()?.toString()).toBe('Palette')

      // focus() must preserve an existing non-collapsed selection inside container
      adapter.focus()
      expect(window.getSelection()?.toString()).toBe('Palette')

      // Toggle strong wrap -> unwrap
      expect(adapter.formatInline?.('strong')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello **Palette** world.\n')
      adapter.undo()
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello Palette world.\n')

      // Wrap strong again, then unwrap while selecting inner word only
      adapter.selectRange?.(6, 13)
      expect(adapter.formatInline?.('strong')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello **Palette** world.\n')
      adapter.selectRange?.(8, 15)
      expect(adapter.formatInline?.('strong')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello Palette world.\n')

      // Em, inline_code, del
      adapter.selectRange?.(6, 13)
      expect(adapter.formatInline?.('em')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello *Palette* world.\n')
      adapter.selectRange?.(7, 14)
      expect(adapter.formatInline?.('em')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello Palette world.\n')

      adapter.selectRange?.(6, 13)
      expect(adapter.formatInline?.('inline_code')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello `Palette` world.\n')
      adapter.undo()

      adapter.selectRange?.(6, 13)
      expect(adapter.formatInline?.('del')).toBe(true)
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('Hello ~~Palette~~ world.\n')
    } finally {
      adapter.destroy()
      container.remove()
    }
  })

  it('B-3h: mounts and destroys cleanly when ownerDocument omits addEventListener/removeEventListener', () => {
    const baseEl = document.createElement('div')
    const lightDoc = {
      createElement: (tag: string) => document.createElement(tag),
      createTextNode: (text: string) => document.createTextNode(text),
      createDocumentFragment: () => document.createDocumentFragment(),
      getSelection: () => null
    } as unknown as Document
    Object.defineProperty(baseEl, 'ownerDocument', {
      configurable: true,
      value: lightDoc
    })

    const adapter = new InkivayaHostAdapter()
    expect(() => adapter.mount(baseEl, '# Light Doc\n', { readOnly: false })).not.toThrow()
    expect(adapter.captureSnapshot().toMarkdownString()).toBe('# Light Doc\n')
    expect(() => adapter.destroy()).not.toThrow()
  })

  it('M4 Task #7: forwards undo metadata in replaceContent() and syncs editor.setReadOnly() on mount/setOptions', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const adapter = new InkivayaHostAdapter()

    try {
      adapter.mount(container, '# Heading\n\nOriginal\n', { readOnly: true })
      const editor = adapter.getInkivayaEditor()
      expect(editor).not.toBeNull()
      if (!editor) return
      expect(editor.isReadOnly()).toBe(true)

      adapter.setOptions({ readOnly: false })
      expect(editor.isReadOnly()).toBe(false)

      adapter.replaceContent('# Heading\n\nAI Updated\n', {
        isolate: true,
        origin: 'ai-bridge',
        undoGroupId: 'ai:test-1',
        undoLabel: 'AI: patch_block'
      })
      expect(adapter.captureSnapshot().toMarkdownString()).toBe('# Heading\n\nAI Updated\n')
      expect(editor.getLastUndoMetadata()).toEqual({
        origin: 'ai-bridge',
        undoGroupId: 'ai:test-1',
        undoLabel: 'AI: patch_block',
        isolated: true
      })

      adapter.setOptions({ readOnly: true })
      expect(editor.isReadOnly()).toBe(true)
    } finally {
      adapter.destroy()
      container.remove()
    }
  })
})

describe('editor host wiring contract', () => {
  it('wires EditorHostPort and active kernel attribute in editor.vue and orders headless alias first in vite config', () => {
    const editorVue = fs.readFileSync(
      path.join(desktopSrc, 'renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('resolveActiveKernel')
    expect(editorVue).toContain('EditorHostPort')
    expect(editorVue).toContain('data-inkiva-kernel')

    const viteConfig = fs.readFileSync(
      path.join(repositoryRoot, 'packages/desktop/electron.vite.config.ts'),
      'utf8'
    )
    const rendererSection = viteConfig.slice(viteConfig.indexOf('renderer: {'))
    const headlessIdx = rendererSection.indexOf("'@inkiva/inkivaya/headless'")
    const rootIdx = rendererSection.indexOf("'@inkiva/inkivaya':")
    expect(headlessIdx).toBeGreaterThan(-1)
    expect(rootIdx).toBeGreaterThan(headlessIdx)
  })
})
