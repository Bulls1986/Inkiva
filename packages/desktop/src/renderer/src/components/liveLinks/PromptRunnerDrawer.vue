<template>
  <aside
    class="prompt-runner-drawer"
    data-testid="prompt-runner-drawer"
    role="complementary"
    :aria-label="t('liveLinks.promptRunner.title')"
  >
    <header class="pr-head">
      <div class="pr-title-wrap">
        <span
          class="pr-glyph"
          aria-hidden="true"
        >{x}</span>
        <strong class="pr-title">{{ t('liveLinks.promptRunner.title') }}</strong>
      </div>
      <div class="pr-head-actions">
        <span class="pr-pill is-success">{{ t('liveLinks.promptRunner.offlineBadge') }}</span>
        <button
          type="button"
          class="pr-icon-btn"
          data-testid="prompt-runner-close-btn"
          :title="t('liveLinks.common.close')"
          :aria-label="t('liveLinks.common.close')"
          @click="liveStore.closePromptRunner()"
        >
          ×
        </button>
      </div>
    </header>

    <div
      v-if="isEncrypted"
      class="pr-guard-banner"
      data-testid="prompt-runner-encrypted-guard"
    >
      {{ t('liveLinks.guards.encryptedBlocked') }}
    </div>

    <div
      v-else
      class="pr-body"
    >
      <div
        v-if="variables.length === 0"
        class="pr-empty"
        data-testid="prompt-runner-empty"
      >
        {{ t('liveLinks.promptRunner.noVariables') }}
      </div>

      <div
        v-for="item in variables"
        :key="item.name"
        class="pr-field"
      >
        <div class="pr-label-row">
          <label
            class="pr-var-name"
            :for="`pr-input-${item.name}`"
          >
            {{ formatVarToken(item.name) }}
          </label>
          <span
            v-if="item.isBlockRef"
            class="pr-block-badge"
          >
            {{ t('liveLinks.promptRunner.blockRefBadge') }}
          </span>
        </div>
        <input
          :id="`pr-input-${item.name}`"
          type="text"
          class="pr-input"
          :value="currentFieldValue(item.name, item.defaultValue, item.blockId)"
          :placeholder="item.defaultValue || ''"
          :data-testid="`prompt-var-input-${item.name}`"
          @input="onVarInput(item.name, $event)"
        >
      </div>

      <div class="pr-preview-head">
        <span class="pr-section-label">{{ t('liveLinks.promptRunner.previewLabel') }}</span>
        <span
          class="pr-token-chip tabular-nums"
          data-testid="prompt-runner-tokens"
        >
          {{ t('liveLinks.promptRunner.tokensCount', { count: renderResult.estimatedTokens }) }}
        </span>
      </div>

      <pre
        class="pr-preview-box"
        data-testid="prompt-runner-preview"
      >{{ effectiveText }}</pre>

      <div class="pr-diet-card">
        <label class="pr-diet-row">
          <span>{{ t('liveLinks.promptRunner.tokenDietToggle') }}</span>
          <input
            type="checkbox"
            :checked="tokenDietEnabled"
            data-testid="prompt-runner-diet-toggle"
            @change="onDietToggle"
          >
        </label>
        <span
          v-if="tokenDietResult && tokenDietEnabled"
          class="pr-pill is-success tabular-nums"
          data-testid="prompt-runner-diet-badge"
        >
          {{
            t('liveLinks.promptRunner.tokenDietSaved', {
              saved: tokenDietResult.savedTokens,
              percent: tokenDietResult.savedPercent
            })
          }}
        </span>
      </div>
    </div>

    <footer
      v-if="!isEncrypted"
      class="pr-foot"
    >
      <button
        type="button"
        class="pr-btn is-primary"
        :disabled="!effectiveText"
        data-testid="prompt-runner-send-btn"
        @click="handleSendToTerminal"
      >
        {{ t('liveLinks.promptRunner.sendToTerminal') }}
      </button>
      <button
        type="button"
        class="pr-btn"
        :disabled="!effectiveText"
        data-testid="prompt-runner-copy-btn"
        @click="handleCopyClean"
      >
        {{ copied ? t('liveLinks.common.copied') : t('liveLinks.promptRunner.cleanCopy') }}
      </button>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useLiveLinksStore } from '@/store/liveLinks'

const { t } = useI18n()
const liveStore = useLiveLinksStore()
const {
  isEncrypted,
  promptVariables: variables,
  promptVarValues,
  promptRenderResult: renderResult,
  promptTokenDietResult: tokenDietResult,
  tokenDietEnabled,
  effectivePromptText: effectiveText,
  availableBlockOutputs
} = storeToRefs(liveStore)

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined

const formatVarToken = (name: string): string => `{{${name}}}`

const currentFieldValue = (
  name: string,
  defaultValue?: string,
  blockId?: string
): string => {
  if (Object.hasOwn(promptVarValues.value, name)) {
    return promptVarValues.value[name] ?? ''
  }
  if (blockId && Object.hasOwn(availableBlockOutputs.value, blockId)) {
    return availableBlockOutputs.value[blockId] ?? ''
  }
  return defaultValue ?? ''
}

const onVarInput = (name: string, event: Event): void => {
  const target = event.target as HTMLInputElement | null
  liveStore.setPromptVar(name, target?.value ?? '')
}

const onDietToggle = (event: Event): void => {
  const target = event.target as HTMLInputElement | null
  liveStore.setTokenDietEnabled(Boolean(target?.checked))
}

const handleCopyClean = async (): Promise<void> => {
  await liveStore.copyRenderedPrompt()
  copied.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copied.value = false
  }, 1800)
}

const handleSendToTerminal = async (): Promise<void> => {
  await liveStore.sendPromptToTerminal()
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    liveStore.closePromptRunner()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, false)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<style scoped>
.prompt-runner-drawer {
  position: fixed;
  top: var(--title-bar-height, 32px);
  right: 0;
  bottom: var(--status-bar-height, 26px);
  z-index: var(--z-floating);
  width: min(330px, calc(100vw - 24px));
  background: var(--surface-chrome);
  border-left: 1px solid var(--border-subtle);
  box-shadow: var(--elevation-floating);
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-size: 12px;
}

.pr-head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pr-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pr-glyph {
  font-family: var(--font-family-mono);
  font-size: 11px;
  color: var(--color-accent-text);
  font-weight: 600;
}

.pr-title {
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pr-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pr-pill {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  font-size: 10px;
  font-weight: 600;
}

.pr-pill.is-success {
  background: var(--color-success-soft);
  color: var(--color-success-text);
}

.pr-icon-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
}

.pr-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.pr-guard-banner {
  margin: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  border: 1px solid var(--color-warning);
  color: var(--color-warning-text);
}

.pr-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pr-empty {
  padding: 16px 10px;
  text-align: center;
  color: var(--text-tertiary);
  border: 1px dashed var(--border-subtle);
  border-radius: var(--radius-md);
}

.pr-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pr-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pr-var-name {
  font-family: var(--font-family-mono);
  font-size: 11px;
  color: var(--color-accent-text);
}

.pr-block-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-text);
}

.pr-input {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
}

.pr-input:focus-visible {
  outline: none;
  border-color: var(--border-focus);
}

.pr-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 2px;
}

.pr-section-label {
  font-size: 11px;
  color: var(--text-secondary);
}

.pr-token-chip {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--surface-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
}

.pr-preview-box {
  margin: 0;
  padding: 8px 10px;
  min-height: 92px;
  max-height: 210px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  font-family: var(--font-family-ui);
  font-size: 12px;
  line-height: 1.5;
}

.pr-diet-card {
  padding: 8px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--surface-elevated);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pr-diet-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
}

.pr-foot {
  padding: 10px 12px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pr-btn {
  width: 100%;
  height: 30px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.pr-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.pr-btn.is-primary {
  background: var(--color-accent-solid);
  border-color: var(--color-accent-solid);
  color: var(--capsule-text, #ffffff);
}

.pr-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
