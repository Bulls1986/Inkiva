<template>
  <section
    class="document-intelligence"
    :aria-label="t('sideBar.documentIntelligence.title')"
  >
    <div class="document-intelligence__top">
      <div
        class="segmented-tabs"
        role="tablist"
        :aria-label="t('sideBar.documentIntelligence.title')"
      >
        <button
          type="button"
          role="tab"
          class="segmented-tab"
          :class="{ active: activeSubTab === 'links' }"
          :aria-selected="activeSubTab === 'links'"
          data-testid="document-intelligence-tab-links"
          @click="documentIntelligenceStore.SET_ACTIVE_SUB_TAB('links')"
        >
          {{ t('sideBar.documentIntelligence.tabLinks') }}
        </button>
        <button
          type="button"
          role="tab"
          class="segmented-tab"
          :class="{ active: activeSubTab === 'history' }"
          :aria-selected="activeSubTab === 'history'"
          data-testid="document-intelligence-tab-history"
          @click="documentIntelligenceStore.SET_ACTIVE_SUB_TAB('history')"
        >
          {{ t('sideBar.documentIntelligence.tabHistory') }}
        </button>
      </div>

      <div class="document-intelligence__header">
        <button
          v-if="currentPath"
          type="button"
          class="icon-button"
          :aria-label="t('sideBar.documentIntelligence.refresh')"
          :disabled="loading"
          @click="documentIntelligenceStore.REFRESH()"
        >
          <RefreshRight />
        </button>
      </div>
    </div>

    <div
      v-if="!currentPath"
      class="document-intelligence__state"
    >
      {{
        activeSubTab === 'history' && editorStore.currentFile
          ? t('sideBar.documentIntelligence.checkpointSaveFirst')
          : t('sideBar.documentIntelligence.noDocument')
      }}
    </div>

    <div
      v-else-if="loading"
      class="document-intelligence__state"
      role="status"
      aria-live="polite"
    >
      {{ t('sideBar.documentIntelligence.loading') }}
    </div>

    <template v-else>
      <div
        v-if="error"
        class="document-intelligence__error"
        role="alert"
      >
        {{ errorMessage }}
      </div>

      <template v-if="activeSubTab === 'links'">
        <div
          v-if="workspaceIndex && !workspaceIndex.complete"
          class="document-intelligence__state"
          role="status"
          aria-live="polite"
        >
          {{ t('sideBar.documentIntelligence.partialWorkspace', {
            indexed: workspaceIndex.indexedFiles,
            skipped: workspaceIndex.skippedFiles
          }) }}
        </div>

        <section class="document-intelligence__section">
          <h3>{{ t('sideBar.documentIntelligence.backlinks') }}</h3>
          <ul v-if="backlinks.length">
            <li
              v-for="backlink in backlinks"
              :key="`${backlink.sourcePath}:${backlink.start}`"
            >
              <button
                type="button"
                class="document-intelligence__item"
                @click="openBacklink(backlink)"
              >
                <span class="document-intelligence__item-title">
                  {{ basename(backlink.sourcePath) }}
                </span>
                <span class="document-intelligence__item-detail">
                  {{ t('sideBar.documentIntelligence.line', { line: backlink.line }) }}
                  · {{ backlink.label || backlink.destination }}
                </span>
              </button>
            </li>
          </ul>
          <p
            v-else-if="!error"
            class="document-intelligence__empty"
          >
            {{ t(workspaceIndex && !workspaceIndex.complete
              ? 'sideBar.documentIntelligence.noBacklinksPartial'
              : 'sideBar.documentIntelligence.noBacklinks') }}
          </p>
        </section>

        <section
          class="document-intelligence__section"
          data-testid="broken-link-section"
        >
          <h3>{{ t('sideBar.documentIntelligence.brokenLinks') }}</h3>
          <p
            v-if="diagnosticsLoading"
            class="document-intelligence__hint"
            role="status"
          >
            {{ t('sideBar.documentIntelligence.checkingLinks') }}
          </p>
          <p
            v-else-if="diagnosticsError"
            class="document-intelligence__error"
            role="alert"
          >
            {{ t('sideBar.documentIntelligence.diagnosticUnavailable') }}
          </p>
          <template v-else-if="brokenLinks">
            <p
              v-if="!brokenLinks.complete"
              class="document-intelligence__hint"
              role="status"
            >
              {{ t('sideBar.documentIntelligence.brokenPartial') }}
            </p>
            <ul v-if="brokenLinks.findings.length">
              <li
                v-for="finding in brokenLinks.findings"
                :key="`${finding.sourcePath}:${finding.start}:${finding.destination}`"
                class="document-intelligence__history-item"
                data-testid="broken-link-row"
              >
                <button
                  type="button"
                  class="document-intelligence__item document-intelligence__history-copy"
                  data-testid="broken-link-locate"
                  :aria-label="t('sideBar.documentIntelligence.locateBrokenLink')"
                  @click="locateBrokenLink(finding)"
                >
                  <span class="document-intelligence__item-title">
                    {{ basename(finding.sourcePath) }} ·
                    {{ t('sideBar.documentIntelligence.line', { line: finding.line }) }}
                  </span>
                  <span class="document-intelligence__item-detail">
                    {{ finding.destination }} · {{ t(`sideBar.documentIntelligence.${finding.status === 'unverified' ? 'unverified' : 'missingFile'}`) }}
                  </span>
                </button>
                <button
                  v-if="finding.status === 'missing-file'"
                  type="button"
                  class="restore-button"
                  data-testid="broken-link-repair"
                  :aria-label="t('sideBar.documentIntelligence.repairBrokenLink')"
                  :title="t('sideBar.documentIntelligence.repairBrokenLink')"
                  @click="repairBrokenLink(finding)"
                >
                  {{ t('sideBar.documentIntelligence.repair') }}
                </button>
              </li>
            </ul>
            <p
              v-else
              class="document-intelligence__empty"
            >
              {{ t(brokenLinks.complete
                ? 'sideBar.documentIntelligence.noBrokenLinks'
                : 'sideBar.documentIntelligence.noBrokenLinksPartial') }}
            </p>
          </template>
          <p
            v-if="repairError"
            class="document-intelligence__error"
            role="alert"
          >
            {{ t('sideBar.documentIntelligence.repairUnavailable') }}
          </p>

          <div class="document-intelligence__asset-action">
            <button
              type="button"
              class="restore-button"
              data-testid="sidebar-clean-unused-images"
              @click="bus.emit('open-orphan-images')"
            >
              {{ t('sideBar.documentIntelligence.cleanUnusedImages') }}
            </button>
          </div>
        </section>
      </template>

      <section
        v-else
        class="document-intelligence__history-panel"
        role="tabpanel"
      >
        <div class="checkpoint-composer">
          <button
            v-if="!creatingCheckpoint"
            type="button"
            class="checkpoint-create-btn"
            data-testid="create-checkpoint-button"
            :disabled="!canCreateCheckpoint || checkpointBusy"
            @click="startCreateCheckpoint"
          >
            <span>+ {{ t('sideBar.documentIntelligence.createCheckpoint') }}</span>
          </button>

          <form
            v-else
            class="checkpoint-form"
            @submit.prevent="submitCreateCheckpoint"
          >
            <input
              ref="checkpointNameInput"
              v-model="checkpointDraftName"
              type="text"
              maxlength="40"
              class="checkpoint-input"
              data-testid="checkpoint-name-input"
              :placeholder="t('sideBar.documentIntelligence.checkpointPlaceholder')"
              @keydown.escape.prevent="cancelCreateCheckpoint"
            >
            <div class="checkpoint-form__actions">
              <button
                type="submit"
                class="restore-button restore-button--primary"
                data-testid="checkpoint-save-button"
                :disabled="checkpointBusy"
              >
                {{ t('sideBar.documentIntelligence.saveCheckpoint') }}
              </button>
              <button
                type="button"
                class="restore-button"
                :disabled="checkpointBusy"
                @click="cancelCreateCheckpoint"
              >
                {{ t('sideBar.documentIntelligence.cancel') }}
              </button>
            </div>
          </form>
        </div>

        <div
          v-if="checkpointEntries.length"
          class="history-group"
        >
          <h3 class="history-group__heading">
            {{ t('sideBar.documentIntelligence.checkpointsHeading') }}
          </h3>
          <ul>
            <li
              v-for="entry in checkpointEntries"
              :key="entry.id"
              class="history-item-wrap"
            >
              <div
                class="document-intelligence__history-item document-intelligence__history-item--checkpoint"
                data-testid="checkpoint-row"
              >
                <template v-if="renamingId === entry.id">
                  <form
                    class="checkpoint-form checkpoint-form--inline"
                    @submit.prevent="submitRename(entry)"
                  >
                    <input
                      v-model="renameDraft"
                      type="text"
                      maxlength="40"
                      class="checkpoint-input"
                      data-testid="checkpoint-rename-input"
                      @keydown.escape.prevent="cancelRename"
                    >
                    <div class="checkpoint-form__actions">
                      <button
                        type="submit"
                        class="restore-button restore-button--primary"
                        data-testid="checkpoint-rename-save"
                        :disabled="checkpointBusy"
                      >
                        {{ t('sideBar.documentIntelligence.saveCheckpoint') }}
                      </button>
                      <button
                        type="button"
                        class="restore-button"
                        :disabled="checkpointBusy"
                        @click="cancelRename"
                      >
                        {{ t('sideBar.documentIntelligence.cancel') }}
                      </button>
                    </div>
                  </form>
                </template>
                <template v-else>
                  <button
                    type="button"
                    class="document-intelligence__history-copy document-intelligence__item"
                    :aria-label="t('sideBar.documentIntelligence.preview')"
                    @click="openHistoryPreview(entry)"
                  >
                    <span class="checkpoint-title-row">
                      <svg
                        class="checkpoint-star"
                        viewBox="0 0 16 16"
                        width="13"
                        height="13"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <path d="M8 1.5l1.95 4.1 4.5.62-3.27 3.16.79 4.48L8 11.72 4.03 13.86l.79-4.48L1.55 6.22l4.5-.62L8 1.5z" />
                      </svg>
                      <span class="document-intelligence__item-title">
                        {{ entry.label || formatDate(entry.createdAt) }}
                      </span>
                      <span class="checkpoint-badge">
                        {{ t('sideBar.documentIntelligence.checkpointBadge') }}
                      </span>
                    </span>
                    <span class="document-intelligence__item-detail">
                      {{ formatDate(entry.createdAt) }} · {{ formatSize(entry.size) }}
                    </span>
                  </button>
                  <div class="checkpoint-row-actions">
                    <button
                      type="button"
                      class="restore-button"
                      :disabled="previewLoading"
                      :aria-label="t('sideBar.documentIntelligence.preview')"
                      @click="openHistoryPreview(entry)"
                    >
                      {{ t('sideBar.documentIntelligence.preview') }}
                    </button>
                    <button
                      type="button"
                      class="icon-button icon-button--compact"
                      data-testid="checkpoint-rename-button"
                      :aria-label="t('sideBar.documentIntelligence.renameCheckpoint')"
                      :title="t('sideBar.documentIntelligence.renameCheckpoint')"
                      @click="startRename(entry)"
                    >
                      <svg
                        viewBox="0 0 16 16"
                        width="13"
                        height="13"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      class="icon-button icon-button--compact icon-button--danger"
                      data-testid="checkpoint-delete-button"
                      :aria-label="t('sideBar.documentIntelligence.deleteCheckpoint')"
                      :title="t('sideBar.documentIntelligence.deleteCheckpoint')"
                      @click="confirmDeleteId = confirmDeleteId === entry.id ? null : entry.id"
                    >
                      <svg
                        viewBox="0 0 16 16"
                        width="13"
                        height="13"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M3 4.5h10M6 4.5V3h4v1.5M5 6.5v6M8 6.5v6M11 6.5v6M4 4.5l.7 8.5h6.6l.7-8.5" />
                      </svg>
                    </button>
                  </div>
                </template>
              </div>

              <div
                v-if="confirmDeleteId === entry.id"
                class="checkpoint-delete-confirm"
                role="alert"
              >
                <p>
                  <strong>{{ t('sideBar.documentIntelligence.confirmDeleteCheckpointTitle') }}</strong>
                  <span>{{ t('sideBar.documentIntelligence.confirmDeleteCheckpointBody') }}</span>
                </p>
                <div class="checkpoint-form__actions">
                  <button
                    type="button"
                    class="restore-button"
                    :disabled="checkpointBusy"
                    @click="confirmDeleteId = null"
                  >
                    {{ t('sideBar.documentIntelligence.cancel') }}
                  </button>
                  <button
                    type="button"
                    class="restore-button restore-button--danger"
                    data-testid="checkpoint-delete-confirm"
                    :disabled="checkpointBusy"
                    @click="confirmDeleteCheckpoint(entry)"
                  >
                    {{ t('sideBar.documentIntelligence.confirmDelete') }}
                  </button>
                </div>
              </div>
            </li>
          </ul>
        </div>

        <div
          v-if="checkpointEntries.length && snapshotEntries.length"
          class="history-group-divider"
        />

        <div
          v-if="snapshotEntries.length"
          class="history-group"
        >
          <h3 class="history-group__heading">
            {{ t('sideBar.documentIntelligence.snapshotsHeading') }}
          </h3>
          <ul>
            <li
              v-for="entry in snapshotEntries"
              :key="entry.id"
              class="document-intelligence__history-item"
            >
              <button
                type="button"
                class="document-intelligence__history-copy document-intelligence__item"
                :aria-label="t('sideBar.documentIntelligence.preview')"
                @click="openHistoryPreview(entry)"
              >
                <span class="document-intelligence__item-title">{{
                  formatDate(entry.createdAt)
                }}</span>
                <span class="document-intelligence__item-detail">
                  {{ historyReason(entry.reason) }} · {{ formatSize(entry.size) }}
                </span>
              </button>
              <button
                type="button"
                class="restore-button"
                :disabled="previewLoading"
                :aria-label="t('sideBar.documentIntelligence.preview')"
                @click="openHistoryPreview(entry)"
              >
                {{ t('sideBar.documentIntelligence.preview') }}
              </button>
            </li>
          </ul>
        </div>

        <p
          v-if="!history.length"
          class="document-intelligence__empty"
        >
          {{ t('sideBar.documentIntelligence.noHistory') }}
        </p>
      </section>
    </template>
  </section>

  <HistoryDiffDialog
    v-if="selectedSnapshot && selectedEntry"
    :document-title="editorStore.currentFile?.filename || basename(currentPath || '')"
    :formatted-date="formatDate(selectedEntry.createdAt)"
    :reason-label="selectedEntry.label || historyReason(selectedEntry.reason)"
    :current-markdown="editorStore.currentFile?.markdown ?? ''"
    :entry="selectedEntry"
    :snapshot="selectedSnapshot"
    :can-restore="canRestore"
    :restoring="restoringSnapshotId === selectedEntry.id"
    @close="closeHistoryPreview"
    @open-copy="openSnapshotCopy"
    @restore="restoreSelectedSnapshot"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { RefreshRight } from '@element-plus/icons-vue'
import type {
  BrokenMarkdownLinkFinding,
  LocalHistoryEntry,
  LocalHistoryReason,
  LocalHistorySnapshot,
  MarkdownBacklink
} from '@shared/types/documentIntelligence'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { useDocumentIntelligenceStore } from '@/store/documentIntelligence'
import HistoryDiffDialog from './HistoryDiffDialog.vue'

const { t, locale } = useI18n()
const editorStore = useEditorStore()
const documentIntelligenceStore = useDocumentIntelligenceStore()
const {
  activeSubTab,
  backlinks,
  workspaceIndex,
  brokenLinks,
  diagnosticsLoading,
  diagnosticsError,
  history,
  loading,
  restoringSnapshotId,
  error,
  currentPath,
  canRestore,
  canCreateCheckpoint
} = storeToRefs(documentIntelligenceStore)

const previewLoading = ref(false)
const selectedEntry = ref<LocalHistoryEntry | null>(null)
const selectedSnapshot = ref<LocalHistorySnapshot | null>(null)
const repairError = ref(false)

const creatingCheckpoint = ref(false)
const checkpointDraftName = ref('')
const checkpointNameInput = ref<HTMLInputElement | null>(null)
const checkpointBusy = ref(false)
const renamingId = ref<string | null>(null)
const renameDraft = ref('')
const confirmDeleteId = ref<string | null>(null)

const checkpointEntries = computed(() =>
  history.value.filter((entry) => entry.reason === 'manual')
)
const snapshotEntries = computed(() =>
  history.value.filter((entry) => entry.reason !== 'manual')
)

const errorMessage = computed(() => {
  if (!error.value) return ''
  return t(`sideBar.documentIntelligence.errors.${error.value}`)
})

const formatDate = (createdAt: number): string =>
  new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(createdAt)

const formatSize = (size: number): string => {
  if (size < 1_024) return t('sideBar.documentIntelligence.bytes', { count: size })
  return t('sideBar.documentIntelligence.kilobytes', { count: Math.ceil(size / 1_024) })
}

const historyReason = (reason: LocalHistoryReason): string =>
  t(`sideBar.documentIntelligence.historyReasons.${reason}`)

const startCreateCheckpoint = async (): Promise<void> => {
  creatingCheckpoint.value = true
  checkpointDraftName.value = ''
  await nextTick()
  checkpointNameInput.value?.focus()
}

const cancelCreateCheckpoint = (): void => {
  creatingCheckpoint.value = false
  checkpointDraftName.value = ''
}

const submitCreateCheckpoint = async (): Promise<void> => {
  checkpointBusy.value = true
  try {
    const created = await documentIntelligenceStore.CREATE_CHECKPOINT(checkpointDraftName.value)
    if (created) {
      creatingCheckpoint.value = false
      checkpointDraftName.value = ''
    }
  } finally {
    checkpointBusy.value = false
  }
}

const startRename = (entry: LocalHistoryEntry): void => {
  confirmDeleteId.value = null
  renamingId.value = entry.id
  renameDraft.value = entry.label ?? ''
}

const cancelRename = (): void => {
  renamingId.value = null
  renameDraft.value = ''
}

const submitRename = async (entry: LocalHistoryEntry): Promise<void> => {
  checkpointBusy.value = true
  try {
    const updated = await documentIntelligenceStore.RENAME_CHECKPOINT(entry.id, renameDraft.value)
    if (updated) {
      renamingId.value = null
      renameDraft.value = ''
    }
  } finally {
    checkpointBusy.value = false
  }
}

const confirmDeleteCheckpoint = async (entry: LocalHistoryEntry): Promise<void> => {
  checkpointBusy.value = true
  try {
    const deleted = await documentIntelligenceStore.DELETE_CHECKPOINT(entry.id)
    if (deleted) {
      confirmDeleteId.value = null
    }
  } finally {
    checkpointBusy.value = false
  }
}

const closeHistoryPreview = (): void => {
  selectedEntry.value = null
  selectedSnapshot.value = null
}

const openHistoryPreview = async (entry: LocalHistoryEntry): Promise<void> => {
  previewLoading.value = true
  try {
    const snapshot = await documentIntelligenceStore.GET_SNAPSHOT(entry.id)
    if (!snapshot) return
    selectedEntry.value = entry
    selectedSnapshot.value = snapshot
  } finally {
    previewLoading.value = false
  }
}

const openSnapshotCopy = async (): Promise<void> => {
  if (!selectedEntry.value) return
  const opened = await documentIntelligenceStore.OPEN_SNAPSHOT_COPY(selectedEntry.value.id)
  if (opened) closeHistoryPreview()
}

const restoreSelectedSnapshot = async (): Promise<void> => {
  if (!selectedEntry.value) return
  const restored = await documentIntelligenceStore.RESTORE_SNAPSHOT(selectedEntry.value.id)
  if (restored) closeHistoryPreview()
}

const isActiveSource = (finding: BrokenMarkdownLinkFinding): boolean =>
  Boolean(editorStore.currentFile?.pathname && window.fileUtils.isSamePathSync(
    editorStore.currentFile.pathname, finding.sourcePath
  ))

const locateBrokenLink = (finding: BrokenMarkdownLinkFinding): void => {
  repairError.value = false
  openBacklink(finding, true)
}

const repairBrokenLink = (finding: BrokenMarkdownLinkFinding): void => {
  repairError.value = false
  if (finding.status !== 'missing-file') {
    repairError.value = true
    return
  }
  if (isActiveSource(finding)) {
    bus.emit('document-intelligence-repair-link', {
      finding,
      resolve: (started) => { if (!started) repairError.value = true }
    })
    return
  }
  documentIntelligenceStore.SET_PENDING_BROKEN_LINK_REPAIR(finding)
  openBacklink(finding, true)
}

const basename = (pathname: string): string => window.path.basename(pathname)

const openBacklink = (backlink: MarkdownBacklink, insideLink = false): void => {
  const openedTab = editorStore.tabs.find((tab) =>
    window.fileUtils.isSamePathSync(tab.pathname, backlink.sourcePath)
  )
  // Prefer the line start if newer draft text displaced the indexed link.
  const occurrenceCurrent = !openedTab ||
    openedTab.markdown.slice(backlink.start, backlink.end).includes(backlink.destination)
  const line = Math.max(0, backlink.line - 1)
  const column = backlink.column
  const ch = occurrenceCurrent && typeof column === 'number' &&
    Number.isSafeInteger(column) && column >= 0
    ? column + (insideLink ? 2 : 0)
    : 0
  const cursor = {
    isCollapsed: true,
    anchor: { line, ch },
    focus: { line, ch }
  }

  if (!openedTab) {
    window.electron.ipcRenderer.send('mt::open-file', backlink.sourcePath, { cursor })
    return
  }

  openedTab.cursor = cursor
  if (editorStore.currentFile?.id !== openedTab.id) {
    editorStore.UPDATE_CURRENT_FILE(openedTab)
  } else {
    bus.emit('file-changed', {
      id: openedTab.id,
      markdown: openedTab.markdown,
      cursor,
      renderCursor: true,
      history: openedTab.history
    })
  }
}
</script>

<style scoped>
.document-intelligence {
  height: 100%;
  overflow-y: auto;
  padding: var(--space-3);
  box-sizing: border-box;
  color: var(--text-secondary);
  font-size: var(--font-ui-md);
}

.document-intelligence__top {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 28px;
  margin-bottom: var(--space-3);
}

.segmented-tabs {
  flex: 1;
  display: flex;
  padding: 2px;
  background: var(--surface-hover);
  border-radius: var(--radius-md);
  gap: 2px;
  min-width: 0;
}

.segmented-tab {
  appearance: none;
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 var(--space-2);
  color: var(--text-secondary);
  font-size: var(--font-ui-sm);
  font-weight: 500;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.segmented-tab.active {
  color: var(--text-primary);
  background: var(--surface-elevated);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

:global(:root[data-inkiva-appearance='dark']) .segmented-tab.active {
  border: 1px solid var(--border-subtle);
}

.document-intelligence__header {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
}

.document-intelligence h3,
.document-intelligence p {
  margin: 0;
}

.document-intelligence h3 {
  margin-bottom: var(--space-2);
  color: var(--text-primary);
  font-size: var(--font-ui-md);
}

.document-intelligence ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.document-intelligence__section + .document-intelligence__section {
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border-subtle);
}

.document-intelligence__state,
.document-intelligence__empty,
.document-intelligence__hint,
.document-intelligence__error {
  padding: var(--space-3);
  border-radius: var(--radius-md);
  color: var(--text-tertiary);
  background: var(--surface-hover);
}

.document-intelligence__hint {
  margin-bottom: var(--space-2) !important;
  font-size: var(--font-ui-sm);
}

.document-intelligence__error {
  margin-bottom: var(--space-3);
  color: var(--color-danger);
  background: var(--color-danger-soft);
}

.document-intelligence__item {
  appearance: none;
  display: flex;
  flex-direction: column;
  width: 100%;
  padding: var(--space-2);
  color: inherit;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.document-intelligence__item:hover {
  background: var(--surface-hover);
}

.document-intelligence__item-title {
  overflow: hidden;
  color: var(--text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.document-intelligence__item-detail {
  overflow: hidden;
  margin-top: 2px;
  color: var(--text-tertiary);
  font-size: var(--font-ui-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.document-intelligence__history-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
}

.document-intelligence__history-item:hover {
  background: var(--surface-hover);
}

.document-intelligence__history-item .document-intelligence__item-detail {
  overflow-wrap: anywhere;
  white-space: normal;
}

.document-intelligence__history-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.document-intelligence__history-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.checkpoint-composer {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.checkpoint-create-btn {
  appearance: none;
  width: 100%;
  min-height: 30px;
  padding: 0 var(--space-3);
  color: var(--text-primary);
  font-size: var(--font-ui-sm);
  font-weight: 500;
  background: var(--surface-hover);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  cursor: pointer;
  text-align: center;
}

.checkpoint-create-btn:hover:not(:disabled) {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.checkpoint-create-btn:disabled {
  color: var(--text-disabled);
  cursor: not-allowed;
}

.checkpoint-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
}

.checkpoint-input {
  width: 100%;
  box-sizing: border-box;
  height: 28px;
  padding: 0 var(--space-2);
  color: var(--text-primary);
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  font-size: var(--font-ui-sm);
}

.checkpoint-input:focus {
  outline: none;
  border-color: var(--color-accent);
  box-shadow: var(--focus-ring);
}

.checkpoint-form__actions,
.checkpoint-row-actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: 0 0 auto;
}

.history-group__heading {
  margin-bottom: var(--space-1) !important;
  color: var(--text-tertiary) !important;
  font-size: var(--font-size-metadata) !important;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.history-group-divider {
  border-top: 1px solid var(--border-subtle);
}

.history-item-wrap {
  display: flex;
  flex-direction: column;
}

.checkpoint-title-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.checkpoint-star {
  flex: 0 0 auto;
  color: var(--color-accent);
}

.checkpoint-badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-primary);
  background: var(--surface-selected);
  border: 1px solid var(--border-subtle);
}

.checkpoint-delete-confirm {
  margin: var(--space-1) var(--space-2) var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.checkpoint-delete-confirm p {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--font-ui-sm);
}

.checkpoint-delete-confirm span {
  color: var(--text-secondary);
}

.icon-button,
.restore-button {
  appearance: none;
  flex: 0 0 auto;
  color: var(--text-secondary);
  background: transparent;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.icon-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 5px;
}

.icon-button--compact {
  width: 24px;
  height: 24px;
  padding: 4px;
}

.icon-button--danger:hover:not(:disabled),
.restore-button--danger {
  color: var(--color-danger);
  border-color: var(--color-danger);
}

.restore-button {
  min-height: 26px;
  padding: 0 var(--space-2);
  font-size: var(--font-ui-sm);
}

.restore-button--primary {
  color: #fff;
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
}

.icon-button:hover:not(:disabled),
.restore-button:hover:not(:disabled) {
  color: var(--color-accent);
  border-color: var(--color-accent);
}

.segmented-tab:focus-visible,
.checkpoint-create-btn:focus-visible,
.icon-button:focus-visible,
.restore-button:focus-visible,
.document-intelligence__item:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.icon-button:disabled,
.restore-button:disabled {
  color: var(--text-disabled);
  cursor: not-allowed;
}

.document-intelligence__asset-action {
  margin-top: var(--space-2);
  display: flex;
  justify-content: flex-start;
}
</style>
