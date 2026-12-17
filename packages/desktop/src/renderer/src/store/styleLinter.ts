import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { Context, type ForkHandle } from '@inkiva/kernel'
import {
  STYLE_LINTER_SERVICE_NAME,
  styleLinterPlugin,
  type StyleLinterService
} from '@shared/plugins/styleLinter'
import { computeStyleLintStats } from '@shared/styleLinter/styleLinterEngine'
import type { PreflightIssue } from '@shared/types/preflight'
import type { StyleLintCategory } from '@shared/types/styleLinter'
import bus from '@/bus'
import { sharedReadOnlyDecorations } from '@/services/editor/readOnlyDecorations'
import { useEditorStore } from './editor'
import { usePreferencesStore } from './preferences'

const CHECK_DEBOUNCE_MS = 350

export const useStyleLinterStore = defineStore('styleLinter', () => {
  const preferencesStore = usePreferencesStore()
  const editorStore = useEditorStore()

  const enabled = computed(() => Boolean(preferencesStore.styleLinterPluginEnabled))
  const ignoredItems = computed<string[]>(() =>
    Array.isArray(preferencesStore.styleLinterIgnoredItems)
      ? preferencesStore.styleLinterIgnoredItems.filter(
        (key): key is string => typeof key === 'string' && key.trim().length > 0
      )
      : []
  )

  const drawerOpen = ref(false)
  const filterCategory = ref<'all' | StyleLintCategory>('all')
  const issues = ref<PreflightIssue[]>([])
  const selectedIssueId = ref<string | null>(null)

  const stats = computed(() => computeStyleLintStats(issues.value))
  const filteredIssues = computed(() => {
    if (filterCategory.value === 'all') return issues.value
    return issues.value.filter((item) => item.category === filterCategory.value)
  })

  let rootCtx: Context | null = null
  let pluginHandle: ForkHandle | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  function getActiveDocumentId(): string {
    const file = editorStore.currentFile
    if (!file) return ''
    return file.pathname || file.id || file.filename || ''
  }

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  function ensureKernelMounted(): StyleLinterService | null {
    if (!enabled.value) return null
    if (!rootCtx) {
      rootCtx = new Context()
    }
    if (!pluginHandle) {
      pluginHandle = rootCtx.plugin(styleLinterPlugin, {
        decorationPort: sharedReadOnlyDecorations,
        initialIgnoredKeys: ignoredItems.value
      })
    }
    return rootCtx.get<StyleLinterService>(STYLE_LINTER_SERVICE_NAME) ?? null
  }

  function teardownKernel(): void {
    clearDebounce()
    selectedIssueId.value = null
    issues.value = []
    if (pluginHandle) {
      pluginHandle.dispose()
      pluginHandle = null
    }
  }

  function runCheckNow(): PreflightIssue[] {
    if (!enabled.value) {
      teardownKernel()
      return []
    }
    const file = editorStore.currentFile
    const docId = getActiveDocumentId()
    if (!file || !docId || typeof file.markdown !== 'string') {
      issues.value = []
      selectedIssueId.value = null
      return []
    }

    const service = ensureKernelMounted()
    if (!service) return []
    const next = service.analyzeDocument(docId, file.markdown, {
      ignoredKeys: ignoredItems.value
    })
    issues.value = next
    if (selectedIssueId.value && !next.some((item) => item.id === selectedIssueId.value)) {
      selectedIssueId.value = null
    }
    return next
  }

  function scheduleCheck(): void {
    clearDebounce()
    if (!enabled.value) return
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      runCheckNow()
    }, CHECK_DEBOUNCE_MS)
  }

  function selectIssue(id: string | null): void {
    selectedIssueId.value = id
  }

  function jumpToIssue(issue: PreflightIssue): void {
    const file = editorStore.currentFile
    if (!file) return
    selectedIssueId.value = issue.id
    bus.emit('navigate-document-line', {
      pathname: file.pathname ?? '',
      documentId: file.id ?? '',
      line: Math.max(1, Math.trunc(issue.line || 1))
    })
  }

  function setFilterCategory(category: 'all' | StyleLintCategory): void {
    filterCategory.value = category
  }

  async function toggleEnabled(nextEnabled?: boolean): Promise<void> {
    const target = typeof nextEnabled === 'boolean' ? nextEnabled : !enabled.value
    await preferencesStore
      .SET_SINGLE_PREFERENCE({
        type: 'styleLinterPluginEnabled',
        value: target
      })
      .catch(() => undefined)
  }

  async function ignoreItem(ignoreKey: string): Promise<void> {
    const trimmed = ignoreKey.trim()
    if (!trimmed) return
    const next = Array.from(new Set([...ignoredItems.value, trimmed]))
    selectedIssueId.value = null
    await preferencesStore
      .SET_SINGLE_PREFERENCE({
        type: 'styleLinterIgnoredItems',
        value: next
      })
      .catch(() => undefined)
    const service = rootCtx?.get<StyleLinterService>(STYLE_LINTER_SERVICE_NAME)
    if (service) {
      service.setIgnoredKeys(next)
      const docId = getActiveDocumentId()
      issues.value = docId ? [...service.getIssues(docId)] : []
    }
  }

  async function restoreIgnoredItem(ignoreKey: string): Promise<void> {
    const next = ignoredItems.value.filter((k) => k !== ignoreKey)
    await preferencesStore
      .SET_SINGLE_PREFERENCE({
        type: 'styleLinterIgnoredItems',
        value: next
      })
      .catch(() => undefined)
    const service = rootCtx?.get<StyleLinterService>(STYLE_LINTER_SERVICE_NAME)
    if (service) {
      service.setIgnoredKeys(next)
      const docId = getActiveDocumentId()
      issues.value = docId ? [...service.getIssues(docId)] : []
    }
  }

  async function clearIgnoredItems(): Promise<void> {
    await preferencesStore
      .SET_SINGLE_PREFERENCE({
        type: 'styleLinterIgnoredItems',
        value: []
      })
      .catch(() => undefined)
    const service = rootCtx?.get<StyleLinterService>(STYLE_LINTER_SERVICE_NAME)
    if (service) {
      service.setIgnoredKeys([])
      const docId = getActiveDocumentId()
      issues.value = docId ? [...service.getIssues(docId)] : []
    }
  }

  function openDrawer(): void {
    drawerOpen.value = false
    bus.emit('open-preflight')
  }

  function closeDrawer(): void {
    drawerOpen.value = false
    bus.emit('preflight-close-drawer')
  }

  function toggleDrawer(): void {
    bus.emit('open-preflight')
  }

  watch(
    enabled,
    (isEnabled) => {
      if (!isEnabled) {
        teardownKernel()
        return
      }
      ensureKernelMounted()
      runCheckNow()
    },
    { immediate: true }
  )

  watch(
    () => [editorStore.currentFile?.id, editorStore.currentFile?.markdown] as const,
    () => {
      if (!enabled.value) return
      scheduleCheck()
    }
  )

  watch(ignoredItems, (keys) => {
    const service = rootCtx?.get<StyleLinterService>(STYLE_LINTER_SERVICE_NAME)
    if (service) {
      service.setIgnoredKeys(keys)
      const docId = getActiveDocumentId()
      issues.value = docId ? [...service.getIssues(docId)] : []
    }
  })

  bus.on('style-linter-close-drawer', closeDrawer)

  return {
    enabled,
    ignoredItems,
    drawerOpen,
    filterCategory,
    issues,
    filteredIssues,
    stats,
    selectedIssueId,
    runCheckNow,
    selectIssue,
    jumpToIssue,
    setFilterCategory,
    toggleEnabled,
    ignoreItem,
    restoreIgnoredItem,
    clearIgnoredItems,
    openDrawer,
    closeDrawer,
    toggleDrawer
  }
})
