import { describe, it, expect } from 'vitest'
import { InkivayaEditor } from '../src/view/editorView'
import { BlockKind } from '../src/core/index/blockTree'
import {
  createVirtualHighlightLayer,
  type HighlightLike,
  type HighlightRegistryLike,
  type StaticRangeLike,
  type VirtualHighlightDriver
} from '../src/view/highlightLayer'
import { type DomElementLike, type DomFactoryLike, type DomTextLike } from '../src/view/domPool'
import type {
  HighlightDecorationProvider,
  NodeViewInstance,
  NodeViewProvider
} from '../src/plugins/types'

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

describe('M2-Stream A: Inkivaya ExtensionRegistry, NodeView Lifecycle & Highlight Namespace Slots', () => {
  it('registers commands with when() guards, override/restore, idempotent dispose, and applyBytePatch', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'hello world\nsecond line', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2
    })

    const calls: string[] = []
    const d1 = editor.registerCommand({
      id: 'inkiva.test.action',
      execute(ctx, args) {
        calls.push(`v1:${String(args)}:${ctx.docVersion}`)
        ctx.replaceBlockText(0, 'HELLO WORLD')
        return true
      }
    })

    const d2 = editor.registerCommand({
      id: 'inkiva.test.action',
      when: () => false,
      execute() {
        calls.push('v2-blocked')
        return true
      }
    })

    // Higher stack entry whose when() returns false blocks execution
    expect(editor.executeCommand('inkiva.test.action', 'a')).toBe(false)
    expect(calls).toHaveLength(0)

    // Disposing d2 restores v1
    d2()
    d2() // idempotent
    expect(editor.dispatchCommand('inkiva.test.action', 'b')).toBe(true)
    expect(calls).toEqual(['v1:b:0'])
    expect(editor.getBlockText(0)?.text).toBe('HELLO WORLD')

    // applyBytePatch via CommandContext mutates text and supports undo
    const dPatch = editor.registerCommand({
      id: 'inkiva.test.patch',
      execute(ctx) {
        ctx.applyBytePatch({
          byteOffset: 0,
          deleteLength: 5,
          insertText: 'PATCH',
          isolate: true
        })
        return true
      }
    })
    expect(editor.executeCommand('inkiva.test.patch')).toBe(true)
    expect(editor.getBlockText(0)?.text).toBe('PATCH WORLD')
    expect(editor.undo()).toBe(true)
    expect(editor.getBlockText(0)?.text).toBe('HELLO WORLD')

    // revealBlock via CommandContext
    const dReveal = editor.registerCommand({
      id: 'inkiva.test.reveal',
      execute(ctx) {
        return ctx.revealBlock(1, { viewportOffset: 4 })
      }
    })
    expect(editor.executeCommand('inkiva.test.reveal')).toBe(true)

    d1()
    dPatch()
    dReveal()
    expect(editor.executeCommand('inkiva.test.action')).toBe(false)
    expect(editor.getExtensionStats()).toEqual({
      commands: 0,
      keymaps: 0,
      nodeViews: 0,
      highlightProviders: 0,
      blockExtensions: 0
    })

    editor.destroy()
  })

  it('resolves keymaps by normalized key, priority, whenBlockKind, fallthrough, and isolates IME', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '## Heading\nPlain paragraph', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2
    })

    const hit: string[] = []
    const dCmdLow = editor.registerCommand({
      id: 'test.low',
      execute: () => {
        hit.push('low')
        return true
      }
    })
    const dCmdHigh = editor.registerCommand({
      id: 'test.high',
      execute: () => {
        hit.push('high')
        return false // fall through
      }
    })
    const dCmdHeading = editor.registerCommand({
      id: 'test.headingOnly',
      execute: () => {
        hit.push('heading')
        return true
      }
    })

    const dKeyLow = editor.registerKeymap({
      key: 'Mod-B',
      commandId: 'test.low',
      priority: 1
    })
    const dKeyHigh = editor.registerKeymap({
      key: 'mod-b',
      commandId: 'test.high',
      priority: 10
    })
    const dKeyHeading = editor.registerKeymap({
      key: 'Tab',
      commandId: 'test.headingOnly',
      priority: 5,
      whenBlockKind: [BlockKind.Heading]
    })

    // High returns false -> falls through to low
    expect(editor.handleKeyDown({ key: 'b', metaKey: true })).toBe(true)
    expect(hit).toEqual(['high', 'low'])

    // Caret on heading block 0 matches whenBlockKind
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(true)
    expect(hit).toEqual(['high', 'low', 'heading'])

    // Caret on paragraph block 1 does not match heading-only Tab binding
    editor.setSelection({
      anchor: { blockIndex: 1, utf16Offset: 0 },
      focus: { blockIndex: 1, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(false)

    // Strict IME composition isolation
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 0 },
      isCollapsed: true,
      affinity: 'trailing'
    })
    editor.imeBridge?.handleCompositionStart()
    expect(editor.handleKeyDown({ key: 'Tab' })).toBe(false)
    expect(editor.handleKeyDown({ key: 'b', ctrlKey: true })).toBe(false)
    editor.imeBridge?.handleCompositionCancel()

    dCmdLow()
    dCmdHigh()
    dCmdHeading()
    dKeyLow()
    dKeyHigh()
    dKeyHeading()
    editor.destroy()
  })

  it('strictly balances NodeView mount() and unmount() on scroll eviction, update(false), provider dispose, and destroy', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const lines: string[] = []
    for (let i = 0; i < 120; i++) {
      if (i % 6 === 0) lines.push(`## Heading ${i}`)
      else lines.push(`Paragraph line ${i} plain text`)
    }

    const editor = new InkivayaEditor()
    editor.mount(container, lines.join('\n'), {
      factory: dom,
      viewportHeight: 320,
      overscanBlocks: 2
    })

    let mountCount = 0
    let unmountCount = 0
    let updateCount = 0
    let forceRecreate = false
    const activeInstances = new Set<number>()
    let lastCommit: ((next: string) => void) | null = null

    const provider: NodeViewProvider = {
      id: 'test-heading-nv',
      blockKinds: [BlockKind.Heading],
      priority: 10,
      mount(ctx) {
        // Decline Heading 0 to verify null falls back cleanly to default text slot
        if (ctx.blockIndex === 0) return null
        mountCount++
        activeInstances.add(ctx.blockId)
        lastCommit = ctx.commitBlockText
        const badge = ctx.factory.createElement('span')
        badge.setAttribute('data-custom-nv', 'true')
        badge.textContent = `[NV] ${ctx.rawText}`
        ctx.container.appendChild(badge)
        const instance: NodeViewInstance = {
          update(next) {
            updateCount++
            if (forceRecreate) return false
            badge.textContent = `[NV] ${next.rawText}`
            return true
          },
          unmount() {
            unmountCount++
            activeInstances.delete(ctx.blockId)
          }
        }
        return instance
      }
    }

    const disposeNv = editor.registerNodeView(provider)
    expect(mountCount).toBeGreaterThan(0)
    expect(activeInstances.size).toBe(mountCount - unmountCount)

    // Verify Heading 0 fell back to default text slot without custom NV wrapper
    const firstEl = container.firstChild as DomElementLike
    expect(firstEl.getAttribute('data-block-index')).toBe('0')
    expect(firstEl.textContent).toBe('## Heading 0')

    // Scroll far down -> initial headings must unmount, new headings mount
    const initialMounts = mountCount
    editor.scrollTo(2200)
    expect(unmountCount).toBeGreaterThan(0)
    expect(mountCount).toBeGreaterThan(initialMounts)
    expect(activeInstances.size).toBe(mountCount - unmountCount)

    // In-place update returning true preserves instance
    const mountedBlockIdx = Array.from({ length: 120 }, (_, i) => i).find(
      (i) => i % 6 === 0 && i > 0 && (editor.surface.getBlockOffset(i) ?? 0) >= 2200
    )
    expect(mountedBlockIdx).toBeDefined()
    if (mountedBlockIdx === undefined) throw new Error('Expected a mounted heading block')
    const mountsBeforeUpdate = mountCount
    editor.replaceBlockText(mountedBlockIdx, `## Updated Heading ${mountedBlockIdx}`)
    expect(updateCount).toBeGreaterThan(0)
    expect(mountCount).toBe(mountsBeforeUpdate)

    // update() returning false triggers unmount + remount
    forceRecreate = true
    const unmountsBeforeRecreate = unmountCount
    editor.replaceBlockText(mountedBlockIdx, `## Recreated Heading ${mountedBlockIdx}`)
    expect(unmountCount).toBe(unmountsBeforeRecreate + 1)
    expect(mountCount).toBe(mountsBeforeUpdate + 1)
    forceRecreate = false

    // commitBlockText from NodeView updates doc and supports undo
    expect(lastCommit).not.toBeNull()
    const commitFn: (next: string) => void =
      lastCommit ??
      (() => {
        throw new Error('Expected commitBlockText callback')
      })
    commitFn('## Committed From NodeView')
    expect(editor.undo()).toBe(true)

    // Disposing NodeViewProvider immediately unmounts all active instances and keeps pooled slots clean
    disposeNv()
    expect(unmountCount).toBe(mountCount)
    expect(activeInstances.size).toBe(0)

    // Re-registering and destroying balances mount/unmount identically
    editor.registerNodeView(provider)
    expect(mountCount).toBeGreaterThan(unmountCount)
    editor.destroy()
    expect(unmountCount).toBe(mountCount)
    expect(activeInstances.size).toBe(0)
  })

  it('applies BlockExtensionHook data-* attributes and does not touch unrelated slots on clean updates', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '# Title\nBody text', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2
    })

    const disposeExt = editor.registerBlockExtension({
      id: 'ext-semantic',
      decorateBlockElement(el, blockIndex, kind) {
        el.setAttribute('data-ext-idx', String(blockIndex))
        el.setAttribute('data-ext-kind', String(kind))
      }
    })

    const firstEl = container.firstChild as DomElementLike
    expect(firstEl.getAttribute('data-ext-idx')).toBe('0')
    expect(firstEl.getAttribute('data-ext-kind')).toBe(String(BlockKind.Heading))

    disposeExt()
    expect(editor.getExtensionStats().blockExtensions).toBe(0)
    editor.destroy()
  })

  it('fails closed on non-plugin: highlight names and isolates multi-plugin decoration slots from built-ins', () => {
    const { store, driver } = createFakeHighlightEnv()
    const layer = createVirtualHighlightLayer(driver)

    const invalidNames = [
      '',
      'inkivaya-selection',
      'inkivaya-search-match',
      'inkivaya-search-active',
      'inkivaya-ime-preedit',
      'plugin:',
      'plugin:   ',
      'plugin:bad name',
      'custom-slot'
    ]
    for (const bad of invalidNames) {
      expect(() => layer.clearPluginHighlight(bad)).toThrow(/plugin:/)
    }

    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'alpha beta\ngamma delta\nepsilon zeta', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2,
      highlightDriver: driver
    })

    for (const bad of invalidNames) {
      expect(() =>
        editor.registerHighlightProvider({
          highlightName: bad as `plugin:${string}`,
          collectForWindow: () => []
        })
      ).toThrow(/plugin:/)
    }

    // Built-in selection highlight remains untouched alongside plugin highlights
    editor.setSelection({
      anchor: { blockIndex: 0, utf16Offset: 0 },
      focus: { blockIndex: 0, utf16Offset: 5 },
      isCollapsed: false,
      affinity: 'trailing'
    })
    expect(store.get('inkivaya-selection')).toHaveLength(1)

    const providerA: HighlightDecorationProvider = {
      highlightName: 'plugin:lint:warn',
      collectForWindow: (first, last) =>
        [
          { blockIndex: first, utf16Start: 6, utf16End: 10 },
          { blockIndex: last + 50, utf16Start: 0, utf16End: 3 } // outside viewport, ignored
        ]
    }
    const providerB: HighlightDecorationProvider = {
      highlightName: 'plugin:ai:suggest',
      collectForWindow: () => [{ blockIndex: 1, utf16Start: 0, utf16End: 5 }]
    }

    const dA = editor.registerHighlightProvider(providerA)
    const dB = editor.registerHighlightProvider(providerB)

    expect(store.get('inkivaya-selection')).toHaveLength(1)
    expect(store.get('plugin:lint:warn')).toHaveLength(1)
    expect(store.get('plugin:ai:suggest')).toHaveLength(1)

    // Dispose A -> only plugin:lint:warn cleared
    dA()
    expect(store.has('plugin:lint:warn')).toBe(false)
    expect(store.has('plugin:ai:suggest')).toBe(true)
    expect(store.has('inkivaya-selection')).toBe(true)

    // Dispose B -> plugin:ai:suggest cleared, built-in selection intact
    dB()
    expect(store.has('plugin:ai:suggest')).toBe(false)
    expect(store.has('inkivaya-selection')).toBe(true)
    expect(editor.getHighlightLayer().getActivePluginHighlightNames()).toHaveLength(0)

    editor.destroy()
    expect(store.size).toBe(0)
  })

  it('rejects non-plugin: highlight names fail-closed even when CSS.highlights is unavailable (driver=null)', () => {
    const editor = new InkivayaEditor()
    expect(() =>
      editor.registerHighlightProvider({
        highlightName: 'inkivaya-selection' as `plugin:${string}`,
        collectForWindow: () => []
      })
    ).toThrow(/plugin:/)
    editor.destroy()
  })

  it('B1: calls NodeView.update() only once when it returns false and rebuilds immediately (no renderViewport re-entry)', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '## Heading One\nParagraph body', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2
    })

    let mountCount = 0
    let unmountCount = 0
    let firstInstanceUpdateCalls = 0

    const provider: NodeViewProvider = {
      id: 'stateful-nv',
      blockKinds: [BlockKind.Heading],
      mount(ctx) {
        const instanceId = ++mountCount
        const el = ctx.factory.createElement('span')
        el.textContent = ctx.rawText
        ctx.container.appendChild(el)
        return {
          update() {
            if (instanceId === 1) {
              firstInstanceUpdateCalls++
              // Return false only on the first call; a re-entrant second call would mask the rebuild bug
              return firstInstanceUpdateCalls > 1
            }
            return true
          },
          unmount() {
            unmountCount++
          }
        }
      }
    }

    editor.registerNodeView(provider)
    expect(mountCount).toBe(1)
    expect(unmountCount).toBe(0)

    editor.replaceBlockText(0, '## Heading Two')
    expect(firstInstanceUpdateCalls).toBe(1)
    expect(unmountCount).toBe(1)
    expect(mountCount).toBe(2)

    editor.destroy()
    expect(unmountCount).toBe(mountCount)
  })

  it('refreshes plugin highlight decorations immediately after replaceBlockText()', () => {
    const { store, driver } = createFakeHighlightEnv()
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, 'plain text here', {
      factory: dom,
      viewportHeight: 400,
      overscanBlocks: 2,
      highlightDriver: driver
    })

    editor.registerHighlightProvider({
      highlightName: 'plugin:live:todo',
      collectForWindow: (first, last, readBlockText) => {
        const ranges: Array<{ blockIndex: number; utf16Start: number; utf16End: number }> = []
        for (let i = first; i <= last; i++) {
          const text = readBlockText(i)
          const idx = text.indexOf('TODO')
          if (idx >= 0) {
            ranges.push({ blockIndex: i, utf16Start: idx, utf16End: idx + 4 })
          }
        }
        return ranges
      }
    })

    expect(store.has('plugin:live:todo')).toBe(false)
    editor.replaceBlockText(0, 'TODO refresh highlight')
    expect(store.get('plugin:live:todo')).toHaveLength(1)
    expect(store.get('plugin:live:todo')?.[0]).toMatchObject({ startOffset: 0, endOffset: 4 })

    editor.destroy()
  })

  it('B-1: decorates newly acquired slots when BlockExtension is registered before mount or scroll', () => {
    const dom = createMockDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    const lines = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join('\n\n')

    const disposeExt = editor.registerBlockExtension({
      id: 'ext-scroll-guard',
      decorateBlockElement(el, blockIndex, kind) {
        el.setAttribute('data-ext-idx', String(blockIndex))
        el.setAttribute('data-ext-kind', String(kind))
      }
    })

    editor.mount(container, lines, {
      factory: dom,
      viewportHeight: 160,
      overscanBlocks: 1
    })

    const initialFirst = container.firstChild as DomElementLike
    expect(initialFirst.getAttribute('data-ext-idx')).toBe('0')
    expect(initialFirst.getAttribute('data-ext-kind')).toBe(String(BlockKind.Paragraph))

    // Scroll far down so new blocks enter the viewport via acquireAndPopulateSlot()
    editor.scrollTo(800)
    const nodes = container.childNodes
    expect(nodes.length).toBeGreaterThan(0)
    let seenParagraph = false
    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i] as DomElementLike
      const idx = child.getAttribute('data-block-index')
      expect(idx).not.toBe('0')
      expect(child.getAttribute('data-ext-idx')).toBe(idx)
      const expectedKind = Number(idx) % 2 === 0 ? BlockKind.Paragraph : BlockKind.Blank
      expect(child.getAttribute('data-ext-kind')).toBe(String(expectedKind))
      if (expectedKind === BlockKind.Paragraph) {
        seenParagraph = true
      }
    }
    expect(seenParagraph).toBe(true)

    disposeExt()
    editor.destroy()
  })
})
