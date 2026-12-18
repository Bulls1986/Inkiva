<template>
  <el-dialog
    :model-value="true"
    width="min(560px, calc(100vw - 32px))"
    class="publish-copy-dialog"
    data-testid="publish-copy-dialog"
    @close="publishCopyStore.closeDialog()"
  >
    <template #header>
      <div class="pcd-header">
        <span class="pcd-title">{{ t('publishCopy.dialogTitle') }}</span>
        <span
          class="pcd-offline-badge"
          data-testid="publish-copy-offline-badge"
        >
          {{ t('publishCopy.offlineZeroNetworkBadge') }}
        </span>
      </div>
    </template>

    <div class="pcd-body">
      <p class="pcd-subtitle">
        {{ t('publishCopy.richCopySubtitle') }}
      </p>

      <div
        class="pcd-presets-grid"
        role="radiogroup"
        :aria-label="t('publishCopy.platformLabel')"
      >
        <button
          v-for="preset in presets"
          :key="preset.id"
          type="button"
          class="pcd-preset-btn"
          :class="{ 'is-active': selectedRichPlatform === preset.id }"
          :disabled="copyingRich || docBlocked"
          :data-testid="`publish-copy-preset-${preset.id}`"
          @click="handleCopyPreset(preset.id)"
        >
          <span
            class="pcd-preset-dot"
            :style="{ backgroundColor: preset.accent }"
            aria-hidden="true"
          />
          <span class="pcd-preset-name">{{ preset.label }}</span>
        </button>
      </div>

      <div
        v-if="docBlocked"
        class="pcd-banner is-warning"
        role="alert"
        data-testid="publish-copy-empty-warning"
      >
        {{
          activeDocumentMeta.isLockedEncrypted
            ? t('publishCopy.encryptedLockedHint')
            : t('publishCopy.emptyDocHint')
        }}
      </div>

      <div
        v-else-if="lastCopyStatus?.ok"
        class="pcd-banner is-success"
        role="status"
        data-testid="publish-copy-success"
      >
        {{ t('publishCopy.copySuccess', { platform: platformLabel(lastCopyStatus.platform) }) }}
      </div>

      <div
        v-else-if="lastCopyStatus && !lastCopyStatus.ok"
        class="pcd-banner is-danger"
        role="alert"
        data-testid="publish-copy-error"
      >
        {{ lastCopyStatus.error }}
      </div>

      <div
        v-if="blogPluginEnabled && isOfflineMode"
        class="pcd-banner is-warning"
        role="alert"
        data-testid="publish-copy-offline-warning"
      >
        {{ t('publishCopy.offlineModeBlocked') }}
      </div>

      <section
        class="pcd-draft-section"
        data-testid="publish-copy-draft-section"
      >
        <div class="pcd-draft-meta">
          <span class="pcd-draft-title">{{ t('publishCopy.blogDraftTitle') }}</span>
          <span class="pcd-draft-note">
            {{
              blogPluginEnabled
                ? t('publishCopy.blogDraftReadySummary', { platform: blogPlatformLabel })
                : t('publishCopy.blogPluginDisabledHint')
            }}
          </span>
        </div>

        <button
          v-if="blogPluginEnabled"
          type="button"
          class="pcd-btn is-secondary"
          :disabled="docBlocked || isOfflineMode"
          data-testid="publish-copy-open-draft-btn"
          @click="openDraftModal"
        >
          {{ t('publishCopy.openDraftDialogButton') }}
        </button>
        <button
          v-else
          type="button"
          class="pcd-btn is-ghost"
          data-testid="publish-copy-open-plugin-settings"
          @click="openPluginSettings"
        >
          {{ t('publishCopy.configurePluginInSettings') }}
        </button>
      </section>
    </div>

    <template #footer>
      <div class="pcd-footer">
        <div class="pcd-footer-actions">
          <button
            type="button"
            class="pcd-btn is-ghost"
            @click="publishCopyStore.closeDialog()"
          >
            {{ t('publishCopy.close') }}
          </button>
          <button
            type="button"
            class="pcd-btn is-primary"
            :disabled="copyingRich || docBlocked"
            data-testid="publish-copy-primary-btn"
            @click="handleCopyPreset(selectedRichPlatform)"
          >
            {{ t('publishCopy.copyRichButton') }}
          </button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import type { RichTextCopyPlatform } from '@shared/types/publishCopy'
import { usePublishCopyStore } from '@/store/publishCopy'

const { t } = useI18n()
const publishCopyStore = usePublishCopyStore()
const {
  selectedRichPlatform,
  copyingRich,
  lastCopyStatus,
  blogPluginEnabled,
  blogPlatform,
  isOfflineMode,
  activeDocumentMeta
} = storeToRefs(publishCopyStore)

const presets = computed(() => [
  { id: 'wechat' as const, label: t('publishCopy.platforms.wechat'), accent: '#07c160' },
  { id: 'zhihu' as const, label: t('publishCopy.platforms.zhihu'), accent: '#056de8' },
  { id: 'juejin' as const, label: t('publishCopy.platforms.juejin'), accent: '#1e80ff' },
  { id: 'medium' as const, label: t('publishCopy.platforms.medium'), accent: '#1a8917' },
  { id: 'substack' as const, label: t('publishCopy.platforms.substack'), accent: '#ff6719' }
])

const docBlocked = computed(
  () =>
    !activeDocumentMeta.value.hasDocument ||
    activeDocumentMeta.value.isLockedEncrypted ||
    activeDocumentMeta.value.isEmpty
)

const blogPlatformLabel = computed(() => {
  switch (blogPlatform.value) {
    case 'ghost':
      return 'Ghost'
    case 'hashnode':
      return 'Hashnode'
    case 'github-gist':
      return 'GitHub Gist'
    default:
      return 'Dev.to'
  }
})

function platformLabel (platform?: RichTextCopyPlatform): string {
  if (!platform) return ''
  return t(`publishCopy.platforms.${platform}`)
}

async function handleCopyPreset (platform: RichTextCopyPlatform): Promise<void> {
  await publishCopyStore.copyRichTextForPlatform(platform)
}

function openDraftModal (): void {
  publishCopyStore.closeDialog()
  publishCopyStore.openDraftConfirmDialog()
}

function openPluginSettings (): void {
  publishCopyStore.closeDialog()
  window.electron?.commands?.openSettings?.()
}
</script>

<style scoped>
.pcd-header {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pcd-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.pcd-offline-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-success-soft);
  color: var(--color-success-text);
  font-size: 11px;
  font-weight: 600;
}

.pcd-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pcd-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.pcd-presets-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}

.pcd-preset-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--motion-fast), border-color var(--motion-fast);
}

.pcd-preset-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-default);
}

.pcd-preset-btn.is-active {
  background: var(--color-accent-selected);
  border-color: var(--color-accent);
  box-shadow: 0 0 0 1px var(--color-accent) inset;
  color: var(--color-accent-text);
  font-weight: 600;
}

.pcd-preset-btn:disabled {
  background: var(--surface-disabled, var(--surface-subtle));
  border-color: var(--border-subtle);
  color: var(--text-disabled);
  opacity: 0.72;
  cursor: not-allowed;
}

.pcd-preset-btn:disabled .pcd-preset-dot {
  opacity: 0.45;
}

.pcd-preset-btn:focus-visible,
.pcd-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.pcd-preset-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pcd-banner {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  line-height: 1.5;
}

.pcd-banner.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.pcd-banner.is-warning {
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
}

.pcd-banner.is-danger {
  background: var(--color-danger-soft);
  color: var(--color-danger-text);
}

.pcd-draft-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
}

.pcd-draft-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.pcd-draft-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.pcd-draft-note {
  font-size: 11px;
  color: var(--text-tertiary);
}

.pcd-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}

.pcd-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pcd-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.pcd-btn.is-ghost {
  background: transparent;
  color: var(--text-secondary);
}

.pcd-btn.is-secondary {
  background: var(--surface-elevated);
  color: var(--text-primary);
}

.pcd-btn.is-primary {
  border-color: var(--color-accent-solid);
  background: var(--color-accent-solid);
  color: var(--capsule-text, #ffffff);
}

.pcd-btn:disabled {
  background: var(--surface-disabled, var(--surface-subtle));
  border-color: var(--border-subtle);
  color: var(--text-disabled);
  opacity: 0.72;
  cursor: not-allowed;
}
</style>
