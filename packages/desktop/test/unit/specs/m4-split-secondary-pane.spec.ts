import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EditorHostEvents, EditorHostOptions, EditorHostPort } from '@/editor/EditorHostPort'
import { createSplitSecondaryPaneController } from '@/components/editorWithTabs/splitSecondaryPaneController'

interface FakeHost extends EditorHostPort {
  markdown: string
  options: EditorHostOptions
  destroyed: number
  invalidatedImageCache: number
  setReadOnlyHistory: boolean[]
  emitEvent<K extends keyof EditorHostEvents>(event: K, payload: EditorHostEvents[K]): void
}

function makeFakeHost(kernel: 'inkivaya' | 'muya'): FakeHost {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const host: FakeHost = {
    kernel,
    markdown: '',
    options: {},
    destroyed: 0,
    invalidatedImageCache: 0,
    setReadOnlyHistory: [],
    surface: {
      revealBlock: () => true,
      getBlockOffset: () => 0,
      isWindowed: () => false,
      prepareForNavigation: () => {}
    },
    mount(_container, initialMarkdown, options) {
      host.markdown = initialMarkdown
      host.options = { ...options }
    },
    captureSnapshot() {
      const md = host.markdown
      return {
        docVersion: 1,
        toUtf8Chunks: function * () {
          yield new TextEncoder().encode(md)
        },
        toMarkdownString: () => md,
        release: () => {}
      }
    },
    setContent(md) {
      host.markdown = md
    },
    replaceContent(md) {
      host.markdown = md
    },
    undo() {},
    redo() {},
    focus() {},
    blur() {},
    hasFocus: () => false,
    selectAll() {},
    setOptions(partial) {
      host.options = { ...host.options, ...partial }
      if (typeof partial.readOnly === 'boolean') {
        host.setReadOnlyHistory.push(partial.readOnly)
      }
    },
    getTOC: () => [],
    search: () => ({ index: -1, matches: [], value: '', total: 0, jumpTo: () => false, clear: () => {} }),
    attachTab() {},
    detachTab: () => ({
      tabId: 'cold',
      kernel,
      estimatedBytes: 0,
      dispose: () => {}
    }),
    on(event, listener) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(listener as (payload: unknown) => void)
      return () => set?.delete(listener as (payload: unknown) => void)
    },
    emitEvent(event, payload) {
      for (const cb of listeners.get(event) ?? []) {
        cb(payload)
      }
    },
    destroy() {
      host.destroyed += 1
      listeners.clear()
    }
  }
  return host
}

const repoRoot = path.resolve(process.cwd(), '../..')
const splitPanePath = path.join(
  repoRoot,
  'packages/desktop/src/renderer/src/components/editorWithTabs/SplitSecondaryEditorPane.vue'
)
const controllerPath = path.join(
  repoRoot,
  'packages/desktop/src/renderer/src/components/editorWithTabs/splitSecondaryPaneController.ts'
)

describe('M4-Wave 3A: SplitSecondaryEditorPane @muyajs/core decoupling', () => {
  it('has zero @muyajs/core references and zero top-level static @inkiva/inkivaya imports', () => {
    for (const filePath of [splitPanePath, controllerPath]) {
      const src = fs.readFileSync(filePath, 'utf8')
      expect(src, `${path.basename(filePath)} must not reference @muyajs/core`).not.toContain(
        '@muyajs/core'
      )
      expect(src, `${path.basename(filePath)} must not statically import @inkiva/inkivaya`).not.toMatch(
        /^\s*import\s+.*from\s+['"]@inkiva\/inkivaya['"]/m
      )
    }
  })

  it('mounts inkivaya kernel, syncs edits/external markdown/readOnly, remounts cleanly, and destroys idempotently', async() => {
    const file = { id: 'tab-1', markdown: '# Split A\n\nBody\n', isReadOnly: false }
    const created: FakeHost[] = []
    const changes: Array<{ id: string; markdown: string; preserveTrailingNewlines: true }> = []
    const controller = createSplitSecondaryPaneController({
      kernel: 'inkivaya',
      getFile: () => file,
      getLanguage: () => 'en',
      getMountOptions: () => ({ readOnly: file.isReadOnly, spellcheckEnabled: false }),
      onContentChange: (p) => changes.push(p),
      isRemoteImageBlockedForTab: () => false,
      onRemoteImageBlocked: () => {},
      createInkivayaHost: async() => {
        const h = makeFakeHost('inkivaya')
        created.push(h)
        return h
      }
    })

    const container = document.createElement('div')
    await controller.mount(container)
    expect(created).toHaveLength(1)
    expect(created[0].markdown).toBe('# Split A\n\nBody\n')

    // User edit propagates
    created[0].markdown = '# Split A\n\nEdited\n'
    created[0].emitEvent('content-change', { docVersion: 2 })
    expect(changes).toEqual([
      { id: 'tab-1', markdown: '# Split A\n\nEdited\n', preserveTrailingNewlines: true }
    ])

    // External markdown syncs without echoing content-change
    file.markdown = '# Split A\n\nExternal\n'
    controller.syncMarkdown(file.markdown)
    expect(created[0].markdown).toBe('# Split A\n\nExternal\n')
    expect(changes).toHaveLength(1)

    // Read-only sync blocks edit propagation
    file.isReadOnly = true
    controller.syncReadOnly(true)
    expect(created[0].setReadOnlyHistory).toContain(true)
    created[0].emitEvent('content-change', { docVersion: 3 })
    expect(changes).toHaveLength(1)

    // Remount on tab id switch destroys old host
    file.id = 'tab-2'
    await controller.mount(container)
    expect(created[0].destroyed).toBe(1)
    expect(created).toHaveLength(2)

    // Idempotent destroy
    controller.destroy()
    controller.destroy()
    expect(created[1].destroyed).toBe(1)
  })

  it('forwards remote-image-blocked/invalidateImageCache and discards stale async resolves on destroy', async() => {
    const file = { id: 'tab-iv', markdown: '# Secondary\n', isReadOnly: false }
    const created: FakeHost[] = []
    const blocked: Array<{ tabId: string; item: { src: string; alt?: string; host: string } }> = []
    let capturedOnBlocked: ((p: unknown) => void) | undefined
    let resolveLate: ((h: FakeHost & { invalidateImageCache?: () => void }) => void) | undefined

    const controller = createSplitSecondaryPaneController({
      kernel: 'inkivaya',
      getFile: () => file,
      getLanguage: () => 'zh-CN',
      getMountOptions: () => ({ readOnly: false }),
      onContentChange: () => {},
      isRemoteImageBlockedForTab: () => true,
      onRemoteImageBlocked: (tabId, item) => blocked.push({ tabId, item }),
      createInkivayaHost: async() => {
        const h = makeFakeHost('inkivaya') as FakeHost & { invalidateImageCache?: () => void }
        h.invalidateImageCache = () => {
          h.invalidatedImageCache += 1
        }
        const origMount = h.mount
        h.mount = (c, md, opts) => {
          capturedOnBlocked = opts.onRemoteImageBlocked as ((p: unknown) => void) | undefined
          origMount(c, md, opts)
        }
        created.push(h)
        if (created.length === 2) {
          return new Promise((resolve) => {
            resolveLate = resolve
          })
        }
        return h
      }
    })

    const container = document.createElement('div')
    await controller.mount(container)
    expect(created[0].markdown).toBe('# Secondary\n')

    capturedOnBlocked?.({ src: 'https://cdn.example.com/a.png', alt: 'A', host: 'cdn.example.com' })
    expect(blocked).toEqual([
      { tabId: 'tab-iv', item: { src: 'https://cdn.example.com/a.png', alt: 'A', host: 'cdn.example.com' } }
    ])

    controller.invalidateImageCache()
    expect(created[0].invalidatedImageCache).toBe(1)

    // Destroy while an async remount is pending -> late resolve must immediately destroy itself
    const pendingMount = controller.mount(container)
    controller.destroy()
    resolveLate?.(created[1] as FakeHost & { invalidateImageCache?: () => void })
    await pendingMount
    expect(created[0].destroyed).toBe(1)
    expect(created[1].destroyed).toBe(1)
  })
})
