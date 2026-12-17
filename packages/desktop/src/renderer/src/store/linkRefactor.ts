import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  LinkRefactorFilePlan,
  LinkRefactorPathKind
} from '@shared/types/linkRefactor'
import {
  toPlainLinkRefactorApplyRequest,
  toPlainLinkRefactorInspectRequest
} from '@shared/linkRefactor/linkRefactorEngine'
import { t } from '@/i18n'
import notice from '@/services/notification'
import { useEditorStore } from './editor'
import { useProjectStore } from './project'

export const useLinkRefactorStore = defineStore('linkRefactor', () => {
  const dialogVisible = ref(false)
  const applying = ref(false)
  const workspaceRoot = ref<string | null>(null)
  const fromPath = ref('')
  const toPath = ref('')
  const pathKind = ref<LinkRefactorPathKind>('file')
  const files = ref<LinkRefactorFilePlan[]>([])
  const selectedFilePaths = ref<string[]>([])
  const truncated = ref(false)

  let inspectSerial = 0

  const totalFiles = computed(() => files.value.length)
  const totalLinks = computed(() =>
    files.value.reduce((acc, file) => acc + file.matchCount, 0)
  )
  const selectedLinkCount = computed(() => {
    const selectedSet = new Set(selectedFilePaths.value)
    return files.value.reduce(
      (acc, file) => (selectedSet.has(file.filePath) ? acc + file.matchCount : acc),
      0
    )
  })
  const allSelected = computed(
    () =>
      files.value.length > 0 &&
      selectedFilePaths.value.length === files.value.length
  )

  function resetDialogState(): void {
    dialogVisible.value = false
    applying.value = false
    files.value = []
    selectedFilePaths.value = []
    truncated.value = false
    fromPath.value = ''
    toPath.value = ''
    workspaceRoot.value = null
  }

  function collectPlainOpenTabs() {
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

  async function inspectAfterPathChange(input: {
    fromPath: string
    toPath: string
    pathKind: LinkRefactorPathKind
  }): Promise<void> {
    if (!window.linkRefactor?.inspect) {
      return
    }
    const projectStore = useProjectStore()
    const root = projectStore.projectTree?.pathname
      ? String(projectStore.projectTree.pathname)
      : ''
    if (!root || !input.fromPath || !input.toPath || input.fromPath === input.toPath) {
      return
    }

    const serial = ++inspectSerial
    try {
      const inspection = await window.linkRefactor.inspect(
        toPlainLinkRefactorInspectRequest({
          workspaceRoot: root,
          fromPath: input.fromPath,
          toPath: input.toPath,
          pathKind: input.pathKind,
          openTabs: collectPlainOpenTabs()
        })
      )

      if (serial !== inspectSerial) {
        return
      }

      if (!inspection || !Array.isArray(inspection.files) || inspection.files.length === 0) {
        resetDialogState()
        return
      }

      workspaceRoot.value = inspection.workspaceRoot ?? root
      fromPath.value = inspection.fromPath
      toPath.value = inspection.toPath
      pathKind.value = inspection.pathKind
      files.value = inspection.files
      selectedFilePaths.value = inspection.files
        .filter((file) => file.selectedByDefault !== false)
        .map((file) => file.filePath)
      truncated.value = Boolean(inspection.truncated)
      dialogVisible.value = true
    } catch {
      resetDialogState()
    }
  }

  function toggleFileSelection(filePath: string): void {
    const next = new Set(selectedFilePaths.value)
    if (next.has(filePath)) {
      next.delete(filePath)
    } else {
      next.add(filePath)
    }
    selectedFilePaths.value = files.value
      .map((file) => file.filePath)
      .filter((candidate) => next.has(candidate))
  }

  function toggleSelectAll(): void {
    if (allSelected.value) {
      selectedFilePaths.value = []
      return
    }
    selectedFilePaths.value = files.value.map((file) => file.filePath)
  }

  function moveOnly(): void {
    resetDialogState()
  }

  async function confirmUpdateSelected(): Promise<void> {
    if (applying.value || selectedFilePaths.value.length === 0) {
      return
    }
    if (!window.linkRefactor?.apply || !workspaceRoot.value) {
      resetDialogState()
      return
    }

    applying.value = true
    try {
      const result = await window.linkRefactor.apply(
        toPlainLinkRefactorApplyRequest({
          workspaceRoot: workspaceRoot.value,
          fromPath: fromPath.value,
          toPath: toPath.value,
          pathKind: pathKind.value,
          selectedFilePaths: [...selectedFilePaths.value],
          openTabs: collectPlainOpenTabs()
        })
      )

      const editorStore = useEditorStore()
      if (result.updatedFiles.length > 0) {
        editorStore.APPLY_LINK_REFACTOR_UPDATES?.(result.updatedFiles)
      }

      const msg =
        result.skippedFiles.length > 0
          ? t('linkRefactor.toastPartialSkipped', {
            files: result.totalUpdatedFiles,
            links: result.totalUpdatedLinks,
            skipped: result.skippedFiles.length
          })
          : t('linkRefactor.toastUpdated', {
            files: result.totalUpdatedFiles,
            links: result.totalUpdatedLinks
          })

      notice.notify({
        title: t('linkRefactor.title'),
        message: msg,
        type: 'primary'
      })
      resetDialogState()
    } catch {
      applying.value = false
      notice.notify({
        title: t('linkRefactor.title'),
        message: t('linkRefactor.toastFailed'),
        type: 'error'
      })
    }
  }

  return {
    dialogVisible,
    applying,
    workspaceRoot,
    fromPath,
    toPath,
    pathKind,
    files,
    selectedFilePaths,
    truncated,
    totalFiles,
    totalLinks,
    selectedLinkCount,
    allSelected,
    inspectAfterPathChange,
    toggleFileSelection,
    toggleSelectAll,
    moveOnly,
    confirmUpdateSelected,
    resetDialogState
  }
})
