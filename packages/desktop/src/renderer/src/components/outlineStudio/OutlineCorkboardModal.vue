<template>
  <div
    class="cb-backdrop"
    data-testid="outline-corkboard-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('outlineStudio.corkboard.title')"
    @click.self="studioStore.closeCorkboard()"
  >
    <div class="cb-card">
      <header class="cb-head">
        <div class="cb-head-left">
          <strong>{{ t('outlineStudio.corkboard.title') }}</strong>
          <span class="cb-stats tabular-nums">
            {{
              t('outlineStudio.corkboard.summary', {
                chapters: chapters.length,
                words: outlineParse.totalWords,
                minutes: outlineParse.totalReadingMinutes
              })
            }}
          </span>
        </div>
        <div class="cb-head-right">
          <button
            type="button"
            class="cb-btn"
            :class="{ 'is-active': heatmapEnabled }"
            data-testid="corkboard-heatmap-toggle"
            @click="studioStore.toggleHeatmap()"
          >
            {{ t('outlineStudio.corkboard.heatmapToggle') }}
          </button>
          <button
            type="button"
            class="cb-btn"
            data-testid="corkboard-copy-summary-btn"
            @click="handleCopySummary"
          >
            {{ copied ? t('outlineStudio.common.copied') : t('outlineStudio.corkboard.copySummary') }}
          </button>
          <button
            type="button"
            class="cb-close"
            data-testid="corkboard-close-btn"
            :aria-label="t('outlineStudio.common.close')"
            @click="studioStore.closeCorkboard()"
          >
            ×
          </button>
        </div>
      </header>

      <div
        v-if="isReadOnly || isEncrypted"
        class="cb-guard"
        data-testid="corkboard-guard-banner"
      >
        {{ isEncrypted ? t('outlineStudio.guards.encryptedBlocked') : t('outlineStudio.guards.readOnlyDisabled') }}
      </div>

      <div class="cb-body">
        <div class="cb-grid">
          <div
            v-for="(ch, idx) in chapters"
            :key="ch.id"
            class="cb-tile"
            :class="{ 'is-focused': focusedChapterId === ch.id }"
            :data-testid="`corkboard-chapter-${ch.id}`"
          >
            <div class="cb-tile-top">
              <span class="cb-level">H{{ ch.level }}</span>
              <button
                type="button"
                class="cb-title-btn"
                @click="studioStore.jumpToLine(ch.startLine)"
              >
                {{ ch.title }}
              </button>
              <button
                type="button"
                class="cb-btn"
                data-testid="corkboard-focus-btn"
                @click="toggleFocus(ch.id)"
              >
                {{ focusedChapterId === ch.id ? t('outlineStudio.corkboard.unfocus') : t('outlineStudio.corkboard.focus') }}
              </button>
            </div>

            <div class="cb-tile-meta tabular-nums">
              {{ t('outlineStudio.corkboard.wordCount', { words: ch.wordCount, minutes: ch.readingMinutes }) }}
            </div>

            <div
              v-if="heatmapEnabled"
              class="cb-heat-track"
              data-testid="corkboard-heat-track"
            >
              <div
                class="cb-heat-fill"
                :style="{ width: `${chapterHeatmapPercentById[ch.id] ?? 10}%` }"
              />
            </div>

            <div class="cb-tile-actions">
              <button
                type="button"
                class="cb-mini"
                :disabled="isReadOnly || isEncrypted || idx === 0"
                data-testid="corkboard-move-up-btn"
                :aria-label="t('outlineStudio.corkboard.moveUp')"
                :title="t('outlineStudio.corkboard.moveUp')"
                @click="moveChapter(ch.id, idx - 1, 'move-before')"
              >
                ↑
              </button>
              <button
                type="button"
                class="cb-mini"
                :disabled="isReadOnly || isEncrypted || idx === chapters.length - 1"
                data-testid="corkboard-move-down-btn"
                :aria-label="t('outlineStudio.corkboard.moveDown')"
                :title="t('outlineStudio.corkboard.moveDown')"
                @click="moveChapter(ch.id, idx + 1, 'move-after')"
              >
                ↓
              </button>
              <button
                type="button"
                class="cb-mini"
                :disabled="isReadOnly || isEncrypted || ch.level <= 1"
                data-testid="corkboard-promote-btn"
                :aria-label="t('outlineStudio.corkboard.promote')"
                :title="t('outlineStudio.corkboard.promote')"
                @click="studioStore.reorderChapter({ action: 'promote', chapterId: ch.id })"
              >
                ←
              </button>
              <button
                type="button"
                class="cb-mini"
                :disabled="isReadOnly || isEncrypted || ch.level >= 6"
                data-testid="corkboard-demote-btn"
                :aria-label="t('outlineStudio.corkboard.demote')"
                :title="t('outlineStudio.corkboard.demote')"
                @click="studioStore.reorderChapter({ action: 'demote', chapterId: ch.id })"
              >
                →
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="focusedChapterSlice.chapter"
          class="cb-focus-pane"
          data-testid="corkboard-focus-slice"
        >
          <div class="cb-focus-head">
            <strong>{{ focusedChapterSlice.chapter.title }}</strong>
            <span>L{{ focusedChapterSlice.chapter.startLine }}–L{{ focusedChapterSlice.chapter.endLine }}</span>
          </div>
          <pre class="cb-focus-pre">{{ focusedChapterSlice.markdown }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useOutlineStudioStore } from '@/store/outlineStudio'

const { t } = useI18n()
const studioStore = useOutlineStudioStore()
const {
  outlineParse,
  heatmapEnabled,
  focusedChapterId,
  focusedChapterSlice,
  chapterHeatmapPercentById,
  isReadOnly,
  isEncrypted
} = storeToRefs(studioStore)

const chapters = computed(() => outlineParse.value.flatChapters)
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined

const toggleFocus = (id: string): void => {
  studioStore.setFocusChapter(focusedChapterId.value === id ? null : id)
}

const moveChapter = (
  chapterId: string,
  targetIdx: number,
  action: 'move-before' | 'move-after'
): void => {
  const target = chapters.value[targetIdx]
  if (!target) return
  studioStore.reorderChapter({ action, chapterId, targetChapterId: target.id })
}

const handleCopySummary = async (): Promise<void> => {
  await studioStore.copyOutlineSummary('markdown')
  copied.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copied.value = false
  }, 1800)
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    studioStore.closeCorkboard()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<style scoped>
.cb-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  background: var(--overlay-backdrop, rgba(0, 0, 0, 0.42));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.cb-card {
  width: min(820px, 95vw);
  max-height: 86vh;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
  overflow: hidden;
}

.cb-head {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cb-head-left,
.cb-head-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cb-stats {
  font-size: 11px;
  color: var(--text-secondary);
}

.cb-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
}

.cb-btn.is-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}

.cb-close {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 16px;
}

.cb-guard {
  margin: 8px 14px 0;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  border: 1px solid var(--color-warning);
  color: var(--color-warning-text);
}

.cb-body {
  padding: 12px 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cb-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

.cb-tile {
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cb-tile.is-focused {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.cb-tile-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cb-level {
  padding: 1px 4px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  font-family: var(--font-family-mono);
  font-size: 10px;
  color: var(--text-secondary);
}

.cb-title-btn {
  flex: 1;
  min-width: 0;
  text-align: left;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-weight: 600;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cb-tile-meta {
  font-size: 11px;
  color: var(--text-secondary);
}

.cb-heat-track {
  height: 4px;
  border-radius: 2px;
  background: var(--surface-chrome);
  overflow: hidden;
}

.cb-heat-fill {
  height: 100%;
  background: var(--color-accent);
}

.cb-tile-actions {
  display: flex;
  gap: 4px;
  margin-top: 2px;
}

.cb-mini {
  flex: 1;
  height: 22px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 11px;
}

.cb-mini:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.cb-focus-pane {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  padding: 10px;
}

.cb-focus-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--text-secondary);
}

.cb-focus-pre {
  margin: 0;
  white-space: pre-wrap;
  font-family: var(--font-family-ui);
  font-size: 12px;
  max-height: 160px;
  overflow: auto;
}
</style>
