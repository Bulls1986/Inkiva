<template>
  <el-dialog
    v-model="visible"
    :title="t('batchExport.title')"
    width="620px"
    :close-on-click-modal="!running"
    :close-on-press-escape="!running"
    :show-close="!running"
    class="batch-export-dialog"
    @closed="handleClosed"
  >
    <div class="batch-export-body">
      <div class="batch-export-row">
        <span class="batch-export-label">{{ t('batchExport.sourceDir') }}</span>
        <div class="batch-export-path-group">
          <span class="batch-export-path" :title="sourceDir || t('batchExport.noFolderOpen')">
            {{ sourceDir || t('batchExport.noFolderOpen') }}
          </span>
          <button
            type="button"
            class="batch-export-btn"
            :disabled="running || scanning"
            @click="handlePickSourceDir"
          >
            {{ t('batchExport.chooseFolder') }}
          </button>
        </div>
      </div>

      <div class="batch-export-row">
        <span class="batch-export-label">{{ t('batchExport.outputDir') }}</span>
        <div class="batch-export-path-group">
          <span class="batch-export-path" :title="outputDir">
            {{ outputDir || '—' }}
          </span>
          <button
            type="button"
            class="batch-export-btn"
            :disabled="running || !sourceDir"
            @click="handlePickOutputDir"
          >
            {{ t('batchExport.browse') }}
          </button>
        </div>
      </div>

      <div class="batch-export-row">
        <span class="batch-export-label">{{ t('batchExport.format') }}</span>
        <div class="batch-export-format-group" role="radiogroup">
          <button
            type="button"
            role="radio"
            :aria-checked="format === 'pdf'"
            class="batch-export-btn"
            :class="{ 'is-active': format === 'pdf' }"
            :disabled="running"
            @click="format = 'pdf'"
          >
            PDF (.pdf)
          </button>
          <button
            type="button"
            role="radio"
            :aria-checked="format === 'styledHtml'"
            class="batch-export-btn"
            :class="{ 'is-active': format === 'styledHtml' }"
            :disabled="running"
            @click="format = 'styledHtml'"
          >
            {{ t('batchExport.selfContainedHtml') }} (.html)
          </button>
        </div>
      </div>

      <div class="batch-export-files-section">
        <div class="batch-export-files-header">
          <span class="batch-export-label">
            {{ t('batchExport.filesHeader') }}
            <span class="batch-export-tabular">({{ selectedPaths.length }}/{{ files.length }})</span>
          </span>
          <div class="batch-export-toolbar">
            <button
              type="button"
              class="batch-export-btn"
              :disabled="running || files.length === 0"
              @click="selectAll"
            >
              {{ t('batchExport.selectAll') }}
            </button>
            <button
              type="button"
              class="batch-export-btn"
              :disabled="running || files.length === 0"
              @click="invertSelection"
            >
              {{ t('batchExport.invertSelection') }}
            </button>
          </div>
        </div>

        <div v-if="scanning" class="batch-export-empty">
          {{ t('batchExport.scanning') }}
        </div>
        <div v-else-if="files.length === 0" class="batch-export-empty">
          {{ sourceDir ? t('batchExport.noMarkdownFiles') : t('batchExport.noFolderOpen') }}
        </div>
        <ul v-else class="batch-export-file-list">
          <li v-for="file in files" :key="file.path" class="batch-export-file-item">
            <label class="batch-export-file-label">
              <input
                type="checkbox"
                :value="file.path"
                :checked="selectedSet.has(file.path)"
                :disabled="running"
                @change="toggleFile(file.path)"
              />
              <span class="batch-export-filename">{{ file.filename }}</span>
            </label>
          </li>
        </ul>
      </div>

      <div v-if="progress" class="batch-export-progress-section">
        <div class="batch-export-progress-header">
          <span class="batch-export-progress-text">
            {{ progress.done
              ? (progress.cancelled ? t('batchExport.statusCancelled') : t('batchExport.statusDone'))
              : (progress.currentFile || t('batchExport.exporting')) }}
          </span>
          <span class="batch-export-tabular">
            {{ progress.completed }}/{{ progress.total }}
          </span>
        </div>
        <div class="batch-export-progress-track">
          <div
            class="batch-export-progress-fill"
            :style="{ width: `${progressPercent}%` }"
          />
        </div>
      </div>

      <div v-if="result" class="batch-export-summary">
        <div class="batch-export-summary-counts batch-export-tabular">
          <span class="badge-success">
            {{ t('batchExport.succeededCount', { count: result.succeededCount }) }}
          </span>
          <span v-if="result.failedCount > 0" class="badge-danger">
            {{ t('batchExport.failedCount', { count: result.failedCount }) }}
          </span>
          <span v-if="result.cancelled" class="badge-warning">
            {{ t('batchExport.cancelledBadge') }}
          </span>
        </div>
        <ul class="batch-export-result-list">
          <li
            v-for="item in result.items"
            :key="item.sourcePath"
            class="batch-export-result-item"
            :class="`is-${item.status}`"
          >
            <span class="batch-export-result-name">{{ item.filename }}</span>
            <span class="batch-export-result-status">
              {{ item.status === 'succeeded'
                ? t('batchExport.itemSucceeded')
                : item.status === 'failed'
                  ? (item.error || t('batchExport.itemFailed'))
                  : t('batchExport.itemCancelled') }}
            </span>
          </li>
        </ul>
      </div>
    </div>

    <template #footer>
      <div class="batch-export-footer">
        <button
          v-if="result && result.succeededCount > 0"
          type="button"
          class="batch-export-btn"
          @click="handleOpenOutputDir"
        >
          {{ t('batchExport.openOutputDir') }}
        </button>
        <div class="batch-export-footer-right">
          <button
            v-if="running"
            type="button"
            class="batch-export-btn is-danger"
            @click="handleCancel"
          >
            {{ t('batchExport.cancel') }}
          </button>
          <template v-else>
            <button
              type="button"
              class="batch-export-btn"
              @click="visible = false"
            >
              {{ t('batchExport.close') }}
            </button>
            <button
              type="button"
              class="batch-export-btn is-primary"
              :disabled="selectedPaths.length === 0 || !outputDir"
              @click="handleStart"
            >
              {{ t('batchExport.startExport') }}
            </button>
          </template>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  BatchExportFileEntry,
  BatchExportFormat,
  BatchExportProgress,
  BatchExportRenderRequest,
  BatchExportResult
} from '@shared/types/batchExport'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { normalizeApplicationTheme } from 'common/theme'
import { usePreferencesStore } from '@/store/preferences'
import { useProjectStore } from '@/store/project'
import { exportStyledHTML } from '@/util/exportHtml'
import { getCssForOptions, type PdfCssOptions } from '@/util/pdf'

const { t } = useI18n()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const visible = ref(false)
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

const selectedSet = computed(() => new Set(selectedPaths.value))
const progressPercent = computed(() => {
  if (!progress.value || progress.value.total === 0) return 0
  return Math.round((progress.value.completed / progress.value.total) * 100)
})

let disposeProgress: (() => void) | null = null
let disposeRenderRequest: (() => void) | null = null

const scanDir = async (dirPath: string): Promise<void> => {
  if (!dirPath) return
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

const open = async (): Promise<void> => {
  visible.value = true
  result.value = null
  progress.value = null
  const openDir = projectStore.projectTree?.pathname ?? ''
  if (openDir) {
    sourceDir.value = openDir
    outputDir.value = openDir
    await scanDir(openDir)
  } else {
    sourceDir.value = ''
    outputDir.value = ''
    files.value = []
    selectedPaths.value = []
  }
}

const handlePickSourceDir = async (): Promise<void> => {
  const picked = await window.batchExport.pickFolder()
  if (picked) {
    outputDir.value = picked
    await scanDir(picked)
  }
}

const handlePickOutputDir = async (): Promise<void> => {
  const picked = await window.batchExport.pickOutputDir(outputDir.value || sourceDir.value)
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
      baseDir: req.dirPath,
      strictDoubleTildeStrikethrough: preferencesStore.strictDoubleTildeStrikethrough,
      appearance: isPdf
        ? 'light'
        : normalizeApplicationTheme(
          document.documentElement?.getAttribute('data-inkiva-appearance') ?? preferencesStore.theme
        )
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

const handleStart = async (): Promise<void> => {
  if (!sourceDir.value || !outputDir.value || selectedPaths.value.length === 0) return
  running.value = true
  result.value = null
  const jobId = `batch-${Date.now()}`
  activeJobId.value = jobId

  const currentTabId = editorStore.currentFile?.id
  const blockRemoteImages =
    editorStore.isRemoteImageBlockingActiveForTab(currentTabId) ||
    Boolean(preferencesStore.blockRemoteImages)

  try {
    result.value = await window.batchExport.start({
      jobId,
      dirPath: sourceDir.value,
      files: [...selectedPaths.value],
      outputDir: outputDir.value,
      format: format.value,
      blockRemoteImages
    })
  } finally {
    running.value = false
    activeJobId.value = null
  }
}

const handleCancel = async (): Promise<void> => {
  if (activeJobId.value) {
    await window.batchExport.cancel(activeJobId.value)
  }
}

const handleOpenOutputDir = async (): Promise<void> => {
  if (result.value?.outputDir) {
    await window.batchExport.openOutputDir(result.value.outputDir)
  }
}

const handleClosed = (): void => {
  if (!running.value) {
    result.value = null
    progress.value = null
  }
}

onMounted(() => {
  bus.on('open-batch-export', open)
  disposeProgress = window.batchExport?.onProgress((p) => {
    progress.value = p
  }) ?? null
  disposeRenderRequest = window.batchExport?.onRenderRequest((req) => {
    handleRenderRequest(req).catch(() => {})
  }) ?? null
})

onBeforeUnmount(() => {
  bus.off('open-batch-export', open)
  disposeProgress?.()
  disposeRenderRequest?.()
})
</script>

<style scoped>
.batch-export-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text-primary);
}

.batch-export-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.batch-export-label {
  min-width: 96px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
}

.batch-export-path-group {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.batch-export-path {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-primary);
  background: var(--surface-chrome);
  padding: 5px 8px;
  border-radius: 6px;
}

.batch-export-format-group {
  display: flex;
  gap: 8px;
}

.batch-export-btn {
  min-height: 28px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.batch-export-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.batch-export-btn:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.batch-export-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.batch-export-btn.is-active,
.batch-export-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.batch-export-btn.is-active:hover:not(:disabled),
.batch-export-btn.is-primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
  border-color: var(--color-accent-solid-hover);
}

.batch-export-btn.is-danger {
  background: var(--color-danger-solid);
  border-color: var(--color-danger-solid);
  color: var(--text-on-accent);
}

.batch-export-btn.is-danger:hover:not(:disabled) {
  background: var(--color-danger-solid-hover);
  border-color: var(--color-danger-solid-hover);
  color: var(--text-on-accent);
}

.batch-export-files-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.batch-export-files-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.batch-export-toolbar {
  display: flex;
  gap: 6px;
}

.batch-export-file-list,
.batch-export-result-list {
  max-height: 180px;
  overflow-y: auto;
  margin: 0;
  padding: 6px;
  list-style: none;
  background: var(--surface-chrome);
  border-radius: 6px;
}

.batch-export-file-item {
  padding: 3px 4px;
}

.batch-export-file-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
}

.batch-export-empty {
  padding: 16px;
  text-align: center;
  font-size: 13px;
  color: var(--text-tertiary);
  background: var(--surface-chrome);
  border-radius: 6px;
}

.batch-export-tabular {
  font-variant-numeric: tabular-nums;
}

.batch-export-progress-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.batch-export-progress-header {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-secondary);
}

.batch-export-progress-track {
  height: 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  overflow: hidden;
}

.batch-export-progress-fill {
  height: 100%;
  background: var(--color-accent);
  transition: width 0.2s ease;
}

.batch-export-summary {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.batch-export-summary-counts {
  display: flex;
  gap: 8px;
  font-size: 12px;
}

.badge-success {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.badge-danger {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.badge-warning {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.batch-export-result-item {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 3px 4px;
  font-size: 12px;
}

.batch-export-result-name,
.batch-export-result-status {
  min-width: 0;
  overflow-wrap: anywhere;
}

.batch-export-result-item.is-failed .batch-export-result-status {
  color: var(--color-danger-text);
}

.batch-export-result-item.is-succeeded .batch-export-result-status {
  color: var(--color-success-text);
}

.batch-export-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.batch-export-footer-right {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
</style>
