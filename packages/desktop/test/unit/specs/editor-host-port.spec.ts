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

describe('INKIVA_KERNEL dual-kernel switch and diagnostics', () => {
  it('defaults to muya when unset or invalid and switches to inkivaya when requested', () => {
    expect(resolveActiveKernel(undefined)).toBe('muya')
    expect(resolveActiveKernel('')).toBe('muya')
    expect(resolveActiveKernel('unknown-kernel')).toBe('muya')
    expect(resolveActiveKernel('  INKIVAYA  ')).toBe('inkivaya')
    expect(resolveActiveKernel('muya')).toBe('muya')

    const fallbackDiag = getKernelDiagnostics('bogus')
    expect(fallbackDiag.activeKernel).toBe('muya')
    expect(fallbackDiag.requestedKernel).toBe('bogus')
    expect(fallbackDiag.fallbackUsed).toBe(true)
    expect(fallbackDiag.supportedKernels).toEqual(['muya', 'inkivaya'])

    const inkivayaDiag = getKernelDiagnostics('inkivaya')
    expect(inkivayaDiag.activeKernel).toBe('inkivaya')
    expect(inkivayaDiag.fallbackUsed).toBe(false)
  })

  it('exposes INKIVA_KERNEL in main bootInfo allowlist and parses --kernel CLI flag', () => {
    const bootInfoSource = fs.readFileSync(path.join(desktopSrc, 'main/ipc/bootInfo.ts'), 'utf8')
    expect(bootInfoSource).toContain("'INKIVA_KERNEL'")

    const parsed = parseArgs(['--kernel', 'inkivaya'], true) as Record<string, unknown>
    expect(parsed['--kernel']).toBe('inkivaya')
  })

  it('creates matching EditorHostPort adapters for both kernels', () => {
    const muyaHost = createEditorHost('muya')
    const inkivayaHost = createEditorHost('inkivaya')

    expect(muyaHost.kernel).toBe('muya')
    expect(inkivayaHost.kernel).toBe('inkivaya')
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

describe('InkivayaHostAdapter stub reserves cold-tab and DOM-pool hooks', () => {
  it('supports IDocumentSurface, DOM pool releaseAll on detach, honest cold handle byte count, and UTF-8 snapshot chunks', () => {
    const container = makeFakeContainer()
    const domPool: ViewportDomPoolHook = {
      releaseAll: vi.fn(),
      stats: vi.fn(() => ({ active: 0, pooled: 25, createdTotal: 25, reusedTotal: 25 }))
    }
    const adapter = new InkivayaHostAdapter({ domPool })

    adapter.mount(container, '# Inkivaya\n\nBody', { readOnly: false })
    expect(container.getAttribute(EDITOR_ROOT_ATTR)).toBe('true')
    expect(container.getAttribute(EDITOR_KERNEL_ATTR)).toBe('inkivaya')
    expect(container.getAttribute('data-composing')).toBe('false')
    expect(adapter.surface.isWindowed()).toBe(true)
    expect(adapter.surface.revealBlock(0, { viewportOffset: 8 })).toBe(true)
    expect(adapter.surface.getBlockOffset(0)).toBe(0)
    adapter.surface.prepareForNavigation()

    const handle = adapter.detachTab('tab-a')
    expect(domPool.releaseAll).toHaveBeenCalledTimes(1)
    expect(handle.kernel).toBe('inkivaya')
    expect(handle.estimatedBytes).toBe(Buffer.byteLength('# Inkivaya\n\nBody', 'utf8'))

    adapter.attachTab('tab-b', '# Second\n')
    expect(adapter.captureSnapshot().toMarkdownString()).toBe('# Second\n')
    adapter.attachTab('tab-a', handle)
    const snap = adapter.captureSnapshot()
    const decoded = Buffer.concat([...snap.toUtf8Chunks()].map((c) => Buffer.from(c))).toString('utf8')
    expect(decoded).toBe('# Inkivaya\n\nBody')
    snap.release()

    const toc = adapter.getTOC()
    expect(toc[0]).toMatchObject({ content: 'Inkivaya', lvl: 1, blockIndex: 0 })
    const search = adapter.search('Body')
    expect(search.total).toBe(1)
    expect(search.jumpTo(0)).toBe(true)
    search.clear()

    adapter.destroy()
  })

  it('reports true raw UTF-8 byte count for cold tabs exceeding 2 MB without capping (B2-1)', () => {
    const container = makeFakeContainer()
    const adapter = new InkivayaHostAdapter()
    const oversizedMarkdown = 'a'.repeat(2 * 1024 * 1024 + 1024)
    const expectedBytes = Buffer.byteLength(oversizedMarkdown, 'utf8')

    adapter.mount(container, oversizedMarkdown, { readOnly: false })
    const handle = adapter.detachTab('tab-oversized')

    expect(handle.estimatedBytes).toBe(expectedBytes)
    handle.dispose()
    adapter.destroy()
  })
})

describe('editor host wiring contract', () => {
  it('wires EditorHostPort and active kernel attribute in editor.vue', () => {
    const editorVue = fs.readFileSync(
      path.join(desktopSrc, 'renderer/src/components/editorWithTabs/editor.vue'),
      'utf8'
    )
    expect(editorVue).toContain('resolveActiveKernel')
    expect(editorVue).toContain('EditorHostPort')
    expect(editorVue).toContain('data-inkiva-kernel')
  })
})
