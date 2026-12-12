import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { Context, type ForkHandle } from '@inkiva/kernel'
import {
  AGENTS_LINT_SERVICE_NAME,
  agentsLintPlugin,
  isAgentSpecFilename,
  type AgentLintDiagnostic,
  type AgentLintResult,
  type AgentsLintService
} from '@shared/plugins/agentsLint'
import bus from '@/bus'
import { useEditorStore } from './editor'

const LINT_DEBOUNCE_MS = 350

export const useAgentsLintStore = defineStore('agentsLint', () => {
  const editorStore = useEditorStore()

  const panelOpen = ref(false)
  const result = ref<AgentLintResult | null>(null)
  const checkingRoutes = ref(false)

  let kernelCtx: Context | null = null
  let kernelHandle: ForkHandle | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let runSeq = 0

  const currentFilePathOrName = computed(() => {
    const file = editorStore.currentFile
    if (!file) return ''
    return file.pathname || file.filename || ''
  })

  const isCurrentFileAgentSpec = computed(() => isAgentSpecFilename(currentFilePathOrName.value))

  const badgeVisible = computed(() => isCurrentFileAgentSpec.value || panelOpen.value)

  function ensureKernelService(): AgentsLintService | null {
    if (!kernelCtx) {
      kernelCtx = new Context()
      kernelHandle = kernelCtx.plugin(agentsLintPlugin)
    }
    return kernelCtx.get<AgentsLintService>(AGENTS_LINT_SERVICE_NAME) ?? null
  }

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  async function runLintNow(): Promise<void> {
    const file = editorStore.currentFile
    const filePathOrName = currentFilePathOrName.value
    if (!file || (!isAgentSpecFilename(filePathOrName) && !panelOpen.value)) {
      result.value = null
      return
    }

    const service = ensureKernelService()
    if (!service) return

    const seq = ++runSeq
    const markdown = file.markdown ?? ''
    const initial = service.lint({ filePathOrName, markdown })
    result.value = initial

    if (
      initial.isAgentSpec &&
      initial.relativeRoutes.length > 0 &&
      file.pathname &&
      typeof window !== 'undefined' &&
      window.workspaceRead?.checkRelativePaths
    ) {
      checkingRoutes.value = true
      try {
        const routeExistsMap = await window.workspaceRead.checkRelativePaths(
          file.pathname,
          initial.relativeRoutes
        )
        if (seq !== runSeq) return
        result.value = service.lint({ filePathOrName, markdown, routeExistsMap })
      } catch {
        // Keep structural lint result when IPC route check is unavailable.
      } finally {
        if (seq === runSeq) {
          checkingRoutes.value = false
        }
      }
    }
  }

  function scheduleLint(): void {
    clearDebounce()
    if (!isCurrentFileAgentSpec.value && !panelOpen.value) {
      result.value = null
      return
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void runLintNow()
    }, LINT_DEBOUNCE_MS)
  }

  watch(
    [currentFilePathOrName, panelOpen],
    ([filePathOrName, open]) => {
      if (!isAgentSpecFilename(filePathOrName) && !open) {
        clearDebounce()
        runSeq++
        checkingRoutes.value = false
        result.value = null
        return
      }
      void runLintNow()
    },
    { immediate: true }
  )

  watch(
    () => editorStore.currentFile?.markdown,
    () => {
      if (!isCurrentFileAgentSpec.value && !panelOpen.value) return
      scheduleLint()
    }
  )

  function openPanel(): void {
    panelOpen.value = true
    void runLintNow()
  }

  function closePanel(): void {
    panelOpen.value = false
  }

  function togglePanel(): void {
    if (panelOpen.value) {
      closePanel()
    } else {
      openPanel()
    }
  }

  function jumpToDiagnostic(diagnostic: AgentLintDiagnostic): void {
    const file = editorStore.currentFile
    if (!file) return
    const targetLine = Math.max(1, Math.trunc(diagnostic.line || 1))
    if (file.pathname || file.id) {
      bus.emit('navigate-document-line', {
        pathname: file.pathname ?? '',
        documentId: file.id ?? '',
        line: targetLine
      })
    }
  }

  function dispose(): void {
    clearDebounce()
    runSeq++
    checkingRoutes.value = false
    result.value = null
    if (kernelHandle) {
      kernelHandle.dispose()
      kernelHandle = null
    }
    if (kernelCtx) {
      kernelCtx.scope.dispose()
      kernelCtx = null
    }
  }

  return {
    panelOpen,
    result,
    checkingRoutes,
    isCurrentFileAgentSpec,
    badgeVisible,
    runLintNow,
    openPanel,
    closePanel,
    togglePanel,
    jumpToDiagnostic,
    dispose
  }
})
