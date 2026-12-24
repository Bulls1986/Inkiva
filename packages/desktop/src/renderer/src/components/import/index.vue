<template>
  <InkModal
    :open="showImport"
    size="md"
    :title="t('import.title')"
    :close-aria-label="t('dialog.close')"
    close-test-id="import-dialog-close"
    data-testid="import-dialog"
    @update:open="handleOpenUpdate"
    @close="showImport = false"
  >
    <div class="import-body">
      <div
        class="drop-container"
        :class="{ active: isOver }"
        @dragenter.prevent.stop="dragOverHandler"
        @dragover.prevent.stop="dragOverHandler"
        @dragleave="dragLeaveHandler"
        @drop.prevent.stop="dropHandler"
      >
        <div class="img-wrapper">
          <img
            :src="`${importIcon.url}`"
            alt=""
            aria-hidden="true"
          >
        </div>
        <p class="drop-description">
          {{ t('import.description') }}
        </p>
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
          <button
            type="button"
            class="clip-url-btn"
            data-testid="import-clean-notion"
            @click="openNotionCleanup"
          >
            {{ t('import.cleanNotionExport') }}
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
          i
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
  </InkModal>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import importIconUrl from '@/assets/icons/import_file.svg?url'
import { extractDroppedFilePaths } from '@/util/fileDrop'
import InkModal from '@/components/common/InkModal.vue'
import { useViewMorphStore } from '@/store/viewMorph'

const PANDOC_INSTALL_URL = 'https://pandoc.org/installing.html'

const { t } = useI18n()
const importIcon = ref({ url: importIconUrl })
const showImport = ref(false)
const isOver = ref(false)
const isPickingFiles = ref(false)
const pandocState = ref<'checking' | 'ready' | 'missing'>('checking')

const handleOpenUpdate = (open: boolean) => {
  showImport.value = open
}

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

const openNotionCleanup = () => {
  showImport.value = false
  useViewMorphStore().openBatchRefactor('notion')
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
  e.preventDefault()
  isOver.value = false
  const fileList = extractDroppedFilePaths(e.dataTransfer, (file) =>
    window.electron.webUtils.getPathForFile(file)
  )
  if (fileList.length > 0) {
    window.electron.ipcRenderer.send('mt::window::drop', fileList)
    showImport.value = false
  }
}

watch(showImport, (open) => {
  if (!open) {
    isOver.value = false
    bus.emit('importDialog', false)
  }
})

onMounted(() => {
  bus.on('importDialog', showDialog)
})

onBeforeUnmount(() => {
  bus.off('importDialog', showDialog)
})
</script>

<style scoped>
.import-body {
  display: flex;
  flex-direction: column;
}

.drop-container {
  padding: 20px 16px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  color: var(--text-secondary);
  border: 1px dashed var(--border-default);
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.drop-container.active {
  border-color: var(--color-accent);
  background-color: var(--color-accent-soft);
}

.drop-description {
  margin: 0;
  text-align: center;
  font-size: var(--font-size-secondary);
}

.img-wrapper {
  width: 48px;
  height: 60px;
  margin: 0 auto 10px;
}

.img-wrapper img {
  width: 100%;
  height: 100%;
}

.choose-file-row {
  margin-top: 12px;
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
}

.clip-url-btn {
  height: var(--control-height-md);
  padding: 0 14px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background-color: var(--surface-elevated);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--motion-fast);
}

.clip-url-btn:hover {
  background-color: var(--surface-hover);
}

.clip-url-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.choose-file-btn {
  height: var(--control-height-md);
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-md);
  background-color: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--motion-fast);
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
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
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
  border-radius: var(--radius-md);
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 999px;
  border: 1px solid var(--color-info);
  color: var(--color-info);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  flex-shrink: 0;
  margin-top: 1px;
}

.pandoc-status-text {
  color: inherit;
}

.pandoc-guide-link {
  margin-left: 6px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--color-accent-text);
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
