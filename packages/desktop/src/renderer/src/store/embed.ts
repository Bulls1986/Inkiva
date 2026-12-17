import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { EmbedResolvedBlock } from '@shared/types/embed'
import {
  EMBED_DEFAULT_MAX_DEPTH,
  hasEmbedDirectiveSyntax,
  toPlainEmbedResolveRequest
} from '@shared/embed/markdownEmbedEngine'
import { useEditorStore } from './editor'
import { useProjectStore } from './project'

export const useEmbedStore = defineStore('embed', () => {
  const blocks = ref<EmbedResolvedBlock[]>([])
  const resolvedSourcePath = ref<string | null>(null)
  const loading = ref(false)
  const collapsedIds = ref<Record<string, boolean>>({})

  let resolveSerial = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  const hasBlocks = computed(() => blocks.value.length > 0)

  const clearTimer = (): void => {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const collectPlainOpenTabs = () => {
    const editorStore = useEditorStore()
    return (editorStore.tabs ?? [])
      .filter((tab) => Boolean(tab?.pathname))
      .map((tab) => ({
        id: String(tab.id),
        pathname: String(tab.pathname),
        markdown: String(tab.markdown ?? ''),
        isSaved: Boolean(tab.isSaved)
      }))
  }

  async function resolveForDocument(input: {
    sourcePath: string | null
    markdown: string
  }): Promise<void> {
    clearTimer()
    const sourcePath = input.sourcePath ? String(input.sourcePath) : null
    const markdown = String(input.markdown ?? '')

    // Zero overhead when the document has no embed-like syntax or no file identity.
    if (!sourcePath || !hasEmbedDirectiveSyntax(markdown)) {
      resolveSerial += 1
      if (blocks.value.length > 0) blocks.value = []
      if (resolvedSourcePath.value !== sourcePath) resolvedSourcePath.value = sourcePath
      if (loading.value) loading.value = false
      return
    }

    if (!window.markdownEmbed?.resolve) {
      blocks.value = []
      resolvedSourcePath.value = sourcePath
      loading.value = false
      return
    }

    const serial = ++resolveSerial
    loading.value = true
    try {
      const projectStore = useProjectStore()
      const workspaceRoot = projectStore.projectTree?.pathname
        ? String(projectStore.projectTree.pathname)
        : null

      const result = await window.markdownEmbed.resolve(
        toPlainEmbedResolveRequest({
          sourcePath,
          workspaceRoot,
          markdown,
          maxDepth: EMBED_DEFAULT_MAX_DEPTH,
          openTabs: collectPlainOpenTabs()
        })
      )
      if (serial !== resolveSerial) return
      blocks.value = Array.isArray(result?.blocks) ? result.blocks : []
      resolvedSourcePath.value = result?.sourcePath ?? sourcePath
    } catch {
      if (serial !== resolveSerial) return
      blocks.value = []
    } finally {
      if (serial === resolveSerial) {
        loading.value = false
      }
    }
  }

  function scheduleResolveForCurrentDocument(input: {
    sourcePath: string | null
    markdown: string
    delayMs?: number
  }): void {
    clearTimer()
    if (!input.sourcePath || !hasEmbedDirectiveSyntax(input.markdown)) {
      void resolveForDocument(input)
      return
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void resolveForDocument(input)
    }, input.delayMs ?? 240)
  }

  function isCollapsed(blockId: string): boolean {
    return Boolean(collapsedIds.value[blockId])
  }

  function toggleCollapsed(blockId: string): void {
    collapsedIds.value = {
      ...collapsedIds.value,
      [blockId]: !collapsedIds.value[blockId]
    }
  }

  function openSource(block: EmbedResolvedBlock): void {
    const editorStore = useEditorStore()
    const currentPath = editorStore.currentFile?.pathname ?? resolvedSourcePath.value ?? ''
    const slashIdx = Math.max(currentPath.lastIndexOf('/'), currentPath.lastIndexOf('\\'))
    const dirname = slashIdx > 0 ? currentPath.slice(0, slashIdx) : currentPath || ''
    if (!block?.rawDestination) return
    editorStore.FORMAT_LINK_CLICK({
      data: { href: block.rawDestination },
      dirname
    })
  }

  function reloadCurrentDocument(): void {
    const editorStore = useEditorStore()
    const file = editorStore.currentFile
    void resolveForDocument({
      sourcePath: file?.pathname ?? resolvedSourcePath.value,
      markdown: file?.markdown ?? ''
    })
  }

  return {
    blocks,
    resolvedSourcePath,
    loading,
    collapsedIds,
    hasBlocks,
    resolveForDocument,
    scheduleResolveForCurrentDocument,
    isCollapsed,
    toggleCollapsed,
    openSource,
    reloadCurrentDocument
  }
})
