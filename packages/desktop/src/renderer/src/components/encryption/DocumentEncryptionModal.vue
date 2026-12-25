<template>
  <InkModal
    :open="true"
    size="sm"
    :close-aria-label="t('dialog.cancel')"
    data-testid="document-encryption-modal"
    @close="handleCloseOrCancel"
  >
    <template #header="{ titleId }">
      <div class="enc-modal__head">
        <div class="enc-modal__title-row">
          <el-icon
            :size="16"
            class="enc-modal__lock-icon"
          >
            <Lock />
          </el-icon>
          <h2
            :id="titleId"
            class="enc-modal__title"
          >
            {{ modalTitle }}
          </h2>
        </div>
        <span
          v-if="filename"
          class="enc-modal__file-pill"
          :title="filename"
        >
          {{ filename }}
        </span>
      </div>
    </template>

    <div class="enc-modal-content">
      <div
        v-if="mode !== 'unlock'"
        class="enc-modal__alert"
        role="alert"
        data-testid="encryption-irreversible-alert"
      >
        {{ t('encryption.warningIrreversible') }}
      </div>
      <p
        v-if="mode !== 'decrypt' && preferencesStore.hotExitEnabled === true"
        class="enc-modal__hot-exit-note"
        data-testid="encryption-hot-exit-note"
      >
        {{ hotExitNoticeText }}
      </p>

      <form
        id="document-encryption-form"
        class="enc-modal__body"
        @submit.prevent="handleSubmit"
      >
        <div
          v-if="mode === 'unlock'"
          class="enc-field"
        >
          <label
            class="enc-field__label"
            for="enc-unlock-pw"
          >
            {{ t('encryption.passwordLabel') }}
          </label>
          <div class="enc-input-wrap">
            <input
              id="enc-unlock-pw"
              ref="unlockInputRef"
              v-model="unlockPassword"
              :type="showUnlockPw ? 'text' : 'password'"
              class="enc-input"
              autofocus
              autocomplete="current-password"
              :placeholder="t('encryption.passwordPlaceholder')"
              data-testid="encryption-unlock-input"
            >
            <button
              type="button"
              class="enc-eye-btn"
              :aria-label="t('encryption.togglePasswordVisibility')"
              @click="showUnlockPw = !showUnlockPw"
            >
              <el-icon :size="14">
                <Hide v-if="showUnlockPw" />
                <View v-else />
              </el-icon>
            </button>
          </div>
          <p
            v-if="errorMessage"
            class="enc-error"
            role="alert"
            data-testid="encryption-error-msg"
          >
            {{ errorMessage }}
          </p>
          <p class="enc-unlock-hint">
            {{ t('encryption.unlockHint') }}
          </p>
        </div>

        <template v-else>
          <div
            v-if="mode === 'change' || mode === 'decrypt'"
            class="enc-field"
          >
            <label
              class="enc-field__label"
              for="enc-current-pw"
            >
              {{ t('encryption.currentPasswordLabel') }}
            </label>
            <div class="enc-input-wrap">
              <input
                id="enc-current-pw"
                ref="currentInputRef"
                v-model="currentPassword"
                :type="showCurrentPw ? 'text' : 'password'"
                class="enc-input"
                autofocus
                autocomplete="current-password"
                :placeholder="t('encryption.currentPasswordPlaceholder')"
                data-testid="encryption-current-input"
              >
              <button
                type="button"
                class="enc-eye-btn"
                :aria-label="t('encryption.togglePasswordVisibility')"
                @click="showCurrentPw = !showCurrentPw"
              >
                <el-icon :size="14">
                  <Hide v-if="showCurrentPw" />
                  <View v-else />
                </el-icon>
              </button>
            </div>
          </div>

          <template v-if="mode === 'encrypt' || mode === 'change'">
            <div class="enc-field">
              <label
                class="enc-field__label"
                for="enc-new-pw"
              >
                {{ t('encryption.newPasswordLabel') }}
              </label>
              <div class="enc-input-wrap">
                <input
                  id="enc-new-pw"
                  ref="newInputRef"
                  v-model="newPassword"
                  :type="showNewPw ? 'text' : 'password'"
                  class="enc-input"
                  :autofocus="mode === 'encrypt'"
                  autocomplete="new-password"
                  :placeholder="t('encryption.newPasswordPlaceholder')"
                  data-testid="encryption-new-input"
                >
                <button
                  type="button"
                  class="enc-eye-btn"
                  :aria-label="t('encryption.togglePasswordVisibility')"
                  @click="showNewPw = !showNewPw"
                >
                  <el-icon :size="14">
                    <Hide v-if="showNewPw" />
                    <View v-else />
                  </el-icon>
                </button>
              </div>
              <div class="enc-strength-row">
                <div
                  class="enc-strength-track"
                  aria-hidden="true"
                >
                  <div
                    class="enc-strength-bar"
                    :class="`is-${strengthLevel}`"
                  />
                </div>
                <span class="enc-strength-text">{{ strengthLabel }}</span>
              </div>
            </div>

            <div class="enc-field">
              <label
                class="enc-field__label"
                for="enc-confirm-pw"
              >
                {{ t('encryption.confirmPasswordLabel') }}
              </label>
              <div class="enc-input-wrap">
                <input
                  id="enc-confirm-pw"
                  v-model="confirmPassword"
                  :type="showConfirmPw ? 'text' : 'password'"
                  class="enc-input"
                  autocomplete="new-password"
                  :placeholder="t('encryption.confirmPasswordPlaceholder')"
                  data-testid="encryption-confirm-input"
                >
                <button
                  type="button"
                  class="enc-eye-btn"
                  :aria-label="t('encryption.togglePasswordVisibility')"
                  @click="showConfirmPw = !showConfirmPw"
                >
                  <el-icon :size="14">
                    <Hide v-if="showConfirmPw" />
                    <View v-else />
                  </el-icon>
                </button>
              </div>
            </div>
          </template>

          <p
            v-if="validationMessage"
            class="enc-error"
            role="alert"
            data-testid="encryption-error-msg"
          >
            {{ validationMessage }}
          </p>
        </template>
      </form>
    </div>

    <template #footer>
      <div class="enc-modal__foot">
        <button
          type="button"
          class="enc-btn enc-btn--ghost"
          data-testid="encryption-cancel-btn"
          @click="handleSecondaryAction"
        >
          {{ mode === 'unlock' ? t('encryption.closeTab') : t('dialog.cancel') }}
        </button>
        <button
          type="submit"
          form="document-encryption-form"
          class="enc-btn"
          :class="mode === 'decrypt' ? 'enc-btn--danger' : 'enc-btn--primary'"
          :disabled="submitting || !canSubmit"
          data-testid="encryption-submit-btn"
        >
          {{ submitLabel }}
        </button>
      </div>
    </template>
  </InkModal>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Hide, Lock, View } from '@element-plus/icons-vue'
import { evaluatePasswordStrength } from '@shared/encryption/documentEncryptionFormat'
import InkModal from '@/components/common/InkModal.vue'
import { usePreferencesStore } from '@/store/preferences'

export type EncryptionModalMode = 'encrypt' | 'change' | 'decrypt' | 'unlock'

const props = defineProps<{
  mode: EncryptionModalMode
  filename: string
  submitting?: boolean
  serverError?: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'close-tab'): void
  (e: 'submit', payload: {
    mode: EncryptionModalMode
    password?: string
    currentPassword?: string
    newPassword?: string
  }): void
}>()

const { t, te, locale } = useI18n()
const preferencesStore = usePreferencesStore()

const hotExitNoticeText = computed(() => {
  if (te('encryption.hotExitNotice')) return t('encryption.hotExitNotice')
  return String(locale.value).toLowerCase().startsWith('zh')
    ? '加密文档不参与热退出自动保留，退出前需手动保存。'
    : 'Encrypted documents are excluded from Hot Exit and must be saved manually before quitting.'
})

const unlockInputRef = ref<HTMLInputElement | null>(null)
const currentInputRef = ref<HTMLInputElement | null>(null)
const newInputRef = ref<HTMLInputElement | null>(null)

const unlockPassword = ref('')
const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')

const showUnlockPw = ref(false)
const showCurrentPw = ref(false)
const showNewPw = ref(false)
const showConfirmPw = ref(false)

const modalTitle = computed(() => {
  switch (props.mode) {
    case 'unlock': return t('encryption.unlockTitle')
    case 'change': return t('encryption.changeTitle')
    case 'decrypt': return t('encryption.decryptTitle')
    default: return t('encryption.encryptTitle')
  }
})

const strengthLevel = computed(() => evaluatePasswordStrength(newPassword.value))

const strengthLabel = computed(() => {
  if (!newPassword.value) return ''
  return t(`encryption.strength.${strengthLevel.value}`)
})

const mismatchError = computed(() => {
  if (props.mode !== 'encrypt' && props.mode !== 'change') return ''
  if (confirmPassword.value && newPassword.value !== confirmPassword.value) {
    return t('encryption.passwordMismatch')
  }
  return ''
})

const errorMessage = computed(() => props.serverError || '')
const validationMessage = computed(() => props.serverError || mismatchError.value)

const canSubmit = computed(() => {
  if (props.mode === 'unlock') {
    return unlockPassword.value.length > 0
  }
  if (props.mode === 'decrypt') {
    return currentPassword.value.length > 0
  }
  if (props.mode === 'change') {
    return (
      currentPassword.value.length > 0 &&
      newPassword.value.length > 0 &&
      newPassword.value === confirmPassword.value
    )
  }
  return newPassword.value.length > 0 && newPassword.value === confirmPassword.value
})

const submitLabel = computed(() => {
  switch (props.mode) {
    case 'unlock': return t('encryption.unlockSubmit')
    case 'change': return t('encryption.changeSubmit')
    case 'decrypt': return t('encryption.decryptSubmit')
    default: return t('encryption.encryptSubmit')
  }
})

const focusPrimaryInput = async (): Promise<void> => {
  await nextTick()
  if (props.mode === 'unlock') {
    unlockInputRef.value?.focus()
  } else if (props.mode === 'change' || props.mode === 'decrypt') {
    currentInputRef.value?.focus()
  } else {
    newInputRef.value?.focus()
  }
}

onMounted(() => {
  focusPrimaryInput().catch(() => undefined)
})

const handleCloseOrCancel = (): void => {
  emit('close')
}

const handleSecondaryAction = (): void => {
  if (props.mode === 'unlock') {
    emit('close-tab')
    return
  }
  emit('close')
}

const handleSubmit = (): void => {
  if (!canSubmit.value || props.submitting) return
  if (props.mode === 'unlock') {
    emit('submit', { mode: 'unlock', password: unlockPassword.value })
    return
  }
  if (props.mode === 'decrypt') {
    emit('submit', { mode: 'decrypt', currentPassword: currentPassword.value })
    return
  }
  if (props.mode === 'change') {
    emit('submit', {
      mode: 'change',
      currentPassword: currentPassword.value,
      newPassword: newPassword.value
    })
    return
  }
  emit('submit', { mode: 'encrypt', newPassword: newPassword.value })
}

defineExpose({
  focusPrimaryInput
})
</script>

<style scoped>
.enc-modal-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.enc-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.enc-modal__title-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.enc-modal__lock-icon {
  color: var(--color-important-text);
  flex-shrink: 0;
}

.enc-modal__title {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
}

.enc-modal__file-pill {
  max-width: 170px;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-chrome);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-size: var(--font-size-metadata);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.enc-modal__alert {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--color-warning-soft);
  color: var(--color-warning-text);
  font-size: var(--font-size-metadata);
  line-height: var(--line-height-ui);
}

.enc-modal__hot-exit-note {
  margin: 0;
  font-size: var(--font-size-metadata);
  line-height: var(--line-height-ui);
  color: var(--text-secondary);
}

.enc-modal__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.enc-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.enc-field__label {
  font-size: var(--font-size-metadata);
  font-weight: var(--font-weight-medium);
  color: var(--text-secondary);
}

.enc-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.enc-input {
  width: 100%;
  height: var(--control-height-md);
  padding: 0 32px 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--surface-editor);
  color: var(--text-primary);
  font-size: var(--font-size-secondary);
}

.enc-input:focus-visible,
.enc-eye-btn:focus-visible,
.enc-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.enc-input:focus-visible {
  border-color: var(--border-focus);
}

.enc-eye-btn {
  position: absolute;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  cursor: pointer;
}

.enc-eye-btn:hover {
  background: var(--surface-hover);
  color: var(--icon-primary);
}

.enc-strength-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 2px;
}

.enc-strength-track {
  flex: 1;
  height: 3px;
  border-radius: 99px;
  background: var(--border-subtle);
  overflow: hidden;
}

.enc-strength-bar {
  height: 100%;
  border-radius: 99px;
  transition: width var(--motion-fast) ease, background var(--motion-fast) ease;
}

.enc-strength-bar.is-weak {
  width: 33%;
  background: var(--color-danger);
}

.enc-strength-bar.is-medium {
  width: 66%;
  background: var(--color-warning);
}

.enc-strength-bar.is-strong {
  width: 100%;
  background: var(--color-success);
}

.enc-strength-text {
  font-size: var(--font-size-metadata);
  color: var(--text-tertiary);
  min-width: 28px;
  text-align: right;
}

.enc-error {
  margin: 0;
  font-size: var(--font-size-metadata);
  color: var(--color-danger-text);
}

.enc-unlock-hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
}

.enc-modal__foot {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.enc-btn {
  height: var(--control-height-sm);
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  font-size: var(--font-size-secondary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.enc-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.enc-btn--ghost {
  background: transparent;
  color: var(--text-secondary);
}

.enc-btn--ghost:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.enc-btn--primary {
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
}

.enc-btn--primary:hover:not(:disabled) {
  background: var(--color-accent-solid-hover);
}

.enc-btn--danger {
  background: var(--color-danger-solid);
  color: var(--text-on-accent);
}
</style>
