import { describe, expect, it } from 'vitest'
import { Context } from '@inkiva/kernel'
import {
  AI_BRIDGE_MAX_PAYLOAD_BYTES,
  AI_STREAM_HIGHLIGHT_NAMESPACE,
  InkivayaEditor,
  StepMap,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '@inkiva/inkivaya'
import { InkivayaPluginService } from '@/editor/plugins/InkivayaPluginService'
import { InkivayaHostAdapter } from '@/editor/InkivayaHostAdapter'
import {
  AI_BRIDGE_STAGED_HIGHLIGHT_NAMESPACE,
  installAiBridgePlugin
} from '@/editor/ai/aiBridgePlugin'

function createSimpleDom(): DomFactoryLike {
  const createText = (data: string): DomTextLike => {
    const node: DomTextLike = {
      data,
      get length() {
        return node.data.length
      },
      replaceData(offset, count, next) {
        node.data = node.data.slice(0, offset) + next + node.data.slice(offset + count)
      }
    }
    return node
  }

  const createEl = (tag: string): DomElementLike => {
    const attrs = new Map<string, string>()
    const children: Array<DomTextLike | DomElementLike> = []
    const el: DomElementLike = {
      tagName: tag.toUpperCase(),
      get textContent() {
        return children.map((c) => ('data' in c ? c.data : c.textContent ?? '')).join('')
      },
      set textContent(val) {
        children.length = 0
        if (val) children.push(createText(val))
      },
      get firstChild() {
        return children[0] ?? null
      },
      get childNodes() {
        return children
      },
      setAttribute(name, value) {
        attrs.set(name, value)
      },
      getAttribute(name) {
        return attrs.get(name) ?? null
      },
      removeAttribute(name) {
        attrs.delete(name)
      },
      appendChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        children.push(child)
        return child
      },
      insertBefore(node, ref) {
        const prev = children.indexOf(node)
        if (prev !== -1) children.splice(prev, 1)
        if (!ref) children.push(node)
        else {
          const idx = children.indexOf(ref)
          if (idx === -1) children.push(node)
          else children.splice(idx, 0, node)
        }
        return node
      },
      removeChild(child) {
        const idx = children.indexOf(child)
        if (idx !== -1) children.splice(idx, 1)
        return child
      }
    }
    return el
  }

  return {
    createElement: createEl,
    createTextNode: createText
  }
}

describe('M3-Stream B-1: aiBridgePlugin & InkivayaHostAdapter AI query APIs', () => {
  it('registers stream + staged highlight namespaces and cleans up zero residue on EffectScope dispose', () => {
    expect(AI_STREAM_HIGHLIGHT_NAMESPACE).toBe('plugin:ai-bridge:stream')
    expect(AI_BRIDGE_STAGED_HIGHLIGHT_NAMESPACE).toBe('plugin:ai-bridge:staged')
    expect(AI_BRIDGE_MAX_PAYLOAD_BYTES).toBe(256 * 1024)

    const dom = createSimpleDom()
    const container = dom.createElement('div')
    const overlayRoot = document.createElement('div')
    document.body.appendChild(overlayRoot)

    try {
      const editor = new InkivayaEditor()
      editor.mount(container, '# Title\n\nParagraph 1\n\nParagraph 2\n', {
        factory: dom,
        viewportHeight: 600
      })

      const rootCtx = new Context()
      const service = new InkivayaPluginService(rootCtx, { host: editor })
      let bridge: ReturnType<typeof installAiBridgePlugin> | null = null
      const aiPlugin = (callerCtx: Context): void => {
        bridge = installAiBridgePlugin(callerCtx, service, { overlayRoot })
      }
      const fork = rootCtx.plugin(aiPlugin)

      expect(bridge).not.toBeNull()
      if (!bridge) return
      const activeBridge: ReturnType<typeof installAiBridgePlugin> = bridge
      expect(editor.getExtensionStats().highlightProviders).toBe(2)

      // Start an active stream and register a staged proposal highlight
      const streamId = activeBridge.slotManager.start({
        docId: 'doc-1',
        docPath: '/repo/doc.md',
        actor: { kind: 'mcp-client', id: 'agent-1' },
        blockSpan: { blockIndex: 2, utf16Start: 0, utf16End: 5 }
      })
      activeBridge.setStagedRanges('prop-1', [{ blockIndex: 0, utf16Start: 2, utf16End: 7 }])

      expect(activeBridge.getActiveStreamCount()).toBe(1)
      expect(activeBridge.getStagedRangeCount()).toBe(1)
      expect(overlayRoot.querySelector(`[data-ai-stream-slot="${streamId}"]`)).not.toBeNull()

      // Dispose fork (simulates tab close / plugin unload)
      fork.dispose()

      expect(editor.getExtensionStats().highlightProviders).toBe(0)
      expect(activeBridge.getActiveStreamCount()).toBe(0)
      expect(activeBridge.getStagedRangeCount()).toBe(0)
      expect(overlayRoot.childElementCount).toBe(0)

      editor.destroy()
    } finally {
      overlayRoot.remove()
    }
  })

  it('exposes isImeBusy(), getSelectionBlockRange(), and getLastUserInputAt() on InkivayaHostAdapter', () => {
    const adapter = new InkivayaHostAdapter()
    const container = document.createElement('div')
    adapter.mount(container, '# Title\n\nFirst line\n\nSecond line\n', {})

    const editor = adapter.getInkivayaEditor()
    expect(editor).not.toBeNull()
    if (!editor) return

    expect(adapter.isImeBusy()).toBe(false)
    expect(adapter.getLastUserInputAt()).toBe(0)

    // Cross-block reversed selection must return ordered [startBlock, endBlock]
    editor.setSelection({
      anchor: { blockIndex: 4, utf16Offset: 3 },
      focus: { blockIndex: 2, utf16Offset: 1 },
      isCollapsed: false,
      affinity: 'trailing'
    })
    expect(adapter.getSelectionBlockRange()).toEqual([2, 4])

    // Simulated IME composition marks host busy
    editor.imeBridge?.handleCompositionStart()
    expect(adapter.isImeBusy()).toBe(true)
    editor.imeBridge?.handleCompositionCancel()
    expect(adapter.isImeBusy()).toBe(false)

    // User text edit updates lastUserInputAt for 1500ms active typing guard
    const before = Date.now()
    editor.insertTextInBlock(2, 0, 'X')
    expect(adapter.getLastUserInputAt()).toBeGreaterThanOrEqual(before)

    adapter.destroy()
  })

  it('M4 Task #6: remaps staged highlight block indices on non-overlapping StepMap edits and drops overlapped ones', () => {
    const dom = createSimpleDom()
    const container = dom.createElement('div')
    const editor = new InkivayaEditor()
    editor.mount(container, '# Title\n\nP1\n\nP2\n\nP3\n', { factory: dom, viewportHeight: 600 })

    const rootCtx = new Context()
    const service = new InkivayaPluginService(rootCtx, { host: editor })
    let bridge: ReturnType<typeof installAiBridgePlugin> | null = null
    const fork = rootCtx.plugin((callerCtx: Context) => {
      bridge = installAiBridgePlugin(callerCtx, service)
    })

    expect(bridge).not.toBeNull()
    if (!bridge) return
    const activeBridge: ReturnType<typeof installAiBridgePlugin> = bridge
    activeBridge.setStagedRanges('prop-a', [{ blockIndex: 4, utf16Start: 0, utf16End: 2 }])
    activeBridge.setStagedRanges('prop-b', [{ blockIndex: 1, utf16Start: 0, utf16End: 2 }])

    // Insert 2 blocks at block index 0 -> prop-a shifts 4 -> 6, prop-b shifts 1 -> 3
    activeBridge.remapStagedRanges(StepMap.fromRange(0, 0, 2))
    expect(activeBridge.getStagedRangeCount()).toBe(2)

    // Delete block 3 (prop-b) -> prop-b dropped, prop-a shifts 6 -> 5
    const dropped = activeBridge.remapStagedRanges(StepMap.fromRange(3, 1, 0))
    expect(dropped).toEqual(['prop-b'])
    expect(activeBridge.getStagedRangeCount()).toBe(1)

    fork.dispose()
    editor.destroy()
  })
})
