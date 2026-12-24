<template>
  <InkModal
    :open="showRename"
    size="sm"
    :title="t('menu.file.rename')"
    :close-aria-label="t('dialog.close')"
    data-testid="rename-dialog"
    @close="showRename = false"
  >
    <div class="rename-field">
      <input
        ref="search"
        v-model="tempName"
        type="text"
        class="rename-input"
        autofocus
        :aria-label="t('menu.file.rename')"
        @keydown.enter="onEnterKey"
      >
      <button
        type="button"
        class="rename-confirm-btn"
        :aria-label="t('common.confirm')"
        @click="confirm"
      >
        <el-icon :size="16">
          <Check />
        </el-icon>
      </button>
    </div>
  </InkModal>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@element-plus/icons-vue'
import bus from '../../bus'
import { useEditorStore } from '@/store/editor'
import InkModal from '@/components/common/InkModal.vue'

const { t } = useI18n()
const showRename = ref(false)
const tempName = ref('')
const search = ref<HTMLInputElement | null>(null)

const editorStore = useEditorStore()

const filename = computed(() => editorStore.currentFile?.filename ?? '')

const onEnterKey = (event: KeyboardEvent): void => {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  confirm()
}

const handleRename = () => {
  showRename.value = true
  tempName.value = filename.value
  nextTick(() => {
    if (search.value) {
      search.value.focus()
      search.value.select()
    }
  })
}

const confirm = () => {
  editorStore.RENAME(tempName.value)
  showRename.value = false
}

onMounted(() => {
  bus.on('rename', handleRename)
})

onBeforeUnmount(() => {
  bus.off('rename', handleRename)
})
</script>

<style scoped>
.rename-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rename-input {
  flex: 1 1 auto;
  min-width: 0;
  height: var(--control-height-md);
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: var(--font-size-ui);
}

.rename-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
  box-shadow: var(--focus-ring);
}

.rename-confirm-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--control-height-md);
  height: var(--control-height-md);
  padding: 0;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  color: var(--icon-primary);
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.rename-confirm-btn:hover {
  background: var(--surface-hover);
  color: var(--color-accent-text);
}

.rename-confirm-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
