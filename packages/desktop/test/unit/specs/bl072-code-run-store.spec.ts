import { nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { codeExecutionOutputs } from '@/services/editor/codeExecutionOutputs'

const storeMocks = vi.hoisted(() => ({
  preferences: null as {
    codeRunPluginEnabled: boolean
    codeRunTimeoutSeconds: number
    codeRunMaxOutputKb: number
  } | null,
  editor: null as {
    currentFile: {
      id: string
      pathname: string
      markdown: string
      isReadOnly: boolean
    } | null
  } | null,
  probe: vi.fn(),
  execute: vi.fn(),
  abort: vi.fn()
}))

vi.mock('@/store/preferences', () => ({
  usePreferencesStore: () => storeMocks.preferences
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => storeMocks.editor
}))

import { useCodeRunStore } from '@/store/codeRun'

describe('BL-072 useCodeRunStore Pinia lifecycle & Engine 2 auto-clear', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    codeExecutionOutputs.clearAll()

    storeMocks.preferences = reactive({
      codeRunPluginEnabled: false,
      codeRunTimeoutSeconds: 15,
      codeRunMaxOutputKb: 64
    })
    storeMocks.editor = reactive({
      currentFile: {
        id: 'tab-1',
        pathname: '/workspace/demo.md',
        markdown: '```python\nprint("hi")\n```',
        isReadOnly: false
      }
    })
    storeMocks.probe.mockResolvedValue({
      runtimes: [
        { language: 'python', available: true, executablePath: '/usr/bin/python3' },
        { language: 'bash', available: true, executablePath: '/bin/bash' },
        { language: 'sh', available: true, executablePath: '/bin/sh' },
        { language: 'node', available: true, executablePath: '/usr/bin/node' }
      ]
    })
    storeMocks.execute.mockResolvedValue({
      ok: true,
      runId: 'run-store-1',
      tabId: 'tab-1',
      blockId: 'exec-0',
      language: 'python',
      stdout: 'hi\n',
      stderr: '',
      exitCode: 0,
      durationMs: 12,
      timedOut: false,
      aborted: false,
      truncated: false
    })
    storeMocks.abort.mockResolvedValue(true)

    Object.assign(globalThis, {
      window: {
        ...(globalThis.window as unknown as Record<string, unknown> | undefined),
        codeRun: {
          probe: storeMocks.probe,
          execute: storeMocks.execute,
          abort: storeMocks.abort
        }
      }
    })
  })

  it('keeps zero probing and zero auto-execution when disabled, then executes on click and clears on tab switch', async() => {
    const store = useCodeRunStore()
    expect(store.enabled).toBe(false)
    expect(store.executableBlocks).toEqual([])
    expect(storeMocks.probe).not.toHaveBeenCalled()
    expect(storeMocks.execute).not.toHaveBeenCalled()

    // Enable plugin -> probes runtimes once, still never runs document code automatically
    if (!storeMocks.preferences || !storeMocks.editor) {
      throw new Error('Mock stores not initialized')
    }
    storeMocks.preferences.codeRunPluginEnabled = true
    await nextTick()
    await Promise.resolve()

    expect(store.enabled).toBe(true)
    expect(store.executableBlocks).toHaveLength(1)
    expect(storeMocks.probe).toHaveBeenCalledTimes(1)
    expect(storeMocks.execute).not.toHaveBeenCalled()

    // Explicit click runs block and populates Engine 2 registry
    await store.runBlock(store.executableBlocks[0])
    expect(storeMocks.execute).toHaveBeenCalledTimes(1)
    expect(codeExecutionOutputs.getOutput('tab-1', 'exec-0')).toMatchObject({
      stdout: 'hi\n',
      stderr: '',
      exitCode: 0
    })

    // Switching active tab automatically clears previous tab outputs
    storeMocks.editor.currentFile = {
      id: 'tab-2',
      pathname: '/workspace/other.md',
      markdown: '# Other',
      isReadOnly: false
    }
    await nextTick()
    expect(codeExecutionOutputs.getOutput('tab-1', 'exec-0')).toBeNull()

    // Toggling off tears down kernel and clears runtime cache
    storeMocks.preferences.codeRunPluginEnabled = false
    await nextTick()
    expect(store.runtimes).toEqual([])
  })
})
