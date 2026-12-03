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
        <span class="dialog-title">{{ t('import.title') }}</span>
        <button
          type="button"
          class="dialog-close-btn"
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
        </div>
        <div class="file-list">
          <div>.md</div>
          <div>.html</div>
          <div>.docx</div>
          <div>.tex</div>
          <div>.wiki</div>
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

const { t } = useI18n()
const importIcon = ref({ url: importIconUrl })
const showImport = ref(false)
const isOver = ref(false)

const showDialog = (value: unknown) => {
  const boolean = Boolean(value)
  if (boolean !== showImport.value) {
    showImport.value = boolean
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
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.dialog-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, var(--sideBarTitleColor, #1f2329));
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
  color: var(--icon-secondary, var(--sideBarTextColor, #6b7280));
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.dialog-close-btn:hover {
  color: var(--text-primary, var(--sideBarTitleColor, #1f2329));
  background: var(--surface-hover, var(--itemBgColor, rgba(0, 0, 0, 0.05)));
}

.dialog-close-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px var(--themeColor));
}

.drop-container {
  border-radius: 5px;
  color: var(--sideBarColor);
  border: 1px dashed var(--sideBarTextColor);
  -webkit-app-region: no-drag;
  app-region: no-drag;
  & div,
  & p {
    text-align: center;
  }
  &.active {
    border: 1px dashed var(--themeColor);
    background-color: var(--itemBgColor);
  }
}
.img-wrapper {
  width: 50px;
  height: 70px;
  margin: 40px auto 0 auto;
  & img {
    width: 100%;
    height: 100%;
  }
}
.file-list {
  margin-top: 20px;
  display: flex;
  justify-content: space-between;
  & div {
    width: 70px;
    height: 70px;
    border: 1px solid var(--sideBarTextColor);
    border-radius: 3px;
    text-align: center;
    font-size: 18px;
    line-height: 70px;
    color: var(--sideBarTitleColor);
  }
}
</style>
