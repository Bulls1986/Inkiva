<template>
  <Teleport to="body">
    <Transition name="ink-modal-fade">
      <div
        v-if="open"
        class="ink-modal-backdrop"
        :class="{ 'is-native-save-hidden': hidden }"
        :style="{ zIndex }"
        @click.self="handleBackdropClick"
      >
        <section
          ref="dialogRef"
          v-bind="$attrs"
          class="ink-modal"
          :class="`ink-modal--${size}`"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="title || $slots.header ? titleId : undefined"
          :aria-label="!title && !$slots.header ? ariaLabel : undefined"
          tabindex="-1"
        >
          <header
            v-if="title || subtitle || showClose || $slots.header"
            class="ink-modal__header"
            :class="{ 'is-empty-header': !title && !subtitle && !$slots.header }"
          >
            <div class="ink-modal__titles">
              <slot
                name="header"
                :title-id="titleId"
              >
                <h2
                  v-if="title"
                  :id="titleId"
                  class="ink-modal__title"
                >
                  {{ title }}
                </h2>
                <p
                  v-if="subtitle"
                  class="ink-modal__subtitle"
                >
                  {{ subtitle }}
                </p>
              </slot>
            </div>
            <button
              v-if="showClose"
              type="button"
              class="ink-modal__close"
              :data-testid="closeTestId"
              :aria-label="closeAriaLabel"
              @click="requestClose"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </header>

          <div
            class="ink-modal__body"
            :class="{ 'ink-modal__body--flush': flushBody }"
          >
            <slot />
          </div>

          <footer
            v-if="$slots.footer"
            class="ink-modal__footer"
          >
            <slot name="footer" />
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useFocusTrap } from '@/composables/useFocusTrap'

// Ref-counted body scroll lock shared across all open InkModal instances.
let activeModalScrollLockCount = 0
let savedBodyOverflow = ''

const lockBodyScroll = (): void => {
  if (typeof document === 'undefined' || !document.body) return
  if (activeModalScrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  activeModalScrollLockCount += 1
}

const unlockBodyScroll = (): void => {
  if (typeof document === 'undefined' || !document.body) return
  if (activeModalScrollLockCount <= 0) return
  activeModalScrollLockCount -= 1
  if (activeModalScrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow
    savedBodyOverflow = ''
  }
}

defineOptions({
  inheritAttrs: false
})

export interface InkModalProps {
  open: boolean
  hidden?: boolean
  title?: string
  subtitle?: string
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl'
  flushBody?: boolean
  closeOnBackdrop?: boolean
  closeOnEsc?: boolean
  showClose?: boolean
  zIndex?: number | string
  ariaLabel?: string
  closeAriaLabel?: string
  closeTestId?: string
}

const props = withDefaults(defineProps<InkModalProps>(), {
  hidden: false,
  title: undefined,
  subtitle: undefined,
  size: 'md',
  flushBody: false,
  closeOnBackdrop: true,
  closeOnEsc: true,
  showClose: true,
  zIndex: 'var(--z-modal, 200)',
  ariaLabel: 'Dialog',
  closeAriaLabel: 'Close',
  closeTestId: 'ink-modal-close'
})

const emit = defineEmits<{
  'update:open': [open: boolean]
  close: []
}>()

const titleId = `ink-modal-title-${useId()}`
const dialogRef = ref<HTMLElement | null>(null)
const isOpen = computed(() => props.open && !props.hidden)

const requestClose = (): void => {
  emit('update:open', false)
  emit('close')
}

const handleBackdropClick = (): void => {
  if (props.closeOnBackdrop) {
    requestClose()
  }
}

useFocusTrap(dialogRef, isOpen, {
  closeOnEsc: () => props.closeOnEsc,
  restoreFocus: true,
  onEscape: requestClose
})

let holdsScrollLock = false
watch(
  isOpen,
  (open) => {
    if (open && !holdsScrollLock) {
      lockBodyScroll()
      holdsScrollLock = true
    } else if (!open && holdsScrollLock) {
      unlockBodyScroll()
      holdsScrollLock = false
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (holdsScrollLock) {
    unlockBodyScroll()
    holdsScrollLock = false
  }
})
</script>

<style scoped>
.ink-modal-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--overlay-backdrop);
  overscroll-behavior: contain;
}

.ink-modal-backdrop.is-native-save-hidden {
  display: none;
}

.ink-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: calc(100vh - 40px);
  box-sizing: border-box;
  background: var(--surface-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--elevation-floating);
  overflow: hidden;
  outline: none;
}

.ink-modal--sm {
  max-width: 420px;
}

.ink-modal--md {
  max-width: 560px;
}

.ink-modal--lg {
  max-width: 720px;
}

.ink-modal--xl {
  max-width: 880px;
}

.ink-modal--2xl {
  width: min(1120px, calc(100vw - 32px));
  max-width: 1120px;
  height: min(740px, calc(100vh - 40px));
}

.ink-modal--2xl .ink-modal__header {
  align-items: center;
  padding: 12px 20px;
}

.ink-modal--2xl .ink-modal__footer {
  justify-content: space-between;
  padding: 12px 20px;
}

.ink-modal__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 20px 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.ink-modal__header.is-empty-header {
  padding: 12px 12px 0;
  border-bottom: 0;
  justify-content: flex-end;
}

.ink-modal__titles {
  min-width: 0;
  flex: 1 1 auto;
}

.ink-modal__title {
  margin: 0;
  font-size: var(--font-size-section);
  font-weight: var(--font-weight-emphasis);
  line-height: 1.35;
  color: var(--text-primary);
}

.ink-modal__subtitle {
  margin: 4px 0 0;
  font-size: var(--font-size-shortcut);
  color: var(--text-secondary);
  line-height: 1.45;
}

.ink-modal__close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.ink-modal__close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ink-modal__close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ink-modal__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 20px;
  overscroll-behavior: contain;
}

.ink-modal__body--flush {
  padding: 0;
  overflow: hidden;
  display: flex;
}

.ink-modal__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 20px;
  border-top: 1px solid var(--border-subtle);
}

.ink-modal-fade-enter-active,
.ink-modal-fade-leave-active {
  transition: opacity var(--motion-normal);
}

.ink-modal-fade-enter-from,
.ink-modal-fade-leave-to {
  opacity: 0;
}
</style>
