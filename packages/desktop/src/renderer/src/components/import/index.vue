<template>
  <div class="import-dialog">
    <el-dialog
      v-model="showImport"
      :show-close="false"
      :modal="true"
      custom-class="ag-dialog-table"
      width="450px"
    >
      <div class="dialog-header">
        <button
          type="button"
          class="dialog-close-btn"
          data-testid="import-dialog-close"
          :aria-label="t('dialog.close')"
          @click="showImport = false"
        >
          ×
        </button>
      </div>
      <div class="body">
        <div
          class="drop-container"
          :class="{ active: isOver }"
          @dragenter.prevent="dragOverHandler"
          @dragover.prevent="dragOverHandler"
          @dragleave="dragLeaveHandler"
          @drop.prevent="dropHandler"
        >
          <div class="img-wrapper">
            <img
              :src="`${importIcon.url}`"
              alt="import file"
            >
          </div>
          <div>{{ t('import.title') }}</div>
          <p>{{ t('import.description') }}</p>
          <div class="choose-file-row">
            <button
              type="button"
              class="choose-file-btn"
              data-testid="import-choose-file"
              :disabled="isPickingFiles"
              @click="chooseLocalFiles"
            >
              {{ t('import.chooseFileButton') }}
            </button>
            <button
              type="button"
              class="clip-url-btn"
              data-testid="import-textbundle"
              @click="importTextBundle"
            >
              {{ t('import.textBundleButton') }}
            </button>
            <button
              type="button"
              class="clip-url-btn"
              data-testid="import-clip-url"
              @click="openWebClipper"
            >
              {{ t('menu.file.clipWebPage') }}
            </button>
          </div>
        </div>
        <div class="formats-row">
          <span class="formats-label">{{ t('import.supportedFormatsLabel') }}</span>
          <div class="file-list">
            <span class="format-badge">.md</span>
            <span class="format-badge">.html</span>
            <span class="format-badge">.textbundle</span>
            <span class="format-badge">.textpack</span>
            <span class="format-badge">.docx*</span>
            <span class="format-badge">.tex*</span>
            <span class="format-badge">.wiki*</span>
          </div>
        </div>
        <div
          class="pandoc-status-bar"
          :class="{
            'is-ready': pandocState === 'ready',
            'is-missing': pandocState === 'missing'
          }"
          data-testid="import-pandoc-status"
          role="status"
          aria-live="polite"
        >
          <span
            v-if="pandocState === 'ready'"
            class="pandoc-dot"
            aria-hidden="true"
          />
          <span
            v-else-if="pandocState === 'missing'"
            class="pandoc-info-icon"
            aria-hidden="true"
          >
            ℹ
          </span>
          <span class="pandoc-status-text">
            {{
              pandocState === 'ready'
                ? t('import.pandocReady')
                : pandocState === 'missing'
                  ? t('import.pandocMissing')
                  : t('import.pandocChecking')
            }}
            <button
              v-if="pandocState === 'missing'"
              type="button"
              class="pandoc-guide-link"
              data-testid="import-pandoc-guide"
              @click="openPandocGuide"
            >
              {{ t('import.pandocGuideLink') }}
            </button>
          </span>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import bus from '@/bus'
import importIconUrl from '@/assets/icons/import_file.svg?url'
import { useI18n } from 'vue-i18n'

const PANDOC_INSTALL_URL = 'https://pandoc.org/installing.html'

const { t } = useI18n()
const importIcon = ref({ url: importIconUrl })
const showImport = ref(false)
const isOver = ref(false)
const isPickingFiles = ref(false)
const pandocState = ref<'checking' | 'ready' | 'missing'>('checking')

const checkPandocAvailability = async () => {
  pandocState.value = 'checking'
  try {
    const exists = await window.commandExists.exists('pandoc')
    pandocState.value = exists ? 'ready' : 'missing'
  } catch {
    pandocState.value = 'missing'
  }
}

const showDialog = (value: unknown) => {
  const boolean = Boolean(value)
  if (boolean !== showImport.value) {
    showImport.value = boolean
    if (boolean) {
      checkPandocAvailability().catch(() => {})
    }
  }
}

const chooseLocalFiles = async () => {
  if (isPickingFiles.value) return
  isPickingFiles.value = true
  try {
    const selected = await window.electron.commands.pickImportFiles()
    if (Array.isArray(selected) && selected.length > 0) {
      showImport.value = false
    }
  } catch (err) {
    console.error('Failed to pick files for import:', err)
  } finally {
    isPickingFiles.value = false
  }
}

const openPandocGuide = () => {
  window.electron.shell.openExternal(PANDOC_INSTALL_URL).catch(() => {})
}

const openWebClipper = () => {
  showImport.value = false
  bus.emit('open-web-clipper')
}

const importTextBundle = async () => {
  try {
    const res = await window.textBundle?.pickAndImport?.()
    if (res?.ok) {
      showImport.value = false
    }
  } catch (err) {
    console.error('Failed to import TextBundle:', err)
  }
}

const dragOverHandler = () => {
  isOver.value = true
}

const dragLeaveHandler = () => {
  isOver.value = false
}

const dropHandler = (e: DragEvent) => {
  const fileList: string[] = []
  e.preventDefault()
  if (!e.dataTransfer) return
  if (e.dataTransfer.files.length > 0) {
    for (const file of Array.from(e.dataTransfer.files)) {
      fileList.push(window.electron.webUtils.getPathForFile(file))
    }
  } else {
    for (const file of Array.from(e.dataTransfer.items)) {
      if (file.kind === 'file') {
        const asFile = file.getAsFile()
        if (asFile) {
          fileList.push(window.electron.webUtils.getPathForFile(asFile))
        }
      }
    }
  }
  window.electron.ipcRenderer.send('mt::window::drop', fileList)
  if (fileList.length > 0) {
    showImport.value = false
  }
}

onMounted(() => {
  bus.on('importDialog', showDialog)
})

onBeforeUnmount(() => {
  bus.off('importDialog', showDialog)
})
</script>

<style scoped>
.dialog-header {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.dialog-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--hit-target-sm, 28px);
  height: var(--hit-target-sm, 28px);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--icon-secondary);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.dialog-close-btn:hover {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.dialog-close-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.drop-container {
  padding: 20px 16px;
  border-radius: var(--radius-md, 6px);
  color: var(--text-secondary);
  border: 1px dashed var(--border-default);
  -webkit-app-region: no-drag;
  app-region: no-drag;
  & div,
  & p {
    text-align: center;
  }
  &.active {
    border: 1px dashed var(--color-accent);
    background-color: var(--surface-hover);
  }
}
.img-wrapper {
  width: 48px;
  height: 60px;
  margin: 0 auto 10px;
  & img {
    width: 100%;
    height: 100%;
  }
}
.choose-file-row {
  margin-top: 12px;
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
}
.clip-url-btn {
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md, 6px);
  background-color: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--motion-fast, 120ms);
}
.clip-url-btn:hover {
  background-color: var(--surface-hover);
}
.choose-file-btn {
  height: 32px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-md, 6px);
  background-color: var(--color-accent-solid);
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--motion-fast, 120ms);
}
.choose-file-btn:hover:not(:disabled) {
  background-color: var(--color-accent-solid-hover);
}
.choose-file-btn:active:not(:disabled) {
  background-color: var(--color-accent-solid-active);
}
.choose-file-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
.choose-file-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.formats-row {
  margin-top: 14px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.formats-label {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}
.file-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.format-badge {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--radius-sm, 4px);
  font-size: 12px;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
}
.pandoc-status-bar {
  margin-top: 12px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md, 6px);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
}
.pandoc-status-bar.is-ready {
  align-items: center;
}
.pandoc-status-bar.is-missing {
  background: var(--color-info-soft);
  color: var(--text-primary);
  border-color: transparent;
}
.pandoc-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--color-success);
  flex-shrink: 0;
}
.pandoc-info-icon {
  color: var(--color-info);
  font-weight: 600;
  flex-shrink: 0;
}
.pandoc-status-text {
  color: inherit;
}
.pandoc-guide-link {
  margin-left: 6px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--color-accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.pandoc-guide-link:hover {
  text-decoration: underline;
}
.pandoc-guide-link:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
