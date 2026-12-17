<template>
  <div
    v-if="showSideBar && isOverlayWindow"
    class="sidebar-overlay-backdrop"
    data-testid="sidebar-overlay-backdrop"
    @click="closeOverlaySideBar"
  />
  <div
    v-show="showSideBar"
    ref="sideBar"
    class="side-bar"
    :class="{
      'side-bar--overlay': isOverlayWindow,
      'side-bar--compact-nav': isCompactNav
    }"
    :style="[!rightColumn ? { 'min-width': '0' } : {}, { width: `${finalSideBarWidth}px` }]"
  >
    <div class="sidebar-panel">
      <nav
        class="sidebar-navigation"
        :aria-label="t('sideBar.navigation')"
      >
        <div class="sidebar-primary-navigation">
          <el-tooltip
            v-for="(c, index) of sideBarIcons"
            :key="index"
            :content="c.name()"
            :disabled="!isCompactNav"
            :trigger="['hover', 'focus']"
            placement="bottom"
            :show-after="300"
            :hide-after="0"
          >
            <button
              type="button"
              class="sidebar-control sidebar-icon-button sidebar-nav-button"
              :class="{ active: c.id === rightColumn }"
              :aria-label="c.name()"
              :aria-pressed="c.id === rightColumn"
              :title="c.name()"
              :data-testid="
                c.id === 'document-intelligence'
                  ? 'sidebar-document-info-button'
                  : c.id === 'tags-tasks'
                    ? 'sidebar-tags-tasks-button'
                    : 'sidebar-panel-button'
              "
              @click="handlePanelClick(c.id)"
            >
              <component
                :is="c.icon"
                aria-hidden="true"
              />
              <span>{{ c.shortName ? c.shortName() : c.name() }}</span>
            </button>
          </el-tooltip>
        </div>
      </nav>
      <div
        v-show="rightColumn"
        class="right-column"
      >
        <tree
          v-if="rightColumn === 'files'"
          :project-tree="projectTree"
          :opened-files="openedFiles"
          :tabs="tabs"
        />
        <side-bar-search v-show="rightColumn === 'search'" />
        <toc v-if="rightColumn === 'toc' && !dualLayout.showRightOutline" />
        <document-intelligence v-if="rightColumn === 'document-intelligence'" />
        <tags-tasks-panel v-if="rightColumn === 'tags-tasks'" />
      </div>
      <div class="sidebar-footer">
        <button
          v-for="(c, index) of sideBarBottomIcons"
          :key="index"
          type="button"
          class="sidebar-control sidebar-settings-button"
          :aria-label="c.name()"
          data-testid="sidebar-settings-button"
          @click="handleBottomClick(c.id)"
        >
          <component
            :is="c.icon"
            aria-hidden="true"
          />
          <span>{{ c.name() }}</span>
        </button>
      </div>
    </div>
    <div
      v-show="rightColumn"
      ref="dragBar"
      class="drag-bar"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, defineAsyncComponent, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { computeDualSidebarGeometry, useLayoutStore } from '@/store/layout'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'
import { useI18n } from 'vue-i18n'

import { sideBarIcons, sideBarBottomIcons } from './help'
import Tree from './tree.vue'
const DocumentIntelligence = defineAsyncComponent(() => import('./documentIntelligence.vue'))
const TagsTasksPanel = defineAsyncComponent(() => import('./TagsTasksPanel.vue'))
const SideBarSearch = defineAsyncComponent(() => import('./search.vue'))
const Toc = defineAsyncComponent(() => import('./toc.vue'))
import { storeToRefs } from 'pinia'
import type { TabDescriptor } from './types'

const DEFAULT_SIDE_BAR_WIDTH = 288
const MIN_SIDE_BAR_WIDTH = 220
const NARROW_WINDOW_BREAKPOINT = 1000
const NARROW_SIDE_BAR_WIDTH = 240
const OVERLAY_WINDOW_BREAKPOINT = 590
const COMPACT_NAV_WIDTH_THRESHOLD = 260

const layoutStore = useLayoutStore()
const projectStore = useProjectStore()
const editorStore = useEditorStore()
const { t } = useI18n()

const sideBar = ref<HTMLDivElement | null>(null)
const dragBar = ref<HTMLDivElement | null>(null)

const openedFiles = ref<TabDescriptor[]>([])
const sideBarViewWidth = ref(DEFAULT_SIDE_BAR_WIDTH)
const windowWidth = ref(window.innerWidth)

const { rightColumn, showSideBar, sideBarWidth, pinOutlineRight, rightOutlineWidth } = storeToRefs(layoutStore)

const { projectTree } = storeToRefs(projectStore)
const { tabs } = storeToRefs(editorStore)

const isNarrowWindow = computed<boolean>(() => windowWidth.value <= NARROW_WINDOW_BREAKPOINT)
const isOverlayWindow = computed<boolean>(() => windowWidth.value <= OVERLAY_WINDOW_BREAKPOINT)
const dualLayout = computed(() =>
  computeDualSidebarGeometry({
    windowWidth: windowWidth.value,
    showSideBar: showSideBar.value,
    leftSideBarWidth: sideBarViewWidth.value,
    pinOutlineRight: pinOutlineRight.value,
    rightOutlineWidth: rightOutlineWidth.value
  })
)

const clampSideBarWidthForViewport = (width: number): number => {
  const minClampedWidth = Math.max(width, MIN_SIDE_BAR_WIDTH)
  if (isNarrowWindow.value) {
    return Math.min(minClampedWidth, NARROW_SIDE_BAR_WIDTH)
  }
  if (pinOutlineRight.value && windowWidth.value >= 1200 && windowWidth.value <= 1280) {
    return Math.min(minClampedWidth, 260)
  }
  return minClampedWidth
}

const finalSideBarWidth = computed<number>(() => {
  if (!showSideBar.value) return 0
  if (rightColumn.value === '') return 0
  return clampSideBarWidthForViewport(sideBarViewWidth.value)
})

const isCompactNav = computed<boolean>(
  () => finalSideBarWidth.value > 0 && finalSideBarWidth.value < COMPACT_NAV_WIDTH_THRESHOLD
)

const closeOverlaySideBar = (): void => {
  if (!showSideBar.value) return
  layoutStore.SET_LAYOUT({ showSideBar: false })
}

const handleOverlayEscape = (event: KeyboardEvent): void => {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (!showSideBar.value || !isOverlayWindow.value) return
  if (document.querySelector('.el-overlay:not([style*="display: none"])')) return
  closeOverlaySideBar()
}

const handleWindowResize = (): void => {
  windowWidth.value = window.innerWidth
}

let removeDragBarListener: (() => void) | null = null

onMounted(() => {
  window.addEventListener('resize', handleWindowResize, false)
  window.addEventListener('keydown', handleOverlayEscape, false)
  handleWindowResize()

  nextTick(() => {
    const dragBarEl = dragBar.value
    if (!dragBarEl) return
    let startX = 0
    let currentSideBarWidth = +sideBarWidth.value
    let startWidth = currentSideBarWidth

    sideBarViewWidth.value = currentSideBarWidth

    const mouseUpHandler = (): void => {
      document.removeEventListener('mousemove', mouseMoveHandler, false)
      document.removeEventListener('mouseup', mouseUpHandler, false)
      layoutStore.CHANGE_SIDE_BAR_WIDTH(currentSideBarWidth)
    }

    const mouseMoveHandler = (event: MouseEvent): void => {
      const offset = event.clientX - startX
      currentSideBarWidth = clampSideBarWidthForViewport(startWidth + offset)
      sideBarViewWidth.value = currentSideBarWidth
    }

    const mouseDownHandler = (event: MouseEvent): void => {
      startX = event.clientX
      startWidth = finalSideBarWidth.value
      currentSideBarWidth = startWidth
      document.addEventListener('mousemove', mouseMoveHandler, false)
      document.addEventListener('mouseup', mouseUpHandler, false)
    }

    dragBarEl.addEventListener('mousedown', mouseDownHandler, false)
    removeDragBarListener = () => {
      dragBarEl.removeEventListener('mousedown', mouseDownHandler, false)
      document.removeEventListener('mousemove', mouseMoveHandler, false)
      document.removeEventListener('mouseup', mouseUpHandler, false)
    }
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleWindowResize, false)
  window.removeEventListener('keydown', handleOverlayEscape, false)
  removeDragBarListener?.()
})

const handlePanelClick = (name: string): void => {
  if (name === 'toc' && dualLayout.value.showRightOutline) {
    layoutStore.SET_LAYOUT({ rightColumn: 'toc', showSideBar: true, pinOutlineRight: false })
    layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
    return
  }
  // Panel navigation is persistent while the sidebar is open. Closing the
  // sidebar is an explicit View action, so a second click never strands the
  // user in an unlabeled icon strip.
  if (rightColumn.value === name && showSideBar.value) return

  const needDispatch = rightColumn.value === '' || !showSideBar.value
  layoutStore.SET_LAYOUT({ rightColumn: name, showSideBar: true })
  sideBarViewWidth.value = +sideBarWidth.value
  if (needDispatch) layoutStore.CHANGE_SIDE_BAR_WIDTH(sideBarWidth.value)
}

const handleBottomClick = (name: string): void => {
  if (name === 'settings') {
    projectStore.OPEN_SETTING_WINDOW()
  }
}
</script>

<style scoped>
.side-bar {
  display: flex;
  flex-shrink: 0;
  flex-grow: 0;
  width: 288px;
  height: 100%;
  min-width: 220px;
  box-sizing: border-box;
  /*
   * The 5px resize handle (.drag-bar) is absolutely positioned on the sidebar's
   * right edge. Reserve that width in the layout, otherwise it sits on top of the
   * native scrollbar gutter of whichever panel is open (outline, tree, search):
   * the thumb is visually clipped and clicking the track drags the splitter
   * instead of scrolling.
   */
  padding-right: 5px;
  position: relative;
  color: var(--text-secondary);
  user-select: none;
  background: var(--surface-chrome);
  border-right: 1px solid var(--border-subtle);
}

.sidebar-overlay-backdrop {
  position: fixed;
  top: var(--titleBarHeight);
  right: 0;
  bottom: 0;
  left: 0;
  z-index: calc(var(--z-floating) - 1);
  background: rgb(15 23 42 / 20%);
  transition: opacity var(--motion-normal) ease-out;
}

:global(:root[data-inkiva-appearance='dark']) .sidebar-overlay-backdrop {
  background: rgb(0 0 0 / 48%);
}

:global(:root[data-inkiva-appearance='paper']) .sidebar-overlay-backdrop {
  background: rgb(32 34 38 / 18%);
}

/*
 * Typora stops reserving horizontal editor space for its pinned sidebar below
 * roughly 590px. Mirror that behavior: the sidebar becomes a fixed overlay so
 * a minimum-size editor window (550px in Inkiva) keeps the full editing width.
 * The title bar sits above top: var(--titleBarHeight) and stays interactive,
 * while z-index: var(--z-floating) keeps the overlay above document tabs.
 */
.side-bar--overlay {
  position: fixed;
  top: var(--titleBarHeight);
  left: 0;
  bottom: 0;
  height: auto;
  z-index: var(--z-floating);
  border-right: 1px solid var(--border-subtle);
  box-shadow: 4px 0 20px rgb(15 23 42 / 14%);
  transition: transform var(--motion-normal) ease-out, box-shadow var(--motion-normal) ease-out;
}

:global(:root[data-inkiva-appearance='dark']) .side-bar--overlay {
  border-right-color: var(--border-default);
  box-shadow: 4px 0 24px rgb(0 0 0 / 45%);
}

.side-bar--compact-nav .sidebar-nav-button {
  flex: 1 1 0;
  width: var(--hit-target-md);
  height: 100%;
  padding: 0;
  gap: 0;
  justify-content: center;
  align-items: center;
}

.side-bar--compact-nav .sidebar-nav-button > span {
  display: none;
}

.side-bar--compact-nav .sidebar-nav-button.active::after {
  left: 50%;
  right: auto;
  width: 24px;
  transform: translateX(-50%);
  height: 2px;
  border-radius: 1px;
}

.sidebar-panel {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
}

.sidebar-navigation {
  display: flex;
  flex: 0 0 var(--sidebar-navigation-height);
  align-items: stretch;
  min-width: 0;
  padding: 0 var(--space-2);
  box-sizing: border-box;
  border-bottom: 1px solid var(--border-subtle);
}

.sidebar-primary-navigation {
  display: flex;
  flex: 1;
  min-width: 0;
}

.sidebar-control {
  -webkit-app-region: no-drag;
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-height: var(--hit-target-md);
  padding: 0;
  color: var(--text-secondary);
  background: transparent;
  border: 0;
  cursor: pointer;
  font: inherit;
  transition: color var(--motion-fast), background-color var(--motion-fast), box-shadow var(--motion-fast);
}

.sidebar-control:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.sidebar-nav-button {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  gap: 5px;
  padding: 0 4px;
  font-size: var(--font-ui-sm);
  white-space: nowrap;
}

.sidebar-nav-button > span,
.sidebar-settings-button > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sidebar-nav-button > svg {
  width: var(--icon-size-md);
  height: var(--icon-size-md);
  color: currentColor;
  flex: 0 0 auto;
  transition: color var(--motion-fast), transform var(--motion-fast);
}

.side-bar--compact-nav .sidebar-nav-button > svg {
  width: var(--icon-size-lg);
  height: var(--icon-size-lg);
}

.sidebar-nav-button::after {
  content: '';
  position: absolute;
  right: var(--space-2);
  bottom: -1px;
  left: var(--space-2);
  height: 2px;
  background: transparent;
  transition: background-color var(--motion-fast);
}

.sidebar-nav-button.active {
  color: var(--color-accent);
}

.sidebar-nav-button.active::after {
  background: var(--color-accent);
}

.sidebar-nav-button:hover,
.sidebar-nav-button:focus-visible,
.sidebar-settings-button:hover,
.sidebar-settings-button:focus-visible {
  color: var(--text-primary);
  background: var(--surface-hover);
}

.sidebar-footer {
  display: flex;
  flex: 0 0 auto;
  padding: var(--space-3) var(--space-3) var(--space-4);
}

.sidebar-settings-button {
  justify-content: flex-start;
  width: 100%;
  gap: 10px;
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
}

.sidebar-settings-button > svg {
  width: var(--icon-size-lg);
  height: var(--icon-size-lg);
  flex: 0 0 auto;
}

.right-column {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.drag-bar {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  height: 100%;
  width: 5px;
  /* Keep the 5px hit area exactly 5px: without border-box the transparent
   * border-right makes the box 6px wide and it still clips the gutter by 1px. */
  box-sizing: border-box;
  cursor: col-resize;
  border-right: 1px solid transparent;
  transition: border-right-color var(--motion-fast);
}

.drag-bar:hover {
  border-right-color: var(--color-accent);
}
</style>
