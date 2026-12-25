<template>
  <section
    class="locked-doc-placeholder"
    data-testid="locked-document-placeholder"
    :aria-label="t('encryption.lockedPlaceholderTitle')"
  >
    <div class="locked-doc-card">
      <div class="locked-doc-icon" aria-hidden="true">
        <el-icon :size="32">
          <Lock />
        </el-icon>
      </div>
      <h2 class="locked-doc-filename">{{ filename }}</h2>
      <p class="locked-doc-desc">{{ t('encryption.lockedPlaceholderBody') }}</p>
      <button
        type="button"
        class="locked-doc-unlock-btn"
        data-testid="locked-document-unlock-btn"
        @click="$emit('unlock')"
      >
        {{ t('encryption.unlockNowButton') }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Lock } from '@element-plus/icons-vue'

defineProps<{
  filename: string
}>()

defineEmits<{
  (e: 'unlock'): void
}>()

const { t } = useI18n()
</script>

<style scoped>
.locked-doc-placeholder {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  min-height: 100%;
  padding: var(--space-6);
  background: var(--surface-editor);
}

.locked-doc-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  max-width: 340px;
  gap: var(--space-2);
}

.locked-doc-icon {
  color: var(--icon-secondary);
  margin-bottom: var(--space-1);
}

.locked-doc-filename {
  margin: 0;
  font-size: var(--font-size-section);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
  word-break: break-word;
}

.locked-doc-desc {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-secondary);
  color: var(--text-secondary);
  line-height: var(--line-height-ui);
}

.locked-doc-unlock-btn {
  height: var(--control-height-md);
  padding: 0 var(--space-4);
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-accent-solid);
  color: var(--text-on-accent);
  font-size: var(--font-size-secondary);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.locked-doc-unlock-btn:hover {
  background: var(--color-accent-solid-hover);
}

.locked-doc-unlock-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
</style>
