<template>
  <section
    v-if="parsed.hasFrontmatter"
    class="frontmatter-bar"
    :class="{ 'is-expanded': expanded }"
    data-testid="frontmatter-property-bar"
    :aria-label="t('frontmatter.ariaLabel')"
  >
    <div
      class="frontmatter-summary-row"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      data-testid="frontmatter-summary-toggle"
      @click="expanded = !expanded"
      @keydown.enter.prevent="expanded = !expanded"
      @keydown.space.prevent="expanded = !expanded"
    >
      <span class="frontmatter-summary-left">
        <span
          class="frontmatter-chevron"
          aria-hidden="true"
        >{{ expanded ? '▾' : '▸' }}</span>
        <span class="frontmatter-badge">{{ parsed.properties.length }}</span>
        <span class="frontmatter-summary-text">
          <template v-if="!parsed.supported">
            {{ t('frontmatter.unsupportedSummary') }}
          </template>
          <template v-else-if="summaryPairs.length > 0">
            {{ summaryPairs.join(' · ') }}
          </template>
          <template v-else>
            {{ t('frontmatter.emptySummary') }}
          </template>
        </span>
      </span>
      <button
        type="button"
        class="frontmatter-source-link"
        data-testid="frontmatter-switch-source"
        @click.stop="$emit('switchSource')"
      >
        {{ t('frontmatter.switchToSource') }}
      </button>
    </div>

    <div
      v-if="expanded"
      class="frontmatter-body"
      data-testid="frontmatter-expanded-body"
    >
      <div
        v-if="!parsed.supported"
        class="frontmatter-unsupported-notice"
        role="status"
      >
        <span>{{ t('frontmatter.unsupportedNotice') }}</span>
        <button
          type="button"
          class="frontmatter-action-btn"
          @click="$emit('switchSource')"
        >
          {{ t('frontmatter.switchToSource') }}
        </button>
      </div>

      <template v-else>
        <div class="frontmatter-grid">
          <template
            v-for="prop of parsed.properties"
            :key="prop.key"
          >
            <div class="frontmatter-key">{{ prop.key }}</div>
            <div class="frontmatter-value-cell">
              <input
                type="text"
                class="frontmatter-input"
                :value="prop.value"
                :readonly="readOnly"
                :disabled="readOnly"
                :aria-label="prop.key"
                @change="handleUpdateProperty(prop.key, ($event.target as HTMLInputElement).value)"
              />
              <button
                v-if="!readOnly"
                type="button"
                class="frontmatter-delete-btn"
                :title="t('frontmatter.deleteProperty')"
                :aria-label="`${t('frontmatter.deleteProperty')} ${prop.key}`"
                @click="handleDeleteProperty(prop.key)"
              >
                ×
              </button>
            </div>
          </template>
        </div>

        <form
          v-if="!readOnly"
          class="frontmatter-add-row"
          @submit.prevent="handleAddProperty"
        >
          <input
            v-model="newKey"
            type="text"
            class="frontmatter-input frontmatter-add-key"
            :placeholder="t('frontmatter.keyPlaceholder')"
            :aria-label="t('frontmatter.keyPlaceholder')"
          />
          <input
            v-model="newValue"
            type="text"
            class="frontmatter-input frontmatter-add-value"
            :placeholder="t('frontmatter.valuePlaceholder')"
            :aria-label="t('frontmatter.valuePlaceholder')"
          />
          <button
            type="submit"
            class="frontmatter-action-btn"
            :disabled="!newKey.trim()"
          >
            {{ t('frontmatter.addProperty') }}
          </button>
        </form>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  deleteFrontmatterProperty,
  parseFrontmatterProperties,
  updateFrontmatterProperty
} from '@shared/markdown/frontmatterProperties'

const props = defineProps<{
  markdown: string
  readOnly: boolean
}>()

const emit = defineEmits<{
  updateMarkdown: [nextMarkdown: string]
  switchSource: []
}>()

const { t } = useI18n()
const expanded = ref(false)
const newKey = ref('')
const newValue = ref('')

const parsed = computed(() => parseFrontmatterProperties(props.markdown))
const summaryPairs = computed(() =>
  parsed.value.properties.slice(0, 3).map((p) => `${p.key}: ${p.value}`)
)

const handleUpdateProperty = (key: string, value: string): void => {
  const result = updateFrontmatterProperty(props.markdown, key, value, {
    readOnly: props.readOnly
  })
  if (result.changed) {
    emit('updateMarkdown', result.markdown)
  }
}

const handleDeleteProperty = (key: string): void => {
  const result = deleteFrontmatterProperty(props.markdown, key, {
    readOnly: props.readOnly
  })
  if (result.changed) {
    emit('updateMarkdown', result.markdown)
  }
}

const handleAddProperty = (): void => {
  const key = newKey.value.trim()
  if (!key || props.readOnly) return
  const result = updateFrontmatterProperty(props.markdown, key, newValue.value, {
    readOnly: props.readOnly
  })
  if (result.changed) {
    emit('updateMarkdown', result.markdown)
    newKey.value = ''
    newValue.value = ''
  }
}
</script>

<style scoped>
.frontmatter-bar {
  flex: 0 0 auto;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-secondary);
}

.frontmatter-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 32px;
  padding: 0 var(--space-4, 16px);
  cursor: pointer;
  user-select: none;
}

.frontmatter-summary-row:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.frontmatter-summary-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.frontmatter-chevron {
  font-size: 11px;
  color: var(--text-tertiary);
}

.frontmatter-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-primary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.frontmatter-summary-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.frontmatter-source-link {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  color: var(--text-tertiary);
  font-size: 11px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
}

.frontmatter-source-link:hover,
.frontmatter-source-link:focus-visible {
  color: var(--text-primary);
  background: var(--surface-hover);
  outline: none;
}

.frontmatter-source-link:focus-visible {
  box-shadow: var(--focus-ring);
}

.frontmatter-body {
  max-height: 240px;
  overflow-y: auto;
  padding: 8px var(--space-4, 16px) 10px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-editor, var(--editorBgColor));
}

.frontmatter-grid {
  display: grid;
  grid-template-columns: minmax(96px, 140px) 1fr;
  gap: 6px 10px;
  align-items: center;
}

.frontmatter-key {
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.frontmatter-value-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.frontmatter-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 4px);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-size: 12px;
}

.frontmatter-input:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.frontmatter-delete-btn,
.frontmatter-action-btn {
  flex: 0 0 auto;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.frontmatter-delete-btn:hover,
.frontmatter-action-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.frontmatter-delete-btn:focus-visible,
.frontmatter-action-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.frontmatter-add-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}

.frontmatter-add-key {
  flex: 0 0 130px;
}

.frontmatter-unsupported-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-sm, 4px);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: 12px;
}
</style>
