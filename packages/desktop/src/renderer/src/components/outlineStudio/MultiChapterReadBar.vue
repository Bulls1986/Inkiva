<template>
  <section
    class="multi-read-bar"
    data-testid="multi-chapter-read-bar"
    :aria-label="t('outlineStudio.multiRead.barLabel')"
  >
    <header class="mr-sticky">
      <div class="mr-left">
        <span class="mr-title">{{ t('outlineStudio.multiRead.title', { count: entries.length }) }}</span>
        <span class="mr-meta tabular-nums">
          {{ t('outlineStudio.multiRead.stats', { words: totalWords, minutes: totalMinutes }) }}
        </span>
      </div>
      <div class="mr-actions">
        <button
          type="button"
          class="mr-btn"
          data-testid="multi-read-toggle-sheet-btn"
          @click="sheetOpen = !sheetOpen"
        >
          {{ sheetOpen ? t('outlineStudio.common.collapse') : t('outlineStudio.common.expand') }}
        </button>
        <button
          type="button"
          class="mr-btn"
          :disabled="isEncrypted || entries.length === 0"
          data-testid="multi-read-compile-btn"
          @click="handleCompile"
        >
          {{ t('outlineStudio.multiRead.compileManuscript') }}
        </button>
        <button
          type="button"
          class="mr-btn is-primary"
          data-testid="multi-read-deliver-btn"
          @click="studioStore.openDeliveryHub('book')"
        >
          {{ t('outlineStudio.multiRead.deliverBook') }}
        </button>
        <button
          type="button"
          class="mr-close"
          data-testid="multi-read-close-btn"
          :aria-label="t('outlineStudio.common.close')"
          @click="studioStore.closeMultiRead()"
        >
          ×
        </button>
      </div>
    </header>

    <div
      v-if="sheetOpen"
      class="mr-sheet"
      data-testid="multi-chapter-sheet"
    >
      <div
        v-for="item in entries"
        :key="item.id"
        class="mr-chapter"
      >
        <div class="mr-ch-head">
          <strong>{{ item.title }}</strong>
          <span class="mr-meta tabular-nums">
            {{ t('outlineStudio.corkboard.wordCount', { words: item.wordCount, minutes: item.readingMinutes }) }}
          </span>
        </div>
        <div
          v-if="item.isEncrypted"
          class="mr-warn"
        >
          {{ t('outlineStudio.guards.encryptedChapterSkipped') }}
        </div>
        <pre
          v-else
          class="mr-preview"
        >{{ item.markdown }}</pre>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOutlineStudioStore } from '@/store/outlineStudio'

const { t } = useI18n()
const studioStore = useOutlineStudioStore()
const { multiChapterEntries: entries, isEncrypted } = storeToRefs(studioStore)

const sheetOpen = ref(true)

const totalWords = computed(() => entries.value.reduce((s, e) => s + e.wordCount, 0))
const totalMinutes = computed(() => Math.max(entries.value.length > 0 ? 1 : 0, Math.ceil(totalWords.value / 250)))

const handleCompile = async (): Promise<void> => {
  const inputs = entries.value
    .filter((e) => e.pathname && !e.isEncrypted)
    .map((e) => ({ relativePath: e.pathname, titleOverride: e.title }))
  await studioStore.compileSelectedManuscript(inputs)
}
</script>

<style scoped>
.multi-read-bar {
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-size: 12px;
}

.mr-sticky {
  height: 32px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mr-left,
.mr-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mr-title {
  font-weight: 600;
}

.mr-meta {
  font-size: 11px;
  color: var(--text-secondary);
}

.mr-btn {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.mr-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--capsule-text, #ffffff);
}

.mr-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.mr-close {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 15px;
}

.mr-sheet {
  max-height: 240px;
  overflow-y: auto;
  padding: 8px 12px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mr-chapter {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 8px 10px;
}

.mr-ch-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
}

.mr-preview {
  margin: 0;
  white-space: pre-wrap;
  font-family: var(--font-family-ui);
  font-size: 12px;
  max-height: 110px;
  overflow: auto;
}

.mr-warn {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 11px;
}
</style>
