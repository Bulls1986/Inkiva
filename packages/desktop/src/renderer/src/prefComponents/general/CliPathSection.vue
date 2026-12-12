<template>
  <compound>
    <template #head>
      <h6 class="title">
        {{ t('preferences.general.cli.title') }}
      </h6>
    </template>
    <template #children>
      <div
        class="cli-path-section"
        data-testid="cli-path-section"
      >
        <div class="cli-status-row">
          <span
            class="cli-status-label"
            :class="statusBadgeClass"
          >{{ statusLabel }}</span>
          <code
            v-if="cliStatus?.targetPath"
            class="cli-target-path"
            data-testid="cli-target-path"
          >{{ cliStatus.targetPath }}</code>
        </div>

        <p
          v-if="cliStatus?.status === 'broken-path' && cliStatus.resolvedTarget"
          class="cli-note cli-note--warning"
          data-testid="cli-broken-path-note"
        >
          {{ t('preferences.general.cli.brokenPathNote', { target: cliStatus.resolvedTarget }) }}
        </p>

        <p
          v-if="cliStatus?.status === 'conflict'"
          class="cli-note cli-note--warning"
          data-testid="cli-conflict-note"
        >
          {{ t('preferences.general.cli.conflictNote', { path: cliStatus.targetPath }) }}
        </p>

        <p
          v-if="cliStatus?.restriction"
          class="cli-note cli-note--warning"
          data-testid="cli-restriction-note"
        >
          {{
            cliStatus.restriction === 'dmg-mounted'
              ? t('preferences.general.cli.dmgMountedNote')
              : t('preferences.general.cli.translocationNote')
          }}
        </p>

        <p
          v-if="isWindows"
          class="cli-note"
          data-testid="cli-windows-note"
        >
          {{ t('preferences.general.cli.windowsUserScopeNote') }}
        </p>

        <div class="cli-actions">
          <el-button
            v-if="showInstallButton"
            size="small"
            type="primary"
            :disabled="busy || Boolean(cliStatus?.restriction)"
            data-testid="cli-install-btn"
            @click="handleInstall"
          >
            {{
              cliStatus?.status === 'broken-path'
                ? t('preferences.general.cli.updateButton')
                : t('preferences.general.cli.installButton')
            }}
          </el-button>
          <el-button
            v-if="showUninstallButton"
            size="small"
            :disabled="busy"
            data-testid="cli-uninstall-btn"
            @click="handleUninstall"
          >
            {{ t('preferences.general.cli.uninstallButton') }}
          </el-button>
        </div>

        <p
          v-if="actionMessage"
          class="cli-note"
          :class="{ 'cli-note--warning': actionError }"
          data-testid="cli-action-message"
        >
          {{ actionMessage }}
        </p>

        <code
          v-if="manualCommand"
          class="cli-manual-command"
          data-testid="cli-manual-command"
        >{{ manualCommand }}</code>
      </div>
    </template>
  </compound>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CliInstallStatus } from '@shared/types/cli'
import Compound from '../common/compound/index.vue'
import { createCliPathController } from './cliPathController'

const { t } = useI18n()

const cliStatus = ref<CliInstallStatus | null>(null)
const busy = ref(false)
const actionMessage = ref('')
const actionError = ref(false)
const manualCommand = ref('')

const controller = createCliPathController(
  () => window.cli,
  (next) => {
    cliStatus.value = next.cliStatus
    busy.value = next.busy
    actionMessage.value = next.actionMessage
    actionError.value = next.actionError
    manualCommand.value = next.manualCommand
  }
)

const isWindows = computed(() => cliStatus.value?.platform === 'win32')

const statusLabel = computed(() => {
  const status = cliStatus.value?.status
  if (status === 'installed') return t('preferences.general.cli.statusInstalled')
  if (status === 'broken-path') return t('preferences.general.cli.statusBrokenPath')
  if (status === 'conflict') return t('preferences.general.cli.statusConflict')
  return t('preferences.general.cli.statusNotInstalled')
})

const statusBadgeClass = computed(() => {
  const status = cliStatus.value?.status
  if (status === 'installed') return 'cli-status-label--installed'
  if (status === 'broken-path' || status === 'conflict') return 'cli-status-label--warning'
  return 'cli-status-label--neutral'
})

const showInstallButton = computed(() => {
  const status = cliStatus.value?.status
  return status !== 'installed' && status !== 'conflict'
})

const showUninstallButton = computed(() => {
  const status = cliStatus.value?.status
  return status === 'installed' || status === 'broken-path'
})

const handleInstall = async (): Promise<void> => {
  await controller.install()
}

const handleUninstall = async (): Promise<void> => {
  await controller.uninstall()
}

onMounted(() => {
  controller.refreshStatus().catch(() => {})
})
</script>

<style scoped>
.cli-path-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cli-status-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.cli-status-label {
  font-size: var(--font-size-ui);
  color: var(--text-primary);
  font-weight: 500;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
}

.cli-status-label--installed {
  color: var(--color-success-text);
  background: var(--color-success-soft);
}

.cli-status-label--warning {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
}

.cli-status-label--neutral {
  color: var(--text-secondary);
  background: var(--surface-chrome);
}

.cli-target-path,
.cli-manual-command {
  font-size: var(--font-size-secondary);
  color: var(--text-secondary);
  background: var(--markdown-surface-code, var(--surface-chrome));
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  word-break: break-all;
  user-select: text;
}

.cli-note {
  margin: 0;
  font-size: var(--font-size-secondary);
  color: var(--text-secondary);
  line-height: 1.5;
}

.cli-note--warning {
  color: var(--color-warning-text);
  background: var(--color-warning-soft);
  padding: 6px 10px;
  border-radius: var(--radius-sm);
}

.cli-actions {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}
</style>
