<template>
  <div class="ec-pane-scroll">
    <div class="ec-pane-head">
      <div>
        <h3>{{ t('batchExport.title') }}</h3>
        <p>{{ t('exportCenter.batch.subtitle') }}</p>
      </div>
    </div>

    <div class="ec-stack ec-stack--wide">
      <div class="ec-two-col-equal">
        <div class="ec-field">
          <span class="ec-field-label">{{ t('batchExport.sourceDir') }}</span>
          <div class="ec-path-row">
            <span :title="sourceDir || t('batchExport.noFolderOpen')">
              {{ sourceDir || t('batchExport.noFolderOpen') }}
            </span>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || scanning"
              @click="handlePickSourceDir"
            >
              {{ t('batchExport.chooseFolder') }}
            </button>
          </div>
        </div>

        <div class="ec-field">
          <span class="ec-field-label">{{ t('batchExport.outputDir') }}</span>
          <div class="ec-path-row">
            <span :title="outputDir">{{ outputDir || '—' }}</span>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || !sourceDir"
              @click="handlePickOutputDir"
            >
              {{ t('batchExport.browse') }}
            </button>
          </div>
        </div>
      </div>

      <div
        class="ec-field"
        style="max-width: 360px;"
      >
        <span class="ec-field-label">{{ t('batchExport.format') }}</span>
        <div
          class="ec-segmented"
          role="radiogroup"
          :aria-label="t('batchExport.format')"
        >
          <button
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': format === 'pdf' }"
            :aria-checked="format === 'pdf'"
            :disabled="running"
            @click="format = 'pdf'"
          >
            PDF (.pdf)
          </button>
          <button
            type="button"
            role="radio"
            class="ec-seg-btn"
            :class="{ 'is-active': format === 'styledHtml' }"
            :aria-checked="format === 'styledHtml'"
            :disabled="running"
            @click="format = 'styledHtml'"
          >
            {{ t('batchExport.selfContainedHtml') }} (.html)
          </button>
        </div>
      </div>

      <div class="ec-field">
        <div class="ec-field-label">
          <span>
            {{ t('batchExport.filesHeader') }}
            <span class="ec-tabular">({{ selectedPaths.length }}/{{ files.length }})</span>
          </span>
          <div class="ec-batch-toolbar">
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || files.length === 0"
              @click="selectAll"
            >
              {{ t('batchExport.selectAll') }}
            </button>
            <button
              type="button"
              class="ec-btn ec-btn--xs"
              :disabled="running || files.length === 0"
              @click="invertSelection"
            >
              {{ t('batchExport.invertSelection') }}
            </button>
          </div>
        </div>

        <div
          v-if="scanning"
          class="ec-empty-box"
        >
          {{ t('batchExport.scanning') }}
        </div>
        <div
          v-else-if="files.length === 0"
          class="ec-empty-box"
        >
          {{ sourceDir ? t('batchExport.noMarkdownFiles') : t('batchExport.noFolderOpen') }}
        </div>
        <div
          v-else
          class="ec-list-box"
        >
          <label
            v-for="file in files"
            :key="file.path"
            class="ec-list-row"
            :class="{ 'is-unchecked': !selectedSet.has(file.path) }"
            style="cursor: pointer;"
          >
            <input
              type="checkbox"
              :checked="selectedSet.has(file.path)"
              :disabled="running"
              @change="toggleFile(file.path)"
            >
            <span class="ec-row-name">{{ file.filename }}</span>
          </label>
        </div>
      </div>

      <div
        v-if="progress"
        class="ec-meter-card"
      >
        <div class="ec-batch-progress-head">
          <span>
            {{
              progress.done
                ? (progress.cancelled ? t('batchExport.statusCancelled') : t('batchExport.statusDone'))
                : (progress.currentFile || t('batchExport.exporting'))
            }}
          </span>
          <span class="ec-tabular">{{ progress.completed }}/{{ progress.total }}</span>
        </div>
        <div class="ec-meter-track">
          <div
            class="ec-meter-fill"
            :style="{ width: `${progressPercent}%` }"
          />
        </div>
        <div
          v-if="running"
          class="ec-batch-cancel-row"
        >
          <button
            type="button"
            class="ec-btn ec-btn--xs ec-btn--danger"
            @click="handleCancel"
          >
            {{ t('batchExport.cancel') }}
          </button>
        </div>
      </div>

      <div
        v-if="result"
        class="ec-meter-card"
      >
        <div class="ec-batch-counts ec-tabular">
          <span class="ec-pill ec-pill--ok">
            {{ t('batchExport.succeededCount', { count: result.succeededCount }) }}
          </span>
          <span
            v-if="result.failedCount > 0"
            class="ec-pill ec-pill--err"
          >
            {{ t('batchExport.failedCount', { count: result.failedCount }) }}
          </span>
          <span
            v-if="result.cancelled"
            class="ec-pill ec-pill--warn"
          >
            {{ t('batchExport.cancelledBadge') }}
          </span>
          <button
            v-if="result.succeededCount > 0"
            type="button"
            class="ec-btn ec-btn--xs"
            style="margin-left: auto;"
            @click="handleOpenOutputDir"
          >
            {{ t('batchExport.openOutputDir') }}
          </button>
        </div>
        <div class="ec-list-box">
          <div
            v-for="item in result.items"
            :key="item.sourcePath"
            class="ec-list-row"
          >
            <span class="ec-row-name">{{ item.filename }}</span>
            <span class="ec-row-meta">
              {{
                item.status === 'succeeded'
                  ? t('batchExport.itemSucceeded')
                  : item.status === 'failed'
                    ? (item.error || t('batchExport.itemFailed'))
                    : t('batchExport.itemCancelled')
              }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  BatchExportFileEntry,
  BatchExportFormat,
  BatchExportProgress,
  BatchExportRenderRequest,
  BatchExportResult
} from '@shared/types/batchExport'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { exportStyledHTML } from '@/util/exportHtml'
import { getCssForOptions, type PdfCssOptions } from '@/util/pdf'
import type { ExportCenterFooterContext } from '../types'
import { showExportProgressToast, showExportSuccessToast } from '../useExportBackgroundToast'

const props = defineProps<{
  active: boolean
}>()

const { t } = useI18n()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const scanning = ref(false)
const running = ref(false)
const sourceDir = ref('')
const outputDir = ref('')
const format = ref<BatchExportFormat>('pdf')
const files = ref<BatchExportFileEntry[]>([])
const selectedPaths = ref<string[]>([])
const progress = ref<BatchExportProgress | null>(null)
const result = ref<BatchExportResult | null>(null)
const activeJobId = ref<string | null>(null)
let initializedOnce = false

const selectedSet = computed(() => new Set(selectedPaths.value))
const progressPercent = computed(() => {
  if (!progress.value || progress.value.total === 0) return 0
  return Math.round((progress.value.completed / progress.value.total) * 100)
})

let disposeProgress: (() => void) | null = null
let disposeRenderRequest: (() => void) | null = null

const scanDir = async (dirPath: string): Promise<void> => {
  if (!dirPath || !window.batchExport?.scan) return
  scanning.value = true
  result.value = null
  progress.value = null
  try {
    const scanResult = await window.batchExport.scan(dirPath)
    sourceDir.value = scanResult.dirPath
    if (!outputDir.value) {
      outputDir.value = scanResult.dirPath
    }
    files.value = scanResult.files
    selectedPaths.value = scanResult.files.map((f) => f.path)
  } finally {
    scanning.value = false
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive && !initializedOnce) {
      initializedOnce = true
      const openDir = projectStore.projectTree?.pathname ?? ''
      if (openDir) {
        sourceDir.value = openDir
        outputDir.value = openDir
        scanDir(openDir).catch(() => {})
      }
    }
  },
  { immediate: true }
)

const handlePickSourceDir = async (): Promise<void> => {
  const picked = await window.batchExport?.pickFolder()
  if (picked) {
    outputDir.value = picked
    await scanDir(picked)
  }
}

const handlePickOutputDir = async (): Promise<void> => {
  const picked = await window.batchExport?.pickOutputDir(outputDir.value || sourceDir.value)
  if (picked) {
    outputDir.value = picked
  }
}

const toggleFile = (filePath: string): void => {
  if (selectedSet.value.has(filePath)) {
    selectedPaths.value = selectedPaths.value.filter((p) => p !== filePath)
  } else {
    selectedPaths.value = [...selectedPaths.value, filePath]
  }
}

const selectAll = (): void => {
  selectedPaths.value = files.value.map((f) => f.path)
}

const invertSelection = (): void => {
  const current = selectedSet.value
  selectedPaths.value = files.value.filter((f) => !current.has(f.path)).map((f) => f.path)
}

const handleRenderRequest = async (req: BatchExportRenderRequest): Promise<void> => {
  try {
    const isPdf = req.format === 'pdf'
    const extraCss = isPdf
      ? await getCssForOptions({
        type: 'pdf',
        theme: 'default'
      } as PdfCssOptions)
      : ''
    const html = await exportStyledHTML(undefined, req.markdown, {
      title: window.path.basename(req.sourcePath, window.path.extname(req.sourcePath)),
      printOptimization: isPdf,
      extraCss,
      baseDir: req.dirPath
    })
    window.batchExport.respondRender({
      requestId: req.requestId,
      html
    })
  } catch (err) {
    window.batchExport.respondRender({
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

const executePrimary = async (): Promise<void> => {
  if (running.value || !sourceDir.value || !outputDir.value || selectedPaths.value.length === 0) return
  running.value = true
  result.value = null
  const jobId = `batch-${Date.now()}`
  activeJobId.value = jobId

  const currentTabId = editorStore.currentFile?.id
  const blockRemoteImages =
    editorStore.isRemoteImageBlockingActiveForTab(currentTabId) ||
    Boolean(preferencesStore.blockRemoteImages)

  showExportProgressToast({
    formatLabel: t('batchExport.title'),
    description: `${selectedPaths.value.length} ${t('exportCenter.batch.docsUnit')}`,
    progressPercent: 10
  })

  try {
    const res = await window.batchExport.start({
      jobId,
      dirPath: sourceDir.value,
      files: [...selectedPaths.value],
      outputDir: outputDir.value,
      format: format.value,
      blockRemoteImages
    })
    result.value = res
    showExportSuccessToast({
      formatLabel: t('batchExport.title'),
      description: res.outputDir || outputDir.value,
      filePath: res.outputDir || outputDir.value
    })
  } finally {
    running.value = false
    activeJobId.value = null
  }
}

const handleCancel = async (): Promise<void> => {
  if (activeJobId.value) {
    await window.batchExport?.cancel(activeJobId.value)
  }
}

const handleOpenOutputDir = async (): Promise<void> => {
  if (result.value?.outputDir) {
    await window.batchExport?.openOutputDir(result.value.outputDir)
  }
}

onMounted(() => {
  disposeProgress =
    window.batchExport?.onProgress((p) => {
      progress.value = p
      if (running.value && !p.done) {
        const pct = p.total > 0 ? Math.round((p.completed / p.total) * 100) : 25
        showExportProgressToast({
          formatLabel: t('batchExport.title'),
          description: `${p.completed}/${p.total} · ${p.currentFile || ''}`,
          progressPercent: pct
        })
      }
    }) ?? null
  disposeRenderRequest =
    window.batchExport?.onRenderRequest((req) => {
      handleRenderRequest(req).catch(() => {})
    }) ?? null
})

onBeforeUnmount(() => {
  disposeProgress?.()
  disposeRenderRequest?.()
})

const footerContext = computed<ExportCenterFooterContext>(() => ({
  statusText: t('exportCenter.batch.footerCount', {
    selected: selectedPaths.value.length,
    total: files.value.length
  }),
  isWarning: files.value.length > 0 && selectedPaths.value.length === 0,
  primaryLabel: t('exportCenter.batch.actionCount', { count: selectedPaths.value.length }),
  primaryDisabled: running.value || selectedPaths.value.length === 0 || !outputDir.value,
  primaryBusy: running.value
}))

defineExpose({
  footerContext,
  executePrimary
})
</script>

<style scoped>
.ec-batch-toolbar {
  display: flex;
  gap: 6px;
}

.ec-empty-box {
  padding: 18px;
  text-align: center;
  font-size: 12.5px;
  color: var(--text-tertiary);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.ec-batch-progress-head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-secondary);
}

.ec-batch-cancel-row {
  display: flex;
  justify-content: flex-end;
}

.ec-batch-counts {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
