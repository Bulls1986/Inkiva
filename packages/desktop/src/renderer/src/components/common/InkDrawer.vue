<template>
  <Teleport to="body">
    <Transition :name="`ink-drawer-slide-${placement}`">
      <div
        v-if="open"
        class="ink-drawer-layer"
        :class="{ 'is-modal': modal }"
        :style="{ top: topOffset, zIndex }"
        @click.self="handleBackdropClick"
      >
        <aside
          ref="drawerRef"
          v-bind="$attrs"
          class="ink-drawer"
          :class="`ink-drawer--${placement}`"
          :style="{ width: resolvedWidth }"
          role="dialog"
          :aria-modal="modal ? 'true' : 'false'"
          :aria-labelledby="title || $slots.header ? titleId : undefined"
          :aria-label="!title && !$slots.header ? ariaLabel : undefined"
          tabindex="-1"
          @keydown.esc="handleNonModalEsc"
        >
          <header
            v-if="title || showClose || $slots.header || $slots['header-actions']"
            class="ink-drawer__header"
          >
            <div class="ink-drawer__title-wrap">
              <slot
                name="header"
                :title-id="titleId"
              >
                <h2
                  v-if="title"
                  :id="titleId"
                  class="ink-drawer__title"
                >
                  {{ title }}
                </h2>
              </slot>
            </div>
            <div class="ink-drawer__actions">
              <slot name="header-actions" />
              <button
                v-if="showClose"
                type="button"
                class="ink-drawer__close"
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
            </div>
          </header>

          <div
            class="ink-drawer__body"
            :class="{ 'ink-drawer__body--flush': flushBody }"
          >
            <slot />
          </div>

          <footer
            v-if="$slots.footer"
            class="ink-drawer__footer"
          >
            <slot name="footer" />
          </footer>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useFocusTrap } from '@/composables/useFocusTrap'

defineOptions({
  inheritAttrs: false
})

export interface InkDrawerProps {
  open: boolean
  title?: string
  placement?: 'right' | 'left'
  width?: number | string
  flushBody?: boolean
  modal?: boolean
  closeOnBackdrop?: boolean
  closeOnEsc?: boolean
  showClose?: boolean
  topOffset?: string
  zIndex?: number | string
  ariaLabel?: string
  closeAriaLabel?: string
  closeTestId?: string
}

const props = withDefaults(defineProps<InkDrawerProps>(), {
  title: undefined,
  placement: 'right',
  width: 360,
  flushBody: false,
  modal: false,
  closeOnBackdrop: true,
  closeOnEsc: true,
  showClose: true,
  topOffset: 'var(--title-bar-height)',
  zIndex: 'var(--z-floating, 100)',
  ariaLabel: 'Drawer',
  closeAriaLabel: 'Close',
  closeTestId: 'ink-drawer-close'
})

const emit = defineEmits<{
  'update:open': [open: boolean]
  close: []
}>()

const titleId = `ink-drawer-title-${useId()}`
const drawerRef = ref<HTMLElement | null>(null)
const isFocusTrapped = computed(() => props.open && props.modal)
const resolvedWidth = computed(() =>
  typeof props.width === 'number' ? `${props.width}px` : props.width
)

const requestClose = (): void => {
  emit('update:open', false)
  emit('close')
}

const handleNonModalEsc = (event: KeyboardEvent): void => {
  if (event.isComposing || event.keyCode === 229) return
  if (!props.modal && props.closeOnEsc) {
    event.stopPropagation()
    requestClose()
  }
}

const handleBackdropClick = (): void => {
  if (props.modal && props.closeOnBackdrop) {
    requestClose()
  }
}

useFocusTrap(drawerRef, isFocusTrapped, {
  closeOnEsc: () => props.closeOnEsc,
  restoreFocus: true,
  onEscape: requestClose
})
</script>

<style scoped>
.ink-drawer-layer {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  pointer-events: none;
}

.ink-drawer-layer.is-modal {
  pointer-events: auto;
  background: var(--overlay-backdrop);
}

.ink-drawer {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  max-width: 100vw;
  pointer-events: auto;
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
  outline: none;
}

.ink-drawer--right {
  right: 0;
  border-left: 1px solid var(--border-subtle);
}

.ink-drawer--left {
  left: 0;
  border-right: 1px solid var(--border-subtle);
}

.ink-drawer__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-subtle);
}

.ink-drawer__title-wrap {
  min-width: 0;
  flex: 1 1 auto;
}

.ink-drawer__title {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: var(--font-weight-emphasis);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ink-drawer__actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.ink-drawer__close {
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

.ink-drawer__close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.ink-drawer__close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.ink-drawer__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 20px;
  overscroll-behavior: contain;
}

.ink-drawer__body--flush {
  padding: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.ink-drawer__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px;
  border-top: 1px solid var(--border-subtle);
}

.ink-drawer-slide-right-enter-active,
.ink-drawer-slide-right-leave-active,
.ink-drawer-slide-left-enter-active,
.ink-drawer-slide-left-leave-active {
  transition: opacity var(--motion-normal), transform var(--motion-normal);
}

.ink-drawer-slide-right-enter-from,
.ink-drawer-slide-right-leave-to {
  opacity: 0;
  transform: translateX(16px);
}

.ink-drawer-slide-left-enter-from,
.ink-drawer-slide-left-leave-to {
  opacity: 0;
  transform: translateX(-16px);
}
</style>
