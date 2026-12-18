<template>
  <section
    class="recent-files-projects"
    data-testid="welcome-surface"
    aria-labelledby="welcome-title"
  >
    <div class="welcome-surface">
      <div
        class="welcome-brand"
        aria-label="Inkiva"
      >
        <svg
          class="welcome-logo"
          width="44"
          height="44"
          viewBox="0 0 1024 1024"
          role="img"
          aria-labelledby="welcome-logo-title welcome-logo-desc"
        >
          <title id="welcome-logo-title">Inkiva</title>
          <desc id="welcome-logo-desc">Two ink panels open around a clear central shape.</desc>
          <defs>
            <linearGradient
              id="welcome-inkiva-ink"
              x1="196"
              y1="512"
              x2="512"
              y2="512"
              gradientUnits="userSpaceOnUse"
            >
              <stop
                offset="0"
                stop-color="#111419"
              />
              <stop
                offset="1"
                stop-color="#454A53"
              />
            </linearGradient>
            <linearGradient
              id="welcome-inkiva-blue"
              x1="512"
              y1="430"
              x2="830"
              y2="650"
              gradientUnits="userSpaceOnUse"
            >
              <stop
                offset="0"
                stop-color="#6A98FF"
              />
              <stop
                offset="1"
                stop-color="#2859D5"
              />
            </linearGradient>
          </defs>
          <rect
            x="32"
            y="32"
            width="960"
            height="960"
            rx="214"
            fill="#FFFFFF"
            stroke="#D9DDE5"
            stroke-width="3"
          />
          <path
            fill="url(#welcome-inkiva-ink)"
            d="M218 250 C204 250 194 261 194 276 L194 748 C194 765 208 776 222 769 L512 638 L512 386 L222 250 Z"
          />
          <path
            fill="url(#welcome-inkiva-blue)"
            d="M806 250 C820 250 830 261 830 276 L830 748 C830 765 816 776 802 769 L512 638 L512 386 L802 250 Z"
          />
          <path
            fill="#FFFFFF"
            d="M512 386 C477 397 456 424 456 459 L456 565 C456 600 477 627 512 638 C547 627 568 600 568 565 L568 459 C568 424 547 397 512 386 Z"
          />
        </svg>
        <span class="welcome-wordmark">Inkiva</span>
      </div>

      <div class="welcome-copy">
        <h1 id="welcome-title">
          {{ t('recent.welcomeTitle') }}
        </h1>
        <p>{{ t('recent.welcomeDescription') }}</p>
      </div>

      <div
        class="welcome-actions"
        :aria-label="t('recent.actions')"
      >
        <el-button
          class="welcome-action welcome-action-primary"
          type="primary"
          data-testid="welcome-new-file"
          @click="newFile"
        >
          <el-icon
            :size="15"
            aria-hidden="true"
          >
            <DocumentAdd />
          </el-icon>
          <span>{{ t('recent.newFile') }}</span>
        </el-button>
        <el-button
          class="welcome-action welcome-action-secondary"
          data-testid="welcome-open-folder"
          @click="openFolder"
        >
          <el-icon
            :size="15"
            aria-hidden="true"
          >
            <FolderOpened />
          </el-icon>
          <span>{{ t('recent.openFolder') }}</span>
        </el-button>
      </div>

      <section
        v-if="visibleRecentItems.length > 0"
        class="recent-documents-panel"
        data-testid="recent-documents-list"
        :aria-label="t('recent.documents')"
      >
        <div class="recent-documents-header">
          <h2>{{ t('recent.documents') }}</h2>
          <button
            type="button"
            class="recent-clear"
            data-testid="recent-clear"
            @click="clearRecent"
          >
            {{ t('recent.clear') }}
          </button>
        </div>

        <ul
          ref="recentListRef"
          class="recent-document-items"
          data-testid="recent-document-items"
        >
          <li
            v-for="(item, index) of visibleRecentItems"
            :key="item.pathname"
            class="recent-document-item"
            data-testid="recent-document-item"
            :data-path="item.pathname"
            :data-kind="item.kind"
            :data-pinned="item.pinned"
            :data-selected="selectedRecentPath === item.pathname"
            @contextmenu.prevent="handleRecentContextMenu($event, item)"
          >
            <button
              type="button"
              class="recent-document-open"
              data-testid="recent-open"
              :aria-label="displayName(item.pathname)"
              :aria-current="selectedRecentPath === item.pathname ? 'true' : undefined"
              @focus="selectRecent(item)"
              @click="openRecent(item)"
              @keydown.enter.prevent.stop="openRecent(item)"
              @keydown.down.prevent="moveSelection(index, 1)"
              @keydown.up.prevent="moveSelection(index, -1)"
            >
              <el-icon
                :size="15"
                aria-hidden="true"
              >
                <FolderOpened v-if="item.kind === 'folder'" />
                <Document v-else />
              </el-icon>
              <span class="recent-document-copy">
                <strong>{{ displayName(item.pathname) }}</strong>
                <small>{{ displayDirectory(item.pathname) }}</small>
              </span>
            </button>
            <div class="recent-document-actions">
              <button
                type="button"
                class="recent-document-action"
                :class="{ 'is-pinned': item.pinned }"
                data-testid="recent-pin"
                :aria-label="t(item.pinned ? 'recent.unpin' : 'recent.pin')"
                @click.stop="recentStore.TOGGLE_PIN(item.pathname)"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5.5 2.5h5" />
                  <path d="M6.2 2.5v3.2L4.5 8h7L9.8 5.7V2.5" />
                  <path d="M8 8v5.5" />
                </svg>
              </button>
              <button
                type="button"
                class="recent-document-action"
                data-testid="recent-remove"
                :aria-label="t('recent.remove')"
                @click.stop="removeRecent(item)"
              >
                <el-icon
                  :size="13"
                  aria-hidden="true"
                >
                  <Close />
                </el-icon>
              </button>
            </div>
          </li>
        </ul>
      </section>

      <div class="welcome-footer-hint">
        <button
          class="welcome-hint-link"
          data-testid="welcome-quick-open"
          type="button"
          :aria-keyshortcuts="quickOpenKey"
          @click="quickOpen"
        >
          <span>{{ t('recent.quickOpen', { shortcut: quickOpenShortcut }) }}</span>
        </button>
        <span
          class="welcome-hint-sep"
          aria-hidden="true"
        >·</span>
        <button
          class="welcome-hint-link"
          data-testid="welcome-open-keybindings"
          type="button"
          @click="openKeybindings"
        >
          <span>{{ t('recent.keybindingsHint') }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useEditorStore } from '@/store/editor'
import { useRecentDocumentsStore, type RecentDocument } from '@/store/recentDocuments'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { isOsx } from '@/util'
import { Close, Document, DocumentAdd, FolderOpened } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import notice from '@/services/notification'
import { showRecentContextMenu } from '../../contextMenu/recent'
import bus from '../../bus'

const MAX_RECENT_VISIBLE = 5

const editorStore = useEditorStore()
const recentStore = useRecentDocumentsStore()
const { t } = useI18n()
const { items: recentItems } = storeToRefs(recentStore)
const selectedRecentPath = ref<string | null>(null)
const recentListRef = ref<HTMLElement | null>(null)

const visibleRecentItems = computed(() => recentItems.value.slice(0, MAX_RECENT_VISIBLE))

const quickOpenShortcut = isOsx ? 'Cmd+P' : 'Ctrl+P'
const quickOpenKey = isOsx ? 'Meta+P' : 'Control+P'

const newFile = (): void => {
  editorStore.NEW_UNTITLED_TAB({})
}

const openFolder = (): void => {
  window.electron.commands.openFolderDialog()
}

const displayName = (pathname: string): string => {
  return window.path.basename(pathname) || pathname
}

const displayDirectory = (pathname: string): string => {
  const dir = window.path.dirname(pathname)
  if (!dir || dir === pathname) return pathname
  const segments = dir.split(/[/\\]/).filter(Boolean)
  if (segments.length <= 2) return dir
  return `…/${segments.slice(-2).join('/')}`
}

const selectRecent = (item: RecentDocument): void => {
  selectedRecentPath.value = item.pathname
}

const moveSelection = (index: number, delta: number): void => {
  const buttons = recentListRef.value?.querySelectorAll<HTMLButtonElement>(
    '[data-testid="recent-open"]'
  )
  if (!buttons?.length) return
  const nextIndex = (index + delta + buttons.length) % buttons.length
  buttons[nextIndex]?.focus()
}

const removeRecent = (item: RecentDocument): void => {
  recentStore.REMOVE(item.pathname)
  if (selectedRecentPath.value === item.pathname) {
    selectedRecentPath.value = null
  }
}

const openRecent = async (item: RecentDocument): Promise<void> => {
  selectRecent(item)

  let available: boolean
  try {
    available = item.kind === 'folder'
      ? await window.fileUtils.isDirectory(item.pathname)
      : await window.fileUtils.isFile(item.pathname)
  } catch {
    available = false
  }

  if (!available) {
    notice.notify({
      title: t('recent.open'),
      type: 'warning',
      time: 10000,
      showConfirm: true,
      message: `${t('store.editor.fileRemovedOnDisk', {
        name: displayName(item.pathname)
      })} ${t('recent.missingAction')}`
    }).then(() => removeRecent(item)).catch(() => {})
    return
  }

  const windowId = window.inkiva?.env?.windowId
  if (typeof windowId !== 'number') return
  if (item.kind === 'folder') {
    window.electron.commands.openFolderByWindowId(windowId, item.pathname)
  } else {
    window.electron.commands.openFileByWindowId(windowId, item.pathname)
  }
}

const handleRecentContextMenu = (event: MouseEvent, item: RecentDocument): void => {
  selectRecent(item)
  showRecentContextMenu(event, item, {
    open: () => {
      openRecent(item).catch(() => {})
    },
    reveal: () => window.electron.shell.showItemInFolder(item.pathname),
    togglePin: () => recentStore.TOGGLE_PIN(item.pathname),
    remove: () => removeRecent(item)
  })
}

const clearRecent = (): void => {
  selectedRecentPath.value = null
  recentStore.CLEAR()
}

const quickOpen = (): void => {
  bus.emit('cmd::execute', 'file.quick-open')
}

const openKeybindings = (): void => {
  window.electron.commands.openSettings('keybindings')
}
</script>

<style scoped>
.recent-files-projects {
  box-sizing: border-box;
  background: var(--surface-editor);
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  padding: var(--space-4) var(--space-6);
  overflow-y: auto;
  color: var(--text-primary);
}

.welcome-surface {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  max-width: 420px;
  text-align: center;
}

.welcome-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  color: var(--text-primary);
  font-size: var(--font-size-title);
  font-weight: var(--font-weight-emphasis);
  letter-spacing: -0.02em;
}

.welcome-logo {
  display: block;
  width: 44px;
  height: 44px;
  flex: none;
}

.welcome-copy {
  margin-top: var(--space-4);
}

.welcome-copy h1 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-section);
  font-weight: var(--font-weight-medium);
  line-height: 1.35;
}

.welcome-copy p {
  margin: var(--space-1) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-ui-md);
  line-height: 1.45;
}

.welcome-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-3);
  margin-top: var(--space-4);
}

.welcome-action {
  min-height: var(--hit-target-md);
  border-radius: var(--radius-md);
  padding: 0 var(--space-4);
  transition: color var(--motion-fast), background-color var(--motion-fast), box-shadow var(--motion-fast);
}

.welcome-action :deep(.el-icon) {
  margin-right: var(--space-1);
}

.welcome-action-primary {
  background-color: var(--color-accent-solid);
  color: var(--text-on-accent);
  border-color: transparent;
}

.welcome-action-primary:hover,
.welcome-action-primary:focus-visible {
  background-color: var(--color-accent-solid-hover);
  color: var(--text-on-accent);
  border-color: transparent;
}

.welcome-action-primary:active {
  background-color: var(--color-accent-solid-active);
  color: var(--text-on-accent);
  border-color: transparent;
}

.welcome-action-primary:focus-visible,
.welcome-action-secondary:focus-visible,
.welcome-hint-link:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.welcome-action-secondary {
  color: var(--text-primary);
  background: var(--surface-editor);
  border: 1px solid var(--border-default);
}

.welcome-action-secondary:hover {
  color: var(--text-primary);
  background: var(--surface-hover);
  border-color: var(--border-default);
}

.recent-documents-panel {
  width: 100%;
  box-sizing: border-box;
  margin-top: var(--space-4);
  padding: var(--space-3) var(--space-3) var(--space-2);
  text-align: left;
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
}

.recent-documents-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 4px;
}

.recent-documents-header h2 {
  margin: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-shortcut);
  font-weight: var(--font-weight-emphasis);
}

.recent-clear,
.recent-document-action {
  appearance: none;
  border: 0;
  border-radius: var(--radius-sm);
  color: var(--text-tertiary);
  background: transparent;
  cursor: pointer;
  font: inherit;
}

.recent-clear {
  padding: 2px 6px;
  font-size: var(--font-size-shortcut);
}

.recent-clear:hover,
.recent-clear:focus-visible,
.recent-document-action:hover,
.recent-document-action:focus-visible {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.recent-document-items {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
}

.recent-document-item {
  display: flex;
  align-items: center;
  min-width: 0;
  border-radius: var(--radius-sm);
  transition: background-color var(--motion-fast) ease;
}

.recent-document-item[data-pinned='true'],
.recent-document-item[data-selected='true'] {
  background: var(--surface-selected);
}

.recent-document-item:hover,
.recent-document-item:focus-within {
  background: var(--surface-hover);
}

.recent-document-open {
  appearance: none;
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  gap: var(--space-2);
  padding: 5px 6px;
  border: 0;
  color: var(--text-primary);
  background: transparent;
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.recent-document-open:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.recent-document-action.is-pinned {
  color: var(--color-accent);
}

.recent-document-copy {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex: 1 1 auto;
  min-width: 0;
  gap: var(--space-2);
}

.recent-document-copy strong,
.recent-document-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-document-copy strong {
  color: var(--text-primary);
  font-size: var(--font-size-secondary);
  font-weight: var(--font-weight-medium);
  flex: 0 1 auto;
}

.recent-document-copy small {
  color: var(--text-tertiary);
  font-size: var(--font-size-shortcut);
  flex: 0 1 auto;
}

.recent-document-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  padding-right: 4px;
  opacity: 0;
  transition: opacity var(--motion-fast) ease;
}

.recent-document-item:hover .recent-document-actions,
.recent-document-item:focus-within .recent-document-actions,
.recent-document-item[data-pinned='true'] .recent-document-actions {
  opacity: 1;
}

.recent-document-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
}

.welcome-footer-hint {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: var(--space-4);
  color: var(--text-tertiary);
  font-size: var(--font-size-shortcut);
}

.welcome-hint-sep {
  color: var(--text-disabled);
  user-select: none;
}

.welcome-hint-link {
  appearance: none;
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  color: var(--text-tertiary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-shortcut);
  transition: color var(--motion-fast), background-color var(--motion-fast), box-shadow var(--motion-fast);
}

.welcome-hint-link:hover {
  color: var(--text-secondary);
  background: var(--surface-hover);
}

@media (max-width: 520px) {
  .recent-files-projects {
    padding-inline: var(--space-4);
  }

  .welcome-actions {
    flex-direction: column;
    width: min(100%, 240px);
  }

  .welcome-action {
    width: 100%;
  }
}
</style>
