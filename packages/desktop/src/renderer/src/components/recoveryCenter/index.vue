<template>
  <div class="recovery-center-host">
    <div
      v-if="currentFile?.recoverySourcePath !== undefined"
      class="recovery-document-note"
      data-testid="recovery-document-note"
    >
      {{ recoveryDocumentNote }}
    </div>

    <div
      v-if="hasAnyRecoveryItems && !bannerDismissed"
      class="recovery-banner"
      data-testid="recovery-banner"
    >
      <span>{{ bannerText }}</span>
      <button
        type="button"
        class="recovery-link"
        @click="openDialog"
      >
        {{ t('recoveryCenter.reviewAction') }}
      </button>
      <button
        type="button"
        class="recovery-dismiss"
        :aria-label="t('dialog.close')"
        @click="dismissBanner"
      >
        ×
      </button>
    </div>

    <el-dialog
      v-model="visible"
      :title="t('recoveryCenter.dialogTitle')"
      width="min(880px, calc(100vw - 48px))"
      custom-class="recovery-center-dialog"
      data-testid="recovery-center-dialog"
      :close-on-click-modal="false"
      @open="refresh"
    >
      <div
        v-if="state.safeMode"
        class="recovery-safe-mode"
      >
        <div>{{ t('recoveryCenter.safeModeNotice') }}</div>
        <div class="recovery-actions">
          <el-button @click="continueBlankLayout">
            {{ t('recoveryCenter.continueBlankLayout') }}
          </el-button>
          <el-button
            type="danger"
            plain
            @click="requestDiscardWorkspace"
          >
            {{ t('recoveryCenter.discardWorkspaceAction') }}
          </el-button>
        </div>
      </div>

      <div
        v-if="hasAnyRecoveryItems"
        class="recovery-layout"
      >
        <aside class="recovery-list">
          <div
            v-if="state.items.length"
            class="recovery-group"
          >
            <div class="recovery-group-header">
              {{ t('recoveryCenter.savedGroupHeader') }}
            </div>
            <button
              v-for="item in state.items"
              :key="item.id"
              type="button"
              class="recovery-item"
              :class="{ active: item.id === selectedId }"
              @click="selectItem(item.id)"
            >
              <strong>{{ itemTitle(item) }}</strong>
              <span
                :title="itemSubtitle(item)"
              >{{ itemSubtitle(item) }}</span>
              <small>{{ formatTime(item.savedAt) }}</small>
              <small v-if="item.kind === 'revision' && !item.recoveredCopy && item.differsFromDisk">{{ t('recoveryCenter.differsFromDisk') }}</small>
            </button>
          </div>

          <div
            v-if="pendingUntitledRecoveries.length"
            class="recovery-group"
            data-testid="untitled-recovery-group"
          >
            <div class="recovery-group-header">
              {{ t('recoveryCenter.untitledGroupHeader') }}
            </div>
            <button
              v-for="(draft, index) in pendingUntitledRecoveries"
              :key="draft.id"
              type="button"
              class="recovery-item"
              :class="{ active: selectedUntitledKey === `untitled:${draft.id}` }"
              @click="selectItem(`untitled:${draft.id}`)"
            >
              <strong>{{ t('recovery.untitled.documentName', { index: index + 1 }) }}</strong>
              <span>{{ formatTime(draft.protectedAt) }}</span>
              <small>{{ formatDraftStats(draft) }}</small>
            </button>
          </div>
        </aside>

        <section
          v-if="selectedUntitledDraft"
          class="recovery-preview"
          data-testid="untitled-recovery-panel"
        >
          <header class="recovery-preview-header">
            <div class="recovery-preview-title">
              <h3>{{ t('recovery.untitled.documentName', { index: selectedUntitledIndex + 1 }) }}</h3>
              <p :title="t('recovery.untitled.description')">
                {{ t('recovery.untitled.protectedAt') }} · {{ formatTime(selectedUntitledDraft.protectedAt) }}
              </p>
            </div>
            <div class="recovery-preview-toggle">
              <span class="recovery-stats-pill">{{ formatDraftStats(selectedUntitledDraft) }}</span>
            </div>
          </header>

          <pre
            class="recovery-markdown-preview"
            data-testid="recovery-markdown-preview"
          >{{ selectedUntitledDraft.markdown || t('recovery.untitled.emptyPreview') }}</pre>

          <p class="recovery-save-as-hint">
            {{ t('recovery.untitled.saveAsHint') }}
          </p>

          <div class="recovery-actions">
            <el-button
              type="primary"
              :disabled="untitledBusy"
              data-testid="restore-untitled-button"
              @click="restoreSelectedUntitled"
            >
              {{ t('recovery.untitled.restoreToNewTab') }}
            </el-button>
            <el-button
              type="danger"
              plain
              :disabled="untitledBusy"
              @click="requestDiscardUntitled"
            >
              {{ t('recoveryCenter.discardItemAction') }}
            </el-button>
          </div>

          <div
            v-if="confirmAction === 'discard-untitled'"
            class="recovery-confirm"
          >
            <strong>{{ t('recoveryCenter.discardUntitledTitle') }}</strong>
            <p>{{ t('recoveryCenter.discardUntitledDetail') }}</p>
            <el-button @click="confirmAction = null">
              {{ t('common.cancel') }}
            </el-button>
            <el-button
              type="danger"
              :disabled="untitledBusy"
              @click="discardSelectedUntitled"
            >
              {{ t('recoveryCenter.confirmDiscardButton') }}
            </el-button>
          </div>
        </section>

        <section
          v-else-if="selectedItem"
          class="recovery-preview"
        >
          <template v-if="selectedItem.kind === 'damaged-source'">
            <h3>{{ selectedItem.title }}</h3>
            <p class="recovery-error">
              {{ selectedItem.error || t('recoveryCenter.unreadableRecoveryData') }}
            </p>
            <code
              class="recovery-source-path"
              :title="selectedItem.sourcePath"
            >{{ selectedItem.sourcePath }}</code>
            <div class="recovery-actions">
              <el-button @click="retrySelected">
                {{ t('recoveryCenter.retry') }}
              </el-button>
              <el-button @click="showSelectedLocation">
                {{ t('recoveryCenter.showLocation') }}
              </el-button>
              <el-button
                type="danger"
                plain
                @click="requestDiscard"
              >
                {{ t('recoveryCenter.discardItemAction') }}
              </el-button>
            </div>
          </template>

          <template v-else>
            <header class="recovery-preview-header">
              <div class="recovery-preview-title">
                <h3>{{ itemTitle(selectedItem) }}</h3>
                <p :title="itemSubtitle(selectedItem)">
                  {{ itemSubtitle(selectedItem) }}
                </p>
              </div>
              <el-button-group
                v-if="!selectedItem.recoveredCopy"
                class="recovery-preview-toggle"
              >
                <el-button
                  size="small"
                  :type="previewMode === 'disk' ? 'primary' : 'default'"
                  @click="previewMode = 'disk'"
                >
                  {{ t('recoveryCenter.currentFile') }}
                </el-button>
                <el-button
                  size="small"
                  :type="previewMode === 'recovery' ? 'primary' : 'default'"
                  @click="previewMode = 'recovery'"
                >
                  {{ t('recoveryCenter.recoveredVersion') }}
                </el-button>
              </el-button-group>
            </header>

            <p
              v-if="selectedItem.error"
              class="recovery-error"
            >
              {{ selectedItem.error }}
            </p>

            <pre
              class="recovery-markdown-preview"
              data-testid="recovery-markdown-preview"
            >{{ previewMarkdown }}</pre>

            <p
              v-if="actionError"
              class="recovery-error"
            >
              {{ actionError }}
            </p>

            <div class="recovery-actions">
              <el-button
                type="primary"
                :disabled="untitledBusy || selectedItem.recoveryMarkdown === null"
                @click="openRecoveryCopy"
              >
                {{ t('recoveryCenter.openAsNewDocument') }}
              </el-button>
              <el-button
                v-if="selectedItem.pathname && selectedItem.differsFromDisk"
                :disabled="selectedItem.recoveryMarkdown === null"
                @click="requestReplace"
              >
                {{ t('recoveryCenter.replaceFileAction') }}
              </el-button>
              <el-button
                type="danger"
                plain
                @click="requestDiscard"
              >
                {{ t('recoveryCenter.discardItemAction') }}
              </el-button>
            </div>
          </template>

          <div
            v-if="confirmAction && confirmAction !== 'discard-untitled'"
            class="recovery-confirm"
          >
            <template v-if="confirmAction === 'replace'">
              <strong>{{ t('recoveryCenter.confirmReplaceTitle') }}</strong>
              <p>{{ t('recoveryCenter.confirmReplaceDetail') }}</p>
              <el-button @click="confirmAction = null">
                {{ t('common.cancel') }}
              </el-button>
              <el-button
                type="primary"
                @click="replaceSelected"
              >
                {{ t('recoveryCenter.confirmReplaceButton') }}
              </el-button>
            </template>
            <template v-else>
              <strong>{{ t('recoveryCenter.confirmDiscardTitle') }}</strong>
              <p>{{ t('recoveryCenter.confirmDiscardDetail') }}</p>
              <el-button @click="confirmAction = null">
                {{ t('common.cancel') }}
              </el-button>
              <el-button
                type="danger"
                @click="discardSelected"
              >
                {{ t('recoveryCenter.confirmDiscardButton') }}
              </el-button>
            </template>
          </div>
        </section>
      </div>

      <div
        v-else
        class="recovery-empty"
      >
        {{ t('recoveryCenter.emptyState') }}
      </div>

      <div
        v-if="confirmWorkspaceDiscard"
        class="recovery-confirm"
      >
        <strong>{{ t('recoveryCenter.confirmDiscardWorkspaceTitle') }}</strong>
        <p>{{ t('recoveryCenter.confirmDiscardWorkspaceDetail') }}</p>
        <el-button @click="confirmWorkspaceDiscard = false">
          {{ t('common.cancel') }}
        </el-button>
        <el-button
          type="danger"
          @click="discardWorkspaceState"
        >
          {{ t('recoveryCenter.confirmDiscardWorkspaceButton') }}
        </el-button>
      </div>

      <template #footer>
        <el-button @click="visible = false">
          {{ t('recoveryCenter.later') }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useEditorStore, type UntitledRecoveryDraft } from '@/store/editor'
import { getRecoveredCopyName } from '@/store/help'
import {
  loadDismissedRecoveryIds,
  mergeDismissedRecoveryIds,
  saveDismissedRecoveryIds,
  shouldShowRecoveryBanner
} from './bannerDismissal'
import type { RecoveryCenterItem, RecoveryCenterState } from '@shared/types/recovery'

const emptyState = (): RecoveryCenterState => ({ safeMode: false, items: [] })
const itemTitle = (item: RecoveryCenterItem): string =>
  item.recoveredCopy ? getRecoveredCopyName(item.recoveredCopy) : item.title
const itemSubtitle = (item: RecoveryCenterItem): string => {
  if (item.kind === 'damaged-source') return t('recoveryCenter.damagedSourceTitle')
  if (item.recoveredCopy) {
    return `${item.recoveredCopy.pathname} · ${t('editor.recoveredCopy.unlinked')}`
  }
  return item.pathname || t('recoveryCenter.untitledDocument')
}

const editorStore = useEditorStore()
const { t } = useI18n()
const { currentFile, pendingUntitledRecoveries } = storeToRefs(editorStore)
const state = ref<RecoveryCenterState>(emptyState())
const visible = ref(false)
const dismissedIds = ref<string[]>(loadDismissedRecoveryIds())
const bannerDismissed = ref(false)
const selectedId = ref('')
const previewMode = ref<'disk' | 'recovery'>('recovery')
const confirmAction = ref<'replace' | 'discard' | 'discard-untitled' | null>(null)
const confirmWorkspaceDiscard = ref(false)
const actionError = ref('')
const untitledBusy = ref(false)
let untitledAutoOpened = false

const hasAnyRecoveryItems = computed(
  () => state.value.items.length > 0 || pendingUntitledRecoveries.value.length > 0
)

const totalRecoveryCount = computed(
  () => state.value.items.length + pendingUntitledRecoveries.value.length
)

const selectedUntitledKey = computed(() =>
  selectedId.value.startsWith('untitled:') ? selectedId.value : ''
)

const selectedUntitledIndex = computed(() => {
  if (!selectedUntitledKey.value) return -1
  const draftId = selectedUntitledKey.value.slice('untitled:'.length)
  return pendingUntitledRecoveries.value.findIndex((draft) => draft.id === draftId)
})

const selectedUntitledDraft = computed<UntitledRecoveryDraft | null>(() => {
  const idx = selectedUntitledIndex.value
  return idx >= 0 ? (pendingUntitledRecoveries.value[idx] ?? null) : null
})

const selectedItem = computed<RecoveryCenterItem | null>(() => {
  if (selectedUntitledDraft.value) return null
  return state.value.items.find(({ id }) => id === selectedId.value) ?? state.value.items[0] ?? null
})

const previewMarkdown = computed(() => {
  const item = selectedItem.value
  if (!item) return ''
  return previewMode.value === 'disk'
    ? (item.diskMarkdown ?? t('recoveryCenter.diskUnavailable'))
    : (item.recoveryMarkdown ?? t('recoveryCenter.recoveryUnavailable'))
})

const bannerText = computed(() =>
  state.value.safeMode
    ? t('recoveryCenter.bannerSafeMode')
    : t('recoveryCenter.bannerItemsFound', { count: totalRecoveryCount.value })
)

const recoveryDocumentNote = computed(() => {
  const source = currentFile.value?.recoverySourcePath
  const sourceName = source?.split(/[\\/]/).pop()
  return sourceName
    ? t('recoveryCenter.documentNoteFromSource', { name: sourceName })
    : t('recoveryCenter.documentNoteUntitled')
})

const bannerEntries = () => [
  ...state.value.items.map(({ id }) => ({ id })),
  ...pendingUntitledRecoveries.value.map(({ id }) => ({ id: `untitled:${id}` }))
]

const keepSelectionValid = (): void => {
  if (selectedId.value.startsWith('untitled:')) {
    const draftId = selectedId.value.slice('untitled:'.length)
    if (pendingUntitledRecoveries.value.some((draft) => draft.id === draftId)) {
      return
    }
  } else if (state.value.items.some(({ id }) => id === selectedId.value)) {
    return
  }

  if (state.value.items.length > 0) {
    selectedId.value = state.value.items[0]!.id
  } else if (pendingUntitledRecoveries.value.length > 0) {
    selectedId.value = `untitled:${pendingUntitledRecoveries.value[0]!.id}`
  } else {
    selectedId.value = ''
  }
}

const refresh = async (): Promise<void> => {
  state.value = await window.electron.ipcRenderer.invoke('mt::recovery-center::get-state')
  keepSelectionValid()
  bannerDismissed.value = !shouldShowRecoveryBanner(bannerEntries(), dismissedIds.value)
}

watch(
  pendingUntitledRecoveries,
  (drafts) => {
    keepSelectionValid()
    bannerDismissed.value = !shouldShowRecoveryBanner(bannerEntries(), dismissedIds.value)
    if (drafts.length > 0 && !untitledAutoOpened) {
      untitledAutoOpened = true
      if (!selectedId.value || !state.value.items.length) {
        selectedId.value = `untitled:${drafts[0]!.id}`
      }
      visible.value = true
    }
  },
  { immediate: true, deep: false }
)

// Dismissal is remembered per recovery entry so the startup notice stays gone
// until a new entry accumulates.
const dismissBanner = (): void => {
  dismissedIds.value = mergeDismissedRecoveryIds(
    dismissedIds.value,
    bannerEntries().map(({ id }) => id)
  )
  saveDismissedRecoveryIds(dismissedIds.value)
  bannerDismissed.value = true
}

const openDialog = async (): Promise<void> => {
  await refresh()
  visible.value = true
}

const selectItem = (id: string): void => {
  selectedId.value = id
  previewMode.value = 'recovery'
  confirmAction.value = null
  actionError.value = ''
}

const continueBlankLayout = (): void => {
  visible.value = false
  dismissBanner()
}

const requestDiscardWorkspace = (): void => {
  confirmWorkspaceDiscard.value = true
  confirmAction.value = null
  actionError.value = ''
}

const discardWorkspaceState = async (): Promise<void> => {
  await window.electron.ipcRenderer.invoke('mt::recovery-center::discard-workspace')
  confirmWorkspaceDiscard.value = false
  visible.value = false
  dismissBanner()
  await refresh()
}

const formatTime = (value: number | null): string =>
  value ? new Date(value).toLocaleString() : t('recoveryCenter.unknownTime')

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

const formatDraftStats = (draft: UntitledRecoveryDraft): string => {
  const words = draft.wordCount?.word ?? 0
  const bytes = new TextEncoder().encode(draft.markdown).byteLength
  return t('recovery.untitled.stats', { words, size: formatBytes(bytes) })
}

const restoreSelectedUntitled = async (): Promise<void> => {
  const draft = selectedUntitledDraft.value
  if (!draft || untitledBusy.value) return
  untitledBusy.value = true
  try {
    await editorStore.RESTORE_UNTITLED_RECOVERY(draft.id)
    confirmAction.value = null
    keepSelectionValid()
    if (!hasAnyRecoveryItems.value) {
      visible.value = false
    }
  } finally {
    untitledBusy.value = false
  }
}

const requestDiscardUntitled = (): void => {
  confirmAction.value = 'discard-untitled'
  actionError.value = ''
}

const discardSelectedUntitled = async (): Promise<void> => {
  const draft = selectedUntitledDraft.value
  if (!draft || untitledBusy.value) return
  untitledBusy.value = true
  try {
    await editorStore.DISCARD_UNTITLED_RECOVERY(draft.id)
    confirmAction.value = null
    keepSelectionValid()
    if (!hasAnyRecoveryItems.value) {
      visible.value = false
    }
  } finally {
    untitledBusy.value = false
  }
}

const openRecoveryCopy = async (): Promise<void> => {
  const item = selectedItem.value
  if (!item || untitledBusy.value) return
  untitledBusy.value = true
  try {
    const result = await window.electron.ipcRenderer.invoke('mt::recovery-center::open-copy', item.id)
    if (!result) {
      actionError.value = t('recoveryCenter.openCopyError')
      return
    }
    if (result.recoveredDraft) {
      // Keep the pending snapshot until the new window has durably accepted
      // the draft so a failed transfer can be retried from either surface.
      if (!await editorStore.OPEN_RECOVERED_COPY(result.recoveredDraft)) {
        actionError.value = t('recoveryCenter.openCopyError')
        return
      }
      await window.electron.ipcRenderer.invoke('mt::recovery-center::discard', item.id)
      await refresh()
    } else {
      editorStore.NEW_UNTITLED_TAB({
        markdown: result.markdown,
        selected: true,
        recoverySourcePath: result.sourcePath
      })
    }
    visible.value = false
  } catch {
    actionError.value = t('recoveryCenter.openCopyError')
  } finally {
    untitledBusy.value = false
  }
}

const requestReplace = (): void => {
  confirmAction.value = 'replace'
  actionError.value = ''
}

const replaceSelected = async (): Promise<void> => {
  const item = selectedItem.value
  if (!item) return
  const result = await window.electron.ipcRenderer.invoke(
    'mt::recovery-center::replace-file',
    item.id,
    item.diskRevision
  )
  confirmAction.value = null
  if (!result.ok) {
    actionError.value =
      result.reason === 'external-change'
        ? t('recoveryCenter.externalChangeError')
        : (result.message ?? t('recoveryCenter.replaceError'))
    await refresh()
    previewMode.value = 'disk'
    return
  }
  actionError.value = ''
  await refresh()
}

const requestDiscard = (): void => {
  confirmAction.value = 'discard'
  actionError.value = ''
}

const discardSelected = async (): Promise<void> => {
  const item = selectedItem.value
  if (!item) return
  await window.electron.ipcRenderer.invoke('mt::recovery-center::discard', item.id)
  confirmAction.value = null
  actionError.value = ''
  await refresh()
}

const retrySelected = async (): Promise<void> => {
  const item = selectedItem.value
  if (!item) return
  state.value = await window.electron.ipcRenderer.invoke('mt::recovery-center::retry', item.id)
  keepSelectionValid()
}

const showSelectedLocation = (): void => {
  const item = selectedItem.value
  if (item?.sourcePath) window.electron.ipcRenderer.send('mt::shell::show-item', item.sourcePath)
}

let stopOpenListener: (() => void) | undefined

onMounted(async () => {
  stopOpenListener = window.electron.ipcRenderer.on('mt::open-recovery-center', async () => {
    await openDialog()
  })
  await refresh()
})

onBeforeUnmount(() => {
  stopOpenListener?.()
})
</script>

<style>
.recovery-center-host {
  flex: 0 0 auto;
}

.recovery-banner,
.recovery-document-note {
  min-height: 34px;
  box-sizing: border-box;
  padding: 7px 12px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 12px;
}

.recovery-banner {
  display: flex;
  align-items: center;
  gap: 8px;
}

.recovery-document-note {
  text-align: center;
  color: var(--text-secondary);
}

.recovery-link,
.recovery-dismiss,
.recovery-item {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
}

.recovery-link {
  color: var(--color-accent);
  cursor: pointer;
  font-weight: 600;
}

.recovery-dismiss {
  margin-left: auto;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
}

.recovery-safe-mode,
.recovery-error,
.recovery-confirm {
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  padding: 10px 12px;
  margin-bottom: 12px;
  background: var(--surface-hover);
}

.recovery-layout {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  min-height: 420px;
  max-height: 62vh;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  overflow: hidden;
}

.recovery-list {
  overflow: auto;
  border-right: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.recovery-group-header {
  padding: 8px 12px 6px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.recovery-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  width: 100%;
  gap: 4px;
  padding: 12px;
  text-align: left;
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
}

.recovery-item:hover {
  background: var(--surface-hover);
}

.recovery-item.active {
  background: var(--surface-selected);
  box-shadow: inset 2px 0 0 var(--color-accent);
}

.recovery-item span,
.recovery-item small,
.recovery-preview-header p {
  overflow: hidden;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recovery-preview-header h3 {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recovery-preview {
  min-width: 0;
  padding: 16px;
  overflow: auto;
  background: var(--surface-elevated);
}

.recovery-preview-header {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 16px;
}

.recovery-preview-title {
  min-width: 0;
  flex: 1;
}

.recovery-preview-toggle {
  flex: 0 0 auto;
  display: inline-flex;
  flex-wrap: nowrap;
  white-space: nowrap;
}

.recovery-stats-pill {
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--surface-hover);
}

.recovery-preview-header h3,
.recovery-preview-header p {
  margin: 0 0 6px;
}

.recovery-markdown-preview {
  min-height: 250px;
  max-height: 40vh;
  margin: 12px 0;
  padding: 14px;
  overflow: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-family: var(--codeFontFamily, 'Consolas', monospace);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.recovery-save-as-hint {
  margin: 0 0 8px;
  color: var(--text-secondary);
  font-size: 12px;
}

.recovery-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.recovery-source-path {
  display: block;
  overflow-wrap: anywhere;
}

.recovery-empty {
  padding: 48px 0;
  text-align: center;
  color: var(--text-secondary);
}

@media (max-width: 680px) {
  .recovery-layout {
    grid-template-columns: minmax(0, 1fr);
    max-height: 70vh;
  }

  .recovery-list {
    max-height: 180px;
    border-right: 0;
    border-bottom: 1px solid var(--border-subtle);
  }
}
</style>
