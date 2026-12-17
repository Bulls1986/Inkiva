<template>
  <aside
    class="style-linter-drawer"
    data-testid="style-linter-drawer"
    role="complementary"
    :aria-label="t('styleLinter.title')"
  >
    <header class="sl-head">
      <div class="sl-title-wrap">
        <strong class="sl-title">{{ t('styleLinter.title') }}</strong>
        <span
          class="sl-offline-badge"
          data-testid="style-linter-offline-badge"
        >
          {{ t('styleLinter.offlineBadge') }}
        </span>
      </div>

      <div class="sl-head-actions">
        <button
          type="button"
          class="sl-toggle-btn"
          :class="{ 'is-enabled': enabled }"
          data-testid="style-linter-drawer-toggle"
          @click="styleLinterStore.toggleEnabled()"
        >
          {{ enabled ? t('styleLinter.disableBtn') : t('styleLinter.enableBtn') }}
        </button>
        <button
          type="button"
          class="sl-icon-btn"
          data-testid="style-linter-drawer-close"
          :title="t('styleLinter.close')"
          :aria-label="t('styleLinter.close')"
          @click="styleLinterStore.closeDrawer()"
        >
          ×
        </button>
      </div>
    </header>

    <div
      v-if="!enabled"
      class="sl-disabled-state"
      data-testid="style-linter-disabled-state"
    >
      <p class="sl-disabled-desc">
        {{ t('styleLinter.settings.subtitle') }}
      </p>
      <button
        type="button"
        class="sl-primary-btn"
        data-testid="style-linter-enable-primary"
        @click="styleLinterStore.toggleEnabled(true)"
      >
        {{ t('styleLinter.enableBtn') }}
      </button>
    </div>

    <template v-else>
      <div
        class="sl-filter-pills"
        data-testid="style-linter-filter-pills"
      >
        <button
          type="button"
          class="sl-filter-pill"
          :class="{ 'is-active': filterCategory === 'all' }"
          @click="styleLinterStore.setFilterCategory('all')"
        >
          {{ t('styleLinter.all') }} ({{ stats.total }})
        </button>
        <button
          type="button"
          class="sl-filter-pill is-info"
          :class="{ 'is-active': filterCategory === 'long-sentence' }"
          @click="styleLinterStore.setFilterCategory('long-sentence')"
        >
          {{ t('styleLinter.categories.longSentence') }} ({{ stats.longSentence }})
        </button>
        <button
          type="button"
          class="sl-filter-pill is-warning"
          :class="{ 'is-active': filterCategory === 'repetition' }"
          @click="styleLinterStore.setFilterCategory('repetition')"
        >
          {{ t('styleLinter.categories.repetition') }} ({{ stats.repetition }})
        </button>
        <button
          type="button"
          class="sl-filter-pill is-important"
          :class="{ 'is-active': filterCategory === 'ai-ism' }"
          @click="styleLinterStore.setFilterCategory('ai-ism')"
        >
          {{ t('styleLinter.categories.aiIsm') }} ({{ stats.aiIsm }})
        </button>
      </div>

      <div class="sl-list">
        <div
          v-if="filteredIssues.length === 0"
          class="sl-clean-state"
          data-testid="style-linter-clean-state"
        >
          ✓ {{ t('styleLinter.clean') }}
        </div>

        <div
          v-for="issue in filteredIssues"
          :key="issue.id"
          class="sl-item"
          :class="{ 'is-selected': selectedIssueId === issue.id }"
          data-testid="style-linter-issue-item"
          role="button"
          tabindex="0"
          @click="styleLinterStore.jumpToIssue(issue)"
          @keydown.enter="styleLinterStore.jumpToIssue(issue)"
        >
          <div class="sl-item-top">
            <span
              class="sl-category-dot"
              :class="`is-${issue.category || 'ai-ism'}`"
              aria-hidden="true"
            />
            <span class="sl-item-title">{{ issue.message }}</span>
            <span class="sl-item-line tabular-nums">L{{ issue.line }}</span>
          </div>
          <p
            v-if="issue.suggestion"
            class="sl-item-suggestion"
          >
            {{ issue.suggestion }}
          </p>
          <div class="sl-item-actions">
            <button
              v-if="issue.ignoreKey"
              type="button"
              class="sl-item-ignore-btn"
              @click.stop="styleLinterStore.ignoreItem(issue.ignoreKey)"
            >
              {{ t('styleLinter.ignoreItem') }}
            </button>
          </div>
        </div>
      </div>
    </template>
  </aside>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useStyleLinterStore } from '@/store/styleLinter'

const { t } = useI18n()
const styleLinterStore = useStyleLinterStore()
const {
  enabled,
  filterCategory,
  filteredIssues,
  stats,
  selectedIssueId
} = storeToRefs(styleLinterStore)

function handleKeydown (event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    styleLinterStore.closeDrawer()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
})
</script>

<style scoped>
.style-linter-drawer {
  position: fixed;
  top: var(--title-bar-height, 32px);
  right: 0;
  bottom: var(--status-bar-height, 26px);
  z-index: var(--z-floating);
  width: min(330px, calc(100vw - 24px));
  background: var(--surface-chrome);
  border-left: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
}

.sl-head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sl-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sl-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.sl-offline-badge {
  display: inline-flex;
  align-self: flex-start;
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.sl-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.sl-toggle-btn {
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.sl-toggle-btn.is-enabled {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.sl-icon-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  font-size: 16px;
  cursor: pointer;
}

.sl-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.sl-disabled-state {
  padding: 24px 16px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}

.sl-disabled-desc {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.5;
}

.sl-primary-btn {
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-accent-solid);
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.sl-filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.sl-filter-pill {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.sl-filter-pill.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  border-color: var(--color-accent);
  font-weight: 600;
}

.sl-filter-pill.is-info.is-active {
  background: var(--color-info-soft);
  color: var(--color-info-text);
  border-color: var(--color-info);
}

.sl-filter-pill.is-warning.is-active {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  border-color: var(--color-warning);
}

.sl-filter-pill.is-important.is-active {
  background: var(--color-important-soft);
  color: var(--color-important-text);
  border-color: var(--color-important);
}

.sl-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sl-clean-state {
  padding: 24px 12px;
  text-align: center;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-success-text);
}

.sl-item {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sl-item:hover,
.sl-item.is-selected {
  background: var(--color-accent-soft);
  border-color: var(--border-default);
}

.sl-item-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sl-category-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.sl-category-dot.is-long-sentence {
  background: var(--color-info);
}

.sl-category-dot.is-repetition {
  background: var(--color-warning);
}

.sl-category-dot.is-ai-ism {
  background: var(--color-important);
}

.sl-item-title {
  flex: 1;
  min-width: 0;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sl-item-line {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.sl-item-suggestion {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-secondary);
  line-height: 1.45;
}

.sl-item-actions {
  display: flex;
  justify-content: flex-end;
}

.sl-item-ignore-btn {
  border: none;
  background: transparent;
  color: var(--text-tertiary);
  font-size: 11px;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.sl-item-ignore-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}
</style>
