<template>
  <transition name="fullwindow-drop-fade">
    <div
      v-if="visible"
      class="fullwindow-drop-overlay"
      data-testid="fullwindow-drop-overlay"
      role="status"
      aria-live="polite"
    >
      <div class="drop-safe-frame">
        <div class="drop-guide">
          <div
            class="drop-icon-badge"
            aria-hidden="true"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line
                x1="12"
                y1="18"
                x2="12"
                y2="12"
              />
              <polyline points="9 15 12 12 15 15" />
            </svg>
          </div>
          <div class="drop-title">
            {{ t('import.dropOverlayTitle') }}
          </div>
          <div class="drop-formats">
            .md · .html · .docx · .tex · .wiki
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{
  visible: boolean
}>()

const { t } = useI18n()
</script>

<style scoped>
.fullwindow-drop-overlay,
.fullwindow-drop-overlay * {
  pointer-events: none;
  user-select: none;
}

.fullwindow-drop-overlay {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-modal, 200) + 10);
  box-sizing: border-box;
  padding: var(--space-4, 16px);
  background: color-mix(in srgb, var(--surface-editor) 78%, transparent);
  backdrop-filter: blur(8px) saturate(135%);
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.drop-safe-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  border-radius: 12px;
  border: 1.5px dashed var(--split-dropzone-border);
  background: var(--color-accent-soft);
}

.drop-guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  transform-origin: center;
}

.drop-icon-badge {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--color-accent-selected);
  border: 1px solid var(--color-accent-focus);
  color: var(--color-accent);
}

.drop-title {
  margin-top: 12px;
  font-family: var(--font-family-ui);
  font-size: var(--font-size-section, 16px);
  font-weight: var(--font-weight-emphasis, 600);
  line-height: var(--line-height-ui, 1.4);
  color: var(--text-primary);
}

.drop-formats {
  margin-top: 6px;
  font-family: var(--font-family-ui);
  font-size: var(--font-size-shortcut, 12px);
  letter-spacing: 0.01em;
  color: var(--text-tertiary);
}

.fullwindow-drop-fade-enter-active {
  transition: opacity var(--motion-fast, 120ms) ease-out;
}

.fullwindow-drop-fade-enter-active .drop-guide {
  transition: transform 140ms ease-out;
}

.fullwindow-drop-fade-leave-active {
  transition: opacity 100ms ease-in;
}

.fullwindow-drop-fade-enter-from,
.fullwindow-drop-fade-leave-to {
  opacity: 0;
}

.fullwindow-drop-fade-enter-from .drop-guide {
  transform: scale(0.985);
}

@media (prefers-reduced-motion: reduce) {
  .fullwindow-drop-fade-enter-active .drop-guide {
    transition: none;
  }

  .fullwindow-drop-fade-enter-from .drop-guide {
    transform: none;
  }
}
</style>
