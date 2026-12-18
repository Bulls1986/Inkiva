<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('exportCenter.formats.archive.name') }}</h3>
        <p>{{ t('exportCenter.archive.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-stack">
      <div
        class="ec-card-grid-3"
        role="radiogroup"
        :aria-label="t('exportCenter.formats.archive.name')"
      >
        <button
          v-for="item in archiveFormats"
          :key="item.id"
          type="button"
          role="radio"
          class="ec-choice-card"
          :class="{ 'is-selected': archiveFormat === item.id }"
          :aria-checked="archiveFormat === item.id"
          :data-testid="`ec-archive-${item.id}`"
          @click="archiveFormat = item.id"
        >
          <span class="ec-choice-card__title">{{ t(item.titleKey) }}</span>
          <span class="ec-choice-card__desc">{{ t(item.descKey) }}</span>
        </button>
      </div>

      <div class="ec-meter-card">
        <div style="font-size: 12px; font-weight: 600; color: var(--text-primary);">
          {{ t('exportCenter.archive.manifestTitle') }}
        </div>
        <div class="ec-archive-tree">
          <div>├── {{ docFilename }} ({{ markdownSizeLabel }})</div>
          <div>├── assets/ ({{ localImageCountLabel }})</div>
          <div>└── info.json ({{ t('exportCenter.archive.metadataLabel') }})</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  buildHtmlExportInspectRequest,
  formatHtmlExportBytes,
  getHtmlExportMarkdown
} from '@/components/exportSettings/htmlInspect'
import { getDocumentExportController } from '@/services/documentExport'
import { useEditorStore } from '@/store/editor'
import type { HtmlExportInspectResult } from '@shared/types/htmlExport'
import type { ExportCenterFooterContext } from '../types'

type ArchiveFormatId = 'portableZip' | 'textbundle' | 'textpack'

const props = defineProps<{
  active: boolean
  initialSubFormat?: string
}>()

const emit = defineEmits<{
  'close-modal': []
}>()

const { t } = useI18n()
const editorStore = useEditorStore()

const archiveFormat = ref<ArchiveFormatId>(
  props.initialSubFormat === 'textbundle' || props.initialSubFormat === 'textpack'
    ? props.initialSubFormat
    : 'portableZip'
)
const inspectResult = ref<HtmlExportInspectResult | null>(null)

watch(
  () => props.initialSubFormat,
  (next) => {
    if (next === 'portableZip' || next === 'textbundle' || next === 'textpack') {
      archiveFormat.value = next
    }
  }
)

const archiveFormats: Array<{ id: ArchiveFormatId; titleKey: string; descKey: string }> = [
  {
    id: 'portableZip',
    titleKey: 'exportCenter.archive.zipTitle',
    descKey: 'exportCenter.archive.zipDesc'
  },
  {
    id: 'textbundle',
    titleKey: 'exportCenter.archive.textbundleTitle',
    descKey: 'exportCenter.archive.textbundleDesc'
  },
  {
    id: 'textpack',
    titleKey: 'exportCenter.archive.textpackTitle',
    descKey: 'exportCenter.archive.textpackDesc'
  }
]

const docFilename = computed(() => editorStore.currentFile?.filename || 'document.md')

const markdownSizeLabel = computed(() => {
  const md = getHtmlExportMarkdown(editorStore.currentFile?.markdown ?? '')
  return formatHtmlExportBytes(new TextEncoder().encode(md).length)
})

const localImageCountLabel = computed(() => {
  const count = inspectResult.value?.localImageCount ?? 0
  return t('exportCenter.archive.assetsSummary', { count })
})

watch(
  () => [props.active, editorStore.currentFile?.id] as const,
  async ([isActive]) => {
    if (!isActive || typeof window.htmlExport?.inspect !== 'function') return
    const file = editorStore.currentFile as { markdown?: string; pathname?: string } | null
    const md = getHtmlExportMarkdown(file?.markdown ?? '')
    try {
      inspectResult.value = await window.htmlExport.inspect(
        buildHtmlExportInspectRequest(md, file?.pathname ?? null)
      )
    } catch {
      inspectResult.value = null
    }
  },
  { immediate: true }
)

const executePrimary = (): void => {
  const ctrl = getDocumentExportController()
  emit('close-modal')
  ctrl?.exportDocument(archiveFormat.value).catch(() => {})
}

const footerContext = computed<ExportCenterFooterContext>(() => {
  const actionMap: Record<ArchiveFormatId, string> = {
    portableZip: t('exportCenter.archive.actionZip'),
    textbundle: t('exportCenter.archive.actionTextbundle'),
    textpack: t('exportCenter.archive.actionTextpack')
  }
  return {
    statusText: t('exportCenter.archive.footerHint'),
    primaryLabel: actionMap[archiveFormat.value],
    primaryDisabled: false
  }
})

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-archive-tree {
  font-family: var(--font-family-mono);
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.7;
}
</style>
