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
      v-if="state.items.length && !bannerDismissed"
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
      width="860px"
      custom-class="recovery-center-dialog"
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
        v-if="state.items.length"
        class="recovery-layout"
      >
        <aside class="recovery-list">
          <button
            v-for="item in state.items"
            :key="item.id"
            type="button"
            class="recovery-item"
            :class="{ active: item.id === selectedId }"
            @click="selectItem(item.id)"
          >
            <strong>{{ item.title }}</strong>
            <span
              :title="item.kind === 'damaged-source' ? t('recoveryCenter.damagedSourceTitle') : item.pathname || t('recoveryCenter.untitledDocument')"
            >{{ item.kind === 'damaged-source' ? t('recoveryCenter.damagedSourceTitle') : item.pathname || t('recoveryCenter.untitledDocument') }}</span>
            <small>{{ formatTime(item.savedAt) }}</small>
            <small v-if="item.kind === 'revision' && item.differsFromDisk">{{ t('recoveryCenter.differsFromDisk') }}</small>
          </button>
        </aside>

        <section
          v-if="selectedItem"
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
                <h3>{{ selectedItem.title }}</h3>
                <p :title="selectedItem.pathname || t('recoveryCenter.untitledDocument')">
                  {{ selectedItem.pathname || t('recoveryCenter.untitledDocument') }}
                </p>
              </div>
              <el-button-group class="recovery-preview-toggle">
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
                :disabled="selectedItem.recoveryMarkdown === null"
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
            v-if="confirmAction"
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
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import {
  loadDismissedRecoveryIds,
  mergeDismissedRecoveryIds,
  saveDismissedRecoveryIds,
  shouldShowRecoveryBanner
} from './bannerDismissal'
import type { RecoveryCenterItem, RecoveryCenterState } from '@shared/types/recovery'

const emptyState = (): RecoveryCenterState => ({ safeMode: false, items: [] })

const editorStore = useEditorStore()
const { t } = useI18n()
const { currentFile } = storeToRefs(editorStore)
const state = ref<RecoveryCenterState>(emptyState())
const visible = ref(false)
const dismissedIds = ref<string[]>(loadDismissedRecoveryIds())
const bannerDismissed = ref(false)
const selectedId = ref('')
const previewMode = ref<'disk' | 'recovery'>('recovery')
const confirmAction = ref<'replace' | 'discard' | null>(null)
const confirmWorkspaceDiscard = ref(false)
const actionError = ref('')

const selectedItem = computed<RecoveryCenterItem | null>(
  () => state.value.items.find(({ id }) => id === selectedId.value) ?? state.value.items[0] ?? null
)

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
    : t('recoveryCenter.bannerItemsFound', { count: state.value.items.length })
)

const recoveryDocumentNote = computed(() => {
  const source = currentFile.value?.recoverySourcePath
  const sourceName = source?.split(/[\\/]/).pop()
  return sourceName
    ? t('recoveryCenter.documentNoteFromSource', { name: sourceName })
    : t('recoveryCenter.documentNoteUntitled')
})

const keepSelectionValid = (): void => {
  if (!state.value.items.some(({ id }) => id === selectedId.value)) {
    selectedId.value = state.value.items[0]?.id ?? ''
  }
}

const refresh = async (): Promise<void> => {
  state.value = await window.electron.ipcRenderer.invoke('mt::recovery-center::get-state')
  keepSelectionValid()
  bannerDismissed.value = !shouldShowRecoveryBanner(state.value.items, dismissedIds.value)
}

// Dismissal is remembered per recovery entry so the startup notice stays gone
// until a new entry accumulates.
const dismissBanner = (): void => {
  dismissedIds.value = mergeDismissedRecoveryIds(
    dismissedIds.value,
    state.value.items.map(({ id }) => id)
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

const openRecoveryCopy = async (): Promise<void> => {
  const item = selectedItem.value
  if (!item) return
  const result = await window.electron.ipcRenderer.invoke('mt::recovery-center::open-copy', item.id)
  if (!result) {
    actionError.value = t('recoveryCenter.openCopyError')
    return
  }
  editorStore.NEW_UNTITLED_TAB({
    markdown: result.markdown,
    selected: true,
    recoverySourcePath: result.sourcePath
  })
  visible.value = false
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
  border-bottom: 1px solid var(--floatBorderColor);
  background: var(--floatBgColor);
  color: var(--floatFontColor);
  font-size: 12px;
}

.recovery-banner {
  display: flex;
  align-items: center;
  gap: 8px;
}

.recovery-document-note {
  text-align: center;
  color: var(--text-secondary, var(--floatFontColor));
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
  color: var(--themeColor);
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
  border: 1px solid var(--floatBorderColor);
  border-radius: 6px;
  padding: 10px 12px;
  margin-bottom: 12px;
  background: var(--floatHoverColor);
}

.recovery-layout {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  min-height: 420px;
  max-height: 62vh;
  border: 1px solid var(--floatBorderColor);
  border-radius: 6px;
  overflow: hidden;
}

.recovery-list {
  overflow: auto;
  border-right: 1px solid var(--floatBorderColor);
  background: var(--itemBgColor);
}

.recovery-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  width: 100%;
  gap: 4px;
  padding: 12px;
  text-align: left;
  border-bottom: 1px solid var(--floatBorderColor);
  cursor: pointer;
}

.recovery-item:hover,
.recovery-item.active {
  background: var(--floatHoverColor);
}

.recovery-item span,
.recovery-item small,
.recovery-preview-header p {
  overflow: hidden;
  color: var(--text-secondary, var(--floatFontColor));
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
  border: 1px solid var(--floatBorderColor);
  border-radius: 6px;
  background: var(--itemBgColor);
  color: var(--floatFontColor);
  font-family: var(--codeFontFamily);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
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
  color: var(--text-secondary, var(--floatFontColor));
}
</style>
