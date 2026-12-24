<template>
  <Teleport to="body">
    <div
      v-if="store.dialogVisible"
      class="link-refactor-backdrop"
      data-testid="link-refactor-dialog"
      @click.self="onMoveOnly"
    >
      <div
        class="link-refactor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-refactor-dialog-title"
        @keydown.escape="onDialogEscape"
      >
        <div class="link-refactor-header">
          <div class="link-refactor-title-wrap">
            <svg
              class="link-refactor-icon"
              viewBox="0 0 16 16"
              width="16"
              height="16"
              aria-hidden="true"
            >
              <path
                d="M6.5 11.5H4.25a2.75 2.75 0 0 1 0-5.5H6.5m3 0h2.25a2.75 2.75 0 1 1 0 5.5H9.5m-4-2.75h5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
              />
            </svg>
            <h3 id="link-refactor-dialog-title" class="link-refactor-title">
              {{ t('linkRefactor.title') }}
            </h3>
          </div>
          <span class="link-refactor-badge" data-testid="link-refactor-summary">
            {{
              t('linkRefactor.summary', {
                files: store.totalFiles,
                links: store.totalLinks
              })
            }}
          </span>
        </div>

        <div class="link-refactor-toolbar">
          <label class="link-refactor-select-all">
            <input
              type="checkbox"
              :checked="store.allSelected"
              :disabled="store.applying"
              data-testid="link-refactor-select-all"
              @change="store.toggleSelectAll()"
            >
            <span>{{ t('linkRefactor.selectAll') }}</span>
          </label>
        </div>

        <div class="link-refactor-list" data-testid="link-refactor-file-list">
          <label
            v-for="file in store.files"
            :key="file.filePath"
            class="link-refactor-row"
            :data-testid="`link-refactor-row-${file.relativePath}`"
          >
            <div class="link-refactor-row-top">
              <div class="link-refactor-row-left">
                <input
                  type="checkbox"
                  :checked="isSelected(file.filePath)"
                  :disabled="store.applying"
                  :aria-label="file.relativePath"
                  :data-testid="`link-refactor-checkbox-${file.relativePath}`"
                  @change="store.toggleFileSelection(file.filePath)"
                >
                <span class="link-refactor-file-path">{{ file.relativePath }}</span>
              </div>
              <span class="link-refactor-hit-badge">
                {{ t('linkRefactor.matchCount', { count: file.matchCount }) }}
              </span>
            </div>
            <div class="link-refactor-diffs">
              <div
                v-for="(occ, idx) in file.occurrences.slice(0, 3)"
                :key="`${file.filePath}-${occ.line}-${idx}`"
                class="link-refactor-diff-line"
              >
                <span class="link-refactor-diff-old">{{ occ.rawDestination }}</span>
                <span class="link-refactor-diff-arrow" aria-hidden="true">→</span>
                <span class="link-refactor-diff-new">{{ occ.nextDestination }}</span>
              </div>
              <div
                v-if="file.occurrences.length > 3"
                class="link-refactor-diff-more"
              >
                +{{ file.occurrences.length - 3 }}
              </div>
            </div>
          </label>
        </div>

        <div
          class="link-refactor-safety-banner"
          data-testid="link-refactor-safety-banner"
        >
          {{ t('linkRefactor.safetyBanner') }}
        </div>

        <div class="link-refactor-footer">
          <button
            type="button"
            class="link-refactor-btn link-refactor-btn-ghost"
            :disabled="store.applying"
            data-testid="link-refactor-cancel"
            @click="onMoveOnly"
          >
            {{ t('linkRefactor.cancel') }}
          </button>
          <div class="link-refactor-footer-right">
            <button
              type="button"
              class="link-refactor-btn link-refactor-btn-secondary"
              :disabled="store.applying"
              data-testid="link-refactor-move-only"
              @click="onMoveOnly"
            >
              {{ t('linkRefactor.moveOnly') }}
            </button>
            <button
              type="button"
              class="link-refactor-btn link-refactor-btn-primary"
              :disabled="store.applying || store.selectedFilePaths.length === 0"
              data-testid="link-refactor-confirm"
              @click="onConfirm"
            >
              {{
                store.applying
                  ? t('linkRefactor.applying')
                  : t('linkRefactor.updateAll', { count: store.selectedFilePaths.length })
              }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useLinkRefactorStore } from '@/store/linkRefactor'

const { t } = useI18n()
const store = useLinkRefactorStore()

const isSelected = (filePath: string): boolean => {
  return store.selectedFilePaths.includes(filePath)
}

const onMoveOnly = (): void => {
  if (store.applying) return
  store.moveOnly()
}

const onDialogEscape = (event: KeyboardEvent): void => {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  onMoveOnly()
}

const onConfirm = (): Promise<void> => {
  return store.confirmUpdateSelected()
}
</script>

<style scoped>
.link-refactor-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--overlay-backdrop);
}

.link-refactor-dialog {
  width: min(560px, 100%);
  padding: 18px;
  border-radius: var(--radius-lg);
  background: var(--surface-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
}

.link-refactor-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.link-refactor-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.link-refactor-icon {
  color: var(--color-accent-text);
  flex-shrink: 0;
}

.link-refactor-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.link-refactor-badge {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  flex-shrink: 0;
}

.link-refactor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.link-refactor-select-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
}

.link-refactor-list {
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
}

.link-refactor-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 11px;
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
}

.link-refactor-row:last-child {
  border-bottom: none;
}

.link-refactor-row:hover {
  background: var(--surface-hover);
}

.link-refactor-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.link-refactor-row-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.link-refactor-file-path {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-refactor-hit-badge {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.link-refactor-diffs {
  padding-left: 22px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.link-refactor-diff-line {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  line-height: 1.45;
  word-break: break-all;
}

.link-refactor-diff-old {
  color: var(--diff-del-accent);
  text-decoration: line-through;
}

.link-refactor-diff-arrow {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.link-refactor-diff-new {
  color: var(--diff-add-accent);
}

.link-refactor-diff-more {
  font-size: 11px;
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}

.link-refactor-safety-banner {
  margin-top: 12px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 12px;
  line-height: 1.45;
}

.link-refactor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 16px;
}

.link-refactor-footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.link-refactor-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.link-refactor-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.link-refactor-btn:focus-visible,
.link-refactor-dialog input:focus-visible {
  outline: 2px solid var(--color-accent-solid);
  outline-offset: 2px;
}

.link-refactor-btn-ghost {
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
}

.link-refactor-btn-ghost:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.link-refactor-btn-secondary {
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-primary);
}

.link-refactor-btn-secondary:hover:not(:disabled) {
  background: var(--surface-hover);
}

.link-refactor-btn-primary {
  border: 1px solid transparent;
  background: var(--color-accent-solid);
  color: var(--text-on-accent, #ffffff);
}

.link-refactor-btn-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}
</style>
