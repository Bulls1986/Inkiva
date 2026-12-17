<template>
  <div
    v-if="visible && (candidates.length > 0 || symbolsExpanded)"
    class="latex-completion-overlay"
    data-testid="latex-completion-overlay"
    :style="{ left: `${position.left}px`, top: `${position.top}px` }"
  >
    <div
      v-if="candidates.length > 0"
      class="latex-completion-list"
      data-testid="latex-completion-list"
      role="listbox"
      :aria-label="t('math.suggest.label')"
    >
      <button
        v-for="(item, index) in candidates"
        :key="`${item.command}:${item.isMacro ? 'macro' : 'builtin'}`"
        :ref="(el) => setOptionRef(el as HTMLElement | null, index)"
        type="button"
        role="option"
        :aria-selected="index === activeIndex"
        class="latex-completion-row"
        :class="{ 'is-active': index === activeIndex }"
        :data-testid="`latex-completion-item-${index}`"
        @mousedown.prevent="emit('select', item)"
      >
        <span
          class="latex-preview"
          aria-hidden="true"
        >{{ item.preview }}</span>
        <span class="latex-command">{{ item.command }}</span>
        <span class="latex-detail">{{ item.detail }}</span>
        <span v-if="item.isMacro" class="latex-macro-badge">
          {{ t('math.suggest.macroBadge') }}
        </span>
      </button>
    </div>

    <div class="latex-symbols-section">
      <button
        type="button"
        class="latex-symbols-toggle"
        data-testid="latex-symbols-toggle"
        :aria-expanded="symbolsExpanded"
        @mousedown.prevent
        @click="emit('update:symbolsExpanded', !symbolsExpanded)"
      >
        <span>{{ t('math.symbols.toggle') }}</span>
        <span
          class="latex-symbols-caret"
          aria-hidden="true"
        >{{ symbolsExpanded ? '▾' : '▸' }}</span>
      </button>

      <div
        v-if="symbolsExpanded"
        class="latex-symbols-panel"
        data-testid="latex-symbols-panel"
        role="region"
        :aria-label="t('math.symbols.label')"
      >
        <div class="latex-symbols-tabs" role="tablist">
          <button
            v-for="cat in LATEX_SYMBOL_CATEGORIES"
            :key="cat"
            type="button"
            role="tab"
            :aria-selected="activeCategory === cat"
            class="latex-symbols-tab"
            :class="{ 'is-active': activeCategory === cat }"
            :data-testid="`latex-symbol-tab-${cat}`"
            @mousedown.prevent
            @click="activeCategory = cat"
          >
            {{ t(`math.symbols.categories.${cat}`) }}
          </button>
        </div>
        <div class="latex-symbols-grid">
          <button
            v-for="sym in activeSymbols"
            :key="sym.command"
            type="button"
            class="latex-symbol-cell"
            :title="sym.command"
            :aria-label="sym.command"
            @mousedown.prevent="emit('select-symbol', sym)"
          >
            {{ sym.preview }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  LATEX_SYMBOL_CATEGORIES,
  getQuickSymbolsByCategory,
  type LatexCommandEntry,
  type LatexSymbolCategory
} from '@shared/math/latexCommands'

const props = defineProps<{
  visible: boolean
  candidates: LatexCommandEntry[]
  activeIndex: number
  position: { left: number; top: number }
  symbolsExpanded: boolean
}>()

const emit = defineEmits<{
  (e: 'select', entry: LatexCommandEntry): void
  (e: 'select-symbol', entry: LatexCommandEntry): void
  (e: 'update:symbolsExpanded', value: boolean): void
}>()

const { t } = useI18n()
const activeCategory = ref<LatexSymbolCategory>('greek')
const activeSymbols = computed(() => getQuickSymbolsByCategory(activeCategory.value))
const optionRefs: Array<HTMLElement | null> = []

const setOptionRef = (el: HTMLElement | null, index: number): void => {
  optionRefs[index] = el
}

watch(
  () => [props.visible, props.activeIndex] as const,
  ([visible, idx]) => {
    if (!visible) return
    nextTick(() => {
      optionRefs[idx]?.scrollIntoView?.({ block: 'nearest' })
    }).catch(() => undefined)
  }
)
</script>

<style scoped>
.latex-completion-overlay {
  position: fixed;
  width: min(300px, calc(100vw - 24px));
  background: var(--surface-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--elevation-floating);
  z-index: var(--z-floating);
  overflow: hidden;
  box-sizing: border-box;
  font-family: var(--font-family-ui);
}

.latex-completion-list {
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  box-sizing: border-box;
}

.latex-completion-row {
  height: 28px;
  min-height: 28px;
  width: 100%;
  padding: 0 8px;
  gap: 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color var(--motion-fast) ease;
}

.latex-completion-row:hover {
  background: var(--surface-hover);
}

.latex-completion-row.is-active {
  background: var(--color-accent-soft);
}

.latex-preview {
  flex: none;
  width: 18px;
  text-align: center;
  font-size: 13px;
  color: var(--text-primary);
}

.latex-command {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  color: var(--text-primary);
}

.latex-detail {
  flex: none;
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--text-tertiary);
}

.latex-macro-badge {
  flex: none;
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: var(--color-important-soft);
  color: var(--color-important-text);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
}

.latex-symbols-section {
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.latex-symbols-toggle {
  width: 100%;
  height: 26px;
  padding: 0 10px;
  border: none;
  background: var(--surface-chrome);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  box-sizing: border-box;
}

.latex-symbols-toggle:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.latex-symbols-caret {
  font-size: 11px;
  color: var(--text-tertiary);
}

.latex-symbols-panel {
  padding: 6px 8px 8px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.latex-symbols-tabs {
  display: flex;
  gap: 2px;
  margin-bottom: 6px;
  overflow-x: auto;
}

.latex-symbols-tab {
  flex: 1;
  min-width: 0;
  height: 22px;
  padding: 0 4px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.latex-symbols-tab:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.latex-symbols-tab.is-active {
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-weight: 600;
}

.latex-symbols-grid {
  display: grid;
  grid-template-columns: repeat(6, 34px);
  justify-content: space-between;
  gap: 4px;
}

.latex-symbol-cell {
  width: 34px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color var(--motion-fast) ease;
}

.latex-symbol-cell:hover {
  background: var(--surface-hover);
  border-color: var(--border-default);
}
</style>
