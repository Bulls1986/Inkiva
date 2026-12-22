<template>
  <section
    class="split-document-pane"
    data-testid="split-document-pane"
    :data-split-mode="mode"
    :dir="textDirection"
    :style="paneStyle"
    :aria-label="t('split.secondaryPaneAriaLabel')"
  >
    <header class="split-document-header">
      <div class="split-document-header-left">
        <template v-if="mode === 'dual-document' && tabs.length > 1">
          <select
            class="split-document-tab-select"
            data-testid="split-document-tab-select"
            :aria-label="t('split.selectSecondaryDocument')"
            :value="file.id"
            @change="handleTabSelect"
          >
            <option
              v-for="tab of tabs"
              :key="tab.id"
              :value="tab.id"
            >
              {{ tab.filename }}
            </option>
          </select>
        </template>
        <span
          v-else
          class="split-document-title"
          :title="file.pathname || file.filename"
        >{{ file.filename }}</span>
        <span
          v-if="mode === 'wysiwyg-source'"
          class="split-document-badge"
        >
          {{ t('split.sourceBadge') }}
        </span>
        <span
          v-if="file.isReadOnly"
          class="split-document-readonly-badge"
        >
          {{ t('statusBar.readOnlyBadge') }}
        </span>
      </div>
      <button
        v-if="mode === 'dual-document'"
        type="button"
        class="split-document-activate"
        data-testid="split-document-activate"
        @click="$emit('activate')"
      >
        {{ t('split.useAsEditor') }}
      </button>
    </header>

    <split-source-pane
      v-if="mode === 'wysiwyg-source'"
      ref="sourcePaneRef"
      :markdown="file.markdown"
      :read-only="Boolean(file.isReadOnly)"
      :text-direction="textDirection"
      :tab-id="file.id"
      @edit="$emit('sourceEdit', $event)"
      @scroll="$emit('sourceScroll', $event)"
    />

    <div
      v-else-if="isDegradedPreview"
      class="split-document-bounded-preview"
      data-split-preview-mode="bounded-source"
    >
      <div
        class="split-document-degraded-notice"
        role="status"
      >
        {{ t('split.degradedNotice') }}
      </div>
      <pre class="split-document-source-preview">{{ preview }}</pre>
    </div>

    <split-secondary-editor-pane
      v-else
      :file="file"
      :text-direction="textDirection"
      :show-image-caption="preferencesStore.showImageCaption"
      :fallback-image-caption-to-alt="preferencesStore.fallbackImageCaptionToAlt"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { resolveActiveKernel } from '@/editor/kernelSwitch'
import {
  getBoundedDocumentPreview,
  shouldUseDegradedLargeDocumentMode
} from '@/util/largeDocumentMode'
import { usePreferencesStore } from '@/store/preferences'
import type { SplitMode } from '@/util/splitSync'
import type { IFileState } from '@shared/types/files'

const SplitSourcePane = defineAsyncComponent(() => import('./SplitSourcePane.vue'))
const SplitSecondaryEditorPane = defineAsyncComponent(() => import('./SplitSecondaryEditorPane.vue'))

const props = withDefaults(
  defineProps<{
    file: IFileState
    textDirection: string
    mode?: SplitMode
    tabs?: readonly IFileState[]
    ratio?: number
  }>(),
  {
    mode: 'dual-document',
    tabs: () => [],
    ratio: 50
  }
)

const emit = defineEmits<{
  activate: []
  selectTab: [tabId: string]
  sourceEdit: [markdown: string]
  sourceScroll: [payload: {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
    topLine?: number
    lineFrac?: number
  }]
}>()

const { t } = useI18n()
const preferencesStore = usePreferencesStore()
const sourcePaneRef = ref<{
  setScrollRatio: (ratio: number) => void
  scrollToLine: (topLine: number, lineFrac?: number) => void
  applySyncedMarkdown: (markdown: string) => void
} | null>(null)

const activeKernel = resolveActiveKernel()
const isDegradedPreview = computed(() =>
  shouldUseDegradedLargeDocumentMode(props.file.markdown, activeKernel)
)
const preview = computed(() => getBoundedDocumentPreview(props.file.markdown))
const paneStyle = computed(() => ({
  flex: `1 1 ${100 - props.ratio}%`
}))

const handleTabSelect = (event: Event): void => {
  const target = event.target as HTMLSelectElement | null
  if (target?.value) {
    emit('selectTab', target.value)
  }
}

const setSourceScrollRatio = (ratio: number): void => {
  sourcePaneRef.value?.setScrollRatio(ratio)
}

const scrollSourceToLine = (topLine: number, lineFrac = 0): void => {
  sourcePaneRef.value?.scrollToLine(topLine, lineFrac)
}

const applySyncedMarkdown = (markdown: string): void => {
  sourcePaneRef.value?.applySyncedMarkdown(markdown)
}

defineExpose({ setSourceScrollRatio, scrollSourceToLine, applySyncedMarkdown })
</script>

<style scoped>
.split-document-pane {
  display: flex;
  flex-direction: column;
  min-width: 360px;
  min-height: 0;
  overflow: hidden;
  background: var(--surface-editor, var(--editorBgColor));
}

.split-document-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2, 8px);
  flex: 0 0 var(--documentTabsHeight, 38px);
  min-width: 0;
  padding: 0 var(--space-3, 12px);
  color: var(--text-secondary);
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--font-size-shortcut, 12px);
}

.split-document-header-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.split-document-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.split-document-tab-select {
  max-width: 240px;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  color: var(--text-primary);
  background: var(--surface-elevated, var(--surface-chrome));
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 4px);
  font: inherit;
}

.split-document-badge,
.split-document-readonly-badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--surface-hover, transparent);
  border: 1px solid var(--border-subtle);
  color: var(--text-tertiary);
  font-size: 11px;
}

.split-document-activate {
  flex: 0 0 auto;
  min-height: var(--hit-target-sm, 24px);
  padding: 2px var(--space-2, 8px);
  color: var(--text-secondary);
  background: transparent;
  border: 1px solid var(--border-default, var(--border-subtle));
  border-radius: var(--radius-sm, 4px);
  cursor: pointer;
  font: inherit;
}

.split-document-activate:hover,
.split-document-activate:focus-visible {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.split-document-activate:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.split-document-bounded-preview {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: auto;
  background: var(--surface-editor, var(--editorBgColor));
}

.split-document-degraded-notice {
  flex: 0 0 auto;
  padding: var(--space-2, 8px) var(--space-4, 16px);
  color: var(--text-tertiary);
  background: var(--surface-chrome);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--font-size-shortcut, 12px);
}

.split-document-source-preview {
  flex: 0 0 auto;
  min-width: 0;
  margin: 0;
  padding: var(--space-6, 24px) clamp(var(--space-4, 16px), 5vw, var(--space-10, 40px));
  color: var(--text-primary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
}
</style>
