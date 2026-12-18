<template>
  <section
    v-if="relationContext"
    class="relation-vein-bar"
    data-testid="relation-vein-bar"
    :aria-label="t('viewMorph.relationBarLabel')"
  >
    <button
      type="button"
      class="relation-vein-head"
      data-testid="relation-vein-toggle"
      :aria-expanded="relationVeinExpanded"
      @click="relationVeinExpanded = !relationVeinExpanded"
    >
      <span class="relation-vein-summary">
        {{ relationVeinExpanded ? '▾' : '▸' }}
        {{ t('viewMorph.relationSummary', {
          backlinks: relationContext.backlinks.length,
          outlinks: relationContext.outlinks.length,
          shared: relationContext.sharedTagDocs.length
        }) }}
      </span>
      <span class="relation-vein-hint">{{ t('viewMorph.relationHint') }}</span>
    </button>

    <div
      v-if="relationVeinExpanded"
      class="relation-vein-body"
      data-testid="relation-vein-body"
    >
      <div
        v-if="totalRelations === 0"
        class="relation-vein-empty"
      >
        {{ t('viewMorph.relationEmpty') }}
      </div>

      <template v-else>
        <div
          v-if="relationContext.backlinks.length > 0"
          class="relation-vein-group"
        >
          <span class="relation-group-label">{{ t('viewMorph.backlinks') }}</span>
          <div class="relation-chip-list">
            <label
              v-for="item in relationContext.backlinks"
              :key="`in:${item.relativePath}`"
              class="relation-chip"
            >
              <input
                type="checkbox"
                :checked="selectedSet.has(item.relativePath)"
                @change="toggleRelationPath(item.relativePath)"
              >
              <button
                type="button"
                class="relation-chip-link"
                @click="viewMorphStore.openDocumentByRelativePath(item.relativePath)"
              >
                {{ item.title }}
              </button>
            </label>
          </div>
        </div>

        <div
          v-if="relationContext.outlinks.length > 0"
          class="relation-vein-group"
        >
          <span class="relation-group-label">{{ t('viewMorph.outlinks') }}</span>
          <div class="relation-chip-list">
            <label
              v-for="item in relationContext.outlinks"
              :key="`out:${item.relativePath}`"
              class="relation-chip"
            >
              <input
                type="checkbox"
                :checked="selectedSet.has(item.relativePath)"
                @change="toggleRelationPath(item.relativePath)"
              >
              <button
                type="button"
                class="relation-chip-link"
                @click="viewMorphStore.openDocumentByRelativePath(item.relativePath)"
              >
                {{ item.title }}
              </button>
            </label>
          </div>
        </div>

        <div
          v-if="relationContext.sharedTagDocs.length > 0"
          class="relation-vein-group"
        >
          <span class="relation-group-label">{{ t('viewMorph.sharedTags') }}</span>
          <div class="relation-chip-list">
            <label
              v-for="item in relationContext.sharedTagDocs"
              :key="`tag:${item.relativePath}`"
              class="relation-chip"
            >
              <input
                type="checkbox"
                :checked="selectedSet.has(item.relativePath)"
                @change="toggleRelationPath(item.relativePath)"
              >
              <button
                type="button"
                class="relation-chip-link"
                @click="viewMorphStore.openDocumentByRelativePath(item.relativePath)"
              >
                {{ item.title }}
              </button>
            </label>
          </div>
        </div>

        <div class="relation-vein-footer">
          <button
            type="button"
            class="relation-send-ai-btn"
            data-testid="relation-send-to-ai-btn"
            @click="sendToContextBundle"
          >
            ↗ {{ t('viewMorph.sendRelationsToContextBundle', { count: effectiveSelectedPaths.length }) }}
          </button>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useViewMorphStore } from '@/store/viewMorph'
import bus from '@/bus'

const { t } = useI18n()
const viewMorphStore = useViewMorphStore()
const { relationContext, relationVeinExpanded, activeRelativePath } = storeToRefs(viewMorphStore)

const selectedRelationPaths = ref<string[]>([])

watch(
  relationContext,
  (ctx) => {
    if (!ctx) {
      selectedRelationPaths.value = []
      return
    }
    const defaults = new Set<string>()
    for (const item of ctx.backlinks) defaults.add(item.relativePath)
    for (const item of ctx.outlinks) defaults.add(item.relativePath)
    selectedRelationPaths.value = Array.from(defaults)
  },
  { immediate: true }
)

const selectedSet = computed(() => new Set(selectedRelationPaths.value))

const totalRelations = computed(() => {
  const ctx = relationContext.value
  if (!ctx) return 0
  return ctx.backlinks.length + ctx.outlinks.length + ctx.sharedTagDocs.length
})

const effectiveSelectedPaths = computed(() => {
  const set = new Set<string>(selectedRelationPaths.value)
  if (activeRelativePath.value) set.add(activeRelativePath.value)
  return Array.from(set)
})

const toggleRelationPath = (relativePath: string): void => {
  if (selectedSet.value.has(relativePath)) {
    selectedRelationPaths.value = selectedRelationPaths.value.filter((p) => p !== relativePath)
  } else {
    selectedRelationPaths.value = [...selectedRelationPaths.value, relativePath]
  }
}

const sendToContextBundle = (): void => {
  bus.emit('context-bundle:open-with-paths', { paths: effectiveSelectedPaths.value })
}
</script>

<style scoped>
.relation-vein-bar {
  flex-shrink: 0;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.relation-vein-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 28px;
  padding: 0 16px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}

.relation-vein-head:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.relation-vein-head:focus-visible,
.relation-chip-link:focus-visible,
.relation-send-ai-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.relation-vein-summary {
  font-variant-numeric: tabular-nums;
}

.relation-vein-hint {
  color: var(--text-tertiary);
}

.relation-vein-body {
  padding: 8px 16px 10px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 180px;
  overflow: auto;
}

.relation-vein-empty {
  font-size: 12px;
  color: var(--text-tertiary);
}

.relation-vein-group {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.relation-group-label {
  width: 64px;
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-tertiary);
  padding-top: 3px;
}

.relation-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.relation-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-editor);
  font-size: 11px;
  color: var(--text-secondary);
}

.relation-chip-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}

.relation-chip-link:hover {
  color: var(--color-accent-text);
  text-decoration: underline;
}

.relation-vein-footer {
  display: flex;
  justify-content: flex-end;
}

.relation-send-ai-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--color-accent-soft);
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
  font-size: 11px;
  font-weight: var(--font-weight-medium);
  font-family: inherit;
  cursor: pointer;
}

.relation-send-ai-btn:hover {
  background: var(--color-accent-selected);
}
</style>
