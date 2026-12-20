import { describe, it, expect } from 'vitest'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { Context } from '@inkiva/kernel'
import {
  BlockKind,
  InkivayaEditor,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike,
  type HighlightLike,
  type HighlightRegistryLike,
  type StaticRangeLike,
  type VirtualHighlightDriver
} from '@inkiva/inkivaya'
import {
  INKIVAYA_SERVICE_NAME,
  InkivayaPluginService
} from '../../../src/renderer/src/editor/plugins/InkivayaPluginService'

function createMockDom(): DomFactoryLike {
  class T implements DomTextLike {
    data: string
    constructor(text: string) {
      this.data = text
    }

    get length(): number {
      return this.data.length
    }

    replaceData(offset: number, count: number, data: string): void {
      this.data = this.data.slice(0, offset) + data + this.data.slice(offset + count)
    }
  }

  class E implements DomElementLike {
    readonly tagName: string
    private attrs = new Map<string, string>()
    private children: Array<DomTextLike | DomElementLike> = []

    constructor(tag: string) {
      this.tagName = tag.toUpperCase()
    }

    get textContent(): string {
      return this.children.map((c) => ('data' in c ? c.data : (c.textContent ?? ''))).join('')
    }

    set textContent(v: string | null) {
      this.children = v ? [new T(v)] : []
    }

    get firstChild(): DomTextLike | DomElementLike | null {
      return this.children[0] ?? null
    }

    get childNodes(): ArrayLike<DomTextLike | DomElementLike> {
      return this.children
    }

    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v)
    }

    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null
    }

    removeAttribute(k: string): void {
      this.attrs.delete(k)
    }

    appendChild<X extends DomTextLike | DomElementLike>(c: X): X {
      const idx = this.children.indexOf(c)
      if (idx >= 0) this.children.splice(idx, 1)
      this.children.push(c)
      return c
    }

    insertBefore<X extends DomTextLike | DomElementLike>(
      n: X,
      ref: DomTextLike | DomElementLike | null
    ): X {
      const old = this.children.indexOf(n)
      if (old >= 0) this.children.splice(old, 1)
      const i = ref ? this.children.indexOf(ref) : -1
      if (i >= 0) this.children.splice(i, 0, n)
      else this.children.push(n)
      return n
    }

    removeChild<X extends DomTextLike | DomElementLike>(c: X): X {
      const i = this.children.indexOf(c)
      if (i >= 0) this.children.splice(i, 1)
      return c
    }
  }

  return {
    createElement: (tag) => new E(tag),
    createTextNode: (text) => new T(text)
  }
}

function createFakeHighlightEnv() {
  const store = new Map<string, StaticRangeLike[]>()
  const registry: HighlightRegistryLike = {
    set(name, highlight) {
      store.set(name, [...(highlight as { ranges: StaticRangeLike[] }).ranges])
    },
    delete(name) {
      store.delete(name)
    },
    clear() {
      store.clear()
    }
  }
  const driver: VirtualHighlightDriver = {
    registry,
    createHighlight(ranges) {
      return { ranges } as unknown as HighlightLike
    },
    createStaticRange(init) {
      return { ...init }
    }
  }
  return { store, driver }
}

describe('InkivayaPluginService (@inkiva/kernel Cordis-like lifecycle)', () => {
  it('auto-cleans commands, keymaps, NodeViews, highlights, and block extensions in LIFO order on fork.dispose()', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const { store, driver } = createFakeHighlightEnv()
    const editor = new InkivayaEditor()
    editor.mount(container, '## Heading One\nParagraph alpha\nParagraph beta', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2,
      highlightDriver: driver
    })

    const ctx = new Context()
    ctx.plugin(InkivayaPluginService, { host: editor })
    const svc = ctx.get<InkivayaPluginService>(INKIVAYA_SERVICE_NAME)
    expect(svc).toBeInstanceOf(InkivayaPluginService)

    const order: string[] = []
    const samplePlugin = (callerCtx: Context) => {
      const inkivaya = callerCtx.get<InkivayaPluginService>('inkivaya')
      if (!inkivaya) throw new Error('Expected inkivaya service')
      callerCtx.effect(() => order.push('1:setup'))
      inkivaya.registerCommand(callerCtx, {
        id: 'plugin.cmd',
        execute: () => true
      })
      inkivaya.registerKeymap(callerCtx, {
        key: 'Mod-K',
        commandId: 'plugin.cmd'
      })
      inkivaya.registerNodeView(callerCtx, {
        id: 'plugin-nv',
        blockKinds: [BlockKind.Heading],
        mount(nvCtx) {
          const el = nvCtx.factory.createElement('span')
          el.textContent = nvCtx.rawText
          nvCtx.container.appendChild(el)
          return {
            update: () => true,
            unmount: () => {
              order.push('nv:unmount')
            }
          }
        }
      })
      inkivaya.registerHighlightProvider(callerCtx, {
        highlightName: 'plugin:sample:mark',
        collectForWindow: () => [{ blockIndex: 1, utf16Start: 0, utf16End: 5 }]
      })
      inkivaya.registerBlockExtension(callerCtx, {
        id: 'plugin-block-ext',
        decorateBlockElement: (el) => el.setAttribute('data-sample', '1')
      })
      callerCtx.effect(() => order.push('last:teardown'))
    }
    samplePlugin.inject = ['inkivaya']

    const fork = ctx.plugin(samplePlugin)
    expect(editor.getExtensionStats()).toEqual({
      commands: 1,
      keymaps: 1,
      nodeViews: 1,
      highlightProviders: 1,
      blockExtensions: 1
    })
    expect(store.has('plugin:sample:mark')).toBe(true)
    expect(editor.executeCommand('plugin.cmd')).toBe(true)

    fork.dispose()
    // LIFO teardown: last registered runs first, first registered runs last
    expect(order[0]).toBe('last:teardown')
    expect(order[order.length - 1]).toBe('1:setup')
    expect(order).toContain('nv:unmount')
    expect(editor.getExtensionStats()).toEqual({
      commands: 0,
      keymaps: 0,
      nodeViews: 0,
      highlightProviders: 0,
      blockExtensions: 0
    })
    expect(store.has('plugin:sample:mark')).toBe(false)
    expect(editor.executeCommand('plugin.cmd')).toBe(false)

    ctx.dispose()
    editor.destroy()
  })

  it('fails closed on invalid highlight name through InkivayaPluginService without leaking prior registrations', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const { store, driver } = createFakeHighlightEnv()
    const editor = new InkivayaEditor()
    editor.mount(container, 'hello world', {
      factory: dom,
      viewportHeight: 400,
      highlightDriver: driver
    })

    const errors: unknown[] = []
    const ctx = new Context({ onError: (e) => errors.push(e) })
    ctx.plugin(InkivayaPluginService, { host: editor })

    const badPlugin = (callerCtx: Context) => {
      const inkivaya = callerCtx.get<InkivayaPluginService>('inkivaya')
      if (!inkivaya) throw new Error('Expected inkivaya service')
      inkivaya.registerCommand(callerCtx, { id: 'bad.cmd', execute: () => true })
      inkivaya.registerHighlightProvider(callerCtx, {
        highlightName: 'inkivaya-selection' as `plugin:${string}`,
        collectForWindow: () => []
      })
    }
    badPlugin.inject = ['inkivaya']

    const fork = ctx.plugin(badPlugin)
    expect(errors.length).toBe(1)
    expect(String(errors[0])).toMatch(/plugin:/)
    expect(editor.getExtensionStats()).toEqual({
      commands: 0,
      keymaps: 0,
      nodeViews: 0,
      highlightProviders: 0,
      blockExtensions: 0
    })
    expect(store.size).toBe(0)

    fork.dispose()
    ctx.dispose()
    editor.destroy()
  })

  it('50-round ctx.plugin -> fork.dispose stress test leaves 0 residuals and < 1 MB heap growth', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const { store, driver } = createFakeHighlightEnv()
    const editor = new InkivayaEditor()
    editor.mount(container, '## Stress Heading\nStress paragraph one\nStress paragraph two', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2,
      highlightDriver: driver
    })

    const ctx = new Context()
    ctx.plugin(InkivayaPluginService, { host: editor })

    let totalMounts = 0
    let totalUnmounts = 0

    const runRound = (round: number) => {
      const plugin = (callerCtx: Context) => {
        const inkivaya = callerCtx.get<InkivayaPluginService>('inkivaya')
        if (!inkivaya) throw new Error('Expected inkivaya service')
        inkivaya.registerCommand(callerCtx, {
          id: `stress.cmd.${round}`,
          execute: () => true
        })
        inkivaya.registerKeymap(callerCtx, {
          key: 'Mod-Shift-S',
          commandId: `stress.cmd.${round}`
        })
        inkivaya.registerNodeView(callerCtx, {
          id: `stress-nv-${round}`,
          blockKinds: [BlockKind.Heading],
          mount(nvCtx) {
            totalMounts++
            const el = nvCtx.factory.createElement('span')
            el.textContent = nvCtx.rawText
            nvCtx.container.appendChild(el)
            return {
              update: () => true,
              unmount: () => {
                totalUnmounts++
              }
            }
          }
        })
        inkivaya.registerHighlightProvider(callerCtx, {
          highlightName: `plugin:stress-${round}:slot`,
          collectForWindow: () => [{ blockIndex: 1, utf16Start: 0, utf16End: 6 }]
        })
        inkivaya.registerBlockExtension(callerCtx, {
          id: `stress-ext-${round}`,
          decorateBlockElement: (el) => el.setAttribute('data-stress-round', String(round))
        })
      }
      plugin.inject = ['inkivaya']
      const fork = ctx.plugin(plugin)
      fork.dispose()
    }

    // Warm up JIT and deterministically trigger Full GC even when Vitest runs without --expose-gc
    for (let i = 0; i < 5; i++) runRound(i)
    const gcFn = (globalThis as { gc?: () => void }).gc
    const forceGc =
      typeof gcFn === 'function'
        ? gcFn
        : (() => {
          setFlagsFromString('--expose_gc')
          return runInNewContext('gc') as () => void
        })()
    forceGc()
    const heapBefore = process.memoryUsage().heapUsed

    for (let i = 0; i < 50; i++) {
      runRound(i + 100)
    }

    forceGc()
    const heapAfter = process.memoryUsage().heapUsed
    const heapDelta = heapAfter - heapBefore

    expect(editor.getExtensionStats()).toEqual({
      commands: 0,
      keymaps: 0,
      nodeViews: 0,
      highlightProviders: 0,
      blockExtensions: 0
    })
    expect(editor.getHighlightLayer().getActivePluginHighlightNames()).toHaveLength(0)
    expect(store.size).toBe(0)
    expect(totalUnmounts).toBe(totalMounts)
    expect(totalMounts).toBeGreaterThanOrEqual(50)
    expect(heapDelta).toBeLessThan(1024 * 1024)
    console.info(
      `[inkivaya-plugin-lifecycle] 50-round stress: mounts=${totalMounts}, unmounts=${totalUnmounts}, heapDelta=${heapDelta}B (${(heapDelta / 1024).toFixed(1)} KB)`
    )

    ctx.dispose()
    editor.destroy()
  })
})
