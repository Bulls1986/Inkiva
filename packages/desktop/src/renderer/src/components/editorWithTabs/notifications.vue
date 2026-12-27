<template>
  <div
    v-if="currentNotification"
    class="editor-notifications"
    :class="[currentNotification.style, { 'is-recovered-copy': recoveredCopy }]"
    :data-testid="recoveredCopy ? 'recovered-copy-banner' : undefined"
  >
    <div class="msg" :role="recoveredCopy ? 'status' : undefined">
      <template v-if="currentNotification.detail">
        <strong>{{ currentNotification.msg }}</strong>
        <div>{{ currentNotification.detail }}</div>
      </template>
      <template v-else>{{ currentNotification.msg }}</template>
    </div>
    <div class="controls">
      <div
        v-if="currentNotification.actions?.length"
        class="action-buttons"
      >
        <button
          v-for="act in currentNotification.actions"
          :key="act.id"
          type="button"
          class="notification-action-btn"
          :class="{ 'is-primary': act.primary || act.style === 'primary' }"
          :data-testid="`notification-action-${act.id}`"
          @click.stop="handleActionClick(act)"
        >
          {{ act.label }}
        </button>
      </div>
      <div v-else>
        <button
          v-if="currentNotification.showConfirm"
          type="button"
          class="inline-button"
          :aria-label="t('common.ok')"
          @click.stop="handleClick(true)"
        >
          {{ t('common.ok') }}
        </button>
        <button
          type="button"
          class="inline-button"
          :aria-label="t('common.close')"
          :title="t('common.close')"
          @click.stop="handleClick(false)"
        >
          <el-icon
            class="close-icon"
            :size="12"
            aria-hidden="true"
          >
            <Close />
          </el-icon>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useEditorStore } from '@/store/editor'
import { storeToRefs } from 'pinia'
import { Close } from '@element-plus/icons-vue'
import { getCurrentLanguage, t } from '../../i18n'

import type { FileNotification, FileNotificationAction, IFileState } from '@shared/types/files'

const props = defineProps<{ recoveredCopy?: boolean }>()

const editorStore = useEditorStore()

const { currentFile } = storeToRefs(editorStore)
const dismissedCopies = reactive(new WeakSet<IFileState>())

const currentNotification = computed<(Pick<FileNotification, 'msg' | 'style' | 'actions' | 'showConfirm'> & {
  detail?: string
}) | null>(() => {
  const file = currentFile.value
  if (!props.recoveredCopy) return file?.notifications[0] ?? null
  const copy = file?.recoveredCopy
  if (!file || !copy || dismissedCopies.has(file)) return null

  const { pathname, protectedAt } = copy
  const filename = pathname.split(/[\\/]/).pop() ?? pathname
  const time = protectedAt
    ? new Date(protectedAt).toLocaleString(getCurrentLanguage(), { dateStyle: 'short', timeStyle: 'short' })
    : ''
  return {
    msg: time
      ? t('editor.recoveredCopy.source', { filename, pathname, time })
      : t('editor.recoveredCopy.sourceWithoutTime', { filename, pathname }),
    detail: t('editor.recoveredCopy.description'),
    style: 'info',
    showConfirm: false,
    actions: [
      {
        id: 'save-recovered-copy',
        label: t('editor.recoveredCopy.saveAs'),
        primary: true,
        onClick: () => editorStore.FILE_SAVE_AS(file.id)
      },
      {
        id: 'compare-recovered-copy',
        label: t('editor.recoveredCopy.compare'),
        onClick: () => editorStore.SWITCH_TO_RECOVERED_COPY_ORIGINAL(pathname)
      },
      {
        id: 'dismiss-recovered-copy',
        label: t('editor.recoveredCopy.dismiss'),
        onClick: () => { dismissedCopies.add(file) }
      }
    ]
  }
})

const handleClick = (status: boolean) => {
  const notifications = currentFile.value?.notifications
  if (!notifications || notifications.length === 0) {
    console.error(t('editor.notifications.notificationNotFound'))
    return
  }

  const item = notifications.shift()
  const action = item?.action
  if (action) {
    action(status)
  }
}

const handleActionClick = (act: FileNotificationAction) => {
  Promise.resolve(act.onClick()).catch(() => {})
}
</script>

<style scoped>
.editor-notifications {
  position: relative;
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  max-height: none;
  margin: 8px 10px 0;
  background: var(--surface-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  border-left: 2px solid var(--color-accent);
  border-radius: var(--radius-md);
  padding: 8px 10px;
  user-select: none;
  transition: background-color var(--motion-normal), border-color var(--motion-normal), color var(--motion-normal);
  &.info {
    background: var(--color-info-soft, var(--surface-elevated));
    border-color: var(--color-info-border, var(--border-subtle));
    border-left-color: var(--color-accent);
  }
  &.warn {
    border-left-color: var(--color-warning);
  }
  &.crit {
    border-left-color: var(--color-danger);
  }
}
.is-recovered-copy {
  flex-shrink: 0;
}
.msg {
  font-size: 13px;
  flex: 1;
}
.is-recovered-copy .msg {
  flex: 1 1 220px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.is-recovered-copy .msg div {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-secondary);
}
.controls {
  display: flex;
  flex-direction: column;
  justify-content: center;
  & > div {
    display: flex;
    flex-direction: row;
  }
  & .inline-button:not(:last-child) {
    margin-right: 3px;
  }
  & .inline-button {
    display: flex;
    justify-content: center;
    align-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    background: transparent;
    font-size: 12px;
    cursor: pointer;
    color: var(--icon-secondary);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    transition: background-color var(--motion-fast), border-color var(--motion-fast), color var(--motion-fast);
  }
  & .inline-button:hover {
    background: var(--surface-hover);
    border-color: var(--border-default);
    color: var(--icon-primary);
  }
  & .action-buttons {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  & .notification-action-btn {
    padding: 4px 10px;
    font-size: 12px;
    line-height: 1.2;
    cursor: pointer;
    color: var(--text-primary);
    background: var(--surface-subtle, transparent);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    white-space: nowrap;
    transition: background-color var(--motion-fast), border-color var(--motion-fast);
  }
  & .notification-action-btn:hover {
    background: var(--surface-hover);
    border-color: var(--border-default);
  }
  & .notification-action-btn.is-primary {
    color: var(--text-on-accent, #ffffff);
    background: var(--color-accent-solid);
    border-color: var(--color-accent-solid);
  }
  & .notification-action-btn.is-primary:hover {
    background: var(--color-accent-solid-hover);
    border-color: var(--color-accent-solid-hover);
  }
}
</style>
