<template>
  <div
    v-if="hasVisibleControls"
    class="sb-nav-overlay"
    :class="{ 'is-below-banner': hasTopBanner }"
    data-testid="navigation-back-pill-root"
  >
    <transition name="sb-nav-fade">
      <div
        v-if="pillVisible"
        class="sb-nav-pill"
        role="status"
        aria-live="polite"
        data-testid="navigation-back-pill"
      >
        <span class="sb-nav-pill-text">
          {{ t('outlineNav.jumpedTo', { target: pillTargetLabel }) }}
        </span>
        <span
          class="sb-nav-pill-divider"
          aria-hidden="true"
        >|</span>
        <button
          type="button"
          class="sb-nav-pill-action"
          data-testid="navigation-pill-back-btn"
          @click="handleNavigateBack"
        >
          {{ t('outlineNav.backToPreviousWithShortcut', { shortcut: backShortcut }) }}
        </button>
        <button
          type="button"
          class="sb-nav-pill-close"
          :aria-label="t('outlineNav.dismissPill')"
          @click="navStore.dismissPill()"
        >
          ×
        </button>
      </div>
    </transition>

    <div
      class="sb-nav-micro-controls"
      role="group"
      :aria-label="t('outlineNav.historyControlsLabel')"
    >
      <button
        type="button"
        class="sb-nav-micro-btn"
        :disabled="!canGoBack"
        :title="backTitle"
        :aria-label="backTitle"
        data-testid="navigation-back-btn"
        @click="handleNavigateBack"
      >
        <span aria-hidden="true">←</span>
      </button>
      <button
        type="button"
        class="sb-nav-micro-btn"
        :disabled="!canGoForward"
        :title="forwardTitle"
        :aria-label="forwardTitle"
        data-testid="navigation-forward-btn"
        @click="handleNavigateForward"
      >
        <span aria-hidden="true">→</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import {
  buildNavigationAnchor,
  useNavigationHistoryStore,
  type NavigationAnchor
} from '@/store/navigationHistory'
import { activeEditorHost } from '@/editor/activeEditorHost'
import bus from '@/bus'

const props = withDefaults(
  defineProps<{
    hasTopBanner?: boolean
  }>(),
  {
    hasTopBanner: false
  }
)

const { t } = useI18n()
const editorStore = useEditorStore()
const navStore = useNavigationHistoryStore()
const { currentFile, tabs } = storeToRefs(editorStore)
const {
  canGoBack,
  canGoForward,
  backTarget,
  forwardTarget,
  pillVisible,
  pillTargetLabel,
  highlightTarget
} = storeToRefs(navStore)

const hasVisibleControls = computed(() =>
  pillVisible.value || canGoBack.value || canGoForward.value
)
const hasTopBanner = computed(() => props.hasTopBanner)

const isMac = typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
const backShortcut = isMac ? '⌥←' : 'Alt+←'
const forwardShortcut = isMac ? '⌥→' : 'Alt+→'

const backTitle = computed(() =>
  backTarget.value
    ? t('outlineNav.backTooltip', { label: backTarget.value.label, shortcut: backShortcut })
    : t('outlineNav.backDisabled', { shortcut: backShortcut })
)

const forwardTitle = computed(() =>
  forwardTarget.value
    ? t('outlineNav.forwardTooltip', { label: forwardTarget.value.label, shortcut: forwardShortcut })
    : t('outlineNav.forwardDisabled', { shortcut: forwardShortcut })
)

const FLASH_CLASS = 'sb-nav-target-flash'
let flashedElement: Element | null = null

const clearDomFlash = (): void => {
  if (flashedElement) {
    flashedElement.classList.remove(FLASH_CLASS)
    flashedElement = null
  }
}

const applyTargetFlash = (target: {
  tabId: string
  pathname: string
  blockIndex: number
  headingSlug: string | null
  line: number
}): void => {
  clearDomFlash()
  const active = currentFile.value
  if (!active) return
  if (target.tabId && active.id !== target.tabId && target.pathname && active.pathname !== target.pathname) {
    return
  }

  const root = document.querySelector('[data-inkiva-editor-root="true"]')
  if (!root) return

  let el: Element | null = null
  if (target.headingSlug) {
    el = root.querySelector(`[data-inkiva-toc-slug="${CSS.escape(target.headingSlug)}"]`)
  }
  if (!el && target.blockIndex >= 0) {
    el =
      root.querySelector(`[data-block-index="${target.blockIndex}"]`) ??
      root.querySelector(`[data-virtual-block-index="${target.blockIndex}"]`)
  }
  if (el) {
    el.classList.add(FLASH_CLASS)
    flashedElement = el
  }
}

watch(
  highlightTarget,
  async (next) => {
    if (!next) {
      clearDomFlash()
      return
    }
    await nextTick()
    applyTargetFlash(next)
  },
  { flush: 'post' }
)

const captureCurrentAnchor = (): NavigationAnchor | null => {
  const scrollEl = document.querySelector('[data-inkiva-editor-root="true"]') as HTMLElement | null
  return buildNavigationAnchor(currentFile.value, {
    headingSlug: editorStore.activeTocSlug ?? null,
    scrollTopFallback: scrollEl?.scrollTop ?? currentFile.value?.scrollTop ?? 0
  })
}

const applyAnchorNavigation = async (target: NavigationAnchor): Promise<void> => {
  const matchingTab = tabs.value.find(
    (tab) =>
      tab.id === target.tabId ||
      (target.pathname && window.fileUtils?.isSamePathSync(tab.pathname, target.pathname))
  )

  if (matchingTab && currentFile.value?.id !== matchingTab.id) {
    editorStore.UPDATE_CURRENT_FILE(matchingTab)
    await nextTick()
  } else if (!matchingTab && target.pathname) {
    window.electron.ipcRenderer.send('mt::open-file', target.pathname, {
      cursor: {
        isCollapsed: true,
        anchor: { line: Math.max(0, target.line - 1), ch: target.utf16Offset },
        focus: { line: Math.max(0, target.line - 1), ch: target.utf16Offset }
      }
    })
    return
  }

  const revealed = navStore.revealAnchor(target, activeEditorHost.value, 24)
  if (!revealed) {
    if (target.headingSlug) {
      bus.emit('scroll-to-header', target.headingSlug)
    } else if (target.line > 1) {
      bus.emit('navigate-document-line', {
        pathname: target.pathname,
        documentId: matchingTab?.id ?? target.tabId,
        line: target.line,
        column: target.utf16Offset + 1
      })
    } else if (target.scrollTopFallback > 0) {
      const scrollEl = document.querySelector('[data-inkiva-editor-root="true"]') as HTMLElement | null
      if (scrollEl) scrollEl.scrollTop = target.scrollTopFallback
    }
  }
}

const handleNavigateBack = (): void => {
  const current = captureCurrentAnchor()
  const target = navStore.goBack(current)
  if (target) {
    applyAnchorNavigation(target).catch(() => undefined)
  }
}

const handleNavigateForward = (): void => {
  const current = captureCurrentAnchor()
  const target = navStore.goForward(current)
  if (target) {
    applyAnchorNavigation(target).catch(() => undefined)
  }
}

const handleGlobalKeydown = (event: KeyboardEvent): void => {
  const direction = navStore.shouldHandleNavigationShortcut(event)
  if (!direction) return
  if (direction === 'back' && canGoBack.value) {
    event.preventDefault()
    event.stopPropagation()
    handleNavigateBack()
  } else if (direction === 'forward' && canGoForward.value) {
    event.preventDefault()
    event.stopPropagation()
    handleNavigateForward()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
  clearDomFlash()
})
</script>

<style scoped>
.sb-nav-overlay {
  position: absolute;
  top: 10px;
  right: 14px;
  z-index: var(--z-floating, 100);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  pointer-events: none;
}

.sb-nav-overlay.is-below-banner {
  top: 56px;
}

.sb-nav-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(440px, calc(100vw - 80px));
  padding: 5px 10px 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--border-default);
  background: var(--surface-elevated);
  color: var(--text-primary);
  box-shadow: var(--elevation-floating);
  font-family: var(--font-family-ui);
  font-size: var(--font-ui-sm, 12px);
  line-height: 1.4;
  pointer-events: auto;
}

.sb-nav-pill-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.sb-nav-pill-divider {
  color: var(--border-default);
  user-select: none;
}

.sb-nav-pill-action {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 2px 4px;
  min-height: 24px;
  border-radius: var(--radius-sm);
  color: var(--color-accent-text);
  font-size: var(--font-ui-sm, 12px);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.sb-nav-pill-action:hover {
  background: var(--color-accent-soft);
}

.sb-nav-pill-action:focus-visible,
.sb-nav-pill-close:focus-visible,
.sb-nav-micro-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.sb-nav-pill-close {
  appearance: none;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--icon-secondary);
  font-size: 14px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.sb-nav-pill-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.sb-nav-micro-controls {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-elevated);
  box-shadow: 0 2px 8px rgb(0 0 0 / 6%);
  pointer-events: auto;
}

.sb-nav-micro-btn {
  appearance: none;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.sb-nav-micro-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.sb-nav-micro-btn:disabled {
  color: var(--text-disabled);
  cursor: not-allowed;
}

.sb-nav-fade-enter-active,
.sb-nav-fade-leave-active {
  transition: opacity var(--motion-normal), transform var(--motion-normal);
}

.sb-nav-fade-enter-from,
.sb-nav-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

:global(.sb-nav-target-flash) {
  background: var(--color-warning-soft) !important;
  border-radius: var(--radius-sm);
  box-shadow: -6px 0 0 var(--color-warning-soft), 6px 0 0 var(--color-warning-soft);
  transition: background-color 300ms ease, box-shadow 300ms ease;
}

@media (prefers-reduced-motion: reduce) {
  .sb-nav-fade-enter-active,
  .sb-nav-fade-leave-active,
  .sb-nav-micro-btn,
  :global(.sb-nav-target-flash) {
    transition-duration: 0.01ms !important;
  }
}
</style>
