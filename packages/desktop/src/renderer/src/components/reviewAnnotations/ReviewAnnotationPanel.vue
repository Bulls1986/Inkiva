<template>
  <aside
    class="review-annotation-panel"
    data-testid="review-annotation-panel"
    :aria-label="t('reviewAnnotations.panelTitle', { count: annotations.length })"
  >
    <header class="review-panel-header">
      <div class="review-panel-title-group">
        <h2 class="review-panel-title">
          {{ t('reviewAnnotations.panelTitle', { count: annotations.length }) }}
        </h2>
      </div>
      <div class="review-panel-header-actions">
        <button
          type="button"
          class="review-header-btn"
          data-testid="review-add-btn"
          :disabled="!activePathname"
          @click="startNewAnnotation"
        >
          + {{ t('reviewAnnotations.addAction') }}
        </button>
        <button
          type="button"
          class="review-close-btn"
          data-testid="review-close-btn"
          :aria-label="t('reviewAnnotations.close')"
          @click="store.closePanel()"
        >
          ×
        </button>
      </div>
    </header>

    <div
      class="review-filter-bar"
      role="tablist"
      :aria-label="t('reviewAnnotations.filterLabel')"
    >
      <button
        v-for="tab in filterTabs"
        :key="tab.key"
        type="button"
        role="tab"
        :aria-selected="filter === tab.key"
        class="review-filter-pill"
        :class="{ 'is-active': filter === tab.key }"
        :data-testid="`review-filter-${tab.key}`"
        @click="filter = tab.key"
      >
        {{ tab.label }} ({{ tab.count }})
      </button>
    </div>

    <section
      v-if="composerOpen"
      class="review-composer-card"
      data-testid="review-annotation-composer"
    >
      <div class="review-composer-kinds">
        <button
          v-for="kindOpt in kindOptions"
          :key="kindOpt.key"
          type="button"
          class="review-kind-pill"
          :class="[`is-${kindOpt.key}`, { 'is-active': draftKind === kindOpt.key }]"
          :data-testid="`review-composer-kind-${kindOpt.key}`"
          @click="draftKind = kindOpt.key"
        >
          {{ kindOpt.label }}
        </button>
      </div>
      <div class="review-composer-lines">
        <label class="review-line-field">
          <span>L</span>
          <input
            v-model.number="draftStartLine"
            type="number"
            min="1"
            class="review-line-input"
            data-testid="review-composer-start-line"
          >
        </label>
        <span>–</span>
        <label class="review-line-field">
          <span>L</span>
          <input
            v-model.number="draftEndLine"
            type="number"
            min="1"
            class="review-line-input"
            data-testid="review-composer-end-line"
          >
        </label>
      </div>
      <textarea
        v-model="draftBody"
        class="review-composer-textarea"
        data-testid="review-composer-input"
        rows="3"
        :placeholder="t('reviewAnnotations.composerPlaceholder')"
        :aria-label="t('reviewAnnotations.composerPlaceholder')"
        @keydown="handleComposerKeydown"
      />
      <div class="review-composer-actions">
        <button
          type="button"
          class="review-secondary-btn"
          data-testid="review-composer-cancel"
          @click="store.closeComposer()"
        >
          {{ t('reviewAnnotations.cancel') }}
        </button>
        <button
          type="button"
          class="review-primary-btn"
          data-testid="review-composer-save"
          :disabled="!draftBody.trim() || saving"
          @click="submitNewAnnotation"
        >
          {{ t('reviewAnnotations.save') }}
        </button>
      </div>
    </section>

    <div
      v-if="error"
      class="review-error-banner"
      data-testid="review-error-banner"
    >
      {{ error }}
    </div>

    <div class="review-panel-body">
      <div
        v-if="!activePathname"
        class="review-empty-state"
        data-testid="review-empty-unsaved"
      >
        {{ t('reviewAnnotations.unsavedNotice') }}
      </div>

      <div
        v-else-if="filteredAnnotations.length === 0"
        class="review-empty-state"
        data-testid="review-empty-state"
      >
        {{ t('reviewAnnotations.empty') }}
      </div>

      <article
        v-for="item in filteredAnnotations"
        :key="item.id"
        class="review-card"
        :class="{
          'is-selected': selectedAnnotationId === item.id,
          'is-resolved': item.status === 'resolved',
          'is-orphaned': item.anchorState === 'orphaned'
        }"
        :data-testid="`review-card-${item.id}`"
      >
        <div class="review-card-meta">
          <span
            class="review-kind-badge"
            :class="`is-${parseKind(item.comment).kind}`"
          >
            {{ kindLabel(parseKind(item.comment).kind) }}
          </span>
          <span
            v-if="item.anchorState === 'orphaned'"
            class="review-state-badge is-orphaned"
            data-testid="review-orphaned-badge"
          >
            {{ t('reviewAnnotations.stateOrphaned') }}
          </span>
          <span
            v-else-if="item.status === 'resolved'"
            class="review-state-badge is-resolved"
          >
            {{ t('reviewAnnotations.stateResolved') }}
          </span>
          <button
            type="button"
            class="review-line-btn"
            :data-testid="`review-line-btn-${item.id}`"
            @click="store.jumpToAnnotation(item)"
          >
            {{ lineLabel(item) }}
          </button>
        </div>

        <blockquote
          v-if="item.anchor.quote"
          class="review-quote"
          :data-testid="`review-quote-${item.id}`"
        >
          {{ item.anchor.quote }}
        </blockquote>

        <div
          v-if="editingId === item.id"
          class="review-edit-box"
        >
          <textarea
            v-model="editBody"
            class="review-composer-textarea"
            rows="2"
            :aria-label="t('reviewAnnotations.composerPlaceholder')"
            :data-testid="`review-edit-input-${item.id}`"
          />
          <div class="review-composer-actions">
            <button
              type="button"
              class="review-secondary-btn"
              @click="editingId = null"
            >
              {{ t('reviewAnnotations.cancel') }}
            </button>
            <button
              type="button"
              class="review-primary-btn"
              :disabled="!editBody.trim()"
              :data-testid="`review-edit-save-${item.id}`"
              @click="saveEdit(item)"
            >
              {{ t('reviewAnnotations.save') }}
            </button>
          </div>
        </div>

        <p
          v-else
          class="review-comment-body"
        >
          {{ parseKind(item.comment).body }}
        </p>

        <div class="review-card-actions">
          <button
            type="button"
            class="review-action-link"
            :data-testid="`review-resolve-btn-${item.id}`"
            @click="store.toggleResolved(item.id)"
          >
            {{
              item.status === 'open'
                ? t('reviewAnnotations.resolve')
                : t('reviewAnnotations.reopen')
            }}
          </button>
          <button
            type="button"
            class="review-action-link"
            :data-testid="`review-edit-btn-${item.id}`"
            @click="beginEdit(item)"
          >
            {{ t('reviewAnnotations.edit') }}
          </button>
          <button
            type="button"
            class="review-action-link is-danger"
            :data-testid="`review-delete-btn-${item.id}`"
            @click="store.deleteAnnotation(item.id)"
          >
            {{ t('reviewAnnotations.delete') }}
          </button>
        </div>
      </article>
    </div>

    <footer class="review-panel-footer">
      <div class="review-prompt-options">
        <div class="review-segmented">
          <button
            type="button"
            class="review-seg-btn"
            :class="{ 'is-active': promptFormat === 'markdown' }"
            data-testid="review-format-markdown"
            @click="promptFormat = 'markdown'"
          >
            Markdown
          </button>
          <button
            type="button"
            class="review-seg-btn"
            :class="{ 'is-active': promptFormat === 'xml' }"
            data-testid="review-format-xml"
            @click="promptFormat = 'xml'"
          >
            XML
          </button>
        </div>
        <div class="review-segmented">
          <button
            type="button"
            class="review-seg-btn"
            :class="{ 'is-active': promptLanguage === 'zh-CN' }"
            data-testid="review-lang-zh"
            @click="promptLanguage = 'zh-CN'"
          >
            中文
          </button>
          <button
            type="button"
            class="review-seg-btn"
            :class="{ 'is-active': promptLanguage === 'en' }"
            data-testid="review-lang-en"
            @click="promptLanguage = 'en'"
          >
            EN
          </button>
        </div>
      </div>

      <button
        type="button"
        class="review-copy-prompt-btn"
        data-testid="review-copy-prompt-btn"
        :disabled="openCount === 0"
        @click="handleCopyPrompt"
      >
        {{
          copySuccess
            ? t('reviewAnnotations.copiedPrompt')
            : t('reviewAnnotations.copyPrompt', { count: openCount })
        }}
      </button>

      <button
        v-if="verifiedCandidateCount > 0 && !isReadOnly"
        type="button"
        class="review-copy-prompt-btn"
        data-testid="review-batch-verify-btn"
        @click="handleBatchVerify"
      >
        ✓ {{ t('inlineReview.verifyResolved', { count: verifiedCandidateCount }) }}
      </button>

      <div class="review-clear-row">
        <button
          type="button"
          class="review-action-link"
          :disabled="isEncrypted"
          data-testid="review-export-bundle-btn"
          @click="handleExportBundle"
        >
          {{ t('inlineReview.bundle.exportBtn') }}
        </button>
        <template v-if="confirmingClear">
          <button
            type="button"
            class="review-danger-confirm-btn"
            data-testid="review-clear-confirm-btn"
            @click="confirmClearAll"
          >
            {{ t('reviewAnnotations.confirmClear') }}
          </button>
          <button
            type="button"
            class="review-action-link"
            data-testid="review-clear-cancel-btn"
            @click="confirmingClear = false"
          >
            {{ t('reviewAnnotations.cancel') }}
          </button>
        </template>
        <button
          v-else
          type="button"
          class="review-action-link is-danger"
          data-testid="review-clear-btn"
          :disabled="annotations.length === 0"
          @click="confirmingClear = true"
        >
          {{ t('reviewAnnotations.clearAll') }}
        </button>
      </div>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  formatAnnotationLineLabel,
  parseAnnotationKind,
  useReviewAnnotationsStore,
  type ReviewAnnotationFilter,
  type ReviewAnnotationKind
} from '@/store/reviewAnnotations'
import { useInlineReviewStore } from '@/store/inlineReview'
import { useEditorStore } from '@/store/editor'
import type { ReviewAnnotation } from '@shared/types/reviewAnnotation'

const { t } = useI18n()
const store = useReviewAnnotationsStore()
const inlineStore = useInlineReviewStore()
const editorStore = useEditorStore()
const {
  annotations,
  filteredAnnotations,
  selectedAnnotationId,
  filter,
  composerOpen,
  draftAnchor,
  activePathname,
  saving,
  error,
  promptFormat,
  promptLanguage,
  copySuccess,
  openCount,
  resolvedCount,
  orphanedCount
} = storeToRefs(store)

const { currentFile } = storeToRefs(editorStore)
const { lastVerification } = storeToRefs(inlineStore)
const isReadOnly = computed(() => Boolean(currentFile.value?.isReadOnly))
const isEncrypted = computed(() => Boolean(currentFile.value?.isEncrypted))
const verifiedCandidateCount = computed(
  () => lastVerification.value?.resolvedCandidateIds.length ?? 0
)

const draftKind = ref<ReviewAnnotationKind>('edit')
const draftBody = ref('')
const draftStartLine = ref(1)
const draftEndLine = ref(1)
const editingId = ref<string | null>(null)
const editKind = ref<ReviewAnnotationKind>('edit')
const editBody = ref('')
const confirmingClear = ref(false)

watch(draftAnchor, (anchor) => {
  if (!anchor) return
  draftStartLine.value = Math.max(1, anchor.startLine || 1)
  draftEndLine.value = Math.max(draftStartLine.value, anchor.endLine || draftStartLine.value)
})

const filterTabs = computed<Array<{ key: ReviewAnnotationFilter; label: string; count: number }>>(
  () => [
    { key: 'all', label: t('reviewAnnotations.filterAll'), count: annotations.value.length },
    { key: 'open', label: t('reviewAnnotations.filterOpen'), count: openCount.value },
    { key: 'resolved', label: t('reviewAnnotations.filterResolved'), count: resolvedCount.value },
    { key: 'orphaned', label: t('reviewAnnotations.filterOrphaned'), count: orphanedCount.value }
  ]
)

const kindOptions = computed<Array<{ key: ReviewAnnotationKind; label: string }>>(() => [
  { key: 'edit', label: t('reviewAnnotations.kindEdit') },
  { key: 'delete', label: t('reviewAnnotations.kindDelete') },
  { key: 'question', label: t('reviewAnnotations.kindQuestion') }
])

const parseKind = (comment: string) => parseAnnotationKind(comment)
const lineLabel = (item: ReviewAnnotation): string => formatAnnotationLineLabel(item)

const kindLabel = (kind: ReviewAnnotationKind): string => {
  if (kind === 'delete') return t('reviewAnnotations.kindDelete')
  if (kind === 'question') return t('reviewAnnotations.kindQuestion')
  return t('reviewAnnotations.kindEdit')
}

const startNewAnnotation = (): void => {
  const selected = window.getSelection?.()?.toString().trim() ?? ''
  draftKind.value = 'edit'
  draftBody.value = ''
  store.openComposer({
    startLine: 1,
    endLine: 1,
    quote: selected.slice(0, 2000)
  })
}

const submitNewAnnotation = async (): Promise<void> => {
  const start = Math.max(1, Math.trunc(draftStartLine.value || 1))
  const end = Math.max(start, Math.trunc(draftEndLine.value || start))
  await store.createAnnotation({
    kind: draftKind.value,
    body: draftBody.value,
    anchor: {
      startLine: start,
      endLine: end,
      quote: draftAnchor.value?.quote ?? ''
    }
  })
  draftBody.value = ''
}

const handleComposerKeydown = (event: KeyboardEvent): void => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault()
    submitNewAnnotation().catch(() => undefined)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    store.closeComposer()
  }
}

const beginEdit = (item: ReviewAnnotation): void => {
  const parsed = parseAnnotationKind(item.comment)
  editingId.value = item.id
  editKind.value = parsed.kind
  editBody.value = parsed.body
}

const saveEdit = async (item: ReviewAnnotation): Promise<void> => {
  await store.updateAnnotation(item.id, editKind.value, editBody.value)
  editingId.value = null
}

const handleCopyPrompt = async (): Promise<void> => {
  await store.buildAndCopyPrompt()
}

const handleBatchVerify = async (): Promise<void> => {
  if (isReadOnly.value) return
  for (const id of lastVerification.value?.resolvedCandidateIds ?? []) {
    const found = annotations.value.find((a) => a.id === id)
    if (found && found.status === 'open') {
      await store.toggleResolved(id)
    }
  }
}

const handleExportBundle = (): void => {
  inlineStore.exportReviewBundleJson({
    documentPath: activePathname.value || 'untitled.md',
    documentMarkdown: currentFile.value?.markdown ?? '',
    annotations: annotations.value,
    isEncrypted: isEncrypted.value
  })
}

const confirmClearAll = async (): Promise<void> => {
  await store.clearAll()
  confirmingClear.value = false
}
</script>

<style scoped>
.review-annotation-panel {
  flex: 0 0 auto;
  width: 330px;
  min-width: 300px;
  max-width: 330px;
  height: 100%;
  box-sizing: border-box;
  background: var(--surface-chrome);
  border-left: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--text-primary);
}

@media (max-width: 900px) {
  .review-annotation-panel {
    position: fixed;
    top: var(--titleBarHeight, 32px);
    right: 0;
    bottom: var(--status-bar-height, 26px);
    height: auto;
    z-index: 40;
    box-shadow: var(--elevation-floating);
  }
}

.review-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
  gap: 8px;
}

.review-panel-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.review-panel-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.review-header-btn {
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.review-header-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.review-close-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.review-close-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.review-filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.review-filter-pill {
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.review-filter-pill.is-active {
  background: var(--color-info-soft);
  color: var(--color-accent-text);
  border-color: var(--border-subtle);
  font-weight: 600;
}

.review-composer-card {
  margin: 10px 12px 0;
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-elevated, var(--surface-chrome));
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.review-composer-kinds {
  display: flex;
  gap: 6px;
}

.review-kind-pill {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  font-size: 11px;
  cursor: pointer;
  color: var(--text-secondary);
}

.review-kind-pill.is-active.is-edit {
  color: var(--color-accent-text);
  background: var(--color-info-soft);
}

.review-kind-pill.is-active.is-delete {
  color: var(--color-danger-text);
  background: var(--color-danger-soft);
}

.review-kind-pill.is-active.is-question {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
}

.review-composer-lines {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.review-line-field {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.review-line-input {
  width: 52px;
  padding: 2px 5px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-primary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.review-composer-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.45;
}

.review-composer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.review-primary-btn {
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  border: none;
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.review-primary-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.review-primary-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.review-secondary-btn {
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.review-error-banner {
  margin: 8px 12px 0;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
}

.review-panel-body {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.review-empty-state {
  padding: 24px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.review-card {
  padding: 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated, transparent);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-card.is-selected {
  border-color: var(--color-accent-solid);
}

.review-card.is-resolved {
  opacity: 0.72;
}

.review-card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.review-kind-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.review-kind-badge.is-edit {
  color: var(--color-accent-text);
  background: var(--color-info-soft);
}

.review-kind-badge.is-delete {
  color: var(--color-danger-text);
  background: var(--color-danger-soft);
}

.review-kind-badge.is-question {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
}

.review-state-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  background: var(--surface-hover);
  color: var(--text-secondary);
}

.review-state-badge.is-orphaned {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
}

.review-line-btn {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.review-line-btn:hover {
  color: var(--color-accent-text);
  border-color: var(--color-accent-solid);
}

.review-quote {
  margin: 0;
  padding: 4px 8px;
  border-left: 2px solid var(--border-subtle);
  font-size: 11px;
  color: var(--text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.4;
}

.review-comment-body {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}

.review-edit-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-card-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 2px;
}

.review-action-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.review-action-link:hover:not(:disabled) {
  color: var(--text-primary);
  text-decoration: underline;
}

.review-action-link.is-danger:hover:not(:disabled) {
  color: var(--color-danger-text);
}

.review-action-link:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.review-panel-footer {
  padding: 10px 12px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--surface-chrome);
}

.review-prompt-options {
  display: flex;
  justify-content: space-between;
  gap: 6px;
}

.review-segmented {
  display: inline-flex;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.review-seg-btn {
  padding: 2px 7px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.review-seg-btn.is-active {
  background: var(--color-info-soft);
  color: var(--color-accent-text);
  font-weight: 600;
}

.review-copy-prompt-btn {
  width: 100%;
  padding: 7px 12px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.review-copy-prompt-btn:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.review-copy-prompt-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.review-clear-row {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}

.review-danger-confirm-btn {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-danger-text);
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
  font-size: 11px;
  cursor: pointer;
}

button:focus-visible,
input:focus-visible,
textarea:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
