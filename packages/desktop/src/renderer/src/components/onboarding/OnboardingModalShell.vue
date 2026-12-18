<template>
  <div
    class="onboarding-modal-backdrop"
    :data-testid="testId"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    @click.self="emit('close')"
  >
    <div
      class="onboarding-modal-card"
      :style="{ width }"
    >
      <header class="om-head">
        <div>
          <h2>{{ title }}</h2>
          <p>{{ subtitle }}</p>
        </div>
        <button
          type="button"
          class="om-close"
          :data-testid="closeTestId"
          :aria-label="closeLabel"
          @click="emit('close')"
        >
          ×
        </button>
      </header>
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

defineProps<{
  testId: string
  closeTestId: string
  title: string
  subtitle: string
  closeLabel: string
  width?: string
}>()

const emit = defineEmits<{ close: [] }>()

function onKeydown (e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<style scoped>
.onboarding-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 60);
  background: var(--surface-scrim, rgb(15 23 42 / 35%));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.onboarding-modal-card {
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: 18px 20px;
  border-radius: var(--radius-lg, 10px);
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
}
.om-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 14px;
}
.om-head h2 {
  margin: 0 0 2px;
  font-size: 16px;
}
.om-head p {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}
.om-close {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 18px;
  cursor: pointer;
}
</style>
