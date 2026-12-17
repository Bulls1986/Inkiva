import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { Context, type ForkHandle } from '@inkiva/kernel'
import {
  CODE_RUN_SERVICE_NAME,
  codeExecutionOutputs,
  codeRunPlugin,
  parseExecutableCodeBlocks,
  type CodeRunService
} from '@shared/plugins/codeRun'
import {
  clampCodeRunMaxOutputKb,
  clampCodeRunTimeoutSeconds,
  type CodeRunBlockRecord,
  type CodeRunLanguage,
  type CodeRunRuntimeStatus,
  type ExecutableCodeBlock
} from '@shared/types/codeRun'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'

function getParentDirectory(pathname?: string | null): string | null {
  if (!pathname) return null
  const normalized = pathname.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  if (idx <= 0) return null
  return pathname.slice(0, idx)
}

export const useCodeRunStore = defineStore('codeRun', () => {
  const preferencesStore = usePreferencesStore()
  const editorStore = useEditorStore()

  const enabled = computed(() => Boolean(preferencesStore.codeRunPluginEnabled))
  const timeoutMs = computed(
    () => clampCodeRunTimeoutSeconds(preferencesStore.codeRunTimeoutSeconds) * 1000
  )
  const maxOutputBytes = computed(
    () => clampCodeRunMaxOutputKb(preferencesStore.codeRunMaxOutputKb) * 1024
  )

  const runtimes = ref<CodeRunRuntimeStatus[]>([])
  const probing = ref(false)
  const revision = ref(0)

  let rootCtx: Context | null = null
  let pluginHandle: ForkHandle | null = null
  let disposeRegistryListener: (() => void) | null = null

  const activeTabId = computed(() => String(editorStore.currentFile?.id ?? ''))

  const executableBlocks = computed<ExecutableCodeBlock[]>(() => {
    if (!enabled.value) return []
    const markdown = editorStore.currentFile?.markdown
    if (typeof markdown !== 'string' || !markdown.includes('```') && !markdown?.includes('~~~')) {
      return []
    }
    return parseExecutableCodeBlocks(markdown)
  })

  function ensureKernelMounted(): CodeRunService | null {
    if (!enabled.value) return null
    if (!rootCtx) {
      rootCtx = new Context()
    }
    if (!pluginHandle) {
      pluginHandle = rootCtx.plugin(codeRunPlugin, {
        registry: codeExecutionOutputs,
        isReadOnly: () => Boolean(editorStore.currentFile?.isReadOnly)
      })
    }
    if (!disposeRegistryListener) {
      disposeRegistryListener = codeExecutionOutputs.onChange(() => {
        revision.value += 1
      })
    }
    return rootCtx.get<CodeRunService>(CODE_RUN_SERVICE_NAME) ?? null
  }

  function teardownKernel(): void {
    if (disposeRegistryListener) {
      disposeRegistryListener()
      disposeRegistryListener = null
    }
    if (pluginHandle) {
      pluginHandle.dispose()
      pluginHandle = null
    }
    codeExecutionOutputs.clearAll()
    runtimes.value = []
    probing.value = false
    revision.value += 1
  }

  async function refreshRuntimes(refresh = false): Promise<CodeRunRuntimeStatus[]> {
    if (!enabled.value) {
      runtimes.value = []
      return []
    }
    const service = ensureKernelMounted()
    if (!service) return []
    probing.value = true
    try {
      const probed = await service.probeRuntimes(refresh)
      runtimes.value = probed
      return probed
    } catch {
      runtimes.value = []
      return []
    } finally {
      probing.value = false
    }
  }

  function isRuntimeAvailable(language: CodeRunLanguage): boolean {
    if (!enabled.value) return false
    // Before probe finishes or in environments without probe data, allow click unless explicitly missing.
    if (runtimes.value.length === 0) return true
    const entry = runtimes.value.find((item) => item.language === language)
    return entry ? entry.available : false
  }

  function getRecordForBlock(blockId: string): CodeRunBlockRecord | null {
    void revision.value
    const tabId = activeTabId.value
    if (!tabId || !blockId) return null
    return codeExecutionOutputs.getRecord(tabId, blockId)
  }

  async function runBlock(block: ExecutableCodeBlock): Promise<void> {
    if (!enabled.value) return
    const tabId = activeTabId.value
    if (!tabId || editorStore.currentFile?.isReadOnly) return
    const service = ensureKernelMounted()
    if (!service) return
    await service.runBlock(tabId, block, {
      cwd: getParentDirectory(editorStore.currentFile?.pathname),
      timeoutMs: timeoutMs.value,
      maxOutputBytes: maxOutputBytes.value
    })
  }

  async function abortBlock(blockId: string): Promise<boolean> {
    const tabId = activeTabId.value
    if (!tabId || !blockId) return false
    const service = rootCtx?.get<CodeRunService>(CODE_RUN_SERVICE_NAME)
    if (!service) return false
    return await service.abortBlock(tabId, blockId)
  }

  function toggleCollapsed(blockId: string): void {
    const tabId = activeTabId.value
    if (!tabId || !blockId) return
    codeExecutionOutputs.toggleCollapsed(tabId, blockId)
  }

  function clearBlockOutput(blockId: string): void {
    const tabId = activeTabId.value
    if (!tabId || !blockId) return
    codeExecutionOutputs.clearBlock(tabId, blockId)
  }

  function clearTab(tabId: string): void {
    if (!tabId) return
    const service = rootCtx?.get<CodeRunService>(CODE_RUN_SERVICE_NAME)
    if (service) {
      service.clearTab(tabId)
      return
    }
    codeExecutionOutputs.clearTab(tabId)
  }

  watch(
    enabled,
    (isEnabled) => {
      if (!isEnabled) {
        teardownKernel()
        return
      }
      ensureKernelMounted()
      void refreshRuntimes(false)
    },
    { immediate: true }
  )

  watch(
    () => editorStore.currentFile?.id ?? '',
    (nextTabId, prevTabId) => {
      if (prevTabId && prevTabId !== nextTabId) {
        clearTab(prevTabId)
      }
    }
  )

  return {
    enabled,
    runtimes,
    probing,
    revision,
    executableBlocks,
    refreshRuntimes,
    isRuntimeAvailable,
    getRecordForBlock,
    runBlock,
    abortBlock,
    toggleCollapsed,
    clearBlockOutput,
    clearTab
  }
})
